(function(root){
'use strict';
const C=root.HostCore, F=root.ReservationFlow, $=id=>document.getElementById(id);
const zone='America/Chicago', clock=new Intl.DateTimeFormat('en-US',{timeZone:zone,hour:'numeric',minute:'2-digit'});
const date=new Intl.DateTimeFormat('en-GB',{timeZone:zone,day:'numeric',month:'short',year:'numeric'});
const dateLabel=day=>date.format(Date.parse(day+'T12:00:00Z'));
const time=at=>clock.format(at).replace(/[\u202f\u00a0]/g,' ');
const stamp=at=>date.format(at)+', '+time(at);
const names={reminderFirst:'First Text',reminder45:'Confirmation Text',reminder10:'Last Text',reply:'Host reply'};
const hasTime=at=>Number.isFinite(at)&&at>0&&at<8640000000000000;
const lines=items=>items.filter(Boolean).join('\n');
const dayFor=r=>r.status==='deleted'&&hasTime(r.deletedAt)?C.dayAt(r.deletedAt)
 :/^cancell?ed$/i.test(r.status)&&hasTime(r.cancelledAt)?C.dayAt(r.cancelledAt):r.date;

// Store a small, non-restorable log entry in the same transaction as Delete.
// Contact details, free text, consent and message contents stay out of the archive.
function recordDeletion(board,id,previous,next,at){
 const days={...board.reservationLogDays};
 if(previous?.status==='deleted'){
  const day=dayFor(previous),bucket={...days[day]};
  delete bucket[id];
  if(Object.keys(bucket).length)days[day]=bucket;else delete days[day];
 }
 if(next?.status==='deleted'){
  const day=C.dayAt(at),summary={};
  for(const field of ['date','time','name','people','table','secondary','source','at','status','deletedAt','statusBeforeDelete']){
   if(next[field]!=null)summary[field]=next[field];
  }
  days[day]={...days[day],[id]:summary};
 }
 const first=C.historyStart(at);
 for(const day of Object.keys(days))if(day<first)delete days[day];
 board.reservationLogDays=days;
}

function groupJobs(jobs,now){
 const byId=new Map(), seen=new Set(),start=C.reservationTime(C.historyStart(now),'04:00');
 for(const j of jobs){
  if(!j?.id||seen.has(j.id)||!j.record_id||!Object.hasOwn(names,j.kind)||
     !hasTime(j.at)||j.at<start||j.at>now||j.status&&!['sent','delivered'].includes(j.status))continue;
  seen.add(j.id);
  if(!byId.has(j.record_id))byId.set(j.record_id,[]);
  byId.get(j.record_id).push(j);
 }
 for(const list of byId.values())list.sort((a,b)=>a.at-b.at);
 return byId;
}

function formatRecord(id,r,jobs){
 const at=C.reservationTime(r.date,r.time),scheduled=Number.isFinite(at);
 const appointment=scheduled?date.format(at)+'\n'+time(at):lines([r.date,r.time]);
 const tables=[r.table,...C.list(r.secondary)].filter(Boolean).join(' + ');
 const details=lines([r.people+' guests · '+(tables?'Table '+tables:'No table assigned'),
  r.source==='online'?'Online booking':'Host booking','Ref. '+id.slice(-8).toUpperCase()]);
 const statusLabels={scheduled:'Scheduled',pending:'Pending',seated:'Seated',done:'Done',completed:'Completed',cancelled:'Cancelled',canceled:'Cancelled',deleted:'Deleted',confirmed:'Confirmed',no_show:'No show','no-show':'No show'};
 const status=[statusLabels[r.status||'scheduled']||String(r.status)];
 const reply=r.guestReply?.revision===F.revision(r)?r.guestReply:{};
 const local=at=>date.format(at)===dateLabel(r.date)?time(at):stamp(at);
 for(const [key,label] of [['confirmedAt','Confirmed'],['lateAt','Running late'],['nearbyAt','Nearby'],['arrivedAt','Arrived']]){
  if(hasTime(reply[key]))status.push(label+' '+local(reply[key]));
 }
 const notes=[];
 const milestones=[['at','Created'],['seatedAt','Seated'],['completedAt','Done'],['cancelledAt','Cancelled'],['deletedAt','Deleted']];
 if(!milestones.some(([key])=>r[key]===r.updatedAt))milestones.push(['updatedAt','Updated']);
 for(const [key,label] of milestones.filter(([k])=>hasTime(r[k])).sort(([a],[b])=>r[a]-r[b]))notes.push(label+' '+stamp(r[key]));
 if(r.note)notes.push('Note · '+r.note);
 const contact=lines([r.phone,r.email])||(r.status==='deleted'?'Contact removed':'No contact recorded');
 return {appointment,guest:r.name||'Guest',contact,details,status:lines(status),notes:lines(notes),
  sms:jobs?jobs.length:null,timeline:jobs?lines(jobs.map(j=>local(j.at)+' · '+names[j.kind])):'SMS history unavailable'};
}

function records(current,archive,byId,now){
 const first=C.historyStart(now),last=C.dayAt(now),merged=new Map();
 for(const [day,bucket] of Object.entries(archive||{})){
  if(day>=first&&day<=last)for(const [id,r] of Object.entries(bucket||{})){
   if(r?.status==='deleted'&&dayFor(r)===day)merged.set(id,r);
  }
 }
 for(const [id,r] of Object.entries(current||{})){
  if(!r||C.reservationUndoExpired(r,now))continue;
  merged.set(id,r);
 }
 const result=[];
 for(const [id,r] of merged){
  const day=dayFor(r);
  if(!(day>=first&&day<=last)||!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||!Number.isFinite(Date.parse(r.date+'T12:00:00Z')))continue;
  result.push({day,order:r.date+' '+r.time,id,row:formatRecord(id,r,byId?(byId.get(id)||[]):null)});
 }
 return result.sort((a,b)=>b.day.localeCompare(a.day)||a.order.localeCompare(b.order)||a.id.localeCompare(b.id));
}

function open(owner){
 const allowed=()=>owner.isOwner?.()&&owner.isEntered?.()&&!owner.closed;
 if(!allowed())return owner.toast('Reservation Log is available to the Owner only.');
 owner.reservationLog?.close();
 owner.openDialog('Reservation Log',`
  <section id="reservationLog">
   <div class="rl-tools">
    <label>Business date<select class="field" id="rlDate"></select></label>
    <label>Find a reservation<input class="field" id="rlSearch" type="search" autocomplete="off" placeholder="Guest, phone, table or reference"></label>
    <button type="button" id="rlRefresh">Refresh</button>
    <button type="button" class="primary" id="rlPdf" disabled>Download PDF</button>
   </div>
   <div id="rlSummary" role="status"></div>
   <p id="rlNote">Huntsville time · Days start at 4 AM. Cancellations and deletions appear on the day recorded.</p>
   <p id="rlWarning" role="status" hidden></p>
   <div id="rlRows"></div>
  </section>`);
 const modal=$('modal'),box=$('reservationLog'),picker=$('rlDate'),search=$('rlSearch'),pdf=$('rlPdf'),refresh=$('rlRefresh');
 modal.classList.add('reservation-log-open');
 let day='',request=0,archive={},byId=null,warning='',loading=false,printing=false,report=null,closed=false;
 const showing=()=>!closed&&allowed()&&modal.open&&box.isConnected;
 function close(){
  if(closed)return;
  closed=true;request++;
  modal.removeEventListener('close',onClose);
  clearInterval(timer);
  modal.classList.remove('reservation-log-open');
  if(box.isConnected){box.remove();if(modal.open)modal.close();}
  if(owner.reservationLog===view)owner.reservationLog=null;
  report=null;archive={};byId=null;
 }
 function onClose(){if(!modal.open||!box.isConnected)close();}
 function checkDay(){
  if(!showing())return close();
  if(day!==C.dayAt(owner.connection.now()))load();
 }
 function render(){
  if(!showing())return close();
  const now=owner.connection.now();
  if(day!==C.dayAt(now))return load();
  const text=search.value.trim().toLowerCase(),digits=text.replace(/\D/g,'');
  const entries=records(owner.reservations,archive,byId,now).filter(item=>{
   if(picker.value&&item.day!==picker.value)return false;
   const r=item.row;
   return !text||[r.guest,r.contact,r.details,r.status,item.id].some(s=>s.toLowerCase().includes(text))||
    (digits.length>=3&&/^[\d +().-]+$/.test(text)&&r.contact.replace(/\D/g,'').includes(digits));
  });
  const rows=entries.map(e=>e.row),e=owner.escape;
  const filter=picker.value?dateLabel(picker.value):dateLabel(C.historyStart(now))+' – '+dateLabel(day);
  report={kind:'reservations',dateLabel:filter,rows,generatedAt:now};
  const total=rows.reduce((sum,r)=>sum+(r.sms||0),0);
  $('rlSummary').textContent=filter+' · '+rows.length+(rows.length===1?' reservation':' reservations')+(byId?' · '+total+' SMS sent':loading?' · Loading SMS…':'');
  $('rlWarning').hidden=!warning;$('rlWarning').textContent=warning;
  $('rlRows').innerHTML=rows.map(r=>`<article class="rl-row">
   <div><strong>${e(r.appointment)}</strong><span>${e(r.details)}</span></div>
   <div><strong>${e(r.guest)}</strong><span>${e(r.contact)}</span></div>
   <div><strong>${e(r.status)}</strong><span>${e(r.notes)}</span></div>
   <div class="rl-sms"><strong>${r.sms==null?(loading?'Loading…':'SMS unavailable'):r.sms+' SMS sent'}</strong><span>${r.sms?e(r.timeline):''}</span></div>
  </article>`).join('')||(loading?'':'<p class="rl-empty">No reservations match this view.</p>');
  pdf.disabled=loading||printing||!rows.length||!owner.connection.connected;
  refresh.disabled=loading||printing;
 }
 async function load(){
  if(!showing())return close();
  const idx=++request,now=owner.connection.now(),today=C.dayAt(now),selected=picker.value;
  if(day!==today){
   day=today;archive={};
   picker.replaceChildren(new Option('All 14 days',''));
   for(let i=0;i<C.historyDayCount;i++){
    const value=new Date(Date.parse(today+'T12:00:00Z')-i*86400000).toISOString().slice(0,10);
    picker.add(new Option(dateLabel(value),value));
   }
   if(selected&&selected>=C.historyStart(now)&&selected<=day)picker.value=selected;
  }
  warning='';byId=null;loading=true;render();
  const sms=owner.modeB,generation=sms?.generation;
  const [history,sent]=await Promise.allSettled([
   Promise.resolve().then(()=>owner.connection.ref.child('reservationLogDays').get()),
   Promise.resolve().then(()=>sms?.key&&sms.api('host/reservation-log'))
  ]);
  if(idx!==request||!showing())return;
  const alerts=[];
  if(history.status==='fulfilled')archive=history.value.val()||{};
  else alerts.push('Deleted summaries could not be refreshed.');
  if(sent.status==='fulfilled'&&Array.isArray(sent.value?.jobs)&&sms?.active(generation)){
   byId=groupJobs(sent.value.jobs,owner.connection.now());
  }else alerts.push('SMS counts unavailable. Check the SMS connection and tap Refresh.');
  if(!owner.connection.connected)alerts.push('Reconnect to refresh and download.');
  loading=false;warning=alerts.join(' ');render();
 }
 pdf.onclick=async()=>{
  if(!showing()||printing||loading)return;
  render();if(!report||pdf.disabled)return;
  printing=true;pdf.disabled=true;refresh.disabled=true;
  try{await root.HistoryPdf.download(report,showing);}
  catch(error){if(showing())owner.toast('PDF download failed. '+error.message);}
  finally{printing=false;if(showing())render();}
 };
 // Refresh the report only when a newly acknowledged job changes today's totals.
 function syncSent(jobs){
  if(loading||printing||!byId||!showing())return;
  const since=C.reservationTime(day,'04:00');
  if(jobs.some(j=>Object.hasOwn(names,j.kind)&&['sent','delivered'].includes(j.status)&&
    j.updated_at>=since&&!byId.get(j.record_id)?.some(old=>old.id===j.id)))load();
 }
 const view=owner.reservationLog={close,render,checkDay,syncSent};
 const timer=setInterval(checkDay,15000);
 modal.addEventListener('close',onClose);
 picker.onchange=search.oninput=render;refresh.onclick=load;
 load();
}
root.ReservationLog={open,recordDeletion,records,groupJobs};
})(globalThis);
