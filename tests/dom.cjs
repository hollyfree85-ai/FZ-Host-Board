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
async function seatUI(p){const w=p.w;w.document.querySelector('[data-table="B2"]').click();w.document.getElementById('seatPeople').value='6';w.document.getElementById('seatServer').value='aj';w.document.querySelector('[name=secondary][value="B3"]').checked=true;w.document.getElementById('seatForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>w.FZHostApp.state.tables.B2.status==='seated'&&!w.FZHostApp.connection.busy,'seat acknowledgement');}
test('actual DOM: seat B2/AJ + B3 secondary, delete highlighted B3, Undo restores Board + both tables',async()=>{const p=await page();try{await seatUI(p);const id=p.w.FZHostApp.state.tables.B2.partyId;assert.equal(p.w.FZHostApp.state.tables.B3.partyId,id);p.w.document.querySelector('[data-table="B3"]').click();p.w.document.getElementById('deleteAction').click();await waitFor(()=>p.w.FZHostApp.state.tables.B3.status==='ready'&&!p.w.FZHostApp.connection.busy,'Delete');assert.equal(p.w.FZHostApp.state.tables.B2.status,'ready');assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries.length,0);assert(p.w.document.querySelector('[data-table="B3"]').classList.contains('selected'));p.w.document.getElementById('undoTableAction').click();await waitFor(()=>p.w.FZHostApp.state.tables.B3.status==='seated'&&!p.w.FZHostApp.connection.busy,'Undo');assert.equal(p.w.FZHostApp.state.tables.B2.partyId,id);assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries[0].id,id);assert.deepEqual(p.errors,[]);}finally{p.dom.window.close();}});
test('two real DOM clients receive the same committed state without polling or REST locks',async()=>{const shared=fixture(),a=await page(shared),b=await page(shared);try{await seatUI(a);await waitFor(()=>b.w.FZHostApp.state.tables.B3.status==='seated','second tablet realtime');assert.equal(b.w.FZHostApp.state.tables.B2.partyId,a.w.FZHostApp.state.tables.B2.partyId);assert.equal(shared.commits.filter(c=>c.path==='app/live').length,1);assert(!shared.commits.some(c=>c.path.includes('lock')));}finally{a.dom.window.close();b.dom.window.close();}});
test('SAVED is not shown while transaction acknowledgement is pending',async()=>{const p=await page();try{p.shared.setDelay(180);p.w.document.querySelector('[data-table="B2"]').click();p.w.document.getElementById('seatServer').value='aj';p.w.document.getElementById('seatForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await pause(40);assert.equal(p.w.FZHostApp.state.tables.B2.status,'ready');assert.equal(p.w.document.getElementById('seatSubmit').disabled,true);await waitFor(()=>p.w.FZHostApp.state.tables.B2.status==='seated','confirmed seat');assert.equal(p.w.document.querySelector('[data-table="B2"]').classList.contains('seated'),true);}finally{p.dom.window.close();}});
test('retained operations and Undo are visible; no reports/analytics menu exists',async()=>{const p=await page();try{const labels=[...p.w.document.querySelectorAll('.op-card strong')].map(e=>e.textContent);for(const name of ['Formation & Servers','Breaking Section','Edit Table Map','Edit Formation','Correct Wrong AM / PM','Cut / Uncut Employee','Manager Chat / VN / Call','Team Shout Out','Edit Manager Password','Repair BAR · Auto SKIP','Clear Board + Shift AM','Clear Board + Shift PM','Undo Delete'])assert(labels.includes(name),name);assert(!labels.includes('Reservations'));assert(p.w.document.querySelector('nav [data-pane="reservations"]'));assert(!p.w.document.querySelector('#waiting [data-op="reservations"]'));assert(!labels.some(n=>/beeper/i.test(n)));assert(!labels.some(n=>/analytics|report/i.test(n)));assert.equal(p.w.document.querySelectorAll('.table').length,56);}finally{p.dom.window.close();}});

 test('UUID fallback works without randomUUID on older tablet contexts',()=>{const vm=require('node:vm'),context={crypto:{getRandomValues:a=>webcrypto.getRandomValues(a)}};vm.runInNewContext(fs.readFileSync(ROOT+'/core.js','utf8'),context);const ids=new Set(Array.from({length:100},()=>context.HostCore.uid()));assert.equal(ids.size,100);for(const id of ids)assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);});
test('classic seating wizard submits one atomic B2/AJ plus B3 party and keeps all 45 visible rotation cells',async()=>{const p=await page();try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();assert.equal(d.getElementById('roleGate').hidden,true);assert(d.getElementById('board').classList.contains('active'));assert.equal(d.querySelectorAll('.board-row:first-child .turn').length,45);d.querySelector('[data-row-seat="aj"]').click();d.querySelector('[data-pick-table="B2"]').click();d.getElementById('wizardNext').click();d.querySelector('[data-people="5"]').click();const secondary=d.querySelector('#wizardBody input[value="B3"]');secondary.checked=true;secondary.dispatchEvent(new p.w.Event('change',{bubbles:true}));d.getElementById('wizardNext').click();assert.equal(d.getElementById('wizardNext').textContent,'SUBMIT');assert(d.querySelector('[data-server="aj"]').classList.contains('selected'));d.getElementById('wizardNext').click();await waitFor(()=>p.w.FZHostApp.state.tables.B2.status==='seated'&&!p.w.FZHostApp.connection.busy,'wizard save');assert.equal(p.w.FZHostApp.state.tables.B2.partyId,p.w.FZHostApp.state.tables.B3.partyId);assert.equal(p.w.FZHostApp.state.parties[p.w.FZHostApp.state.tables.B2.partyId].people,5);assert.equal(p.shared.commits.filter(c=>c.path==='app/live').length,1);assert.equal(d.getElementById('seatWizard').open,false);assert.equal(d.querySelectorAll('.board-row:first-child .turn').length,45);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});
test('classic bottom navigation and Floor modal preserve actions without database writes',async()=>{const p=await page();try{const d=p.w.document;assert.deepEqual([...d.querySelectorAll('nav [data-pane]:not([hidden])')].map(b=>b.textContent),['BOARD','FLOOR','RESERVATIONS','WAITING LIST','MESSAGE','MORE']);d.querySelector('[data-entry-role="Front Host"]').click();d.querySelector('[data-pane="floor"]').click();d.querySelector('[data-table="B2"]').click();assert.equal(d.getElementById('tableDialog').open,false);assert.equal(d.getElementById('wizardTitle').textContent,'Choose People');assert(d.querySelector('#seatWizard #wizardMarkReserved'));assert.equal(d.querySelector('#seatWizard [data-op=reservations]'),null);assert(d.querySelector('#seatWizard [data-op=undo]'));d.getElementById('wizardBack').click();assert.equal(d.getElementById('seatWizard').open,true);assert(d.querySelector('[data-pick-table="B2"]').classList.contains('selected'));d.getElementById('wizardBack').click();assert.equal(d.getElementById('seatWizard').open,false);assert.equal(p.shared.commits.length,0);}finally{await pause(30);p.dom.window.close();}});
test('Front Host can delete wrong party, Undo it, and open Reservations directly from the bottom navigation',async()=>{const p=await page();try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();await seatUI(p);d.querySelector('[data-table="B3"]').click();assert.equal(d.getElementById('role').value,'Front Host');assert.equal(d.getElementById('advancedActions').hidden,false);for(const id of ['readyAction','cleanAction','moveAction','resetBoardAction','peopleAction','deleteAction','secondaryAction'])assert(d.getElementById(id));d.getElementById('deleteAction').click();await waitFor(()=>p.w.FZHostApp.state.tables.B2.status==='ready'&&!p.w.FZHostApp.connection.busy,'host delete');assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries.length,0);assert(!d.getElementById('managerPassword'));d.getElementById('undoTableAction').click();await waitFor(()=>p.w.FZHostApp.state.tables.B2.status==='seated'&&!p.w.FZHostApp.connection.busy,'host undo');assert.equal(d.querySelectorAll('[data-op="reservations"]').length,0);openReservationTab(p);assert(d.getElementById('upcomingReservations'));d.querySelector('nav [data-pane="waiting"]').click();assert(d.querySelector('#waiting.active'));}finally{await pause(30);p.dom.window.close();}});
test('PM BAR visible ON/OFF button preserves two-real-tables to one-auto-skip rule',async()=>{const p=await page();try{const d=p.w.document;await p.w.FZHostApp.send('SEAT',{table:'Bar 1',rowId:'bar',people:1,secondary:[]});await p.w.FZHostApp.send('SEAT',{table:'Bar 2',rowId:'bar',people:1,secondary:[]});const autos=()=>p.w.FZHostApp.state.shifts.PM.rows.find(r=>r.id==='bar').entries.filter(e=>e.kind==='auto').length;assert.equal(autos(),1);assert.equal(d.querySelector('[data-bar-toggle="bar"]').textContent,'AUTO SKIP ON');d.querySelector('[data-bar-toggle="bar"]').click();await waitFor(()=>!p.w.FZHostApp.connection.busy&&autos()===0,'BAR off');assert.equal(d.querySelector('[data-bar-toggle="bar"]').textContent,'AUTO SKIP OFF');d.querySelector('[data-bar-toggle="bar"]').click();await waitFor(()=>!p.w.FZHostApp.connection.busy&&autos()===1,'BAR on');assert.equal(d.querySelector('[data-bar-toggle="bar"]').textContent,'AUTO SKIP ON');assert.equal(p.w.FZHostApp.state.tables['Bar 1'].status,'seated');assert.equal(p.w.FZHostApp.state.tables['Bar 2'].status,'seated');}finally{await pause(30);p.dom.window.close();}});
test('Floor shows assigned section and server even for READY tables; breaking assignments updates labels',async()=>{const p=await page();try{const d=p.w.document;assert.equal(d.querySelector('[data-table="B2"] strong').textContent,'B2-2');assert.match(d.querySelector('[data-table="B2"]').getAttribute('aria-label'),/Section 2 · A.J./);assert.equal(d.querySelector('[data-section-label="2"] .section-server').textContent,'A.J.');assert.equal(d.querySelector('.section-beeper'),null);await p.w.FZHostApp.send('JOIN',{server:'New Server',section:'2B',tables:['B2']});assert.equal(d.querySelector('[data-table="B2"] strong').textContent,'B2-2B');assert.equal(d.querySelector('[data-section-label="2B"] .section-server').textContent,'New');assert.equal(d.querySelector('[data-table="B3"] strong').textContent,'B3-2');}finally{await pause(30);p.dom.window.close();}});
test('MIN/MAX guides follow active rotation slot counts after seats and skips',async()=>{const p=await page();try{const d=p.w.document;await p.w.FZHostApp.send('SEAT',{table:'B2',rowId:'aj',people:5,secondary:[]});assert.equal(d.querySelector('.frontier-guide.min').dataset.turn,'1');assert.equal(d.querySelector('.frontier-guide.max').dataset.turn,'3');await p.w.FZHostApp.send('SKIP',{rowId:'bar'});assert.equal(d.querySelector('.frontier-guide.min').dataset.turn,'2');assert.equal(d.querySelector('.frontier-guide.max').dataset.turn,'3');}finally{await pause(30);p.dom.window.close();}});
test('Adding a new server inside Formation keeps current selections and shares roster to a second device',async()=>{const shared=fixture(),a=await page(shared),b=await page(shared);try{const d=a.w.document;a.w.FZHostApp.operation('setup');const select=d.querySelector('#sectionAssignments select'),value=select.options[1].value;select.value=value;d.getElementById('setupNewServer').value='New Team Member';d.getElementById('setupAddServer').click();await waitFor(()=>b.w.FZHostApp.config.servers.includes('New Team Member'),'shared roster');await pause(20);assert.equal(d.querySelector('#sectionAssignments select').value,value);assert([...d.querySelector('#sectionAssignments select').options].some(o=>o.value==='New Team Member'));assert.equal(shared.data.app.config.servers.filter(n=>n==='New Team Member').length,1);}finally{await pause(30);a.dom.window.close();b.dom.window.close();}});
test('Upcoming reservations display and show an in-app reminder only once at one hour',async()=>{const shared=fixture();shared.data.app.reservations={test_reminder:{name:'Test Guest',date:'2026-10-21',time:'18:00',people:4},test_future:{name:'Future Guest',date:'2026-10-23',time:'19:00',people:11}};const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();await waitFor(()=>d.querySelector('.reservation-flow-alert'),'one-hour reminder');assert.match(d.querySelector('.reservation-flow-alert').textContent,/Test Guest/);assert.equal(d.querySelectorAll('.reservation-flow-alert').length,1);p.w.FZHostApp.operation('reservations');assert([...d.querySelectorAll('#reservationList .res-guest')].some(el=>el.textContent==='Future Guest'));assert(d.getElementById('enableReservationAlerts'));d.querySelector('.reservation-flow-alert [data-ack]').click();assert.equal(d.querySelectorAll('.reservation-flow-alert').length,0);assert.equal(p.shared.commits.filter(c=>c.path==='app/live').length,0);}finally{await pause(30);p.dom.window.close();}});
test('Classic Floor identities return to their section areas',async()=>{const p=await page();try{const d=p.w.document,map=d.getElementById('map'),labels=d.getElementById('sectionLabels');assert.equal(labels.parentElement,map);assert.equal(map.contains(labels),true);assert.equal(d.getElementById('sectionOverflow').parentElement,map.parentElement);assert.equal(labels.querySelectorAll('.section-marker').length,1);assert(labels.querySelector('.section-server'));assert(!labels.querySelector('.section-beeper'));assert.equal(d.querySelectorAll('#map .table').length,56);assert.equal(labels.querySelector('.section-marker').style.left,'');assert.equal(labels.querySelector('.section-marker').style.top,'');}finally{await pause(30);p.dom.window.close();}});
test('Floor labels adapt to phone, tablet and desktop canvas sizes while full table names stay accessible',async()=>{const p=await page();try{const d=p.w.document,map=d.getElementById('map');for(const [width,height]of [[312,300],[382,460],[640,250],[780,490],[1024,650],[1600,800]]){Object.defineProperty(map,'clientWidth',{configurable:true,value:width});Object.defineProperty(map,'clientHeight',{configurable:true,value:height});p.w.FZHostApp.pane('floor');p.w.dispatchEvent(new p.w.Event('resize'));assert.equal(d.querySelectorAll('#map .table').length,56);const b=d.querySelector('[data-table="B2"]');assert.match(b.getAttribute('aria-label'),/B2 ready · Section 2 · A.J./);for(const t of map.querySelectorAll('.table')){const font=parseFloat(t.style.getPropertyValue('--table-font'));assert(Number.isFinite(font)&&font>=5&&font<=28);assert(t.querySelector('strong').textContent.length>0);}const bar=d.querySelector('[data-table="Bar 12"] strong');assert.equal(bar.textContent,width<600?'12':'Bar12');} }finally{await pause(30);p.dom.window.close();}});

