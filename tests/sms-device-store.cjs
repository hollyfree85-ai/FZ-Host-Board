'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {webcrypto,randomUUID}=require('node:crypto');
const source=require('node:fs').readFileSync(require.resolve('../dist/sms-device-store.js'),'utf8');
function browser(indexedDB){
 const context={indexedDB,crypto:webcrypto,TextEncoder,TextDecoder};
 vm.runInNewContext(source,context);
 return context.FZSmsDeviceStore;
}
const device=()=>({key:'H-'+randomUUID().replaceAll('-','').toUpperCase(),name:'Host stand',id:randomUUID()});
// Model one IndexedDB store. Clone keys as the browser does and commit writes
// only after the request callback returns, including a conditional delete.
function storage(){
 const data={writes:0,reads:0,abortWrite:false};
 data.open=(name,version)=>{
  assert.equal(name,'fz-host-board-sms-device-v1');assert.equal(version,1);
  const request={result:{close(){},transaction(store,mode){
   assert.equal(store,'devices');
   const tx={objectStore(){return {
    get(slot){
     const read={};
     queueMicrotask(()=>{
      data.reads++;
      read.result=structuredClone(data[slot]);
      read.onsuccess();
      tx.oncomplete();
     });
     return read;
    },
    put(value,slot){
     assert.equal(mode,'readwrite');
     const cloned=structuredClone(value);
     queueMicrotask(()=>{
      if(data.abortWrite)return tx.onabort();
      data[slot]=cloned;data.writes++;
      tx.oncomplete();
     });
    },
    delete(slot){assert.equal(mode,'readwrite');delete data[slot];}
   };}};
   return tx;
  }}};
  queueMicrotask(()=>request.onsuccess());
  return request;
 };
 return data;
}
test('SMS activation persists across browser restarts with a non-extractable key, and saves only the device credential',async()=>{
 const db=storage(),first=browser(db),value=device();
 assert.equal(await first.read(),null);
 assert.deepEqual({...await first.save({...value,managerCode:'do not retain'})},value);
 assert.equal(db.reads,2);
 assert.equal(db.current.wrapping.extractable,false);
 assert.deepEqual(Object.keys(db.current).sort(),['ciphertext','id','iv','name','wrapping']);
 assert(!JSON.stringify(db.current).includes(value.key));
 assert(!Buffer.from(db.current.ciphertext).includes(value.key));
 const reopened=browser(db);
 assert.deepEqual({...await reopened.read()},value);
 assert.equal(db.writes,1);
});
test('A delayed revocation leaves the replacement activation intact',async()=>{
 const db=storage(),a=browser(db),b=browser(db),old=device(),next=device();
 await a.save(old);await b.save(next);
 assert.equal(await a.clear(old.id),false);
 assert.equal(await a.clear(),false);
 assert.deepEqual({...await a.read()},next);
 assert.equal(await b.clear(next.id),true);
 assert.equal(await a.read(),null);
 assert.equal(await b.clear(next.id),false);
});
test('Failed writes, invalid credentials and damaged records never silently clear or replace an activation',async()=>{
 const db=storage(),store=browser(db),value=device();
 await store.save(value);
 await assert.rejects(store.save({...value,key:'M-'+value.key.slice(2)}),/Unable to access/);
 db.abortWrite=true;
 await assert.rejects(store.save(device()),/Unable to access/);
 assert.deepEqual({...await store.read()},value);
 db.current.name='Replaced';
 await assert.rejects(store.read(),/Unable to access/);
 assert.equal(db.current.id,value.id);
 db.current.name=value.name;
 assert.deepEqual({...await store.read()},value);
});
test('No persistent storage means a safe error with no credential fallback',async()=>{
 const value=device();
 for(const db of [undefined,{open(){throw Error(value.key);}}]){
  const store=browser(db);
  for(const op of [()=>store.read(),()=>store.save(value),()=>store.clear(value.id)]){
   await assert.rejects(op,e=>e.message.includes('Unable to access')&&!e.message.includes(value.key));
  }
 }
});
test('A manager logout while encryption is in progress prevents committing the replacement key',async()=>{
 const db=storage(),store=browser(db),previous=device(),replacement=device();
 await store.save(previous);
 let entered=true;
 const pending=store.save(replacement,()=>entered);
 entered=false;
 await assert.rejects(pending,/Unable to access/);
 assert.equal(db.writes,1);
 assert.deepEqual({...await store.read()},previous);
});
