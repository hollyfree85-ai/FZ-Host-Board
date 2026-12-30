(function(root){'use strict';
const URL='https://juicy-huntsville-reservations.hollyfree85.chatgpt.site/api/mode-b/';
const labels={confirmed:'GUEST CONFIRMED',nearby:'GUEST NEARBY',arrived:'PARTY REPORTED ARRIVAL',late:'GUEST RUNNING LATE',cancel_request:'CANCELLATION REQUEST',optout:'SMS OPT-OUT',ambiguous:'GUEST MESSAGE · CHECK RESERVATION',message:'NEW CUSTOMER MESSAGE'};
const eligible=(r,now)=>r&&r.date===HostCore.queueDay(now)&&ReservationFlow.phone(r.phone)&&ReservationFlow.active(r)&&!/^done$/i.test(r.status||'');
const consent=r=>{const c=r.smsConsent||r.online?.contactConsent;return !!c?.at&&ReservationFlow.phone(c.phone)===ReservationFlow.phone(r.phone);};
const waitRevision=r=>JSON.stringify([r.id,r.queueDay,r.queueNumber,r.name,r.people,ReservationFlow.phone(r.phone)]);
const smsLabel=status=>({queued:'SMS QUEUED',claimed:'SMS SENDING',sent:'SMS SENT',delivered:'SMS DELIVERED',failed:'SMS FAILED',uncertain:'SMS STATUS UNKNOWN · CHECK MOTOROLA',expired:'SMS EXPIRED',cancelled:'SMS CANCELLED'}[status]||'');
const textNames={reminderFirst:'First Text',reminder45:'Confirmation Text',reminder10:'Last Text'};
const successful=job=>job?.status==='sent'||job?.status==='delivered';
const stage=(r,now)=>{
 const left=HostCore.reservationTime(r.date,r.time)-now;
 return left>45*60000?'reminderFirst':left>10*60000?'reminder45':left>0?'reminder10':null;
};
const jobKind=j=>j.first_text&&j.kind==='reply'?'reminderFirst':j.kind;
const historyDate=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',day:'numeric',month:'long',year:'numeric'});
const historyTime=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'});
function historyStamp(at){
 return Number.isFinite(at)?historyDate.format(at)+', '+historyTime.format(at).replace(/[\u202f\u00a0]/g,' ')+' (Huntsville Time)':'Time unavailable';
}
const canReply=(r,now)=>r&&r.date===HostCore.queueDay(now)&&ReservationFlow.phone(r.phone)&&
 !/seated|complete|no.?show|done|deleted/i.test(r.status||'');
const validState=value=>typeof value?.online==='boolean'&&Array.isArray(value.jobs)&&Array.isArray(value.messages);
const connectionKey='fz_mode_b_host_key';
const permanentKey=key=>/^H-[A-HJ-NP-Z2-9]{32}$/.test(key);
const confirmedRevocation=error=>error.status===401&&/^Host key revoked or invalid\.?$/i.test(error.message);
const STORAGE_RETRY=30000;
function node(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
class ModeBClient{
 constructor(owner){
  this.owner=owner;this.jobs=[];this.messages=[];this.online=false;this.verified=false;
  this.generation=0;this.pending=null;this.lastPoll=0;this.key='';this.closed=false;
  this.restoreSuppressed=false;this.authUnverified=false;
  this.seen=new Set();this.sending=new Set();this.watchedJobs=new Set();this.submitted=new Map();
  this.timer=setInterval(()=>this.check(),8000);
  try{this.key=sessionStorage.getItem(connectionKey)||'';}catch(_){}
 }
 active(generation){return !!root.document&&!this.closed&&this.owner.isEntered?.()&&generation===this.generation;}
 reset(){
  this.clearRecovery();clearTimeout(this.stageTimer);
  this.connectBusy=null;this.deviceId='';this.deviceName='';this.storageFailed=false;this.retryRestoreAt=0;this.restoring=null;this.restoreChecked=false;
  this.restoreSuppressed=false;this.retrySaveAt=0;this.savingDevice=null;this.authUnverified=false;
  this.generation++;this.key='';this.online=false;this.verified=false;this.pending=null;this.lastPoll=0;
  this.jobs=[];this.messages=[];this.sending.clear();this.watchedJobs.clear();this.submitted.clear();this.seen.clear();
  this.clearPairing();
 }
 close(){this.closed=true;clearInterval(this.timer);this.reset();}
 disconnect(){
  this.reset();
  try{sessionStorage.removeItem(connectionKey);}catch(_){}
  if(!root.document)return;
  for(const indicator of document.querySelectorAll('[data-sms-connect]'))indicator.textContent='SMS · CONNECT';
  document.querySelectorAll('[data-mb-key]').forEach(n=>n.remove());
  const input=document.getElementById('modeBKey');if(input)input.value='';
  const grant=document.getElementById('modeBGrant');if(grant)grant.value='';
  const label=document.getElementById('modeBDevice');if(label)label.textContent='';
  const activate=document.getElementById('modeBActivate');if(activate)activate.hidden=false;
  this.owner.reservationLog?.close();
  const detail=document.querySelector('#modeBHistory,#modeBReplyBody');
  if(detail||(!this.owner.isEntered?.()&&input)){
   const dialog=(detail||input).closest('dialog');
   if(dialog?.open)dialog.close();
   document.getElementById('modalBody')?.replaceChildren();
  }
  this.paint();this.owner.onModeBUpdate?.();
 }
 async api(action,data={},key=this.key){
  if(!key||!this.active(this.generation))throw Error('Connect SMS on Reservations or Waiting List.');
  const r=await fetch(URL+action,{method:'POST',credentials:'omit',redirect:'error',headers:{'Content-Type':'application/json','Authorization':'Bearer '+key},body:JSON.stringify(data),signal:AbortSignal.timeout(10000),cache:'no-store'});
  const v=await r.json().catch(()=>null);
  if(!r.ok)throw Object.assign(Error(v?.error||'SMS gateway unavailable'),{status:r.status});
  if(!v)throw Error('Invalid gateway response.');
  return v;
 }
 clearPairing(){
  clearTimeout(this.pairTimer);
  if(!root.document)return;
  const code=document.getElementById('modeBPairCode');
  if(code){code.textContent='';code.hidden=true;}
 }
 // The SMS session ends on logout. Device activation belongs to the browser
 // profile, and has to be verified by the server again on every sign-in.
 requestPersistentStorage(){try{void Promise.resolve(root.navigator?.storage?.persist?.()).catch(()=>{});}catch(_){}}
 async restoreDevice(){
  const generation=this.generation;
  if(this.restoring||this.restoreChecked||this.restoreSuppressed||this.deviceId||this.connectBusy||!this.active(generation))return;
  this.restoreChecked=true;
  const task={};this.restoring=task;
  try{
   const record=await root.FZSmsDeviceStore.read();
   if(!this.active(generation)||this.restoring!==task)return;
   this.retryRestoreAt=record?0:Date.now()+STORAGE_RETRY;this.storageFailed=false;
   if(record){
    this.reset();this.restoreChecked=true;
    this.deviceId=record.id;this.deviceName=record.name;this.key=record.key;
    try{sessionStorage.removeItem(connectionKey);}catch(_){}
    this.requestPersistentStorage();
    this.refreshConnect();this.paint();
    void this.poll(true);
   }
  }catch(_){
   // Never lose a working legacy session on browsers with storage disabled.
   if(this.active(generation)&&this.restoring===task){
    this.storageFailed=true;this.retryRestoreAt=Date.now()+STORAGE_RETRY;
    this.refreshConnect();
   }
  }finally{
   if(this.restoring===task){this.restoring=null;if(this.active(generation)){this.refreshConnect();if(this.key)void this.poll();}}
  }
 }
 async retryDeviceSave(force=false){
  const generation=this.generation;
  if(!this.active(generation)||!this.deviceId||!permanentKey(this.key)||!this.storageFailed||!this.verified||this.connectBusy||this.savingDevice||(!force&&Date.now()<this.retrySaveAt))return;
  const task={},record={id:this.deviceId,name:this.deviceName,key:this.key};
  this.savingDevice=task;this.retrySaveAt=Date.now()+STORAGE_RETRY;
  const valid=()=>this.active(generation)&&this.savingDevice===task&&this.key===record.key&&this.deviceId===record.id;
  try{
   await root.FZSmsDeviceStore.save(record,valid);
   if(!valid())return;
   this.storageFailed=false;this.retrySaveAt=0;this.requestPersistentStorage();
   this.refreshConnect();this.paint();
  }catch(_){}finally{if(this.savingDevice===task)this.savingDevice=null;}
 }
 revokeLocal(){
  const id=this.deviceId;
  this.disconnect();
  this.restoreChecked=true;this.restoreSuppressed=true;
  if(id)void root.FZSmsDeviceStore?.clear(id).catch(()=>{});
 }
 handleAuthFailure(error){
  if(error.status===401&&(!permanentKey(this.key)||confirmedRevocation(error))){
   this.revokeLocal();
   const status=document.getElementById('modeBConnectionStatus');
   if(status)status.textContent='Host key revoked or invalid.';
   return 'revoked';
  }
  if(permanentKey(this.key)&&(error.status===401||error.status===403)){
   // An unclassified auth failure is NOT proof that the device was revoked.
   // Block sending until a new server verification succeeds; never discard its key.
   this.pending=null;this.online=false;this.verified=false;this.authUnverified=true;
   this.refreshConnect();this.paint();this.owner.onModeBUpdate?.();
   return 'blocked';
  }
  return '';
 }
 clearRecovery(){
  clearTimeout(this.recoveryTimer);
  const recovery=root.document?.getElementById('modeBRecovery');
  if(recovery){recovery.hidden=true;recovery.replaceChildren();}
 }
 showRecovery(key){
  this.clearRecovery();
  const recovery=document.getElementById('modeBRecovery');
  if(!recovery||!this.owner.isManager?.())return;
  const reveal=node('button','Show backup Host key');
  reveal.type='button';reveal.className='full';
  reveal.onclick=()=>{
   if(!this.owner.isManager?.()||!this.owner.isEntered?.())return this.clearRecovery();
   const code=node('code',key.slice(0,2)+key.slice(2).match(/.{4}/g).join(' '));
   code.translate=false;
   const hide=node('button','Hide key');hide.type='button';hide.className='full';
   hide.onclick=()=>this.clearRecovery();
   recovery.replaceChildren(node('p','Save privately. This key can restore this device after clearing browser data.'),code,hide);
  };
  recovery.hidden=false;
  recovery.append(node('p','Keep a private backup for recovery. Available here for 2 minutes.'),reveal);
  this.recoveryTimer=setTimeout(()=>this.clearRecovery(),120000);
 }
 refreshConnect(){
  const status=document.getElementById('modeBConnectionStatus'),pair=document.getElementById('modeBPair');
  if(!status||!pair)return;
  pair.hidden=!this.key||!this.verified||this.online;
  if(pair.hidden)this.clearPairing();
  const label=document.getElementById('modeBDevice');
  if(label)label.textContent=this.deviceId?
   this.deviceName+' · '+(this.storageFailed?'KEY NOT SAVED. Keep this page open and allow site storage. Retrying automatically.':'Saved on this browser · No expiration'):
   this.key?'Temporary key · Use a permanent Host key to stay connected after restart.':
   this.storageFailed?'Cannot access saved activation. Check site storage. Retrying automatically.':'';
  const activate=document.getElementById('modeBActivate');
  if(activate)activate.hidden=!!this.deviceId;
  if(!this.key||this.connectBusy)return;
  status.textContent=this.authUnverified?'Host key verification unavailable. Retrying automatically.':!this.verified?'Checking Motorola connection…':this.online?'CONNECTED · MOTOROLA ONLINE':'CONNECTED · MOTOROLA OFFLINE';
 }
 connect(){
  if(!this.active(this.generation))return;
  if(!this.key&&!this.restoring&&!this.restoreSuppressed){this.restoreChecked=false;void this.restoreDevice();}
  if(this.storageFailed&&this.deviceId)void this.retryDeviceSave(true);
  const manager=!!this.owner.isManager?.();
  this.owner.openDialog('Connect Restaurant SMS',`
   <div id="modeBAccess">
    <p id="modeBDevice" class="helper"></p>
    <p id="modeBConnectionStatus" role="status"></p>
    ${manager?`<button type="button" class="full primary" id="modeBActivate" aria-controls="modeBEnrollment" aria-expanded="false">Activate this device</button>
     <div id="modeBEnrollment" hidden>
      <label for="modeBName">Device name</label>
      <input id="modeBName" class="field" maxlength="40" autocomplete="off" placeholder="Front desk tablet">
      <label for="modeBGrant">Manager activation code</label>
      <input id="modeBGrant" class="field" type="password" autocomplete="off" spellcheck="false" placeholder="M-…">
      <p class="helper">Use the private code from the owner. This tablet saves only its own Host key.</p>
      <button id="modeBEnroll" type="button" class="primary full">ACTIVATE</button>
     </div>`:''}
    <div id="modeBRecovery" class="panel-info" hidden></div>
    <div id="modeBManual">
     <p class="helper">Enter this device’s permanent Host key once. Use the same browser after restarting.</p>
     <label for="modeBKey">Host key</label>
     <input id="modeBKey" class="field" type="password" autocomplete="off" spellcheck="false" placeholder="H-…">
     <button id="modeBConnect" type="button" class="primary full">CONNECT</button>
    </div>
    <button id="modeBPair" type="button" class="primary full" hidden>PAIR MOTOROLA · 1.0.3</button>
    <div id="modeBPairCode" class="panel-info" role="status" hidden></div>
    <button id="modeBDisconnect" type="button" class="full">DISCONNECT</button>
   </div>`);
  const $=id=>document.getElementById(id);
  const input=$('modeBKey'),status=$('modeBConnectionStatus'),manual=$('modeBManual');
  const submit=$('modeBConnect'),pair=$('modeBPair'),box=$('modeBPairCode'),modal=input.closest('dialog');
  const activate=$('modeBActivate'),enrollment=$('modeBEnrollment'),grant=$('modeBGrant'),enroll=$('modeBEnroll');
  const visible=()=>input.isConnected&&(!modal||modal.open);
  const hideEnrollment=()=>{
   if(grant){grant.value='';enrollment.hidden=true;activate.setAttribute('aria-expanded','false');}
   manual.hidden=false;
  };
  modal?.addEventListener('close',()=>{
   input.value='';hideEnrollment();
   if(!modal.open&&input.isConnected){this.clearRecovery();this.clearPairing();}
  },{once:true});
  if(activate)activate.onclick=()=>{
   if(!this.owner.isManager?.()||this.connectBusy)return;
   if(!enrollment.hidden)return hideEnrollment();
   enrollment.hidden=false;manual.hidden=true;activate.setAttribute('aria-expanded','true');$('modeBName').focus();
  };
  const bind=async create=>{
   if(this.connectBusy||!visible()||!this.owner.isEntered?.())return;
   if(create&&(!this.owner.isManager?.()||!grant||enrollment.hidden))return;
   const name=create?$('modeBName').value.trim():'';
   let key=create?grant.value.trim():input.value.trim();
   if(create&&!name){status.textContent='Enter a device name.';return;}
   if(!key){status.textContent=create?'Enter the manager activation code.':'Enter the Host key.';return;}
   const normalized=key.toUpperCase().replace(/[ -]/g,'');
   if(create&&!/^M[A-HJ-NP-Z2-9]{24}$/.test(normalized)){status.textContent='Use the M- code from the owner.';return;}
   if(!create&&/^M[A-HJ-NP-Z2-9]{24}$/.test(normalized)){status.textContent='Sign in as Manager and choose Activate this device.';return;}
   if(!create&&/^H[A-HJ-NP-Z2-9]{32}$/.test(normalized))key='H-'+normalized.slice(1);
   if(create)key='M-'+normalized.slice(1);
   const permanent=create||permanentKey(key);
   if(this.deviceId&&this.key!==key){
    status.textContent='Already activated. Disconnect this session before changing keys.';return;
   }
   const busy={};this.connectBusy=busy;
   if(this.restoring){this.restoring=null;this.restoreChecked=false;this.retryRestoreAt=Date.now()+STORAGE_RETRY;}
   const generation=this.generation;
   const authorized=()=>this.active(generation)&&(!create||this.owner.isManager?.());
   const valid=()=>authorized()&&visible();
   input.value='';if(grant)grant.value='';
   submit.disabled=true;pair.disabled=true;if(enroll)enroll.disabled=true;
   status.textContent=create?'Activating this device…':'Checking Host key…';
   try{
    if(permanent){
     let saved;
     try{saved=await root.FZSmsDeviceStore.read();}
     catch(_){throw Error('Cannot save activation. Use a regular browser with site storage enabled.');}
     if(!valid())return;
     if(saved&&saved.key!==key&&!this.restoreSuppressed){
      this.restoreChecked=false;this.retryRestoreAt=Date.now();
      throw Error('A Host key is already saved for this device. Reconnecting automatically.');
     }
    }
    let record=null,result=null;
    if(create){
     const issued=await this.api('host/activate',{name},key);
     if(!authorized())return;
     if(!/^H-[A-HJ-NP-Z2-9]{32}$/.test(issued.token)||!issued.id||!issued.name)throw Error('Activation failed.');
     key=issued.token;record={key,id:issued.id,name:issued.name};
    }else{
     result=await this.api('host/state',{},key);
     if(!(permanent?authorized():valid()))return;
     if(!validState(result))throw Error('Could not verify this connection.');
     if(permanent){
      if(!result.device?.id||!result.device.name)throw Error('Device verification failed.');
      record={key,id:result.device.id,name:result.device.name};
     }
    }
    let failed=false;
    if(record){
     // Closing the dialog after the explicit activation request must not
     // discard the issued key. Logout and loss of manager authority still stop it.
     try{await root.FZSmsDeviceStore.save(record,authorized);}
     catch(_){failed=true;}
     if(!authorized())return;
     if(!failed)this.requestPersistentStorage();
    }
    this.reset();this.restoreChecked=true;this.key=key;
    if(record){
     this.deviceId=record.id;this.deviceName=record.name;this.storageFailed=failed;
     if(failed)this.retrySaveAt=Date.now()+STORAGE_RETRY;
     try{sessionStorage.removeItem(connectionKey);}catch(_){}
    }else{
     try{sessionStorage.setItem(connectionKey,key);}catch(_){}
    }
    hideEnrollment();
    this.connectBusy=null;
    if(create||record&&failed)this.showRecovery(key);
    if(result)this.adopt(result);
    else{this.refreshConnect();this.paint();void this.poll(true);}
   }catch(error){
    if(valid())status.textContent=error.message;
   }finally{
    if(this.connectBusy===busy)this.connectBusy=null;
    submit.disabled=false;pair.disabled=false;if(enroll)enroll.disabled=false;
   }
  };
  submit.onclick=()=>bind(false);
  if(enroll)enroll.onclick=()=>bind(true);
  pair.onclick=async()=>{
   if(pair.hidden||pair.disabled||!this.key||!this.verified||this.online||!visible())return;
   const generation=this.generation;pair.disabled=true;this.clearPairing();
   try{
    const {code,until}=await this.api('host/pair');
    if(!this.active(generation)||!visible()||this.online||!this.verified)return;
    const remaining=until-this.owner.connection.now();
    if(!/^[0-9]{8}$/.test(String(code))||!Number.isFinite(remaining)||remaining<=0)throw Error('Request a new pairing code.');
    box.replaceChildren(node('strong',String(code)),node('p','Enter these 8 digits on FZ SMS Gateway 1.0.3 and tap CONNECT / START. Valid until '+new Date(until).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'})+' Huntsville time.'));
    box.hidden=false;
    this.pairTimer=setTimeout(()=>this.clearPairing(),remaining);
   }catch(e){if(this.active(generation)&&visible()){box.textContent=e.message;box.hidden=false;}}
   finally{pair.disabled=false;}
  };
  $('modeBDisconnect').onclick=()=>{
   const saved=!!this.deviceId&&!this.storageFailed;
   this.disconnect();this.restoreChecked=true;hideEnrollment();
   this.restoreSuppressed=true;
   status.textContent=saved?'Disconnected for this session. Reopen the Board to reconnect.':'Disconnected';
  };
  this.refreshConnect();if(this.deviceId&&this.storageFailed)this.showRecovery(this.key);if(this.key)void this.poll(true);
 }
 adopt(result){
  if(!root.document||this.closed)return;
  if(!validState(result))throw Error('SMS connection unavailable.');
  this.verified=true;this.authUnverified=false;this.online=result.online;this.jobs=result.jobs;this.messages=result.messages;
  this.owner.reservationLog?.syncSent(this.jobs);
  for(const job of this.jobs){
   if(this.watchedJobs.has(job.id)&&!['queued','claimed'].includes(job.status)){
    this.watchedJobs.delete(job.id);this.owner.toast(smsLabel(job.status)||smsLabel('uncertain'));
   }
  }
  // A state read that started before the send may not yet include the accepted job.
  for(const [lock,job] of this.submitted){
   if(this.jobs.some(j=>j.id===job.id||(!job.id&&j.record_id===job.record_id&&j.kind===job.kind&&j.revision===job.revision&&j.created_at>=job.startedAt-5000)))this.submitted.delete(lock);
  }
  this.refreshConnect();this.paint();this.owner.onModeBUpdate?.();
 }
 job(id,kind,revision){
  const pending=this.submitted.get(id+'|'+kind);
  if(pending&&pending.revision===revision)return pending;
  return this.jobs.find(j=>j.record_id===id&&jobKind(j)===kind&&j.revision===revision);
 }
 waitingJob(r){return this.job(r.id,'wait',waitRevision(r));}
 statusLabel(status){return smsLabel(status)||smsLabel('uncertain');}
 isSending(id,kind){return this.sending.has(id+'|'+kind);}
 async send(id,kind,body,requestId,revision,repeatOf){
  const generation=this.generation,lock=id+'|'+kind;
  if(!this.key)throw Error('SMS NOT CONNECTED · Tap SMS · CONNECT on Reservations or Waiting List.');
  if(!this.active(generation))return null;
  if(this.sending.has(lock))return null;
  const existing=this.job(id,kind,revision);
  // A repeated First Text must be a deliberate action on a known sent job.
  // Concurrent taps on the same reminder share one server-side identity.
  const repeat=kind==='reminderFirst'&&repeatOf&&successful(existing)&&existing.id===repeatOf;
  if(repeatOf&&!repeat)throw Error('SMS history changed. Review the latest First Text.');
  if(existing&&!repeat&&(kind!=='reply'||['queued','claimed','uncertain'].includes(existing.status))){
   this.owner.toast(this.statusLabel(existing.status));return null;
  }
  if(!this.verified||!this.online)throw Error('Motorola gateway is offline. Check SMS on Reservations or Waiting List.');
  if(!this.owner.connection.connected)throw Error('Wait for LIVE before sending SMS.');
  const startedAt=this.owner.connection.now();
  if(kind!=='wait'){
   const r=this.owner.reservations?.[id];
   if(!canReply(r,startedAt)||ReservationFlow.revision(r)!==revision)throw Error('Reservation changed. Review the current details.');
   if(!consent(r))throw Error('SMS consent is not recorded for this number.');
   if(kind!=='reply'&&(!eligible(r,startedAt)||stage(r,startedAt)!==kind))throw Error('Reminder time changed. Review the current alert.');
  }
  this.sending.add(lock);if(textNames[kind])this.paint();this.owner.onModeBUpdate?.();
  try{
   const result=await this.api('host/send',{id,kind,expectedRevision:revision,...(body?{body,requestId}: {}),...(repeat?{repeatOf}:{})});
   if(!this.active(generation))return null;
   if(!result.id||!smsLabel(result.status))throw Error('Unknown response.');
   const job={id:result.id,record_id:id,kind,revision,status:result.status,startedAt};
   this.submitted.set(lock,job);
   if(['queued','claimed'].includes(result.status))this.watchedJobs.add(result.id);
   this.owner.toast(smsLabel(result.status));this.paint();return result;
  }catch(error){
   if(!this.active(generation))return null;
   if(!this.handleAuthFailure(error)&&error.status===403)this.disconnect();
   if(error.status>=400&&error.status<500)throw error;
   // No acknowledgement is not proof of failure. Do not silently send again.
   this.submitted.set(lock,{record_id:id,kind,revision,status:'uncertain',startedAt});
   throw Error(smsLabel('uncertain'));
  }finally{
   if(this.active(generation)){this.sending.delete(lock);this.paint();this.owner.onModeBUpdate?.();void this.poll(true);}
  }
 }
 async sendWaiting(r){
  const current=this.owner.connection.state?.waiting?.[r.id];
  if(!current||current.done||current.smsSentAt||waitRevision(current)!==waitRevision(r)||(current.queueDay||HostCore.queueDay(current.at))!==HostCore.queueDay(this.owner.connection.now()))return this.owner.toast('Waiting list changed. Review the current guest.');
  try{return await this.send(r.id,'wait',undefined,undefined,waitRevision(r));}catch(e){this.owner.toast(e.message);}
 }
 textStage(id,r,now){
  if(!eligible(r,now)||!consent(r))return null;
  const kind=stage(r,now);
  if(!kind||this.isSending(id,kind))return null;
  const job=this.job(id,kind,ReservationFlow.revision(r));
  if(!job||(kind==='reminderFirst'&&successful(job)))return kind;
  return null;
 }
 async textReservation(id,r,kind){
  const revision=ReservationFlow.revision(r);
  if(this.textStage(id,r,this.owner.connection.now())!==kind){
   this.paint();return this.owner.toast('Reminder time or status changed. Review the current buttons.');
  }
  if(kind==='reminderFirst')return this.reply(id,ReservationFlow.reminderText(r),this.job(id,kind,revision)?.id);
  try{await this.send(id,kind,undefined,undefined,revision);}catch(e){this.owner.toast(e.message);}
 }
 async poll(force=false){
  const generation=this.generation;
  if(!this.active(generation)||this.pending||!this.key||this.connectBusy)return;
  if(!force&&Date.now()-this.lastPoll<8000)return;
  const request={};this.pending=request;this.lastPoll=Date.now();
  try{
   const result=await this.api('host/state');
   if(this.active(generation)&&this.pending===request)this.adopt(result);
  }catch(e){
   if(!this.active(generation)||this.pending!==request)return;
   const auth=this.handleAuthFailure(e);
   if(auth==='revoked')this.owner.toast('SMS access ended. Ask a manager to reconnect this device.');
   if(auth)return;
   this.online=false;this.verified=false;this.refreshConnect();this.paint();
  }finally{if(this.pending===request)this.pending=null;}
 }
 check(){if(!root.document)return;if(!this.owner.isEntered?.()){document.querySelectorAll('[data-mb-key]').forEach(n=>n.remove());return;}
  if(this.retryRestoreAt&&Date.now()>=this.retryRestoreAt)this.restoreChecked=false;
  if(!this.restoreChecked)void this.restoreDevice();
  if(this.deviceId&&this.storageFailed)void this.retryDeviceSave();
  this.paint();if(!this.restoring)void this.poll();
 }
 card(key,title,heading,detail,actions,keys){keys.add(key);let stack=document.getElementById('reservationAlertStack');if(!stack){stack=node('div');stack.id='reservationAlertStack';stack.className='reservation-alert-stack';document.body.append(stack);}let card=[...stack.children].find(n=>n.dataset.mbKey===key);
 if(!card){card=node('aside');card.className='reservation-flow-alert';card.dataset.mbKey=key;card.setAttribute('role','alert');card.append(node('small'),node('strong'),node('p'),node('div'));card.lastChild.className='actions';stack.append(card);}
 card.children[0].textContent=title;card.children[1].textContent=heading;card.children[2].textContent=detail;
 const buttons=card.lastChild,signature=JSON.stringify(actions.map(a=>[a.label,!!a.disabled]));if(buttons.dataset.signature!==signature){buttons.dataset.signature=signature;buttons.replaceChildren();for(const action of actions){const button=node('button',action.label);button.disabled=!!action.disabled;if(action.reminder)button.dataset.sendReminder=action.reminder;button.onclick=action.run;buttons.append(button);}}
 this.owner.positionReservationAlerts();}
 acknowledge(key){this.seen.add(key);try{localStorage.setItem('fz_mode_b_seen_'+key,'1');}catch(_){}this.paint();}
 wasSeen(key){try{return this.seen.has(key)||localStorage.getItem('fz_mode_b_seen_'+key)==='1';}catch(_){return this.seen.has(key);}}
 reply(id,initialBody='',repeatOf){
  const r=this.owner.reservations?.[id];
  if(!r||!ReservationFlow.phone(r.phone))return this.owner.toast('Invalid customer phone.');
  if(r.date!==HostCore.queueDay(this.owner.connection.now()))return this.owner.toast('SMS is available for today’s reservations only.');
  if(!this.key)return this.owner.toast('SMS NOT CONNECTED · Tap SMS · CONNECT on Reservations or Waiting List.');
  if(!this.verified||!this.online)return this.owner.toast('SMS OFFLINE · Motorola is not connected.');
  if(!canReply(r,this.owner.connection.now()))return this.owner.toast('Guest is no longer eligible for SMS.');
  const revision=ReservationFlow.revision(r);
  this.owner.openDialog(initialBody?'First Text':'Reply to Guest','<p id="modeBReplyTo"></p><textarea id="modeBReplyBody" class="field" rows="5" maxlength="900"></textarea><button id="modeBReplySend" class="primary full">SEND SMS</button><button id="modeBReplyBack" class="full">BACK TO RESERVATIONS</button>');
  document.getElementById('modeBReplyTo').textContent=r.name+' · '+r.phone;
  const requestId=HostCore.uid(),input=document.getElementById('modeBReplyBody'),button=document.getElementById('modeBReplySend');
  input.value=initialBody;
  if(initialBody){
   button.textContent=repeatOf?'SEND FIRST TEXT AGAIN':'SEND FIRST TEXT';
   button.dataset.firstText=id;
   button.closest('dialog')?.addEventListener('close',()=>this.paint(),{once:true});
   // Keep the alert from covering the editor while this same text is open.
   this.paint();
  }
  document.getElementById('modeBReplyBack').onclick=()=>this.owner.openReservations();
  button.onclick=async()=>{
   const body=input.value.trim();if(!body||!button.isConnected||button.disabled)return;
   if(ReservationFlow.revision(this.owner.reservations?.[id])!==revision){this.owner.toast('Reservation changed. Review the current guest details before sending.');this.owner.openReservations();return;}
   if(initialBody&&this.textStage(id,this.owner.reservations?.[id],this.owner.connection.now())!=='reminderFirst'){
    this.paint();return this.owner.toast('First Text is no longer available. Review the current reminder.');
   }
   button.disabled=true;
   try{
    // An edited First Text still follows the same window and appears in the timeline.
    const result=initialBody
     ?await this.send(id,'reminderFirst',body===initialBody?undefined:body,undefined,revision,repeatOf)
     :await this.send(id,'reply',body,requestId,revision);
    if(result&&button.isConnected&&button.closest('dialog')?.open)this.owner.openReservations();
    else if(button.isConnected)button.disabled=false;
   }
   catch(e){this.owner.toast(e.message);button.disabled=false;}
   finally{if(initialBody)this.paint();}
  };
 }
 async conversation(id){const generation=this.generation,r=this.owner.reservations?.[id];if(!r)return;this.owner.openDialog('Guest SMS History','<div id="modeBHistory"></div><button id="modeBReply" class="primary full">REPLY</button><button id="modeBBack" class="full">BACK TO RESERVATIONS</button>');const box=document.getElementById('modeBHistory');
 const draw=(messages,jobs,loaded=false,sentCount)=>{
  if(!box.isConnected||!this.active(generation))return;
  if(ReservationFlow.phone(this.owner.reservations?.[id]?.phone)!==ReservationFlow.phone(r.phone)){
   box.textContent='Guest changed. Open the reservation again.';return;
  }
  box.replaceChildren();
  const chat=[];
  if(loaded){
   const count=Number.isSafeInteger(sentCount)?sentCount:jobs.filter(j=>j.record_id===id&&successful(j)&&j.kind!=='wait').length;
   const total=node('strong',count+' SMS sent · Last 14 days');
   total.className='sms-history-total';box.append(total);
  }
  const when=j=>j.sent_at||j.updated_at||j.created_at||j.startedAt;
  for(const j of jobs.filter(j=>j.record_id===id).sort((a,b)=>when(a)-when(b))){
   const kind=jobKind(j);
   // Older tablets saved the default First Text as an ordinary outgoing reply.
   const name=textNames[kind]||(kind==='reply'&&j.body===ReservationFlow.reminderText(r)?textNames.reminderFirst:null);
   if(!name){
    if(kind==='reply')chat.push({at:when(j),label:'Host · '+this.statusLabel(j.status),body:j.body});
    continue;
   }
   const status=successful(j)?'sent':({queued:'queued',claimed:'sending',failed:'failed',expired:'expired',cancelled:'cancelled'}[j.status]||'status unknown');
   const row=node('div'),at=when(j),stamp=node('time',historyStamp(at));
   if(Number.isFinite(at))stamp.dateTime=new Date(at).toISOString();
   row.className='sms-history-entry'+(!successful(j)&&!['queued','claimed'].includes(j.status)?' is-problem':'');
   row.append(stamp,document.createTextNode(' '),node('span',name+' '+status));box.append(row);
  }
  for(const m of messages)if(m.record_ids.includes(id))chat.push({at:m.received_at,label:'Guest',body:m.body});
  if(!box.children.length)box.append(node('p',this.key?'No reminder texts recorded.':'Connect SMS on Reservations or Waiting List to view history.'));
  if(chat.length){
   const details=node('details');details.className='sms-conversation';
   details.append(node('summary','Conversation ('+chat.length+')'));
   for(const m of chat.sort((a,b)=>a.at-b.at)){
    const item=node('div');item.className='panel-info';
    item.append(node('small',historyStamp(m.at)+' · '+m.label),node('p',m.body||''));
    details.append(item);
   }
   box.append(details);
  }
 };
 draw(this.messages.filter(m=>ReservationFlow.phone(m.phone)===ReservationFlow.phone(r.phone)),this.jobs.filter(j=>j.revision===ReservationFlow.revision(r)));
 if(this.key)void this.api('host/history',{id}).then(result=>draw(result.messages||[],result.jobs||[],true,result.sentCount)).catch(()=>{
  if(box.isConnected&&this.active(generation))box.append(node('p','Could not refresh SMS history. Check Motorola.'));
 });
 document.getElementById('modeBReply').onclick=()=>this.reply(id);
 document.getElementById('modeBBack').onclick=()=>this.owner.openReservations();}

 paint(){
 const o=this.owner;clearTimeout(this.stageTimer);
 if(this.closed||!root.document||!o.isEntered?.())return;
 const now=o.connection.now(),keys=new Set();
 o.refreshReservationTexts?.();
 const editor=document.querySelector('dialog[open] #modeBReplySend[data-first-text]');
 if(editor){
  const id=editor.dataset.firstText,r=o.reservations?.[id];
  editor.disabled=!r||stage(r,now)!=='reminderFirst'||this.isSending(id,'reply')||this.isSending(id,'reminderFirst');
 }
 for(const indicator of document.querySelectorAll('[data-sms-connect]'))indicator.textContent=this.deviceId&&this.storageFailed?'SMS · KEY NOT SAVED':this.authUnverified?'SMS · CHECKING KEY':this.online?'SMS · MOTOROLA ONLINE':this.key?'SMS · MOTOROLA OFFLINE':'SMS · CONNECT';
 const sendAction=(id,kind,revision)=>({
  label:'SEND '+textNames[kind].toUpperCase(),reminder:kind,disabled:this.isSending(id,kind),
  run:async()=>{
   const r=o.reservations?.[id];
   if(!r||ReservationFlow.revision(r)!==revision)return o.toast('Reservation changed. Review the current details.');
   if(this.textStage(id,r,o.connection.now())!==kind){this.paint();return;}
   try{await this.send(id,kind,undefined,undefined,revision);}
   catch(e){if(root.document&&!this.closed)o.toast(e.message);}
  }
 });
 let nextBoundary=Infinity;
 for(const [id,r] of Object.entries(o.reservations||{})){
  const revision=ReservationFlow.revision(r);
  if(eligible(r,now)&&consent(r)){
   const arrival=HostCore.reservationTime(r.date,r.time),unconfirmed='review_'+id+'_'+revision;
   // Wake at the nearest boundary even when there are no new Firebase events.
   // A late booking or resumed tablet shows just its current unsent stage.
   for(const minutes of [120,45,10,0]){
    const at=arrival-minutes*60000;
    if(at>now){nextBoundary=Math.min(nextBoundary,at);break;}
   }
   const k=stage(r,now),job=k&&this.job(id,k,revision),key='reminder_'+id+'_'+revision+'_'+k;
   const due=k&&arrival-now<=120*60000;
   const composing=k==='reminderFirst'&&editor?.dataset.firstText===id;
   if(due&&!job&&!composing&&!this.seen.has(key)){
    const detail=r.people+' guests · '+ReservationFlow.appointmentLabel(r)+' · '+r.phone;
    const actions=[sendAction(id,k,revision),{label:'NOT NOW',run:()=>{this.seen.add(key);this.paint();}}];
    const remaining=Math.ceil((arrival-now)/60000);
    const timeLeft=remaining===120?'2 HOURS':remaining+' MINUTE'+(remaining===1?'':'S');
    this.card(key,'RESERVATION · '+timeLeft+' LEFT',r.name,detail,actions,keys);
   }else if(k&&job&&!successful(job)){
    const resultKey=key+'_'+job.status;
    this.card(resultKey,textNames[k]+' · '+this.statusLabel(job.status),r.name,r.people+' guests · '+r.time+' · '+r.phone,[{label:'GOT IT',run:()=>this.acknowledge(resultKey)}],keys);
   }
   const reply=r.guestReply?.revision===revision?r.guestReply:{};
   if(now>=arrival&&now-arrival<3600000&&!reply.confirmedAt&&!reply.nearbyAt&&!reply.arrivedAt&&!this.wasSeen(unconfirmed))this.card(unconfirmed,'UNCONFIRMED RESERVATION',r.name,r.people+' guests · '+r.time+' · No confirmation received. Review before cancelling.',[{label:'KEEP RESERVATION',run:()=>this.acknowledge(unconfirmed)},{label:'CANCEL',run:async()=>{try{await o.changeReservation(id,r,(current,at)=>{if(!ReservationFlow.active(current)||current.guestReply?.revision===ReservationFlow.revision(current)&&(current.guestReply.confirmedAt||current.guestReply.nearbyAt||current.guestReply.arrivedAt))throw Error('Guest status changed. Review the reservation.');return {...current,status:'cancelled',cancelledAt:at,updatedAt:at};});this.acknowledge(unconfirmed);}catch(e){o.toast(e.message);}}}],keys);
  }
  for(const [changeId,change] of Object.entries(r.customerChanges||{})){const key='modified_'+id+'_'+changeId;if(change.at&&now-change.at<86400000&&!this.wasSeen(key))this.card(key,change.action==='cancel'?'CUSTOMER CANCELLED RESERVATION':'RESERVATION MODIFIED',r.name,change.before.date+' '+change.before.time+' · '+change.before.people+' guests → '+change.after.date+' '+change.after.time+' · '+change.after.people+' guests',[{label:'GOT IT',run:()=>this.acknowledge(key)}],keys);}
 }
 if(Number.isFinite(nextBoundary))this.stageTimer=setTimeout(()=>this.paint(),Math.max(50,nextBoundary-o.connection.now()));
 for(const m of this.messages){const key='inbound_'+m.id;if(this.wasSeen(key))continue;if(HostCore.queueDay(m.received_at)!==HostCore.queueDay(now))continue;
 const matches=(m.alert_ids||m.record_ids||[]).map(id=>[id,o.reservations?.[id]]).filter(([,r])=>canReply(r,now)&&ReservationFlow.phone(r.phone)===ReservationFlow.phone(m.phone));if(!matches.length)continue;
 const heading=matches.map(([,r])=>r.name+' · '+r.people+' guests · '+r.time).join(' / ');
 this.card(key,labels[m.classification]||labels.message,heading,m.phone+' · '+m.body+(m.classification==='nearby'?' · Guest expects to arrive soon.':''),[...matches.map(([id,r])=>({label:matches.length===1?'REPLY':'REPLY · '+r.name+' '+r.time,run:()=>{
  const current=o.reservations?.[id];
  if(!canReply(current,o.connection.now())||ReservationFlow.phone(current.phone)!==ReservationFlow.phone(m.phone))return o.toast('Guest changed. Check the reservation.');
  this.reply(id);
 }})),{label:'GOT IT',run:()=>this.acknowledge(key)}],keys);
 }
 for(const card of document.querySelectorAll('[data-mb-key]'))if(!keys.has(card.dataset.mbKey)||this.wasSeen(card.dataset.mbKey))card.remove();
 const stack=document.getElementById('reservationAlertStack');if(stack&&!stack.children.length)stack.remove();}
}
root.ModeBClient=ModeBClient;
})(globalThis);
