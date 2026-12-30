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

// Both browser tabs share an isolated transaction fixture; no network or live DB.
function formationFixture(){
 const shared=fixture(),cfg=shared.data.app.config;
 cfg.sectionRules=require('../dist/seed-section-rules.json');
 cfg.formationNames=require('../dist/seed-formation-names.json');
 cfg.servers=['Emily','Ashley','Brandi','Angela','Other'];
 let state=C.initial(cfg,NOW),seq=0,at=NOW-3*3600000;
 const apply=(type,v={})=>{state=C.reduce(state,{type,id:'fixture_'+ ++seq,at:at+=600000,shift:'AM',day:C.dayAt(NOW),...v},cfg);};
 apply('SETUP',{formation:'2 SERVER - 2',servers:{2:'Emily',4:'Ashley',BAR:'Angela'}});
 const row=(name,shift='AM')=>state.shifts[shift].rows.find(r=>r.server===name);
 apply('SEAT',{rowId:row('Emily').id,table:'A1',people:2,secondary:[]});
 apply('SKIP',{rowId:row('Emily').id,count:1});
 apply('SEAT',{rowId:row('Ashley').id,table:'L1',people:3,secondary:[]});
 apply('SKIP',{rowId:row('Ashley').id,count:2});
 apply('SEAT',{rowId:row('Angela').id,table:'Bar 1',people:1,secondary:[]});
 apply('SETUP',{shift:'PM',formation:'2 SERVER - 2',servers:{2:'Emily',4:'Ashley',BAR:'Angela'}});
 apply('SEAT',{shift:'PM',rowId:row('Angela','PM').id,table:'Bar 2',people:1,secondary:[]});
 apply('SEAT',{shift:'PM',rowId:row('Angela','PM').id,table:'Bar 3',people:1,secondary:[]});
 assert(row('Angela','PM').entries.some(e=>e.kind==='auto'),'PM BAR auto skip preexists in fixture');
 shared.data.app.live=state;return shared;
}
const board=p=>p.w.FZHostApp.state.shifts.AM;
const row=(p,server)=>board(p).rows.find(r=>r.server===server);
const writes=shared=>shared.commits.filter(c=>c.path==='app/live').length;
const modal=p=>p.w.document.getElementById('modal');
const title=p=>p.w.document.getElementById('modalTitle').textContent;
const element=(p,id)=>p.w.document.getElementById(id);
const checkedValues=root=>[...root.querySelectorAll('input[type="checkbox"]:checked')].map(x=>x.value).sort();
function change(p,el,value){el.value=value;el.dispatchEvent(new p.w.Event('change',{bubbles:true}));}
async function enterAM(p,role='Manager'){
 if(role==='Front Host')p.w.document.querySelector('[data-entry-role="Front Host"]').click();else await enterLogRole(p,role);
 if(element(p,'shift').value!=='AM')element(p,'shiftBadge').click();
 await waitFor(()=>element(p,'shift').value==='AM'&&element(p,'shiftBadge').textContent==='AM','AM selected');
 p.w.FZHostApp.pane('board');
}
function openMulti(p,server='Brandi'){
 const d=p.w.document;
 p.w.FZHostApp.operation('setup');element(p,'openAddSection').click();
 assert.equal(title(p),'Add Section');
 change(p,element(p,'extraSection'),'3');
 change(p,element(p,'extraServer'),server);
 assert(d.querySelector('input[data-extra-section][value="5"]'));
 d.querySelector('input[data-extra-section][value="5"]').click();
 return {
  primary:element(p,'extraTables'),
  extra:d.querySelector('[data-extra-group="5"]'),
  save:element(p,'saveExtraSection')
 };
}
function protectedState(p){
 const s=p.w.FZHostApp.state;return clone({parties:s.parties,tables:s.tables,undo:s.undo,tableHistory:s.tableHistory,pm:s.shifts.PM});
}
function entries(p){return clone(Object.fromEntries(board(p).rows.map(r=>[r.id,r.entries])));}
async function addBrandi(p){
 const controls=openMulti(p);
 assert(controls.extra);
 assert.equal(controls.save.disabled,false);
 controls.save.click();
 await waitFor(()=>row(p,'Brandi')&&title(p)==='Formation & Servers'&&!p.w.FZHostApp.connection.busy,'add both sections');
 return row(p,'Brandi');
}
function cut(p,server){
 p.w.FZHostApp.operation('cut');
 const d=p.w.document;
 d.querySelector('[data-cut="'+row(p,server).id+'"]').click();
}
async function prepareRecommendation(p){
 await addBrandi(p);cut(p,'Ashley');
 await waitFor(()=>row(p,'Ashley').cut&&element(p,'suggestedFormationReview')&&title(p)==='Cut / Uncut Employee','cut shows suggested formation');
}

