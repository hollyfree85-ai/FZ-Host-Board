const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

const source = file => fs.readFileSync(path.resolve(__dirname, '../dist', file), 'utf8');
const afterRequest = () => new Promise(resolve => setImmediate(resolve));
const ids = ['A1','D2','C6','H3'];
const cleaning = id => ({id,cycle:'cleaning-' + id});
const tableCall = (...states) => ({
  id:'t1', kind:'table', state:states.includes('ack') ? 'ack' : states[0],
  created:Date.now(), items:states.map((state,i) => ({id:ids[i],state}))
});
const others = ['men','women','host'];

function mount(t, overrides = {}) {
  const {window:w} = new JSDOM(source('index.html'),{runScripts:'outside-only'});
  t.after(() => w.close());
  w.HTMLDialogElement.prototype.showModal = function(){ this.setAttribute('open',''); };
  w.HTMLDialogElement.prototype.close = function(){ this.removeAttribute('open'); this.dispatchEvent(new w.Event('close')); };
  const d = w.document;
  const original = () => [...d.querySelectorAll('nav, #messages > :not(h1)')].map(n => n.outerHTML);
  const before = original();
  const draft = d.querySelector('#dailyMotivationText');
  draft.value = 'In progress';
  w.eval(source('busser-panel.js'));
  const sent = [];
  const api = {
    async send(kind, selection) { sent.push([kind,[...selection]]); },
    ...overrides
  };
  const panel = w.FZBusserPanel(api);
  const launch = d.querySelector('#messages h1 > #fzBusserLauncher');
  const open = launch.shadowRoot.querySelector('button');
  const dialog = d.getElementById('fzBusserDialog');
  const root = dialog.querySelector('.fzBusserContent').shadowRoot;
  const get = id => root.getElementById(id);
  const call = kind => root.querySelector('[data-call="'+kind+'"]');
  const select = id => root.querySelector('[data-table="'+id+'"]').click();
  let model = {authorized:true,paired:true,online:true,tables:ids.map(cleaning),jobs:[]};
  function update(values = {}) {
    model = {...model,...values};
    panel.update(model);
  }
  function unchanged() {
    assert.deepEqual(original(),before);
    assert.equal(draft,d.getElementById('dailyMotivationText'));
    assert.equal(draft.value,'In progress');
    assert.equal(d.querySelector('#messages h1').textContent,'Message server');
    assert.equal(d.querySelectorAll('#messages h1 > *').length,1);
    assert.equal(d.querySelector('#messages [data-call]'),null);
  }
  return {d,w,get,call,select,open,launch,dialog,update,panel,sent,unchanged};
}

test('BUSSER is isolated in Message and follows the existing session gate', t => {
  const {launch,open,dialog,get,update,panel,unchanged} = mount(t);
  assert(launch.hidden);
  update({authorized:false});
  open.click();
  assert(!dialog.open);
  update({authorized:true});
  assert(!launch.hidden);
  assert.equal(open.textContent,'BUSSER');
  open.click();
  assert(dialog.open);
  assert(!get('main').hidden);
  unchanged();
  update({authorized:false});
  assert(!dialog.open && launch.hidden);
  update({authorized:true});
  open.click();
  panel.close();
  assert(!dialog.open);
  unchanged();
});

const staffUrl = 'https://example.test/busser/#staff=demo%3D';

test('Host is linked automatically with no editable inputs or code prompts', t => {
  const {open,get,update,call,dialog,sent} = mount(t);
  update({paired:false,online:false,connecting:false});
  open.click();
  const panel = dialog.querySelector('.fzBusserContent').shadowRoot;
  assert(!get('setup').hidden && get('main').hidden && get('share').hidden);
  assert.equal(get('setup').textContent,'Open the private Host link once on this tablet.');
  assert.equal(panel.querySelector('input, textarea, form'),null);
  assert.doesNotMatch(panel.textContent,/activation code|pair phone|one-time code/i);
  update({paired:true,online:true,connecting:true});
  assert.match(get('setup').textContent,/Connecting/);
  assert(get('share').hidden && get('main').hidden);
  call('men').click();
  assert.deepEqual(sent,[]);
  update({connecting:false});
  assert(get('setup').hidden && !get('main').hidden && !get('share').hidden);
  assert.equal(get('share').textContent,'Copy Busser link');
  assert.equal(panel.querySelector('input, textarea, form'),null);
});

test('Copy Busser link passes the exact staff URL to the clipboard once and never displays it', async t => {
  const requests = [], copied = [];
  const {open,get,update,w,unchanged} = mount(t,{
    async share() { requests.push('share'); return staffUrl; }
  });
  Object.defineProperty(w.navigator,'clipboard',{value:{async writeText(text){ copied.push(text); }}});
  update();
  open.click();
  get('share').click();
  get('share').click();
  await afterRequest();
  assert.deepEqual(requests,['share']);
  assert.deepEqual(copied,[staffUrl]);
  assert.match(get('note').textContent,/Busser link copied/);
  assert(get('fallback').hidden);
  assert.equal(get('staffLink'),null);
  unchanged();
});

