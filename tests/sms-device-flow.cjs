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
function browser(t,storage,{manager=false,entered=true,allowSend=false}={}){
 const errors=[],calls=[],notices=[],vc=new VirtualConsole();
 vc.on('jsdomError',e=>errors.push(e.message));
 const dom=new JSDOM('<button data-sms-connect></button><button data-sms-connect></button><dialog id="modal"><div id="modalBody"></div></dialog>',{
  url:'https://tablet.invalid/FZ-Host-Board/',runScripts:'outside-only',virtualConsole:vc
 });
 const w=dom.window,d=w.document,by=name=>d.getElementById(name);
 const modal=by('modal');
 modal.close=()=>{modal.open=false;modal.dispatchEvent(new w.Event('close'));};
 const state={entered,manager,revoked:false,offline:false,hold:null,ambiguous:false,sendUnauthorized:false,persistRequests:0};
 const owner={
  connection:{now:()=>Date.now(),connected:true},reservations:{},
  isEntered:()=>state.entered,isManager:()=>state.manager,getRole:()=>state.manager?'Manager':'Front Host',
  toast:text=>notices.push(text),positionReservationAlerts(){},onModeBUpdate(){},
  openDialog(title,html){by('modalBody').innerHTML=html;modal.open=true;},
  closeDialog(){modal.close();}
 };
 w.FZSmsDeviceStore=storage;
 Object.defineProperty(w.navigator,'storage',{value:{persist:async()=>{state.persistRequests++;return true;}}});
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
  if(action==='host/send'&&allowSend&&authorization==='Bearer '+device.key&&state.sendUnauthorized){
   state.ambiguous=true;
   return result({error:'Unauthorized'},401);
  }
  if(action==='host/state'&&state.revoked&&authorization==='Bearer '+device.key)return result({error:'Host key revoked or invalid.'},401);
  if(action==='host/state'&&state.ambiguous)return result({error:'Unauthorized'},401);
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
  assert(calls.every(c=>['host/state','host/activate',...(allowSend?['host/send']:[])].includes(c.action)&&c.method==='POST'),'Only tested SMS endpoints may run');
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
 assert(manager.state.persistRequests>=2,'requests persistent storage on activation and restore');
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
test('An initially empty activation read is retried and recovers a newly saved permanent key; deliberate Disconnect suppresses recovery until login',async t=>{
 const storage=profile(),host=browser(t,storage);
 host.client.check();await until(()=>host.client.restoreChecked&&!host.client.restoring,'initial lookup');
 assert(!host.client.key);assert(!host.calls.length);
 storage.record=structuredClone(device);
 host.client.retryRestoreAt=Date.now()-1;host.client.check();
 await until(()=>host.client.online,'recovered saved key');
 assert(host.state.persistRequests>=1);
 host.client.connect();host.by('modeBDisconnect').click();
 host.client.retryRestoreAt=Date.now()-1;host.client.check();await turn();
 assert(!host.client.key);assert(!host.client.online);assert.deepEqual(storage.record,device);
 host.logout();host.state.entered=true;host.client.check();
 await until(()=>host.client.online,'restore after deliberate disconnect and new session');
 assert(!host.calls.some(c=>c.action==='host/activate'));
});
test('An encrypted activation read that fails temporarily retries without issuing a new key',async t=>{
 const storage=profile(device),host=browser(t,storage);let reads=0;
 const read=storage.read.bind(storage);storage.read=async()=>{if(!reads++)throw Error('Temporary storage error');return read();};
 host.client.check();await until(()=>host.client.storageFailed&&!host.client.restoring,'temporary read failure');
 assert(!host.client.key);assert.deepEqual(storage.record,device);
 host.client.retryRestoreAt=Date.now()-1;host.client.check();
 await until(()=>host.client.online,'automatic restore');
 assert(host.calls.every(c=>c.action==='host/state'));
 assert.equal(storage.saves.length,0);assert.equal(storage.clears.length,0);
});
test('Failed permanent activation save is distinctly marked NOT SAVED, retried, and only reported saved after a successful verified write',async t=>{
 const storage=profile(),host=browser(t,storage);let attempts=0;
 const save=storage.save.bind(storage);storage.save=async(value,valid)=>{attempts++;assert(valid());if(attempts===1)throw Error('Temporary write error');return save(value);};
 host.connect(device.key);await until(()=>host.client.online&&host.client.storageFailed,'connected but unsaved');
 assert.equal(storage.record,null);assert.equal(host.state.persistRequests,0);
 for(const indicator of host.d.querySelectorAll('[data-sms-connect]'))assert.match(indicator.textContent,/KEY NOT SAVED/);
 assert.match(host.by('modeBDevice').textContent,/KEY NOT SAVED/);
 assert(!host.by('modeBDevice').textContent.includes('No expiration'));
 host.client.retrySaveAt=Date.now()-1;host.client.check();
 await until(()=>storage.record&&!host.client.storageFailed,'retry persisted activation');
 assert.deepEqual(storage.record,device);assert.equal(attempts,2);
 assert(host.state.persistRequests>=1);
 for(const indicator of host.d.querySelectorAll('[data-sms-connect]'))assert.match(indicator.textContent,/MOTOROLA ONLINE/);
 assert.match(host.by('modeBDevice').textContent,/Saved on this browser · No expiration/);
 host.logout();host.assertNoCredentials();
});
test('Closing an activation popup during the encrypted save does not lose the issued key; reopening needs no new activation',async t=>{
 const storage=profile(),manager=browser(t,storage,{manager:true});
 let release;const save=storage.save.bind(storage);
 storage.save=async(value,valid)=>{await new Promise(resolve=>{release=resolve;});assert(valid());return save(value);};
 manager.activate();await until(()=>release,'pending encrypted save');
 manager.by('modal').close();release();
 await until(()=>manager.client.online&&storage.record,'completed activation after closing popup');
 assert.deepEqual(storage.record,device);assert.equal(manager.calls.filter(c=>c.action==='host/activate').length,1);
 manager.logout();manager.state.entered=true;manager.client.check();
 await until(()=>manager.client.online,'saved activation restored');
 assert.equal(manager.calls.filter(c=>c.action==='host/activate').length,1);
});
test('An ambiguous 401 from state or send preserves the encrypted credential, blocks sending and only resumes on server verification',async t=>{
 const storage=profile(device),host=browser(t,storage,{allowSend:true});
 host.client.check();await until(()=>host.client.online,'initial connection');
 host.state.ambiguous=true;await host.client.poll(true);
 assert(!host.client.online&&!host.client.verified);assert.equal(host.client.key,device.key);
 assert.deepEqual(storage.record,device);assert.deepEqual(storage.clears,[]);
 for(const indicator of host.d.querySelectorAll('[data-sms-connect]'))assert.match(indicator.textContent,/CHECKING KEY/);
 await assert.rejects(host.client.send('w1','wait',undefined,undefined,'revision'),/offline/);
 assert(!host.calls.some(c=>c.action==='host/send'));
 host.state.ambiguous=false;await host.client.poll(true);
 assert(host.client.online&&host.client.verified);
 host.state.sendUnauthorized=true;
 await assert.rejects(host.client.send('w1','wait',undefined,undefined,'revision'),/Unauthorized/);
 await until(()=>!host.client.pending,'post-failure state check');
 assert(!host.client.online&&!host.client.verified);assert.equal(host.client.key,device.key);
 assert.deepEqual(storage.record,device);assert.deepEqual(storage.clears,[]);
 await assert.rejects(host.client.send('w1','wait',undefined,undefined,'revision'),/offline/);
 assert.equal(host.calls.filter(c=>c.action==='host/send').length,1);
 host.state.ambiguous=false;host.state.sendUnauthorized=false;await host.client.poll(true);
 assert(host.client.online&&host.client.verified);
 assert.deepEqual(storage.record,device);
});
