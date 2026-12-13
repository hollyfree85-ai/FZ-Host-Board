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

  function definition(report) {
    const created = new Date(report.generatedAt ?? Date.now());
    const generated = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Chicago', year: 'numeric', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short'
    }).format(created);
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

  async function download(report) {
    const file = await blob(report);
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    const filter = (report.dateLabel + '_' + report.tableLabel).replace(/[^A-Za-z0-9-]+/g, '_').slice(0, 110);
    anchor.href = url;
    anchor.download = 'FZ-History-Log_' + filter + '.pdf';
    document.body.appendChild(anchor);
    try { anchor.click(); } finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }

  root.HistoryPdf = {blob, download};
  if (nodeRuntime) module.exports = root.HistoryPdf;
})(globalThis);
