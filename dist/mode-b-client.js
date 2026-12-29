(function(root){'use strict';
const URL='https://juicy-huntsville-reservations.hollyfree85.chatgpt.site/api/mode-b/';
const labels={confirmed:'GUEST CONFIRMED',nearby:'PARTY ARRIVING SOON',arrived:'PARTY REPORTED ARRIVAL',late:'GUEST RUNNING LATE',cancel_request:'CANCELLATION REQUEST',optout:'SMS OPT-OUT',ambiguous:'GUEST MESSAGE · CHECK RESERVATION',message:'NEW CUSTOMER MESSAGE'};
const eligible=(r,now)=>r&&r.date===HostCore.queueDay(now)&&ReservationFlow.phone(r.phone)&&ReservationFlow.active(r)&&!/^done$/i.test(r.status||'');
const consent=r=>{const c=r.smsConsent||r.online?.contactConsent;return !!c?.at&&ReservationFlow.phone(c.phone)===ReservationFlow.phone(r.phone);};
const waitRevision=r=>JSON.stringify([r.id,r.queueDay,r.queueNumber,r.name,r.people,ReservationFlow.phone(r.phone)]);
const smsLabel=status=>({queued:'SMS QUEUED',claimed:'SMS SENDING',sent:'SMS SENT',delivered:'SMS DELIVERED',failed:'SMS FAILED',uncertain:'SMS STATUS UNKNOWN · CHECK MOTOROLA',expired:'SMS EXPIRED',cancelled:'SMS CANCELLED'}[status]||'');
const stage=(r,now)=>{const minutes=(HostCore.reservationTime(r.date,r.time)-now)/60000;return minutes>10&&minutes<=45?'reminder45':minutes>0&&minutes<=10?'reminder10':null;};
const canReply=(r,now)=>r&&r.date===HostCore.queueDay(now)&&ReservationFlow.phone(r.phone)&&
 !/seated|complete|no.?show|done|deleted/i.test(r.status||'');
const validState=value=>typeof value?.online==='boolean'&&Array.isArray(value.jobs)&&Array.isArray(value.messages);
const connectionKey='fz_mode_b_host_key';
function node(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
class ModeBClient{
 constructor(owner){
  this.owner=owner;this.jobs=[];this.messages=[];this.online=false;this.verified=false;
  this.generation=0;this.pending=null;this.lastPoll=0;this.key='';this.closed=false;
  this.seen=new Set();this.sending=new Set();this.watchedJobs=new Set();this.submitted=new Map();
  this.timer=setInterval(()=>this.check(),8000);
  try{this.key=sessionStorage.getItem(connectionKey)||'';}catch(_){}
 }
 active(generation){return !!root.document&&!this.closed&&this.owner.isEntered?.()&&generation===this.generation;}
 reset(){
  this.clearRecovery();
  this.connectBusy=null;this.deviceId='';this.deviceName='';this.storageFailed=false;this.retryRestoreAt=0;this.restoring=null;this.restoreChecked=false;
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
 async restoreDevice(){
  const generation=this.generation;
  if(this.restoring||this.restoreChecked||this.connectBusy||!this.active(generation))return;
  this.restoreChecked=true;
  const task={};this.restoring=task;
  try{
   const record=await root.FZSmsDeviceStore?.read();
   if(!this.active(generation)||this.restoring!==task)return;
   this.retryRestoreAt=0;this.storageFailed=false;
   if(record){
    this.reset();this.restoreChecked=true;
    this.deviceId=record.id;this.deviceName=record.name;this.key=record.key;
    try{sessionStorage.removeItem(connectionKey);}catch(_){}
    this.refreshConnect();this.paint();
    void this.poll(true);
   }
  }catch(_){
   // Never lose a working legacy session on browsers with storage disabled.
   if(this.active(generation)&&this.restoring===task){
    this.storageFailed=true;this.retryRestoreAt=Date.now()+30000;
    this.refreshConnect();
   }
  }finally{
   if(this.restoring===task){this.restoring=null;if(this.key&&this.active(generation))void this.poll();}
  }
 }
 revokeLocal(){
  const id=this.deviceId;
  this.disconnect();
  this.restoreChecked=true;
  if(id)void root.FZSmsDeviceStore?.clear(id).catch(()=>{});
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
   recovery.replaceChildren(node('p','Save privately. This key can restore this device after clearing browser data. It is shown once.'),code,hide);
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
   this.deviceName+' · '+(this.storageFailed?'Not saved. Keep the Host key and allow site storage.':'Saved on this browser · No expiration'):
   this.key?'Temporary key · Use a permanent Host key to stay connected after restart.':
   this.storageFailed?'Cannot access saved activation. Check site storage. Retrying automatically.':'';
  const activate=document.getElementById('modeBActivate');
  if(activate)activate.hidden=!!this.deviceId&&!this.storageFailed;
  if(!this.key||this.connectBusy)return;
  status.textContent=!this.verified?'Checking Motorola connection…':this.online?'CONNECTED · MOTOROLA ONLINE':'CONNECTED · MOTOROLA OFFLINE';
 }
 connect(){
  if(!this.active(this.generation))return;
  if(this.retryRestoreAt&&!this.key&&!this.restoring){this.restoreChecked=false;void this.restoreDevice();}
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
   const permanent=create||/^H-[A-HJ-NP-Z2-9]{32}$/.test(key);
   if(this.deviceId&&this.key!==key&&!this.storageFailed){
    status.textContent='Already activated. Disconnect this session before changing keys.';return;
   }
   const busy={};this.connectBusy=busy;
   this.restoring=null;
   const generation=this.generation;
   const valid=()=>this.active(generation)&&visible()&&(!create||this.owner.isManager?.());
   input.value='';if(grant)grant.value='';
   submit.disabled=true;pair.disabled=true;if(enroll)enroll.disabled=true;
   status.textContent=create?'Activating this device…':'Checking Host key…';
   try{
    if(permanent){
     try{await root.FZSmsDeviceStore.read();}
     catch(_){throw Error('Cannot save activation. Use a regular browser with site storage enabled.');}
     if(!valid())return;
    }
    let record=null,result=null;
    if(create){
     const issued=await this.api('host/activate',{name},key);
     if(!valid())return;
     if(!/^H-[A-HJ-NP-Z2-9]{32}$/.test(issued.token)||!issued.id||!issued.name)throw Error('Activation failed.');
     key=issued.token;record={key,id:issued.id,name:issued.name};
    }else{
     result=await this.api('host/state',{},key);
     if(!valid())return;
     if(!validState(result))throw Error('Could not verify this connection.');
     if(permanent){
      if(!result.device?.id||!result.device.name)throw Error('Device verification failed.');
      record={key,id:result.device.id,name:result.device.name};
     }
    }
    let failed=false;
    if(record){
     try{await root.FZSmsDeviceStore.save(record,valid);}
     catch(_){failed=true;}
     if(!valid())return;
     if(!failed){try{void root.navigator?.storage?.persist?.().catch(()=>{});}catch(_){}}
    }
    this.reset();this.restoreChecked=true;this.key=key;
    if(record){
     this.deviceId=record.id;this.deviceName=record.name;this.storageFailed=failed;
     try{sessionStorage.removeItem(connectionKey);}catch(_){}
    }else{
     try{sessionStorage.setItem(connectionKey,key);}catch(_){}
    }
    hideEnrollment();
    this.connectBusy=null;
    if(create)this.showRecovery(key);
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
   status.textContent=saved?'Disconnected for this session. Reopen the Board to reconnect.':'Disconnected';
  };
  this.refreshConnect();if(this.key)void this.poll(true);
 }
 adopt(result){
  if(!root.document||this.closed)return;
  if(!validState(result))throw Error('SMS connection unavailable.');
  this.verified=true;this.online=result.online;this.jobs=result.jobs;this.messages=result.messages;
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
  return this.jobs.find(j=>j.record_id===id&&j.kind===kind&&j.revision===revision);
 }
 waitingJob(r){return this.job(r.id,'wait',waitRevision(r));}
 statusLabel(status){return smsLabel(status)||smsLabel('uncertain');}
 isSending(id,kind){return this.sending.has(id+'|'+kind);}
 async send(id,kind,body,requestId,revision){
  const generation=this.generation,lock=id+'|'+kind;
  if(!this.key)throw Error('SMS NOT CONNECTED · Tap SMS · CONNECT on Reservations or Waiting List.');
  if(!this.active(generation))return null;
  if(this.sending.has(lock))return null;
  const existing=this.job(id,kind,revision);
  if(existing&&(kind!=='reply'||['queued','claimed','uncertain'].includes(existing.status))){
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
  this.sending.add(lock);this.owner.onModeBUpdate?.();
  try{
   const result=await this.api('host/send',{id,kind,expectedRevision:revision,...(body?{body,requestId}: {})});
   if(!this.active(generation))return null;
   if(!result.id||!smsLabel(result.status))throw Error('Unknown response.');
   const job={id:result.id,record_id:id,kind,revision,status:result.status,startedAt};
   this.submitted.set(lock,job);
   if(['queued','claimed'].includes(result.status))this.watchedJobs.add(result.id);
   this.owner.toast(smsLabel(result.status));this.paint();return result;
  }catch(error){
   if(!this.active(generation))return null;
   if(error.status===401)this.revokeLocal();else if(error.status===403)this.disconnect();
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
 async textReservation(id,r){
  const now=this.owner.connection.now(),kind=eligible(r,now)&&consent(r)&&stage(r,now);
  if(!kind)return this.reply(id,ReservationFlow.reminderText(r));
  try{await this.send(id,kind,undefined,undefined,ReservationFlow.revision(r));}catch(e){this.owner.toast(e.message);}
 }
 async poll(force=false){
  const generation=this.generation;
  if(!this.active(generation)||this.pending||!this.key||this.connectBusy)return;
  if(!force&&Date.now()-this.lastPoll<8000)return;
  const request={};this.pending=request;this.lastPoll=Date.now();
  try{
   const result=await this.api('host/state');
   if(this.active(generation))this.adopt(result);
  }catch(e){
   if(!this.active(generation))return;
   if(e.status===401){
    this.revokeLocal();
    const status=document.getElementById('modeBConnectionStatus');
    if(status)status.textContent='Host key revoked or invalid.';
    this.owner.toast('SMS access ended. Ask a manager to reconnect this device.');return;
   }
   this.online=false;this.verified=false;this.refreshConnect();this.paint();
  }finally{if(this.pending===request)this.pending=null;}
 }
 check(){if(!root.document)return;if(!this.owner.isEntered?.()){document.querySelectorAll('[data-mb-key]').forEach(n=>n.remove());return;}
  if(this.retryRestoreAt&&Date.now()>=this.retryRestoreAt)this.restoreChecked=false;
  if(!this.restoreChecked)void this.restoreDevice();
  this.paint();if(!this.restoring)void this.poll();
 }
 card(key,title,heading,detail,actions,keys){keys.add(key);let stack=document.getElementById('reservationAlertStack');if(!stack){stack=node('div');stack.id='reservationAlertStack';stack.className='reservation-alert-stack';document.body.append(stack);}let card=[...stack.children].find(n=>n.dataset.mbKey===key);
 if(!card){card=node('aside');card.className='reservation-flow-alert';card.dataset.mbKey=key;card.setAttribute('role','alert');card.append(node('small'),node('strong'),node('p'),node('div'));card.lastChild.className='actions';stack.append(card);}
 card.children[0].textContent=title;card.children[1].textContent=heading;card.children[2].textContent=detail;
 const buttons=card.lastChild,signature=JSON.stringify(actions.map(a=>[a.label,!!a.disabled]));if(buttons.dataset.signature!==signature){buttons.dataset.signature=signature;buttons.replaceChildren();for(const action of actions){const button=node('button',action.label);button.disabled=!!action.disabled;button.onclick=action.run;buttons.append(button);}}
 this.owner.positionReservationAlerts();}
 acknowledge(key){this.seen.add(key);try{localStorage.setItem('fz_mode_b_seen_'+key,'1');}catch(_){}this.paint();}
 wasSeen(key){try{return this.seen.has(key)||localStorage.getItem('fz_mode_b_seen_'+key)==='1';}catch(_){return this.seen.has(key);}}
 reply(id,initialBody=''){
  const r=this.owner.reservations?.[id];
  if(!r||!ReservationFlow.phone(r.phone))return this.owner.toast('Invalid customer phone.');
  if(r.date!==HostCore.queueDay(this.owner.connection.now()))return this.owner.toast('SMS is available for today’s reservations only.');
  if(!this.key)return this.owner.toast('SMS NOT CONNECTED · Tap SMS · CONNECT on Reservations or Waiting List.');
  if(!this.verified||!this.online)return this.owner.toast('SMS OFFLINE · Motorola is not connected.');
  if(!canReply(r,this.owner.connection.now()))return this.owner.toast('Guest is no longer eligible for SMS.');
  const revision=ReservationFlow.revision(r);
  this.owner.openDialog('Reply to Guest','<p id="modeBReplyTo"></p><textarea id="modeBReplyBody" class="field" rows="5" maxlength="900"></textarea><button id="modeBReplySend" class="primary full">SEND SMS</button><button id="modeBReplyBack" class="full">BACK TO RESERVATIONS</button>');
  document.getElementById('modeBReplyTo').textContent=r.name+' · '+r.phone;
  const requestId=HostCore.uid(),input=document.getElementById('modeBReplyBody'),button=document.getElementById('modeBReplySend');
  input.value=initialBody;
  document.getElementById('modeBReplyBack').onclick=()=>this.owner.openReservations();
  button.onclick=async()=>{
   const body=input.value.trim();if(!body||!button.isConnected||button.disabled)return;
   if(ReservationFlow.revision(this.owner.reservations?.[id])!==revision){this.owner.toast('Reservation changed. Review the current guest details before sending.');this.owner.openReservations();return;}
   button.disabled=true;
   try{
    const result=await this.send(id,'reply',body,requestId,revision);
    if(result&&button.isConnected&&button.closest('dialog')?.open)this.owner.openReservations();
    else if(button.isConnected)button.disabled=false;
   }
   catch(e){this.owner.toast(e.message);button.disabled=false;}
  };
 }
 async conversation(id){const generation=this.generation,r=this.owner.reservations?.[id];if(!r)return;this.owner.openDialog('Guest SMS History','<div id="modeBHistory"></div><button id="modeBReply" class="primary full">REPLY</button><button id="modeBManualConfirm" class="full">MARK CONFIRMED FROM SMS</button><button id="modeBManualNearby" class="full">MARK NEARBY FROM SMS</button><button id="modeBBack" class="full">BACK TO RESERVATIONS</button>');const box=document.getElementById('modeBHistory');
 const draw=(messages,jobs)=>{
  if(!box.isConnected||!this.active(generation))return;
  if(ReservationFlow.phone(this.owner.reservations?.[id]?.phone)!==ReservationFlow.phone(r.phone)){box.textContent='Guest changed. Open the reservation again.';return;}box.replaceChildren();for(const m of [...messages].reverse().filter(m=>m.record_ids.includes(id))){const item=node('div');item.className='panel-info';item.append(node('small',new Date(m.received_at).toLocaleString('en-US',{timeZone:'America/Chicago'})),node('p',m.body));box.append(item);}for(const j of [...jobs].reverse().filter(j=>j.record_id===id)){const item=node('div');item.append(node('p',j.kind.replace('reminder','Reminder ')+' · '+this.statusLabel(j.status)));if(j.body)item.append(node('p',j.body));box.append(item);}if(!box.children.length)box.append(node('p',this.key?'No SMS recorded.':'Connect SMS on Reservations or Waiting List to view replies.'));};
 draw(this.messages.filter(m=>ReservationFlow.phone(m.phone)===ReservationFlow.phone(r.phone)),this.jobs.filter(j=>j.revision===ReservationFlow.revision(r)));
 if(this.key)void this.api('host/history',{id}).then(result=>draw(result.messages||[],result.jobs||[])).catch(()=>{
  if(box.isConnected&&this.active(generation))box.append(node('p','Could not refresh SMS history. Check Motorola.'));
 });
 document.getElementById('modeBReply').onclick=()=>this.reply(id);
 const mark=async(field)=>{if(!confirm('Have you checked the actual SMS reply from this guest?'))return;try{await this.owner.changeReservation(id,r,(current,at)=>{if(!ReservationFlow.active(current)||current.date!==HostCore.queueDay(at))throw Error('This guest is no longer eligible.');const revision=ReservationFlow.revision(current),prior=current.guestReply?.revision===revision?current.guestReply:{};return {...current,guestReply:{...prior,revision,source:'manual',[field]:at,...(field==='nearbyAt'?{confirmedAt:at}:{})},updatedAt:at};},{modeBManualReply:true});this.owner.openReservations();}catch(e){this.owner.toast(e.message);}};
 document.getElementById('modeBManualConfirm').onclick=()=>mark('confirmedAt');document.getElementById('modeBManualNearby').onclick=()=>mark('nearbyAt');document.getElementById('modeBBack').onclick=()=>this.owner.openReservations();}

 paint(){const o=this.owner;if(!root.document||!o.isEntered?.())return;const now=o.connection.now(),keys=new Set();
 for(const indicator of document.querySelectorAll('[data-sms-connect]'))indicator.textContent=this.online?'SMS · MOTOROLA ONLINE':this.key?'SMS · MOTOROLA OFFLINE':'SMS · CONNECT';
 const sendAction=(id,kind,revision)=>({label:'SEND SMS',disabled:this.isSending(id,kind),run:async()=>{const r=o.reservations?.[id];if(!r||ReservationFlow.revision(r)!==revision)return o.toast('Reservation changed. Review the current details.');try{await this.send(id,kind,undefined,undefined,revision);}catch(e){if(root.document&&!this.closed)o.toast(e.message);}}});
 for(const [id,r] of Object.entries(o.reservations||{})){
  const revision=ReservationFlow.revision(r);
  if(eligible(r,now)&&consent(r)){
   const k=stage(r,now),job=k&&this.job(id,k,revision),key='reminder_'+id+'_'+revision+'_'+k;
   if(k&&!job)this.card(key,k==='reminder45'?'RESERVATION · 45 MINUTES':'RESERVATION · 10 MINUTES',r.name,r.people+' guests · '+r.time+' · '+r.phone,[sendAction(id,k,revision)],keys);
   else if(k&&job&&!['sent','delivered'].includes(job.status)){
    const resultKey=key+'_'+job.status;
    this.card(resultKey,this.statusLabel(job.status),r.name,r.people+' guests · '+r.time+' · '+r.phone,[{label:'GOT IT',run:()=>this.acknowledge(resultKey)}],keys);
   }
   const reply=r.guestReply?.revision===revision?r.guestReply:{};
   const arrival=HostCore.reservationTime(r.date,r.time),unconfirmed='review_'+id+'_'+revision;
   if(now>=arrival&&now-arrival<3600000&&!reply.confirmedAt&&!reply.nearbyAt&&!reply.arrivedAt&&!this.wasSeen(unconfirmed))this.card(unconfirmed,'UNCONFIRMED RESERVATION',r.name,r.people+' guests · '+r.time+' · No confirmation received. Review before cancelling.',[{label:'KEEP RESERVATION',run:()=>this.acknowledge(unconfirmed)},{label:'CANCEL',run:async()=>{try{await o.changeReservation(id,r,(current,at)=>{if(!ReservationFlow.active(current)||current.guestReply?.revision===ReservationFlow.revision(current)&&(current.guestReply.confirmedAt||current.guestReply.nearbyAt||current.guestReply.arrivedAt))throw Error('Guest status changed. Review the reservation.');return {...current,status:'cancelled',cancelledAt:at,updatedAt:at};});this.acknowledge(unconfirmed);}catch(e){o.toast(e.message);}}}],keys);
  }
  for(const [changeId,change] of Object.entries(r.customerChanges||{})){const key='modified_'+id+'_'+changeId;if(change.at&&now-change.at<86400000&&!this.wasSeen(key))this.card(key,change.action==='cancel'?'CUSTOMER CANCELLED RESERVATION':'RESERVATION MODIFIED',r.name,change.before.date+' '+change.before.time+' · '+change.before.people+' guests → '+change.after.date+' '+change.after.time+' · '+change.after.people+' guests',[{label:'GOT IT',run:()=>this.acknowledge(key)}],keys);}
 }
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
