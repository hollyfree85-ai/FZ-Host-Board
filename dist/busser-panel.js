/* Busser-only controls. The panel never reads or writes the Host database. */
(function () {
  'use strict';

  const labels = {men: "Men’s Restroom", women: "Women’s Restroom", host: 'Come to Host'};
  const states = {pending: 'Pending', ack: 'Acknowledged', done: 'Completed', stale: 'Table changed'};
  const paths = {
    bell: '<path d="M18 9a6 6 0 0 0-12 0c0 6-3 6-3 8h18c0-2-3-2-3-8M10 21h4M12 2v1"/>',
    table: '<path d="M6 10h12M12 10v8M9 18h6M2 7v8h4v4M2 15v4M22 7v8h-4v4M22 15v4"/>',
    men: '<circle cx="12" cy="4" r="2"/><path d="M7 14V9q0-1 1-1h8q1 0 1 1v5M10 12v10M14 12v10"/>',
    women: '<circle cx="12" cy="4" r="2"/><path d="m5 15 3-7h8l3 7M10 12l-2 5h8l-2-5M10 17v5M14 17v5"/>',
    host: '<path d="M3 13v-2a9 9 0 0 1 18 0v5a4 4 0 0 1-4 4h-4M3 12h4v5H4a1 1 0 0 1-1-1zM21 12h-4v5h3M10 20h3"/>',
    phone: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>'
  };
  const svg = key => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[key] + '</svg>';
  const common = `
    :host{font-family:Arial,Helvetica,sans-serif;letter-spacing:normal;text-align:left}
    *{box-sizing:border-box}
    [hidden]{display:none!important}
    button,input{font:inherit}
    button{display:inline-flex;justify-content:center;align-items:center;gap:7px;border:1px solid #b8cbd7;border-radius:10px;padding:8px 12px;min-height:44px;background:#fff;color:#102b42;font-weight:700;line-height:1.18;cursor:pointer;touch-action:manipulation}
    button:disabled{opacity:.53;cursor:default}
    button:active:not(:disabled){transform:translateY(1px)}
    button:focus-visible,input:focus-visible{outline:3px solid #3387ea;outline-offset:2px}
    svg{width:1.4em;height:1.4em;flex:none}
    .primary{background:#006e68;border:1px solid #006760;color:white}
    @media(hover:hover){button:hover:not(:disabled){filter:brightness(.94)}}
  `;
  const markup = `<style>${common}
    :host{display:block;color-scheme:light;background:white;color:#0b233b;font-size:clamp(1rem,1.5vw,1.25rem);line-height:1.35;font-weight:400}
    h2,h3,p{margin:0}
    h2{font-size:1.56em;line-height:1.18;letter-spacing:-.035em}
    h3{font-size:1.1em;letter-spacing:-.015em}
    .bar,.title,.call,.selecthead{display:flex;align-items:center;gap:10px}
    .bar{padding:12px 20px;border-bottom:1px solid #dce5ec;position:sticky;top:0;z-index:1;background:white}
    .bar h2{margin-right:auto}
    #close{min-width:44px;padding:5px;background:transparent;border-color:transparent}
    #share{font-size: .91em;padding-inline:10px}
    .body{padding:17px 20px 20px}
    #fallback{margin:0 0 16px;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:10px;padding:12px;border-radius:10px;background:#e6f6f2;color:#08564e}
    #fallback label{grid-column:1/-1;font-size:.94em;font-weight:700}
    #fallback input{background:white;color:#102b42;min-height:46px;border:1px solid #99afc0;border-radius:9px;min-width:0;width:100%;padding:10px;user-select:text;-webkit-user-select:text}
    .hint,#empty,#setup{color:#486074;font-size:.94em}
    .title{justify-content:space-between;margin-bottom:9px}
    #tables{border-radius:12px;border:1px solid #90c3bc;background:#edf9f6;padding:9px}
    #toggle{border:none;background:transparent;font-size:1.05em;justify-content:flex-start;min-width:0;flex:1;padding:5px}
    #count{border-radius:8px;padding:7px 10px;background:white;color:#006a61;border:1px solid #b4d3cf;font-size:.91em;font-weight:700;line-height:1.25}
    #send{min-width:6.25em}
    .hint{margin:7px 0 11px}
    #grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(82px,1fr));gap:8px;max-height:min(35vh,270px);overflow:auto;overscroll-behavior:contain;padding:4px}
    #grid:empty{display:none}
    #grid button{min-height:52px;padding:7px 3px;font-size:1.05em;gap:3px;overflow-wrap:anywhere}
    #grid button[aria-pressed=true]{background:#00776b;color:white;border-color:#006057}
    #grid button[aria-pressed=true]::before{content:'✓';font-size:.84em}
    #other{display:grid;gap:10px;grid-template-columns:repeat(3,minmax(0,1fr));margin:12px 0 19px}
    #other button{min-height:84px;padding:10px 5px;flex-direction:column;font-size:1em;text-wrap:balance}
    #other svg{color:#0b605d;width:1.58em;height:1.58em}
    #feed{font-size:.88em;font-weight:700;color:#8c3307}
    #feed.up{color:#08734e}
    #feed::before{content:'';background:currentColor;display:inline-block;width:.65em;height:.65em;border-radius:100%;margin-right:.38em;vertical-align:.06em}
    #empty{padding-top:8px}
    #note{padding:9px 12px;border-radius:8px;background:#e2f7ef;color:#115842;margin:0 0 10px;font-weight:700;overflow-wrap:anywhere}
    #note.warn{background:#fff1d9;color:#853c0a}
    #note:empty{display:none}
    .job{border-top:1px solid #dfe6ef}
    .call{padding:12px 0;gap:12px}
    .call strong{font-size:1em;flex:1;min-width:0;overflow-wrap:anywhere}
    .call time{color:#486074;font-size:.9em;font-variant-numeric:tabular-nums}
    .badge{font-size:.88em;font-weight:700;border-radius:7px;padding:5px 9px;line-height:1.25;text-align:center}
    .pending{background:#ffe7b3;color:#764100}
    .ack{background:#ddecff;color:#0e4b96}
    .done{background:#d4f5e6;color:#076740}
    .stale{background:#e8ecf1;color:#425267}
    .items{display:flex;flex-wrap:wrap;gap:6px;padding:0 0 12px 2.1em}
    @media(max-width:540px){
      .body{padding:12px}.bar{padding:8px 10px;gap:4px}h2{font-size:1.22em}
      #other{gap:6px}#other button{font-size:.91rem}
      #share{padding:6px}#share svg,.call svg{display:none}
      .selecthead{gap:6px;flex-wrap:wrap}#send{min-width:4.5em}#toggle{flex:none;padding:1px;width:auto;font-size:1em}
      #count{font-size:.875rem;margin-left:auto}
      .items{padding-left:0}
      .call{gap:7px;display:grid;grid-template-columns:minmax(0,1fr) auto;row-gap:1px}
      .call time{grid-row:2}.call>.badge{grid-row:1/3;grid-column:2}
    }
    @media(max-height:520px) and (orientation:landscape){
      .bar{padding:4px 14px}.body{padding:10px 15px}
      #other button{flex-direction:row;min-height:56px}#other{margin:10px 0}
    }
  </style>
  <div class="bar">
    <h2>Busser calls</h2>
    <button id="share" type="button" hidden>${svg('phone')}Copy Busser link</button>
    <button id="close" type="button" aria-label="Close Busser calls">${svg('close')}</button>
  </div>
  <div class="body">
    <div id="note" role="status" aria-live="polite"></div>
    <p id="setup" role="status" hidden></p>
    <div id="fallback" hidden>
      <label for="staffLink">Copy this private link and share it only with Bussers.</label>
      <button type="button" id="hideLink">Hide</button>
    </div>
    <div id="main" hidden>
      <div class="title"><h3>New call</h3><span id="feed">Offline</span></div>
      <section id="tables">
        <div class="selecthead">
          <button type="button" id="toggle" aria-expanded="false" aria-controls="picker">${svg('table')}Clean Table</button>
          <button type="button" id="count" aria-expanded="false" aria-controls="picker">Select tables</button>
          <button id="send" type="button" class="primary" disabled>Send</button>
        </div>
        <div id="picker" hidden>
          <p id="guide" class="hint"></p>
          <div id="grid" role="group" aria-label="Tables to clean"></div>
        </div>
      </section>
      <div id="other">
        <button type="button" data-call="men">${svg('men')}Clean Men’s Restroom</button>
        <button type="button" data-call="women">${svg('women')}Clean Women’s Restroom</button>
        <button type="button" data-call="host">${svg('host')}Come to Host</button>
      </div>
      <div class="title"><h3>Call status</h3></div>
      <p id="empty">No calls yet.</p><div id="jobs" aria-label="Call status"></div>
    </div>
  </div>`;

  window.FZBusserPanel = function (api) {
    const heading = document.querySelector('#messages h1');
    if (!heading || document.getElementById('fzBusserLauncher')) throw new Error('Busser panel cannot be mounted.');
    const host = document.createElement('span');
    host.id = 'fzBusserLauncher';
    host.hidden = true;
    const trigger = host.attachShadow({mode:'open'});
    trigger.innerHTML = `<style>${common}
      :host{display:inline-block;position:relative;margin-left:16px;vertical-align:middle;width:117px;height:0}
      :host([hidden]){display:none!important}
      button{position:absolute;top:0;left:0;transform:translateY(-50%);min-height:44px;width:100%;padding-inline:6px;border-color:#68d9ca!important;border-radius:10px;font-size:1rem}
      button:active:not(:disabled){transform:translateY(-50%)}
      @media(max-width:460px){:host{display:block;width:110px;height:46px;margin:8px 0 0}button{top:50%}}
      </style><button type="button" class="primary" aria-haspopup="dialog" aria-expanded="false">${svg('bell')}BUSSER</button>`;
    const open = trigger.querySelector('button');
    heading.append(host);
    // A light-DOM dialog keeps the existing Host "update only while idle" check effective.
    const dialog = document.createElement('dialog');
    dialog.id = 'fzBusserDialog';
    dialog.setAttribute('aria-label', 'Busser calls');
    dialog.style.cssText = 'max-width:calc(100vw - 20px);width:min(760px,94vw);max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);padding:0;background:#fff;border:0;overflow:auto;overscroll-behavior:contain';
    const holder = document.createElement('div');
    holder.className = 'fzBusserContent';
    const root = holder.attachShadow({mode:'open'});
    root.innerHTML = markup;
    dialog.append(holder);
    document.body.append(dialog);
    const $ = id => root.getElementById(id);
    const options = Array.from(root.querySelectorAll('[data-call]'));
    const clock = new Intl.DateTimeFormat('en-US', {timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'});
    const chosen = new Map();
    const available = new Map();
    let state = {}, busy = false, active = false, session = 0, linkTimer, messageTimer, gridKey, jobKey;
    function note(message = '', warn = false) {
      clearTimeout(messageTimer);
      $('note').textContent = message;
      $('note').classList.toggle('warn',warn);
      if (message) messageTimer = setTimeout(() => note(),warn ? 6500 : 3700);
    }
    function hideLink() {
      clearTimeout(linkTimer);
      const field = $('staffLink');
      if (field) { field.value = ''; field.remove(); }
      $('fallback').hidden = true;
    }
    function selectLink(link) {
      const field = document.createElement('input');
      field.id = 'staffLink';
      field.type = 'text';
      field.readOnly = true;
      field.autocomplete = 'off';
      field.spellcheck = false;
      field.value = link;
      field.onclick = () => field.select();
      $('hideLink').before(field);
      $('fallback').hidden = false;
      dialog.scrollTop = 0;
      field.focus();
      field.select();
      linkTimer = setTimeout(hideLink,60000);
    }
    const linked = model => !!model.paired && !model.connecting;
    function setPicker(expanded) {
      $('picker').hidden = !expanded;
      for (const id of ['count','toggle']) $(id).setAttribute('aria-expanded',String(expanded));
    }
    function reset() {
      active = false;
      session++;
      chosen.clear();
      open.setAttribute('aria-expanded','false');
      hideLink();
      note();
      setPicker(false);
      $('grid').replaceChildren();
      $('jobs').replaceChildren();
      gridKey = jobKey = null;
    }
    function close() {
      if (dialog.open) dialog.close();
      reset();
    }
    function badge(value, stateName) {
      const tag = document.createElement('span');
      tag.className = 'badge ' + (Object.hasOwn(states,stateName) ? stateName : 'stale');
      tag.textContent = value;
      return tag;
    }
    function drawJobs(jobs) {
      const key = JSON.stringify(jobs);
      if (key === jobKey) return;
      jobKey = key;
      const rows = document.createDocumentFragment();
      for (const j of [...jobs].sort((a,b) => b.created-a.created)) {
        const group = document.createElement('div');
        group.className = 'job';
        const row = document.createElement('div');
        row.className = 'call';
        row.innerHTML = svg(Object.hasOwn(labels,j.kind) ? j.kind : 'table');
        const items = j.items || [], multiple = j.kind === 'table' && items.length > 1;
        const title = document.createElement('strong');
        title.textContent = j.kind === 'table' ? (multiple ? items.length + ' tables' : 'Table ' + (items[0]?.id || '')) : labels[j.kind];
        const time = document.createElement('time');
        time.textContent = clock.format(j.created);
        const completed = items.filter(i => i.state === 'done').length;
        const progress = multiple && completed > 0 && completed < items.length;
        row.append(title,time,badge(progress ? completed+'/'+items.length+' completed' : states[j.state] || 'Check table',j.state));
        group.append(row);
        if (multiple) {
          const list = document.createElement('div');
          list.className = 'items';
          for (const i of items) list.append(badge(i.id+' · '+(states[i.state] || 'Check table'),i.state));
          group.append(list);
        }
        rows.append(group);
      }
      $('empty').hidden = !!jobs.length;
      $('jobs').replaceChildren(rows);
    }
    function paint() {
      if (!active) return;
      const ready = linked(state);
      $('setup').hidden = ready;
      $('main').hidden = $('share').hidden = !ready;
      $('share').disabled = busy || !state.online || !ready;
      if (!ready) {
        $('setup').textContent = state.connecting ? 'Connecting this tablet…' : 'Open the private Host link once on this tablet.';
        hideLink();
        chosen.clear();
        return;
      }
      const live = !!state.online;
      $('feed').classList.toggle('up',live);
      $('feed').textContent = live ? 'Live' : 'Offline';
      for (const b of options) b.disabled = !live || busy;
      const n = chosen.size;
      $('count').textContent = n ? n+' selected' : 'Select tables';
      $('send').textContent = n ? 'Send '+n+(n>1?' tables':' table') : 'Send';
      $('send').disabled = !live || busy || !n;
      $('toggle').disabled = $('count').disabled = busy;
      $('guide').textContent = available.size ? 'Select one or more tables marked Cleaning.' : 'No unassigned tables marked Cleaning. Use Clean on the Floor first.';
      const key = JSON.stringify([...available.keys()]);
      if (key !== gridKey) {
        gridKey = key;
        const frag = document.createDocumentFragment();
        for (const id of available.keys()) {
          const b = document.createElement('button');
          b.type = 'button';
          b.dataset.table = b.textContent = id;
          b.onclick = () => {
            if (!active || !linked(state) || !available.has(id) || !state.online || busy) return;
            if (chosen.has(id)) chosen.delete(id);
            else chosen.set(id,available.get(id));
            paint();
          };
          frag.append(b);
        }
        $('grid').replaceChildren(frag);
      }
      for (const b of $('grid').children) {
        b.disabled = !live || busy;
        b.setAttribute('aria-pressed',String(chosen.has(b.dataset.table)));
      }
      drawJobs(state.jobs || []);
    }
    function update(model) {
      const previous = state;
      state = model;
      host.hidden = !model.authorized;
      if (!model.authorized) {
        if (active) close();
        return;
      }
      const assigned = new Set();
      for (const j of model.jobs || []) {
        if (j.kind === 'table') for (const i of j.items || []) if (['pending','ack'].includes(i.state)) assigned.add(i.id);
      }
      available.clear();
      for (const t of model.tables || []) if (t.cycle && !assigned.has(t.id)) available.set(t.id,t.cycle);
      if (!active) return;
      if (!linked(model) && linked(previous)) { session++; hideLink(); note(); }
      for (const [id,cycle] of chosen) {
        if (available.get(id) !== cycle || !model.online) {
          chosen.clear();
          if (!busy) note('The Floor changed. Select the current tables again.',true);
          break;
        }
      }
      if (model.error && model.error !== previous.error) note(model.error,true);
      paint();
    }
    async function perform(action, success) {
      if (!active || !state.authorized || busy) return;
      const run = session;
      busy = true;
      note();
      paint();
      try {
        const result = await action();
        if (active && run === session && state.authorized) success(result);
      } catch (e) {
        if (active && run === session) note(e?.message || 'Unable to confirm. Check call status before trying again.',true);
      } finally {
        busy = false;
        paint();
      }
    }
    function send(kind) {
      if (!linked(state) || !state.online) return;
      const ids = kind === 'table' ? Array.from(chosen.keys()) : [];
      if (kind === 'table' && (!ids.length || ids.some(id => chosen.get(id) !== available.get(id)))) return;
      void perform(() => api.send(kind,ids),() => {
        if (kind === 'table') { chosen.clear(); setPicker(false); }
        note((kind === 'table' ? ids.join(', ') : labels[kind]) + ' · Call sent');
      });
    }
    open.onclick = () => {
      if (!state.authorized || active) return;
      active = true;
      open.setAttribute('aria-expanded','true');
      if (state.error) note(state.error,true);
      paint();
      dialog.showModal();
      dialog.scrollTop = 0;
      $('close').focus();
    };
    dialog.addEventListener('close',() => { if (!dialog.open && active) reset(); });
    $('close').onclick = close;
    $('share').onclick = () => {
      if (!linked(state) || !state.online || busy) return;
      hideLink();
      const run = session;
      void perform(async () => {
        const link = await api.share();
        if (!active || run !== session || !state.authorized || !linked(state)) return;
        if (typeof link !== 'string' || !/^https:\/\/[^\s]+$/i.test(link)) {
          throw new Error('Unable to get a private Busser link. Try again.');
        }
        try {
          await navigator.clipboard.writeText(link);
          return null;
        } catch {
          // Clipboard permission or transient user activation may be unavailable.
          return link;
        }
      },link => {
        if (link) selectLink(link);
        else note('Busser link copied. Share only with Bussers.');
      });
    };
    $('hideLink').onclick = hideLink;
    $('toggle').onclick = $('count').onclick = () => setPicker($('picker').hidden);
    $('send').onclick = () => send('table');
    for (const b of options) b.onclick = () => send(b.dataset.call);
    return {update,close};
  };
})();
