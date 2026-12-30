const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{webcrypto}=require('node:crypto');
const {JSDOM,ResourceLoader,VirtualConsole}=require('jsdom');const C=require('../dist/core.js');const ROOT=path.resolve(__dirname,'../dist'),NOW=Date.parse('2026-10-21T22:00:00Z');const pause=n=>new Promise(r=>setTimeout(r,n));const clone=v=>JSON.parse(JSON.stringify(v??null));
function fixture(now=NOW){const cfg={tables:JSON.parse(fs.readFileSync(ROOT+'/seed-tables.json')),servers:JSON.parse(fs.readFileSync(ROOT+'/seed-servers.json')),formations:JSON.parse(fs.readFileSync(ROOT+'/seed-formations.json'))};const live=C.initial(cfg,now);live.shifts.PM={formation:'test',rows:[{id:'aj',server:'A.J.',section:'2',cut:false,beeper:'',barAuto:true,entries:[]},{id:'bar',server:'Sarah Kibler',section:'BAR',cut:false,beeper:'',barAuto:true,entries:[]}],assignments:{B2:'aj',B3:'aj'}};const data={app:{config:cfg,live}},listeners=new Set(),commits=[];let version=0,delay=15;
 const read=parts=>clone(parts.reduce((v,k)=>v?.[k],data));const set=(parts,value)=>{let target=data;for(const p of parts.slice(0,-1))target=target[p]??={};if(value===null)delete target[parts.at(-1)];else target[parts.at(-1)]=clone(value);version++;for(const l of listeners){if(l.parts[0]==='.info')continue;const value=read(l.parts);if(l.event==='value')queueMicrotask(()=>l.fn(snapshot(value,l.parts.at(-1))));else for(const [key,v]of Object.entries(value||{}))if(!l.seen.has(key)){l.seen.add(key);queueMicrotask(()=>l.fn(snapshot(v,key)));}}};
 const snapshot=(value,key='')=>({key,val:()=>clone(value),exists:()=>value!=null});
 function ref(parts){return {child:p=>ref([...parts,...p.split('/')]),on(event,fn){const l={parts,event,fn,seen:new Set(),ready:false};listeners.add(l);const v=parts[0]==='.info'?parts[1]==='connected'?true:0:read(parts);if(event==='value')queueMicrotask(()=>{l.ready=true;fn(snapshot(v,parts.at(-1)));});else for(const [key,value]of Object.entries(v||{})){l.seen.add(key);queueMicrotask(()=>fn(snapshot(value,key)));}},off(event,fn){for(const l of listeners)if(l.fn===fn)listeners.delete(l);},onDisconnect:()=>({remove:async()=>{}}),get:async()=>snapshot(read(parts)),set:async v=>{set(parts,v);},remove:async()=>{set(parts,null);},update:async patch=>{for(const [key,value]of Object.entries(patch))set([...parts,...key.split('/')],value);},push:async value=>{const key='key_'+webcrypto.randomUUID();set([...parts,key],value);return ref([...parts,key]);},orderByKey(){return this;},limitToLast(){return this;},transaction:async(fn,cb,applyLocally)=>{assert.equal(applyLocally,false,'operations suppress unconfirmed local events');for(let attempts=0;attempts<30;attempts++){const complete=parts.length!==1||[...listeners].some(l=>l.event==='value'&&l.parts.join('/')===parts.join('/')&&l.ready);const v=version,value=fn(complete?read(parts):null);if(value===undefined)return {committed:false,snapshot:snapshot(read(parts))};await pause(delay);if(v!==version)continue;set(parts,value);commits.push({path:parts.join('/'),revision:value.revision});return {committed:true,snapshot:snapshot(value)};}throw Error('Fixture contention');}};}
 const db={ref:p=>ref(p.split('/'))},firebase={apps:[],initializeApp(){const app={name:'fz-host-next',database:()=>db};this.apps.push(app);return app;}};return {data,firebase,commits,setDelay:n=>delay=n};}
