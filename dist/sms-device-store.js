(function(root){
 'use strict';
 // Local to this browser profile. Non-extractable wrapping avoids plaintext at
 // rest, but same-origin scripts can use the key. The server enforces revocation.
 const database='fz-host-board-sms-device-v1',store='devices',slot='current';
 const bad=()=>new Error('Unable to access saved SMS activation in this browser.');
 const validId=id=>typeof id==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
 const validLabel=name=>typeof name==='string'&&name.trim()&&name.length<=120&&!/[\u0000-\u001f\u007f]/.test(name);
 const validKey=key=>typeof key==='string'&&/^H-[A-Z0-9]{32}$/.test(key);
 function open(){
  return new Promise((resolve,reject)=>{
   const request=root.indexedDB.open(database,1);
   let blocked=false;
   request.onblocked=()=>{blocked=true;reject(bad());};
   request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(store))request.result.createObjectStore(store);};
   request.onerror=()=>reject(bad());
   request.onsuccess=()=>{
    const db=request.result;
    if(blocked){db.close();return;}
    db.onversionchange=()=>db.close();
    resolve(db);
   };
  });
 }
 async function transaction(mode,work){
  const db=await open();
  try{
   return await new Promise((resolve,reject)=>{
    const tx=db.transaction(store,mode);
    let result;
    tx.onabort=()=>reject(bad());
    tx.oncomplete=()=>resolve(result);
    work(tx.objectStore(store),value=>{result=value;});
   });
  }finally{db.close();}
 }
 const options=({iv,id,name})=>({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(JSON.stringify([database,id,name]))});
 async function read(){
  try{
   const record=await transaction('readonly',(s,done)=>{
    const request=s.get(slot);
    request.onsuccess=()=>done(request.result);
   });
   if(record===undefined)return null;
   const {id,name,wrapping,ciphertext}=record;
   if(!validId(id)||!validLabel(name)||wrapping.extractable!==false)throw bad();
   const plain=await root.crypto.subtle.decrypt(options(record),wrapping,ciphertext);
   const key=new TextDecoder().decode(plain);
   if(!validKey(key))throw bad();
   return {key,name,id};
  }catch{throw bad();}
 }
 async function save(device,valid=()=>true){
  try{
   const {id,name,key}=device;
   if(!validId(id)||!validLabel(name)||!validKey(key)||!valid())throw bad();
   const wrapping=await root.crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
   const record={id,name,wrapping,iv:root.crypto.getRandomValues(new Uint8Array(12))};
   record.ciphertext=await root.crypto.subtle.encrypt(options(record),wrapping,new TextEncoder().encode(key));
   // The dialog may have closed or the manager may have logged out
   // while encryption or opening the database was pending.
   await transaction('readwrite',s=>{
    if(!valid())throw bad();
    s.put(record,slot);
   });
   const saved=await read();
   if(saved?.id!==id||saved.name!==name||saved.key!==key)throw bad();
   return saved;
  }catch{throw bad();}
 }
 async function clear(id){
  if(!validId(id))return false;
  try{
   // Compare and delete atomically so a delayed revocation cannot clear a
   // different activation saved in another tab.
   return await transaction('readwrite',(s,done)=>{
    const request=s.get(slot);
    request.onsuccess=()=>{
     if(request.result?.id!==id)return done(false);
     s.delete(slot);
     done(true);
    };
   });
  }catch{throw bad();}
 }
 root.FZSmsDeviceStore=Object.freeze({read,save,clear});
})(globalThis);