test('actual DOM: add Sections 3 and 5 atomically to one Brandi row; CUT Ashley then REVIEW and SAVE combined formation across tablets',async()=>{
 const shared=formationFixture(),a=await page(shared),b=await page(shared);
 try{
  await enterAM(a);await enterAM(b,'Front Host');
  const initialRows=clone(board(a).rows),initialProtected=protectedState(a),start=writes(shared);
  const {primary,extra,save}=openMulti(a);
  assert(extra);
  const s3=checkedValues(primary),s5=checkedValues(extra);
  assert.deepEqual(s3,['E2','E3','E4','F2','F3','F4','F5']);
  assert.deepEqual(s5,['E5','F6','R1','R2','R3','R4','R5','R6','R7']);
  assert.equal(save.disabled,false);
  assert.equal(writes(shared),start,'choosing a second section is not a database write');
  save.click();save.click();
  await waitFor(()=>row(b,'Brandi')&&title(a)==='Formation & Servers'&&!a.w.FZHostApp.connection.busy,'both added sections propagate');
  assert.equal(writes(shared),start+1,'save is a single transaction');
  for(const p of [a,b]){
   const r=row(p,'Brandi'),state=board(p);
   assert.equal(state.rows.filter(x=>x.server==='Brandi').length,1);
   assert.equal(r.section,'3 / 5');assert.deepEqual(clone(r.entries),[]);
   assert.equal(state.formation,'2 SERVER - 2');
   assert.deepEqual(clone(state.addedSections['3']).sort(),s3);
   assert.deepEqual(clone(state.addedSections['5']).sort(),s5);
   assert.equal(state.assignments.F1,r.id);assert.equal(state.assignments.E1,r.id);
   for(const table of [...s3,...s5])assert.equal(state.assignments[table],r.id);
   assert.deepEqual(clone(state.rows.slice(0,3)),initialRows,'existing rows and history stay unchanged');
   assert.deepEqual(protectedState(p),initialProtected);
  }
  // Seat and skip on Brandi's new sections. They must survive both CUT and review.
  const brandi=row(a,'Brandi').id;
  await a.w.FZHostApp.send('SEAT',{rowId:brandi,table:'F6',people:2,secondary:[]});
  await a.w.FZHostApp.send('SKIP',{rowId:brandi,count:2});
  await waitFor(()=>row(b,'Brandi').entries.length===3,'Brandi entries confirmed');
  const before=protectedState(a),oldEntries=entries(a),bar=clone(row(a,'Angela')),startCut=writes(shared),originalAshley=row(a,'Ashley').id,originalEmily=row(a,'Emily').id;
  cut(a,'Ashley');
  await waitFor(()=>row(b,'Ashley').cut&&element(a,'suggestedFormationReview')&&title(a)==='Cut / Uncut Employee','suggested formation available');
  assert.equal(board(a).formation,'2 SERVER - 2','CUT itself does not silently change formation');
  assert.equal(writes(shared),startCut+1);
  assert.deepEqual(entries(a),oldEntries);
  element(a,'suggestedFormationReview').click();
  assert.equal(title(a),'Edit Formation');
  assert.equal(element(a,'changeFormation').value,'2 SERVER');
  for(const [sec,server] of [['2-4','Emily'],['3-5','Brandi'],['BAR','Angela']])assert.equal(a.w.document.querySelector('[data-change-section="'+sec+'"]').value,server);
  assert.equal(writes(shared),startCut+1,'review prompt is not a database write');
  assert.equal(board(a).formation,'2 SERVER - 2');
  element(a,'saveFormationChange').click();
  await waitFor(()=>board(b).formation==='2 SERVER'&&!a.w.FZHostApp.connection.busy,'confirmed formation propagated');
  assert.equal(writes(shared),startCut+2);
  for(const p of [a,b]){
   assert.deepEqual(clone(board(p).rows.filter(r=>!r.cut).map(r=>r.server).sort()),['Angela','Brandi','Emily']);
   assert.equal(row(p,'Emily').id,originalEmily);assert.equal(row(p,'Ashley').id,originalAshley);assert(row(p,'Ashley').cut);
   assert.equal(row(p,'Brandi').id,brandi);
   assert.equal(row(p,'Emily').section,'2-4');assert.equal(row(p,'Brandi').section,'3-5');
   assert.equal(board(p).assignments.L1,originalEmily,'future L1 responsibility transfers to Emily');
   assert.equal(C.partyFor(p.w.FZHostApp.state,'L1').rowId,originalAshley,'already seated L1 stays Ashley party');
   assert.deepEqual(entries(p),oldEntries);
   assert.deepEqual(clone(row(p,'Angela')),bar);
   assert.deepEqual(protectedState(p),before,'active tables, parties and PM BAR auto skip unchanged');
   assert.deepEqual(p.errors,[]);
  }
 }finally{await pause(40);a.dom.window.close();b.dom.window.close();}
});