class Resources extends ResourceLoader{fetch(url){const u=new URL(url);if(u.origin!=='https://fzhost.test')throw Error('External QA traffic blocked');if(u.pathname.endsWith('firebase-app-compat.js'))return Promise.resolve(Buffer.from('window.firebase=window.__fixtureFirebase'));if(u.pathname.endsWith('firebase-database-compat.js'))return Promise.resolve(Buffer.from(''));return Promise.resolve(fs.readFileSync(ROOT+u.pathname));}}
async function waitFor(fn,label,ms=6000){const end=Date.now()+ms;while(Date.now()<end){if(fn())return;await pause(10);}throw Error('Timed out: '+label);}
async function page(shared=fixture(),now=NOW,options={}){const errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!/CSS stylesheet|navigation \(except/.test(e.message))errors.push(e.message);});const dom=new JSDOM(fs.readFileSync(ROOT+'/index.html','utf8'),{url:'https://fzhost.test/index.html',resources:new Resources(),runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){const RealDate=Date;w.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};Object.defineProperty(w,'crypto',{value:webcrypto});w.TextEncoder=TextEncoder;w.__fixtureFirebase=shared.firebase;if(shared.SpeechRecognition)w.SpeechRecognition=shared.SpeechRecognition;w.fetch=async()=>({ok:true,json:async()=>({...options,databaseURL:'https://fixture.test',path:'app'})});w.confirm=()=>true;w.prompt=()=>null;w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};w.HTMLMediaElement.prototype.play=async()=>{};w.HTMLMediaElement.prototype.pause=()=>{};}});try{await waitFor(()=>dom.window.FZHostApp?.state&&dom.window.document.getElementById('connection').textContent==='LIVE','LIVE bootstrap',12000);}catch(error){const diagnostics=errors.join('; ')+' '+dom.window.document.getElementById('notice')?.textContent;dom.window.close();throw Error(error.message+' '+diagnostics);}return {w:dom.window,dom,shared,errors};}
async function enterLogRole(p,value){const d=p.w.document;d.querySelector('[data-entry-role="'+value+'"]').click();if(d.getElementById('firstPasswordForm')){d.getElementById('firstPassword').value='TestingOnly123';d.getElementById('firstPasswordConfirm').value='TestingOnly123';d.getElementById('firstPasswordForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));}else{d.getElementById('managerPassword').value='TestingOnly123';d.getElementById('roleForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));}await waitFor(()=>d.getElementById('role').value===value&&!d.getElementById('modal').open,value+' login');}

