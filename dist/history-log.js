'use strict';

class HistoryLogView {
 constructor({getContext, readArchive, onError}) {
  this.getContext = getContext;
  this.readArchive = readArchive;
  this.retry = document.getElementById('historyLogRetry');
  this.retry.onclick = () => this.open();
  this.date = document.getElementById('historyLogDate');
  this.table = document.getElementById('historyLogTable');
  this.results = document.getElementById('historyLogRows');
  this.summary = document.getElementById('historyLogSummary');
  this.coverage = document.getElementById('historyLogCoverage');
  this.download = document.getElementById('historyLogPdf');
  this.date.onchange = this.table.onchange = () => this.refresh();
  this.download.onclick = async () => {
   const context = this.getContext();
   if (!context || this.exporting) return;
   this.refresh();
   const report = this.report;
   if (!report) return;
   this.exporting = true;
   this.download.disabled = true;
   try { await window.HistoryPdf.download({...report, generatedAt: context.now}); }
   catch (error) { onError('PDF download failed. ' + error.message); }
   finally { this.exporting = false; this.download.disabled = !this.report; }
  };
  this.localDate = new Intl.DateTimeFormat('en-US', {
   timeZone:'America/Chicago', month:'short', day:'numeric', year:'numeric'
  });
  this.localTime = new Intl.DateTimeFormat('en-US', {
   timeZone:'America/Chicago', hour:'numeric', minute:'2-digit', second:'2-digit', timeZoneName:'short'
  });
 }

 open(table) {
  this.active = true;
  this.archiveKey = '';
  this.refresh(table, table !== undefined);
 }

 clear() {
  this.active = false;
  this.request = null;
  this.archive = null;
  this.archiveKey = '';
  this.error = '';
  this.retry.hidden = true;
  this.report = null;
  this.rendered = null;
  this.results.replaceChildren();
  this.date.replaceChildren();
  this.table.replaceChildren();
  this.summary.textContent = '';
  this.coverage.textContent = '';
  this.coverage.hidden = true;
  this.download.disabled = true;
 }

 options(select, items, selected) {
  if (select.options.length !== items.length ||
      items.some(([value, label], i) => select.options[i].value !== value || select.options[i].text !== label)) {
   select.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
  }
  select.value = items.some(([value]) => value === selected) ? selected : '';
 }

 formatRow(event) {
  const {from, to} = event;
  const party = to || from;
  const members = p => [p.primary, ...HostCore.list(p.secondary)].join(' + ');
  const transition = read => from && to && read(from) !== read(to)
   ? read(from) + ' → ' + read(to) : String(read(party));
  const actions = {
   SEATED:'Seated', MOVED:from && to && from.server !== to.server ? 'Moved table and server' : 'Moved table',
   SERVER_CHANGED:'Changed server', PEOPLE_CHANGED:'Changed guest count', TABLES_CHANGED:'Changed linked tables',
   CLEANING:'Cleaning', DELETED:'Deleted', RESTORED:'Restored', SHIFT_CHANGED:'Corrected shift', SHIFT_CLEARED:'Cleared shift'
  };
  const localStamp = at => this.localDate.format(at) + ' · ' + this.localTime.format(at);
  const seatedAt = to?.seatedAt || from?.seatedAt;
  let action = (actions[event.action] || event.action) + ' · ' + transition(p => p.shift || '—');
  if (event.action !== 'SEATED' && Number.isFinite(seatedAt) && seatedAt > 0) {
   action += ' · Originally seated ' + localStamp(seatedAt);
  }
  return [
   event.day, localStamp(event.at),
   transition(members), transition(p => p.server || 'Unassigned'), transition(p => p.people),
   action
  ];
 }