test('SKIP asks quantity and adds all skips in one commit; cancel makes no write',async()=>{const p=await page();try{const d=p.w.document;p.w.prompt=()=>null;d.querySelector('[data-skip="aj"]').click();await pause(30);assert.equal(p.shared.commits.length,0);p.w.prompt=()=> '3';d.querySelector('[data-skip="aj"]').click();await waitFor(()=>p.w.FZHostApp.state.shifts.PM.rows[0].entries.length===3&&!p.w.FZHostApp.connection.busy,'three skips');const entries=p.w.FZHostApp.state.shifts.PM.rows[0].entries;assert(entries.every(e=>e.kind==='manual'));assert.equal(new Set(entries.map(e=>e.id)).size,3);assert.equal(p.shared.commits.filter(c=>c.path==='app/live').length,1);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Upcoming reservation card edits and saves its own date, then deletes the same row',async()=>{const shared=fixture();shared.data.app.config.formations.test={'2':['B2','B3'],'4':['L5','L6','A4']};shared.data.app.reservations={future:{name:'Future Guest',date:'2026-10-23',time:'19:00',people:11,phone:'555',note:'Test'}};const p=await page(shared);try{const d=p.w.document;openReservationTab(p);await waitFor(()=>d.querySelector('[data-res-edit="future"]'),'reservation row');assert(!d.querySelector('.reservation-table'));
 const row=d.querySelector('article[data-res-row="future"]');
 assert.equal(row.querySelector('.res-guest').textContent,'Future Guest');
 assert.equal(row.querySelector('.res-contact b').textContent,'555');
 assert.match(row.querySelector('.res-when').textContent,/7:00 PM.*Oct 23, 2026/);
 assert.match(row.querySelector('.res-note').textContent,/Test/);
 assert(!row.querySelector('[data-res-field]'));
 row.querySelector('[data-res-edit]').click();
 assert.equal(row.querySelectorAll('[data-res-field]').length,8);
 row.querySelector('[data-res-field="name"]').value='Updated Guest';row.querySelector('[data-res-field="people"]').value='12';row.querySelector('[data-res-save]').click();await waitFor(()=>shared.data.app.reservations.future.name==='Updated Guest','inline save');assert.equal(shared.data.app.reservations.future.date,'2026-10-23');assert.equal(shared.data.app.reservations.future.people,12);await waitFor(()=>d.querySelector('[data-res-row="future"] .res-guest')?.textContent==='Updated Guest'&&!d.querySelector('.res-record.editing'),'saved reservation card');
 d.querySelector('[data-res-delete="future"]').click();await waitFor(()=>shared.data.app.reservations.future.status==='deleted','delete reservation');assert.equal(shared.data.app.reservations.future.phone,'555');assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Reservations page blocks both new and edited parties below six guests',async()=>{const shared=fixture();shared.data.app.config.formations.test={'2':['B2','B3'],'4':['L5','L6','A4']};shared.data.app.reservations={future:{name:'Guest',date:'2026-10-23',time:'19:00',people:11}};const p=await page(shared);try{const d=p.w.document;openReservationTab(p);await waitFor(()=>d.querySelector('[data-res-edit="future"]'),'row');assert(d.querySelector('#reservations.active'));d.getElementById('addReservation').click();assert.equal(d.querySelectorAll('#reservationForm .res-fields input').length,7);assert(d.querySelector('#reservationForm .res-fields select#resTable'));d.getElementById('resName').value='New Guest';d.getElementById('resTime').value='19:00';const guests=d.getElementById('resPeople');guests.value='5';guests.dispatchEvent(new p.w.Event('input',{bubbles:true}));assert(d.getElementById('saveReservation').disabled);d.getElementById('reservationForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await pause(30);assert.equal(Object.keys(shared.data.app.reservations).length,1);d.querySelector('[data-res-edit="future"]').click();const input=d.querySelector('[data-res-field=people]');input.value='5';input.dispatchEvent(new p.w.Event('input',{bubbles:true}));assert(d.querySelector('[data-res-save]').disabled);assert.equal(shared.data.app.reservations.future.people,11);guests.value='6';guests.dispatchEvent(new p.w.Event('input',{bubbles:true}));assert.equal(d.getElementById('saveReservation').disabled,false);d.getElementById('reservationForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>Object.keys(shared.data.app.reservations).length===2,'six guest save');assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Manager map editor moves tables by section and formation editor preserves occupied party identity',async()=>{const shared=fixture();shared.data.app.config.formations.small={1:['A1'],2:['B2','B3']};shared.data.app.config.formations.large={4:['A1','A2'],5:['B2','B3']};const p=await page(shared);try{const d=p.w.document;await seatUI(p);const partyId=p.w.FZHostApp.state.tables.B2.partyId;d.querySelector('[data-entry-role="Owner"]').click();d.getElementById('firstPassword').value='TestingOnly123';d.getElementById('firstPasswordConfirm').value='TestingOnly123';d.getElementById('firstPasswordForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>d.getElementById('role').value==='Owner','manager setup');p.w.FZHostApp.operation('map');assert.equal(d.getElementById('modalTitle').textContent,'Edit Table Map');d.getElementById('mapTemplate').value='small';d.getElementById('mapTemplate').dispatchEvent(new p.w.Event('change'));d.getElementById('mapSection').value='1';d.querySelector('[data-map-table="B2"]').click();d.getElementById('mapSection').value='';d.querySelector('[data-map-table="B3"]').click();d.getElementById('saveTemplate').click();await waitFor(()=>shared.data.app.config.formations.small['1'].includes('B2'),'map saved');assert.deepEqual(shared.data.app.config.formations.small['2'],[]);assert.equal(p.w.FZHostApp.state.tables.B2.partyId,partyId);p.w.FZHostApp.operation('formation');d.getElementById('changeFormation').value='large';d.getElementById('changeFormation').dispatchEvent(new p.w.Event('change'));d.querySelector('[data-change-section="4"]').value='A.J.';d.querySelector('[data-change-section="5"]').value='Sarah Kibler';d.getElementById('saveFormationChange').click();await waitFor(()=>p.w.FZHostApp.state.shifts.PM.formation==='large','formation saved');assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].id,'aj');assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].section,'4');assert.equal(p.w.FZHostApp.state.tables.B3.partyId,partyId);assert.equal(p.w.FZHostApp.state.parties[partyId].rowId,'aj');assert.equal(p.w.FZHostApp.state.shifts.PM.assignments.B2,'bar');assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('CUT removes the entire Board row on both devices; UNCUT restores the same rotation',async()=>{const shared=fixture(),a=await page(shared),b=await page(shared);try{await seatUI(a);const before=JSON.stringify(a.w.FZHostApp.state.shifts.PM.rows[0].entries),party=a.w.FZHostApp.state.tables.B2.partyId;await a.w.FZHostApp.send('CUT',{rowId:'aj',cut:true});await waitFor(()=>!b.w.document.querySelector('[data-row-seat="aj"]'),'remote cut hidden');for(const p of [a,b]){assert(!p.w.document.querySelector('[data-skip="aj"]'));assert.equal(p.w.document.querySelectorAll('.board-row').length,1);assert.equal(p.w.FZHostApp.state.tables.B2.partyId,party);}await a.w.FZHostApp.send('CUT',{rowId:'aj',cut:false});await waitFor(()=>b.w.document.querySelector('[data-row-seat="aj"]'),'remote uncut restored');assert.equal(JSON.stringify(a.w.FZHostApp.state.shifts.PM.rows[0].entries),before);assert.equal(b.w.document.querySelectorAll('.board-row').length,2);assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);}finally{await pause(30);a.dom.window.close();b.dom.window.close();}});

test('Board displays sections in numeric order with BAR last without reassigning rotation',async()=>{const shared=fixture(),rows=shared.data.app.live.shifts.PM.rows;rows[0].section='10';rows[1].section='BAR';rows.push({id:'s1',server:'First',section:'1',cut:false,beeper:'',barAuto:true,entries:[]},{id:'s2',server:'Second',section:'2 / 3',cut:false,beeper:'',barAuto:true,entries:[]});const before=JSON.stringify(rows);const p=await page(shared);try{const d=p.w.document;assert.deepEqual([...d.querySelectorAll('.board-row .section-bubble')].map(x=>x.textContent),['S1','S2 / 3','S10','BAR']);assert.equal(JSON.stringify(p.w.FZHostApp.state.shifts.PM.rows),before);assert.equal(shared.commits.length,0);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Formation saves each arriving employee beside the selector with other sections blank and shares late arrivals',async()=>{const shared=fixture();shared.data.app.live=C.initial(shared.data.app.config,NOW);const a=await page(shared),b=await page(shared);try{const d=a.w.document;a.w.FZHostApp.operation('setup');d.getElementById('setupFormation').value=Object.keys(shared.data.app.config.formations)[0];d.getElementById('setupFormation').dispatchEvent(new a.w.Event('change'));await waitFor(()=>!a.w.FZHostApp.connection.busy,'formation saved');assert(!d.getElementById('saveSetup'));const form=d.getElementById('setupFormation').value,select=d.querySelector('#sectionAssignments select'),section=select.dataset.section;select.value=select.options[1].value;const name=select.value;const button=select.parentElement.querySelector('[data-save-section]');assert(button);button.click();await waitFor(()=>b.w.FZHostApp.state.shifts.PM.rows.length===1,'first arrival');assert.equal(b.w.FZHostApp.state.shifts.PM.rows[0].server,name);assert.equal(d.getElementById('modal').open,true);const selects=[...d.querySelectorAll('#sectionAssignments [data-section]')];assert(selects.slice(1).every(s=>s.value===''));const late=selects[1];late.value=late.options[2].value;late.parentElement.querySelector('[data-save-section]').click();await waitFor(()=>b.w.FZHostApp.state.shifts.PM.rows.length===2,'late arrival');assert.equal(b.w.FZHostApp.state.shifts.PM.formation,form);assert.equal(select.value,name);assert.equal(b.w.FZHostApp.state.shifts.PM.rows[0].section,section);assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);}finally{await pause(30);a.dom.window.close();b.dom.window.close();}});

test('Formation saves shift beside the employee selector and shows bold identity metadata on Board',async()=>{const shared=fixture();shared.data.app.live=C.initial(shared.data.app.config,NOW);const p=await page(shared);try{const d=p.w.document;p.w.FZHostApp.operation('setup');d.getElementById('setupFormation').value=Object.keys(shared.data.app.config.formations)[0];d.getElementById('setupFormation').dispatchEvent(new p.w.Event('change'));await waitFor(()=>!p.w.FZHostApp.connection.busy,'formation saved');const select=d.querySelector('#sectionAssignments [data-section]'),box=select.parentElement;select.value=select.options[1].value;assert.equal(box.querySelector('[data-arrival-beeper]'),null);box.querySelector('[data-arrival-shift]').value='Double';box.querySelector('[data-save-section]').click();await waitFor(()=>p.w.FZHostApp.state.shifts.PM.rows.length===1&&!p.w.FZHostApp.connection.busy,'identity saved');assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].beeper,undefined);assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].workShift,'Double');assert.equal(d.querySelector('.beeper-chip'),null);assert.match(d.querySelector('.work-shift-chip').textContent,/Double/);assert(d.querySelector('.cut-rules'));assert.equal(p.shared.commits.filter(c=>c.path==='app/live').length,2);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Nine servers plus BAR retain all ten Floor labels at tablet and desktop sizes',async()=>{const shared=fixture(),cfg=shared.data.app.config,formation='9 SERVER';shared.data.app.live=C.reduce(C.initial(cfg,NOW),{type:'SETUP',id:'nine_setup',at:NOW,day:C.dayAt(NOW),shift:'PM',formation,servers:Object.fromEntries(Object.keys(cfg.formations[formation]).map((section,i)=>[section,'Server '+(i+1)]))},cfg);const p=await page(shared);try{const d=p.w.document,map=d.getElementById('map');for(const [width,height]of [[1024,650],[1366,768],[1600,800]]){Object.defineProperty(map,'clientWidth',{configurable:true,value:width});Object.defineProperty(map,'clientHeight',{configurable:true,value:height});p.w.FZHostApp.pane('floor');p.w.dispatchEvent(new p.w.Event('resize'));const labels=[...d.querySelectorAll('#sectionLabels .section-marker,#sectionOverflow .section-marker')];assert.equal(labels.length,10);assert.equal(d.querySelectorAll('#sectionOverflow .section-marker').length,0);assert.equal(d.querySelectorAll('#sectionLabels .section-marker').length,10);assert.equal(d.getElementById('sectionLabels').parentElement,map);assert.equal(d.querySelectorAll('#map .section-marker').length,10);assert.equal(new Set(labels.map(x=>x.dataset.sectionLabel)).size,10);assert(d.getElementById('sectionLabels').classList.contains('dense'));for(const label of labels){assert(label.querySelector('.section-number').textContent);assert(label.querySelector('.section-server').textContent);assert(!label.querySelector('.section-beeper'));}}assert.equal(d.querySelectorAll('#map .table').length,56);assert.equal(shared.commits.length,0);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Assigned reservations show blue only on the reserved operational day; occupied tables stay red',async()=>{const shared=fixture();shared.data.app.reservations={today:{name:'Guest',date:'2026-10-21',time:'18:00',people:6,table:'B2'},future:{name:'Future',date:'2026-10-23',time:'18:00',people:6,table:'B3'}};const p=await page(shared);try{const d=p.w.document;await waitFor(()=>d.querySelector('[data-table="B2"]').classList.contains('reserved'),'reserved floor');assert(!d.querySelector('[data-table="B3"]').classList.contains('reserved'));await seatUI(p);assert(d.querySelector('[data-table="B2"]').classList.contains('seated'));assert(!d.querySelector('[data-table="B2"]').classList.contains('reserved'));assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Large-party continuation cells repeat the same red party table without adding extra parties',async()=>{const p=await page();try{await seatUI(p);const d=p.w.document,cells=[...d.querySelectorAll('[data-party-table="B2"]')];assert.equal(cells.length,2);assert(cells.every(c=>c.classList.contains('party')&&c.querySelector('b').textContent==='B2'));assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries.filter(e=>e.kind==='party').length,1);cells[1].click();assert.equal(d.getElementById('tableDialog').open,true);assert.match(d.getElementById('tablePanel').textContent,/B2/);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Angela A4 to A3 move releases A4 and keeps one party and the same rotation position',async()=>{const shared=fixture(),cfg=shared.data.app.config;shared.data.app.live.shifts.PM.rows[0].server='Angela';let live=shared.data.app.live;live=C.reduce(live,{type:'SEAT',id:'angela_seat',at:NOW,day:C.dayAt(NOW),shift:'PM',rowId:'aj',table:'A4',secondary:[],people:2},cfg);shared.data.app.live=live;const p=await page(shared);try{const d=p.w.document,before=p.w.FZHostApp.state.shifts.PM.rows[0].entries[0].id;d.querySelector('[data-table="A4"]').click();d.getElementById('moveAction').click();assert.equal(d.querySelectorAll('#modalBody [name=secondary]').length,0);d.getElementById('newPrimary').value='A3';d.getElementById('newPrimary').dispatchEvent(new p.w.Event('change'));assert.match(d.getElementById('movePreview').textContent,/A4 becomes READY/);d.getElementById('savePartyEdit').click();await waitFor(()=>p.w.FZHostApp.state.tables.A4.status==='ready'&&!p.w.FZHostApp.connection.busy,'A4 released');const state=p.w.FZHostApp.state;assert.equal(state.tables.A3.status,'seated');assert.equal(Object.keys(state.parties).length,1);assert.equal(state.shifts.PM.rows[0].server,'Angela');assert.equal(state.shifts.PM.rows[0].entries.length,1);assert.equal(state.shifts.PM.rows[0].entries[0].id,before);assert.equal(state.shifts.PM.rows[0].entries[0].primary,'A3');assert.equal(d.querySelector('[data-table="A4"]').classList.contains('ready'),true);assert.equal(d.querySelector('[data-table="A3"]').classList.contains('seated'),true);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Host CLEAR on a server row removes the selected wrong party and keeps Undo available',async()=>{const p=await page();try{await seatUI(p);const d=p.w.document;p.w.FZHostApp.pane('board');d.querySelector('[data-row-clear="aj"]').click();assert.equal(d.getElementById('modalTitle').textContent,'Clear Wrong Table');d.querySelector('[data-clear-entry]').click();await waitFor(()=>p.w.FZHostApp.state.tables.B2.status==='ready'&&!p.w.FZHostApp.connection.busy,'clear wrong table');assert.equal(p.w.FZHostApp.state.tables.B3.status,'ready');assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries.length,0);assert.equal(Object.keys(p.w.FZHostApp.state.undo).length,1);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Board selects the top row at the earliest open box and preselects it for SEAT',async()=>{const shared=fixture(),rows=[['ashley','Ashley Garcia','5',3],['bar','Sarah Kibler','BAR',3],['alaina','Alaina Montalvo','2',4],['angela','Angela Grizzad','3',4],['hannah','Hannah Dempsey','4',4]];shared.data.app.live.shifts.PM.rows=rows.map(([id,server,section,count])=>({id,server,section,cut:false,entries:Array.from({length:count},(_,i)=>({id:id+i,kind:'party',primary:'A1',secondary:[],people:id==='ashley'&&i===2?6:2,at:NOW})).concat(id==='bar'?[{id:'auto_bar',kind:'auto',at:NOW}]:[])}));const p=await page(shared);try{const d=p.w.document;assert.equal(d.getElementById('nextName').textContent,'Alaina');assert.equal(d.querySelector('.board-row.next .row-meta strong').textContent,'Alaina');d.getElementById('seatNext').click();d.querySelector('[data-pick-table="B2"]').click();d.getElementById('wizardNext').click();d.getElementById('wizardNext').click();assert.equal(d.querySelector('.server-pick.selected').dataset.server,'alaina');assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('READY closes all dialogs after saving and retains rotation entries',async()=>{const p=await page();try{await seatUI(p);const d=p.w.document;d.querySelector('[data-table="B2"]').click();assert(d.getElementById('tableDialog').open);d.getElementById('readyAction').click();await waitFor(()=>p.w.FZHostApp.state.tables.B2.status==='ready'&&!p.w.FZHostApp.connection.busy&&!d.getElementById('tableDialog').open,'ready closes panel');assert.equal(d.querySelectorAll('dialog[open]').length,0);assert.equal(p.w.FZHostApp.state.tables.B3.status,'ready');assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries.length,1);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});
test('Alaina remains next when another server is seated out of turn',async()=>{const shared=fixture();shared.data.app.live.shifts.PM.rows=[{id:'ashley',server:'Ashley',section:'5',cut:false,entries:[]},{id:'alaina',server:'Alaina',section:'2',cut:false,entries:[]}];const p=await page(shared);try{const d=p.w.document;assert.equal(d.getElementById('nextName').textContent,'Alaina');await p.w.FZHostApp.send('SEAT',{rowId:'ashley',table:'A4',people:2,secondary:[]});assert.equal(d.getElementById('nextName').textContent,'Alaina');assert.equal(d.querySelector('.board-row.next .row-meta strong').textContent,'Alaina');assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Floor reuses staff label nodes and cached placement on unchanged resize and table state updates',async()=>{const p=await page();try{const d=p.w.document,map=d.getElementById('map');Object.defineProperty(map,'clientWidth',{configurable:true,value:1024});Object.defineProperty(map,'clientHeight',{configurable:true,value:650});p.w.FZHostApp.pane('floor');p.w.dispatchEvent(new p.w.Event('resize'));const label=d.querySelector('#sectionLabels .section-marker'),line=d.querySelector('#sectionLabels svg line');p.w.dispatchEvent(new p.w.Event('resize'));assert.equal(d.querySelector('#sectionLabels svg line'),line);await p.w.FZHostApp.send('SKIP',{rowId:'aj',count:1});assert.equal(d.querySelector('#sectionLabels .section-marker'),label);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('One confirmed SAVE does not rebuild identical Board and Floor twice; timings expose database wait',async()=>{const p=await page();try{const d=p.w.document;let deliveries=0;const original=p.w.FZHostApp.connection.onState;p.w.FZHostApp.connection.onState=s=>{deliveries++;original(s);};const first=d.querySelector('.board-row');await p.w.FZHostApp.send('SKIP',{rowId:'aj',count:1});assert.equal(deliveries,1);const row=d.querySelector('.board-row');assert.notEqual(row,first);const key=p.w.FZHostApp.connection.state.revision;p.w.FZHostApp.connection.adopt();assert.equal(deliveries,1);assert.equal(p.w.FZHostApp.connection.state.revision,key);assert.equal(d.querySelector('.board-row'),row);assert.match(d.getElementById('lastSaved').textContent,/DB .*UI .*tries 1/);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('SAVE still confirms and unlocks when tablet local storage writes and removal fail',async()=>{const p=await page();try{const proto=p.w.Storage.prototype;proto.setItem=function(){throw new p.w.DOMException('Quota exceeded','QuotaExceededError');};proto.removeItem=function(){throw new p.w.DOMException('Storage unavailable','SecurityError');};await seatUI(p);assert.equal(p.w.FZHostApp.connection.busy,false);await p.w.FZHostApp.send('SKIP',{rowId:'aj',count:1});assert.equal(p.w.FZHostApp.connection.busy,false);assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries.length,2);assert.equal(p.shared.commits.filter(c=>c.path==='app/live').length,2);assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('Expired pending operation on one tablet no longer blocks a new SAVE',async()=>{const p=await page();try{const c=p.w.FZHostApp.connection;p.w.localStorage.setItem(c.pendingKey,JSON.stringify({id:'old_ipad_save',type:'SEAT',at:NOW-180000,table:'M2',rowId:'bar',people:2,shift:'PM',day:C.dayAt(NOW)}));await seatUI(p);assert.equal(p.w.FZHostApp.state.tables.M2.status,'ready');assert.equal(p.shared.commits.filter(c=>c.path==='app/live').length,1);assert.equal(c.busy,false);assert.deepEqual(p.errors,[]);}finally{p.dom.window.close();}});
test('Recent unresolved pending SAVE remains guarded against duplicate retry',async()=>{const p=await page();try{const c=p.w.FZHostApp.connection;p.w.localStorage.setItem(c.pendingKey,JSON.stringify({id:'recent_save',type:'SKIP',at:NOW,shift:'PM',rowId:'aj',count:1,day:C.dayAt(NOW)}));await assert.rejects(p.w.FZHostApp.send('SKIP',{rowId:'aj',count:1}),/previous operation/);assert.equal(p.shared.commits.length,0);await c.recoverPending();assert.equal(p.shared.commits.length,1);assert.equal(c.readPending(),null);}finally{p.dom.window.close();}});

test('Undo menu restores accidentally READY B2 with its secondary and no new Board turn',async()=>{const p=await page();try{await seatUI(p);const id=p.w.FZHostApp.state.tables.B2.partyId;await p.w.FZHostApp.send('STATUS',{table:'B2',status:'ready',partyId:id});assert.equal(p.w.FZHostApp.state.tables.B2.status,'ready');p.w.FZHostApp.operation('undo');const button=p.w.document.querySelector('[data-restore-ready="'+id+'"]');assert(button);button.click();await waitFor(()=>p.w.FZHostApp.state.tables.B2.status==='seated'&&!p.w.FZHostApp.connection.busy,'restore wrong ready');assert.equal(p.w.FZHostApp.state.tables.B3.partyId,id);assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries.length,1);assert.equal(p.w.FZHostApp.state.tables.B2.partyId,id);await assert.rejects(p.w.FZHostApp.send('RESTORE_READY',{rowId:'aj',entryId:id}),/already seated/);assert.deepEqual(p.errors,[]);}finally{p.dom.window.close();}});
test('Wrong Ready restoration cannot overwrite a newer party on the same table',async()=>{const p=await page();try{await seatUI(p);const id=p.w.FZHostApp.state.tables.B2.partyId;await p.w.FZHostApp.send('STATUS',{table:'B2',status:'ready',partyId:id});await p.w.FZHostApp.send('SEAT',{table:'B2',rowId:'aj',people:2,secondary:[],confirmedRiskIds:[id]});const newer=p.w.FZHostApp.state.tables.B2.partyId;await assert.rejects(p.w.FZHostApp.send('RESTORE_READY',{rowId:'aj',entryId:id}),/no longer READY/);assert.equal(p.w.FZHostApp.state.tables.B2.partyId,newer);assert.equal(p.w.FZHostApp.state.tables.B3.status,'ready');assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries.length,2);}finally{p.dom.window.close();}});

test('Manager audio remains available without scheduling floor rounds', async () => {
  const p = await page();
  try {
    const intervals = [];
    p.w.setInterval = (_, delay) => intervals.push(delay);
    const alerts = new p.w.FloorAlerts();
    p.w.document.dispatchEvent(new p.w.Event('visibilitychange'));
    assert.deepEqual(intervals, []);
    assert.equal(typeof alerts.sound, 'function');
    assert.equal(p.w.document.getElementById('managerFloorAlert'), null);
  } finally {
    p.dom.window.close();
  }
});

test('Formation picker routes 9 to 8 through save and preserves the seated server rotation',async()=>{const shared=fixture();shared.data.app.live.shifts.PM.formation='9 SERVER';const p=await page(shared);try{await seatUI(p);const d=p.w.document,id=p.w.FZHostApp.state.tables.B2.partyId;d.querySelector('[data-entry-role="Owner"]').click();d.getElementById('firstPassword').value='TestingOnly123';d.getElementById('firstPasswordConfirm').value='TestingOnly123';d.getElementById('firstPasswordForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>d.getElementById('role').value==='Owner','owner setup');p.w.FZHostApp.operation('setup');d.getElementById('setupFormation').value='8 SERVER';d.getElementById('setupFormation').dispatchEvent(new p.w.Event('change'));assert.equal(d.getElementById('changeFormation').value,'8 SERVER');assert.match(d.getElementById('modalBody').textContent,/Current Board: 9 SERVER/);d.getElementById('saveFormationChange').click();await waitFor(()=>p.w.FZHostApp.state.shifts.PM.formation==='8 SERVER'&&!p.w.FZHostApp.connection.busy,'8 server applied');assert.equal(p.w.FZHostApp.state.tables.B2.partyId,id);assert.equal(p.w.FZHostApp.state.shifts.PM.rows.find(r=>r.id==='aj').entries.length,1);assert(!p.w.FZHostApp.state.shifts.PM.rows.some(r=>!r.cut&&r.section==='9'));assert.equal(d.getElementById('floorFormation').textContent,'8 SERVER');assert.deepEqual(p.errors,[]);}finally{p.dom.window.close();}});


test('Floor RESERVED holds blue without opening Reservations and syncs across tablets',async()=>{const shared=fixture(),a=await page(shared),b=await page(shared);try{const d=a.w.document;d.querySelector('[data-table="B2"]').click();assert(d.getElementById('seatWizard').open);assert.match(d.getElementById('wizardMarkReserved').textContent,/RESERVED/);d.getElementById('wizardMarkReserved').click();await waitFor(()=>a.w.FZHostApp.state.tables.B2.status==='reserved'&&!a.w.FZHostApp.connection.busy,'manual hold');await waitFor(()=>b.w.FZHostApp.state.tables.B2.status==='reserved','other tablet hold');assert(d.querySelector('[data-table="B2"]').classList.contains('reserved'));assert.equal(d.getElementById('seatWizard').open,false);assert.equal(d.getElementById('reservationList'),null);assert.equal(a.w.FZHostApp.state.shifts.PM.rows[0].entries.length,0);d.querySelector('[data-table="B2"]').click();assert(d.getElementById('releaseReserved'));assert.equal(d.getElementById('seatForm'),null);d.getElementById('releaseReserved').click();await waitFor(()=>a.w.FZHostApp.state.tables.B2.status==='ready'&&!a.w.FZHostApp.connection.busy,'release hold');await seatUI(a);assert.equal(a.w.FZHostApp.state.tables.B2.status,'seated');assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);}finally{a.dom.window.close();b.dom.window.close();}});

test('Confirmed seating needs no immediate host acknowledgement',async()=>{const p=await page();try{p.w.document.querySelector('[data-entry-role="Front Host"]').click();await seatUI(p);assert.equal(p.w.document.getElementById('tableServiceAlert'),null);assert.equal(p.shared.commits.filter(c=>c.path==='app/live').length,1);}finally{p.dom.window.close();}});

test('Choosing a formation immediately shares unassigned section positions without creating server rows',async()=>{const shared=fixture();shared.data.app.live=C.initial(shared.data.app.config,NOW);const a=await page(shared),b=await page(shared);try{const d=a.w.document;a.w.FZHostApp.operation('setup');const picker=d.getElementById('setupFormation'),form=Object.keys(shared.data.app.config.formations)[0];picker.value=form;picker.dispatchEvent(new a.w.Event('change'));await waitFor(()=>b.w.FZHostApp.state.shifts.PM.formation===form&&!a.w.FZHostApp.connection.busy,'formation synced');const board=b.w.FZHostApp.state.shifts.PM;assert.equal(board.rows.length,0);assert.equal(Object.keys(board.assignments).length,0);for(const [section,tables]of Object.entries(shared.data.app.config.formations[form])){assert(b.w.document.querySelector('[data-section-label="'+section+'"]'),'section '+section);assert.match(b.w.document.querySelector('[data-section-label="'+section+'"] .section-server').textContent,/NOT ASSIGNED/);for(const id of tables)assert.equal(b.w.document.querySelector('[data-table="'+id+'"]').dataset.section,section);}assert.equal(b.w.FZHostApp.state.shifts.AM.formation,'');assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);}finally{a.dom.window.close();b.dom.window.close();}});


test('Waiting List follows Reservations, saves name and phone across devices, does not open Messages while disconnected, archives seated and cancelled parties',async()=>{const shared=fixture(),a=await page(shared),b=await page(shared);try{const d=a.w.document;assert.deepEqual([...d.querySelectorAll('nav [data-pane]:not([hidden])')].map(x=>x.dataset.pane),['board','floor','reservations','waiting','messages','settings']);d.querySelector('[data-pane="waiting"]').click();assert(d.getElementById('waiting').classList.contains('active'));d.getElementById('waitingName').value='Eunice';d.getElementById('waitingPhone').value='2565550100';d.getElementById('waitingGuests').value='7';d.getElementById('waitingForm').dispatchEvent(new a.w.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>Object.keys(b.w.FZHostApp.state.waiting||{}).length===1&&!a.w.FZHostApp.connection.busy,'waiting synced');assert.match(b.w.document.getElementById('waitingRows').textContent,/Eunice/);assert.match(b.w.document.getElementById('waitingRows').textContent,/7 guests/);assert.equal(d.getElementById('waitingName').value,'');d.querySelector('[data-wait-text]').click();await waitFor(()=>d.getElementById('toast').textContent.includes('SMS NOT CONNECTED'),'disconnected SMS feedback');assert(!d.getElementById('waitingSms'));assert(!d.getElementById('modal').open);assert.match(d.getElementById('waitingRows').textContent,/#001/);d.querySelector('[data-wait-finish][data-status="seated"]').click();await waitFor(()=>Object.keys(b.w.FZHostApp.state.waiting||{}).length===0&&!a.w.FZHostApp.connection.busy,'seated archived');assert.equal(Object.values(b.w.FZHostApp.state.waitingHistory)[0].status,'seated');d.getElementById('waitingName').value='Second Guest';d.getElementById('waitingPhone').value='2565550102';d.getElementById('waitingForm').dispatchEvent(new a.w.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>Object.keys(b.w.FZHostApp.state.waiting||{}).length===1&&!a.w.FZHostApp.connection.busy,'second guest');assert.match(d.getElementById('waitingRows').textContent,/#002/);d.querySelector('[data-wait-finish][data-status="cancelled"]').click();await waitFor(()=>Object.keys(b.w.FZHostApp.state.waiting||{}).length===0&&!a.w.FZHostApp.connection.busy,'cancelled archived');assert.equal(Object.values(b.w.FZHostApp.state.waitingHistory).find(r=>r.name==='Second Guest').status,'cancelled');assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);}finally{a.dom.window.close();b.dom.window.close();}});



test('Voice Buka opens Floor as Host and Tutup closes dialogs to login without database changes',async()=>{const shared=fixture();let recognition;shared.SpeechRecognition=class{constructor(){recognition=this;}start(){this.onstart?.();}abort(){this.onend?.();}};const p=await page(shared);try{const d=p.w.document;assert.equal(d.getElementById('roleGate').hidden,false);d.getElementById('voiceToggle').click();assert.match(d.getElementById('voiceToggle').textContent,/MIC ON/);const say=text=>recognition.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});say('Buka.');assert.equal(d.getElementById('roleGate').hidden,true);assert(d.getElementById('floor').classList.contains('active'));assert.equal(d.getElementById('role').value,'Front Host');d.querySelector('[data-table="B2"]').click();assert.equal(d.getElementById('seatWizard').open,true);say('Tutup');assert.equal(d.getElementById('roleGate').hidden,false);assert.equal(d.getElementById('seatWizard').open,false);say('please buka the door');assert.equal(d.getElementById('roleGate').hidden,false);say('buka');assert(d.getElementById('floor').classList.contains('active'));assert.equal(d.getElementById('roleGate').hidden,true);assert.equal(shared.commits.length,0);d.getElementById('voiceToggle').click();say('tutup');assert.equal(d.getElementById('roleGate').hidden,true);assert.deepEqual(p.errors,[]);}finally{await pause(80);p.dom.window.close();}});

test('Voice interim Buka enters Host Floor directly from login; interim Tutup logs out before recognition ends',async()=>{const shared=fixture();let recognition;shared.SpeechRecognition=class{constructor(){recognition=this;}start(){this.onstart?.();}abort(){this.onend?.();}};const p=await page(shared);try{const d=p.w.document;d.getElementById('voiceToggle').click();const say=(text,final=false,index=0)=>recognition.onresult({resultIndex:index,results:Array.from({length:index+1},(_,i)=>Object.assign([{transcript:i===index?text:''}],{isFinal:final}))});say('buka');assert.equal(d.getElementById('roleGate').hidden,true);assert.equal(d.getElementById('role').value,'Front Host');assert(d.getElementById('floor').classList.contains('active'));recognition.onstart();say('tutup');assert.equal(d.getElementById('roleGate').hidden,false);recognition.onstart();say('buka');assert.equal(d.getElementById('roleGate').hidden,true);assert(d.getElementById('floor').classList.contains('active'));d.getElementById('voiceToggle').click();assert.deepEqual(p.errors,[]);}finally{await pause(80);p.dom.window.close();}});

test('Voice seats with active server, reserves blue, cleans, readies, deletes with Undo and rejects commands while logged out',async()=>{const p=await page();try{const d=p.w.document,V=p.w.FZHostApp;await V.handleVoiceCommand({table:'B2',action:'reserved'});assert.equal(V.state.tables.B2.status,'ready');await V.handleVoiceCommand('buka');await V.handleVoiceCommand({table:'B2',action:'reserved'});assert.equal(V.state.tables.B2.status,'reserved');await V.handleVoiceCommand({table:'B2',action:'ready'});assert.equal(V.state.tables.B2.status,'ready');await V.handleVoiceCommand({table:'B2',action:'seat',people:2,server:'A.J.'});assert.equal(V.state.parties[V.state.tables.B2.partyId].people,2);const id=V.state.tables.B2.partyId;await V.handleVoiceCommand({table:'B2',action:'cleaning'});assert.equal(V.state.tables.B2.status,'cleaning');assert.equal(V.state.shifts.PM.rows[0].entries[0].id,id);await V.handleVoiceCommand({table:'B2',action:'ready'});await V.handleVoiceCommand({table:'B2',action:'seat',people:2,server:'Nobody'});assert.equal(V.state.tables.B2.status,'ready');await V.handleVoiceCommand({table:'B2',action:'seat',people:2,server:'AJ'});await V.handleVoiceCommand({table:'B2',action:'delete'});assert.equal(V.state.tables.B2.status,'ready');assert.equal(V.state.shifts.PM.rows[0].entries.length,1);assert.equal(Object.keys(V.state.undo).length,1);await V.handleVoiceCommand('tutup');assert.equal(d.getElementById('roleGate').hidden,false);assert.deepEqual(p.errors,[]);}finally{await pause(80);p.dom.window.close();}});

test('Indonesian seating command retries only the server name in English and restores Indonesian recognition',async()=>{const shared=fixture();let recognition;shared.SpeechRecognition=class{constructor(){recognition=this;}start(){this.onstart?.();}abort(){this.onend?.();}};const p=await page(shared);try{const d=p.w.document,V=p.w.FZHostApp;await V.handleVoiceCommand('buka');d.getElementById('voiceToggle').click();assert.equal(recognition.lang,'id-ID');const say=text=>recognition.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});say('B2 dua nama asing');assert.equal(V.state.tables.B2.status,'ready');await waitFor(()=>recognition.lang==='en-US','English server name recognition');assert.match(d.getElementById('voiceToggle').textContent,/MIC EN/);say('A J');await waitFor(()=>V.state.tables.B2.status==='seated'&&!V.connection.busy,'English name seat');assert.equal(V.state.parties[V.state.tables.B2.partyId].rowId,'aj');await waitFor(()=>recognition.lang==='id-ID','return to Indonesian');assert.match(d.getElementById('voiceToggle').textContent,/MIC ON/);d.getElementById('voiceToggle').click();assert.deepEqual(p.errors,[]);}finally{await pause(80);p.dom.window.close();}});

test('Voice does not show speech subtitles, unknown transcripts or command-result toast boxes',async()=>{const shared=fixture();let recognition;shared.SpeechRecognition=class{constructor(){recognition=this;}start(){this.onstart?.();}abort(){this.onend?.();}};const p=await page(shared);try{const d=p.w.document;d.getElementById('voiceToggle').click();const say=text=>recognition.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});say('private words that should never appear');assert(!d.body.textContent.includes('private words'));assert(!d.getElementById('voiceToggle').title.includes('private words'));say('buka');assert.equal(d.getElementById('toast').style.display,'none');await p.w.FZHostApp.handleVoiceCommand({table:'B2',action:'seat',people:2,server:'Ariana Garner'});assert.equal(p.w.FZHostApp.state.tables.B2.status,'seated');assert.equal(d.getElementById('toast').style.display,'none');d.getElementById('voiceToggle').click();assert.deepEqual(p.errors,[]);}finally{await pause(80);p.dom.window.close();}});

test('Auto update waits for pending writes, open dialogs, and both waiting and reservation drafts',async()=>{const p=await page();try{const d=p.w.document,V=p.w.FZHostApp;await waitFor(()=>V.updates,'updater ready');assert(V.updates.options.isSafe());d.getElementById('waitingName').value='Guest';assert.equal(V.updates.options.isSafe(),false);d.getElementById('waitingName').value='';
 openReservationTab(p);assert(V.updates.options.isSafe());
 d.getElementById('addReservation').click();
 d.getElementById('resName').value='Reservation draft';
 d.querySelector('nav [data-pane="board"]').click();
 assert.equal(V.updates.options.isSafe(),false);
 openReservationTab(p);
 d.getElementById('cancelNewReservation').click();
 assert(V.updates.options.isSafe());V.connection.busy=true;assert.equal(V.updates.options.isSafe(),false);V.connection.busy=false;d.getElementById('modal').showModal();assert.equal(V.updates.options.isSafe(),false);d.getElementById('modal').close();V.connection.savePending(V.connection.command('STATUS',{table:'B2',status:'ready'}));assert.equal(V.updates.options.isSafe(),false);V.connection.clearPending();assert(V.updates.options.isSafe());}finally{p.dom.window.close();}});

test('Reservation delete preserves original phone and restores same ID across devices with Undo Delete',async()=>{const shared=fixture();shared.data.app.config.formations.test={'2':['B2','B3'],'4':['L5','L6','A4']};shared.data.app.reservations={one:{name:'Recover Guest',date:'2026-10-23',time:'19:00',people:8,phone:'2565550123',table:'B2',secondary:['B3'],note:'Keep note'},two:{name:'Other Guest',date:'2026-10-24',time:'18:00',people:6,phone:'2565550124'}};const a=await page(shared),b=await page(shared);try{const d=a.w.document;openReservationTab(a);await waitFor(()=>d.querySelector('[data-res-delete="one"]'),'reservation');d.querySelector('[data-res-delete="one"]').click();await waitFor(()=>shared.data.app.reservations.one.status==='deleted','soft delete');assert.equal(shared.data.app.reservations.one.phone,'2565550123');assert.equal(d.querySelector('[data-res-row="one"]'),null);openReservationTab(b);assert.equal(b.w.document.querySelector('[data-res-row="one"]'),null);d.getElementById('undoReservationDelete').click();assert.match(d.getElementById('reservationUndoList').textContent,/2565550123/);d.querySelector('[data-res-restore="one"]').click();await waitFor(()=>shared.data.app.reservations.one.status==='scheduled','restore');assert.equal(shared.data.app.reservations.one.phone,'2565550123');assert.equal(shared.data.app.reservations.one.note,'Keep note');assert.equal(Object.keys(shared.data.app.reservations).length,2);await waitFor(()=>b.w.document.querySelector('[data-res-row="one"]'),'restored sync');assert.equal(shared.data.app.reservations.two.name,'Other Guest');assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);}finally{await pause(40);a.dom.window.close();b.dom.window.close();}});

test('Deleted reservations do not reserve floor tables or trigger reminders; selected-date range includes prior days',async()=>{const shared=fixture();shared.data.app.reservations={gone:{name:'Deleted Guest',date:'2026-10-21',time:'18:00',people:6,table:'B2',status:'deleted',deletedAt:NOW},old:{name:'Yesterday',date:'2026-10-20',time:'18:00',people:6},future:{name:'Tomorrow',date:'2026-10-22',time:'18:00',people:6}};const p=await page(shared);try{const d=p.w.document;assert(!d.querySelector('[data-table="B2"]').classList.contains('reserved'));assert(!d.querySelector('.reservation-flow-alert'));openReservationTab(p);d.getElementById('resDate').value='2026-10-20';d.getElementById('reservationsFromDate').click();assert(d.querySelector('[data-res-row="old"]'));assert(d.querySelector('[data-res-row="future"]'));assert.equal(d.querySelector('[data-res-row="gone"]'),null);d.getElementById('onReservationDate').click();assert(d.querySelector('[data-res-row="old"]'));assert(!d.querySelector('[data-res-row="future"]'));d.getElementById('upcomingReservations').click();assert(!d.querySelector('[data-res-row="old"]'));assert(d.querySelector('[data-res-row="future"]'));assert.deepEqual(p.errors,[]);}finally{p.dom.window.close();}});

test('Online bookings arrive live with email, source and public booking link',async()=>{const shared=fixture(),p=await page(shared);try{const d=p.w.document;openReservationTab(p);const row={name:'Online Guest',date:'2026-10-25',time:'18:30',people:7,email:'guest@example.com',phone:'',table:'',note:'Birthday',status:'scheduled',source:'online',online:{fingerprint:'test',consentAt:NOW}};await shared.firebase.apps[0].database().ref('app/reservations/web_fixture').set(row);await waitFor(()=>d.querySelector('[data-res-row="web_fixture"]'),'online booking realtime');const shown=d.querySelector('[data-res-row="web_fixture"]');assert.equal(shown.querySelector('.res-contact span').textContent,row.email);assert.equal(shown.querySelector('.res-guest').textContent,row.name);assert(!shown.querySelector('[data-res-field]'));assert.match(shown.textContent,/ONLINE BOOKING/);shown.querySelector('[data-res-details]').click();assert.match(d.querySelector('.reservation-detail-card').textContent,/guest@example.com/);assert.match(d.querySelector('.reservation-detail-card').textContent,/IXTURE/);d.getElementById('backToReservations').click();assert.equal(shared.commits.filter(c=>c.path==='app/live').length,0);d.getElementById('guestBookingLink').click();assert.match(d.getElementById('guestBookingURL').value,/hollyfree85-ai\.github\.io\/FZ-Host-Board\/book\.html/);assert(d.getElementById('guestBookingURL').readOnly);d.getElementById('backToReservations').click();assert(d.querySelector('[data-res-row="web_fixture"]'));assert.deepEqual(p.errors,[]);}finally{await pause(30);p.dom.window.close();}});

test('new online booking alerts both tablets on the reservations page and above its dialogs, updates without duplicates and persists acknowledgment',async()=>{
 const shared=fixture();
 // The TV is already pinned to AM. PM guest alerts must not switch it or write any data.
 const tv={day:shared.data.app.live.day,shift:'AM',selectedAt:NOW,cards:[]};
 shared.data.app.floorRotation=clone(tv);
 const a=await page(shared),b=await page(shared),record={name:'Hailey Fixture',date:'2026-10-25',time:'18:30',people:8,phone:'2565550123',source:'online',status:'scheduled',at:NOW};
 try{
  for(const p of [a,b]){p.w.document.querySelector('[data-entry-role="Front Host"]').click();openReservationTab(p);}
  const ref=shared.firebase.apps[0].database().ref('app/reservations/web_alert');await ref.set(record);
  for(const p of [a,b]){const d=p.w.document;await waitFor(()=>d.querySelector('.reservation-flow-alert'),'online alert');assert.equal(d.querySelectorAll('.reservation-flow-alert').length,1);assert.equal(d.getElementById('reservationAlertStack').parentElement,d.body);assert.match(d.querySelector('.reservation-flow-alert').textContent,/NEW ONLINE BOOKING.*Hailey Fixture.*8 guests.*Oct 25, 2026.*6:30 PM/);}
  await ref.set({...record,people:9,updatedAt:NOW+10});await waitFor(()=>b.w.document.querySelector('.reservation-flow-alert').textContent.includes('9 guests'),'alert details update');assert.equal(b.w.document.querySelectorAll('.reservation-flow-alert').length,1);
  a.w.document.querySelector('.reservation-flow-alert [data-ack]').click();a.w.dispatchEvent(new a.w.Event('focus'));assert.equal(a.w.document.querySelector('.reservation-flow-alert'),null);
  b.w.document.getElementById('guestBookingLink').click();
  await waitFor(()=>b.w.document.getElementById('reservationAlertStack').parentElement.id==='modal','alert follows the guest booking dialog');
  b.w.document.getElementById('modalClose').click();await waitFor(()=>b.w.document.getElementById('reservationAlertStack').parentElement===b.w.document.body,'alert returns to page');
  b.w.document.getElementById('logout').click();assert.equal(b.w.document.querySelector('.reservation-flow-alert'),null);b.w.document.querySelector('[data-entry-role="Front Host"]').click();await waitFor(()=>b.w.document.querySelector('.reservation-flow-alert'),'unacknowledged alert after login');
  a.w.document.getElementById('logout').click();a.w.document.querySelector('[data-entry-role="Front Host"]').click();assert.equal(a.w.document.querySelector('.reservation-flow-alert'),null);
  await ref.set({...record,status:'deleted',deletedAt:NOW});await waitFor(()=>!b.w.document.querySelector('.reservation-flow-alert'),'deleted booking alert cleared');await pause(60);assert.deepEqual(shared.data.app.floorRotation,tv);assert.equal(shared.commits.length,0);assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{a.dom.window.close();b.dom.window.close();}
});

test('60, 30 and 15 minute alerts each appear once and wake-up does not add a ten-minute alert',async()=>{
 const shared=fixture();shared.data.app.reservations={remind:{name:'Reminder Guest',date:'2026-10-21',time:'18:00',people:8,phone:'2565550123'}};
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();assert.match(d.querySelector('.reservation-flow-alert').textContent,/RESERVATION IN 1 HOUR/);d.querySelector('[data-ack]').click();
  p.w.FZHostApp.connection.now=()=>NOW+30*60000;p.w.dispatchEvent(new p.w.Event('focus'));assert.match(d.querySelector('.reservation-flow-alert').textContent,/RESERVATION IN 30 MINUTES/);d.querySelector('[data-ack]').click();
  p.w.FZHostApp.connection.now=()=>NOW+45*60000;d.dispatchEvent(new p.w.Event('visibilitychange'));
  const card=d.querySelector('.reservation-flow-alert');
  assert.match(card.textContent,/RESERVATION IN 15 MINUTES/);assert.match(card.textContent,/Reminder Guest/);assert.match(card.textContent,/8 guests/);
  p.w.dispatchEvent(new p.w.Event('focus'));assert.equal(d.querySelectorAll('.reservation-flow-alert').length,1);
  card.querySelector('[data-ack]').click();
  p.w.FZHostApp.connection.now=()=>NOW+50*60000;d.dispatchEvent(new p.w.Event('visibilitychange'));assert.equal(d.querySelector('.reservation-flow-alert'),null);assert.equal(shared.commits.length,0);assert.deepEqual(p.errors,[]);
 }finally{await pause(50);p.dom.window.close();}
});

async function connectMockSms(p,{online=true}={}){
 const d=p.w.document,calls=[],jobs=[];
 p.w.fetch=async(url,init)=>{
  const action=String(url).split('/api/mode-b/')[1];
  if(!action)return {ok:true,json:async()=>({databaseURL:'https://fixture.test',path:'app'})};
  const payload=JSON.parse(init.body);calls.push({action,payload});
  if(action==='host/state')return {ok:true,json:async()=>({online,jobs:clone(jobs),messages:[]})};
  if(action==='host/send'){
   if(!online)return {ok:false,json:async()=>({error:'Motorola gateway is offline'})};
   const existing=jobs.find(j=>j.record_id===payload.id&&j.kind===payload.kind);
   const job=existing||{id:'job-'+jobs.length,record_id:payload.id,kind:payload.kind,revision:payload.expectedRevision,status:'queued'};
   if(!existing)jobs.push(job);
   return {ok:true,json:async()=>({id:job.id,status:job.status})};
  }
  return {ok:false,json:async()=>({error:'Unexpected mock route'})};
 };
 if(!d.querySelector('.active [data-sms-connect]'))openReservationTab(p);
 d.querySelector('.active [data-sms-connect]').click();d.getElementById('modeBKey').value='test-only-key-00000000000000000000000';d.getElementById('modeBConnect').click();
 await waitFor(()=>d.getElementById('modeBConnectionStatus').textContent.includes('CONNECTED'),'mock SMS connected');
 d.getElementById('modalClose').click();
 await pause(120); // let normal role-entry operations settle before SMS assertions
 return {calls,jobs};
}
test('reservation text stays within FZ Board, uses prefilled message and sends exactly once',async()=>{
 const shared=fixture(),record={name:'Hailey & family',date:shared.data.app.live.day,time:'18:30',people:8,phone:'(256) 555-0123',smsConsent:{phone:'+12565550123',at:NOW-1000}};shared.data.app.reservations={text:record,missing:{...record,name:'Email Only',phone:''}};
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();const mock=await connectMockSms(p);const baseline=shared.commits.length;openReservationTab(p);
  assert(d.querySelector('[data-res-text="missing"]').disabled);d.querySelector('[data-res-text="text"]').click();
  const body=d.getElementById('modeBReplyBody');assert.match(body.value,/Hailey & family/);assert.match(body.value,/8 guests/);assert.equal(d.querySelector('#modalBody a[href^="sms:"]'),null);assert.equal(d.querySelector('#modalBody a[href*="messages.google.com"]'),null);
  body.value+=' Please arrive together.';const send=d.getElementById('modeBReplySend');send.click();send.click();
  await waitFor(()=>!d.getElementById('modal').open&&d.querySelector('#reservations.active #reservationList'),'return to reservations');
  const sent=mock.calls.filter(c=>c.action==='host/send');assert.equal(sent.length,1);assert.equal(sent[0].payload.id,'text');assert.match(sent[0].payload.body,/arrive together/);assert.equal(sent[0].payload.kind,'reminderFirst');assert.match(sent[0].payload.expectedRevision,/12565550123/);assert.equal(shared.commits.length,baseline);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
test('reservation SMS refuses stale guest details without launching any messaging app',async()=>{
 const shared=fixture(),record={name:'Guest',date:shared.data.app.live.day,time:'18:30',people:8,phone:'2565550123',smsConsent:{phone:'+12565550123',at:NOW-1000}};shared.data.app.reservations={text:record};const p=await page(shared);
 try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();const mock=await connectMockSms(p);const baseline=shared.commits.length;openReservationTab(p);d.querySelector('[data-res-text="text"]').click();
  await shared.firebase.apps[0].database().ref('app/reservations/text').set({...record,phone:'2565550199',updatedAt:NOW});await pause(30);d.getElementById('modeBReplySend').click();assert(!d.getElementById('modal').open&&d.querySelector('#reservations.active #reservationList'));assert.match(d.getElementById('toast').textContent,/Reservation changed/);assert.equal(mock.calls.filter(c=>c.action==='host/send').length,0);assert.equal(shared.commits.length,baseline);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
test('waiting bell submits one request in place; queued is not sent; only gateway result changes status',async()=>{
 const shared=fixture();C.addWaiting(shared.data.app.live,{id:'w1',name:'Waiting Guest',phone:'2565550100',people:3,at:NOW},NOW);
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();d.querySelector('[data-pane="waiting"]').click();const mock=await connectMockSms(p);const baseline=shared.commits.length;
  const bell=d.querySelector('[data-wait-text="w1"]');bell.click();bell.click();
  await waitFor(()=>d.getElementById('waitingRows').textContent.includes('SMS QUEUED'),'queued status');
  assert.equal(mock.calls.filter(c=>c.action==='host/send').length,1);assert(!d.getElementById('modal').open);assert(d.querySelector('[data-wait-text="w1"]').disabled);assert(!d.getElementById('waitingRows').textContent.includes('SMS SENT'));
  mock.jobs[0].status='sent';p.w.Date.now=()=>NOW+10000;p.w.dispatchEvent(new p.w.Event('focus'));await waitFor(()=>d.getElementById('waitingRows').textContent.includes('SMS SENT'),'confirmed send result',12000);
  assert.equal(shared.data.app.live.waiting.w1.done,undefined);assert.equal(shared.commits.length,baseline);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
test('Owner Table Log Book filters source and destination tables, refreshes across devices, and never logs Ready or Reserved',async()=>{const shared=fixture(),a=await page(shared),b=await page(shared);try{const d=a.w.document,V=a.w.FZHostApp,W=b.w.FZHostApp;await V.handleVoiceCommand('buka');await enterLogRole(a,'Owner');assert(!d.querySelector('[data-op="tableHistory"]').hidden);V.operation('tableHistory');assert.equal(d.getElementById('modalTitle').textContent,'Table Log Book');assert.match(d.getElementById('tableHistoryRows').textContent,/No recorded activity/);const writes=shared.commits.length;d.getElementById('historyTable').value='B2';d.getElementById('historyTable').dispatchEvent(new a.w.Event('change'));assert.equal(shared.commits.length,writes);await W.send('SEAT',{table:'B2',rowId:'aj',people:2,secondary:[]});await waitFor(()=>d.querySelector('[data-history-action="SEATED"]'),'live seating history');assert.equal(d.getElementById('historyTable').value,'B2');assert.match(d.getElementById('tableHistoryRows').textContent,/A.J./);await W.send('MOVE',{table:'B2',target:'B3',rowId:'bar',secondary:[]});await waitFor(()=>d.querySelector('[data-history-action="MOVED"]'),'live move history');assert.match(d.getElementById('tableHistoryRows').textContent,/B2 → B3/);assert.match(d.getElementById('tableHistoryRows').textContent,/A.J. → Kibbler/);d.getElementById('historyTable').value='B3';d.getElementById('historyTable').dispatchEvent(new a.w.Event('change'));assert.equal(d.querySelectorAll('.table-history-event').length,1);await W.send('PEOPLE',{table:'B3',people:4});await waitFor(()=>d.querySelector('[data-history-action="PEOPLE_CHANGED"]'),'guest count history');assert.match(d.getElementById('tableHistoryRows').textContent,/2 → 4/);await W.send('STATUS',{table:'B3',status:'ready'});await W.send('TABLE_HOLD',{table:'B3',reserved:true});assert.equal(d.querySelectorAll('.table-history-event').length,2);d.getElementById('modalClose').click();V.pane('floor');d.querySelector('[data-table="B3"]').click();d.getElementById('tableHistoryAction').click();assert.equal(d.getElementById('historyTable').value,'B3');assert.equal(d.getElementById('tableDialog').open,false);assert.equal(d.getElementById('modal').open,true);assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);}finally{await pause(40);a.dom.window.close();b.dom.window.close();}});

async function enterLogRole(p,value){const d=p.w.document;d.querySelector('[data-entry-role="'+value+'"]').click();if(d.getElementById('firstPasswordForm')){d.getElementById('firstPassword').value='TestingOnly123';d.getElementById('firstPasswordConfirm').value='TestingOnly123';d.getElementById('firstPasswordForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));}else{d.getElementById('managerPassword').value='TestingOnly123';d.getElementById('roleForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));}await waitFor(()=>d.getElementById('role').value===value&&!d.getElementById('modal').open,value+' login');}
test('Table Log Book is hidden and guarded for Host and Manager, shown for Owner, and revoked on logout',async()=>{const p=await page();try{const d=p.w.document,V=p.w.FZHostApp;await V.handleVoiceCommand('buka');assert([...d.querySelectorAll('[data-op="tableHistory"]')].every(e=>e.hidden&&p.w.getComputedStyle(e).display==='none'));V.operation('tableHistory');assert(!d.getElementById('modal').open);assert(!d.getElementById('tableHistoryRows'));await enterLogRole(p,'Manager');assert([...d.querySelectorAll('[data-op="tableHistory"]')].every(e=>e.hidden&&p.w.getComputedStyle(e).display==='none'));V.operation('tableHistory');assert(!d.getElementById('modal').open);await enterLogRole(p,'Owner');assert([...d.querySelectorAll('[data-op="tableHistory"]')].every(e=>!e.hidden));V.operation('tableHistory');assert.equal(d.getElementById('modalTitle').textContent,'Table Log Book');d.getElementById('role').value='Front Host';d.getElementById('role').dispatchEvent(new p.w.Event('change'));assert(!d.getElementById('modal').open);assert(!d.getElementById('tableHistoryRows'));assert([...d.querySelectorAll('[data-op="tableHistory"]')].every(e=>e.hidden&&p.w.getComputedStyle(e).display==='none'));await V.send('TABLE_HOLD',{table:'B2',reserved:true});d.querySelector('[data-table="B2"]').click();assert(!d.getElementById('tableHistoryAction'));await enterLogRole(p,'Owner');d.querySelector('[data-table="B2"]').click();assert(d.getElementById('tableHistoryAction'));d.getElementById('tableHistoryAction').click();await V.handleVoiceCommand('tutup');assert(!d.getElementById('modal').open);assert(!d.getElementById('tableHistoryRows'));assert([...d.querySelectorAll('[data-op="tableHistory"]')].every(e=>e.hidden&&p.w.getComputedStyle(e).display==='none'));V.operation('tableHistory');assert(!d.getElementById('modal').open);assert.deepEqual(p.errors,[]);}finally{await pause(40);p.dom.window.close();}});
test('Table Log Book shows Time Table Server Ppl and distinct Done and move statuses',async()=>{const p=await page();try{const d=p.w.document,V=p.w.FZHostApp;await enterLogRole(p,'Owner');await V.send('SEAT',{table:'B2',rowId:'aj',people:3,secondary:[]});await V.send('MOVE',{table:'B2',target:'B2',rowId:'bar',secondary:[]});await V.send('MOVE',{table:'B2',target:'B3',rowId:'bar',secondary:[]});await V.send('MOVE',{table:'B3',target:'B2',rowId:'aj',secondary:[]});V.operation('tableHistory');assert.deepEqual([...d.querySelectorAll('.table-log th')].map(e=>e.textContent),['Time','Table','Server','Ppl','Status']);assert.deepEqual([...d.querySelectorAll('.table-log-status')].map(e=>e.textContent),['Moved server + table','Moved table','Moved server','Done']);assert.match(d.querySelector('.table-log tbody tr').textContent,/B3 → B2/);assert.match(d.querySelector('.table-log tbody tr').textContent,/Kibbler → A.J./);assert(!/Ready|Reserved/.test(d.querySelector('.table-log tbody').textContent));await V.send('DAILY_RESET',{at:NOW+86400000,day:C.dayAt(NOW+86400000)});assert.equal(Object.keys(V.state.tableHistory||{}).length,0);assert.deepEqual(p.errors,[]);}finally{await pause(40);p.dom.window.close();}});

test('CONFIRM and HERE sync named alerts to both host tablets and show read-only table candidates',async()=>{const shared=fixture();const r={name:'QA Guest',people:7,date:'2026-10-21',time:'18:00',phone:'+12565550123',at:NOW-3600000,smsConsent:{phone:'+12565550123',at:NOW-3600000,textVersion:'reservation-sms-v2'}};shared.data.app.reservations={res_fixture:r};const a=await page(shared),b=await page(shared);try{for(const p of [a,b])p.w.document.querySelector('[data-entry-role="Front Host"]').click();const F=a.w.ReservationFlow;const confirmed={...r,guestReply:{confirmedAt:NOW,revision:F.revision(r)}};await shared.firebase.apps[0].database().ref('app/reservations/res_fixture').set(confirmed);await waitFor(()=>b.w.document.getElementById('reservationAlertStack')?.textContent.includes('GUEST CONFIRMED'),'second tablet confirmation');for(const p of [a,b]){const d=p.w.document;assert(d.getElementById('reservationAlertStack').textContent.includes('QA Guest'));openReservationTab(p);assert.match(d.querySelector('[data-res-row="res_fixture"] .reservation-reply-status').textContent,/CONFIRMED/);}await shared.firebase.apps[0].database().ref('app/reservations/res_fixture').set({...confirmed,guestReply:{...confirmed.guestReply,arrivedAt:NOW}});await waitFor(()=>a.w.document.getElementById('reservationAlertStack').textContent.includes('PARTY ARRIVED'),'arrived alert');a.w.document.querySelector('[data-res-details="res_fixture"]').click();assert.match(a.w.document.querySelector('.reservation-detail-card').textContent,/ARRIVED/);assert.match(a.w.document.querySelector('.reservation-candidates').textContent,/No eligible READY tables/);assert.equal(shared.commits.filter(c=>c.path==='app/live').length,0);a.w.document.getElementById('logout').click();assert.equal(a.w.document.getElementById('reservationAlertStack'),null);assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);}finally{await pause(60);a.dom.window.close();b.dom.window.close();}});


test('Floor PARTY searches live formation, shows English recommendations and never seats or changes rotation',async()=>{
 const shared=fixture();shared.data.app.config.tables=shared.data.app.config.tables.filter(t=>['B1','B2','B3'].includes(t.id));shared.data.app.config.formations.test={'2':['B1','B2','B3']};shared.data.app.live.shifts.PM.assignments.B1='aj';
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();d.querySelector('[data-pane="floor"]').click();d.querySelector('#floor [data-op="party"]').click();assert(d.getElementById('modal').open);assert(d.getElementById('modal').classList.contains('party-dialog'));
 d.getElementById('partyPeople').value='10';d.getElementById('partySearchForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));assert.match(d.getElementById('partyResults').textContent,/B1 \+ B2/);assert.match(d.getElementById('partyResults').textContent,/A.J./);assert.doesNotMatch(d.getElementById('partyResults').textContent,/beeper/i);assert.equal(shared.commits.filter(c=>c.path==='app/live').length,0);assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries.length,0);
 const before=JSON.stringify(p.w.FZHostApp.state);d.getElementById('partyRefresh').click();assert.equal(JSON.stringify(p.w.FZHostApp.state),before);
 await p.w.FZHostApp.send('STATUS',{table:'B2',status:'cleaning'},{keepDialog:true});assert(!d.querySelector('[data-party-tables="B1|B2"]'));assert.match(d.getElementById('partyResults').textContent,/No suitable READY/);
 p.w.FZHostApp.connection.connected=false;p.w.FZHostApp.connection.status();assert.match(d.getElementById('partyResults').textContent,/Wait until LIVE/);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

test('Party automatically includes cross-section groups above twelve and refreshes reservation holds',async()=>{
 const shared=fixture();shared.data.app.config.tables=shared.data.app.config.tables.filter(t=>['B1','B2','B3'].includes(t.id));shared.data.app.config.formations.test={'2':['B1','B2'],'3':['B3']};shared.data.app.live.shifts.PM.rows.find(r=>r.id==='bar').section='3';shared.data.app.live.shifts.PM.assignments={B1:'aj',B2:'aj',B3:'bar'};
 const p=await page(shared);try{const d=p.w.document;p.w.FZHostApp.operation('party');d.getElementById('partyPeople').value='10';d.getElementById('partySearchForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));assert(d.querySelector('[data-party-tables="B1|B2"]'));assert(!d.querySelector('[data-party-tables="B2|B3"]'));assert(!d.getElementById('partyCrossSection'));
 d.getElementById('partyPeople').value='15';d.getElementById('partySearchForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));assert(d.querySelector('[data-party-tables="B1|B2|B3"]'));assert.match(d.getElementById('partyResults').textContent,/Coordinate before seating/);d.getElementById('partyCrossSection').click();assert(!d.querySelector('.party-option'));d.getElementById('partyCrossSection').click();assert(d.querySelector('.party-option'));
 await p.w.FZHostApp.connection.ref.child('reservations').child('hold').set({name:'Fixture Guest',people:10,date:p.w.FZHostApp.state.day,time:'19:00',table:'B2'});await waitFor(()=>!d.querySelector('.party-option'),'reservation removes recommendation');assert.equal(shared.commits.filter(c=>c.path==='app/live').length,0);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});
test('36-guest cross-section reservation ACCEPT saves all seven tables and quota in one atomic Board operation',async()=>{
 const shared=fixture(),cfg=shared.data.app.config,live=shared.data.app.live,ids=['A4','L1','L2','L3','L4','L5','L6'];
 cfg.formations.test={'4':['L3','L4','L5','L6'],'5':['L1','L2'],'2':['A4']};
 live.shifts.PM={formation:'test',rows:[{id:'lead',server:'Lead Server',section:'4',beeper:'4',entries:[]},{id:'other',server:'Other Server',section:'5',beeper:'5',entries:[]},{id:'booth',server:'Booth Server',section:'2',beeper:'2',entries:[]}],assignments:Object.fromEntries(ids.map(id=>[id,id==='A4'?'booth':['L1','L2'].includes(id)?'other':'lead']))};
 shared.data.app.reservations={large:{name:'Large Party',people:36,date:live.day,time:'18:00',status:'scheduled'}};
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();p.w.FZHostApp.operation('reservations');d.querySelector('[data-res-details="large"]').click();assert.match(d.querySelector('.reservation-candidates').textContent,/35–36 seats/);assert.match(d.querySelector('.reservation-candidates').textContent,/CROSS-SECTION/);
 const accept=d.querySelector('[data-res-accept]');assert(accept);accept.click();await waitFor(()=>shared.data.app.reservations.large.status==='seated'&&!p.w.FZHostApp.connection.busy,'atomic large seating');
 const partyId=p.w.FZHostApp.state.tables.A4.partyId;assert(partyId);for(const id of ids){assert.equal(p.w.FZHostApp.state.tables[id].status,'seated');assert.equal(p.w.FZHostApp.state.tables[id].partyId,partyId);}
 assert.equal(p.w.FZHostApp.state.parties[partyId].people,36);assert.equal(p.w.FZHostApp.state.parties[partyId].secondary.length,6);assert.equal(p.w.FZHostApp.state.shifts.PM.rows.flatMap(r=>r.entries).filter(e=>e.kind==='party').length,1);assert.equal(shared.commits.filter(c=>c.path==='app').length,1);assert.equal(shared.commits.filter(c=>c.path==='app/live').length,0);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});

test('reservation details for eleven guests shows an approved dining combination, never single bar stools',async()=>{
 const shared=fixture(),cfg=shared.data.app.config,live=shared.data.app.live;cfg.formations.test={'4':['A4','L5'],BAR:Array.from({length:12},(_,i)=>'Bar '+(i+1))};live.shifts.PM.rows[0].section='4';live.shifts.PM.assignments={A4:'aj',L5:'aj',...Object.fromEntries(cfg.formations.test.BAR.map(id=>[id,'bar']))};shared.data.app.reservations={group:{name:'Fixture Eleven',people:11,date:live.day,time:'18:00'}};
 const p=await page(shared);try{const d=p.w.document;p.w.FZHostApp.operation('reservations');d.querySelector('[data-res-details="group"]').click();const candidates=d.querySelector('.reservation-candidates');assert.match(candidates.textContent,/A4 \+ L5/);assert.match(candidates.textContent,/10–11 seats/);assert(!/Bar [0-9]|CAPACITY NOT SET/.test(candidates.textContent));assert.equal(shared.commits.filter(c=>c.path==='app/live').length,0);assert.deepEqual(p.errors,[]);}finally{p.dom.window.close();}
});


test('Board, Floor PARTY and reservation candidates all keep Breanna before Sisk until seating advances rotation',async()=>{
 const shared=fixture(),cfg=shared.data.app.config,live=shared.data.app.live;cfg.formations.test={'3':['F2','F3'],'4':['L1','L2']};live.shifts.PM={formation:'test',rows:[{id:'breanna',server:'Breanna',section:'3',beeper:'3',cut:false,entries:[{id:'bskip',kind:'manual',at:NOW-600000}]},{id:'sisk',server:'Megan Sisk',section:'4',beeper:'4',cut:false,entries:[{id:'sskip',kind:'manual',at:NOW-600000}]}],assignments:{F2:'breanna',F3:'breanna',L1:'sisk',L2:'sisk'}};
 const p=await page(shared);try{const d=p.w.document;assert.equal(d.getElementById('nextName').textContent,'Breanna');p.w.FZHostApp.operation('party');d.getElementById('partyPeople').value='3';d.getElementById('partySearchForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));assert.match(d.querySelector('.party-best .party-server').textContent,/Breanna/);assert.equal(d.querySelector('.party-best').dataset.partyTables,'F2');
 const options=()=>p.w.ReservationFlow.candidates(p.w.FZHostApp.state,p.w.FZHostApp.config,{date:live.day,time:'18:00',people:3},'fixture','PM',{},NOW);assert.equal(options()[0].server,'Breanna');
 d.querySelector('[data-entry-role="Front Host"]').click();const accept=d.querySelector('.party-best [data-party-accept]');accept.click();accept.click();await waitFor(()=>p.w.FZHostApp.state.tables.F2.status==='seated'&&!p.w.FZHostApp.connection.busy,'accepted Breanna');assert.equal(d.getElementById('modal').open,false);assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries.filter(e=>e.kind==='party').length,1);assert.equal(d.getElementById('nextName').textContent,'Sisk');assert.equal(options()[0].server,'Megan Sisk');assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});


test('ACCEPT combines all recommended tables in one Board entry and confirms displayed recent workload without another dialog',async()=>{
 const shared=fixture();shared.data.app.config.formations.test={'2':['B1','B2','B3']};shared.data.app.live.shifts.PM.assignments.B1='aj';const p=await page(shared);
 try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();await p.w.FZHostApp.send('SEAT',{table:'B1',rowId:'aj',people:2,secondary:[]});p.w.FZHostApp.operation('party');d.getElementById('partyPeople').value='10';d.getElementById('partySearchForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));assert.equal(d.querySelector('.party-best').dataset.partyTables,'B2|B3');let confirmations=0;p.w.confirm=()=>{confirmations++;return false;};d.querySelector('.party-best [data-party-accept]').click();await waitFor(()=>p.w.FZHostApp.state.tables.B3.status==='seated'&&!p.w.FZHostApp.connection.busy,'accepted combined party');
  await waitFor(()=>shared.data.app.floorRotation?.revision===p.w.FZHostApp.state.revision,'combined party reflected on the TV before closing the tablet');
  const party=p.w.FZHostApp.state.parties[p.w.FZHostApp.state.tables.B2.partyId];assert.equal(party.people,10);assert.equal(party.rowId,'aj');assert.equal(party.secondary.join(','),'B3');assert.equal(p.w.FZHostApp.state.shifts.PM.rows[0].entries.filter(e=>e.kind==='party').length,2);assert.equal(confirmations,0);assert.equal(shared.commits.filter(c=>c.path==='app/live').length,2);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

test('passed Angela turn syncs to another tablet, returns after ten minutes, and clears after ACCEPT',async()=>{
 const shared=fixture(),live=shared.data.app.live;
 shared.data.app.config.formations.test={'1':['A1','A2','H2'],'2':['L5','L6']};
 live.shifts.PM={formation:'test',rows:[{id:'angela',server:'Angela Grizzad',section:'1',beeper:'4',entries:[{id:'angela_last',kind:'party',primary:'A2',people:3,at:NOW-60000}]},{id:'other',server:'Breanna',section:'2',beeper:'3',entries:[{id:'old_skip',kind:'manual',at:NOW-3600000}]}],assignments:{A1:'angela',A2:'angela',H2:'angela',L5:'other',L6:'other'}};
 const a=await page(shared),b=await page(shared);
 try{
  for(const p of [a,b])p.w.document.querySelector('[data-entry-role="Front Host"]').click();
  await a.w.FZHostApp.send('SEAT',{table:'L5',rowId:'other',people:3,secondary:[]});
  await waitFor(()=>b.w.FZHostApp.state.shifts.PM.deferredTurns?.angela,'held turn shared');
  const d=b.w.document;b.w.FZHostApp.operation('party');d.getElementById('partyPeople').value='3';d.getElementById('partySearchForm').dispatchEvent(new b.w.Event('submit',{bubbles:true,cancelable:true}));
  assert.match(d.getElementById('partyResults').textContent,/TURN HELD.*Angela/);assert(!d.querySelector('[data-party-tables="A1"]'));
  b.w.FZHostApp.connection.now=()=>NOW+540000;d.getElementById('partyRefresh').click();
  assert.equal(d.querySelector('.party-best').dataset.partyTables,'A1');assert.match(d.querySelector('.party-best').textContent,/RETURN TURN/);
  d.querySelector('.party-best [data-party-accept]').click();await waitFor(()=>a.w.FZHostApp.state.tables.A1.status==='seated'&&!b.w.FZHostApp.connection.busy,'return turn accepted');
  assert.equal(a.w.FZHostApp.state.parties[a.w.FZHostApp.state.tables.A1.partyId].rowId,'angela');assert(!a.w.FZHostApp.state.shifts.PM.deferredTurns.angela);
  assert.equal(shared.commits.filter(c=>c.path==='app/live').length,2);assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{await pause(50);a.dom.window.close();b.dom.window.close();}
});

test('an already-open PARTY dialog restores no-ready priority when another tablet readies a fitting table',async()=>{
 const shared=fixture(),live=shared.data.app.live;
 shared.data.app.config.formations.test={'1':['A1'],'2':['L5','L6']};
 live.shifts.PM={formation:'test',rows:[{id:'angela',server:'Angela',section:'1',beeper:'4',entries:[]},{id:'other',server:'Breanna',section:'2',beeper:'3',entries:[]}],assignments:{A1:'angela',L5:'other',L6:'other'}};live.tables.A1={status:'cleaning'};
 const a=await page(shared),b=await page(shared);
 try{
  await a.w.FZHostApp.send('SEAT',{table:'L5',rowId:'other',people:3,secondary:[]});await waitFor(()=>b.w.FZHostApp.state.shifts.PM.deferredTurns?.angela,'no-ready turn shared');
  const d=b.w.document;b.w.FZHostApp.operation('party');d.getElementById('partyPeople').value='3';d.getElementById('partySearchForm').dispatchEvent(new b.w.Event('submit',{bubbles:true,cancelable:true}));assert(!d.querySelector('[data-party-tables="A1"]'));
  await a.w.FZHostApp.send('STATUS',{table:'A1',status:'ready'});await waitFor(()=>d.querySelector('.party-best')?.dataset.partyTables==='A1','live return priority');
  assert.match(d.querySelector('.party-best').textContent,/RETURN TURN/);assert.match(d.querySelector('.party-best').textContent,/Angela/);assert.equal(shared.commits.filter(c=>c.path==='app/live').length,2);assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{a.dom.window.close();b.dom.window.close();}
});

test('two tablets accepting the same recommendation cannot double seat or duplicate a Board turn',async()=>{
 const shared=fixture();shared.data.app.config.formations.test={'2':['B2','B3']};const a=await page(shared),b=await page(shared);shared.setDelay(100);
 try{for(const p of [a,b]){const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();p.w.FZHostApp.operation('party');d.getElementById('partyPeople').value='3';d.getElementById('partySearchForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));}a.w.document.querySelector('.party-best [data-party-accept]').click();b.w.document.querySelector('.party-best [data-party-accept]').click();await waitFor(()=>a.w.FZHostApp.state.tables.B2.status==='seated'&&!a.w.FZHostApp.connection.busy&&!b.w.FZHostApp.connection.busy,'one accepted seat');assert.equal(shared.commits.filter(c=>c.path==='app/live').length,1);assert.equal(a.w.FZHostApp.state.shifts.PM.rows[0].entries.length,1);assert.equal(Object.keys(a.w.FZHostApp.state.parties).length,1);assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{a.dom.window.close();b.dom.window.close();}
});

test('ACCEPT in reservation details seats the exact eleven guests and updates reservation status',async()=>{
 const shared=fixture(),live=shared.data.app.live;shared.data.app.config.formations.test={'4':['A4','L5']};live.shifts.PM.rows[0].section='4';live.shifts.PM.assignments={A4:'aj',L5:'aj'};shared.data.app.reservations={accepted:{name:'Fixture Eleven',people:11,date:live.day,time:'18:00'}};const p=await page(shared);
 try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();p.w.FZHostApp.operation('reservations');d.querySelector('[data-res-details="accepted"]').click();d.querySelector('[data-res-accept]').click();await waitFor(()=>shared.data.app.reservations.accepted.status==='seated'&&!p.w.FZHostApp.connection.busy,'reservation accepted');const party=p.w.FZHostApp.state.parties[p.w.FZHostApp.state.tables.A4.partyId];assert.equal(party.people,11);assert.equal(party.reservationId,'accepted');assert.equal(party.secondary.join(','),'L5');assert.equal(shared.commits.filter(c=>c.path==='app').length,1);assert.equal(d.getElementById('modal').open,false);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

test('reservation Done button is absent; Floor READY still completes linked tables and quota on both tablets without deletion prompts',async()=>{
 const shared=fixture();shared.data.app.config.formations.test={'2':['B2','B3']};shared.data.app.reservations={q:{name:'Quota Fixture',date:shared.data.app.live.day,time:'18:00',people:6,status:'scheduled'}};
 const a=await page(shared),b=await page(shared);
 try{await a.w.FZHostApp.send('SEAT',{table:'B2',rowId:'aj',people:6,secondary:[],reservationId:'q'});await waitFor(()=>b.w.FZHostApp.state.tables.B2.status==='seated','linked party sync');a.w.FZHostApp.operation('reservations');
  assert(a.w.document.querySelector('[data-res-row="q"] [data-res-delete]'));assert.equal(a.w.document.querySelector('[data-res-done="q"]'),null);
  const partyId=a.w.FZHostApp.state.tables.B2.partyId;let calls=0;a.w.confirm=()=>{calls++;return false;};await a.w.FZHostApp.send('STATUS',{table:'B2',status:'ready',partyId});await waitFor(()=>shared.data.app.reservations.q.status==='completed'&&b.w.FZHostApp.state.tables.B2.status==='ready','atomic Floor READY');assert.equal(calls,0);assert.equal(shared.data.app.reservations.q.quotaRelease.acknowledgements,0);assert.equal(shared.data.app.live.shifts.PM.rows[0].entries.length,1);assert.equal(Object.keys(shared.data.app.live.parties).length,0);assert.equal(a.w.ReservationQuota.usage(shared.data.app.reservations,shared.data.app.live.day,'18:00').used,0);assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{await pause(40);a.dom.window.close();b.dom.window.close();}
});
test('Floor party deletion has no reservation-delete prompts and linked quota still follows Undo',async()=>{
 const shared=fixture();shared.data.app.reservations={q:{name:'Quota Fixture',date:shared.data.app.live.day,time:'18:00',people:6,status:'scheduled'}};const p=await page(shared);
 try{await p.w.FZHostApp.send('SEAT',{table:'B2',rowId:'aj',people:6,secondary:[],reservationId:'q'});const id=p.w.FZHostApp.state.tables.B2.partyId;let calls=0;p.w.confirm=()=>{calls++;return false;};const result=await p.w.FZHostApp.send('DELETE',{table:'B2',partyId:id});assert.equal(calls,0);assert.equal(shared.data.app.reservations.q.status,'completed');await p.w.FZHostApp.send('UNDO',{undoId:result.id});assert.equal(shared.data.app.reservations.q.status,'seated');assert.equal(shared.data.app.live.tables.B2.partyId,id);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});
test('12-person host reservation saves, edits and restores with no READY tables and an existing 25-person booking',async()=>{
 const shared=fixture();shared.data.app.config.formations.test={'2':['B2','B3']};const date=shared.data.app.live.day;
 shared.data.app.reservations={existing:{name:'Existing party',date,time:'18:30',people:25,status:'scheduled'},old:{name:'Restore party',date,time:'19:15',people:12,status:'deleted',deletedAt:NOW-60000}};
 for(const id of Object.keys(shared.data.app.live.tables))shared.data.app.live.tables[id]={status:'cleaning'};
 const liveBefore=JSON.stringify(shared.data.app.live),p=await page(shared);
 try{openReservationTab(p);const d=p.w.document;d.getElementById('addReservation').click();d.getElementById('resName').value='New party';d.getElementById('resTime').value='19:15';d.getElementById('resPeople').value='12';d.getElementById('reservationForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));
  await waitFor(()=>Object.keys(shared.data.app.reservations).length===3,'reservation saved without READY tables');const id=Object.keys(shared.data.app.reservations).find(id=>!['existing','old'].includes(id));assert.equal(shared.data.app.reservations[id].people,12);
  d.querySelector('[data-res-edit="'+id+'"]').click();const row=d.querySelector('[data-res-row="'+id+'"]');row.querySelector('[data-res-field="people"]').value='25';row.querySelector('[data-res-field="people"]').dispatchEvent(new p.w.Event('input',{bubbles:true}));row.querySelector('[data-res-save]').click();await waitFor(()=>shared.data.app.reservations[id].people===25,'edit without capacity gate');
  d.getElementById('undoReservationDelete').click();d.querySelector('[data-res-restore="old"]').click();await waitFor(()=>shared.data.app.reservations.old.status==='scheduled','restore without capacity gate');assert.equal(JSON.stringify(shared.data.app.live),liveBefore);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});
test('host reservation create and Undo Delete work above the former numeric quota',async()=>{
 const shared=fixture();shared.data.app.config.formations.test={'2':['B2','B3']};const date=shared.data.app.live.day;shared.data.app.reservations={full:{name:'Existing',date,time:'18:00',people:50,status:'seated'},old:{name:'Restore',date,time:'19:00',people:6,status:'deleted',deletedAt:NOW-60000}};const p=await page(shared);
 try{openReservationTab(p);const d=p.w.document;d.getElementById('addReservation').click();d.getElementById('resName').value='New';d.getElementById('resTime').value='19:00';d.getElementById('resPeople').value='6';d.getElementById('reservationForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>Object.keys(shared.data.app.reservations).length===3,'reservation above former quota');p.w.document.getElementById('undoReservationDelete').click();p.w.document.querySelector('[data-res-restore="old"]').click();await waitFor(()=>shared.data.app.reservations.old.status==='scheduled','restore above former quota');assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});


test('PARTY backup requires an active server and seats alternate-formation tables without replacing the live formation',async()=>{
 const shared=fixture(),cfg=shared.data.app.config,live=shared.data.app.live;cfg.tables=cfg.tables.filter(t=>['A1','L5','L6'].includes(t.id));cfg.formations={test:{'1':['A1']},overflow:{'4':['L5','L6']}};cfg.formationNames={overflow:'Extra Dining'};live.shifts.PM={formation:'test',rows:[{id:'aj',section:'1',server:'A.J.',beeper:'6',entries:[]}],assignments:{A1:'aj'}};
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();p.w.FZHostApp.operation('party');d.getElementById('partyPeople').value='13';d.getElementById('partySearchForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));
 assert.match(d.getElementById('partyResults').textContent,/BACKUP OPTION/);assert.match(d.getElementById('partyResults').textContent,/Extra Dining/);assert.match(d.getElementById('partyResults').textContent,/OTHER FORMATION/);const button=d.querySelector('[data-party-accept]');assert(button.disabled);assert.equal(shared.commits.length,0);
 const select=d.querySelector('[data-party-server]');assert.equal(select.value,'');select.value='aj';select.dispatchEvent(new p.w.Event('change'));assert(!button.disabled);button.click();button.click();await waitFor(()=>p.w.FZHostApp.state.tables.L5.status==='seated'&&!p.w.FZHostApp.connection.busy,'backup seating');
 const state=p.w.FZHostApp.state,id=state.tables.L5.partyId;assert.equal(state.tables.L6.partyId,id);assert.equal(state.parties[id].rowId,'aj');assert.equal(state.parties[id].people,13);assert.equal(state.shifts.PM.formation,'test');assert.deepEqual(JSON.parse(JSON.stringify(state.shifts.PM.assignments)),{A1:'aj'});assert.equal(state.shifts.PM.rows[0].entries.filter(e=>e.kind==='party').length,1);assert.equal(shared.commits.filter(c=>c.path==='app/live').length,1);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});
test('live READY changes move active options first, retain outside options and reject stale backup buttons',async()=>{
 const shared=fixture(),cfg=shared.data.app.config,live=shared.data.app.live;cfg.tables=cfg.tables.filter(t=>['L5','R5'].includes(t.id));cfg.formations={test:{'1':['L5'],'2':['R5']}};live.shifts.PM={formation:'test',rows:[{id:'aj',section:'1',server:'A.J.',beeper:'6',entries:[]},{id:'cut',section:'2',server:'Cut Server',cut:true,entries:[]}],assignments:{L5:'aj',R5:'cut'}};live.tables.L5={status:'cleaning'};
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();p.w.FZHostApp.operation('party');d.getElementById('partyPeople').value='6';d.getElementById('partySearchForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));const select=d.querySelector('[data-party-server]');assert(select);select.value='aj';select.dispatchEvent(new p.w.Event('change'));const stale=d.querySelector('[data-party-accept]');
 await p.w.FZHostApp.send('STATUS',{table:'L5',status:'ready'},{keepDialog:true});await waitFor(()=>d.querySelector('.party-best')?.dataset.partyTables==='L5','active option appears first');assert(d.querySelector('.party-backup'));assert.equal(d.querySelector('.party-option').dataset.partyTables,'L5');stale.click();await pause(60);assert.equal(p.w.FZHostApp.state.tables.R5.status,'ready');assert.equal(p.w.FZHostApp.state.shifts.PM.rows[1].cut,true);assert.equal(Object.keys(p.w.FZHostApp.state.parties).length,0);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});
test('reservation details offer the same backup server choice and atomically seat the linked booking',async()=>{
 const shared=fixture(),cfg=shared.data.app.config,live=shared.data.app.live;cfg.tables=cfg.tables.filter(t=>['A1','L5','L6'].includes(t.id));cfg.formations={test:{'1':['A1'],'4':['L5','L6']}};live.shifts.PM={formation:'test',rows:[{id:'aj',section:'1',server:'A.J.',beeper:'6',entries:[]}],assignments:{A1:'aj'}};shared.data.app.reservations={group:{name:'Backup Guest',date:live.day,time:'18:00',people:13,status:'scheduled'}};
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();p.w.FZHostApp.operation('reservations');d.querySelector('[data-res-details="group"]').click();assert.match(d.querySelector('.reservation-candidates').textContent,/UNASSIGNED SECTION/);const select=d.querySelector('[data-res-server]'),button=d.querySelector('[data-res-accept]');assert(button.disabled);select.value='aj';select.dispatchEvent(new p.w.Event('change'));button.click();await waitFor(()=>shared.data.app.reservations.group.status==='seated'&&!p.w.FZHostApp.connection.busy,'reservation backup seating');assert.equal(shared.data.app.reservations.group.partyId,p.w.FZHostApp.state.tables.L5.partyId);assert.equal(p.w.FZHostApp.state.shifts.PM.rows.length,1);assert.equal(shared.commits.filter(c=>c.path==='app').length,1);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});

test('PARTY can accept an outside option while active tables are still available',async()=>{
 const shared=fixture(),cfg=shared.data.app.config,live=shared.data.app.live;cfg.tables=cfg.tables.filter(t=>['L5','L6','R5'].includes(t.id));cfg.formations={test:{'4':['L5','L6']},extra:{'5':['R5']}};live.shifts.PM={formation:'test',rows:[{id:'aj',section:'4',server:'A.J.',beeper:'6',entries:[]}],assignments:{L5:'aj',L6:'aj'}};
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();p.w.FZHostApp.operation('party');d.getElementById('partyPeople').value='6';d.getElementById('partySearchForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));
 assert(d.querySelector('.party-best'));assert.match(d.getElementById('partyResults').textContent,/OTHER SECTION \/ FORMATION/);assert(!d.getElementById('partyResults').textContent.includes('ACTIVE OPTIONS FULL'));const backup=d.querySelector('.party-backup');assert.equal(backup.dataset.partyTables,'R5');const select=backup.querySelector('[data-party-server]'),button=backup.querySelector('[data-party-accept]');assert(button.disabled);select.value='aj';select.dispatchEvent(new p.w.Event('change'));button.click();await waitFor(()=>p.w.FZHostApp.state.tables.R5.status==='seated'&&!p.w.FZHostApp.connection.busy,'outside seating with active choices');
 assert.equal(p.w.FZHostApp.state.tables.L5.status,'ready');assert.equal(p.w.FZHostApp.state.tables.L6.status,'ready');assert.equal(p.w.FZHostApp.state.shifts.PM.formation,'test');assert.equal(p.w.FZHostApp.state.parties[p.w.FZHostApp.state.tables.R5.partyId].rowId,'aj');assert.equal(shared.commits.filter(c=>c.path==='app/live').length,1);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});

test('manual reservations coexist with online bookings, preserve cancelled records and survive a concurrent arrival',async()=>{
 const shared=fixture();shared.data.app.config.formations.test={'2':['B2','B3'],'4':['L5','L6','A4'],'1':['C2']};
 shared.data.app.bookingPublicRateLimits={keep:{count:3}};
 const online={name:'Online fixture',date:'2026-10-23',time:'18:00',people:8,status:'scheduled',source:'online'};
 const cancelled={name:'Cancelled fixture',date:'2026-10-24',time:'18:00',people:12,status:'deleted',statusBeforeDelete:'scheduled',deletedAt:NOW};
 shared.data.app.reservations={online,cancelled};const p=await page(shared),other=await page(shared);
 try{
  const d=p.w.document;openReservationTab(p);d.getElementById('addReservation').click();d.getElementById('resNewDate').value='2026-10-23';d.getElementById('resName').value='Manual fixture';d.getElementById('resTime').value='18:00';d.getElementById('resPeople').value='12';d.getElementById('resPhone').value='2565550123';shared.setDelay(80);
  d.getElementById('reservationForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));assert(d.getElementById('saveReservation').disabled);assert.equal(d.getElementById('saveReservation').textContent,'SAVING…');
  await pause(20);await shared.firebase.apps[0].database().ref('app/reservations/new_online').set({...online,name:'Concurrent fixture',people:6});
  await waitFor(()=>Object.values(shared.data.app.reservations).some(r=>r.name==='Manual fixture'),'manual save alongside online bookings');
  await waitFor(()=>d.getElementById('saveReservation').textContent==='SAVE RESERVATION','save button reset');
  const records=shared.data.app.reservations,manual=Object.values(records).filter(r=>r.name==='Manual fixture');assert.equal(manual.length,1);assert.equal(manual[0].people,12);assert.equal(manual[0].phone,'2565550123');assert.deepEqual(records.online,online);assert.deepEqual(records.cancelled,cancelled);assert(records.new_online);assert.deepEqual(shared.data.app.bookingPublicRateLimits,{keep:{count:3}});
  openReservationTab(other);await waitFor(()=>[...other.w.document.querySelectorAll('.res-guest')].some(el=>el.textContent==='Manual fixture'),'manual booking sync');
  assert.match(d.getElementById('reservationFeedback').textContent,/RESERVATION SAVED/);assert.equal(d.getElementById('toast').parentElement,d.body);assert(d.querySelector('#reservations.active #reservationFeedback'));assert.equal(d.getElementById('resName').value,'');assert.deepEqual(p.errors,[]);assert.deepEqual(other.errors,[]);
 }finally{await pause(40);p.dom.window.close();other.dom.window.close();}
});

test('failed manual save keeps the draft and shows the error inside the reservations page',async()=>{
 const shared=fixture();shared.data.app.config.formations.test={'2':['B2','B3'],'4':['L5','L6','A4']};const p=await page(shared);
 try{const d=p.w.document;openReservationTab(p);d.getElementById('addReservation').click();d.getElementById('resName').value='Unsaved fixture';d.getElementById('resTime').value='18:00';d.getElementById('resPeople').value='8';p.w.FZHostApp.connection.connected=false;
  d.getElementById('reservationForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>d.querySelector('#reservationFeedback[role=alert]'),'visible failure');
  assert.match(d.getElementById('reservationFeedback').textContent,/Not connected.*LIVE/);assert.equal(d.getElementById('toast').parentElement,d.body);assert(d.querySelector('#reservations.active #reservationFeedback'));assert.equal(d.getElementById('resName').value,'Unsaved fixture');assert.equal(d.getElementById('resPeople').value,'8');assert.equal(d.getElementById('saveReservation').disabled,false);assert.equal(Object.keys(shared.data.app.reservations||{}).length,0);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

test('Seated to READY is immediate with or without a linked reservation and retains Board history',async()=>{
 for(const linked of [false,true]){const shared=fixture();if(linked)shared.data.app.reservations={q:{name:'Ready Fixture',date:shared.data.app.live.day,time:'18:00',people:6,status:'scheduled'}};const p=await page(shared);
  try{await p.w.FZHostApp.send('SEAT',{table:'B2',rowId:'aj',people:6,secondary:[],...(linked?{reservationId:'q'}:{})});const d=p.w.document;let calls=0;p.w.confirm=()=>{calls++;return false;};d.querySelector('[data-table="B2"]').click();d.getElementById('readyAction').click();await waitFor(()=>p.w.FZHostApp.state.tables.B2.status==='ready'&&!p.w.FZHostApp.connection.busy,'ready without prompts');assert.equal(calls,0);assert.equal(shared.data.app.live.shifts.PM.rows[0].entries.length,1);assert.equal(Object.keys(shared.data.app.live.parties).length,0);if(linked){assert.equal(shared.data.app.reservations.q.status,'completed');assert.equal(shared.data.app.reservations.q.quotaRelease.acknowledgements,0);}assert.deepEqual(p.errors,[]);
  }finally{await pause(40);p.dom.window.close();}
 }
});

test('only DELETE RESERVATION requires all three prompts and cancellation at any step retains the booking',async()=>{
 const shared=fixture();shared.data.app.reservations={q:{name:'Delete Fixture',date:'2026-10-23',time:'18:00',people:8,phone:'2565550123',status:'scheduled'}};const p=await page(shared);
 try{const d=p.w.document;p.w.FZHostApp.operation('reservations');for(const stop of [1,2,3]){let calls=0;p.w.confirm=()=>++calls!==stop;d.querySelector('[data-res-delete="q"]').click();await pause(20);assert.equal(calls,stop);assert.equal(shared.data.app.reservations.q.status,'scheduled');}
  const messages=[];p.w.confirm=message=>{messages.push(message);return true;};d.querySelector('[data-res-delete="q"]').click();await waitFor(()=>shared.data.app.reservations.q.status==='deleted','confirmed deletion');assert.equal(messages.length,3);assert.match(messages[0],/DELETE RESERVATION/);assert.equal(shared.data.app.reservations.q.phone,'2565550123');assert.equal(shared.data.app.reservations.q.quotaRelease.acknowledgements,3);assert.deepEqual(p.errors,[]);
 }finally{await pause(40);p.dom.window.close();}
});

test('BAR wizard displays five-person maximum, blocks six and submits five',async()=>{
 const shared=fixture();shared.data.app.live.shifts.PM.assignments.H2='bar';const p=await page(shared);
 try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();d.querySelector('[data-row-seat="bar"]').click();d.querySelector('[data-pick-table="H2"]').click();d.getElementById('wizardNext').click();
 assert.match(d.getElementById('wizardBody').textContent,/MAXIMUM 5 GUESTS/);assert.equal(d.querySelector('[data-people="6"]').disabled,true);assert.equal(d.getElementById('wizardPeople').max,'5');
 d.getElementById('wizardPeople').value='6';d.getElementById('wizardPeople').dispatchEvent(new p.w.Event('input'));d.getElementById('wizardNext').click();assert.equal(d.getElementById('wizardStep').textContent,'STEP 2 OF 3');assert.equal(shared.commits.length,0);
 d.querySelector('[data-people="5"]').click();d.getElementById('wizardNext').click();d.getElementById('wizardNext').click();await waitFor(()=>p.w.FZHostApp.state.tables.H2.status==='seated'&&!p.w.FZHostApp.connection.busy,'BAR five-person seating');assert.equal(C.partyFor(p.w.FZHostApp.state,'H2').people,5);assert.deepEqual(p.errors,[]);
 }finally{await pause(30);p.dom.window.close();}
});

test('AM BAR wizard offers six on Friday and keeps the five-person limit on Saturday',async()=>{
 for(const [day,weekday] of [['2026-11-20',true],['2026-11-21',false]]){
  const now=Date.parse(day+'T18:00:00Z');
  const shared=fixture(now),live=shared.data.app.live;
  live.shifts.AM=clone(live.shifts.PM);
  live.shifts.AM.assignments.H2='bar';
  const p=await page(shared,now);
  try{
   const d=p.w.document;
   d.querySelector('[data-entry-role="Front Host"]').click();
   d.getElementById('shiftBadge').click();
   d.querySelector('[data-row-seat="bar"]').click();
   d.querySelector('[data-pick-table="H2"]').click();
   d.getElementById('wizardNext').click();
   const six=d.querySelector('[data-people="6"]');
   assert.equal(six.disabled,!weekday);
   assert.equal(d.getElementById('wizardPeople').max,weekday?'120':'5');
   assert.equal(/MAXIMUM 5 GUESTS/.test(d.getElementById('wizardBody').textContent),!weekday);
   if(weekday){
    six.click();
    d.getElementById('wizardNext').click();
    const bartender=d.querySelector('[data-server="bar"]');
    assert.equal(bartender.disabled,false);
    bartender.click();
    d.getElementById('wizardNext').click();
    await waitFor(()=>p.w.FZHostApp.state.tables.H2.status==='seated'&&!p.w.FZHostApp.connection.busy,'weekday BAR seating');
    const seated=C.partyFor(p.w.FZHostApp.state,'H2');
    assert.equal(seated.people,6);
    assert.equal(seated.rowId,'bar');
    assert.equal(seated.shift,'AM');
   }else{
    const people=d.getElementById('wizardPeople');
    people.value='6';
    people.dispatchEvent(new p.w.Event('input'));
    d.getElementById('wizardNext').click();
    assert.equal(d.getElementById('wizardStep').textContent,'STEP 2 OF 3');
    assert.equal(shared.commits.length,0);
   }
   assert.deepEqual(p.errors,[]);
  }finally{await pause(30);p.dom.window.close();}
 }
});

test('phone Floor zoom preserves every table coordinate and returns to the full physical map without writes',async()=>{
 const p=await page();try{
  const d=p.w.document,map=d.getElementById('map'),viewport=d.getElementById('floorViewport'),canvas=d.getElementById('floorCanvas');
  Object.defineProperty(map,'clientWidth',{configurable:true,value:1200});Object.defineProperty(map,'clientHeight',{configurable:true,value:700});
  Object.defineProperty(viewport,'clientWidth',{configurable:true,value:390});Object.defineProperty(viewport,'clientHeight',{configurable:true,value:360});p.w.matchMedia=()=>({matches:true});
  const coordinates=()=>[...map.querySelectorAll('.table')].map(b=>[b.dataset.table,b.style.left,b.style.top,b.style.width,b.style.height,b.style.transform]);const before=coordinates();p.w.FZHostApp.pane('floor');p.w.dispatchEvent(new p.w.Event('resize'));
  assert.equal(canvas.style.width,'390px');assert.equal(d.getElementById('floorZoomOut').disabled,true);assert.equal(map.querySelectorAll('.table').length,56);assert(map.querySelector('.door'));assert(map.querySelector('.cashier'));
  d.getElementById('floorZoomIn').click();assert(parseFloat(canvas.style.width)>390);assert.equal(d.getElementById('floorZoomOut').disabled,false);assert.deepEqual(coordinates(),before);
  d.getElementById('floorZoomFit').click();assert.equal(canvas.style.width,'390px');assert.deepEqual(coordinates(),before);
  p.w.matchMedia=()=>({matches:false});p.w.dispatchEvent(new p.w.Event('resize'));assert.equal(canvas.style.width,'');assert.equal(map.style.getPropertyValue('--floor-map-scale'),'');assert.deepEqual(coordinates(),before);assert.equal(p.shared.commits.length,0);assert.deepEqual(p.errors,[]);
 }finally{await pause(30);p.dom.window.close();}
});

function cutFixture(){const shared=fixture(),s=shared.data.app.live;shared.data.app.config.formations.review={1:['A1'],2:['B2','B3'],3:['F1'],4:['L1'],5:['R1'],BAR:['Bar 1']};s.shifts.PM={formation:'review',rows:['1','2','3','4','5','BAR'].map((section,i)=>({id:section,server:'Cut Test '+section,section,cut:false,beeper:String(i+1),entries:[],workShift:section==='2'?'Double':section==='5'?'Long Shift':'PM',closer:section==='3',workTomorrowAM:section==='4'})),assignments:{A1:'1',B2:'2',B3:'2',F1:'3',L1:'4',R1:'5','Bar 1':'BAR'}};shared.data.app.config.servers.push(...s.shifts.PM.rows.map(r=>r.server));return shared;}
async function cutOwner(p,existing=false){const d=p.w.document;d.querySelector('[data-entry-role="Owner"]').click();if(existing){d.getElementById('managerPassword').value='CutPreview123';d.getElementById('roleForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));}else{d.getElementById('firstPassword').value='CutPreview123';d.getElementById('firstPasswordConfirm').value='CutPreview123';d.getElementById('firstPasswordForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));}await waitFor(()=>d.getElementById('role').value==='Owner'&&d.getElementById('roleGate').hidden,'cut owner login');}
test('PM Formation & Servers saves Closer and Tomorrow AM across devices; AM has no PM checkboxes',async()=>{const shared=cutFixture(),a=await page(shared),b=await page(shared);try{const d=a.w.document;a.w.FZHostApp.operation('setup');let box=d.querySelector('[data-save-section="2"]').parentElement;assert.equal(box.querySelector('[data-pm-closer]').checked,false);box.querySelector('[data-pm-closer]').click();box.querySelector('[data-pm-tomorrow]').click();box.querySelector('[data-save-section]').click();await waitFor(()=>b.w.FZHostApp.state.shifts.PM.rows.find(r=>r.id==='2').closer&&!a.w.FZHostApp.connection.busy,'closer settings shared');const rows=b.w.FZHostApp.state.shifts.PM.rows;assert.equal(rows.filter(r=>r.closer).length,1);assert.equal(rows.find(r=>r.id==='2').workTomorrowAM,true);assert.equal(rows.find(r=>r.id==='3').closer,false);d.getElementById('modalClose').click();a.w.FZHostApp.operation('setup');box=d.querySelector('[data-save-section="2"]').parentElement;assert.equal(box.querySelector('[data-pm-closer]').checked,true);assert.equal(box.querySelector('[data-pm-tomorrow]').checked,true);d.getElementById('modalClose').click();d.getElementById('shift').value='AM';d.getElementById('shift').dispatchEvent(new a.w.Event('change'));a.w.FZHostApp.operation('setup');assert.equal(d.querySelector('[data-pm-closer]'),null);assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);}finally{a.dom.window.close();b.dom.window.close();}});
test('Manager cut alert names servers, saves CUT / NOT CUT across tablets, respects offline and stage boundaries',async()=>{const shared=cutFixture(),s=shared.data.app.live;s.parties.existing={id:'existing',version:1,primary:'B2',secondary:[],people:2,rowId:'2',shift:'PM',at:NOW-3600000};s.tables.B2={status:'seated',partyId:'existing'};s.shifts.PM.rows[1].entries=[{id:'existing',kind:'party',primary:'B2',secondary:[],people:2,at:NOW-3600000}];const a=await page(shared);let b;try{await cutOwner(a);b=await page(shared);await cutOwner(b,true);let now=C.reservationTime(s.day,'20:09');for(const p of [a,b])p.w.FZHostApp.connection.now=()=>now;a.w.FZHostApp.cutAlerts.check();assert.equal(a.w.document.querySelector('#pmCutAlert'),null);now=C.reservationTime(s.day,'20:10');for(const p of [a,b])p.w.FZHostApp.cutAlerts.check();const d=a.w.document;assert(d.querySelector('#pmCutAlert').textContent.includes('8:15 PM'));assert(d.querySelector('[data-cut-row="2"]').textContent.includes('B2, B3'));assert.equal(d.querySelector('[data-cut-row="3"]'),null);a.w.FZHostApp.connection.connected=false;a.w.FZHostApp.cutAlerts.check();assert.equal(d.querySelector('[data-cut-row="2"] button').disabled,true);a.w.FZHostApp.connection.connected=true;a.w.FZHostApp.cutAlerts.check();d.querySelector('[data-cut-row="2"] [data-cut-decision="false"]').click();await waitFor(()=>b.w.FZHostApp.state.shifts.PM.cutReviews?.first?.decisions?.['2']&&!a.w.FZHostApp.connection.busy,'not cut shared');assert.equal(b.w.FZHostApp.state.shifts.PM.rows[1].cut,false);assert.equal(b.w.document.querySelector('[data-cut-row="2"]'),null);assert(d.getElementById('toast'));assert.equal(a.w.FZHostApp.cutAlerts.error,'');now=C.reservationTime(s.day,'20:55');for(const p of [a,b])p.w.FZHostApp.cutAlerts.check();assert(d.querySelector('#pmCutAlert').textContent.includes('9:00 PM'));d.querySelector('[data-cut-row="2"] [data-cut-decision="true"]').click();await waitFor(()=>b.w.FZHostApp.state.shifts.PM.rows[1].cut&&!a.w.FZHostApp.connection.busy,'cut shared');assert.equal(b.w.FZHostApp.state.tables.B2.partyId,'existing');assert.equal(b.w.FZHostApp.state.parties.existing.people,2);assert.equal(b.w.FZHostApp.state.shifts.PM.rows[1].entries.length,1);assert.equal(b.w.document.querySelector('[data-cut-row="2"]'),null);assert(d.getElementById('toast'));assert.equal(a.w.FZHostApp.cutAlerts.error,'');a.w.FZHostApp.cutAlerts.close();assert(d.getElementById('toast'));assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);}finally{a.dom.window.close();b?.dom.window.close();}});
test('Formation editor includes PM flags, saves one closer and retains occupied tables',async()=>{const p=await page(cutFixture());try{await cutOwner(p);const d=p.w.document;p.w.FZHostApp.operation('formation');const box=d.querySelector('[data-change-section="4"]').parentElement;box.querySelector('[data-pm-closer]').click();d.getElementById('saveFormationChange').click();await waitFor(()=>p.w.FZHostApp.state.shifts.PM.rows.find(r=>r.id==='4').closer&&!p.w.FZHostApp.connection.busy,'formation flags');assert.equal(p.w.FZHostApp.state.shifts.PM.rows.filter(r=>r.closer).length,1);assert.equal(p.w.FZHostApp.state.shifts.PM.rows.find(r=>r.id==='4').workTomorrowAM,true);assert.deepEqual(p.errors,[]);}finally{p.dom.window.close();}});

test('Front Host and Floor Host receive overdue reviews and share CUT / NOT CUT without manager login',async()=>{
 const shared=cutFixture(),a=await page(shared),b=await page(shared);
 try{
  for(const p of [a,b])p.w.FZHostApp.connection.now=()=>C.reservationTime(shared.data.app.live.day,'21:03');
  const da=a.w.document,db=b.w.document;
  a.w.FZHostApp.cutAlerts.check();assert.equal(da.querySelector('#pmCutAlert'),null);
  da.querySelector('[data-entry-role="Front Host"]').click();
  db.getElementById('role').value='Floor Host';db.getElementById('role').dispatchEvent(new b.w.Event('change'));
  for(const d of [da,db]){assert(d.querySelector('#pmCutAlert').open);assert.match(d.querySelector('#pmCutAlert').textContent,/9:00 PM/);assert.equal(d.querySelector('#managerPassword'),null);for(const id of ['1','3','BAR'])assert.equal(d.querySelector('[data-cut-row="'+id+'"]'),null);}
  da.querySelector('[data-cut-row="2"] [data-cut-decision="false"]').click();
  await waitFor(()=>b.w.FZHostApp.state.shifts.PM.cutReviews?.second?.decisions?.['2']&&!a.w.FZHostApp.cutAlerts.busy,'host NOT CUT shared');
  assert.equal(b.w.FZHostApp.state.shifts.PM.rows.find(r=>r.id==='2').cut,false);assert.equal(db.querySelector('[data-cut-row="2"]'),null);
  db.querySelector('[data-cut-row="4"] [data-cut-decision="true"]').click();
  await waitFor(()=>a.w.FZHostApp.state.shifts.PM.rows.find(r=>r.id==='4').cut&&!b.w.FZHostApp.cutAlerts.busy,'floor host CUT shared');
  assert.equal(da.querySelector('[data-cut-row="4"]'),null);assert.equal(a.w.FZHostApp.cutAlerts.error,'');assert.equal(b.w.FZHostApp.cutAlerts.error,'');
  da.getElementById('logout').click();assert.equal(da.querySelector('#pmCutAlert'),null);assert.equal(da.getElementById('roleGate').hidden,false);
  a.w.FZHostApp.operation('cut');assert.equal(da.getElementById('modal').open,false);
  assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{a.dom.window.close();b.dom.window.close();}
});

test('Host can open Cut / Uncut and review controls while other protected tools still require manager access',async()=>{
 const p=await page(cutFixture());try{
  const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();p.w.FZHostApp.operation('cut');
  assert.equal(d.getElementById('modalTitle').textContent,'Cut / Uncut Employee');assert(d.getElementById('reviewPmCut'));
  d.querySelector('[data-cut="2"]').click();await waitFor(()=>p.w.FZHostApp.state.shifts.PM.rows.find(r=>r.id==='2').cut&&!p.w.FZHostApp.connection.busy,'host manual CUT');
  d.querySelector('[data-cut="2"]').click();await waitFor(()=>!p.w.FZHostApp.state.shifts.PM.rows.find(r=>r.id==='2').cut&&!p.w.FZHostApp.connection.busy,'host manual UNCUT');
  d.getElementById('modalClose').click();for(const op of ['map','formation','password','clearPM']){p.w.FZHostApp.operation(op);assert.equal(d.getElementById('modal').open,false);assert.match(d.getElementById('toast').textContent,/Manager \/ Owner authorization/);}
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

test('Host cut review catches up on focus and reconnect without changing staffing',async()=>{
 const p=await page(cutFixture());try{
  const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();p.w.FZHostApp.connection.now=()=>C.reservationTime(p.w.FZHostApp.state.day,'21:02');p.w.FZHostApp.connection.connected=false;
  p.w.dispatchEvent(new p.w.Event('focus'));assert.equal(d.querySelector('#pmCutAlert'),null);
  p.w.FZHostApp.connection.connected=true;p.w.FZHostApp.connection.status();assert(d.querySelector('#pmCutAlert').open);assert.equal(p.shared.commits.length,0);
  p.w.FZHostApp.cutAlerts.close(false);p.w.dispatchEvent(new p.w.Event('focus'));assert(d.querySelector('#pmCutAlert').open);assert.equal(p.shared.commits.length,0);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

test('shared 8-server floor shows 1/Bar, both employees without legacy badges, and seats to the next eligible owner',async()=>{const shared=fixture(),cfg=shared.data.app.config;cfg.sectionRules=require('../dist/seed-section-rules.json');shared.data.app.live=C.reduce(C.initial(cfg,NOW),{type:'SETUP',id:'shared_setup',at:NOW,day:C.dayAt(NOW),shift:'PM',formation:'8 SERVER',servers:Object.fromEntries(Object.keys(cfg.formations['8 SERVER']).map(s=>[s,s==='1'?'Taylor':s==='BAR'?'Jordan':'Employee '+s]))},cfg,NOW);const board=shared.data.app.live.shifts.PM,s1=board.rows.find(r=>r.section==='1'),bar=board.rows.find(r=>r.section==='BAR');s1.beeper='1';bar.beeper='9';s1.entries=[{id:'skip_shared',kind:'manual',at:NOW}];const p=await page(shared);try{const d=p.w.document;for(const id of ['H1','H2','H3','H4','M1','M2']){const t=d.querySelector('[data-table="'+id+'"]');assert.equal(t.dataset.section,'1/Bar');assert.match(t.getAttribute('aria-label'),/Taylor \/ Jordan/);}for(const id of ['E1','F1'])assert.equal(d.querySelector('[data-table="'+id+'"]').dataset.section,'3');const label=d.querySelector('[data-section-label="1/Bar"]');assert.match(label.textContent,/Taylor \/ Jordan/);assert.doesNotMatch(label.textContent,/beeper|1 \/ 9/i);d.querySelector('[data-table="H1"]').click();d.getElementById('wizardNext').click();assert(d.querySelector('[data-server="'+bar.id+'"]').classList.contains('selected'));assert.match(d.getElementById('wizardBody').textContent,/Shared by Server 1 and Bartender/);d.getElementById('wizardNext').click();await waitFor(()=>p.w.FZHostApp.state.tables.H1.status==='seated'&&!p.w.FZHostApp.connection.busy,'shared seat');const live=p.w.FZHostApp.state;assert.equal(C.partyFor(live,'H1').rowId,bar.id);assert.equal(C.slots(live.shifts.PM.rows.find(r=>r.id===s1.id)),1);assert.equal(C.slots(live.shifts.PM.rows.find(r=>r.id===bar.id)),1);assert.deepEqual(p.errors,[]);}finally{p.dom.window.close();await pause(30);}});

test('host Floor tap and Message send publish the selected secondary table to the server screen',async()=>{
 const p=await page();
 try{
  const d=p.w.document;
  d.querySelector('[data-entry-role="Front Host"]').click();
  await seatUI(p);
  const id=p.w.FZHostApp.state.tables.B2.partyId;
  const entry=()=>p.shared.data.app.live.serverScreen.parties[id];
  assert.deepEqual(entry().tables,['B2','B3']);
  d.querySelector('[data-pane="floor"]').click();
  d.querySelector('[data-table="B3"]').click();
  await waitFor(()=>entry().focus?.table==='B3','floor focus');
  d.getElementById('tableClose').click();
  d.querySelector('[data-pane="messages"]').click();
  const server=d.getElementById('messageServer'),table=d.getElementById('messageTable');
  server.value=JSON.stringify(['bar','Sarah Kibler']);server.onchange();
  assert.equal(table.disabled,true);
  server.value=JSON.stringify(['aj','A.J.']);server.onchange();
  assert.deepEqual([...table.options].slice(1).map(o=>o.textContent),['B2','B3']);
  const actions=[...d.querySelectorAll('#messageForm button')];
  assert.deepEqual(actions.map(b=>b.textContent),['New Table','Need Help']);
  assert(actions.every(b=>b.disabled));
  table.value=JSON.stringify([id,'B3']);table.onchange();
  for(const button of actions){
   button.click();
   const message=()=>p.shared.data.app.live.serverMessages?.['B3_'+button.value];
   await waitFor(()=>message()?.at===NOW&&!button.disabled,'typed '+button.value+' message');
   assert.deepEqual(message(),{table:'B3',server:'A.J.',partyId:id,kind:button.value,at:NOW});
  }
  assert.match(d.getElementById('messageStatus').textContent,/A\.J\. · B3/);
  const app=p.w.FZHostApp;
  await assert.rejects(app.send('SERVER_CALL',{partyId:id,table:'B3',rowId:'bar',server:'Sarah Kibler'}));
  await assert.rejects(app.send('SERVER_CALL',{partyId:id,table:'B3',rowId:'aj',server:'A.J.',messageKind:'unknown'}));
  await app.send('SERVER_CALL',{partyId:id,table:'B3',rowId:'aj',server:'A.J.'});
  assert.equal(entry().calls.B3,NOW);
  await app.send('STATUS',{table:'B2',status:'ready',partyId:id});
  assert.equal(entry(),undefined);
  assert.deepEqual(Object.keys(p.shared.data.app.live.serverMessages||{}),[]);
 }finally{p.dom.window.close();}
});

test('Formation & Servers opens Section 6 on a live two-server shift and keeps its parties and rotation',async()=>{
 const shared=fixture(),cfg=shared.data.app.config;
 cfg.sectionRules=require('../dist/seed-section-rules.json');
 let live=C.initial(cfg,NOW),seq=0;
 const cmd=(type,values)=>({id:'extra_fixture_'+ ++seq,at:NOW,day:C.dayAt(NOW),shift:'PM',type,...values});
 for(const [section,server] of [['2-4','A.J.'],['3-5','Sarah Kibler']]){
  live=C.reduce(live,cmd('SECTION_SERVER',{formation:'2 SERVER',section,server}),cfg);
 }
 const [first,second]=live.shifts.PM.rows;
 live=C.reduce(live,cmd('SEAT',{rowId:first.id,table:'A1',people:2}),cfg);
 live=C.reduce(live,cmd('SKIP',{rowId:second.id,count:1}),cfg);
 const previous=clone(live.shifts.PM),tables=clone(live.tables),base=clone(cfg.formations['2 SERVER']);
 shared.data.app.live=live;
 const p=await page(shared);
 try{
  const d=p.w.document,app=p.w.FZHostApp;
  d.querySelector('[data-entry-role="Front Host"]').click();
  app.operation('setup');d.getElementById('openAddSection').click();
  assert.equal(d.getElementById('extraSection').value,'6');
  const boxes=[...d.querySelectorAll('#extraTables input:checked')];
  assert.deepEqual(boxes.map(x=>x.value).sort(),['C1','C2','C3','C4','D1','D2','D3']);
  assert(!d.querySelector('#extraTables input[value="A1"]'));
  const employee=d.getElementById('extraServer');employee.value='Sara Swift';employee.onchange();
  d.getElementById('saveExtraSection').click();
  await waitFor(()=>d.getElementById('modalTitle').textContent==='Formation & Servers'&&d.querySelector('[data-save-section="6"]'),'added section returns to formation');
  const saved=shared.data.app.live,board=saved.shifts.PM,extra=board.rows.find(r=>r.section==='6');
  assert.equal(extra.server,'Sara Swift');assert.equal(board.formation,'2 SERVER');
  assert.deepEqual(board.rows.slice(0,2),previous.rows);assert.deepEqual(saved.tables,tables);
  assert.deepEqual(cfg.formations['2 SERVER'],base);assert.deepEqual(saved.shifts.AM,live.shifts.AM);
  assert.equal(C.rotationRows(board)[0].id,extra.id);
  assert.equal(C.slots(extra),0);
  const extraCard=[...d.querySelectorAll('.board-row')].find(card=>card.querySelector('.row-meta strong').textContent===C.staffName(extra.server));
  assert.equal(extraCard.querySelectorAll('.turn.before-arrival').length,0);
  assert.equal(extraCard.querySelectorAll('.turn.empty').length,45);
  assert.equal(extraCard.querySelector('.turn.current').getAttribute('aria-label'),'Empty turn 1');
  assert.match(extraCard.querySelector('.row-meta small').textContent,/0 tables · 0 turns/);
  const skipped=C.reduce(saved,cmd('SKIP',{rowId:extra.id,count:1}),cfg);
  assert.equal(C.rotationTurns(skipped.shifts.PM.rows.find(row=>row.id===extra.id)),1);
  assert.equal(d.querySelector('select[data-section="6"]').value,'Sara Swift');
  for(const t of boxes.map(x=>x.value))assert.equal(board.assignments[t],extra.id);
  const restored=C.normalize(JSON.parse(JSON.stringify(saved)),cfg);
  assert.equal(C.tableRows(restored.shifts.PM,cfg,'C1')[0].id,extra.id);
  const result=require('../dist/party-recommendations').recommend({state:restored,config:cfg,shift:'PM',people:4,now:NOW});
  assert(result.candidates.some(c=>c.rowId===extra.id&&c.tables.includes('C1')));
  assert.throws(()=>C.reduce(saved,cmd('ADD_SECTION',{formation:'2 SERVER',section:'6',server:'Megan Meadows',tables:['C1']}),cfg),/section/i);
  assert.throws(()=>C.reduce(saved,cmd('ADD_SECTION',{formation:'2 SERVER',section:'7',server:'Megan Meadows',tables:['B1']}),cfg),/tables/i);
  const remapped=C.reduce(saved,cmd('ASSIGNMENTS',{expectedFormation:'2 SERVER',mapping:previous.assignments}),cfg);
  assert.equal(remapped.shifts.PM.assignments.C1,extra.id);
  const edited=C.reduce(saved,cmd('FORMATION',{formation:'2 SERVER',servers:{'2-4':'A.J.','3-5':'Sarah Kibler','6':'Sara Swift'}}),cfg);
  assert.equal(edited.shifts.PM.assignments.C1,extra.id);
  const switched=C.reduce(edited,cmd('FORMATION',{formation:'4 SERVER',servers:{'2':'A.J.','3':'Sarah Kibler'}}),cfg);
  assert.equal(switched.shifts.PM.addedSections,undefined);
  await waitFor(()=>shared.data.app.floorRotation?.revision===app.state.revision,'added section mirrored before closing the mock tablet');
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

test('AM section with 17 old JOIN boxes loads empty and manual SKIP stays removable across tablets',async()=>{
 const shared=fixture(),b=shared.data.app.live.shifts.AM;
 b.formation='2 SERVER';
 const rows=[['2-4',12],['3-5',17],['BAR',11]].map(([section,count])=>({
  id:section,server:'Employee '+section,section,entries:Array.from({length:count},(_,i)=>({id:section+'_'+i,kind:'manual',at:NOW}))
 }));
 b.rows=[...rows,{id:'late',server:'Ukie',section:'6',arrivalOrder:4,arrivalOffset:17,arrivalOffsetShown:true}];
 b.addedSections={'6':['C1']};b.assignments={C1:'late'};
 const a=await page(shared),other=await page(shared);
 try{
  await cutOwner(a);
  for(const p of [a,other])p.w.document.getElementById('shiftBadge').click();
  const card=p=>p.w.document.querySelector('[data-skip="late"]').closest('.board-row');
  function check(p,n){
   const d=p.w.document,article=card(p);
   assert.equal(article.querySelectorAll('.turn.empty').length,45-n);
   assert.equal(article.querySelectorAll('[data-unskip]').length,n);
   assert.equal(article.textContent.includes('JOIN'),false);
   assert.equal(article.querySelector('.turn.current').getAttribute('aria-label'),'Empty turn '+(n+1));
   assert.equal(d.getElementById('nextName').textContent,'Ukie');
   assert.equal(d.getElementById('floorNextName').textContent,'Ukie');
   assert.ok(d.getElementById('nextMeta').textContent.startsWith('BOX '+(n+1)+' ·'));
  }
  check(a,0);check(other,0);
  a.w.prompt=()=>'2';
  card(a).querySelector('[data-skip]').click();
  await waitFor(()=>card(other).querySelectorAll('[data-unskip]').length===2&&!a.w.FZHostApp.connection.busy,'batch skips');
  check(a,2);check(other,2);
  card(a).querySelector('[data-unskip]').click();
  await waitFor(()=>card(other).querySelectorAll('[data-unskip]').length===1&&!a.w.FZHostApp.connection.busy,'remove one skip');
  check(a,1);check(other,1);
  assert.deepEqual(a.errors,[]);assert.deepEqual(other.errors,[]);
 }finally{await pause(30);a.dom.window.close();other.dom.window.close();}
});

test('AM Board at MIN 19 selects Angela, then Ukie, then Caitlin as their next boxes fill',async()=>{
 const shared=fixture(),board=shared.data.app.live.shifts.AM;
 const parties=(id,count,doubles)=>Array.from({length:count},(_,i)=>({
  id:id+i,kind:'party',primary:'A1',people:i<doubles?6:2,at:NOW-3600000+i
 }));
 const startingSkips=Array.from({length:11},(_,i)=>({id:i?'initial_'+i:'initial',kind:'manual',at:NOW-7200000}));
 const ukie={id:'ukie',server:'Ukie',section:'6',arrivalOffset:13,arrivalOrder:102,
  entries:[...startingSkips,...parties('ukieParty',6,1)]};
 board.formation='2 SERVER';
 board.rows=[ukie,{id:'caitlin',server:'Caitlin',section:'BAR',entries:parties('barParty',17,1)},
  {id:'adrieanna',server:'Adrieanna',section:'3-5',entries:parties('adrieannaParty',16,3)},
  {id:'angela',server:'Angela',section:'2-4',entries:parties('angelaParty',16,2)}];
 board.assignments={A1:'angela',C1:'ukie'};
 const p=await page(shared);
 try{
  const d=p.w.document,app=p.w.FZHostApp;
  app.pane('floor');
  const floorNext=d.querySelector('#floor.active .floor-controls #floorNextName');
  assert.equal(floorNext.textContent,d.getElementById('nextName').textContent);
  d.getElementById('shiftBadge').click();
  const assertNext=(name,box)=>{
   assert.equal(d.getElementById('nextName').textContent,name);
   assert.equal(floorNext.textContent,name);
   assert.equal(d.querySelector('.board-row.next .row-meta strong').textContent,name);
   assert.equal(d.querySelector('.frontier-guide.min').dataset.turn,String(box));
   assert.match(d.getElementById('nextMeta').textContent,new RegExp('^BOX '+box+' ·'));
   assert.equal(d.querySelector('.board-row.next .turn.current').getAttribute('aria-label'),'Empty turn '+box);
  };
  assertNext('Angela',19);
  await app.send('SEAT',{rowId:'angela',table:'A1',people:2});
  assertNext('Ukie',19);
  await app.send('SKIP',{rowId:'ukie',count:1});
  assertNext('Caitlin',19);
  await app.send('SKIP',{rowId:'ukie',entryId:'initial'});
  assertNext('Ukie',19);
  const row=shared.data.app.live.shifts.AM.rows.find(r=>r.id==='ukie');
  assert.equal(row.arrivalOffset,0);
  assert.deepEqual(row.entries.filter(e=>e.kind==='party'),ukie.entries.filter(e=>e.kind==='party'));
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

test('Floor lists rank, server and section while table availability updates on Board',async()=>{
 const shared=fixture(),live=shared.data.app.live,board=live.shifts.PM;
 const row=(id,name,section)=>({id,server:name,section,cut:false,entries:[]});
 board.rows=[row('first','Angela','2'),row('second','Megan','3'),row('third','Ukie','6')];
 board.assignments={A1:'first',A2:'second',A3:'third'};
 for(const table of Object.values(live.tables))table.status='cleaning';
 live.tables.A2.status='ready';
 live.tables.A3.status='ready';
 const p=await page(shared);
 try{
  const d=p.w.document,read=id=>d.getElementById(id).textContent;
  const cards=()=>[...d.querySelectorAll('#floorRotationOrder li')].map(item=>item.textContent);
  const rotation=['#1 Angela (S2)','#2 Megan (S3)','#3 Ukie (S6)'];
  assert.deepEqual(cards(),rotation);
  assert.equal(read('floorNextName'),read('nextName'));
  assert.match(read('nextReady'),/0 AVAILABLE/);
  await p.w.FZHostApp.send('STATUS',{table:'A1',status:'ready'});
  await waitFor(()=>read('nextReady').includes('A1'),'ready table on Board');
  const hold=shared.firebase.apps[0].database().ref('app/reservations/future');
  await hold.set({date:live.day,time:'20:00',status:'Confirmed',table:'A1'});
  await waitFor(()=>read('nextReady').includes('0 AVAILABLE'),'held table omitted on Board');
  assert.deepEqual(cards(),rotation);
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

test('Special Shout Out sends and replaces custom text without a server or table selection',async()=>{
 const p=await page();try{
  const d=p.w.document;
  d.querySelector('[data-entry-role="Front Host"]').click();
  d.querySelector('[data-pane="messages"]').click();
  const before=JSON.stringify(p.shared.data.app.live.shifts);
  const field=d.getElementById('specialShoutText'),button=d.getElementById('sendSpecialShout');
  assert.equal(field.value,'');
  assert.equal(button.disabled,true);
  field.value='   ';
  field.dispatchEvent(new p.w.Event('input'));
  assert.equal(button.disabled,true);
  for(const text of ["We don't have black mussels today.",'Black mussels are back.']){
   field.value=text;
   field.dispatchEvent(new p.w.Event('input'));
   assert.equal(button.disabled,false);
   button.click();
   await waitFor(()=>p.shared.data.app.live.shoutSlots?.s1?.text===text && button.textContent==='Stop','active slot');
   assert.equal(p.shared.data.app.live.shoutSlots.s1.until,NOW+15*60000);
   button.click();
   await waitFor(()=>!p.shared.data.app.live.shoutSlots?.s1 && button.textContent==='Start','slot stopped');
  }
  assert.equal(JSON.stringify(p.shared.data.app.live.shifts),before);
  assert.equal(d.getElementById('messageServer').value,'');
 }finally{await pause(30);p.dom.window.close();}
});

test('Daily Motivation has its own tablet composer and survives other host messages',async()=>{
 const p=await page();try{
  const d=p.w.document;
  d.querySelector('[data-entry-role="Front Host"]').click();
  d.querySelector('[data-pane="messages"]').click();
  const form=d.getElementById('dailyMotivationForm'),field=d.getElementById('dailyMotivationText');
  const button=d.getElementById('saveDailyMotivation');
  assert.equal(form.previousElementSibling.id,'specialShoutForm');
  assert.equal(button.disabled,true);
  field.value='  Look out for each other.  ';
  field.dispatchEvent(new p.w.Event('input'));
  button.click();
  const live=()=>p.shared.data.app.live;
  await waitFor(()=>live().dailyMotivation?.text==='Look out for each other.' && field.value==='','motivation saved');
  assert.equal(live().dailyMotivation.day,live().day);
  assert.equal(live().dailyMotivation.at,NOW);
  assert.equal(live().specialShoutOut,undefined);
  d.getElementById('specialShoutText').value='We are out of mussels.';
  d.getElementById('specialShoutText').dispatchEvent(new p.w.Event('input'));
  d.getElementById('sendSpecialShout').click();
  await waitFor(()=>live().shoutSlots?.s1?.text==='We are out of mussels.','announcement saved');
  assert.equal(live().dailyMotivation.text,'Look out for each other.');
  assert.equal(field.placeholder,'Look out for each other.');
  assert.deepEqual(p.errors,[]);
 }finally{await pause(30);p.dom.window.close();}
});

test('staff TV mirrors the displayed Floor cards and selected shift, including zero cards',async()=>{
 const p=await page();
 try{
  const d=p.w.document, mirror=()=>p.shared.data.app.floorRotation;
  const readCards=()=>Array.from(d.querySelectorAll('#floorRotationOrder li'),li=>({name:li.querySelector('strong').textContent,detail:li.querySelector('.floor-section').textContent.slice(1,-1)}));
  const check=async shift=>{await waitFor(()=>mirror()?.shift===shift&&JSON.stringify((mirror().cards||[]).map(({name,detail})=>({name,detail})))===JSON.stringify(readCards()),'matching Floor cards');};
  d.querySelector('[data-entry-role="Front Host"]').click();
  d.querySelector('[data-pane="floor"]').click();
  await check('PM');assert(readCards().length>0);
  assert(mirror().cards.every(card=>typeof card.ready==='boolean'&&Number.isInteger(card.tableCount)));
  const old=JSON.stringify(readCards());
  await p.w.FZHostApp.send('SKIP',{rowId:'aj'});await check('PM');assert.notEqual(JSON.stringify(readCards()),old);
  d.getElementById('shiftBadge').click();await check('AM');assert.equal(readCards().length,0);
  assert.deepEqual(p.errors,[]);
 }finally{await pause(30);p.dom.window.close();}
});

test('History Log filters yesterday’s joined R2/R3 seating for Owner and exports the displayed events only',async()=>{
 const shared=fixture(),cfg=shared.data.app.config,yesterday=NOW-86400000,day=C.dayAt(yesterday);
 let prior=C.initial(cfg,yesterday);
 prior.shifts.PM=clone(shared.data.app.live.shifts.PM);
 prior.shifts.PM.rows[0].server='Megan';
 prior.shifts.PM.rows.push({id:'libby',server:'Libby',section:'4',entries:[],cut:false});
 prior=C.reduce(prior,{type:'SEAT',id:'joined',at:yesterday,day,shift:'PM',table:'R2',secondary:['R3'],people:6,rowId:'aj'},cfg,yesterday);
 prior=C.reduce(prior,{type:'SEAT',id:'unrelated',at:yesterday+1000,day,shift:'PM',table:'B2',secondary:[],people:2,rowId:'bar'},cfg,yesterday+1000);
 prior=C.reduce(prior,{type:'MOVE',id:'moved',at:yesterday+300000,day,shift:'PM',table:'R2',target:'R1',secondary:['R3'],rowId:'libby'},cfg,yesterday+300000);
 const olderAt=NOW-9*86400000,olderDay=C.dayAt(olderAt);
 let older=C.initial(cfg,olderAt);
 older.shifts.PM=clone(shared.data.app.live.shifts.PM);
 older=C.reduce(older,{type:'SEAT',id:'older',at:olderAt,day:olderDay,shift:'PM',table:'R2',secondary:['R3'],people:4,rowId:'aj'},cfg,olderAt);
 shared.data.app.historyDays={[day]:prior.tableHistory,[olderDay]:older.tableHistory};
 const p=await page(shared);
 try{
  const w=p.w,d=w.document,tab=d.querySelector('[data-pane="historyLog"]'),pane=d.getElementById('historyLog');
  const pdf=d.getElementById('historyLogPdf');
  for(const role of ['Front Host','Manager']){
   if(role==='Manager')await enterLogRole(p,role);
   else d.querySelector('[data-entry-role="Front Host"]').click();
   assert(tab.hidden||w.getComputedStyle(tab).display==='none');
   tab.click();
   assert(!pane.classList.contains('active'),role+' cannot open archive');
  }
  await enterLogRole(p,'Owner');
  assert(!tab.hidden);
  tab.click();
  assert(pane.classList.contains('active'));
  for(const [id,value] of [['historyLogDate',day],['historyLogTable','R3']]){
   const filter=d.getElementById(id);filter.value=value;
   filter.dispatchEvent(new w.Event('change',{bubbles:true}));
  }
  const rows=d.getElementById('historyLogRows');
  await waitFor(()=>rows.textContent.includes('Megan'),'linked-table historical seating');
  for(const expected of ['R2','R3','Megan','6'])assert(rows.textContent.includes(expected));
  assert(!rows.textContent.includes('B2'));
  assert.match(rows.textContent,/R2 \+ R3 → R1 \+ R3/);
  assert.match(rows.textContent,/Originally seated.*5:00:00 PM/);
  let report;
  const original=w.HistoryPdf.download;
  w.HistoryPdf.download=data=>{report=data;};
  try{
   pdf.click();
   await waitFor(()=>report,'filtered report');
   assert.equal(report.rows.length,2);
   assert.match(report.rows[0].join(' '),/Moved table and server/);
   assert.match(report.rows[0].join(' '),/Megan → Libby/);
   const entry=report.rows[1].join(' ');
   for(const expected of ['R2','R3','Megan','6'])assert(entry.includes(expected));
   assert.match(entry,/5:00/i);
   assert(!entry.includes('Kibbler'));
   const coverage=d.getElementById('historyLogCoverage');
   async function exportFilter(period,table){
    for(const [id,value] of [['historyLogDate',period],['historyLogTable',table]]){
     const filter=d.getElementById(id);
     filter.value=value;
     assert.equal(filter.value,value,'filter is offered');
     filter.dispatchEvent(new w.Event('change',{bubbles:true}));
    }
    report=null;
    pdf.click();
    await waitFor(()=>report,'export refreshed scope');
    assert.equal(report.coverageNote,coverage.textContent);
    return report;
   }
   const full=await exportFilter('','R3');
   assert.equal(full.rows.length,3);
   assert(full.rows.some(row=>row[0]===olderDay));
   assert.equal(full.dateLabel,'2026-10-08 to 2026-10-21');
   const short=await exportFilter('last3','R3');
   assert.equal(short.rows.length,2);
   assert.equal(short.dateLabel,'2026-10-19 to 2026-10-21');
   assert.equal(short.coverageNote,'No archived log available for 2026-10-19.');
   const known=await exportFilter(day,'A4');
   assert.equal(known.rows.length,0);
   assert.equal(known.coverageNote,'');
   assert(coverage.hidden);
   const missing=await exportFilter('2026-10-19','R3');
   assert.equal(missing.rows.length,0);
   assert.match(missing.coverageNote,/No archived log available for 2026-10-19/);
   assert(!coverage.hidden);
   report=null;
   const roles=d.getElementById('role');
   roles.value='Front Host';roles.dispatchEvent(new w.Event('change',{bubbles:true}));
   await waitFor(()=>!pane.classList.contains('active'),'owner access revoked');
   tab.click();pdf.click();
   assert(!pane.classList.contains('active'));assert.equal(report,null);
  }finally{w.HistoryPdf.download=original;}
  assert.deepEqual(p.errors,[]);
 }finally{await pause(30);p.dom.window.close();}
});

test('PM shift start on two Floor tablets waits for acknowledgement, deduplicates, then allows a deliberate replay',async()=>{
 const shared=fixture(),a=await page(shared),b=await page(shared);
 try{
  const [da,db]=[a,b].map(p=>p.w.document);
  // Drive the browser's cooldown timer against the fixture clock without waiting twenty real seconds.
  const schedule=a.w.setTimeout.bind(a.w);
  a.w.setTimeout=(fn,ms,...args)=>schedule(fn,ms>=20000&&ms<=20001?25:ms,...args);
  da.querySelector('[data-entry-role="Front Host"]').click();
  db.querySelector('[data-entry-role="Front Host"]').click();
  da.getElementById('shiftBadge').click();
  assert.equal(da.getElementById('shift').value,'AM');
  assert.equal(db.getElementById('shift').value,'PM');
  assert.equal(shared.data.app.live.pmShiftStart,undefined,'entering a role or selecting a shift must be silent');
  for(const d of [da,db]){
   d.querySelector('[data-pane="floor"]').click();
   assert.ok(d.querySelector('#floor.active #startPmShift'));
   assert.ok(d.querySelector('#floor.active #closingShift'));
   assert.equal(d.querySelector('#board #startPmShift'),null);
  }
  const buttonA=da.getElementById('startPmShift'),buttonB=db.getElementById('startPmShift');
  for(const button of [buttonA,buttonB]){
   assert.ok(button);
   assert.ok(!button.hidden&&!button.disabled);
  }
  shared.setDelay(100);
  buttonA.click();
  buttonB.click();
  assert.equal(da.getElementById('shift').value,'AM');
  assert.equal(shared.data.app.live.pmShiftStart,undefined);
  await waitFor(()=>!a.w.FZHostApp.connection.busy&&!b.w.FZHostApp.connection.busy&&shared.data.app.live.pmShiftStart,'PM start confirmed');
  const first=clone(shared.data.app.live.pmShiftStart);
  assert.equal(first.at,NOW);assert.equal(first.day,C.dayAt(NOW));
  assert.deepEqual(shared.data.app.live.serverScreen.pmShiftStart,first);
  assert.equal(da.getElementById('shift').value,'PM');
  for(const button of [buttonA,buttonB]){
   assert.match(button.textContent,/PM shift announced/i);
   assert.equal(button.disabled,true);
  }
  buttonB.click();
  assert.deepEqual(shared.data.app.live.pmShiftStart,first);
  const after=NOW+20001;
  a.w.Date.now=()=>after;
  await waitFor(()=>!buttonA.disabled,'cooldown expires without another Board write');
  assert.deepEqual(shared.data.app.live.pmShiftStart,first,'the cooldown expiring must not replay by itself');
  buttonA.click();
  await waitFor(()=>shared.data.app.live.pmShiftStart?.id!==first.id&&!a.w.FZHostApp.connection.busy,'second deliberate PM announcement');
  assert.equal(shared.data.app.live.pmShiftStart.at,after);
  assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{await pause(50);a.dom.window.close();b.dom.window.close();}
});

test('PM announcements are not reissued from a disconnected click, lost acknowledgement or remembered pending command',async()=>{
 const p=await page();
 try{
  const d=p.w.document,c=p.w.FZHostApp.connection;
  d.querySelector('[data-entry-role="Front Host"]').click();
  const button=d.getElementById('startPmShift');
  c.connected=false;c.status();
  button.click();
  assert.equal(p.shared.data.app.live.pmShiftStart,undefined);
  assert.equal(c.readPending(),null);
  c.connected=true;c.status();
  const cmd=c.command('PM_SHIFT_START',{shift:'PM'});
  const previous=c.liveRef.transaction;
  c.liveRef.transaction=async(...args)=>{
   await previous.apply(c.liveRef,args);
   throw Error('Fixture connection dropped after committing');
  };
  try{await assert.rejects(c.run(cmd));}finally{c.liveRef.transaction=previous;}
  assert.equal(p.shared.data.app.live.pmShiftStart.id,cmd.id);
  assert.equal(c.readPending(),null);
  p.w.Date.now=()=>NOW+21000;
  const forgotten=c.command('PM_SHIFT_START',{shift:'PM'});
  p.w.localStorage.setItem(c.pendingKey,JSON.stringify(forgotten));
  const commits=p.shared.commits.length;
  await c.recoverPending().catch(()=>{});
  assert.equal(p.shared.data.app.live.pmShiftStart.id,cmd.id);
  assert.equal(p.shared.commits.length,commits);
 }finally{await pause(40);p.dom.window.close();}
});

test('Closing Shift on Floor announces only after a live host press, coalesces and leaves operational records intact',async()=>{
 const shared=fixture(),a=await page(shared),b=await page(shared);
 try{
  const hosts=[a,b],d=a.w.document;
  const button=p=>p.w.document.querySelector('#floor #closingShift');
  assert.ok(button(a).disabled,'role gate');
  for(const p of hosts){
   p.w.document.querySelector('[data-entry-role="Front Host"]').click();
   p.w.document.querySelector('[data-pane="floor"]').click();
  }
  d.getElementById('shiftBadge').click();
  assert.equal(d.getElementById('shift').value,'AM');
  const conn=a.w.FZHostApp.connection;
  conn.connected=false;conn.status();button(a).click();
  assert.equal(shared.data.app.live.closingShift,undefined);
  conn.connected=true;conn.status();
  const before=clone(shared.data.app.live);
  shared.setDelay(30);button(a).click();button(b).click();
  await waitFor(()=>!conn.busy&&!b.w.FZHostApp.connection.busy&&shared.data.app.live.closingShift,'closing announcement committed');
  const live=shared.data.app.live;
  assert.deepEqual(live.closingShift,live.serverScreen.closingShift);
  assert.equal(live.closingShift.at,NOW);
  assert.equal(live.closingShift.day,C.dayAt(NOW));
  assert.equal(d.getElementById('shift').value,'AM');
  assert.ok(button(a).disabled&&button(b).disabled);
  assert.equal(d.getElementById('startPmShift').disabled,false,'separate cooldowns');
  for(const k of ['parties','tables','shifts','tableHistory','pmShiftStart'])assert.deepEqual(live[k],before[k],k);
  const cmd=conn.command('CLOSING_SHIFT');
  a.w.localStorage.setItem(conn.pendingKey,JSON.stringify(cmd));
  const n=shared.commits.length;
  await conn.recoverPending();
  assert.equal(shared.commits.length,n,'no offline replay');
  assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{await pause(30);a.dom.window.close();b.dom.window.close();}
});

test('saving a new server on the same A3 updates Next in Rotation on both tablets and the Floor mirror',async()=>{
 const shared=fixture(),app=shared.data.app,board=app.live.shifts.PM;
 board.rows=['Ukie','Megan','Brandi','Angela'].map((server,i)=>({
  id:server,server,section:String(i+1),cut:false,barAuto:true,
  entries:i?[{id:'prev_'+i,kind:'party',primary:'A1',people:2,at:NOW-3600000}]:[]
 }));
 board.assignments={A3:'Angela',A1:'Ukie'};
 app.live=C.reduce(app.live,{type:'SEAT',id:'party_a3',shift:'PM',at:NOW,day:app.live.day,table:'A3',rowId:'Angela',people:2},app.config);
 const host=await page(shared),second=await page(shared);
 try{
  const d=host.w.document;
  const names=doc=>Array.from(doc.querySelectorAll('#floorRotationOrder strong'),e=>e.textContent);
  d.querySelector('[data-entry-role="Front Host"]').click();
  d.querySelector('[data-pane="floor"]').click();
  assert.deepEqual(names(d),['Ukie','Megan','Brandi','Angela']);
  d.querySelector('[data-table="A3"]').click();
  d.getElementById('moveAction').click();
  assert.equal(d.getElementById('newPrimary').value,'A3');
  d.getElementById('newServer').value='Ukie';
  d.getElementById('savePartyEdit').click();
  await waitFor(()=>second.w.FZHostApp.state.parties.party_a3.rowId==='Ukie'&&!host.w.FZHostApp.connection.busy,'A3 transferred');
  const expected=['Angela','Megan','Brandi','Ukie'];
  for(const tab of [host,second]){
   const doc=tab.w.document;
   assert.deepEqual(names(doc),expected);
   assert.equal(doc.getElementById('nextName').textContent,'Angela');
   assert.equal(doc.querySelector('.board-row.next .row-meta strong').textContent,'Angela');
   assert.deepEqual(tab.errors,[]);
  }
  await waitFor(()=>app.floorRotation?.cards?.[0].name==='Angela','new Floor order published');
  assert.deepEqual(app.floorRotation.cards.map(card=>card.name),expected);
  assert.deepEqual(app.floorRotation.cards.map(card=>card.tableCount),[1,1,1,1]);
 }finally{await pause(30);host.dom.window.close();second.dom.window.close();}
});

test('tablet Floor stays above LIVE after system bars, a taller notice and a PWA resize',async()=>{
 const p=await page();
 try{
  const w=p.w,d=w.document,viewport=d.getElementById('floorViewport'),canvas=d.getElementById('floorCanvas');
  const tables=()=>[...d.querySelectorAll('#map .table')].map(b=>[b.dataset.table,b.style.left,b.style.top,b.style.transform]);
  const before=tables();assert.equal(before.length,56);
  Object.defineProperty(w,'innerWidth',{value:1280,configurable:true});
  Object.defineProperty(w,'innerHeight',{value:720,configurable:true});
  let notice=29,top=138;
  viewport.style.paddingBlock='3px';viewport.style.paddingTop='3px';viewport.style.paddingBottom='3px';
  viewport.getBoundingClientRect=()=>({top,bottom:679,width:1280});
  d.getElementById('notice').getBoundingClientRect=()=>({top:652-notice,height:notice});
  d.querySelector('nav').getBoundingClientRect=()=>({top:652,height:68});
  w.FZHostApp.pane('floor');
  const fit=expected=>{w.dispatchEvent(new w.Event('resize'));assert.equal(canvas.style.height,expected+'px');};
  fit(479);notice=54;fit(454);top=155;fit(437);
  Object.defineProperty(w,'visualViewport',{value:{scale:1,offsetTop:0,height:680},configurable:true});
  fit(397);w.visualViewport.height=720;notice=29;top=138;fit(479);
  assert.deepEqual(tables(),before);assert.equal(p.shared.commits.length,0);assert.deepEqual(p.errors,[]);
 }finally{await pause(30);p.dom.window.close();}
});

function openReservationTab(p){
 const d=p.w.document;
 d.querySelector('nav [data-pane="reservations"]').click();
 assert(d.querySelector('#reservations.active #reservationList'));
 assert(!d.querySelector('#waiting.active'));
 assert(!d.getElementById('modal').open);
}
test('Reservations and Waiting List have independent Host tabs, preserve drafts and share one SMS connection',async()=>{
 const options=JSON.parse(fs.readFileSync(ROOT+'/app-config.json','utf8'));
 const p=await page(fixture(),NOW,options);
 try{
  const d=p.w.document;
  d.querySelector('[data-entry-role="Front Host"]').click();
  const before=p.shared.commits.length;
  const waiting=d.querySelector('nav [data-pane="floor"] + [data-pane="reservations"] + [data-pane="waiting"]');
  assert.equal(waiting.textContent,'WAITING LIST');
  waiting.click();
  assert(d.querySelector('#waiting.active #waitingForm'));
  d.getElementById('waitingName').value='Test guest';
  openReservationTab(p);
  assert(d.querySelector('#reservations.active #upcomingReservations'));
  assert.equal(d.getElementById('resSmsStatus').textContent,'SMS · CONNECT');
  const mock=await connectMockSms(p);
  assert.equal(d.getElementById('resSmsStatus').textContent,'SMS · MOTOROLA ONLINE');
  assert(d.getElementById('reservationForm').hidden);
  d.getElementById('addReservation').click();
  assert(!d.getElementById('reservationForm').hidden);
  d.getElementById('resName').value='New reservation draft';
  waiting.click();
  assert(d.querySelector('#waiting.active'));
  assert(!d.querySelector('#reservations.active'));
  assert.equal(d.getElementById('modeBStatus').textContent,'SMS · MOTOROLA ONLINE');
  assert.equal(d.getElementById('waitingName').value,'Test guest');
  openReservationTab(p);
  assert.equal(d.getElementById('resName').value,'New reservation draft');
  d.getElementById('cancelNewReservation').click();
  assert(d.getElementById('reservationForm').hidden);
  assert.equal(d.getElementById('resName').value,'');
  assert.equal(mock.calls.filter(c=>c.action==='host/send').length,0);
  assert.equal(p.shared.commits.length,before);
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
test('Live updates and tab changes preserve the inline reservation draft and flag conflicting edits',async()=>{
 const shared=fixture(),one={name:'First Guest',date:'2026-10-23',time:'19:00',people:8,phone:'2565550101'};
 shared.data.app.reservations={one};
 const p=await page(shared);
 try{
  const d=p.w.document,db=shared.firebase.apps[0].database();
  d.querySelector('[data-entry-role="Front Host"]').click();
  openReservationTab(p);
  d.querySelector('[data-res-edit="one"]').click();
  const name=d.querySelector('[data-res-field=name]'),save=d.querySelector('[data-res-save]');
  name.value='Unsaved draft';
  name.dispatchEvent(new p.w.Event('input',{bubbles:true}));
  assert.equal(d.activeElement,name);
  await db.ref('app/reservations/two').set({...one,name:'Earlier Guest',time:'18:00'});
  await waitFor(()=>d.querySelector('[data-res-row="two"]'),'second reservation');
  assert.equal(d.activeElement,name);
  assert.equal(name.value,'Unsaved draft');
  assert(!save.disabled);
  d.querySelector('nav [data-pane="waiting"]').click();
  openReservationTab(p);
  assert.equal(d.querySelector('[data-res-field=name]'),name);
  assert.equal(name.value,'Unsaved draft');
  assert.equal(p.w.FZHostApp.updates.options.isSafe(),false);
  await db.ref('app/reservations/one').set({...one,name:'Other host edit',updatedAt:NOW+3});
  await waitFor(()=>d.querySelector('[data-edit-conflict]:not([hidden])'),'show concurrent edit warning');
  assert.equal(name.value,'Unsaved draft');
  name.dispatchEvent(new p.w.Event('input',{bubbles:true}));
  assert(save.disabled);
  save.click();
  d.querySelector('[data-res-cancel]').click();
  assert(!d.querySelector('.res-record.editing'));
  assert.equal(d.querySelector('[data-res-row="one"] .res-guest').textContent,'Other host edit');
  assert.equal(d.querySelector('[data-res-row]').dataset.resRow,'two');
  assert.equal(shared.data.app.reservations.one.name,'Other host edit');
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
test('Reservation notifications reflect an existing permission without asking again',async()=>{
 const p=await page();
 try{
  const d=p.w.document;
  let requestCount=0;
  p.w.Notification={permission:'granted',requestPermission:async()=>{requestCount++;return 'granted';}};
  d.querySelector('[data-entry-role="Front Host"]').click();
  openReservationTab(p);
  const button=d.getElementById('enableReservationAlerts');
  assert.equal(button.textContent,'Notifications on');
  assert(button.disabled);
  button.click();
  assert.equal(requestCount,0);
  d.querySelector('nav [data-pane="waiting"]').click();
  p.w.Notification.permission='default';
  openReservationTab(p);
  assert(!button.disabled);
  assert.equal(requestCount,0);
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
test('Pausing guest lists still hides both lists and leaves the original navigation',async()=>{
 const p=await page(fixture(),NOW,{guestsTabPaused:true,teamToolsHidden:true});
 try{
  const d=p.w.document;
  assert(!d.querySelector('#reservations, [data-pane="reservations"], #waiting, [data-pane="waiting"], [data-op="reservations"]'));
  assert.deepEqual([...d.querySelectorAll('nav [data-pane]:not([hidden])')].map(b=>b.textContent),['BOARD','FLOOR','MESSAGE','MORE']);
 }finally{p.dom.window.close();}
});

test('Formation & Servers clears saved S3 with the blank choice and keeps Ukie in S7 across tablets',async()=>{
 const shared=fixture(),cfg=shared.data.app.config,formation='7 SERVER';
 cfg.servers.push('Ukie');
 cfg.sectionRules=require('../dist/seed-section-rules.json');
 shared.data.app.live=C.initial(cfg,NOW);
 const a=await page(shared),b=await page(shared);
 try{
  const d=a.w.document,other=b.w.document;
  const choose=(el,value)=>{el.value=value;el.dispatchEvent(new a.w.Event('change',{bubbles:true}));};
  const field=sec=>d.querySelector('#sectionAssignments select[data-section="'+sec+'"]');
  const save=async sec=>{
   const button=d.querySelector('[data-save-section="'+sec+'"]');
   button.click();
   await waitFor(()=>!button.disabled&&!a.w.FZHostApp.connection.busy,'section save');
  };
  a.w.FZHostApp.operation('setup');
  choose(d.getElementById('setupFormation'),formation);
  await waitFor(()=>b.w.FZHostApp.state.shifts.PM.formation===formation&&field(3),'PM formation');
  choose(field(3),'Ukie');
  const box=field(3).parentElement;
  choose(box.querySelector('[data-arrival-shift]'),'Double');
  choose(box.querySelector('[data-cut-time]'),'21:30');
  await save(3);
  const rowId=field(3).dataset.owner;
  assert(rowId);
  choose(field(7),'Ukie');await save(7);
  assert.equal(b.w.FZHostApp.state.shifts.PM.rows[0].section,'3 / 7');
  choose(field(4),'A.J.');
  choose(field(3),'');await save(3);
  assert.equal(field(3).dataset.owner,'');
  assert.equal(box.querySelector('.arrival-status').textContent,'Not assigned yet');
  assert.equal(box.querySelector('[data-cut-time]').value,'');
  assert.equal(field(4).value,'A.J.');
  assert.equal(field(7).dataset.owner,rowId);
  const pm=b.w.FZHostApp.state.shifts.PM;
  assert.equal(pm.rows.length,1);
  assert.equal(pm.rows[0].section,'7');
  assert.equal(pm.rows[0].workShift,'Double');
  assert.equal(pm.rows[0].cutTime,'21:30');
  for(const sec of ['3','7']){
   const name=sec==='3'?'':'Ukie';
   assert.equal(other.querySelector('[data-section-label="'+sec+'"] .section-server').textContent,name||'NOT ASSIGNED');
   for(const id of cfg.formations[formation][sec])assert.equal(other.querySelector('[data-table="'+id+'"]').dataset.server,name);
  }
  a.w.FZHostApp.operation('setup');
  assert.equal(field(3).value,'');assert.equal(field(7).value,'Ukie');
  choose(field(3),'Hannah Dempsey');await save(3);
  assert.equal(b.w.FZHostApp.state.shifts.PM.rows.find(r=>r.section==='3').server,'Hannah Dempsey');
  assert.equal(b.w.FZHostApp.state.shifts.PM.rows.find(r=>r.id===rowId).section,'7');
  assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{a.dom.window.close();b.dom.window.close();}
});

test('Mode B exposes one Confirmation Text action at 45 minutes and preserves table preparation alerts',async()=>{
 const shared=fixture(),date=shared.data.app.live.day;shared.data.app.reservations={mode:{name:'Mode B Guest',date,time:'17:45',people:6,phone:'2565550101',status:'scheduled',smsConsent:{phone:'+12565550101',at:NOW-100000}}};
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();p.w.dispatchEvent(new p.w.Event('focus'));await waitFor(()=>[...d.querySelectorAll('[data-mb-key]')].some(n=>n.textContent.includes('45 MINUTES')),'45 minute alert');
 await pause(100);const baseline=shared.commits.length;const card=[...d.querySelectorAll('[data-mb-key]')].find(n=>n.textContent.includes('45 MINUTES'));assert.equal(card.querySelectorAll('[data-send-reminder]').length,1);assert.equal(card.querySelector('button').textContent,'SEND CONFIRMATION TEXT');assert([...d.querySelectorAll('[data-alert-key]')].some(n=>n.textContent.includes('RESERVATION IN 1 HOUR')));card.querySelector('button').click();await waitFor(()=>d.getElementById('toast').textContent.includes('SMS NOT CONNECTED'),'disconnected SMS feedback');assert(!d.getElementById('modal').open);assert(!d.getElementById('waitingMessage'));assert.equal(shared.commits.length,baseline);assert.deepEqual(p.errors,[]);
 }finally{await pause(50);p.dom.window.close();}
});

test('45 and 10 minute SMS actions queue directly without extra modal, even on repeated taps',async()=>{
 const shared=fixture(),date=shared.data.app.live.day;shared.data.app.reservations={mode:{name:'Mode B Guest',date,time:'17:45',people:6,phone:'2565550101',status:'scheduled',smsConsent:{phone:'+12565550101',at:NOW-100000}}};
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();const mock=await connectMockSms(p);const baseline=shared.commits.length;p.w.dispatchEvent(new p.w.Event('focus'));const first=[...d.querySelectorAll('[data-mb-key]')].find(n=>n.textContent.includes('45 MINUTES'));const button=first.querySelector('button');button.click();button.click();await waitFor(()=>mock.jobs.length===1,'45 minute queued');assert.equal(mock.jobs[0].kind,'reminder45');assert(!d.getElementById('modal').open);assert.equal(mock.calls.filter(c=>c.action==='host/send').length,1);
 p.w.FZHostApp.connection.now=()=>NOW+35*60000;p.w.dispatchEvent(new p.w.Event('focus'));const second=[...d.querySelectorAll('[data-mb-key]')].find(n=>n.textContent.includes('10 MINUTES'));second.querySelector('button').click();await waitFor(()=>mock.jobs.length===2,'10 minute queued');assert.equal(mock.jobs[1].kind,'reminder10');assert(!d.getElementById('modal').open);assert.equal(shared.commits.length,baseline);assert.deepEqual(p.errors,[]);
 }finally{await pause(50);p.dom.window.close();}
});

test('connected tablet with offline Motorola stays on waiting list and never pretends SMS was sent',async()=>{
 const shared=fixture();C.addWaiting(shared.data.app.live,{id:'w1',name:'Waiting Guest',phone:'2565550100',people:3,at:NOW},NOW);
 const p=await page(shared);try{const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();d.querySelector('[data-pane="waiting"]').click();const mock=await connectMockSms(p,{online:false});
 d.querySelector('[data-wait-text="w1"]').click();await waitFor(()=>d.getElementById('toast').textContent.includes('offline'),'offline feedback');assert.equal(mock.jobs.length,0);assert(!d.getElementById('modal').open);assert(!d.getElementById('waitingRows').textContent.includes('SMS SENT'));assert(!d.querySelector('[data-wait-text="w1"]').disabled);
 }finally{await pause(50);p.dom.window.close();}
});

test('SMS pairing needs a verified offline host and one explicit tap; online and logout clear the code',async()=>{
 const p=await page(fixture());
 try{
  const d=p.w.document;
  d.querySelector('[data-entry-role="Front Host"]').click();
  d.querySelector('[data-pane="waiting"]').click();
  const actions=[];let online=false;
  p.w.fetch=async(url,init)=>{
   const action=String(url).split('/api/mode-b/')[1];
   if(!action)return {ok:true,json:async()=>({})};
   actions.push({action,auth:init.headers.Authorization,body:JSON.parse(init.body)});
   if(init.headers.Authorization!=='Bearer accepted-host-key')return {ok:false,status:401,json:async()=>({error:'Unauthorized'})};
   if(action==='host/state')return {ok:true,json:async()=>({online,jobs:[],messages:[]})};
   if(action==='host/pair')return {ok:true,json:async()=>({code:'00706439',until:NOW+600000})};
   throw Error('Unexpected SMS request');
  };
  d.getElementById('modeBStatus').click();
  const pair=d.getElementById('modeBPair'),key=d.getElementById('modeBKey'),connect=d.getElementById('modeBConnect');
  assert(pair.hidden);pair.click();assert.equal(actions.length,0);
  key.value='wrong';connect.click();
  await waitFor(()=>d.getElementById('modeBConnectionStatus').textContent==='Unauthorized','invalid key feedback');
  assert(pair.hidden);assert.equal(p.w.sessionStorage.getItem('fz_mode_b_host_key'),null);
  key.value='  accepted-host-key  ';connect.click();
  await waitFor(()=>!pair.hidden,'authorized pairing available');
  assert.equal(actions.filter(x=>x.action==='host/pair').length,0);
  assert.equal(p.w.sessionStorage.getItem('fz_mode_b_host_key'),'accepted-host-key');
  pair.click();pair.click();
  const out=d.getElementById('modeBPairCode');await waitFor(()=>!out.hidden,'pairing code visible');
  assert.match(out.textContent,/00706439/);assert.equal(key.value,'');
  assert.deepEqual(actions.filter(x=>x.action==='host/pair'),[{action:'host/pair',auth:'Bearer accepted-host-key',body:{}}]);
  online=true;p.w.Date.now=()=>NOW+10000;p.w.dispatchEvent(new p.w.Event('focus'));
  await waitFor(()=>pair.hidden&&out.hidden&&out.textContent==='','online clears pairing code');
  assert.match(d.getElementById('modeBConnectionStatus').textContent,/MOTOROLA ONLINE/);
  pair.click();assert.equal(actions.filter(x=>x.action==='host/pair').length,1);
  d.getElementById('logout').click();assert.equal(p.w.sessionStorage.getItem('fz_mode_b_host_key'),null);
  assert.equal(d.getElementById('modeBStatus').textContent,'SMS · CONNECT');assert.equal(d.getElementById('modeBPairCode'),null);
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

test('SMS pairing cannot authorize a tablet after logout while host state is in flight',async()=>{
 const p=await page(fixture());
 try{
  const d=p.w.document;
  d.querySelector('[data-entry-role="Front Host"]').click();
  let finish;
  p.w.fetch=async url=>String(url).endsWith('host/state')?new Promise(resolve=>{finish=resolve;}):{ok:true,json:async()=>({})};
  d.getElementById('modeBStatus').click();
  d.getElementById('modeBKey').value='late-key';d.getElementById('modeBConnect').click();
  await waitFor(()=>finish,'mock verification started');
  d.getElementById('logout').click();
  finish({ok:true,json:async()=>({online:false,jobs:[],messages:[]})});await pause(20);
  assert.equal(p.w.sessionStorage.getItem('fz_mode_b_host_key'),null);
  assert.equal(d.getElementById('modeBStatus').textContent,'SMS · CONNECT');assert.equal(d.getElementById('modeBPair'),null);
  assert.deepEqual(p.errors,[]);
 }finally{await pause(70);p.dom.window.close();}
});

test('Reservation card and reminder alert share one direct request, with waiting list independent',async()=>{
 const shared=fixture(),date=shared.data.app.live.day;
 const guest={name:'Reminder Guest',date,time:'17:45',people:6,phone:'2565550101',status:'scheduled',smsConsent:{phone:'+12565550101',at:NOW-100000}};
 shared.data.app.reservations={r:guest};
 C.addWaiting(shared.data.app.live,{id:'w',name:'Other Guest',phone:'2565550102',people:3,at:NOW},NOW);
 const p=await page(shared);
 try{
  const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();d.querySelector('[data-pane="waiting"]').click();
  const mock=await connectMockSms(p),baseline=shared.commits.length;
  p.w.dispatchEvent(new p.w.Event('focus'));
  d.querySelector('[data-wait-text="w"]').click();
  await waitFor(()=>mock.jobs.length===1,'waiting job');
  const card=[...d.querySelectorAll('[data-mb-key]')].find(n=>n.textContent.includes('45 MINUTES'));
  openReservationTab(p);
  const row=d.querySelector('[data-res-text="r"][data-res-sms="reminder45"]');
  row.click();card.querySelector('button').click();row.click();
  await waitFor(()=>mock.jobs.length===2,'reservation job');
  assert(!d.getElementById('modal').open&&d.querySelector('#reservations.active #reservationList'));assert(!d.getElementById('modeBReplyBody'));
  assert.deepEqual(mock.calls.filter(c=>c.action==='host/send').map(c=>[c.payload.id,c.payload.kind]),[['w','wait'],['r','reminder45']]);
  assert.equal(mock.jobs[1].revision,p.w.ReservationFlow.revision(guest));
  assert.equal(shared.commits.length,baseline);assert.deepEqual(p.errors,[]);
 }finally{await pause(50);p.dom.window.close();}
});

test('lost SMS acknowledgement keeps the bell locked, labels uncertainty and never resends',async()=>{
 const shared=fixture();
 C.addWaiting(shared.data.app.live,{id:'wan',name:'Signal Lost',phone:'2565550102',people:3,at:NOW},NOW);
 const p=await page(shared);
 try{
  const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();d.querySelector('[data-pane="waiting"]').click();
  await connectMockSms(p);const original=p.w.fetch;let sends=0;
  p.w.fetch=async(url,init)=>{if(String(url).endsWith('host/send')){sends++;throw Error('response lost');}return original(url,init);};
  d.querySelector('[data-wait-text="wan"]').click();
  await waitFor(()=>d.getElementById('waitingRows').textContent.includes('CHECK MOTOROLA'),'uncertain job');
  p.w.Date.now=()=>NOW+10000;p.w.dispatchEvent(new p.w.Event('focus'));await pause(40);
  p.w.FZHostApp.connection.status();
  const bell=d.querySelector('[data-wait-text="wan"]');assert(bell.disabled);bell.click();assert.equal(sends,1);
  assert(!d.getElementById('waitingRows').textContent.includes('SMS SENT'));assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

test('SMS replies appear only for matching numbers today, include cancelled and exclude seated reservations',async()=>{
 const shared=fixture(),date=shared.data.app.live.day;
 const guest={name:'Guest',date,time:'19:00',people:6,phone:'2565550101',status:'scheduled',at:NOW-500000};
 shared.data.app.reservations={active:guest,cancel:{...guest,status:'cancelled',name:'Cancelled guest',phone:'2565550102'},done:{...guest,status:'seated',name:'Seated guest'},deleted:{...guest,status:'deleted',statusBeforeDelete:'scheduled'},old:{...guest,date:'2026-10-20'}};
 const p=await page(shared);
 try{
  const d=p.w.document;d.querySelector('[data-entry-role="Front Host"]').click();await connectMockSms(p);
  const msg=(id,record,phone,body,received_at=NOW)=>({id,record_ids:[record],alert_ids:[record],phone,body,received_at,classification:'message'});
  const messages=[msg('ok','active','+12565550101','Correct phone'),msg('cancel','cancel','+12565550102','Cancel question'),msg('seated','done','+12565550101','Ignore seated'),msg('deleted','deleted','+12565550101','Ignore deleted'),msg('changed','active','+12565550103','Ignore previous phone'),msg('old','old','+12565550101','Ignore yesterday'),msg('stale','active','+12565550101','Ignore stale',NOW-86400000)];
  p.w.fetch=async()=>({ok:true,json:async()=>({online:true,messages,jobs:[]})});
  p.w.Date.now=()=>NOW+10000;p.w.dispatchEvent(new p.w.Event('focus'));
  await waitFor(()=>d.querySelectorAll('[data-mb-key^="inbound_"]').length===2,'two eligible SMS replies');
  const stack=d.getElementById('reservationAlertStack');assert.match(stack.textContent,/Correct phone/);assert.match(stack.textContent,/Cancel question/);assert.doesNotMatch(stack.textContent,/Ignore/);
  await shared.firebase.apps[0].database().ref('app/reservations/active').set({...guest,phone:'2565550199'});
  await waitFor(()=>!stack.textContent.includes('Correct phone'),'edited phone no longer matches');
  p.w.FZHostApp.connection.now=()=>NOW+86400000;p.w.dispatchEvent(new p.w.Event('focus'));
  assert.equal(d.querySelectorAll('[data-mb-key^="inbound_"]').length,0);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

// Three reservation SMS stages, using the same offline tablet fixture.
{
const anchor = Date.parse('2026-12-29T21:25:00Z'); // 3:25 PM Huntsville in winter
const minute=60*1000;
const at=remaining=>anchor-remaining*minute;
const phone='+12565550101',arr='15:25',day='2026-12-29';
const manual={name:'Manual Test',date:day,time:arr,people:6,phone:'(256) 555-0101',smsConsent:{phone,at:at(190),source:'host-attested'}};
const web={name:'Web Test',date:day,time:arr,people:7,phone,source:'online',status:'scheduled',online:{contactConsent:{phone,at:at(180)}}};
const keys=['reminderFirst','reminder45','reminder10'];
const names=['First Text','Confirmation Text','Last Text'];
const sendNames=names.map(n=>'SEND '+n.toUpperCase());
const label=button=>button.textContent.trim().replace(/\s+/g,' ').toUpperCase();
async function setup(t,records={manual},remaining=150){
 const shared=fixture(at(remaining));shared.data.app.reservations=clone(records);
 const p=await page(shared,at(remaining)),w=p.w,d=w.document;
 t.after(async()=>{await pause(50);const errors=[...p.errors];w.close();assert.deepEqual(errors,[])});
 const db=shared.firebase.apps[0].database();
 const set=(id,r)=>db.ref('app/reservations/'+id).set(r);
 d.querySelector('[data-entry-role="Front Host"]').click();
 const mock=await connectMockSms(p);openReservationTab(p);
 const row=id=>d.querySelector('[data-res-row="'+id+'"]');
 const sends=()=>mock.calls.filter(call=>call.action==='host/send').map(c=>c.payload);
 const buttons=id=>[...row(id).querySelectorAll('[data-res-sms]')];
 const asserts=(id,active)=>{
  assert.ok(row(id),id+' row expected');
  assert.deepEqual(buttons(id).map(b=>b.dataset.resSms),keys);
  assert.deepEqual(buttons(id).map(b=>b.textContent.trim()),names);
  assert.deepEqual(buttons(id).filter(b=>!b.disabled).map(b=>b.dataset.resSms),active===null?[]:[keys[active]],id+' active stage · '+w.Date.now());
 };
 const alerts=()=>[...d.querySelectorAll('[data-mb-key] button')].filter(b=>sendNames.some(name=>label(b).includes(name)));
 const alertStages=()=>alerts().map(b=>sendNames.findIndex(n=>label(b).includes(n)));
 const tick=async(ms)=>{w.Date.now=()=>ms;w.FZHostApp.connection.now=()=>ms;w.dispatchEvent(new w.Event('focus'));await pause(45)};
 const go=remaining=>tick(at(remaining));
 const floor=()=>{d.querySelector('nav [data-pane="floor"]').click();assert(d.querySelector('#floor.active'))};
 const history=jobs=>{
  const fallback=w.fetch;
  w.fetch=async (url,init)=>String(url).endsWith('/host/history')?{ok:true,json:async()=>({jobs:clone(jobs),messages:[]})}:fallback(url,init);
 };
 return {p,w,d,shared,mock,set,row,buttons,sends,asserts,alerts,alertStages,tick,go,floor,history};
}
test('Row boundaries, all three stage transition alerts, no automatic sends, history remains available',async t=>{
 const {buttons,sends,asserts,alertStages,tick,row}=await setup(t);
 const boundaries=[ [150*minute,0,null],[120*minute+1,0,null],[120*minute,0,0],[90*minute,0,0],[45*minute+1,0,0],[45*minute,1,1],[10*minute+1,1,1],[10*minute,2,2],[1,2,2],[0,null,null],[-1,null,null],[-15*minute,null,null] ];
 for(const [delta,index,alert] of boundaries){
  await tick(anchor-delta);asserts('manual',index);
  assert.deepEqual(alertStages(),alert===null?[]:[alert],'Alerts at remaining ms '+delta);
  buttons('manual').filter(b=>b.disabled).forEach(b=>b.click());
  assert.equal(row('manual').querySelector('[data-res-conversation]').disabled,false);
  assert.equal(sends().length,0);
 }
});
const reopenFixture=(extra={})=>{
 const r={...manual,status:'completed',email:'guest@example.invalid',table:'B2',secondary:['B3'],note:'High chair',
  source:'online',at:at(190),smsRevisionAt:at(180),completedAt:at(25),updatedAt:at(25),partyId:'former-party',
  quotaRelease:{at:at(25),partyId:'former-party',previousStatus:'seated',acknowledgements:0},...extra};
 return {...r,guestReply:{source:'mode-b',revision:require('../dist/reservation-flow.js').revision(r),confirmedAt:at(40)}};
};
test('Reopen Reservation is authenticated Owner/Manager only and keeps the booking and SMS history while enabling Last Text',async t=>{
 const completed=reopenFixture(), cancelled={...completed,status:'cancelled'}, scheduled={...completed,status:'scheduled'}, seated={...completed,status:'seated'};
 const elapsed={...completed,time:'15:00'}; // Still listed, but already past the booking time at 3:16 PM.
 const {p,w,d,shared,mock,row,asserts,sends,history}=await setup(t,{manual:completed,cancelled,scheduled,seated,elapsed},9);
 const button=(id='manual')=>row(id)?.querySelector('[data-res-reopen]');
 assert(!button());asserts('manual',null);
 await enterLogRole(p,'Manager');openReservationTab(p);assert(button());assert(!button().disabled);
 for(const id of ['cancelled','scheduled','seated','elapsed'])assert(!button(id)||button(id).disabled,id+' may not be reopened');
 const originalButton=button();const beforeCancel=JSON.stringify(shared.data.app.reservations);let confirmation=0;
 w.confirm=()=>{confirmation++;return false;};button().click();await pause(40);
 assert.equal(confirmation,1);assert.equal(JSON.stringify(shared.data.app.reservations),beforeCancel);
 // A stale privileged action must be rejected after the device changes roles.
 d.getElementById('role').value='Front Host';d.getElementById('role').dispatchEvent(new w.Event('change'));openReservationTab(p);
 confirmation=0;w.confirm=()=>{confirmation++;return true;};originalButton.click();await pause(40);
 assert(!button());assert.equal(confirmation,0);assert.equal(JSON.stringify(shared.data.app.reservations),beforeCancel);
 await enterLogRole(p,'Owner');openReservationTab(p);assert(button());asserts('manual',null);
 const revision=w.ReservationFlow.revision(completed);
 const prior={id:'c'.repeat(64),record_id:'manual',kind:'reminder45',revision,status:'sent',created_at:at(45),updated_at:at(44),at:at(44)};
 mock.jobs.push(prior);
 history([prior]);
 const before=clone(shared.data.app.reservations);const live=JSON.stringify(shared.data.app.live),commits=shared.commits.length;
 const archive=JSON.stringify(shared.data.app.reservationLogDays);
 confirmation=0;w.confirm=message=>{confirmation++;assert.match(message,/reopen/i);return true;};
 button().click();
 await waitFor(()=>shared.data.app.reservations.manual.status==='scheduled','Reopen Reservation saved');
 await waitFor(()=>row('manual')?.querySelector('.reservation-reply-status')?.textContent==='CONFIRMED','restored confirmed guest');
 const after=shared.data.app.reservations.manual;
 assert.equal(confirmation,1);assert.equal(shared.commits.length,commits+1);assert.deepEqual(Object.keys(shared.data.app.reservations),Object.keys(before));
 for(const field of ['date','time','name','people','phone','email','table','secondary','note','source','at','smsConsent','smsRevisionAt','guestReply'])assert.deepEqual(after[field],completed[field],field);
 for(const [id,r] of Object.entries(before))if(id!=='manual')assert.deepEqual(shared.data.app.reservations[id],r,id);
 assert.equal(w.ReservationFlow.revision(after),revision);
 for(const field of ['partyId','quotaRelease','seatedAt','completedAt','doneAt'])assert.equal(after[field],undefined,field+' cleared on reopen');
 assert.equal(after.reopenedAt,at(9));assert(after.reopenedPartyIds.includes('former-party'));
 assert(!button());asserts('manual',2);assert.equal(sends().length,0);
 assert.equal(JSON.stringify(shared.data.app.live),live);assert.equal(JSON.stringify(shared.data.app.reservationLogDays),archive);
 const jobs=w.ReservationLog.groupJobs([prior],at(9));
 const logged=w.ReservationLog.records(shared.data.app.reservations,{},jobs,at(9)).find(item=>item.id==='manual');
 assert(logged);assert.equal(logged.row.sms,1);assert.match(logged.row.timeline,/Confirmation Text/);assert.match(logged.row.status,/Confirmed/);
 row('manual').querySelector('[data-res-conversation]').click();
 await waitFor(()=>d.getElementById('modeBHistory')?.textContent.includes('Confirmation Text'),'same SMS history after Reopen');
 assert.equal(sends().length,0);assert.equal(JSON.stringify(shared.data.app.live),live);
 d.getElementById('modeBBack').click();asserts('manual',2);assert.equal(shared.commits.length,commits+1);
});
test('Authenticated Manager can reopen a future completed booking without seating or sending an SMS',async t=>{
 const completed=reopenFixture();
 const {p,w,shared,row,asserts,sends}=await setup(t,{manual:completed},9);
 await enterLogRole(p,'Manager');openReservationTab(p);
 const live=JSON.stringify(shared.data.app.live),commits=shared.commits.length;
 let confirmations=0;w.confirm=()=>{confirmations++;return true;};
 row('manual').querySelector('[data-res-reopen]').click();
 await waitFor(()=>shared.data.app.reservations.manual.status==='scheduled','Manager reopens reservation');
 await waitFor(()=>row('manual')?.querySelector('.reservation-reply-status')?.textContent==='CONFIRMED','Manager preserves confirmation');
 assert.equal(confirmations,1);asserts('manual',2);assert.equal(sends().length,0);assert.equal(shared.commits.length,commits+1);
 assert.equal(JSON.stringify(shared.data.app.live),live);
});
test('Reopen Reservation rejects stale booking, revoked access, expired booking and a concurrently linked party without writes',async t=>{
 const completed=reopenFixture();
 const {p,w,d,shared,set,row,sends}=await setup(t,{manual:completed},9);
 await enterLogRole(p,'Manager');openReservationTab(p);
 const btn=()=>row('manual')?.querySelector('[data-res-reopen]');
 const db=shared.firebase.apps[0].database();
 const clickAndWait=async()=>{const action=btn();assert(action&&!action.disabled,'Reopen enabled');action.click();await pause(100);};
 const baseline=()=>({commits:shared.commits.length,data:JSON.stringify(shared.data.app.reservations),live:JSON.stringify(shared.data.app.live)});
 const unchanged=before=>{assert.equal(shared.commits.length,before.commits);assert.equal(JSON.stringify(shared.data.app.reservations),before.data);assert.equal(JSON.stringify(shared.data.app.live),before.live);assert.equal(sends().length,0);};
 let before=baseline();
 w.confirm=()=>{void set('manual',{...completed,note:'Other device update',updatedAt:at(9)});return true;};
 await clickAndWait();
 assert.equal(shared.data.app.reservations.manual.status,'completed');
 assert.equal(shared.data.app.reservations.manual.note,'Other device update');
 assert.equal(shared.commits.length,before.commits);assert.equal(JSON.stringify(shared.data.app.live),before.live);assert.equal(sends().length,0);
 await set('manual',completed);await waitFor(()=>row('manual')?.textContent.includes('High chair'),'reset original detail');
 before=baseline();
 w.confirm=()=>{d.getElementById('logout').click();return true;};
 await clickAndWait();unchanged(before);
 await enterLogRole(p,'Manager');openReservationTab(p);
 before=baseline();
 w.confirm=()=>{w.Date.now=()=>anchor;w.FZHostApp.connection.now=()=>anchor;return true;};
 await clickAndWait();unchanged(before);
 w.dispatchEvent(new w.Event('focus'));await pause(30);
 assert(!btn()||btn().disabled,'Expired booking must not be reopenable');
 w.Date.now=()=>at(9);w.FZHostApp.connection.now=()=>at(9);w.dispatchEvent(new w.Event('focus'));
 await waitFor(()=>btn()&&!btn().disabled,'booking time reset for concurrency fixture');
 // Seat an unrelated party, then deliberately link it to the completed reservation during confirmation.
 await w.FZHostApp.send('SEAT',{table:'B2',rowId:'aj',people:6,secondary:[]});
 await waitFor(()=>shared.data.app.floorRotation?.revision===shared.data.app.live.revision,'legitimate seating mirror settled before rejection baseline');
 const partyId=shared.data.app.live.tables.B2.partyId;
 assert(partyId);const live=clone(shared.data.app.live);
 live.parties[partyId].reservationId='manual';
 before=baseline();
 w.confirm=()=>{void db.ref('app/live').set(live);return true;};
 await clickAndWait();
 assert.equal(shared.data.app.reservations.manual.status,'completed');assert.equal(JSON.stringify(shared.data.app.reservations),before.data);assert.equal(JSON.stringify(shared.data.app.live),JSON.stringify(live));
 assert.equal(shared.commits.length,before.commits,JSON.stringify(shared.commits));assert.equal(sends().length,0);
});
for(const release of ['ready','delete']){
 test('Reopen Reservation blocks old '+(release==='ready'?'RESTORE_READY':'UNDO')+' while new seating and unrelated Undo work',async t=>{
  const scheduled={...manual,status:'scheduled'};
  const {p,w,shared,row,sends}=await setup(t,{manual:scheduled},9);
  const V=w.FZHostApp,db=shared.firebase.apps[0].database();
  await V.send('SEAT',{table:'B2',rowId:'aj',people:6,secondary:[],reservationId:'manual'});
  const oldId=shared.data.app.live.tables.B2.partyId;assert(oldId);
  assert.equal(shared.data.app.reservations.manual.status,'seated');
  const released=release==='ready'?await V.send('STATUS',{table:'B2',status:'ready',partyId:oldId}):await V.send('DELETE',{table:'B2',partyId:oldId});
  assert.equal(shared.data.app.live.tables.B2.status,'ready');assert.equal(shared.data.app.reservations.manual.status,'completed');
  await enterLogRole(p,'Manager');openReservationTab(p);w.confirm=()=>true;row('manual').querySelector('[data-res-reopen]').click();
  await waitFor(()=>shared.data.app.reservations.manual.status==='scheduled','accidentally completed booking reopened');
  assert(shared.data.app.reservations.manual.reopenedPartyIds.includes(oldId));
  const oldAction=()=>release==='ready'?V.send('RESTORE_READY',{rowId:'aj',entryId:oldId}):V.send('UNDO',{undoId:released.id});
  const rejectWithoutMutation=async()=>{
   const before=JSON.stringify(shared.data.app),commits=shared.commits.length;
   await assert.rejects(oldAction(),/reservation|reopen/i);
   assert.equal(JSON.stringify(shared.data.app),before);assert.equal(shared.commits.length,commits);assert.equal(sends().length,0);
  };
  await rejectWithoutMutation();
  // Legacy rotation and Undo entries may omit the reservationId; the reopened
  // party marker must still route the old command through the atomic guard.
  const legacy=clone(shared.data.app.live);
  if(release==='ready')delete legacy.shifts.PM.rows.find(r=>r.id==='aj').entries.find(e=>e.id===oldId).reservationId;
  else{
   delete legacy.undo[released.id].party.reservationId;delete legacy.undo[released.id].entry.reservationId;
  }
  legacy.revision++;await db.ref('app/live').set(legacy);await waitFor(()=>V.state.revision===legacy.revision,'legacy Floor entry synced');
  await rejectWithoutMutation();
  // A new intentional reservation seating must not be blocked by the marker.
  await V.send('SEAT',{table:'B2',rowId:'aj',people:6,secondary:[],reservationId:'manual',confirmedRiskIds:[oldId]});
  const newId=shared.data.app.live.tables.B2.partyId;
  assert(newId&&newId!==oldId);assert.equal(shared.data.app.reservations.manual.status,'seated');assert.equal(shared.data.app.reservations.manual.partyId,newId);
  assert(shared.data.app.reservations.manual.reopenedPartyIds.includes(oldId));assert.equal(sends().length,0);
  // Unrelated table/party Undo continues to operate normally.
  await V.send('SEAT',{table:'B3',rowId:'aj',people:2,secondary:[],confirmedRiskIds:[newId,oldId]});
  const unrelated=shared.data.app.live.tables.B3.partyId;
  const deletion=await V.send('DELETE',{table:'B3',partyId:unrelated});
  await V.send('UNDO',{undoId:deletion.id});assert.equal(shared.data.app.live.tables.B3.partyId,unrelated);
  assert.equal(shared.data.app.reservations.manual.partyId,newId);assert.equal(sends().length,0);
 });
}
test('Reservation auto-hide is a read-only one-hour cutoff with confirmed Last Text, operational filters and log history intact',async t=>{
 const historyGuest={...manual,name:'Prior date guest',date:'2026-12-28'};
 const future={...web,name:'Later guest',time:'19:00'};
 const {w,d,shared,set,row,asserts,tick,go,sends,alertStages}=await setup(t,{manual,future,historyGuest});
 await go(45);asserts('manual',1);assert(alertStages().includes(1));
 const confirmed={...manual,status:'scheduled',guestReply:{source:'mode-b',revision:w.ReservationFlow.revision(manual),confirmedAt:at(44)}};
 await set('manual',confirmed);await waitFor(()=>row('manual')?.querySelector('.reservation-reply-status')?.textContent==='CONFIRMED','guest confirmed');
 assert.equal(row('manual').querySelector('[data-res-done]'),null);assert(row('manual').querySelector('[data-res-delete]'));
 await go(10);asserts('manual',2);assert(alertStages().includes(2));
 const data=JSON.stringify(shared.data.app.reservations),live=JSON.stringify(shared.data.app.live),commits=shared.commits.length;
 const cutoff=anchor+60*minute;
 await tick(cutoff-1);asserts('manual',null);assert(row('future'));assert(!row('historyGuest'));
 await tick(cutoff);assert.equal(row('manual'),null);assert(row('future'));
 for(const id of ['onReservationDate','reservationsFromDate','upcomingReservations']){
  d.getElementById('resDate').value=day;d.getElementById(id).click();
  assert.equal(row('manual'),null,id);assert(row('future'));assert(!row('historyGuest'));
 }
 d.getElementById('resDate').value='2026-12-28';d.getElementById('onReservationDate').click();assert(row('historyGuest'));assert(!row('manual'));
 d.getElementById('reservationsFromDate').click();assert(row('historyGuest'));assert.equal(row('manual'),null);assert(row('future'));
 const jobs=w.ReservationLog.groupJobs([{id:'prior-text',record_id:'manual',kind:'reminder45',at:at(45),status:'sent'},{id:'last-text',record_id:'manual',kind:'reminder10',at:at(10),status:'delivered'}],cutoff);
 const logged=w.ReservationLog.records(shared.data.app.reservations,{},jobs,cutoff).find(r=>r.id==='manual');
 assert(logged);assert.equal(logged.row.sms,2);assert.match(logged.row.timeline,/Confirmation Text/);assert.match(logged.row.timeline,/Last Text/);assert.match(logged.row.status,/Confirmed/);
 assert.equal(JSON.stringify(shared.data.app.reservations),data);assert.equal(JSON.stringify(shared.data.app.live),live);assert.equal(shared.commits.length,commits);assert.equal(sends().length,0);
});
test('Reservation row auto-hide expires on its timer while preserving draft edits until cancel',async t=>{
 const {w,d,shared,row,tick}=await setup(t,{manual,web});
 const cutoff=anchor+60*minute;
 await tick(cutoff-1500);
 row('manual').querySelector('[data-res-edit]').click();const input=row('manual').querySelector('[data-res-field=name]');
 input.value='Draft at expiry';input.focus();
 const data=JSON.stringify(shared.data.app.reservations),live=JSON.stringify(shared.data.app.live),commits=shared.commits.length;
 const start=Date.now();const now=cutoff-1100;
 w.Date.now=()=>now+Date.now()-start;w.FZHostApp.connection.now=()=>w.Date.now();
 w.dispatchEvent(new w.Event('focus'));
 assert(row('web'));
 await waitFor(()=>!row('web'),'automatically hide expired nonediting reservation',5000);
 assert(row('manual'));assert(row('manual').classList.contains('editing'));assert.equal(input.value,'Draft at expiry');assert.equal(d.activeElement,input);
 row('manual').querySelector('[data-res-cancel]').click();assert.equal(row('manual'),null);
 assert.equal(JSON.stringify(shared.data.app.reservations),data);assert.equal(JSON.stringify(shared.data.app.live),live);assert.equal(shared.commits.length,commits);
});
test('Online and phone use equal windows and require valid consent, current date, active booking and valid phone',async t=>{
 const records={manual,web,noPhone:{...manual,phone:''},noConsent:{...manual,smsConsent:null},wrongPhone:{...manual,phone:'2565550102'},future:{...manual,date:'2026-12-30'},cancelled:{...manual,status:'cancelled'},seated:{...web,status:'seated'}};
 const {go,asserts,alertStages,sends}=await setup(t,records,90);
 for(const [remaining,index] of [[90,0],[45,1],[10,2],[0,null]]){
  await go(remaining);
  for(const id of Object.keys(records))asserts(id,['manual','web'].includes(id)?index:null);
  assert.deepEqual(alertStages(),index===null?[]:[index,index]);assert.equal(sends().length,0);
 }
});
test('Three direct actions from Floor, repeated taps, expected booking revision, no dialog or navigation',async t=>{
 const {floor,d,w,sends,go,alerts,alertStages,shared}=await setup(t,{web});
 floor();
 for(const [remaining,index] of [[120,0],[45,1],[10,2]]){
  await go(remaining);assert.deepEqual(alertStages(),[index]);
  await pause(120);const n=shared.commits.length;const live=JSON.stringify(shared.data.app.live);const b=alerts()[0];assert.equal(b.disabled,false);b.click();b.click();
  await waitFor(()=>sends().length===index+1,'expected direct '+keys[index]);
  await pause(50);assert.equal(sends().length,index+1);
  assert.equal(sends()[index].kind,keys[index]);assert.equal(sends()[index].id,'web');
  assert.equal(sends()[index].expectedRevision,w.ReservationFlow.revision(web));
  assert(d.querySelector('#floor.active'));assert(!d.getElementById('modal').open);
  assert.deepEqual(alertStages(),[]);assert.equal(shared.commits.length,n);assert.equal(JSON.stringify(shared.data.app.live),live);
 }
});
test('Stale controls cannot send after changing windows or editing a reservation; manual booking at 90 minutes gets the first alert immediately',async t=>{
 const {d,alerts,buttons,set,sends,asserts,go,alertStages}=await setup(t,{manual},90);
 assert.deepEqual(alertStages(),[0]);asserts('manual',0);
 const original=alerts()[0],originalRowButton=buttons('manual')[0];
 await set('manual',{...manual,name:'Changed Test',time:'14:40',smsRevisionAt:at(90)});await pause(50);
 asserts('manual',1);assert.deepEqual(alertStages(),[1]);
 original.click();originalRowButton.click();assert(!d.getElementById('modal').open);assert.equal(sends().length,0);
 const nowStale=alerts()[0],staleRow=buttons('manual')[1];
 await go(55);asserts('manual',2);assert.deepEqual(alertStages(),[2]);
 nowStale.click();staleRow.click();assert.equal(sends().length,0);
 const last=alerts()[0];await set('manual',{...manual,status:'cancelled'});await pause(50);asserts('manual',null);assert.deepEqual(alertStages(),[]);
 last.click();assert.equal(sends().length,0);
});
test('First Text preview on row, window transitions during preview block late sends',async t=>{
 const {buttons,d,go,sends}=await setup(t,{manual},90);
 buttons('manual')[0].click();assert(d.getElementById('modal').open);
 const message=d.getElementById('modeBReplyBody');assert.match(message.value,/Manual Test/);
 const send=d.getElementById('modeBReplySend');
 await go(45);send.click();await pause(40);assert.deepEqual(sends(),[]);
});
test('Compact historical timestamps including a duplicate First Text, previous reply-format template, sent and delivered',async t=>{
 const {history,d,w,row}=await setup(t,{manual},0);
 const statuses=['sent','delivered','sent','delivered'];
 const kinds=['reply',...keys];const times=['13:00','13:30','14:30','15:15'];
 const rows=times.map((tm,i)=>{
  const updated_at=C.reservationTime(day,tm);
  return {id:'row-'+i,kind:kinds[i],record_id:'manual',first_text:i===0,status:statuses[i],created_at:updated_at-60000,updated_at,body:i===0?w.ReservationFlow.reminderText(manual):'LONG MESSAGE MUST STAY HIDDEN'};
 });
 history(rows.reverse());row('manual').querySelector('[data-res-conversation]').click();
 const box=d.getElementById('modeBHistory');
 await waitFor(()=>box.querySelectorAll('.sms-history-entry').length>=4,'four compact rows '+box.textContent,1200);
 const lines=[...box.querySelectorAll('.sms-history-entry')].map(el=>[...el.childNodes].map(n=>n.textContent).join(' ').replace(/\s+/g,' ').trim());
 assert.deepEqual(lines,['1:00 PM First Text','1:30 PM First Text','2:30 PM Confirmation Text','3:15 PM Last Text'].map(s=>s.replace(/^(\d:\d\d PM) (.*)$/, '29 December 2026, $1 (Huntsville Time) $2 sent')));
 assert.doesNotMatch(box.textContent,/LONG MESSAGE|Hi Manual Test/);
 assert.ok(d.getElementById('modeBReply'));assert.ok(d.getElementById('modeBBack'));assert.equal(d.querySelector('#modeBManualConfirm,#modeBManualNearby'),null);
});
test('Live 90-minute phone reservation triggers a single alert, without disturbing an open new-booking draft',async t=>{
 const {d,set,sends,go,alerts,alertStages,asserts}=await setup(t,{},90);
 d.getElementById('addReservation').click();d.getElementById('resName').value='Unrelated draft';
 await set('newCaller',manual);await pause(50);assert.deepEqual(alertStages(),[0]);asserts('newCaller',0);
 for(let i=0;i<3;i++)await go(90);
 assert.deepEqual(alertStages(),[0]);assert.equal(sends().length,0);assert.equal(d.getElementById('resName').value,'Unrelated draft');
 const old=alerts()[0];await set('newCaller',null);await pause(35);
 assert.deepEqual(alertStages(),[]);old.click();assert.equal(sends().length,0);assert.equal(d.getElementById('resName').value,'Unrelated draft');
});
test('History never labels queued, uncertain or failed sends as sent',async t=>{
 const {d,history,row}=await setup(t,{manual},0);
 const records=['queued','claimed','failed','uncertain','expired','cancelled'].map((status,i)=>({
  id:'reminder'+i,record_id:'manual',kind:keys[i%3],body:'LONG MESSAGE MUST STAY HIDDEN',created_at:at(80-i*5),updated_at:at(79-i*5),status
 }));
 history(records);row('manual').querySelector('[data-res-conversation]').click();await pause(65);
 const box=d.getElementById('modeBHistory');
 assert.doesNotMatch(box.textContent,/LONG MESSAGE|Text sent/i);
 assert.ok(box.textContent.trim().length>0);
});
test('Legacy First Text sent from another tablet suppresses the first alert without suppressing Confirmation Text',async t=>{
 const {mock,w,alerts,go,asserts,alertStages}=await setup(t,{manual},150);
 mock.jobs.push({id:'legacy',record_id:'manual',kind:'reply',first_text:true,status:'sent',created_at:at(140),updated_at:at(139),revision:w.ReservationFlow.revision(manual)});
 await go(120);assert.deepEqual(alertStages(),[]);
 await go(90);assert.deepEqual(alertStages(),[]);
 await go(45);assert.deepEqual(alertStages(),[1]);asserts('manual',1);
});
test('Deliberate second First Text is explicitly identified, double-taps yield only one repeat',async t=>{
 const {mock,w,d,buttons,go,sends}=await setup(t,{manual},150);
 const prior='e'.repeat(64);mock.jobs.push({id:prior,record_id:'manual',kind:'reminderFirst',status:'delivered',created_at:at(140),updated_at:at(139),revision:w.ReservationFlow.revision(manual)});
 await go(90);buttons('manual')[0].click();
 const b=d.getElementById('modeBReplySend');assert.match(b.textContent,/AGAIN/);
 b.click();b.click();await pause(80);
 assert.equal(sends().length,1);assert.equal(sends()[0].kind,'reminderFirst');assert.equal(sends()[0].repeatOf,prior);
});
test('Not Now dismisses one stage, preserving row and next alert',async t=>{
 const {d,go,alerts,alertStages,asserts,sends}=await setup(t,{manual},120);
 const b=alerts()[0].closest('[data-mb-key]');
 const later=[...b.querySelectorAll('button')].find(x=>x.textContent==='NOT NOW');
 assert(later);later.click();
 await go(90);asserts('manual',0);assert.deepEqual(alertStages(),[]);
 await go(45);asserts('manual',1);assert.deepEqual(alertStages(),[1]);
 assert.equal(sends().length,0);
});
test('Alerts and row buttons update via timers without any focus event, remote change or click at the boundary',async t=>{
 const {w,asserts,sends,alertStages}=await setup(t,{manual},150);
 for(const [remaining,index] of [[120,0],[45,1],[10,2],[0,null]]){
  const start=Date.now();const now=at(remaining)-180;
  w.Date.now=()=>now+Date.now()-start;
  w.FZHostApp.connection.now=()=>w.Date.now();
  w.dispatchEvent(new w.Event('focus'));
  await waitFor(()=>JSON.stringify(alertStages())===JSON.stringify(index===null?[]:[index]),'automatic stage transition');
  asserts('manual',index);assert.deepEqual(alertStages(),index===null?[]:[index]);
 }
 assert.equal(sends().length,0);
});

}

test('Automatic guest replies set CONFIRMED and NEARBY, preserving conversation and back navigation',async t=>{
 const r={name:'Guest',date:'2026-10-21',time:'17:45',people:6,phone:'+12565550101',smsConsent:{at:NOW-10000,phone:'+12565550101'}};
 const shared=fixture();shared.data.app.reservations={party:r};
 const p=await page(shared);t.after(()=>p.dom.window.close());
 const w=p.w,d=w.document;
 d.querySelector('[data-entry-role="Front Host"]').click();
 await connectMockSms(p);openReservationTab(p);
 const status=()=>d.querySelector('[data-res-row="party"] .reservation-reply-status').textContent;
 const ref=shared.firebase.apps[0].database().ref('app/reservations/party');
 const response={source:'mode-b',revision:w.ReservationFlow.revision(r),confirmedAt:NOW};
 assert.equal(status(),'Awaiting confirmation');
 await ref.set({...r,guestReply:response});
 await waitFor(()=>status()==='CONFIRMED','confirmed guest status');
 await ref.set({...r,guestReply:{...response,nearbyAt:NOW+1}});
 await waitFor(()=>status()==='NEARBY','nearby guest status');
 const fetch=w.fetch;
 w.fetch=async(url,init)=>String(url).endsWith('/host/history')?{ok:true,json:async()=>({jobs:[],messages:[{record_ids:['party'],received_at:NOW,body:'NEARBY'}]})}:fetch(url,init);
 d.querySelector('[data-res-conversation="party"]').click();
 await waitFor(()=>d.querySelector('#modeBHistory details'),'inbound conversation');
 const details=d.querySelector('#modeBHistory details');details.querySelector('summary').click();
 assert.match(details.textContent,/NEARBY/);
 assert.equal(d.querySelector('#modeBManualConfirm,#modeBManualNearby'),null);
 d.getElementById('modeBBack').click();assert(!d.getElementById('modal').open);
 assert.equal(status(),'NEARBY');assert.deepEqual(p.errors,[]);
});

test('Owner Reservation Log counts sent jobs by reservation, filters PDF and expires at 4 AM',async t=>{
 const shared=fixture(),today=C.dayAt(NOW),first=C.historyStart(NOW);
 const guest={name:'Log Guest <tag>',people:6,date:today,time:'13:00',phone:'(256) 555-0101',email:'guest@example.invalid',table:'B2',secondary:['B3'],note:'High chair',at:NOW-86400000,status:'completed',completedAt:NOW-50000,source:'online'};
 shared.data.app.reservations={same:guest,other:{...guest,name:'Same Phone',source:'',status:'cancelled',cancelledAt:NOW-5000},first:{...guest,name:'Earliest',date:first},old:{...guest,name:'Expired',date:C.historyStart(NOW-86400000)},later:{...guest,name:'Upcoming',date:C.dayAt(NOW+86400000),status:'scheduled'}};
 const p=await page(shared);t.after(()=>p.dom.window.close());
 const w=p.w,d=w.document,$=id=>d.getElementById(id);
 await enterLogRole(p,'Owner');openReservationTab(p);await connectMockSms(p);
 const send=(id,kind,record_id='same')=>({id,kind,at:NOW-60000*(90-id),record_id});
 const jobs=[send(1,'reminderFirst'),send(1,'reminderFirst'),send(2,'reminderFirst'),send(3,'reminder45'),send(4,'reminder10'),send(5,'reply','other'),send(6,'wait'),{...send(7,'reply'),status:'failed'}];
 const oldFetch=w.fetch;
 w.fetch=async(url,init)=>String(url).endsWith('/host/reservation-log')?{ok:true,json:async()=>({jobs})}:oldFetch(url,init);
 const log=$('reservationLogButton');assert.equal(log.hidden,false);log.click();
 await waitFor(()=>$('rlSummary')?.textContent.includes('5 SMS sent'),'5 sent texts from two reservations');
 const all=()=>$('rlRows').textContent;
 assert.match($('rlSummary').textContent,/3 reservations/);assert.equal($('rlDate').options.length,15);
 for(const s of ['Log Guest <tag>','guest@example.invalid','6 guests','B2 + B3','High chair','4 SMS sent','Confirmation Text','Last Text','Host reply','Cancelled','Completed','Earliest','0 SMS sent'])assert(all().includes(s),s);
 assert.equal($('rlRows').querySelector('tag'),null);assert.doesNotMatch(all(),/Expired|Upcoming/);
 $('rlDate').value=today;$('rlDate').dispatchEvent(new w.Event('change'));
 assert.match($('rlSummary').textContent,/2 reservations/);
 $('rlSearch').value='log guest';$('rlSearch').dispatchEvent(new w.Event('input'));
 assert.match($('rlSummary').textContent,/1 reservation · 4 SMS sent/);assert(!all().includes('Same Phone'));
 let exported;w.HistoryPdf.download=report=>{exported=report;};$('rlPdf').click();
 assert.equal(exported.kind,'reservations');assert.equal(exported.rows.length,1);
 const r=exported.rows[0];assert.equal(r.sms,4);assert.equal(r.timeline.match(/First Text/g).length,2);
 assert.match(r.appointment,/21 Oct 2026\n1:00 PM/);assert.match(r.contact,/555-0101/);
 $('rlSearch').value='256555';$('rlSearch').dispatchEvent(new w.Event('input'));assert.match($('rlSummary').textContent,/2 reservations/);
 $('rlSearch').value='';$('rlDate').value='';$('rlDate').dispatchEvent(new w.Event('change'));
 const next=C.reservationTime(C.dayAt(NOW+86400000),'04:00');
 w.FZHostApp.connection.now=()=>next-1;$('rlSearch').dispatchEvent(new w.Event('input'));assert(all().includes('Earliest'));
 w.FZHostApp.connection.now=()=>next;$('rlSearch').dispatchEvent(new w.Event('input'));
 await waitFor(()=>!all().includes('Earliest')&&all().includes('Upcoming'),'4 AM rollover');
 $('logout').click();assert.equal($('reservationLog'),null);log.click();assert.equal($('reservationLog'),null);
 assert.deepEqual(p.errors,[]);
});

test('Reservation Log is Owner only and shows missing SMS separately from zero',async t=>{
 const shared=fixture();shared.data.app.reservations={r:{name:'No connection',people:8,date:C.dayAt(NOW),time:'13:00',status:'seated'}};
 const p=await page(shared);t.after(()=>p.dom.window.close());const w=p.w,d=w.document,$=id=>d.getElementById(id);
 d.querySelector('[data-entry-role="Front Host"]').click();openReservationTab(p);
 assert($('reservationLogButton').hidden);$('reservationLogButton').click();assert(!$('reservationLog'));
 await enterLogRole(p,'Owner');openReservationTab(p);$('reservationLogButton').click();
 await waitFor(()=>$('rlRows')?.textContent.includes('SMS unavailable'),'missing SMS');assert(!d.getElementById('rlRows').textContent.includes('0 SMS'));
 assert(!$('rlWarning').hidden);assert.deepEqual(p.errors,[]);
});

test('Reservation Log deleted summary omits contact, expires after 14 days, and Undo removes summary',async t=>{
 const shared=fixture(),day=C.dayAt(NOW);
 const guest={name:'Review deletion',date:day,time:'20:00',people:7,phone:'2565550101',email:'private@example.invalid',note:'PRIVATE',smsConsent:{at:NOW,phone:'2565550101'},at:NOW-3000};
 shared.data.app.reservations={r:guest};
 const p=await page(shared);t.after(()=>p.dom.window.close());const w=p.w,d=w.document;
 d.querySelector('[data-entry-role="Front Host"]').click();openReservationTab(p);
 d.querySelector('[data-res-delete="r"]').click();await waitFor(()=>shared.data.app.reservations.r.status==='deleted','deleted reservation');
 const archive=shared.data.app.reservationLogDays;assert.equal(archive[day].r.name,guest.name);
 assert.doesNotMatch(JSON.stringify(archive),/256555|private@|PRIVATE|smsConsent/);
 const rows=now=>w.ReservationLog.records({},archive,new Map(),now);
 assert.equal(rows(NOW+13*86400000).length,1);assert.equal(rows(NOW+14*86400000).length,0);
 assert.equal(rows(NOW+4*86400000)[0].row.contact,'Contact removed');
 d.getElementById('undoReservationDelete').click();d.querySelector('[data-res-restore="r"]').click();
 await waitFor(()=>shared.data.app.reservations.r.status==='scheduled','restored reservation');
 assert(!shared.data.app.reservationLogDays?.[day]?.r);assert.equal(shared.data.app.reservations.r.phone,guest.phone);assert.deepEqual(p.errors,[]);
});

test('Host reservation form shows New Year hours for new and edited bookings and restores normal bounds',async t=>{
 const shared=fixture();shared.data.app.reservations={r:{name:'Hours',date:'2027-01-01',time:'19:45',people:8}};
 const p=await page(shared);t.after(()=>p.dom.window.close());const w=p.w,d=w.document,$=id=>d.getElementById(id);
 d.querySelector('[data-entry-role="Front Host"]').click();openReservationTab(p);$('addReservation').click();
 for(const [day,min,max,close] of [['2026-12-31','11:00','18:45','8 PM'],['2027-01-01','12:00','19:45','9 PM'],['2027-01-02','','','']]){
  $('resNewDate').value=day;$('resNewDate').dispatchEvent(new w.Event('change'));
  assert.equal($('resTime').min,min);assert.equal($('resTime').max,max);assert.equal($('resNewHours').hidden,!max);
  assert($('resNewHours').textContent.includes(close));
 }
 $('cancelNewReservation').click();d.querySelector('[data-res-edit="r"]').click();
 assert.equal(d.querySelector('[data-res-field="time"]').min,'12:00');assert.equal(d.querySelector('[data-res-field="time"]').max,'19:45');assert.match(d.querySelector('[data-edit-hours]').textContent,/7:45 PM/);assert.deepEqual(p.errors,[]);
});