// Restaurant's reported case: two manual skips, F6 (one turn), R7 (two turns),
// two more manual skips that belong before F6. All fixtures run locally only.
function brandiFixture({repeatF6=false,tail=true}={}){
 const shared=fixture(),cfg=shared.data.app.config;
 let s=C.initial(cfg,NOW),at=NOW-3600000;
 const row=(id,server,section)=>({id,server,section,cut:false,barAuto:true,entries:[]});
 s.shifts.AM={formation:'2 SERVER - 2',rows:[row('emily','Emily','2-4'),row('brandi','Brandi','3-5'),row('angela','Angela','BAR')],assignments:{A1:'emily',F6:'brandi',R7:'brandi','Bar 1':'angela'}};
 s.shifts.PM={formation:'test',rows:[row('pm','PM Employee','2')],assignments:{B2:'pm'}};
 const apply=(type,id,values={})=>{
  const shift=values.shift||'AM';
  s=C.reduce(s,{type,id,at:at+=1000,day:C.dayAt(at),shift,...values},cfg);
 };
 apply('SKIP','pm-skip',{rowId:'pm',shift:'PM',count:1});
 apply('SKIP','first-skip',{rowId:'brandi',count:2});
 apply('SEAT','f6-first',{rowId:'brandi',table:'F6',people:4,secondary:[]});
 apply('SEAT','r7-party',{rowId:'brandi',table:'R7',people:6,secondary:[]});
 if(repeatF6){
  apply('STATUS','f6-ready',{table:'F6',status:'ready'});
  at+=600000;apply('SEAT','f6-second',{rowId:'brandi',table:'F6',people:3,secondary:[]});
 }
 if(tail)apply('SKIP','tail-skip',{rowId:'brandi',count:2});
 shared.data.app.live=s;
 return shared;
}
const boardRow=p=>p.w.FZHostApp.state.shifts.AM.rows.find(r=>r.id==='brandi');
const brandiCard=p=>p.w.document.querySelector('[data-skip-before="brandi"]').closest('.board-row');
const boxLabels=p=>[...brandiCard(p).querySelectorAll('.turn:not(.empty) b')].map(e=>e.textContent);
const entryOrder=p=>clone(boardRow(p).entries.map(e=>e.id));
const liveWrites=s=>s.commits.filter(c=>c.path==='app/live').length;
const controls=p=>{
 const d=p.w.document;return {dialog:d.getElementById('modal'),target:d.getElementById('skipBeforeTarget'),mode:d.getElementById('skipBeforeMode'),count:d.getElementById('skipBeforeCount'),preview:d.getElementById('skipBeforePreview'),save:d.getElementById('saveSkipBefore'),cancel:d.getElementById('cancelSkipBefore')};
};
function change(p,element,value){element.value=value;element.dispatchEvent(new p.w.Event('input',{bubbles:true}));element.dispatchEvent(new p.w.Event('change',{bubbles:true}));}
async function enterAM(p,role='Manager'){
 if(role==='Front Host')p.w.document.querySelector('[data-entry-role="Front Host"]').click();else await enterLogRole(p,role);
 if(p.w.document.getElementById('shift').value!=='AM')p.w.document.getElementById('shiftBadge').click();
 await waitFor(()=>p.w.document.getElementById('shift').value==='AM'&&p.w.document.getElementById('shiftBadge').textContent==='AM','AM selected');
 p.w.FZHostApp.pane('board');
}
function openSkipBefore(p){
 brandiCard(p).querySelector('[data-skip-before="brandi"]').click();
 assert.equal(p.w.document.getElementById('modalTitle').textContent,'Skip Before Table');
 const els=controls(p);assert(els.dialog.open);return els;
}
function protectedState(p){
 const s=p.w.FZHostApp.state;
 return clone({tables:s.tables,parties:s.parties,undo:s.undo,tableHistory:s.tableHistory,otherRows:s.shifts.AM.rows.filter(r=>r.id!=='brandi'),pm:s.shifts.PM,assignments:s.shifts.AM.assignments,deferredTurns:s.shifts.AM.deferredTurns});
}