for (const clipboard of ['unavailable','denied']) {
  test('Clipboard '+clipboard+' selects a readonly link, removed on hide, unlink or close', async t => {
    const {w,open,get,update,panel} = mount(t,{async share(){return staffUrl;}});
    if (clipboard === 'denied') {
      Object.defineProperty(w.navigator,'clipboard',{value:{async writeText(){throw Error('Denied');}}});
    }
    update();
    open.click();
    for (const clear of [() => get('hideLink').click(), () => update({paired:false}), () => panel.close()]) {
      update({paired:true});
      get('share').click();
      await afterRequest();
      const field = get('staffLink');
      assert(!get('fallback').hidden);
      assert(field.readOnly);
      assert.equal(field.value,staffUrl);
      assert.equal(field.selectionStart,0);
      assert.equal(field.selectionEnd,staffUrl.length);
      assert.doesNotMatch(get('note').textContent,/copied/);
      clear();
      assert.equal(field.value,'');
      assert.equal(get('staffLink'),null);
      assert(get('fallback').hidden);
    }
  });
}

test('A pending share request cannot copy or display the link in another session', async t => {
  let resolve;
  const copied = [];
  const {update,open,get,w} = mount(t,{share:() => new Promise(done => {resolve=done;})});
  Object.defineProperty(w.navigator,'clipboard',{value:{async writeText(text){copied.push(text);}}});
  update();
  open.click();
  get('share').click();
  update({authorized:false});
  update({authorized:true});
  open.click();
  resolve(staffUrl);
  await afterRequest();
  assert.deepEqual(copied,[]);
  assert(get('fallback').hidden);
  assert.equal(get('staffLink'),null);
  assert(!get('share').disabled);
});

test('A1, D2, C6 and H3 are a single send. Other calls are independent. Double taps are ignored', async t => {
  const {open,get,update,select,sent,call,unchanged} = mount(t);
  update({tables:[...ids.map(cleaning),{id:'Reserved',cycle:null},{id:'Seated',cycle:null},cleaning('A1')]});
  open.click();
  get('toggle').click();
  assert(!get('picker').hidden);
  assert.deepEqual([...get('grid').children].map(el => el.textContent),ids);
  ids.forEach(select);
  assert.equal(get('send').textContent,'Send 4 tables');
  get('send').click();
  get('send').click();
  await afterRequest();
  assert(get('picker').hidden);
  assert(get('send').disabled);
  for (const kind of others) {
    call(kind).click();
    call(kind).click();
    await afterRequest();
  }
  assert.deepEqual(sent,[['table',ids],...others.map(kind => [kind,[]])]);
  unchanged();
});

test('New call statuses preserve other tasks, show partial completion and exclude assigned tables', t => {
  const {open,get,update} = mount(t);
  const men = {id:'m1',kind:'men',state:'pending',created:Date.now()-60000,items:[]};
  update({jobs:[men,tableCall('pending','pending','pending','pending')]});
  open.click();
  get('count').click();
  assert.equal(get('grid').childElementCount,0);
  assert.equal(get('jobs').querySelectorAll('.pending').length,6);
  update({jobs:[men,tableCall('done','ack','stale','ack')],tables:[cleaning('D2'),cleaning('H3')]});
  assert.equal(get('jobs').childElementCount,2);
  assert.equal(get('jobs').querySelector('.call .badge').textContent,'1/4 completed');
  assert.deepEqual([...get('jobs').querySelectorAll('.items .badge')].map(e => e.textContent),
    ['A1 · Completed','D2 · Acknowledged','C6 · Table changed','H3 · Acknowledged']);
  update({jobs:[{...men,state:'ack'},tableCall('done','done','done','done')],tables:[]});
  assert.equal(get('jobs').querySelector('.call .badge').textContent,'Completed');
  assert.match(get('jobs').lastChild.textContent,/Acknowledged/);
});

test('A different Cleaning cycle or lost connection invalidates the selection before send', t => {
  const {open,get,update,select,call,sent} = mount(t);
  update();
  open.click();
  get('count').click();
  select('A1');
  select('D2');
  update({tables:[cleaning('A1'),{id:'D2',cycle:'next-party'}]});
  assert.equal(get('grid').querySelectorAll('[aria-pressed=true]').length,0);
  assert(get('send').disabled);
  assert.match(get('note').textContent,/Floor changed/);
  select('D2');
  update({online:false});
  for (const button of [get('send'),get('share'),...others.map(call)]) {
    assert(button.disabled);
    button.click();
  }
  assert.deepEqual(sent,[]);
  update({online:true});
  assert(get('send').disabled);
  assert.equal(get('feed').textContent,'Live');
});

test('Dynamic labels and failed requests render as plain text with no false confirmation', async t => {
  const id = '<img src=x>';
  const {open,get,update,call} = mount(t,{async send(){throw Error('Check <i>connection</i>');}});
  update({tables:[cleaning(id)],jobs:[{...tableCall('done'),items:[{id,state:'done'}]}]});
  open.click();
  assert.equal(get('grid').textContent,id);
  assert(get('jobs').textContent.includes(id));
  assert(!get('jobs').querySelector('img') && !get('grid').querySelector('img'));
  call('host').click();
  await afterRequest();
  assert.equal(get('note').textContent,'Check <i>connection</i>');
  assert(!get('note').querySelector('i'));
  assert(!call('host').disabled);
});
