const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const HistoryPdf = require('../dist/history-pdf.js');

const sample = {
  appointment:'29 Dec 2026\n1:00 PM', guest:'Sample Guest', contact:'+12565550101\nguest@example.com',
  details:'6 guests · Table A1 + A2\nOnline booking\nRef. A123B456', status:'Completed\nConfirmed 12:21 PM',
  notes:'Created 27 Dec 2026, 9:32 AM\nPlease save a high chair.', sms:2,
  timeline:'11:00 AM · First Text\n12:15 PM · Confirmation Text'
};
const report = {kind:'reservations', dateLabel:'29 December 2026', generatedAt:Date.parse('2026-12-29T22:00:00Z')};

test('Reservation export renders a multi-page US Letter PDF with the installed engine', async () => {
  const rows = Array.from({length:101}, (_, i) => ({...sample, guest:'Sample Guest ' + (i + 1)}));
  rows[37].notes = 'W'.repeat(800);
  rows[82].timeline = Array(100).fill('11:30 AM · First Text').join('\n');
  rows[82].sms = 100;
  const file = await HistoryPdf.blob({...report, rows});
  const pdf = Buffer.from(await file.arrayBuffer()).toString('latin1');
  assert.equal(file.type, 'application/pdf');
  assert.ok(pdf.startsWith('%PDF-') && pdf.trimEnd().endsWith('%%EOF'));
  assert.match(pdf, /\(Reservation Log\)/);
  assert.ok(pdf.split('/MediaBox [0 0 792 612]').length > 3);
});

test('Browser download keeps reservation totals, history availability and file names separate from the floor log', async () => {
  const loads = [], names = [];
  let definition;
  const browser = {
    Blob, URL, setTimeout:fn => fn(),
    document:{
      currentScript:{src:'https://example.invalid/history-pdf.js?v=test'},
      head:{appendChild(script){ loads.push(script.src); script.onload(); }},
      body:{appendChild(){}},
      createElement(){ return {click(){ names.push(this.download); },remove(){}}; }
    },
    pdfMake:{createPdf(doc){ definition=doc; return {getBuffer:done => done('test')}; }}
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../dist/history-pdf.js'), 'utf8'), browser);
  assert.equal(loads.length, 0);
  await browser.HistoryPdf.download({...report, rows:[sample, {...sample, sms:1}]});
  assert.equal(names[0], 'FZ-Reservation-Log_29_December_2026.pdf');
  assert.match(JSON.stringify(definition.header()), /2 reservations.*3 SMS sent/);
  assert.match(JSON.stringify(definition.header()), /Huntsville time/);
  assert.match(JSON.stringify(definition.footer(2, 4)), /Exported.*4:00:00 PM.*CST.*Page 2 of 4/);
  const table = definition.content[0].table;
  assert.equal(table.headerRows, 1);
  assert.equal(table.dontBreakRows, true);
  const row = JSON.stringify(table.body[1]);
  for (const value of ['Sample Guest','guest@example.com','A123B456','high chair','Confirmed','First Text','Confirmation Text']) assert.ok(row.includes(value));
  await browser.HistoryPdf.blob({...report, rows:[{...sample, sms:null}]});
  assert.match(JSON.stringify(definition.header()), /Unavailable/);
  assert.match(JSON.stringify(definition.content), /—.*SMS history unavailable/);
  assert.doesNotMatch(JSON.stringify(definition.content), /0 SMS sent/);
  await browser.HistoryPdf.blob({...report, rows:[]});
  assert.match(JSON.stringify(definition.content), /No reservations/);
  await browser.HistoryPdf.download({dateLabel:report.dateLabel, tableLabel:'All tables', rows:[]});
  assert.equal(names[1], 'FZ-History-Log_29_December_2026_All_tables.pdf');
  assert.equal(definition.info.title, 'History Log');
  assert.equal(loads.length, 2);
});