test('actual DOM: SKIP BEFORE moves two trailing SKIPs exactly before F6; two tables, seven turns preserved on both tablets',async()=>{
 const shared=brandiFixture(),a=await page(shared),b=await page(shared);
 try{
  await enterAM(a);await enterAM(b,'Front Host');
  const baseline=protectedState(a),entries=clone(boardRow(a).entries),startWrites=liveWrites(shared);
  for(const p of [a,b])assert.deepEqual(boxLabels(p),['SKIP','SKIP','F6','R7','R7','SKIP','SKIP']);
  const {target,mode,count,preview,save}=openSkipBefore(a);
  assert.equal(target.value,'f6-first');assert.equal(mode.value,'move');
  change(a,count,'2');
  assert.match(preview.textContent,/2 tables\s*·\s*7 turns/i);
  assert.match(preview.textContent,/SKIP\s*·\s*SKIP\s*·\s*SKIP\s*·\s*SKIP\s*·\s*F6/);
  assert.equal(liveWrites(shared),startWrites,'preview alone must not commit');
  assert.equal(save.disabled,false);save.click();save.click(); // rapid repeat must not duplicate
  const expected=['first-skip','first-skip_1','tail-skip','tail-skip_1','f6-first','r7-party'];
  await waitFor(()=>!a.w.FZHostApp.connection.busy&&JSON.stringify(entryOrder(b))===JSON.stringify(expected),'move confirmed across both tablets');
  assert.equal(controls(a).dialog.open,false);
  for(const p of [a,b]){
   assert.deepEqual(entryOrder(p),expected);assert.deepEqual(boxLabels(p),['SKIP','SKIP','SKIP','SKIP','F6','R7','R7']);
   assert.match(brandiCard(p).querySelector('.row-meta').textContent,/2 tables\s*·\s*7 turns/i);
   assert.deepEqual(protectedState(p),baseline);
   assert.equal(p.w.FZHostApp.state.receipts[Object.keys(p.w.FZHostApp.state.receipts).find(id=>p.w.FZHostApp.state.receipts[id].type==='SKIP_BEFORE')].type,'SKIP_BEFORE');
   assert.deepEqual(p.errors,[]);
  }
  assert.equal(liveWrites(shared),startWrites+1);
  assert.deepEqual(clone(boardRow(a).entries),expected.map(id=>entries.find(e=>e.id===id)),'move preserves IDs, timestamps and full original entry records');
 }finally{await pause(40);a.dom.window.close();b.dom.window.close();}
});