test('actual DOM: prevent duplicate table assignment between multi-section groups and reject an empty section without any writes',async()=>{
 const shared=formationFixture(),p=await page(shared);
 try{
  await enterAM(p);
  const start=writes(shared),before=clone(board(p)),{primary,extra,save}=openMulti(p);
  const first=primary.querySelector('input[value="F2"]'),second=extra.querySelector('input[value="F2"]');
  assert(first.checked);assert(!second.checked);
  assert(second.disabled,'table selected in Section 3 is disabled in Section 5');
  second.click();assert(!second.checked);
  for(const box of [...extra.querySelectorAll('input:checked')])box.click();
  assert(save.disabled,'selection containing an empty section cannot submit');
  save.click();await pause(80);
  assert.equal(writes(shared),start);
  assert.deepEqual(clone(board(p)),before);
  first.click();
  assert.equal(second.disabled,false,'unchecking frees table for another section');
  second.click();assert.equal(second.checked,true);assert.equal(first.disabled,true);
  assert.equal(save.disabled,false);
  element(p,'modalClose').click();assert(!modal(p).open);
  assert.deepEqual(clone(board(p)),before);
  assert.equal(writes(shared),start);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});

test('actual DOM: a second tablet taking one section rejects the whole stale multi-section add (no partially added section)',async()=>{
 const shared=formationFixture(),a=await page(shared),b=await page(shared);
 try{
  await enterAM(a);await enterAM(b,'Front Host');
  const {save}=openMulti(a);
  await b.w.FZHostApp.send('ADD_SECTION',{formation:'2 SERVER - 2',server:'Other',section:'5',tables:['R1']});
  await waitFor(()=>row(a,'Other'),'remote S5 assignment');
  const stable=clone(board(a)),start=writes(shared);
  if(!save.disabled)save.click();
  await pause(180);await waitFor(()=>!a.w.FZHostApp.connection.busy,'rejected stale add returns');
  assert.equal(writes(shared),start);
  assert(!row(a,'Brandi'));
  assert.equal(board(a).addedSections['3'],undefined);
  assert.deepEqual(clone(board(a)),stable);
  assert.equal(title(a),'Add Section');
  assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{await pause(40);a.dom.window.close();b.dom.window.close();}
});

test('actual DOM: decline suggestion without a write; stale reviewed formation cannot override a concurrent UNCUT',async()=>{
 const shared=formationFixture(),a=await page(shared),b=await page(shared);
 try{
  await enterAM(a);await enterAM(b,'Front Host');
  await prepareRecommendation(a);
  let stable=clone(board(a)),start=writes(shared);
  // Close recommendation rather than approving it.
  element(a,'suggestedFormationReview').click();
  assert.equal(title(a),'Edit Formation');
  element(a,'modalClose').click();
  assert.equal(writes(shared),start);assert.deepEqual(clone(board(a)),stable);
  a.w.FZHostApp.operation('cut');
  assert(element(a,'suggestedFormationReview'));
  element(a,'suggestedFormationReview').click();
  assert.equal(element(a,'changeFormation').value,'2 SERVER');
  await b.w.FZHostApp.send('CUT',{rowId:row(b,'Ashley').id,cut:false});
  await waitFor(()=>!row(a,'Ashley').cut,'remote Ashley UNCUT');
  stable=clone(board(a));start=writes(shared);
  element(a,'saveFormationChange').click();
  await pause(180);await waitFor(()=>!a.w.FZHostApp.connection.busy,'stale formation rejection');
  assert.equal(writes(shared),start);
  assert.deepEqual(clone(board(a)),stable);
  assert.equal(board(a).formation,'2 SERVER - 2');
  assert.equal(title(a),'Edit Formation');
  assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{await pause(40);a.dom.window.close();b.dom.window.close();}
});
