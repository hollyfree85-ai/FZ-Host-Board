(function(root){'use strict';
class HostCommunications{
 constructor(o){Object.assign(this,o);this.device=localStorage.getItem('fz_host_next_device')||HostCore.uid();localStorage.setItem('fz_host_next_device',this.device);this.peers={};this.messages={};this.unsubs=[];this.recorder=null;this.call=null;this.incoming=null;this.lastShout='';}
 watch(ref,fn,event='value'){const listener=snap=>{if(!this.closed&&root.document)fn(snap);};ref.on(event,listener,e=>{if(!this.closed&&root.document)this.toast(e.message);});this.unsubs.push(()=>ref.off(event,listener));}
 start(){this.closed=false;const base=this.connection.ref;this.watch(base.child('reservations'),snap=>{this.reservations=snap.val()||{};this.onReservationsChange?.();this.drawReservations?.();this.reservationLog?.render();this.reservationAlertCheck();});this.modeB=root.ModeBClient&&!this.guestListsPaused?new root.ModeBClient(this):null;this.reservationWatching=true;this.reservationAlertTimer=setInterval(()=>this.reservationAlertCheck(),30000);this.reservationResume=()=>{this.drawReservations?.();this.reservationAlertCheck();};for(const event of ['focus','online'])root.addEventListener(event,this.reservationResume);document.addEventListener('visibilitychange',this.reservationResume);this.reservationDialogObserver=new MutationObserver(()=>this.positionReservationAlerts());this.reservationDialogObserver.observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
  if(this.teamToolsHidden)return;
  this.presence=base.child('presence/'+this.device);this.presence.onDisconnect().remove();this.publishPresence();this.presenceTimer=setInterval(()=>this.publishPresence(),20000);this.watch(base.child('presence'),s=>this.peers=s.val()||{});this.watch(base.child('messages').orderByKey().limitToLast(80),s=>{this.messages=s.val()||{};this.drawMessages();});this.watch(base.child('inbox/'+this.device),s=>{const v=s.val();if(!v||v.expiresAt<this.connection.now())return;const id=s.key;if(this.call||this.incoming){void base.child('calls/'+id).update({state:'busy'});return;}this.incoming={...v,id};this.incomingDialog();},'child_added');this.watch(base.child('shout'),s=>{const v=s.val();if(!v||v.id===this.lastShout||v.expiresAt<this.connection.now())return;this.lastShout=v.id;const layer=document.createElement('div');layer.className='shout';const text=document.createElement('span');text.textContent=v.text;const button=document.createElement('button');button.textContent='GOT IT';button.onclick=()=>layer.remove();layer.append(text,button);document.body.appendChild(layer);setTimeout(()=>layer.remove(),Math.max(0,v.expiresAt-this.connection.now()));});}
 publishPresence(){if(!this.presence||!this.connection.connected)return;void this.presence.set({role:this.getRole(),online:true,seenAt:this.connection.now(),device:this.device}).catch(()=>{});}
 openChat(){const e=this.escape;this.openDialog('Manager Chat / Voice / Call',`<div class="actions"><button id="recordVN">RECORD VOICE NOTE</button><button id="startAudioCall">AUDIO CALL</button><button id="startVideoCall">VIDEO CALL</button>${this.call?'<button id="resumeCall">OPEN ACTIVE CALL</button>':''}</div><div id="chatMessages" class="chat-list"></div><form id="chatForm" class="chat-input"><input id="chatText" aria-label="Chat message" maxlength="1000" placeholder="Message to the team…" required><button class="primary">SEND</button></form><label for="callTarget">Call recipient · connected devices</label><select id="callTarget" class="field">${Object.values(this.peers).filter(p=>p.device!==this.device&&p.online&&this.connection.now()-p.seenAt<60000).map(p=>`<option value="${e(p.device)}">${e(p.role)} · ${e(p.device.slice(0,6))}</option>`).join('')}</select>`);this.drawMessages();document.getElementById('chatForm').onsubmit=async event=>{event.preventDefault();const input=document.getElementById('chatText'),text=input.value.trim();if(!text)return;try{await this.sendMessage({text});input.value='';}catch(e){this.toast(e.message);}};document.getElementById('recordVN').onclick=()=>this.recordVoice();document.getElementById('startAudioCall').onclick=()=>this.startCall(false);document.getElementById('startVideoCall').onclick=()=>this.startCall(true);if(document.getElementById('resumeCall'))document.getElementById('resumeCall').onclick=()=>this.callDialog();}
 drawMessages(){const box=document.getElementById('chatMessages');if(!box)return;const e=this.escape;box.innerHTML=Object.values(this.messages).sort((a,b)=>a.at-b.at).map(m=>`<div class="message"><small>${e(m.from)} · ${new Date(m.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}</small>${m.voice?`<button data-voice="${e(m.id)}">▶ PLAY VOICE NOTE</button>`:`<p>${e(m.text)}</p>`}</div>`).join('');box.scrollTop=box.scrollHeight;box.querySelectorAll('[data-voice]').forEach(b=>b.onclick=async()=>{try{const s=await this.connection.ref.child('voice/'+b.dataset.voice).get(),v=s.val();if(!v||!/^data:audio\//.test(v.data))throw Error('Voice note is unavailable.');const player=document.createElement('audio');player.controls=true;player.src=v.data;b.replaceWith(player);await player.play();}catch(e){this.toast(e.message);}});}
 async sendMessage(fields,voiceData){if(!this.connection.connected)throw Error('Not connected.');const at=this.connection.now(),id='msg_'+at+'_'+HostCore.uid(),message={id,from:this.getRole(),device:this.device,at,...fields},patch={['messages/'+id]:message};if(voiceData)patch['voice/'+id]={data:voiceData,at};await this.connection.ref.update(patch);this.toast('MESSAGE SENT');const oldest=Object.keys(this.messages).sort().slice(0,-79);if(oldest.length){const cleanup={};oldest.forEach(key=>{cleanup['messages/'+key]=null;cleanup['voice/'+key]=null;});void this.connection.ref.update(cleanup).catch(()=>{});}}
 async recordVoice(){if(this.recorder?.state==='recording'){this.recorder.stop();return;}try{if(!navigator.mediaDevices?.getUserMedia||!root.MediaRecorder)throw Error('Voice recording is not supported in this browser.');const stream=await navigator.mediaDevices.getUserMedia({audio:true}),type=['audio/webm;codecs=opus','audio/mp4','audio/webm'].find(t=>MediaRecorder.isTypeSupported(t)),rec=new MediaRecorder(stream,type?{mimeType:type}:{}),chunks=[];this.recorder=rec;const button=document.getElementById('recordVN');if(button){button.textContent='STOP + SEND VOICE NOTE';button.classList.add('recording');}rec.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};rec.onstop=async()=>{stream.getTracks().forEach(t=>t.stop());clearTimeout(this.recordTimer);this.recorder=null;if(button){button.textContent='RECORD VOICE NOTE';button.classList.remove('recording');}try{const blob=new Blob(chunks,{type:rec.mimeType||'audio/mp4'});if(blob.size>1500000)throw Error('Voice note is too large. Record a shorter message.');const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});await this.sendMessage({voice:true},data);}catch(e){this.toast(e.message);}};rec.start();this.recordTimer=setTimeout(()=>{if(rec.state==='recording')rec.stop();},60000);}catch(e){this.toast(e.message);}}
 async buildPeer(video,side,id){if(!navigator.mediaDevices?.getUserMedia||!root.RTCPeerConnection)throw Error('Calls require a browser with camera/microphone support.');const stream=await navigator.mediaDevices.getUserMedia({audio:true,video}),pc=new RTCPeerConnection({iceServers:this.connection.config.rtcIceServers||[{urls:'stun:stun.l.google.com:19302'}]}),session={id,side,video,pc,stream,seen:new Set(),remoteSet:false,settingRemote:false,published:side==='callee',localIce:[]};stream.getTracks().forEach(track=>pc.addTrack(track,stream));pc.onicecandidate=event=>{if(event.candidate){const value=event.candidate.toJSON();if(!session.published)session.localIce.push(value);else void this.connection.ref.child('calls/'+id+'/ice/'+side).push(value).catch(()=>{});}};pc.ontrack=event=>{session.remoteStream=event.streams[0];const remote=document.getElementById('remoteVideo');if(remote){remote.srcObject=session.remoteStream;void remote.play().catch(()=>{});}};pc.onconnectionstatechange=()=>{const el=document.getElementById('callStatus');if(el)el.textContent=pc.connectionState==='connected'?'CALL CONNECTED':pc.connectionState.toUpperCase();if(['failed','closed'].includes(pc.connectionState)&&this.call===session)void this.endCall();};this.call=session;return session;}
 async startCall(video){if(this.call)return this.callDialog();const to=document.getElementById('callTarget')?.value;if(!to)return this.toast('No other connected device is available.');try{const id='call_'+this.connection.now()+'_'+HostCore.uid(),session=await this.buildPeer(video,'caller',id);session.to=to;const offer=await session.pc.createOffer();await session.pc.setLocalDescription(offer);const at=this.connection.now();await this.connection.ref.update({['calls/'+id]:{id,from:this.device,fromRole:this.getRole(),to,video,offer:{type:offer.type,sdp:offer.sdp},state:'ringing',at,expiresAt:at+60000},['inbox/'+to+'/'+id]:{id,from:this.device,fromRole:this.getRole(),video,at,expiresAt:at+60000}});session.published=true;session.localIce.forEach(c=>void this.connection.ref.child('calls/'+id+'/ice/caller').push(c).catch(()=>{}));session.localIce=[];this.listenCall(session);this.callDialog();this.ringTimer=setTimeout(()=>{if(this.call===session&&session.pc.connectionState!=='connected')void this.endCall();},65000);}catch(e){this.toast(e.message);if(this.call)void this.endCall();}}
 incomingDialog(){const c=this.incoming;this.openDialog('Incoming '+(c.video?'Video':'Audio')+' Call',`<h3>${this.escape(c.fromRole)}</h3><p class="helper">A connected team device is calling.</p><div class="actions"><button id="acceptIncoming" class="primary">ANSWER</button><button id="declineIncoming" class="danger">DECLINE</button></div>`);document.getElementById('acceptIncoming').onclick=()=>this.acceptCall();document.getElementById('declineIncoming').onclick=()=>this.declineCall();}
 async acceptCall(){const incoming=this.incoming;if(!incoming)return;try{const raw=(await this.connection.ref.child('calls/'+incoming.id).get()).val();if(!raw||raw.state!=='ringing'||raw.expiresAt<this.connection.now())throw Error('The call has ended.');const session=await this.buildPeer(raw.video,'callee',raw.id);session.to=raw.from;await session.pc.setRemoteDescription(raw.offer);session.remoteSet=true;const answer=await session.pc.createAnswer();await session.pc.setLocalDescription(answer);await this.connection.ref.child('calls/'+raw.id).update({answer:{type:answer.type,sdp:answer.sdp},state:'answered'});await this.connection.ref.child('inbox/'+this.device+'/'+raw.id).remove();this.incoming=null;this.listenCall(session);this.callDialog();}catch(e){this.toast(e.message);if(this.call)void this.endCall();}}
 listenCall(session){const ref=this.connection.ref.child('calls/'+session.id);session.listener=async snap=>{const data=snap.val();if(!data||['ended','declined','busy'].includes(data.state)){if(this.call===session)await this.endCall(false);return;}try{if(session.side==='caller'&&data.answer&&!session.remoteSet&&!session.settingRemote){session.settingRemote=true;await session.pc.setRemoteDescription(data.answer);session.remoteSet=true;session.settingRemote=false;}if(session.remoteSet){const other=session.side==='caller'?'callee':'caller';for(const [key,candidate]of Object.entries(data.ice?.[other]||{}))if(!session.seen.has(key)){session.seen.add(key);await session.pc.addIceCandidate(candidate);}}}catch(e){this.toast('Call connection: '+e.message);}};ref.on('value',session.listener);session.callRef=ref;}
 callDialog(){const s=this.call;if(!s)return;this.openDialog(s.video?'Video Call':'Audio Call','<p id="callStatus">CONNECTING…</p><video id="remoteVideo" autoplay playsinline></video><video id="localVideo" autoplay playsinline muted></video><button id="endCall" class="danger full">END CALL</button>');document.getElementById('localVideo').srcObject=s.stream;if(s.remoteStream)document.getElementById('remoteVideo').srcObject=s.remoteStream;document.getElementById('endCall').onclick=()=>this.endCall();}
 async declineCall(){const c=this.incoming;if(!c)return;await this.connection.ref.child('calls/'+c.id).update({state:'declined'});await this.connection.ref.child('inbox/'+this.device+'/'+c.id).remove();this.incoming=null;this.closeDialog();}
 async endCall(notify=true){const s=this.call;if(!s)return;this.call=null;clearTimeout(this.ringTimer);s.callRef?.off('value',s.listener);s.pc.onconnectionstatechange=null;s.pc.close();s.stream.getTracks().forEach(t=>t.stop());if(notify)try{await this.connection.ref.child('calls/'+s.id).update({state:'ended'});}catch(_){}const patch={['inbox/'+this.device+'/'+s.id]:null};if(s.to)patch['inbox/'+s.to+'/'+s.id]=null;void this.connection.ref.update(patch).catch(()=>{});setTimeout(()=>void this.connection.ref.child('calls/'+s.id).remove().catch(()=>{}),5000);this.closeDialog();this.toast('CALL ENDED');}
 async purgeExpiredReservations(){if(this.purgingReservations)return;this.purgingReservations=true;try{for(const [id,r]of Object.entries(this.reservations||{})){if(!HostCore.reservationUndoExpired(r,this.connection.now()))continue;await this.connection.ref.child('reservations/'+id).transaction(current=>HostCore.reservationUndoExpired(current,this.connection.now())?null:undefined,undefined,false);}}catch(_){}finally{this.purgingReservations=false;}}
 reservationAlertCheck(){
  if(!root.document)return;
  void this.purgeExpiredReservations();if(document.getElementById('modal')?.open&&document.getElementById('reservationUndoList'))this.drawReservationUndo?.();
  if(this.isEntered&&!this.isEntered()){document.getElementById('reservationAlertStack')?.remove();return;}
  if(this.reservationListExpiresAt<=this.connection.now())this.drawReservations?.();
  const alerts=ReservationFlow.alerts(this.reservations,this.connection.now()),keys=new Set(alerts.map(a=>'fz_res_flow_'+a.key));
  for(const card of document.querySelectorAll('#reservationAlertStack [data-alert-key]'))if(!keys.has(card.dataset.alertKey))card.remove();
  const stack=document.getElementById('reservationAlertStack');if(stack&&!stack.children.length)stack.remove();
  for(const alert of alerts)this.showReservationAlert(alert);
  this.positionReservationAlerts();this.modeB?.check();
 }
 positionReservationAlerts(){
  if(!root.document)return;
  const stack=document.getElementById('reservationAlertStack');if(!stack)return;
  const dialogs=[...document.querySelectorAll('dialog[open]')],parent=dialogs.at(-1)||document.body;
  if(stack.parentElement!==parent)parent.appendChild(stack);
 }
 showReservationAlert(alert){
  const key='fz_res_flow_'+alert.key;this.shownReservationAlerts??=new Set();if(this.shownReservationAlerts.has(key))return;
  try{if(localStorage.getItem(key))return;}catch(_){}
  let stack=document.getElementById('reservationAlertStack');
  if(!stack){stack=document.createElement('div');stack.id='reservationAlertStack';stack.className='reservation-alert-stack';document.body.appendChild(stack);}
  const existing=[...stack.children].find(card=>card.dataset.alertKey===key);
  const update=card=>{card.querySelector('small').textContent=alert.title;card.querySelector('strong').textContent=alert.name;card.querySelector('p').textContent=Number(alert.people)+' guests · '+ReservationFlow.appointmentLabel(alert)+' · Huntsville. '+alert.detail;};
  if(existing){update(existing);return;}
  const card=document.createElement('aside');card.className='reservation-flow-alert';card.dataset.alertKey=key;card.setAttribute('role','alert');
  card.innerHTML='<small></small><strong></strong><p></p><div class="actions"><button data-review>VIEW RESERVATION</button><button data-ack>GOT IT</button></div>';update(card);
  const acknowledge=()=>{this.shownReservationAlerts.add(key);try{localStorage.setItem(key,'seen');}catch(_){}card.remove();if(!stack.children.length)stack.remove();};
  card.querySelector('[data-ack]').onclick=acknowledge;card.querySelector('[data-review]').onclick=()=>{acknowledge();this.openReservationDetails(alert.id);};
  stack.appendChild(card);this.positionReservationAlerts();this.reservationSound?.();
  if(typeof Notification!=='undefined'&&Notification.permission==='granted')try{new Notification(alert.title,{body:alert.name+' · '+alert.people+' guests · '+ReservationFlow.appointmentLabel(alert),tag:key,silent:true,icon:'./icon-192.png'});}catch(_){}
 }
 async syncReservationSms(id){if(!this.connection.connected||typeof fetch!=='function')return;try{await fetch('https://juicy-huntsville-reservations.hollyfree85.chatgpt.site/api/sms/sync?id='+encodeURIComponent(id),{method:'POST',signal:AbortSignal.timeout(10000)});}catch(_){} }
 async enableReservationAlerts(){if(typeof Notification==='undefined')return this.toast('This browser supports in-app reservation reminders only.');try{const granted=await Notification.requestPermission();this.refreshNotificationButton?.();this.toast(granted==='granted'?'RESERVATION NOTIFICATIONS ENABLED':'In-app reservation reminders remain active while the app is open.');}catch(e){this.toast(e.message);}}

 updateReservationTexts(card,r,now){
  const kind=r&&this.modeB?.textStage(card.dataset.resRow,r,now);
  for(const button of card.querySelectorAll('[data-res-sms]')){
   const disabled=button.dataset.resSms!==kind;
   if(button.disabled!==disabled)button.disabled=disabled;
  }
 }
 refreshReservationTexts(){
  const list=document.getElementById('reservationList');if(!list)return;
  const now=this.connection.now();
  for(const card of list.querySelectorAll('[data-res-row]')){
   const record=this.reservations?.[card.dataset.resRow];
   this.updateReservationTexts(card,record,now);
   this.updateReservationReopen(card,record,now);
  }
 }
 openReservationText(id,kind){
  const r=this.reservations?.[id];
  if(!ReservationFlow.active(r))return this.toast('This reservation is no longer active.');
  if(!ReservationFlow.phone(r.phone))return this.toast('Add a valid US phone number to this reservation first.');
  if(!this.modeB)return this.toast('SMS unavailable.');
  if(!kind||this.modeB.textStage(id,r,this.connection.now())!==kind){
   this.refreshReservationTexts();
   return this.toast('Check the current reminder before sending.');
  }
  this.modeB.textReservation(id,r,kind);
 }
 reservationStamp(r){return r?JSON.stringify(['date','time','name','people','phone','email','table','note','at','updatedAt','status','deletedAt'].map(k=>r[k]??null)):'';}
 reservationFeedback(message,error=false){
  const dialog=document.getElementById('modal');
  const body=dialog?.open?document.getElementById('modalBody'):document.querySelector('#reservations.active #resFeedbackArea');
  if(body){
   let box=body.querySelector('.reservation-save-status');
   if(!box){box=document.createElement('p');box.id=dialog?.open?'reservationDialogFeedback':'reservationFeedback';body.appendChild(box);}
   box.className='reservation-save-status'+(error?' reservation-save-error':'');
   box.setAttribute('role',error?'alert':'status');box.textContent=message;
   if(error)box.scrollIntoView({block:'nearest'});
  }
  this.toast(message);
 }
 async changeReservation(id,expected,change,options={}){
  if(this.reservationSaving)throw Error('A reservation change is still saving.');
  const stamp=this.reservationStamp(expected),at=this.connection.now();let failure=null;this.reservationSaving=true;
  try{
   const result=await this.connection.boardTransaction(board=>{
    failure=null;try{
     if(!board?.live||!board.config)throw Error('Current Board is unavailable.');
     const current=board.reservations?.[id]||null;
     if(this.reservationStamp(current)!==stamp)throw Error('Reservation changed on another device. Reopen it and try again.');
     const next=change(current,at,board);let live=board.live;
     if(next?.status==='deleted'&&current?.status!=='deleted'&&options.releaseAcknowledged!==3)throw Error('Complete all three reservation deletion confirmations first.');
     const releasing=current&&!ReservationQuota.released(current)&&ReservationQuota.released(next);
     if(releasing){
      const party=ReservationQuota.linkedParty(live,id,current);
      if((party?.id||'')!==(options.partyId||'')||(party?.version||0)!==(options.partyVersion||0))throw Error('Party changed on the Floor. Reopen the reservation and confirm again.');
      if(party)live=HostCore.reduce(live,{id:'res_done_'+id+'_'+at,type:'STATUS',table:party.primary,partyId:party.id,partyVersion:party.version||1,status:'ready',shift:party.shift,day:live.day,at},board.config,at);
      else if(current.status==='seated'&&current.date===HostCore.dayAt(at)&&current.table&&[current.table,...HostCore.list(current.secondary)].some(table=>live.tables?.[table]?.status!=='ready'))throw Error('The assigned tables are not READY. Check the Floor and consult the manager first.');
      next.quotaRelease={at,acknowledgements:options.releaseAcknowledged||0,partyId:party?.id||current.partyId||'',previousStatus:current.status||'scheduled'};
     }
     const allocationChanged=!current||ReservationQuota.released(current)&&!ReservationQuota.released(next)||['date','time','people','table'].some(k=>current[k]!==next[k]);
     if(next&&!ReservationQuota.released(next)&&allocationChanged){
      const newHostReservation=!current&&next.source!=='online';
      const availability=ReservationQuota.assess({records:board.reservations||{},date:next.date,time:next.time,people:next.people,excludeId:id,now:this.connection.now(),newHostReservation});
      if(!availability.available)throw Error(availability.message);
     }
     if(current&&next){const edited=['date','time','name','people','phone'].some(k=>current[k]!==next[k]);if(edited||current.status==='deleted'&&next.status!=='deleted'){next.smsRevisionAt=at;delete next.guestReply;}else if(current.guestReply)next.guestReply=current.guestReply;}
     const result={...board,live,reservations:{...board.reservations,[id]:next}};
     if(next?.status==='deleted'||current?.status==='deleted')root.ReservationLog?.recordDeletion(result,id,current,next,at);
     return result;
    }catch(error){failure=error;return;}
   });
   if(!result.committed)throw failure||Error('Reservation was not saved.');
   if(!options.skipSmsSync)void this.syncReservationSms(id);
  }finally{this.reservationSaving=false;}
 }
 async finishReservation(id,action){
  const old=this.reservations[id];if(!old||old.status==='deleted')return;
  const party=ReservationQuota.linkedParty(this.connection.state,id,old),guard={releaseAcknowledged:action==='delete'?3:0,partyId:party?.id||'',partyVersion:party?.version||0};
  if(action==='delete'&&!ReservationQuota.confirmReservationDelete(message=>confirm(message),old.name+' · '+old.people+' guests · '+old.date+' '+old.time))return;
  try{await this.changeReservation(id,old,(current,at)=>action==='delete'?{...current,status:'deleted',statusBeforeDelete:current.status||'scheduled',deletedAt:at,updatedAt:at}:{...current,status:'completed',completedAt:at,updatedAt:at},guard);this.reservationFeedback(action==='delete'?'RESERVATION DELETED · UNDO AVAILABLE FOR 72 HOURS':'RESERVATION DONE');}catch(error){this.reservationFeedback(error.message,true);}
 }

 canReopenReservation(r,now){
  return !!r&&!!this.isEntered?.()&&!!this.isManager?.()&&/^(complete|completed|done)$/i.test(r.status||'')&&HostCore.reservationTime(r.date,r.time)>now;
 }
 updateReservationReopen(card,r,now){
  let button=card.querySelector('[data-res-reopen]');
  if(!this.canReopenReservation(r,now)){button?.remove();return;}
  const id=card.dataset.resRow;
  if(!button){
   button=document.createElement('button');button.type='button';button.dataset.resReopen=id;button.textContent='Reopen reservation';
   button.onclick=()=>{if(card.classList.contains('editing'))return this.toast('Save or cancel the reservation edit first.');void this.reopenReservation(id);};
   const del=card.querySelector('[data-res-delete]');del?.before(button);
  }
  const linked=!!ReservationQuota.linkedParty(this.connection.state,id,r);
  if(button.disabled!==linked)button.disabled=linked;
  if(linked)button.title='A party is still seated on the Floor.';else button.removeAttribute('title');
 }
 refreshReservationReopen(){
  const list=document.getElementById('reservationList');if(!list)return;
  const now=this.connection.now();
  for(const card of list.querySelectorAll('[data-res-row]'))this.updateReservationReopen(card,this.reservations?.[card.dataset.resRow],now);
 }
 async reopenReservation(id){
  const old=this.reservations?.[id],now=this.connection.now();
  if(!this.isEntered?.()||!this.isManager?.())return this.reservationFeedback('Manager / Owner authorization is required.',true);
  if(!this.canReopenReservation(old,now))return this.reservationFeedback('Only a completed reservation with a future time can be reopened.',true);
  if(this.reservationSaving)return this.reservationFeedback('A reservation change is still saving.',true);
  if(ReservationQuota.linkedParty(this.connection.state,id,old))return this.reservationFeedback('A party is still seated on the Floor. Review the Floor before reopening.',true);
  if(!confirm('REOPEN RESERVATION?\n\n'+old.name+' · '+old.people+' guests · '+ReservationFlow.appointmentLabel(old)+' (Huntsville time)\n\nThis restores the original booking without changing the Floor or sending an SMS.'))return;
  try{
   await this.changeReservation(id,old,(current,at,board)=>{
    const reopenedAt=this.connection.now();
    if(!this.isEntered?.()||!this.isManager?.())throw Error('Manager / Owner authorization is required.');
    if(!this.canReopenReservation(current,reopenedAt))throw Error('Only a completed reservation with a future time can be reopened.');
    if(ReservationQuota.linkedParty(board.live,id,current))throw Error('A party is still seated on the Floor. Review the Floor before reopening.');
    // Retain historical links as audit markers, not active party ownership.
    const partyIds=[...HostCore.list(current.reopenedPartyIds),current.partyId,current.quotaRelease?.partyId];
    for(const shift of Object.values(board.live.shifts||{}))for(const row of HostCore.list(shift?.rows))for(const entry of HostCore.list(row?.entries))if(entry?.reservationId===id)partyIds.push(entry.id);
    for(const undo of Object.values(board.live.undo||{}))if(undo?.party?.reservationId===id||undo?.entry?.reservationId===id)partyIds.push(undo.party?.id,undo.entry?.id);
    const unique=[...new Set(partyIds.filter(value=>typeof value==='string'&&value.length))];
    const next={...current,status:'scheduled',updatedAt:reopenedAt,reopenedAt};
    if(unique.length)next.reopenedPartyIds=unique;else delete next.reopenedPartyIds;
    for(const key of ['completedAt','doneAt','seatedAt','quotaRelease','partyId'])delete next[key];
    return next;
   },{skipSmsSync:true});
   this.reservationFeedback('RESERVATION REOPENED · ORIGINAL SMS HISTORY RETAINED');
  }catch(error){this.reservationFeedback(error.message,true);}
 }

 openReservationUndo(){const e=this.escape;this.openDialog('Undo Deleted Reservations','<p class="helper">Restore complete reservation details, including the phone number, within 3 days (72 hours) after deletion.</p><div id="reservationUndoList"></div><button id="backToReservations" class="full">BACK TO RESERVATIONS</button>');const render=()=>{const box=document.getElementById('reservationUndoList');if(!box)return;const rows=Object.entries(this.reservations||{}).filter(([,r])=>HostCore.reservationUndoAvailable(r,this.connection.now())).sort((a,b)=>(b[1].deletedAt||0)-(a[1].deletedAt||0));box.innerHTML=rows.map(([id,r])=>`<div class="panel-info"><b>${e(r.name)}</b> · ${e(r.date)} · ${e(r.time)} · ${r.people} guests<br>${e(r.phone||r.email||'No contact recorded')}<br><small>Undo expires: ${e(new Date(HostCore.reservationUndoExpiry(r)).toLocaleString('en-US',{timeZone:'America/Chicago'}))} (Huntsville)</small><button class="primary full" data-res-restore="${e(id)}">RESTORE RESERVATION</button></div>`).join('')||'<p>No deleted reservations available to restore. Reservations permanently deleted before this update may not be available.</p>';box.querySelectorAll('[data-res-restore]').forEach(b=>b.onclick=async()=>{const id=b.dataset.resRestore,old=this.reservations[id];if(old?.status!=='deleted')return this.toast('Reservation was already restored or changed.');b.disabled=true;try{await this.changeReservation(id,old,(current,at)=>{if(!HostCore.reservationUndoAvailable(current,this.connection.now()))throw Error('The 72-hour recovery period has expired.');const next={...current,status:current.statusBeforeDelete||'scheduled',updatedAt:at};delete next.deletedAt;delete next.statusBeforeDelete;return next;});this.reservationFeedback('RESERVATION RESTORED · PHONE RETAINED');render();}catch(error){b.disabled=false;this.reservationFeedback(error.message,true);}});};this.drawReservationUndo=render;document.getElementById('backToReservations').onclick=()=>this.openReservations();render();}
 openReservationDetails(id){const r=this.reservations[id];if(!r||r.status==='deleted')return this.toast('Reservation is no longer available.');const e=this.escape,shift=this.getShift?.()||'PM',candidates=ReservationFlow.candidates(this.connection.state,this.connection.config,r,id,shift,this.reservations,this.connection.now());this.openDialog('Reservation Details',`<div class="reservation-detail-card"><h3>${e(r.name)}</h3><p class="reservation-reply-status">${e(ReservationFlow.replyStatus(r))}</p><dl>${[['Date',r.date],['Time',r.time+' · Huntsville'],['Guests',r.people],['Phone',r.phone||'Not provided'],['Email',r.email||'Not provided'],['Table',r.table||'Not assigned'],['Notes',r.note||'—'],...(r.source==='online'?[['Source','Online booking'],['Reference',id.slice(-6).toUpperCase()]]:[])].map(([label,value])=>`<dt>${e(String(label))}</dt><dd>${e(String(value))}</dd>`).join('')}</dl></div><section class="reservation-candidates"><h3>Table candidates · ${e(shift)}</h3><p class="helper">Current Floor snapshot: confirmed capacities, approved table combinations, formation, rotation and server workload. ACCEPT seats the listed guests with this server and updates Board and Floor.</p>${candidates.length?candidates.map((c,index)=>c.inactive?PartyDialog.backupCard(c,index,r.people,e,'res'):`<article><strong>${e(c.table)} · ${e(HostCore.staffName(c.server))}</strong><p>Section ${e(c.section)}<br>${c.turns} turns · ${c.activeTables} active tables · ${c.activeGuests} guests → ${c.afterGuests} with this party</p><small>${c.min===c.capacity?c.capacity:c.min+'–'+c.capacity} seats · ${e(c.seatingType)}${c.returnPriority?' · RETURN TURN':''}${c.tables.length>1?' · COMBINE THESE TABLES':''}${c.recent?' · RECENT PARTY — check workload':''}</small>${c.crossSection?`<p class="party-caution"><strong>CROSS-SECTION · Coordinate before seating.</strong><br>${e(c.servers.map(s=>s.name+' (Section '+s.section+')').join(' + '))}<br>Suggested lead: ${e(HostCore.staffName(c.server))}. ACCEPT assigns the entire party to this lead server.</p>`:''}<button class="primary party-accept" type="button" data-res-accept="${index}">ACCEPT</button></article>`).join(''):`<p>No eligible READY tables or approved combinations${r.people>12?'':' in the same section'}. Check the Floor and current formation.</p>`}<button id="refreshReservationCandidates" class="full">REFRESH TABLE CANDIDATES</button></section><p class="helper">Host sends SMS reminders through the connected Motorola. Replies appear when received.</p><button id="backToReservations" class="full">${this.guestListsPaused?'CLOSE':'BACK TO RESERVATIONS'}</button>`);const context={state:this.connection.state,config:this.connection.config,shift,reservationId:id,reservationSnapshot:JSON.stringify(r)};document.querySelectorAll('[data-res-server]').forEach(select=>select.onchange=()=>{document.querySelector('[data-res-accept="'+select.dataset.resServer+'"]').disabled=!select.value;});document.querySelectorAll('[data-res-accept]').forEach(button=>button.onclick=async()=>{if(this.acceptingRecommendation)return;this.acceptingRecommendation=true;document.querySelectorAll('[data-res-accept]').forEach(b=>b.disabled=true);try{const index=Number(button.dataset.resAccept),candidate=candidates[index];await this.acceptRecommendation(candidate.inactive?{...candidate,rowId:document.querySelector('[data-res-server="'+index+'"]').value}:candidate,r.people,context);}catch(error){this.toast(error.message);if(document.getElementById('modal').open&&document.getElementById('modalTitle').textContent==='Reservation Details')this.openReservationDetails(id);}finally{this.acceptingRecommendation=false;}});document.getElementById('refreshReservationCandidates').onclick=()=>this.openReservationDetails(id);document.getElementById('backToReservations').onclick=()=>this.openReservations();}
 openGuestBookingLink(){const url='https://hollyfree85-ai.github.io/FZ-Host-Board/book.html';this.openDialog('Guest Booking Link',`<p class="helper">Share this public link with guests. Reservations for 6 or more go directly into this Board. Guests do not need a login.</p><label for="guestBookingURL">Guest reservation link</label><input id="guestBookingURL" class="field" type="url" readonly value="${url}"><div class="actions"><button id="copyGuestBookingURL" class="primary">COPY LINK</button><a href="${url}" target="_blank" rel="noopener noreferrer" class="guest-booking-open">OPEN GUEST FORM</a></div><p class="helper">Board reminders appear 60, 30 and 15 minutes before arrival while this app is open. New online bookings also trigger an alert.</p><button id="backToReservations" class="full">BACK TO RESERVATIONS</button>`);document.getElementById('copyGuestBookingURL').onclick=async()=>{try{await navigator.clipboard.writeText(url);this.toast('GUEST BOOKING LINK COPIED');}catch{document.getElementById('guestBookingURL').select();this.toast('Select and copy the link above.');}};document.getElementById('backToReservations').onclick=()=>this.openReservations();}
 openReservations(){
  this.closeDialog();
  if(!this.guestListsPaused)this.navigate('reservations');
 }
 clearReservationPage(){
  this.reservationLog?.close();
  clearTimeout(this.reservationListExpiryTimer);this.reservationListExpiresAt=Infinity;
  this.drawReservations=null;this.drawReservationUndo=null;this.refreshNotificationButton=null;
  this.reservationPageDay=null;
  document.getElementById('reservations')?.replaceChildren();
 }
 hasReservationDraft(){
  const page=document.getElementById('reservations');
  return this.reservationSaving||!!page?.querySelector('.res-record.editing, #reservationForm:not([hidden])');
 }
 syncReservationDay(){
  this.reservationLog?.checkDay();
  const day=this.connection.state?.day;
  if(this.reservationPageDay&&day&&this.reservationPageDay!==day){
   const date=document.getElementById('resDate');
   if(date.value===this.reservationPageDay)date.value=day;
   this.reservationPageDay=day;
   this.drawReservations?.();
  }else this.refreshReservationReopen();
 }
 showReservationPage(){
  const $=id=>document.getElementById(id),page=$('reservations'),e=this.escape;
  if(!page||this.guestListsPaused)return;
  if(page.firstElementChild){this.refreshNotificationButton();this.drawReservations();this.refreshReservationTexts();return;}
  this.reservationPageDay=this.connection.state.day;
  page.innerHTML=`
   <div class="res-heading">
    <h1>Reservations</h1>
    <button type="button" id="resSmsStatus" data-sms-connect></button>
    <button type="button" id="guestBookingLink">Guest booking link</button>
    <button type="button" id="addReservation" class="primary" aria-controls="reservationForm" aria-expanded="false">+ New reservation</button>
   </div>
   <form id="reservationForm" class="res-panel" hidden>
    <h2>New reservation</h2>
    <p class="res-help">6–120 guests · Book at least 90 minutes ahead · Huntsville time</p>
    <p class="res-help" id="resNewHours" role="status" hidden></p>
    <div class="res-fields">
     <label>Guest name<input id="resName" maxlength="100" required></label>
     <label>Date<input id="resNewDate" type="date" required></label>
     <label>Time<input id="resTime" type="time" required></label>
     <label>Guests<input id="resPeople" type="number" min="6" max="120" value="6" required></label>
     <label>Phone (optional)<input id="resPhone" type="tel" maxlength="30"></label>
     <label>Email (optional)<input id="resEmail" type="email" maxlength="254"></label>
     <label>Table (optional)<select id="resTable"></select></label>
     <label>Notes (optional)<input id="resNote" maxlength="300"></label>
    </div>
    <label class="res-consent"><input id="resSmsConsent" type="checkbox"><span>Guest agreed to reservation reminder texts at this number. Message/data rates may apply. STOP to opt out.</span></label>
    <div class="res-buttons"><button type="button" id="cancelNewReservation">Cancel</button><button class="primary" id="saveReservation">SAVE RESERVATION</button></div>
   </form>
   <div class="res-tools">
    <div class="res-filters" role="group" aria-label="Show reservations">
     <input id="resDate" aria-label="Reservation filter date" type="date" value="${e(this.reservationPageDay)}">
     <button id="onReservationDate">On date</button>
     <button id="reservationsFromDate">From date</button>
     <button id="upcomingReservations">All upcoming</button>
    </div>
    <div class="res-buttons">
     <button id="reservationLogButton" data-owner-only hidden>Reservation Log</button>
     <button id="undoReservationDelete">Undo delete</button>
     <button id="enableReservationAlerts" title="In-app alerts are automatic. Enable browser notifications for system alerts.">Enable notifications</button>
    </div>
   </div>
   <div id="resFeedbackArea"></div>
   <div class="res-list-header"><h2 id="resViewTitle">Upcoming reservations</h2><span id="resCount"></span></div>
   <div id="reservationList" aria-labelledby="resViewTitle"></div>`;
  const form=$('reservationForm'),date=$('resDate'),save=$('saveReservation'),add=$('addReservation');
  $('resSmsStatus').textContent=$('modeBStatus').textContent;
  $('resSmsStatus').onclick=()=>this.modeB?.connect();
  $('guestBookingLink').onclick=()=>this.openGuestBookingLink();
  $('reservationLogButton').hidden=!this.isOwner?.()||!root.ReservationLog;
  $('reservationLogButton').onclick=()=>root.ReservationLog?.open(this);
  $('undoReservationDelete').onclick=()=>this.openReservationUndo();
  this.refreshNotificationButton=()=>{
   const enabled=root.Notification?.permission==='granted',button=$('enableReservationAlerts');
   button.textContent=enabled?'Notifications on':'Enable notifications';
   button.disabled=enabled;
  };
  this.refreshNotificationButton();
  $('enableReservationAlerts').onclick=()=>this.enableReservationAlerts();

  let filter='upcoming';
  const filters={upcoming:$('upcomingReservations'),on:$('onReservationDate'),from:$('reservationsFromDate')};
  const list=$('reservationList');
  this.drawReservations=()=>{
   clearTimeout(this.reservationListExpiryTimer);this.reservationListExpiresAt=Infinity;
   if(this.closed||!list.isConnected)return;
   const today=this.connection.state.day,day=date.value||today,now=this.connection.now();
   const rows=Object.entries(this.reservations||{})
    .filter(([,r])=>r.status!=='deleted'&&(filter==='from'?r.date>=day:filter==='on'?r.date===day:r.date>=today))
    .filter(([,r])=>{
     // Preserve explicit lookup of earlier dates; expire only the operational list.
     // This is display-only: no reservation, table, quota, or SMS state changes.
     if(filter!=='upcoming'&&r.date<today)return true;
     const expires=HostCore.reservationTime(r.date,r.time)+60*60000;
     if(!Number.isFinite(expires))return true;
     if(now>=expires)return false;
     this.reservationListExpiresAt=Math.min(this.reservationListExpiresAt,expires);
     if(this.canReopenReservation(r,now))this.reservationListExpiresAt=Math.min(this.reservationListExpiresAt,expires-60*60000);
     return true;
    })
    .sort(([,a],[,b])=>(a.date+' '+a.time).localeCompare(b.date+' '+b.time));
   if(Number.isFinite(this.reservationListExpiresAt)){
    this.reservationListExpiryTimer=setTimeout(()=>this.drawReservations?.(),Math.max(1,Math.min(this.reservationListExpiresAt-now,2147483647)));
   }
   $('resViewTitle').textContent=filter==='upcoming'?'Upcoming reservations':filter==='from'?'Reservations from selected date':'Reservations on selected date';
   $('resCount').textContent=rows.length+(rows.length===1?' party':' parties');
   for(const [key,btn] of Object.entries(filters))btn.setAttribute('aria-pressed',String(filter===key));
   // A live update must not erase a draft or move focus while a host is typing.
   const old=new Map([...list.querySelectorAll('[data-res-row]')].map(card=>[card.dataset.resRow,card]));
   const editing=list.querySelector('.editing');
   if(editing&&!rows.some(([id])=>id===editing.dataset.resRow)){
    const id=editing.dataset.resRow;
    rows.unshift([id,this.reservations?.[id]||null]);
   }
   for(const [id,record] of rows){
    const card=old.get(id);
    if(card?.classList.contains('editing')){
     if(!this.reservationSaving&&card.dataset.stamp!==this.reservationStamp(record)){
      card.querySelector('[data-edit-conflict]').hidden=false;
      card.querySelector('[data-res-save]').disabled=true;
     }
     continue;
    }
    const signature=JSON.stringify(record);
    if(card&&card._snapshot===signature)continue;
    const next=this.reservationCard(id,record);
    next._snapshot=signature;
    if(card)card.replaceWith(next);else list.append(next);
   }
   const visible=new Set(rows.map(([id])=>id));
   for(const [id,card] of old)if(!visible.has(id))card.remove();
   if(!rows.length){list.innerHTML='<p class="res-empty">No reservations for this date range.</p>';return;}
   list.querySelector('.res-empty')?.remove();
   this.refreshReservationReopen();
   if(!editing){
    const current=new Map([...list.children].map(card=>[card.dataset.resRow,card]));
    rows.forEach(([id],i)=>{const card=current.get(id);if(card!==list.children[i])list.insertBefore(card,list.children[i]||null);});
   }
  };
  const changeFilter=key=>{
   if(key!=='upcoming'&&!date.value)date.value=this.connection.state.day;
   filter=key;this.drawReservations();
  };
  for(const [key,btn] of Object.entries(filters))btn.onclick=()=>changeFilter(key);
  date.onchange=()=>changeFilter('on');
  this.drawReservations();
  this.bindSpecialHours($('resNewDate'),$('resTime'),$('resNewHours'));
  const closeNew=()=>{
   form.reset();delete form.dataset.editId;form.hidden=true;
   add.setAttribute('aria-expanded','false');add.textContent='+ New reservation';
   save.disabled=false;
  };
  add.onclick=()=>{
   if(form.hidden){
    $('resNewDate').value=date.value||this.connection.state.day;
    $('resNewDate').onchange();
    $('resTable').replaceChildren(new Option('Not assigned',''),...this.connection.config.tables.map(t=>new Option(t.id,t.id)));
    form.hidden=false;add.setAttribute('aria-expanded','true');add.textContent='New reservation';
    $('resFeedbackArea').replaceChildren();
   }
   $('resName').focus();
  };
  $('cancelNewReservation').onclick=()=>{if(!this.reservationSaving){closeNew();$('resFeedbackArea').replaceChildren();add.focus();}};
  const validateGuests=()=>{const n=Number($('resPeople').value);save.disabled=!Number.isInteger(n)||n<6||n>120;};
  $('resPeople').oninput=validateGuests;
  form.onsubmit=async event=>{
   event.preventDefault();if(this.reservationSaving)return;
   save.disabled=true;save.textContent='SAVING…';
   try{
    const id=form.dataset.editId||'res_'+this.connection.now()+'_'+HostCore.uid();
    form.dataset.editId=id;
    const value={date:$('resNewDate').value,name:$('resName').value.trim(),time:$('resTime').value,people:Number($('resPeople').value),phone:$('resPhone').value.trim(),email:$('resEmail').value.trim(),note:$('resNote').value.trim(),table:$('resTable').value,at:this.connection.now()};
    if(!value.date||!value.name||!value.time||!Number.isInteger(value.people)||value.people<6||value.people>120)throw Error('Complete the reservation fields. Minimum 6 guests.');
    if($('resSmsConsent').checked){
     const phone=ReservationFlow.phone(value.phone);
     if(!phone)throw Error('Enter a valid US phone number for SMS.');
     value.smsConsent={phone,at:value.at,textVersion:'reservation-sms-v2',source:'host-attested'};
    }
    await this.changeReservation(id,null,()=>value);
    if(!form.isConnected)return;
    closeNew();
    if(filter!=='upcoming'){date.value=value.date;this.drawReservations();}
    this.reservationFeedback('RESERVATION SAVED');
   }catch(error){if(form.isConnected)this.reservationFeedback(error.message,true);}
   finally{if(form.isConnected){save.textContent='SAVE RESERVATION';validateGuests();}}
  };
 }
 reservationCard(id,r){
  const e=this.escape,key=e(id),card=document.createElement('article');
  card.className='res-record';card.dataset.resRow=id;
  const active=ReservationFlow.active(r);
  const status=active?ReservationFlow.replyStatus(r):String(r.status||'').replace(/[_-]/g,' ').toUpperCase();
  const label=ReservationFlow.appointmentLabel(r);
  const match=label.match(/^(.*),\s+(\d{1,2}:\d\d\s+[AP]M)$/);
  const date=match?match[1]:r.date,time=match?match[2]:r.time;
  card.innerHTML=`
   <div class="res-overview">
    <div class="res-when"><strong>${e(time)}</strong><span>${e(date)}</span></div>
    <div><strong class="res-guest">${e(r.name)}</strong><span>${e(r.people)} guests · ${r.table?'Table '+e(r.table):'No table assigned'}</span></div>
    <div class="res-contact"><b>${e(r.phone||'No phone')}</b>${r.email?'<span>'+e(r.email)+'</span>':''}</div>
    <div class="res-state"><strong class="reservation-reply-status" data-state="${!active?'closed':status==='Awaiting confirmation'?'pending':'replied'}">${e(status)}</strong>
     ${r.source==='online'?'<span class="online-reservation-label">ONLINE BOOKING</span>':''}</div>
   </div>
   ${r.note?'<p class="res-note"><b>Notes</b> '+e(r.note)+'</p>':''}
   <div class="res-actions">
    <div class="res-buttons res-texts" role="group" aria-label="Reservation texts for ${e(r.name)}">
     <button type="button" data-res-text="${key}" data-res-sms="reminderFirst" disabled>First Text</button>
     <button type="button" data-res-text="${key}" data-res-sms="reminder45" disabled>Confirmation Text</button>
     <button type="button" data-res-text="${key}" data-res-sms="reminder10" disabled>Last Text</button>
     <button data-res-conversation="${key}">SMS history</button>
    </div>
    <div class="res-buttons"><button data-res-details="${key}">Details</button><button data-res-edit="${key}">Edit</button><button data-res-delete="${key}">Delete</button></div>
   </div>`;
  const button=attr=>card.querySelector('[data-res-'+attr+']');
  const shown=ReservationFlow.revision(r);
  this.updateReservationTexts(card,r,this.connection.now());
  for(const text of card.querySelectorAll('[data-res-sms]')){
   const kind=text.dataset.resSms;
   text.onclick=()=>{
    if(!card.isConnected||shown!==ReservationFlow.revision(this.reservations?.[id]))return this.toast('Reservation changed. Review the current details.');
    if(card.classList.contains('editing'))return this.toast('Save the reservation changes before sending.');
    this.openReservationText(id,kind);
   };
  }
  button('conversation').onclick=()=>this.modeB?.conversation(id);
  button('details').onclick=()=>this.openReservationDetails(id);
  button('edit').onclick=()=>this.editReservation(card,id,r);
  button('delete').onclick=()=>this.finishReservation(id,'delete');
  this.updateReservationReopen(card,r,this.connection.now());
  return card;
 }
 bindSpecialHours(date,time,hint,original){
  date.oninput=date.onchange=()=>{
   const special=ReservationQuota.specialHours(date.value);
   hint.textContent=special?.message||'';hint.hidden=!special;
   // An existing appointment can still be edited without changing its time.
   if(special&&!(original?.date===date.value&&(original.time<special.first||original.time>special.last))){
    time.min=special.first;time.max=special.last;
   }else{time.removeAttribute('min');time.removeAttribute('max');}
  };
  date.onchange();
 }
 editReservation(card,id,original){
  const prior=document.querySelector('#reservationList .editing');
  if(prior){prior.scrollIntoView({block:'nearest'});return this.toast('Save or cancel the open edit first.');}
  const e=this.escape,editor=document.createElement('form');
  card.classList.add('editing');card.dataset.stamp=this.reservationStamp(original);
  const fields=[['name','Guest name','text',100],['date','Date','date'],['time','Time','time'],['people','Guests','number'],
   ['phone','Phone','tel',40],['email','Email','email',254],['table','Table','text'],['note','Notes','text',300]];
  editor.innerHTML=`<div class="res-fields">${fields.map(([k,title,type,max])=>`<label>${title}<input type="${type}" data-res-field="${k}" value="${e(original[k]??'')}" ${max?'maxlength="'+max+'"':''} ${k==='people'?'min="6" max="120"':''} ${['name','date','time','people'].includes(k)?'required':''}></label>`).join('')}</div>
   <label class="res-consent"><input data-edit-sms-consent type="checkbox"><span>Guest agreed to reservation reminder texts at this number. Message/data rates may apply. STOP to opt out.</span></label>
   <p class="res-help" data-edit-hours role="status" hidden></p>
   <p role="alert" class="reservation-save-error" data-edit-conflict hidden>Updated on another device. Cancel this edit to see the latest reservation.</p>
   <div class="res-buttons"><button type="button" data-res-cancel>Cancel edit</button><button type="submit" class="primary" data-res-save="${e(id)}">Save changes</button></div>`;
  card.append(editor);
  this.bindSpecialHours(editor.querySelector('[data-res-field=date]'),editor.querySelector('[data-res-field=time]'),editor.querySelector('[data-edit-hours]'),original);
  const save=editor.querySelector('[data-res-save]'),cancel=editor.querySelector('[data-res-cancel]');
  const phoneInput=editor.querySelector('[data-res-field=phone]'),consent=editor.querySelector('[data-edit-sms-consent]');
  const recordedConsent=(r,phone)=>{
   const saved=r?.smsConsent||r?.online?.contactConsent;
   return !!phone&&!!saved?.at&&ReservationFlow.phone(saved.phone)===phone;
  };
  let consentPhone;
  const reviewConsent=()=>{
   const phone=ReservationFlow.phone(phoneInput.value);
   if(phone===consentPhone)return;
   consentPhone=phone;
   consent.checked=consent.disabled=recordedConsent(original,phone);
  };
  phoneInput.addEventListener('input',reviewConsent);
  phoneInput.addEventListener('change',reviewConsent);
  reviewConsent();
  const validate=()=>{
   const n=Number(editor.querySelector('[data-res-field=people]').value);
   save.disabled=!editor.querySelector('[data-edit-conflict]').hidden||!Number.isInteger(n)||n<6||n>120;
  };
  editor.oninput=validate;validate();
  const close=()=>{
   editor.remove();card.classList.remove('editing');delete card.dataset.stamp;
   this.drawReservations?.();
  };
  cancel.onclick=close;
  editor.onsubmit=async event=>{
   event.preventDefault();
   if(save.disabled||this.reservationSaving)return;
   const value={};
   for(const input of editor.querySelectorAll('[data-res-field]')){
    const k=input.dataset.resField;value[k]=k==='people'?Number(input.value):input.value.trim();
   }
   if(!value.date||!value.time||!value.name||!Number.isInteger(value.people)||value.people<6||value.people>120)return this.toast('Complete date, time, name and 6–120 guests.');
   if(value.table&&!this.connection.config.tables.some(t=>t.id===value.table))return this.toast('Choose a valid table.');
   reviewConsent();
   const phone=ReservationFlow.phone(value.phone),attest=consent.checked&&!consent.disabled;
   if(attest&&!phone)return this.toast('Enter a valid US phone number for SMS.');
   save.disabled=cancel.disabled=true;
   try{
    await this.changeReservation(id,original,(current,at)=>{
     const next={...current,...value,updatedAt:at};
     if(attest&&!recordedConsent(current,phone))next.smsConsent={phone,at,textVersion:'reservation-sms-v2',source:'host-attested'};
     return next;
    });
    if(editor.isConnected){close();this.reservationFeedback('RESERVATION SAVED');}
   }catch(error){
    if(editor.isConnected){cancel.disabled=false;validate();this.drawReservations?.();this.reservationFeedback(error.message,true);}
   }
  };
  editor.querySelector('[data-res-field=name]').focus();
 }

 close(){this.closed=true;this.unsubs.forEach(fn=>fn());clearInterval(this.presenceTimer);clearInterval(this.reservationAlertTimer);clearTimeout(this.reservationListExpiryTimer);this.reservationListExpiresAt=Infinity;this.modeB?.close();for(const event of ['focus','online'])root.removeEventListener(event,this.reservationResume);document.removeEventListener('visibilitychange',this.reservationResume);this.reservationDialogObserver?.disconnect();clearTimeout(this.recordTimer);if(this.recorder?.state==='recording')this.recorder.stop();if(this.call)void this.endCall();void this.presence?.remove();}
}
root.HostCommunications=HostCommunications;
})(globalThis);