test('actual DOM: Add New SKIPs before a historical F6 selects entry ID rather than duplicate table name and preserves both parties',async()=>{
 const shared=brandiFixture({repeatF6:true,tail:false}),p=await page(shared);
 try{
  await enterAM(p,'Owner');
  const baseline=protectedState(p),before=entryOrder(p),startWrites=liveWrites(shared);
  assert.equal(p.w.FZHostApp.state.parties['f6-first'],undefined,'first F6 is historical');
  assert.equal(p.w.FZHostApp.state.tables.F6.partyId,'f6-second','second F6 is seated');
  const {target,mode,count,preview,save}=openSkipBefore(p);
  const opts=[...target.options].filter(o=>o.textContent.includes('F6'));
  assert.deepEqual(opts.map(o=>o.value),['f6-first','f6-second']);
  assert.notEqual(opts[0].textContent,opts[1].textContent,'different turn positions distinguish reused table names');
  change(p,target,'f6-first');change(p,mode,'add');change(p,count,'2');
  assert.match(preview.textContent,/3 tables\s*·\s*8 turns/i);
  assert.equal(save.disabled,false);save.click();
  await waitFor(()=>!p.w.FZHostApp.connection.busy&&boardRow(p).entries.length===before.length+2,'new SKIPs inserted');
  const entries=boardRow(p).entries;
  assert.deepEqual(clone(entries.filter(e=>before.includes(e.id)).map(e=>e.id)),before,'original entry order unchanged');
  assert.deepEqual(boxLabels(p),['SKIP','SKIP','SKIP','SKIP','F6','R7','R7','F6']);
  assert.deepEqual(clone(entries.slice(2,4).map(e=>e.kind)),['manual','manual']);
  assert.deepEqual(protectedState(p),baseline);assert.equal(liveWrites(shared),startWrites+1);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});

test('actual DOM: existing ordinary append SKIP and click red party cell retain original behavior; Cancel makes no writes',async()=>{
 const shared=brandiFixture(),p=await page(shared);
 try{
  await enterAM(p);
  const baseline=protectedState(p),before=entryOrder(p),startWrites=liveWrites(shared);
  const controlsBefore=openSkipBefore(p);change(p,controlsBefore.count,'2');controlsBefore.cancel.click();
  assert.equal(controlsBefore.dialog.open,false);assert.equal(liveWrites(shared),startWrites);assert.deepEqual(entryOrder(p),before);
  p.w.prompt=()=>'2';brandiCard(p).querySelector('[data-skip="brandi"]').click();
  await waitFor(()=>!p.w.FZHostApp.connection.busy&&boardRow(p).entries.length===before.length+2,'normal skip append');
  assert.deepEqual(entryOrder(p).slice(0,before.length),before);
  assert.deepEqual(boxLabels(p),['SKIP','SKIP','F6','R7','R7','SKIP','SKIP','SKIP','SKIP']);
  assert.equal(liveWrites(shared),startWrites+1);
  const d=p.w.document;d.querySelector('[data-party-table="F6"]').click();
  assert.equal(d.getElementById('floor').classList.contains('active'),true);
  assert.equal(d.getElementById('tableDialog').open,true);
  assert.equal(d.querySelector('#map [data-table="F6"]').classList.contains('selected'),true);
  await pause(150);await waitFor(()=>!p.w.FZHostApp.connection.busy,'floor focus delivered');
  assert.deepEqual(protectedState(p).tables,baseline.tables);assert.deepEqual(protectedState(p).parties,baseline.parties);
  assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});

test('actual DOM: an edit made on another tablet invalidates an open SKIP BEFORE preview',async()=>{
 const shared=brandiFixture(),a=await page(shared),b=await page(shared);
 try{
  await enterAM(a);await enterAM(b,'Front Host');
  const {count,save}=openSkipBefore(a);change(a,count,'2');assert.equal(save.disabled,false);
  const before=entryOrder(a);
  b.w.prompt=()=>'1';brandiCard(b).querySelector('[data-skip="brandi"]').click();
  await waitFor(()=>entryOrder(a).length===before.length+1&&!b.w.FZHostApp.connection.busy,'concurrent table state delivered');
  const changedOrder=entryOrder(a),baseline=protectedState(a),writes=liveWrites(shared);
  if(!save.disabled)save.click();
  await pause(90);
  assert.equal(liveWrites(shared),writes,'stale SKIP BEFORE cannot commit');
  assert.deepEqual(entryOrder(a),changedOrder);
  assert.deepEqual(protectedState(a),baseline);
  assert.equal(controls(a).dialog.open,true,'review remains open on conflict');
  if(!save.disabled)assert.match(a.w.document.getElementById('toast').textContent,/changed|reopen|review/i);
  controls(a).cancel.click();
  const second=openSkipBefore(a);
  const sameEntries=entryOrder(a);
  await b.w.FZHostApp.send('ROW_EDIT',{rowId:'brandi',section:'3'});
  await waitFor(()=>boardRow(a).section==='3'&&!b.w.FZHostApp.connection.busy,'remote row identity changed');
  assert.deepEqual(entryOrder(a),sameEntries,'the second conflict must not depend on changed entries');
  const identityWrites=liveWrites(shared),identityState=protectedState(a);
  if(!second.save.disabled)second.save.click();
  await pause(90);
  assert.equal(liveWrites(shared),identityWrites,'stale section cannot commit even with identical entries');
  assert.deepEqual(entryOrder(a),sameEntries);
  assert.deepEqual(protectedState(a),identityState);
  assert.equal(second.dialog.open,true);
  assert.match(a.w.document.getElementById('toast').textContent,/changed|reopen|review/i);
  assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{await pause(40);a.dom.window.close();b.dom.window.close();}
});

test('actual DOM: Front Host cannot correct historical SKIP entries; Manager authorized without affecting existing controls',async()=>{
 const shared=brandiFixture(),p=await page(shared);
 try{
  await enterAM(p,'Front Host');
  const d=p.w.document,before=entryOrder(p),startWrites=liveWrites(shared);
  const button=d.querySelector('[data-skip-before="brandi"]');
  if(button)button.click();
  assert.equal(d.getElementById('modal').open,false);
  assert.equal(liveWrites(shared),startWrites);
  assert.deepEqual(entryOrder(p),before);
  await assert.rejects(p.w.FZHostApp.send('SKIP_BEFORE',{rowId:'brandi',beforeEntryId:'f6-first',expectedServer:'Brandi',expectedSection:'3-5',expectedEntries:clone(boardRow(p).entries.map(e=>[e.id,e.kind,e.primary||'',e.people||0])),moveEntryIds:['tail-skip']}),/Manager|Owner|authoriz/i);
  assert.equal(liveWrites(shared),startWrites);
  await enterLogRole(p,'Manager');
  await waitFor(()=>d.getElementById('shift').value==='AM','manager retains selected shift');
  const {dialog,cancel}=openSkipBefore(p);assert.equal(dialog.open,true);cancel.click();
  assert.equal(dialog.open,false);assert.deepEqual(entryOrder(p),before);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});

test('actual DOM: SKIP BEFORE excludes BAR and mixed BAR rows; BAR ordinary SKIP and AUTO SKIP are unchanged',async()=>{
 const shared=fixture(),p=await page(shared);
 try{
  await enterLogRole(p,'Manager');
  const d=p.w.document;
  if(d.getElementById('shift').value!=='PM')d.getElementById('shiftBadge').click();
  await waitFor(()=>d.getElementById('shift').value==='PM','PM selected');
  p.w.FZHostApp.pane('board');
  await p.w.FZHostApp.send('SEAT',{table:'Bar 1',rowId:'bar',people:1,secondary:[]});
  await p.w.FZHostApp.send('SEAT',{table:'Bar 2',rowId:'bar',people:1,secondary:[]});
  await p.w.FZHostApp.send('SEAT',{table:'B2',rowId:'aj',people:2,secondary:[]});
  const bar=()=>p.w.FZHostApp.state.shifts.PM.rows.find(r=>r.id==='bar');
  const autos=()=>bar().entries.filter(e=>e.kind==='auto').length;
  const manuals=()=>bar().entries.filter(e=>e.kind==='manual').length;
  const toggle=()=>d.querySelector('[data-bar-toggle="bar"]');
  const checkNoBefore=()=>assert.equal(d.querySelector('[data-skip-before="bar"]'),null);
  assert.equal(autos(),1);
  checkNoBefore();
  assert.equal(d.querySelector('[data-skip-before="aj"]').disabled,false,'only the server row exposes the correction');
  assert.equal(toggle().textContent,'AUTO SKIP ON');
  p.w.prompt=()=>'1';d.querySelector('[data-skip="bar"]').click();
  await waitFor(()=>!p.w.FZHostApp.connection.busy&&manuals()===1,'traditional BAR manual skip');
  assert.equal(autos(),1);
  const before=clone(bar()),writes=liveWrites(shared);
  await assert.rejects(p.w.FZHostApp.send('SKIP_BEFORE',{
   rowId:'bar',beforeEntryId:bar().entries.find(e=>e.kind==='party').id,expectedServer:bar().server,
   expectedSection:bar().section,expectedEntries:clone(bar().entries.map(e=>[e.id,e.kind,e.primary||'',e.people||0])),count:1
  }),/BAR|server section/i);
  assert.deepEqual(clone(bar()),before);
  assert.equal(liveWrites(shared),writes);
  toggle().click();await waitFor(()=>!p.w.FZHostApp.connection.busy&&autos()===0,'BAR auto skip off');
  assert.equal(toggle().textContent,'AUTO SKIP OFF');assert.equal(manuals(),1);
  toggle().click();await waitFor(()=>!p.w.FZHostApp.connection.busy&&autos()===1,'BAR auto skip restored');
  assert.equal(toggle().textContent,'AUTO SKIP ON');assert.equal(manuals(),1);
  await p.w.FZHostApp.send('ROW_EDIT',{rowId:'bar',section:'2 / BAR'});
  assert.equal(bar().section,'2 / BAR');
  checkNoBefore();assert.equal(toggle().textContent,'AUTO SKIP ON');assert.equal(manuals(),1);assert.equal(autos(),1);
  assert.equal(p.w.FZHostApp.state.tables['Bar 1'].status,'seated');
  assert.equal(p.w.FZHostApp.state.tables['Bar 2'].status,'seated');
  assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});