 refresh(selectedTable, resetDate = false) {
  const context = this.getContext();
  if (!context) { this.clear(); return; }
  const {state, config, now, connected} = context;
  // Also reload after the board completes rollover, which may lag the clock.
  const today = HostCore.dayAt(now);
  const archiveKey = today + '/' + state.day + '/' + !!connected;
  if (this.archiveKey !== archiveKey) {
   this.archiveKey = archiveKey;
   this.archive = null;
   this.error = '';
   const request = this.request = {};
   if (!connected) this.error = 'Reconnect to load History Log.';
   else this.readArchive().then(days => {
    if (this.request !== request || !this.getContext()) return;
    this.archive = days;
    this.refresh();
   }).catch(error => {
    if (this.request !== request || !this.getContext()) return;
    this.error = 'History could not be loaded. ' + error.message;
    this.refresh();
   });
  }
  const rendered = this.rendered;
  if (selectedTable === undefined && rendered && rendered.state === state && rendered.config === config &&
      rendered.archive === this.archive && rendered.today === today && rendered.date === this.date.value &&
      rendered.table === this.table.value) return;
  const day = new Date(today + 'T12:00:00Z');
  const days = [];
  for (let i = 0; i < HostCore.historyDayCount; i++) {
   days.push(day.toISOString().slice(0, 10));
   day.setUTCDate(day.getUTCDate() - 1);
  }
  const all = this.archive ? HostCore.historyRows({...state, historyDays:this.archive}, '', now) : [];
  const ids = new Set(config.tables.map(t => t.id));
  for (const event of all) for (const table of HostCore.list(event.tables)) ids.add(table);
  const requestedTable = selectedTable ?? this.table.value;
  if (!this.archive && requestedTable) ids.add(requestedTable);
  const tables = [...ids].sort((a,b) => a.localeCompare(b, 'en', {numeric:true}));
  const periods = [['','Last ' + HostCore.historyDayCount + ' business days'], ['last3','Last 3 business days']];
  this.options(this.date, [...periods, ...days.map(d => [d,d])], resetDate ? '' : this.date.value);
  this.options(this.table, [['','All tables'], ...tables.map(t => [t,t])], requestedTable);
  this.retry.hidden = !this.error;
  if (!this.archive) {
   this.summary.textContent = this.error || 'Loading History Log…';
   this.coverage.textContent = '';
   this.coverage.hidden = true;
   this.results.replaceChildren();
   this.report = null;
   this.rendered = null;
   this.download.disabled = true;
   return;
  }
  const dateFilter = this.date.value, tableFilter = this.table.value;
  let scopeDays = days;
  if (dateFilter === 'last3') scopeDays = days.slice(0,3);
  else if (dateFilter) scopeDays = [dateFilter];
  const events = all.filter(e => scopeDays.includes(e.day) &&
   (!tableFilter || HostCore.list(e.tables).includes(tableFilter)));
  this.rendered = {state,config,archive:this.archive,today,date:dateFilter,table:tableFilter};
  const rows = events.map(event => this.formatRow(event));
  const dateLabel = scopeDays.length === 1 ? scopeDays[0] : scopeDays[scopeDays.length-1] + ' to ' + scopeDays[0];
  const tableLabel = tableFilter || 'All tables';
  const missing = scopeDays.filter(d => d < today && d !== state.day && !Object.prototype.hasOwnProperty.call(this.archive, d)).reverse();
  const coverageNote = missing.length ? 'No archived log available for ' + missing.join(', ') + '.' : '';
  this.coverage.textContent = coverageNote;
  this.coverage.hidden = !coverageNote;
  this.summary.textContent = missing.length === scopeDays.length ? dateLabel + ' · Archive unavailable' : dateLabel + ' · ' + rows.length + (rows.length === 1 ? ' recorded event' : ' recorded events') + ' · Newest first';
  // An empty selection is also exportable, with its date and table scope.
  this.report = {title:'Table History Log', dateLabel, tableLabel, rows, coverageNote};
  this.download.disabled = !!this.exporting;
  const headings = ['Work date','Recorded at','Table','Server','Guests','Action'];
  if (!rows.length) {
   if (missing.length === scopeDays.length) this.results.replaceChildren();
   else {
    const empty = document.createElement('p');
    empty.className = 'table-history-empty';
    empty.textContent = missing.length ? 'No matching activity in the available logs.' : 'No recorded activity for the selected dates and tables.';
    this.results.replaceChildren(empty);
   }
   return;
  }
  this.results.innerHTML = '<div class="table-log-scroll"><table class="table-log"><caption class="sr-only">History Log</caption><thead><tr>' +
   headings.map(label => '<th scope="col">' + label + '</th>').join('') + '</tr></thead><tbody>' +
   rows.map((row,i) => '<tr data-week-history-action="' + esc(events[i].action) + '">' +
    row.map((value,j) => '<td data-label="' + headings[j] + '">' + esc(value) + '</td>').join('') + '</tr>').join('') +
   '</tbody></table></div>';
 }
}
