(function (root) {
  'use strict';

  const nodeRuntime = typeof module === 'object' && !!module.exports;
  const source = nodeRuntime ? null : new URL(document.currentScript.src);
  let enginePromise;

  function loadScript(name) {
    const url = new URL('./pdf-vendor/' + name, source);
    url.search = source.search;
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url.href;
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error('Could not load the PDF files. Check the connection and try again.'));
      };
      document.head.appendChild(script);
    });
  }

  async function engine() {
    if (nodeRuntime) {
      const pdf = require('pdfmake/build/pdfmake');
      pdf.addVirtualFileSystem(require('pdfmake/build/vfs_fonts'));
      return pdf;
    }
    if (!enginePromise) {
      enginePromise = loadScript('pdfmake.min.js').then(() => loadScript('vfs_fonts.js'))
        .then(() => root.pdfMake).catch(error => { enginePromise = null; throw error; });
    }
    return enginePromise;
  }

  // Keep normal records together. Bound unusually long notes and timelines
  // so a single unbreakable table row can never consume an entire page.
  function pieces(value, budget = 12) {
    const result = [];
    let lines = [], used = 0;
    const limit = budget * 14;
    for (let line of String(value ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')) {
      do {
        let end = Math.min(line.length, limit);
        if (end < line.length) {
          const space = line.lastIndexOf(' ', end - 1);
          if (space > limit / 2) end = space + 1;
          if (/[\uD800-\uDBFF]/.test(line[end - 1])) end--;
        }
        const cost = Math.max(1, Math.ceil(end / 14));
        if (used + cost > budget) {
          result.push(lines.join('\n'));
          lines = [];
          used = 0;
        }
        lines.push(line.slice(0, end));
        used += cost;
        line = line.slice(end);
      } while (line);
    }
    result.push(lines.join('\n'));
    return result;
  }

  function reservationDefinition(report, created, generated) {
    const title = 'Reservation Log', navy = '#143652', teal = '#12645e', muted = '#425b70';
    const count = report.rows.length;
    const sent = report.rows.some(row => row.sms == null)
      ? 'SMS sent · Unavailable'
      : report.rows.reduce((sum, row) => sum + Number(row.sms), 0) + ' SMS sent';
    const labels = ['#', 'Time & status', 'Guest & contact', 'Booking details', 'Notes & updates', 'SMS activity'];
    const body = [labels.map(text => ({text, bold: true, color: '#ffffff', fillColor: navy}))];
    const pair = (name, value, color = navy) => ({
      stack: [
        ...(name ? [{text:name, bold:true, fontSize:9.8, color, margin:[0,0,0,3]}] : []),
        {text:value || '', color:muted}
      ]
    });
    report.rows.forEach((row, index) => {
      const [when, status, guest, contact, details, notes, timeline] = [
        pieces(row.appointment), pieces(row.status), pieces(row.guest), pieces(row.contact),
        pieces(row.details, 21), pieces(row.notes, 24), pieces(row.sms == null ? 'SMS history unavailable' : row.timeline, 24)
      ];
      const parts = Math.max(when.length, status.length, guest.length, contact.length, details.length, notes.length, timeline.length);
      for (let i = 0; i < parts; i++) {
        const cells = [
          {text:String(index + 1), color:muted, fontSize:8.5},
          pair(when[i] || (i ? 'Continued' : ''), status[i]),
          pair(guest[i], contact[i]),
          {text:details[i] || ''}, {text:notes[i] || ''},
          pair(i ? '' : row.sms == null ? '—' : row.sms + ' SMS sent', timeline[i], teal)
        ];
        if (index % 2) cells.forEach(cell => { cell.fillColor = '#f0f5f8'; });
        body.push(cells);
      }
    });
    if (!count) body.push([{text:'No reservations for this date.', colSpan:6, color:muted, margin:[0,8]}, {}, {}, {}, {}, {}]);
    return {
      pageSize:'LETTER', pageOrientation:'landscape', pageMargins:[26,74,26,36],
      info:{title, author:'The Juicy Seafood & Bar · Huntsville', creationDate:created},
      defaultStyle:{font:'Roboto', fontSize:9, lineHeight:1.09, color:'#1a3146'},
      header:() => ({
        margin:[26,18,26,0],
        columns:[
          {width:'*', stack:[
            {text:title, fontSize:21, bold:true, color:navy},
            {text:report.dateLabel + '  ·  Huntsville time', fontSize:10, color:muted, margin:[0,3,0,0]}
          ]},
          {width:'auto', alignment:'right', stack:[
            {text:count + (count === 1 ? ' reservation' : ' reservations') + '   ·   ' + sent, bold:true, fontSize:12, color:teal, margin:[0,6,0,6]},
            {text:'The Juicy Seafood & Bar · Huntsville, Alabama', color:muted}
          ]}
        ]
      }),
      footer:(page, total) => ({
        columns:['Exported ' + generated, {text:'Page ' + page + ' of ' + total, bold:true, alignment:'right'}],
        margin:[26,10,26,0], color:muted, fontSize:8.5
      }),
      content:[{
        table:{headerRows:1, dontBreakRows:true, widths:[20,100,129,110,156,153], body},
        layout:{
          hLineWidth:() => 0.5, hLineColor:() => '#cbd8e1', vLineWidth:() => 0,
          paddingLeft:() => 6, paddingRight:() => 6, paddingTop:() => 6, paddingBottom:() => 6
        }
      }]
    };
  }

  function definition(report) {
    const created = new Date(report.generatedAt ?? Date.now());
    const generated = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Chicago', year: 'numeric', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short'
    }).format(created);
    if (report.kind === 'reservations') return reservationDefinition(report, created, generated);
    const labels = ['Business date', 'Event time (local)', 'Table(s)', 'Server', 'Guests', 'Activity'];
    const heading = labels.map(text => ({text, bold: true, color: '#ffffff', margin: [0, 3]}));
    const title = report.title || 'History Log';
    return {
      pageSize: 'LETTER', pageOrientation: 'landscape', pageMargins: [30, 32, 30, 36],
      info: {title, author: 'The Juicy Seafood & Bar · Huntsville', creationDate: created},
      defaultStyle: {font: 'Roboto', fontSize: 9, color: '#182438'},
      footer: (page, total) => ({
        columns: ['FZ Host Board · Huntsville, Alabama', {text: 'Page ' + page + ' of ' + total, alignment: 'right'}],
        margin: [30, 11, 30, 0], fontSize: 8, color: '#465468'
      }),
      content: [
        {text: title, fontSize: 21, bold: true, color: '#10356b'},
        {text: 'The Juicy Seafood & Bar · Huntsville, Alabama', margin: [0, 2, 0, 10]},
        {columns: [
          {width: '*', text: 'Business dates: ' + report.dateLabel + '     ' + report.tableLabel},
          {width: 'auto', text: 'Exported ' + generated}
        ]},
        {text: 'Huntsville time · Business day starts at 4:00 AM. Each event shows when staff recorded the action on the Board. Seating and door arrival can occur at different times.', margin: [0, 4, 0, 4]},
        ...(report.coverageNote ? [{text: report.coverageNote, margin: [0, 2, 0, 5], color: '#663b11'}] : []),
        {text: report.rows.length + (report.rows.length === 1 ? ' recorded event' : ' recorded events'), bold: true, margin: [0, 2, 0, 5]},
        {
          table: {
            headerRows: 1, widths: [64, 115, 100, 108, 35, '*'],
            body: [heading, ...report.rows.map(row => row.map(value => String(value ?? '').replace(/ ?→ ?/g, ' to ')))]
          },
          layout: {
            hLineWidth: () => 0.45, hLineColor: () => '#cbd4dd', vLineWidth: () => 0,
            paddingTop: () => 4, paddingBottom: () => 4,
            fillColor: row => row === 0 ? '#193961' : row % 2 ? null : '#f0f4f8'
          }
        }
      ]
    };
  }

  async function blob(report) {
    const pdf = await engine();
    const document = pdf.createPdf(definition(report));
    return new Promise(resolve => document.getBuffer(buffer => resolve(new Blob([buffer], {type: 'application/pdf'}))));
  }

  async function download(report, stillAllowed) {
    const file = await blob(report);
    if (stillAllowed && !stillAllowed()) return;
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    const reservations = report.kind === 'reservations';
    const filter = (reservations ? report.dateLabel : report.dateLabel + '_' + report.tableLabel).replace(/[^A-Za-z0-9-]+/g, '_').slice(0, 110);
    anchor.href = url;
    anchor.download = (reservations ? 'FZ-Reservation-Log_' : 'FZ-History-Log_') + filter + '.pdf';
    document.body.appendChild(anchor);
    try { anchor.click(); } finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }

  root.HistoryPdf = {blob, download};
  if (nodeRuntime) module.exports = root.HistoryPdf;
})(globalThis);
