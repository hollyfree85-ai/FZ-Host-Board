'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {JSDOM,VirtualConsole}=require('jsdom');
const source=readFileSync(require.resolve('../dist/mode-b-client.js'),'utf8');
const device={id:'3545da94-cda2-4dba-8acb-69190cd591a3',name:'Front desk',key:'H-'+('D'.repeat(32))};
const grant='M-'+('G'.repeat(24)),legacy='X'.repeat(24);
const turn=()=>new Promise(resolve=>setImmediate(resolve));
async function until(predicate,label){
 for(let i=0;i<100;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,5));}
 assert.fail('Did not observe '+label);
}
function profile(initial=null){
 return {record:initial,saves:[],clears:[],
  async read(){return structuredClone(this.record);},
  async save(value){this.saves.push(structuredClone(value));this.record=structuredClone(value);return this.record;},
  async clear(id){this.clears.push(id);if(this.record?.id!==id)return false;this.record=null;return true;}
 };
}
function browser(t,storage,{manager=false,entered=true}={}){
 const errors=[],calls=[],notices=[],vc=new VirtualConsole();
 vc.on('jsdomError',e=>errors.push(e.message));
 const dom=new JSDOM('<button data-sms-connect></button><button data-sms-connect></button><dialog id="modal"><div id="modalBody"></div></dialog>',{
  url:'https://tablet.invalid/FZ-Host-Board/',runScripts:'outside-only',virtualConsole:vc
 });
 const w=dom.window,d=w.document,by=name=>d.getElementById(name);
 const modal=by('modal');
 modal.close=()=>{modal.open=false;modal.dispatchEvent(new w.Event('close'));};
 const state={entered,manager,revoked:false,offline:false,hold:null};
 const owner={
  connection:{now:()=>Date.now(),connected:true},reservations:{},
  isEntered:()=>state.entered,isManager:()=>state.manager,getRole:()=>state.manager?'Manager':'Front Host',
  toast:text=>notices.push(text),positionReservationAlerts(){},onModeBUpdate(){},
  openDialog(title,html){by('modalBody').innerHTML=html;modal.open=true;},
  closeDialog(){modal.close();}
 };
 w.FZSmsDeviceStore=storage;
 w.AbortSignal=AbortSignal;
 // All calls stay inside this fixture. A send, pairing attempt, or unrelated
 // endpoint is a failure even if the client catches the rejected fetch.
 w.fetch=async(url,opts)=>{
  const action=String(url).split('/api/mode-b/')[1],authorization=new Headers(opts.headers).get('authorization');
  calls.push({action,authorization,body:JSON.parse(opts.body),method:opts.method});
  if(state.offline)throw new Error('Offline test');
  const result=(value,status=200)=>({status,ok:status===200,json:async()=>value});
  if(action==='host/activate'&&authorization==='Bearer '+grant){
   if(state.hold)await state.hold;
   return result({id:device.id,token:device.key,name:device.name,createdAt:Date.now()});
  }
  if(action==='host/state'&&!state.revoked){
   const data={online:true,jobs:[],messages:[]};
   if(authorization==='Bearer '+device.key)return result({...data,device:{id:device.id,name:device.name}});
   if(authorization==='Bearer '+legacy)return result(data);
  }
  return result({error:'Unauthorized'},401);
 };
 w.eval(source);
 const client=new w.ModeBClient(owner);
 const fill=(id,value)=>{
  const input=by(id);assert(input,id+' should be present');
  input.value=value;input.dispatchEvent(new w.Event('input',{bubbles:true}));
 };
 const activate=(code=grant)=>{
  client.connect();
  assert(by('modeBActivate'),'Manager can activate a tablet');
  by('modeBActivate').click();
  fill('modeBName',device.name);fill('modeBGrant',code);
  by('modeBEnroll').click();
 };
 const connect=key=>{client.connect();fill('modeBKey',key);by('modeBConnect').click();};
 const assertNoCredentials=()=>{
  const ui=d.body.textContent+[...d.querySelectorAll('input')].map(i=>i.value).join('|');
  const saved=JSON.stringify([w.localStorage,w.sessionStorage,notices]);
  for(const token of [grant,device.key]){
   assert(!ui.replaceAll(' ','').includes(token),'Credential remained in UI after logout');
   assert(!saved.includes(token),'Device or manager credential leaked to plaintext Web Storage or notice');
  }
 };
 const logout=()=>{state.entered=false;modal.close();client.disconnect();};
 t.after(()=>{
  client.close();w.close();
  assert.deepEqual(errors,[]);
  assert(calls.every(c=>['host/state','host/activate'].includes(c.action)&&c.method==='POST'),'Only SMS activation and status may run');
 });
 return {by,d,w,client,state,calls,notices,activate,connect,assertNoCredentials,logout};
}
test('A manager activates a tablet once. Logout, fresh browser session and Host login reuse the same grant-free device access',async t=>{
 const storage=profile(),manager=browser(t,storage,{manager:true});
 manager.activate();
 await until(()=>manager.client.verified&&storage.record,'verified device');
 assert.deepEqual(storage.record,device);
 assert.deepEqual(manager.calls.filter(c=>c.action==='host/activate'),[
  {action:'host/activate',authorization:'Bearer '+grant,body:{name:device.name},method:'POST'}
 ]);
 assert(!JSON.stringify(storage.saves).includes(grant));
 assert.equal(manager.by('modeBGrant')?.value||'','');
 manager.logout();manager.client.check();await turn();
 assert.equal(manager.client.key,'');manager.assertNoCredentials();assert.deepEqual(storage.record,device);
 manager.state.entered=true;manager.state.manager=false;
 manager.client.check();
 await until(()=>manager.client.online,'restore on same tablet after logout');
 manager.logout();
 const host=browser(t,storage,{entered:false});
 host.client.check();await turn();assert.equal(host.calls.length,0);
 host.state.entered=true;
 host.client.check();
 await until(()=>host.client.online,'automatic reconnect after restart');
 assert(host.calls.every(c=>c.action==='host/state'&&c.authorization==='Bearer '+device.key));
 for(const indicator of host.d.querySelectorAll('[data-sms-connect]'))assert.match(indicator.textContent,/MOTOROLA ONLINE/);
 assert.equal(storage.saves.length,1);
 host.client.connect();
 const activate=host.by('modeBActivate');
 assert(!activate||activate.closest('[hidden]')||activate.disabled,'No manager activation control for Host');
 host.logout();host.assertNoCredentials();
});
test('Re-entering the same permanent key after browser data loss restores the device without a manager credential',async t=>{
 const storage=profile(),host=browser(t,storage);
 host.connect(device.key);
 await until(()=>host.client.online&&storage.record,'restored permanent key');
 assert.deepEqual(storage.record,device);
 assert(host.calls.every(c=>c.action==='host/state'));
 host.logout();host.assertNoCredentials();
});
test('Transient failure keeps authorization. A confirmed 401 removes that device and prevents recovery on restart',async t=>{
 const storage=profile(device),host=browser(t,storage);
 host.client.check();
 await until(()=>host.client.online,'initial connection');
 host.state.offline=true;await host.client.poll(true);
 assert.equal(host.client.online,false);assert.deepEqual(storage.record,device);
 assert.deepEqual(storage.clears,[]);
 host.state.offline=false;await host.client.poll(true);
 assert.equal(host.client.online,true);
 host.state.revoked=true;await host.client.poll(true);
 await until(()=>storage.record===null,'revocation persisted');
 assert.deepEqual(storage.clears,[device.id]);assert(!host.client.verified);assert(!host.client.key);
 host.assertNoCredentials();
 const restart=browser(t,storage);restart.client.check();await turn();
 assert.equal(restart.calls.length,0);assert(!restart.client.online);
});
test('Logout during a pending manager activation ignores a late success',async t=>{
 const storage=profile(),manager=browser(t,storage,{manager:true});
 let release;
 manager.state.hold=new Promise(resolve=>{release=resolve;});
 manager.activate();
 await until(()=>manager.calls.some(c=>c.action==='host/activate'),'activation request');
 manager.logout();release();await turn();await turn();
 assert(!manager.client.online);assert(!manager.client.key);
 assert.equal(storage.record,null);assert.equal(storage.saves.length,0);
 assert(!manager.calls.some(c=>c.action==='host/state'));
 manager.assertNoCredentials();
});
test('Legacy keys remain session-only and cannot silently turn into permanent device access',async t=>{
 const storage=profile(),host=browser(t,storage);
 host.connect(legacy);
 await until(()=>host.client.online,'legacy connection');
 assert.equal(storage.saves.length,0);
 host.logout();
 const restart=browser(t,storage);restart.client.check();await turn();
 assert.equal(restart.calls.length,0);assert(!restart.client.online);
});
test('An invalid manager code cannot enroll a device or access SMS state',async t=>{
 const storage=profile(),manager=browser(t,storage,{manager:true});
 manager.activate('M-'+'J'.repeat(24));
 await until(()=>manager.calls.length>0,'manager code check');
 await turn();
 assert.equal(manager.calls.length,1);
 assert.equal(manager.calls[0].action,'host/activate');
 assert(!manager.client.online);assert(!manager.client.key);
 assert.equal(storage.record,null);
 manager.logout();manager.assertNoCredentials();
});
test('A stale browser storage read cannot re-connect after a Host logs out',async t=>{
 const storage=profile(device);
 let release;
 storage.read=()=>new Promise(resolve=>{release=()=>resolve({...device});});
 const host=browser(t,storage);
 host.client.check();
 await until(()=>release,'saved device lookup');
 host.logout();release();await turn();
 assert.equal(host.calls.length,0);
 assert(!host.client.key);assert(!host.client.online);
 assert.deepEqual(storage.record,device);
});
test('Activation refuses unavailable persistent storage before requesting a new device key',async t=>{
 const storage=profile();
 storage.read=async()=>{throw Error('Storage unavailable');};
 const manager=browser(t,storage,{manager:true});
 manager.activate();await turn();
 assert.equal(manager.calls.length,0);assert(!manager.client.key);
 assert.equal(manager.by('modeBGrant').value,'');
 assert.match(manager.by('modeBConnectionStatus').textContent,/storage|save/i);
});
test('A rapid double tap creates only one device. The recovery key is hidden until explicitly revealed and cleared on logout',async t=>{
 const manager=browser(t,profile(),{manager:true});
 manager.activate();manager.by('modeBEnroll').click();
 await until(()=>manager.client.verified,'activation');
 assert.equal(manager.calls.filter(c=>c.action==='host/activate').length,1);
 const backup=manager.by('modeBRecovery');
 assert(!backup.hidden);
 assert(!backup.textContent.replaceAll(' ','').includes(device.key));
 backup.querySelector('button').click();
 assert(backup.textContent.replaceAll(' ','').includes(device.key));
 assert(!backup.textContent.replaceAll(' ','').includes(grant));
 manager.logout();manager.assertNoCredentials();
 assert(!backup.textContent.replaceAll(' ','').includes(device.key));
});
