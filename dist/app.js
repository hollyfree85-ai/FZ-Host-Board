'use strict';
const $=id=>document.getElementById(id),C=HostCore,esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
let floorZoom=1,wasConnected=false,labelLayoutCache={key:'',positions:null},lastBoardRenderKey='',lastMapRenderKey='';
let connection,state,config,selected='',selectedShift=localStorage.getItem('fz_next_shift')||'PM',role='Front Host',managerAuthorized=false,seatDraft={},lastPanel='',lastAuthHash='',toastTimer,communications,floorAlerts,tableAlerts,cutAlerts,voiceCommands,appUpdates,partyDialog,weekHistory;
const formationLabel=k=>config?.formationNames?.[k]||k;
const owner=()=>managerAuthorized&&role==='Owner',manager=()=>managerAuthorized&&['Manager','Owner'].includes(role),shiftBoard=()=>state?.shifts[selectedShift],party=()=>state&&C.partyFor(state,selected),currentRow=p=>state?.shifts[p?.shift||selectedShift]?.rows.find(r=>r.id===p?.rowId);
function toast(message){const target=[...document.querySelectorAll('dialog[open]')].at(-1)||document.body;if($('toast').parentElement!==target)target.appendChild($('toast'));$('toast').textContent=message;$('toast').style.display='block';clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').style.display='none',6500);}
function notice(text,kind=''){$('notice').textContent=text;$('notice').className=kind;}
function openDialog(title,html){if($('modal').open)$('modal').close();$('modal').classList.toggle('table-history-dialog',title==='Table Log Book');$('modal').classList.toggle('party-dialog',title==='Party Recommendations');$('modalTitle').textContent=title;$('modalBody').innerHTML=html;$('modal').showModal();}
function closeDialog(){$('modal').close();$('seatWizard').close();}
function requireManager(){if(manager())return true;toast('Manager / Owner authorization is required. Choose your role at the top.');return false;}
function pane(name,historyTable){
 if(name==='historyLog'){
  if(!owner())return toast('History Log is available to the Owner only.');
  if(!state||!config)return toast('Waiting for the Board.');
 }
 if(['waiting','reservations'].includes(name)&&!$(name))name='board';
 if(name==='reservations'){
  if(!state||!config||!communications)return toast('Wait until the Board is ready.');
  communications.showReservationPage();
 }
 closeTable();
 if(name==='messages')refreshMessageForm();
 if(name==='board')requestAnimationFrame(positionFrontiers);
 if(name==='floor'){requestAnimationFrame(fitFloor);selectFloorRotation();}
 document.querySelectorAll('.pane').forEach(p=>p.classList.toggle('active',p.id===name));
 document.querySelectorAll('[data-pane]').forEach(b=>b.classList.toggle('active',b.dataset.pane===name));
 if(name==='historyLog'){
  weekHistory??=new HistoryLogView({
   getContext:()=>owner()&&state&&config&&$('historyLog').classList.contains('active')
    ? {state,config,now:connection.now(),connected:connection.connected} : null,
   readArchive:()=>connection.readHistoryDays(), onError:toast
  });
  weekHistory.open(historyTable);
 }else if(weekHistory?.active)weekHistory.clear();
}
function rowOptions(value='',all=false){return '<option value="">Choose server…</option>'+C.list(shiftBoard()?.rows).filter(r=>all||!r.cut).map(r=>`<option value="${esc(r.id)}" ${r.id===value?'selected':''}>${esc(C.staffName(r.server))} · ${esc(r.section)}${r.cut?' · CUT':''}</option>`).join('');}
function secondaryChoices(checked=[],own=''){const groups=new Map();for(const t of config.tables.filter(t=>t.id!==own&&(state.tables[t.id].status==='ready'||checked.includes(t.id))).sort((a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true}))){const category=/^Bar\b/i.test(t.id)?'BAR':t.id.match(/^[A-Za-z]+/)[0].toUpperCase();if(!groups.has(category))groups.set(category,[]);groups.get(category).push(t);}return '<div class="secondary-categories">'+[...groups].sort(([a],[b])=>a==='BAR'?1:b==='BAR'?-1:a.localeCompare(b)).map(([category,tables])=>`<fieldset class="secondary-category"><legend>${esc(category)}</legend><div class="secondary-grid">${tables.map(t=>`<label class="secondary-choice"><input type="checkbox" name="secondary" value="${esc(t.id)}" ${checked.includes(t.id)?'checked':''}>${esc(t.id)}</label>`).join('')}</div></fieldset>`).join('')+'</div>';}

function checkedSecondary(root=document){return [...root.querySelectorAll('input[name=secondary]:checked')].map(x=>x.value);}
function partyValues(p=party()){return p?{table:selected,partyId:p.id,partyVersion:p.version||1}: {table:selected};}
const shiftButtons={
 PM_SHIFT_START:{id:'startPmShift',sent:'PM shift announced'},
 CLOSING_SHIFT:{id:'closingShift',sent:'Closing shift announced'}
};
let shiftButtonTimer;
function canAnnounceShift(){
 return $('roleGate').hidden&&(role==='Front Host'||role==='Floor Host'||manager());
}
function refreshShiftButtons(live=connection?.connected&&!!state&&!!config&&!connection.busy){
 clearTimeout(shiftButtonTimer);
 let nextRefresh=Infinity;
 for(const [type,{id,sent}] of Object.entries(shiftButtons)){
  const {key,label,cooldown}=C.shiftAnnouncements[type],event=state?.[key];
  const remaining=event&&event.day===state.day?event.at+cooldown-connection.now():0;
  const button=$(id);
  button.textContent=remaining>0?sent:label;
  button.disabled=!live||!canAnnounceShift()||remaining>0;
  if(remaining>0)nextRefresh=Math.min(nextRefresh,remaining);
 }
 if(Number.isFinite(nextRefresh))shiftButtonTimer=setTimeout(refreshShiftButtons,nextRefresh+1);
}
async function announceShift(type){
 const {id,sent}=shiftButtons[type];
 if($(id).disabled||!canAnnounceShift()||!connection?.connected||connection.busy)return;
 const starting=type==='PM_SHIFT_START';
 try{
  const result=await send(type,starting?{shift:'PM'}:{},{message:sent});
  if(result&&starting&&canAnnounceShift()&&selectedShift!=='PM'){
   $('shift').value='PM';
   $('shift').dispatchEvent(new Event('change'));
  }
 }catch(_){/* send displays the database error. */}
}
async function send(type,values={},options={}){if(type==='SKIP_BEFORE'){if(!manager()||!$('roleGate').hidden)throw Error('Manager / Owner authorization is required. Choose your role at the top.');if(C.isBarSection(state?.shifts?.[values.shift||selectedShift]?.rows.find(r=>r.id===values.rowId)?.section))throw Error('SKIP BEFORE is available for server sections only. BAR AUTO SKIP is unchanged.');}if(C.shiftAnnouncements[type]&&!canAnnounceShift())throw Error('Enter as Host before announcing a shift.');if(!connection)throw Error('Database is not ready.');if(connection.busy){toast('One action is still waiting for confirmation.');return null;}const activeParty=type==='CLEAR_ENTRY'?state.parties?.[values.entryId]:C.partyFor(state,values.table),release=!!activeParty&&(type==='DELETE'||type==='CLEAR_ENTRY'||type==='STATUS'&&values.status==='ready');
 const restored=type==='UNDO'?state.undo?.[values.undoId]?.party:type==='RESTORE_READY'?C.list(state.shifts?.[values.shift||selectedShift]?.rows).flatMap(r=>C.list(r.entries)).find(e=>e.id===values.entryId):null;
 const reservationId=values.reservationId||activeParty?.reservationId||restored?.reservationId||Object.keys(communications?.reservations||{}).find(id=>{const r=communications.reservations[id];return r.partyId&&(r.partyId===activeParty?.id||r.partyId===restored?.id)||!!restored&&C.list(r.reopenedPartyIds).includes(restored.id);});
 const quotaAtomic=!!reservationId&&(release||type==='SEAT'||type==='UNDO'||type==='RESTORE_READY');
 const cmd=connection.command(type,{shift:selectedShift,...values,...(quotaAtomic?{quotaAtomic:true}:{} )});notice(type.replace(/_/g,' ')+' · waiting for database confirmation…','saving');try{const result=await connection.run(cmd);const paintStarted=performance.now();notice('LIVE · Board and Floor confirmed.');if(!options.keepDialog)closeDialog();lastPanel='';render();const displayMs=Math.round(performance.now()-paintStarted);$('lastSaved').textContent='Confirmed · DB '+((result.databaseMs??result.elapsed)/1000).toFixed(2)+'s · UI '+displayMs+'ms · tries '+(result.attempts||1);notice('LIVE · '+$('lastSaved').textContent);if(!options.quiet)toast(options.message||'SAVED');setTimeout(()=>tableAlerts?.check(),0);return result;}catch(e){notice(e.message,'error');if(!options.quiet)toast(e.message);throw e;}}
async function acceptRecommendation(candidate,people,context){
 if($('roleGate').hidden===false)throw Error('Enter as Host before seating.');
 if(!connection?.connected||connection.busy)throw Error('Wait until LIVE before accepting.');
 const board=shiftBoard();
 if(context.shift!==selectedShift||context.state.revision!==state.revision||context.state.day!==state.day||JSON.stringify(context.config.formations)!==JSON.stringify(config.formations))throw Error('Floor or rotation changed. Review the updated recommendation.');
 const reservationId=context.reservationId||'',record=reservationId?communications?.reservations?.[reservationId]:null;
 if(reservationId&&(!ReservationFlow.active(record)||record.people!==people||record.date!==state.day||JSON.stringify(record)!==context.reservationSnapshot))throw Error('Reservation changed. Reopen its details before accepting.');
 const records=Object.fromEntries(Object.entries(communications?.reservations||{}).filter(([id])=>id!==reservationId));
 let fresh=PartyRecommendations.search({state,config,shift:selectedShift,people,records,now:connection.now(),allowCrossSection:candidate.crossSection}).candidates.find(c=>!!c.inactive===!!candidate.inactive&&c.tables.join('|')===candidate.tables.join('|')&&(c.inactive?c.planFormation===candidate.planFormation:c.rowId===candidate.rowId&&c.server===candidate.server));
 if(!fresh)throw Error('This recommendation is no longer available. Choose an updated option.');
 if(fresh.inactive){const chosen=fresh.serverChoices.find(r=>r.rowId===candidate.rowId);if(!chosen)throw Error('Choose an eligible active server for these backup tables.');fresh={...fresh,...chosen};}
 const result=await send('SEAT',{table:fresh.tables[0],secondary:fresh.tables.slice(1),people,rowId:fresh.rowId,...(reservationId?{reservationId,reservationStamp:JSON.stringify(record)}:{}),confirmedRiskIds:C.risk(state,selectedShift,fresh.rowId,connection.now()).map(r=>r.id),recommendation:{revision:state.revision,formation:board.formation,formationKey:JSON.stringify(config.formations[board.formation]||{}),sectionRulesKey:JSON.stringify(config.sectionRules||{}),...(fresh.inactive?{backupFormation:fresh.planFormation,backupFormationKey:JSON.stringify(config.formations[fresh.planFormation])}:{}),assignments:Object.fromEntries(fresh.tables.map(id=>[id,board.assignments[id]]))}},{message:'SEATED · '+fresh.tables.join(' + ')+' · '+people+' guests · '+C.staffName(fresh.server)});
 if(!result)throw Error('Seating was not confirmed. Check the Floor before retrying.');

 return result;
}
function tableOwner(id){const b=shiftBoard(),rows=C.tableRows(b,config,id,true),row=rows.find(r=>!r.cut)||rows[0]||null,shared=C.sharedSections(b,config,id).length>0;return {row,rows,shared,section:C.tableSectionLabel(b,config,id,row)};}
function seatPartyLimit(ids,row){
 return C.partyLimit(shiftBoard(),config,ids,row,'',C.barPartyLimit(state.day,selectedShift));
}
function defaultSeatRow(id,people=2){const board=shiftBoard(),owners=C.tableRows(board,config,id);return C.rotationRows(board).find(r=>owners.some(o=>o.id===r.id)&&people<=seatPartyLimit([id],r))?.id||'';}
function sectionTableSummary(name,sec,ids){const shared=Object.entries(config.sectionRules?.shared?.[name]||{}).filter(([,owners])=>owners.includes(sec)).map(([id])=>id);return C.list(ids).filter(id=>!shared.includes(id)).join(', ')+(shared.length?' · 1/Bar shared: '+shared.join(', '):'');}

function renderMap(){if(!config||!state)return;const renderKey=JSON.stringify([selectedShift,selected,state.day,state.tables,state.parties,shiftBoard()?.formation,shiftBoard()?.assignments,shiftBoard()?.rows.map(r=>[r.id,r.server,r.section,r.cut]),communications?.reservations,config.tables,config.formations,config.sectionRules]);if(renderKey===lastMapRenderKey)return;lastMapRenderKey=renderKey;const map=$('map');if(!map.querySelector('.table'))for(const t of config.tables){const button=document.createElement('button');button.className='table';button.dataset.table=t.id;button.style.cssText=`left:${t.x}%;top:${Math.min(t.y,94)}%;width:${t.w}%;height:${Math.max(5,t.h)}%;transform:translate(-50%,-50%) rotate(${t.r||0}deg)`;button.onclick=()=>{if(selected!==t.id){seatDraft={};lastPanel='';}selected=t.id;const seated=C.partyFor(state,t.id);if(seated&&$('roleGate').hidden)publishScreenFocus(t.id,seated);renderMap();renderPanel();if(state.tables[t.id].status==='ready'&&!C.partyFor(state,t.id)){openSeatWizard({table:t.id,rowId:defaultSeatRow(t.id),step:1});return;}if(!$('tableDialog').open)$('tableDialog').showModal();};map.appendChild(button);}for(const button of map.querySelectorAll('.table')){const id=button.dataset.table,t=state.tables[id],p=C.partyFor(state,id),owner=tableOwner(id),r=p?currentRow(p):owner.row,secondary=!!p&&p.primary!==id;const reserved=t.status==='ready'&&Object.values(communications?.reservations||{}).some(v=>v.table===id&&v.date===state.day&&!(/cancel|complete|no.?show|deleted/i.test(v.status||''))&&C.reservationTime(v.date,v.time)+3600000>connection.now());button.className='table '+t.status+(reserved?' reserved':'')+(selected===id?' selected':'')+(secondary?' secondary':'');button.dataset.section=owner.section;button.dataset.server=owner.rows.map(r=>C.staffName(r.server)).join(' / ');button.setAttribute('aria-pressed',String(selected===id));button.setAttribute('aria-label',id+' '+(reserved?'reserved':t.status)+' · Section '+(owner.section||'unassigned')+' · '+(owner.rows.map(r=>C.staffName(r.server)).join(' / ')||'No server')+(p?' · Seated with '+C.staffName(r?.server):''));button.title=id+' · Section '+(owner.section||'—')+' · '+(owner.rows.map(r=>C.staffName(r.server)).join(' / ')||'UNASSIGNED');button.innerHTML='<strong>'+esc(id+(owner.section?'-'+owner.section:''))+'</strong><small>'+esc(secondary?'2ND · '+p.primary:p&&r?.id!==owner.row?.id?C.staffName(r?.server):'')+'</small>';}
 let layer=$('sectionLabels');if(!layer){layer=document.createElement('div');layer.id='sectionLabels';map.appendChild(layer);}else if(layer.parentElement!==map)map.appendChild(layer);let overflow=$('sectionOverflow');if(!overflow){overflow=document.createElement('div');overflow.id='sectionOverflow';map.parentElement.appendChild(overflow);}const groups=new Map();for(const t of config.tables){const o=tableOwner(t.id);if(!o.section)continue;const key=o.section+'|'+(o.row?.id||'unassigned');if(!groups.has(key))groups.set(key,{...o,tables:[]});groups.get(key).tables.push(t);}layer.setAttribute('aria-label','Sections and servers');const labelHTML=[...groups.values()].sort((a,b)=>a.section==='BAR'?1:b.section==='BAR'?-1:a.section.localeCompare(b.section,undefined,{numeric:true})).map(o=>`<div class="section-marker ${o.section==='BAR'?'bar-marker':''}" data-section-label="${esc(o.section)}" data-label-tables="${esc(o.tables.map(t=>t.id).join('|'))}"><span class="section-number">${esc(o.shared?'1/Bar':o.section==='BAR'?'BAR':'S'+o.section)}</span><strong class="section-server">${esc(o.rows.map(r=>(r.cut?'CUT · ':'')+C.staffName(r.server)).join(' / ')||'NOT ASSIGNED')}</strong></div>`).join('')||'<div class="section-empty">Choose Formation &amp; Servers to assign tables.</div>';if(layer.dataset.content!==labelHTML){layer.innerHTML=labelHTML;layer.dataset.content=labelHTML;delete layer.dataset.positioned;}requestAnimationFrame(fitFloor);$('floorFormation').textContent=shiftBoard()?.formation?formationLabel(shiftBoard().formation):'NO FORMATION · CHOOSE FORMATION & SERVERS';}
// Keep the map inside the visible tablet area even if Android reports a
// different 100dvh after the system bars or a PWA window change size.
function fitTabletCanvas(viewport,canvas){
 const frame=viewport.getBoundingClientRect(),status=$('notice').getBoundingClientRect(),nav=document.querySelector('nav').getBoundingClientRect();
 const visual=window.visualViewport;
 const visible=visual&&visual.scale===1?Math.min(window.innerHeight,visual.height+visual.offsetTop):window.innerHeight;
 const end=Math.min(frame.bottom,status.top,nav.top-status.height,visible-nav.height-status.height);
 const style=getComputedStyle(viewport),padding=(parseFloat(style.paddingTop)||0)+(parseFloat(style.paddingBottom)||0);
 const height=Math.floor(end-frame.top-padding);
 const limit=height>0&&frame.width>height*4;
 canvas.style.height=height>0?height+'px':'';
 // On very short landscape windows, allow room for the rotated corner tables.
 canvas.style.width=limit?height*4+'px':'';
 canvas.style.marginInline=limit?'auto':'';
}
function fitFloor(){const map=$('map');if(!map||!$('floor').classList.contains('active'))return;const viewport=$('floorViewport'),canvas=$('floorCanvas'),mobile=window.matchMedia?.('(max-width: 650px), (pointer: coarse) and (max-width: 959px) and (max-height: 500px), (pointer: coarse) and (max-height: 419px)').matches;
 if(mobile&&viewport.clientWidth&&viewport.clientHeight){canvas.style.marginInline='';const fit=Math.min(viewport.clientWidth/1200,viewport.clientHeight/700,1),scale=fit*floorZoom;canvas.style.width=(1200*scale)+'px';canvas.style.height=(700*scale)+'px';map.style.setProperty('--floor-map-scale',scale);}
 else if(!mobile){
  map.style.removeProperty('--floor-map-scale');
  if(window.innerWidth>=741)fitTabletCanvas(viewport,canvas);
  else{canvas.style.width='';canvas.style.height='';canvas.style.marginInline='';}
 }
 $('floorZoomOut').disabled=floorZoom<=1;$('floorZoomIn').disabled=floorZoom>=6;
 const width=map.clientWidth,height=map.clientHeight;
 if(!width||!height)return;
 const compact=width<600;
 const tablet=getComputedStyle(map).getPropertyValue('--tablet-floor').trim()==='1';
 for(const button of map.querySelectorAll('.table')){
  const t=config?.tables.find(t=>t.id===button.dataset.table);
  if(!t)continue;
  const section=button.dataset.section||'',party=C.partyFor(state,t.id),bar=/^Bar /i.test(t.id);
  const label=bar?t.id.replace(/^Bar /i,compact?'':'Bar'):t.id+(section&&!compact?'-'+section:'');
  let detail='';
  if(party&&party.primary!==t.id)detail='2ND · '+party.primary;
  else if(party&&C.sharedSections(shiftBoard(),config,t.id).length)detail=C.staffName(currentRow(party)?.server);
  else if(compact)detail=bar?'BAR':section?'S'+section:'';
  else if(bar&&!(tablet&&section.toUpperCase()==='BAR'))detail=section;
  button.querySelector('strong').textContent=label;
  button.querySelector('small').textContent=detail;
  const bw=width*t.w/100,bh=height*Math.max(5,t.h)/100;
  const availableHeight=tablet?(bh-4)*(detail ? .57 : .88):(bh-3)*(detail ? .48 : .7);
  const font=Math.max(5,Math.min(28,(bw-4)/(Math.max(2,label.length)*.62),availableHeight));
  button.style.setProperty('--table-font',font+'px');
  button.style.setProperty('--table-small-font',Math.max(4,Math.min(12,(bw-3)/(Math.max(3,detail.length)*.6),bh*.24))+'px');
 }
 positionSectionLabels(width,height);
}
function positionSectionLabels(width,height){const layer=$('sectionLabels'),overflow=$('sectionOverflow');if(!layer)return;const markers=[...layer.querySelectorAll('.section-marker')],groups=markers.map(m=>({tables:m.dataset.labelTables.split('|')})),key=JSON.stringify([width,height,config.tables,groups]);layer.classList.toggle('dense',markers.length>=8);if(layer.dataset.positioned===key)return;if(labelLayoutCache.key!==key)labelLayoutCache={key,positions:C.placeSectionLabels(width,height,config.tables,groups)};layer.dataset.positioned=key;markers.forEach((marker,i)=>{const pos=labelLayoutCache.positions[i];if(!pos){marker.hidden=true;return;}marker.hidden=false;const name=marker.querySelector('.section-server').textContent,longest=Math.max(...name.split(/\s+/).map(x=>x.length)),font=Math.max(8,Math.min(18,pos.h*.20,(pos.w-8)/(Math.max(longest,name.length/2)*.65)));const tabletName=Math.max(8,Math.min(22,(pos.h*.43-4)/(name.includes(' ')?2.1:1.05),(pos.w-12)/(Math.max(1,longest)*.69)));marker.style.cssText=`left:${pos.x}px!important;top:${pos.y}px!important;width:${pos.w}px!important;height:${pos.h}px!important;--classic-name:${font}px;--tablet-name:${tabletName}px;--classic-section:${Math.max(10,Math.min(21,pos.h*.22))}px`;});if(overflow)overflow.hidden=true;}
function renderFrontiers(){const rows=C.list(shiftBoard()?.rows).filter(r=>!r.cut),box=$('boardRows');box.querySelectorAll('.frontier-guide').forEach(x=>x.remove());if(!rows.length)return;const next=nextRow(),guides=[];if(next)guides.push(['min',C.rotationTurns(next)]);guides.push(['max',Math.max(...rows.map(C.rotationTurns))]);for(const [kind,count]of guides){const line=document.createElement('div');line.className='frontier-guide '+kind;line.dataset.turn=String(count+1);line.dataset.count=String(count);line.innerHTML='<span>'+kind.toUpperCase()+'<b>'+(count+1)+'</b></span>';box.appendChild(line);}requestAnimationFrame(positionFrontiers);}
function positionFrontiers(){const box=$('boardRows'),strip=box.querySelector('.turns');if(!strip)return;const b=box.getBoundingClientRect(),s=strip.getBoundingClientRect();for(const line of box.querySelectorAll('.frontier-guide')){const index=Number(line.dataset.count)%15;line.style.left=(s.left-b.left+index*s.width/15)+'px';}}
function renderPanel(){if(!state||!config||!selected)return;const t=state.tables[selected],p=party(),signature=owner()+'|'+selected+'|'+JSON.stringify(t)+'|'+JSON.stringify(p)+'|'+C.list(shiftBoard()?.rows).map(r=>[r.id,r.server,r.cut].join(':')).join(',');if(signature===lastPanel)return;lastPanel=signature;let html=`<div class="table-title"><strong>${esc(selected)}</strong><span class="pill ${esc(t.status)}">${esc(t.status.toUpperCase())} · ${esc(C.staffName((p?currentRow(p):tableOwner(selected).row)?.server)||'UNASSIGNED')}</span></div>`;
 if(p){const r=currentRow(p);html+=`<div class="panel-info"><b>${esc(C.staffName(r?.server))}</b> · ${p.people} guests<br>Main table <b>${esc(p.primary)}</b><br>Secondary <b>${esc(C.list(p.secondary).join(', ')||'None')}</b><br>${esc(p.shift)} · ${esc(r?.section||'')}</div><div class="actions"><button id="readyAction">READY</button><button id="cleanAction">CLEAN</button></div><div class="actions"><button id="moveAction">MOVE / CHANGE</button><button id="resetBoardAction" class="danger">RESET · REMOVE BOARD</button></div><button id="advancedToggle" class="full" aria-expanded="true">ADVANCED</button><div id="advancedActions" class="advanced-actions"><button id="peopleAction">EDIT PEOPLE</button><button id="deleteAction" class="danger">DELETE PARTY · REMOVE BOARD</button><button id="secondaryAction">EDIT SECONDARY</button></div>`;}
 else if(t.status==='reserved')html+='<p class="panel-info">RESERVED · This table is held and cannot be seated. Release it when ready to use.</p><button id="releaseReserved" class="primary full">CANCEL RESERVED · MARK READY</button>';
 else if(t.status==='cleaning')html+='<p class="panel-info">Table is being cleaned.</p><button id="readyAction" class="primary full">MARK READY</button>';
 else{const assigned=defaultSeatRow(selected);html+=`<button id="openSeatWizard" class="primary full">SEAT</button><button id="tableReserved" class="full">MARK RESERVED · HOLD TABLE</button><details class="direct-seat"><summary>MANUAL ASSIGN</summary><form id="seatForm"><label for="seatPeople">Guests</label><input class="field" id="seatPeople" type="number" min="1" max="120" required value="${seatDraft.people||2}"><label for="seatServer">Server</label><select class="field" id="seatServer" required>${rowOptions(seatDraft.rowId||assigned)}</select><label>Secondary tables · optional</label>${secondaryChoices(seatDraft.secondary||[],selected)}<button type="submit" class="primary full" id="seatSubmit">SUBMIT · SEAT PARTY</button></form></details>`;const undo=Object.values(state.undo).filter(u=>C.members(u.party).includes(selected)).sort((a,b)=>b.at-a.at)[0];if(undo)html+=`<button id="undoTableAction" class="full">UNDO DELETE · ${esc(undo.party.primary)}</button>`;}
 if(owner())html+='<button id="tableHistoryAction" class="full">TABLE LOG BOOK · TODAY</button><button id="tableWeekHistoryAction" class="full">HISTORY LOG · 14 DAYS</button>';$('tablePanel').innerHTML=html;if($('tableWeekHistoryAction'))$('tableWeekHistoryAction').onclick=()=>pane('historyLog',selected);if($('tableHistoryAction'))$('tableHistoryAction').onclick=()=>tableHistoryDialog(selected);if($('openSeatWizard'))$('openSeatWizard').onclick=()=>openSeatWizard({table:selected,rowId:defaultSeatRow(selected)});
 if($('tableReserved'))$('tableReserved').onclick=()=>send('TABLE_HOLD',{table:selected,reserved:true},{message:'TABLE RESERVED · BLOCKED FROM SEATING'}).catch(()=>{});
 if($('releaseReserved'))$('releaseReserved').onclick=()=>send('TABLE_HOLD',{table:selected,reserved:false},{message:'RESERVED CANCELLED · TABLE READY'}).catch(()=>{});
 if($('readyAction'))$('readyAction').onclick=()=>send('STATUS',{...partyValues(p),status:'ready'},{message:'Party tables READY · rotation count retained'}).then(result=>{if(result){closeTable();closeDialog();selected='';lastPanel='';renderMap();}}).catch(()=>{});
 if($('cleanAction'))$('cleanAction').onclick=()=>send('STATUS',{...partyValues(p),status:'cleaning'},{message:'Party tables marked CLEANING'}).catch(()=>{});
 if($('deleteAction')){const removeParty=()=>{const frozen=partyValues(p);void send('DELETE',frozen,{message:'PARTY REMOVED · ALL LINKED TABLES READY'}).catch(()=>{});};$('deleteAction').onclick=removeParty;$('resetBoardAction').onclick=removeParty;$('advancedToggle').onclick=()=>{const expanded=$('advancedActions').hidden;$('advancedActions').hidden=!expanded;$('advancedToggle').setAttribute('aria-expanded',String(expanded));};}
 if($('peopleAction'))$('peopleAction').onclick=()=>{const n=prompt('Guests for '+p.primary+' (1–120)',String(p.people));if(n!==null)void send('PEOPLE',{...partyValues(p),people:Number(n)},{message:'PEOPLE UPDATED · BOARD SLOTS REARRANGED'}).catch(()=>{});};
 if($('secondaryAction'))$('secondaryAction').onclick=()=>openPartyEdit(p,false);
 if($('moveAction'))$('moveAction').onclick=()=>openPartyEdit(p,true);
 if($('seatForm')){$('seatForm').oninput=()=>{seatDraft={people:$('seatPeople').value,rowId:$('seatServer').value,secondary:checkedSecondary($('seatForm'))};};$('seatForm').onsubmit=async e=>{e.preventDefault();const rowId=$('seatServer').value,people=Number($('seatPeople').value),warnings=C.risk(state,selectedShift,rowId,connection.now());if(warnings.length&&!confirm('RECENT PARTY WARNING\n\n'+warnings.map(x=>x.table+' · '+x.people+' guests').join('\n')+'\n\nSeat this party anyway?'))return;try{await send('SEAT',{table:selected,rowId,people,secondary:checkedSecondary($('seatForm')),confirmedRiskIds:warnings.map(x=>x.id)},{message:'PARTY SEATED · BOARD + FLOOR CONFIRMED'});seatDraft={};}catch(_){};};}
 if($('undoTableAction'))$('undoTableAction').onclick=()=>{const u=Object.values(state.undo).filter(u=>C.members(u.party).includes(selected)).sort((a,b)=>b.at-a.at)[0];if(u)void send('UNDO',{undoId:u.id},{message:'PARTY + SECONDARY + BOARD RESTORED'}).catch(()=>{});};
}
let wizard=null;
function closeTable(){if($('tableDialog')?.open)$('tableDialog').close();}
function finishRole(){render();$('roleGate').hidden=true;refreshShiftButtons();sessionStorage.setItem('fz_next_entered','1');pane('board');communications?.reservationAlertCheck();cutAlerts?.check();}
function initClassic(){
 window.addEventListener('resize',positionFrontiers);window.addEventListener('resize',fitFloor);window.addEventListener('pageshow',fitFloor);window.visualViewport?.addEventListener('resize',fitFloor);if(typeof ResizeObserver!=='undefined'){const observer=new ResizeObserver(fitFloor);observer.observe($('map'));observer.observe($('floorViewport'));observer.observe($('notice'));}for(const [id,multiplier]of [['floorZoomIn',1.5],['floorZoomOut',1/1.5],['floorZoomFit',0]])$(id).onclick=()=>{floorZoom=multiplier?Math.max(1,Math.min(6,floorZoom*multiplier)):1;fitFloor();if(!multiplier)$('floorViewport').scrollTo?.({left:0,top:0});};$('tableClose').onclick=closeTable;$('tableCancel').onclick=closeTable;$('wizardClose').onclick=()=>$('seatWizard').close();
 for(const [type,{id}] of Object.entries(shiftButtons))$(id).onclick=()=>announceShift(type);
 $('shiftBadge').onclick=()=>{$('shift').value=selectedShift==='PM'?'AM':'PM';$('shift').dispatchEvent(new Event('change'));};
 const showRoles=()=>{communications?.clearReservationPage();$('roleGate').hidden=false;refreshShiftButtons();$('reservationAlertStack')?.remove();if(communications)communications.shownReservationAlerts=new Set();};$('logout').onclick=()=>{managerAuthorized=false;role='Front Host';$('role').value=role;sessionStorage.removeItem('fz_next_entered');document.querySelectorAll('dialog[open]').forEach(d=>d.close());seatDraft={};wizard=null;selected='';lastPanel='';showRoles();communications?.modeB?.disconnect();cutAlerts?.check();communications?.publishPresence();communications?.reservationAlertCheck();render();};$('changeRole').onclick=showRoles;
 $('roleGate').hidden=!!sessionStorage.getItem('fz_next_entered');document.querySelectorAll('[data-entry-role]').forEach(b=>b.onclick=()=>{if(b.dataset.entryRole!=='Front Host'&&(!state||!config))return toast('Wait until the database is ready.');void changeRole(b.dataset.entryRole);});
}
function openSeatWizard(values={}){if(!state||!config||!connection?.connected)return toast('Wait until LIVE before seating.');closeTable();wizard={step:0,table:'',rowId:'',people:2,secondary:[],...values};drawWizard();if(!$('seatWizard').open)$('seatWizard').showModal();}
function drawWizard(){const w=wizard;if(!w)return;const titles=['Choose Table','Choose People','Choose Server & Submit'];$('wizardStep').textContent='STEP '+(w.step+1)+' OF 3';$('wizardTitle').textContent=titles[w.step];document.querySelectorAll('.wizard-bars i').forEach((b,i)=>b.className=i<=w.step?'active':'');$('wizardNext').textContent=w.step===2?'SUBMIT':'NEXT';$('wizardBack').textContent=w.step===0?'CANCEL':'PREVIOUS';let html='';
 if(w.step===0){html='<div class="classic-pick-grid">'+config.tables.map(t=>`<button data-pick-table="${esc(t.id)}" class="pick-btn ${w.table===t.id?'selected':''} ${state.tables[t.id].status}" ${state.tables[t.id].status!=='ready'?'disabled':''}>${esc(t.id)}</button>`).join('')+'</div>';}
 if(w.step===1){const limit=seatPartyLimit([w.table,...w.secondary]);html=(limit===5?'<p class="panel-info">BAR SECTION · MAXIMUM 5 GUESTS PER PARTY</p>':'')+'<p class="wizard-caption">PARTY SIZE · ROTATION = PEOPLE ÷ 4, ROUNDED UP</p><div class="people-pick-grid">'+Array.from({length:20},(_,i)=>`<button class="pick-btn ${w.people===i+1?'selected':''}" data-people="${i+1}" ${i+1>limit?'disabled':''}>${i+1}</button>`).join('')+`</div><label for="wizardPeople">Number of guests</label><input id="wizardPeople" class="field" type="number" min="1" max="${limit}" value="${w.people}"><div class="secondary-box"><b>Secondary tables · optional</b>${secondaryChoices(w.secondary,w.table)}</div>`;}
 if(w.step===2){html=(C.sharedSections(shiftBoard(),config,w.table).length?'<p class="panel-info">1/Bar · Shared by Server 1 and Bartender. Rotation counts for the selected employee.</p>':'')+'<label for="serverSearch" class="sr-only">Search server name</label><input id="serverSearch" class="field" placeholder="Search server name…"><p class="wizard-caption">3 NAMES PER ROW · FORMATION SERVERS</p><div class="wizard-server-grid">'+C.list(shiftBoard()?.rows).filter(r=>!r.cut).map(r=>`<button class="pick-btn server-pick ${r.id===w.rowId?'selected':''}" data-server="${esc(r.id)}" ${w.people>seatPartyLimit([w.table,...w.secondary],r)?'disabled title="BAR section: maximum 5 guests"':''}><strong>${esc(C.staffName(r.server))}</strong><small>Section ${esc(r.section)}</small></button>`).join('')+'</div>'+`<div class="review"><div><span>TABLE</span><b>${esc(w.table)}</b></div><div><span>GUESTS</span><b>${w.people}</b></div><div><span>SECONDARY</span><b>${esc(w.secondary.join(', ')||'None')}</b></div></div>`;}
 if(owner()&&w.table)html+='<button type="button" id="wizardTableHistory" data-owner-only>HISTORY LOG · '+esc(w.table)+'</button>';
 $('wizardBody').innerHTML=html;
 if($('wizardTableHistory'))$('wizardTableHistory').onclick=()=>{if(!owner())return;$('seatWizard').close();pane('historyLog',w.table);};
 if($('serverSearch'))$('serverSearch').oninput=()=>{$('wizardBody').querySelectorAll('[data-server]').forEach(button=>button.hidden=!button.textContent.toLowerCase().includes($('serverSearch').value.trim().toLowerCase()));};
 $('wizardBody').querySelectorAll('[data-pick-table]').forEach(b=>b.onclick=()=>{w.table=b.dataset.pickTable;if(!w.rowId)w.rowId=defaultSeatRow(w.table,w.people)||nextRow()?.id||'';w.secondary=w.secondary.filter(t=>t!==w.table);drawWizard();});
 $('wizardBody').querySelectorAll('[data-people]').forEach(b=>b.onclick=()=>{w.people=Number(b.dataset.people);drawWizard();});if($('wizardPeople'))$('wizardPeople').oninput=()=>{w.people=Number($('wizardPeople').value);};
 $('wizardBody').querySelectorAll('input[name=secondary]').forEach(b=>b.onchange=()=>{w.secondary=checkedSecondary($('wizardBody'));drawWizard();});$('wizardBody').querySelectorAll('[data-server]').forEach(b=>b.onclick=()=>{w.rowId=b.dataset.server;drawWizard();});
 $('wizardBack').onclick=()=>{if(w.step===0)$('seatWizard').close();else{w.step--;drawWizard();}};
 $('wizardMarkReserved').disabled=connection.busy||!connection.connected||!w.table||state.tables[w.table]?.status!=='ready';$('wizardMarkReserved').onclick=()=>{if(!w.table)return toast('Choose a READY table first.');void send('TABLE_HOLD',{table:w.table,reserved:true},{message:w.table+' RESERVED · BLOCKED FROM SEATING'}).then(result=>{if(result)wizard=null;}).catch(()=>{});};
 $('wizardNext').disabled=connection.busy||!connection.connected;
 $('wizardNext').onclick=async()=>{if(connection.busy)return toast('One action is still waiting for confirmation.');if(!w.table)return toast('Choose a READY table.');if(w.step===0){w.step=1;return drawWizard();}if(!Number.isInteger(w.people)||w.people<1||w.people>120)return toast('Enter 1–120 guests.');try{C.checkPartyLimit(shiftBoard(),config,[w.table,...w.secondary],w.people,w.step===2?C.list(shiftBoard()?.rows).find(r=>r.id===w.rowId):null,'',C.barPartyLimit(state.day,selectedShift));}catch(e){return toast(e.message);}if(w.step===1){const chosen=C.list(shiftBoard()?.rows).find(r=>r.id===w.rowId);if(C.sharedSections(shiftBoard(),config,w.table).length&&(!chosen||chosen.cut||w.people>seatPartyLimit([w.table,...w.secondary],chosen)))w.rowId=defaultSeatRow(w.table,w.people);w.step=2;return drawWizard();}if(!w.rowId)return toast('Choose a server.');const warnings=C.risk(state,selectedShift,w.rowId,connection.now());if(warnings.length&&!confirm('RECENT PARTY WARNING\n\n'+warnings.map(x=>x.table+' · '+x.people+' guests').join('\n')+'\n\nSeat this party anyway?'))return;try{selected=w.table;seatDraft={};lastPanel='';await send('SEAT',{table:w.table,rowId:w.rowId,people:w.people,secondary:w.secondary,confirmedRiskIds:warnings.map(x=>x.id)},{message:'PARTY SEATED · BOARD + FLOOR CONFIRMED'});wizard=null;}catch(_){};};
}

function sectionOrder(a,b){return C.sectionOrder(a,b);}
function nextRow(){return C.nextBoardRow(shiftBoard());}
// Share the rank, server and section displayed on the selected Floor.
let floorSnapshot=null, floorSelectionAt=0, lastMirrorKey='', mirrorBusy=false;
function selectFloorRotation(){
 if(!connection)return;
 floorSelectionAt=Math.max(connection.now(),floorSelectionAt+1);
 publishFloorRotation();
}
async function publishFloorRotation(){
 const snap=floorSnapshot;
 if(mirrorBusy||!snap||snap.shift!==selectedShift||!connection?.connected||!communications?.reservations||
    !$('roleGate').hidden||document.hidden||snap.day!==C.dayAt(connection.now()))return;
 const selectedAt=floorSelectionAt, key=JSON.stringify([snap.day,snap.shift,snap.cards,selectedAt]);
 if(key===lastMirrorKey)return;
 mirrorBusy=true;
 const updatedAt=connection.now();
 try{
  await connection.ref.child('floorRotation').transaction(current=>{
   if(floorSnapshot!==snap||floorSelectionAt!==selectedAt||snap.shift!==selectedShift)return;
   if(current?.day>snap.day)return;
   if(current?.day===snap.day){
    // Background renders from another tablet cannot switch the staff TV's shift.
    if(current.shift!==snap.shift&&selectedAt<=(current.selectedAt||0))return;
    if(current.shift===snap.shift&&(current.revision>snap.revision||
      (current.revision===snap.revision&&current.updatedAt>updatedAt)))return;
   }
   return {...snap,updatedAt,selectedAt:Math.max(selectedAt,current?.day===snap.day?current.selectedAt||0:0)};
  },undefined,false);
  if(floorSnapshot===snap&&floorSelectionAt===selectedAt)lastMirrorKey=key;
 }catch{ /* The next Floor render retries while connected. */ }
 finally{
  mirrorBusy=false;
  if(floorSnapshot!==snap||floorSelectionAt!==selectedAt)void publishFloorRotation();
 }
}
function renderFloorRotation(ordered,held){
 const list=$('floorRotationOrder'),rows=ordered.slice(0,10),cards=[];
 while(list.children.length>rows.length)list.lastElementChild.remove();
 rows.forEach((row,index)=>{
  let item=list.children[index];
  if(!item){
   item=document.createElement('li');
   item.innerHTML='<span class="floor-rank">#'+(index+1)+'</span> <strong></strong> <span class="floor-section"></span>';
   if(index===0)item.querySelector('strong').id='floorNextName';
   list.appendChild(item);
  }
  const name=C.staffName(row.server);
  item.querySelector('strong').textContent=name;
  const section=row.section==='BAR'?'Bar':'S'+(row.section||'—');
  item.querySelector('.floor-section').textContent='('+section+')';
  const board=shiftBoard();
  const ready=config.tables.some(table=>{
   const floor=state.tables[table.id];
   return floor?.status==='ready'&&!floor.partyId&&!held.has(table.id)&&
    C.tableRows(board,config,table.id).some(owner=>owner.id===row.id);
  });
  cards.push({name,detail:section,tableCount:C.boardTableCount(row),ready});
 });
 $('floorRotationEmpty').hidden=rows.length>0;
 floorSnapshot={day:state.day,shift:selectedShift,revision:state.revision||0,cards};
 void publishFloorRotation();
}
function renderBoard(){
 const b=shiftBoard();if(!b)return false;
 const cutNow=connection.now(),held=PartyRecommendations.heldTables(communications?.reservations,state.day,cutNow);
 const renderKey=JSON.stringify([selectedShift,b,state.tables,config.sectionRules,config.tables.map(t=>t.id),[...held],Math.floor(cutNow/60000)]);
 if(lastBoardRenderKey===renderKey){void publishFloorRotation();return false;}
 lastBoardRenderKey=renderKey;
 const ordered=C.boardRotationRows(b),next=ordered[0],active=b.rows.filter(r=>!r.cut).sort(sectionOrder);
 const available=next?config.tables.filter(table=>{
  const floorTable=state.tables[table.id];
  return floorTable?.status==='ready'&&!floorTable.partyId&&!held.has(table.id)&&
    C.tableRows(b,config,table.id).some(owner=>owner.id===next.id);
 }):[];
 renderFloorRotation(ordered,held);
 $('nextName').textContent=C.staffName(next?.server)||'—';
 $('nextMeta').textContent=next?'BOX '+(C.rotationTurns(next)+1)+' · SECTION '+next.section+' · '+C.boardTableCount(next)+' TABLES':'Set a formation to begin';$('nextReady').textContent=next?'READY TABLES · '+available.length+' AVAILABLE · '+(available.map(t=>t.id).join(' · ')||'None'):'';$('seatNext').disabled=!next||!connection?.connected||connection.busy;$('seatNext').onclick=()=>openSeatWizard({rowId:next?.id||''});$('teamCount').textContent=active.length+' active';
 $('boardRows').innerHTML=active.length?active.map(r=>{const cells=r.entries.flatMap(e=>e.kind==='party'?[`<button class="turn party" data-party-table="${esc(e.primary)}" title="${esc(e.primary)} · ${e.people} guests"><b>${esc(e.primary)}</b><small>${e.people} guests</small></button>`,...Array.from({length:Math.ceil(e.people/4)-1},()=>`<button class="turn party continuation" data-party-table="${esc(e.primary)}" title="${esc(e.primary)} · ${e.people} guests · same party"><b>${esc(e.primary)}</b><small>same party</small></button>`)]:[`<button class="turn ${e.kind}" ${e.kind==='manual'?`data-unskip="${esc(e.id)}" data-row="${esc(r.id)}"`:''} title="${e.kind==='auto'?'BAR AUTO':'MANUAL'} SKIP"><b>SKIP</b></button>`]);
 const used=cells.length,shown=Math.max(45,Math.ceil(used/15)*15);while(cells.length<shown)cells.push(`<div class="turn empty ${cells.length===used?'current':''}" aria-label="Empty turn ${cells.length+1}"></div>`);return `<article class="board-row ${r.cut?'cut':''} ${r===next?'next':''}"><div class="row-meta"><span class="section-bubble">${esc(r.section==='BAR'?'BAR':'S'+r.section)}</span><div><strong>${esc(C.staffName(r.server))}</strong><small>${C.boardTableCount(r)} tables · ${used} turns${r.cut?' · CUT':''}</small><span class="work-shift-chip">${esc(r.workShift||selectedShift)}</span><small class="cut-advice">${esc(boardCutLabel(r))}</small></div></div><div class="turns">${cells.join('')}</div><div class="row-actions"><button class="row-seat" data-row-seat="${esc(r.id)}" ${r.cut?'disabled':''}>SEAT</button><button class="row-skip" data-skip="${esc(r.id)}">SKIP</button><button class="row-floor" data-row-floor="${esc(r.id)}">FLOOR</button>${!C.isBarSection(r.section)?`<button class="row-skip-before" data-skip-before="${esc(r.id)}" ${!r.entries.some(e=>e.kind==='party')||!connection?.connected||connection.busy?'disabled':''}>SKIP BEFORE</button>`:''}<button class="row-clear danger" data-row-clear="${esc(r.id)}">CLEAR</button>${selectedShift==='PM'&&String(r.section).toUpperCase().includes('BAR')?`<button class="bar-toggle ${r.barAuto!==false?'on':'off'}" data-bar-toggle="${esc(r.id)}" data-bar-next="${r.barAuto===false}" aria-pressed="${r.barAuto!==false}">AUTO SKIP ${r.barAuto!==false?'ON':'OFF'}</button>`:''}</div></article>`;}).join(''):'<div class="empty-state"><h3>No active servers.</h3><p>Use Cut / Uncut Employee to restore a server, or set Formation &amp; Servers for a new shift.</p><button class="primary" data-op="setup">FORMATION &amp; SERVERS</button></div>';
 $('boardRows').querySelectorAll('[data-row-clear]').forEach(b=>b.onclick=()=>clearBoardEntryDialog(b.dataset.rowClear));$('boardRows').querySelectorAll('[data-skip-before]').forEach(b=>b.onclick=()=>skipBeforeDialog(b.dataset.skipBefore));$('boardRows').querySelectorAll('[data-skip]').forEach(b=>b.onclick=()=>{const answer=prompt('How many skips? (1–60)','1');if(answer===null)return;const count=Number(answer);if(!Number.isInteger(count)||count<1||count>60)return toast('Enter 1–60 skips.');void send('SKIP',{rowId:b.dataset.skip,count},{message:count+' MANUAL SKIP'+(count===1?'':'S')+' ADDED'}).catch(()=>{});});$('boardRows').querySelectorAll('[data-unskip]').forEach(b=>b.onclick=()=>{if(requireManager())void send('SKIP',{rowId:b.dataset.row,entryId:b.dataset.unskip},{message:'MANUAL SKIP REMOVED'}).catch(()=>{});});$('boardRows').querySelectorAll('[data-op]').forEach(b=>b.onclick=()=>operation(b.dataset.op));$('boardRows').querySelectorAll('[data-bar-toggle]').forEach(b=>b.onclick=()=>send('ROW_EDIT',{rowId:b.dataset.barToggle,barAuto:b.dataset.barNext==='true'},{message:'BAR AUTO SKIP '+(b.dataset.barNext==='true'?'ON':'OFF')}).catch(()=>{}));$('boardRows').querySelectorAll('[data-row-seat]').forEach(b=>b.onclick=()=>openSeatWizard({rowId:b.dataset.rowSeat}));$('boardRows').querySelectorAll('[data-row-floor]').forEach(b=>b.onclick=()=>pane('floor'));$('boardRows').querySelectorAll('[data-party-table]').forEach(b=>b.onclick=()=>{pane('floor');$('map').querySelector('[data-table="'+b.dataset.partyTable+'"]').click();});}
function renderWaiting(){
 if(!$('waitingRows'))return;
 const today=C.queueDay(connection.now()),rows=Object.values(state.waiting||{}).filter(r=>!r.done&&(r.queueDay||C.queueDay(r.at))===today).sort((a,b)=>(a.queueNumber||0)-(b.queueNumber||0)||a.at-b.at),root=$('waitingRows'),mode=communications?.modeB;
 const num=r=>Number.isSafeInteger(r.queueNumber)?'#'+String(r.queueNumber).padStart(3,'0'):'—';
 const html=rows.map(r=>{const job=mode?.waitingJob(r),sent=!!r.smsSentAt||['sent','delivered'].includes(job?.status),sending=mode?.isSending(r.id,'wait');return `<article class="waiting-row"><div><strong>${esc(num(r))} · ${esc(r.name)}</strong><span>${esc(r.phone)} · ${r.people?esc(r.people)+' guests':'Guests not recorded'} · ${esc(new Date(r.at).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'}))}${job?' · '+esc(mode.statusLabel(job.status)):sent?' · SMS SENT':sending?' · REQUESTING SMS…':''}</span></div><button type="button" class="wait-icon ${sent?'primary':''}" data-wait-text="${esc(r.id)}" ${job||sent||sending?'disabled data-sms-locked':!connection.connected||connection.busy?'disabled':''} title="Send table ready text" aria-label="Send table ready text">🔔</button><button type="button" class="wait-icon primary" data-wait-finish="${esc(r.id)}" data-status="seated" title="Seated" aria-label="Seated">✓</button><button type="button" class="wait-icon danger" data-wait-finish="${esc(r.id)}" data-status="cancelled" title="Cancel" aria-label="Cancel">🗑</button></article>`;}).join('')||'<p>No guests waiting.</p>';
 if(root.dataset.content!==html){root.dataset.content=html;root.innerHTML=html;
 root.querySelectorAll('[data-wait-finish]').forEach(b=>b.onclick=()=>{const r=state.waiting?.[b.dataset.waitFinish];if(!r)return;if(b.dataset.status==='cancelled'&&!confirm('Cancel '+r.name+' from the waiting list?'))return;void send('WAIT_FINISH',{waitId:r.id,status:b.dataset.status,actor:role},{keepDialog:true,message:b.dataset.status==='seated'?'GUEST SEATED':'GUEST CANCELLED'}).catch(()=>{});});
 root.querySelectorAll('[data-wait-text]').forEach(b=>{
  const displayed=rows.find(r=>r.id===b.dataset.waitText);
  b.onclick=async()=>{if(!b.isConnected||!displayed)return;const mode=communications?.modeB;if(!mode)return toast('SMS unavailable.');await mode.sendWaiting(displayed);};
 });
 }
}
function openWaitingHistory(){
 // Delayed callbacks update only this guest, without ticking Floor's revision.
 const rows=Object.values(state.waitingHistory||{}).map(r=>{
  if(r.smsSentAt)return r;
  const job=communications?.modeB?.waitingJob(r);
  return ['sent','delivered'].includes(job?.status)&&job.updated_at?{...r,smsSentAt:job.updated_at}:r;
 }).sort((a,b)=>b.finishedAt-a.finishedAt);openDialog('Waiting List History',`<p class="helper">Last 14 calendar days · Huntsville time</p>${rows.map(r=>`<div class="panel-info"><strong>${esc(r.queueDay)} · #${esc(String(r.queueNumber||0).padStart(3,'0'))} · ${esc(r.name)}</strong><p>${esc(r.phone)} · ${esc(r.people)} guests · ${esc(String(r.status).toUpperCase())}</p><small>Joined ${esc(new Date(r.at).toLocaleString('en-US',{timeZone:'America/Chicago'}))} · ${esc(new Date(r.finishedAt).toLocaleString('en-US',{timeZone:'America/Chicago'}))} · ${esc(r.actor||'Host')}${r.smsSentAt?' · SMS sent '+esc(new Date(r.smsSentAt).toLocaleString('en-US',{timeZone:'America/Chicago'})):''}</small></div>`).join('')||'<p>No waiting list history yet.</p>'}`);}

function publishScreenFocus(table,p){
 if(!connection?.connected)return toast('Offline · table could not be shown on the server screen.');
 const cmd=connection.command('SCREEN_FOCUS',{shift:p.shift,table,partyId:p.id,rowId:p.rowId,server:currentRow(p)?.server});
 // A table inspection must never lock the host's seating/edit controls.
 void connection.liveRef.transaction(raw=>{
  if(!raw)return;
  try{return C.reduce(raw,cmd,config,connection.now());}catch{return;}
 },undefined,false).then(r=>{if(!r.committed)toast('Table changed. Reopen it to show it on the server screen.');}).catch(()=>toast('Server screen update failed. Tap the table again.'));
}
function setChoices(select,items,empty){
 const previous=select.value,options=[new Option(empty,'')];
 for(const [value,label] of items)options.push(new Option(label,value));
 select.replaceChildren(...options);
 if(items.some(([value])=>value===previous))select.value=previous;
}
const messageComposers=[
 {form:'dailyMotivationForm',field:'dailyMotivationText',button:'saveDailyMotivation',status:'dailyMotivationStatus',type:'DAILY_MOTIVATION',confirmation:'Saved on the server board for today.'}
];
function setupShoutSlots(){
 for(let slot=1;slot<=5;slot++){
  const form=document.createElement('form');
  form.className='shout-slot';
  form.innerHTML='<input name="message" maxlength="200" placeholder="Enter a message…" required><input name="duration" type="number" value="15" min="1" step="1" required><select name="unit"><option value="1">Minutes</option><option value="60">Hours</option></select><button>Start</button>';
  const [message,duration,unit,button]=form.elements;
  message.setAttribute('aria-label','Message '+slot);
  duration.setAttribute('aria-label','Duration for message '+slot);
  unit.setAttribute('aria-label','Duration unit for message '+slot);
  if(slot===1){message.id='specialShoutText';button.id='sendSpecialShout';}
  for(const field of [message,duration,unit])field.oninput=refreshShoutSlots;
  form.onsubmit=async event=>{
   event.preventDefault();
   if(button.disabled||!$('roleGate').hidden)return;
   const token=form.dataset.token;
   const result=await send('SHOUT_SLOT',{slot,token,text:message.value.trim(),minutes:Number(duration.value)*Number(unit.value),unit:Number(unit.value)},{keepDialog:true,quiet:true});
   if(result)$('specialShoutStatus').textContent=token?'Message stopped.':'Message started in Live Messages.';
   refreshShoutSlots();
  };
  $('shoutSlots').append(form);
 }
}
function refreshShoutSlots(){
 Array.from($('shoutSlots').children).forEach((form,index)=>{
  const [message,duration,unit,button]=form.elements;
  const saved=state?.shoutSlots?.['s'+(index+1)];
  const active=saved && saved.until>connection.now();
  const token=active?saved.id:'';
  if(form.dataset.token!==token){
   if(active){message.value=saved.text;unit.value=String(saved.unit);duration.value=String(saved.minutes/saved.unit);}
   else if(form.dataset.token)message.value='';
   form.dataset.token=token;
  }
  message.disabled=duration.disabled=unit.disabled=!!active;
  button.textContent=active?'Stop':'Start';
  button.disabled=!state||!connection?.connected||connection.busy||(!active&&(!message.value.trim()||!duration.validity.valid));
 });
}
function refreshComposers(){
 refreshShoutSlots();
 for(const item of messageComposers){
  $(item.button).disabled=!$(item.field).value.trim()||!state||!connection?.connected||connection.busy;
 }
 const field=$('dailyMotivationText');
 const saved=state?.dailyMotivation;
 if(saved?.day===state?.day && saved?.text)field.placeholder=saved.text;
 else field.placeholder=field.dataset.example;
}
async function saveComposer(event,item){
 event.preventDefault();
 const field=$(item.field),status=$(item.status),text=field.value.trim();
 if($(item.button).disabled||!$('roleGate').hidden||!connection?.connected||connection.busy||!text)return;
 $(item.button).disabled=true;
 try{
  const result=await send(item.type,{text},{keepDialog:true,quiet:true});
  if(result){
   if(field.value.trim()===text)field.value='';
   status.textContent=item.confirmation;
  }
 }catch(error){status.textContent=error.message;}
 finally{refreshComposers();}
}
function refreshMessageForm(){
 if(!state)return;
 refreshComposers();
 const servers=$('messageServer'),tables=$('messageTable');
 const rows=C.list(shiftBoard()?.rows).filter(r=>r.server);
 setChoices(servers,rows.map(r=>[JSON.stringify([r.id,r.server]),C.staffName(r.server)+' · '+r.section]),'Choose server');
 const row=rows.find(r=>JSON.stringify([r.id,r.server])===servers.value);
 const choices=[];
 for(const p of Object.values(state.parties)){
  if(p.shift!==selectedShift||p.rowId!==row?.id)continue;
  for(const t of C.members(p))choices.push([JSON.stringify([p.id,t]),t]);
 }
 choices.sort((a,b)=>a[1].localeCompare(b[1],undefined,{numeric:true}));
 setChoices(tables,choices,row&&!choices.length?'No seated tables':'Choose table');
 tables.disabled=!choices.length;
 for(const button of $('messageForm').querySelectorAll('button'))button.disabled=!tables.value||!connection?.connected||connection.busy;
}
async function sendServerMessage(event){
 event.preventDefault();
 const button=event.submitter;
 if(!button||button.disabled||!['new','help'].includes(button.value)||!$('roleGate').hidden||!$('messageTable').value||!$('messageServer').value)return;
 const [partyId,table]=JSON.parse($('messageTable').value),[rowId,server]=JSON.parse($('messageServer').value);
 for(const action of $('messageForm').querySelectorAll('button'))action.disabled=true;
 try{
  const result=await send('SERVER_CALL',{table,partyId,rowId,server,messageKind:button.value},{keepDialog:true,quiet:true});
  if(result)$('messageStatus').textContent=button.textContent+' sent · '+C.staffName(server)+' · '+table;
 }catch(error){$('messageStatus').textContent=error.message;}
 finally{refreshMessageForm();}
}
function render(){if(!state||!config)return;communications?.syncReservationDay();refreshShiftButtons();document.querySelectorAll('[data-owner-only]').forEach(e=>e.hidden=!owner());if(weekHistory?.active){if(owner())weekHistory.refresh();else pane('board');}if(!owner()&&$('modal').classList.contains('table-history-dialog')){if($('modal').open)$('modal').close();$('modalBody').replaceChildren();$('modal').classList.remove('table-history-dialog');}$('logout').textContent=(manager()?role.toUpperCase()+' ':'')+'LOG OUT';$('day').textContent=state.day;$('shiftBadge').textContent=selectedShift;if($('messages').classList.contains('active'))refreshMessageForm();renderWaiting();renderMap();renderPanel();partyDialog?.refresh();if(renderBoard()!==false)renderFrontiers();}
// A historical correction is anchored to a specific party entry, not a table name.
function skipBeforeDialog(rowId){
 if(!$('roleGate').hidden||!requireManager())return;
 if(!connection?.connected||connection.busy)return toast('Wait until LIVE before editing SKIPs.');
 const row=shiftBoard()?.rows.find(r=>r.id===rowId),shift=selectedShift,day=state.day;
 if(!row||row.cut)return toast('This server row is no longer active.');
 if(C.isBarSection(row.section))return toast('SKIP BEFORE is available for server sections only. BAR AUTO SKIP is unchanged.');
 const entries=C.list(row.entries).map(e=>({...e})),expectedServer=row.server,expectedSection=row.section,slots=e=>e.kind==='party'?Math.ceil(e.people/4):1;
 const signature=r=>C.list(r.entries).map(e=>[e.id,e.kind,e.primary||'',e.people||0]);
 const expectedEntries=signature(row),beforeTables=C.boardTableCount(row),beforeSlots=C.slots(row),addMax=Math.min(60,60-beforeSlots);
 const targets=[];let turn=1;
 for(const e of entries){if(e.kind==='party')targets.push({id:e.id,label:e.primary+' · '+e.people+' guests · Turn '+turn+(slots(e)>1?'–'+(turn+slots(e)-1):'')});turn+=slots(e);}
 if(!targets.length)return toast('Seat a table before using SKIP BEFORE.');
 openDialog('Skip Before Table',`<p class="helper">${esc(C.staffName(row.server))} · ${esc(shift)} · Correct the Board history without changing seated tables.</p><label for="skipBeforeTarget">Before table</label><select id="skipBeforeTarget" class="field">${targets.map(t=>`<option value="${esc(t.id)}">${esc(t.label)}</option>`).join('')}</select><label for="skipBeforeMode">Action</label><select id="skipBeforeMode" class="field"><option value="move">Move existing SKIPs from after this table (same turns)</option><option value="add">Add new SKIPs before this table (adds turns)</option></select><label for="skipBeforeCount">Number of manual SKIPs</label><input id="skipBeforeCount" class="field" type="number" min="1" step="1" value="1" inputmode="numeric"><p id="skipBeforeHint" class="helper"></p><p id="skipBeforePreview" class="panel-info" role="status" aria-live="polite"></p><button id="saveSkipBefore" class="primary full">SAVE SKIP BEFORE</button><button id="cancelSkipBefore" class="full">CANCEL</button>`);
 const dialog=$('modal'),targetInput=$('skipBeforeTarget'),modeInput=$('skipBeforeMode'),countInput=$('skipBeforeCount'),hint=$('skipBeforeHint'),preview=$('skipBeforePreview'),save=$('saveSkipBefore'),cancel=$('cancelSkipBefore');
 let saving=false;
 const laterManual=()=>entries.slice(entries.findIndex(e=>e.id===targetInput.value)+1).filter(e=>e.kind==='manual');
 const options=()=>{
  const later=laterManual();
  modeInput.options[0].disabled=!later.length;modeInput.options[1].disabled=addMax<=0;
  return later;
 };
 const currentMax=()=>modeInput.value==='move'?laterManual().length:modeInput.value==='add'?addMax:0;
 const newPlan=()=>{
  const target=entries.find(e=>e.id===targetInput.value&&e.kind==='party'),count=Number(countInput.value),max=currentMax();
  if(!target||!Number.isInteger(count)||count<1||count>max)return null;
  const moving=modeInput.value==='move',moveEntryIds=moving?laterManual().slice(0,count).map(e=>e.id):null;
  return {target,count,moving,moveEntryIds};
 };
 const refresh=()=>{
  const max=currentMax();countInput.max=String(max);countInput.disabled=!max||saving;
  hint.textContent=modeInput.value==='move'?max+' manual SKIP'+(max===1?'':'s')+' available after the selected table. The first selected SKIPs will move without adding turns.':(max?'Up to '+max+' new manual SKIP'+(max===1?'':'s')+' fit on this row.':'This row has no free Board slots.');
  const plan=newPlan();save.disabled=saving||!plan;
  if(!plan){preview.textContent=max?'Enter a whole number from 1 to '+max+'.':'No SKIPs can be placed before this table.';return;}
  const {target,count,moving,moveEntryIds}=plan;
  const chosen=moving?new Set(moveEntryIds):new Set(),
   corrected=entries.filter(e=>!chosen.has(e.id)),at=corrected.findIndex(e=>e.id===target.id);
  const inserted=moving?entries.filter(e=>chosen.has(e.id)):Array.from({length:count},()=>({kind:'manual'}));
  corrected.splice(at,0,...inserted);
  const sequence=corrected.flatMap(e=>e.kind==='party'?Array(slots(e)).fill(e.primary):[e.kind==='auto'?'AUTO SKIP':'SKIP']);
  const total=beforeSlots+(moving?0:count);
  preview.textContent='After: '+sequence.join(' · ')+'\n'+beforeTables+' tables · '+total+' turns ('+(moving?'unchanged':'+'+count+' turns')+')';
 };
 const setDefaultMode=()=>{
  const later=options();modeInput.value=later.length?'move':addMax>0?'add': 'move';
  countInput.value='1';refresh();
 };
 targetInput.onchange=setDefaultMode;
 modeInput.onchange=()=>{const max=currentMax(),n=Number(countInput.value);if(max&&(!Number.isInteger(n)||n<1||n>max))countInput.value=String(Math.min(max,Math.max(1,Number.isInteger(n)?n:1)));refresh();};
 countInput.oninput=refresh;countInput.onchange=refresh;
 cancel.onclick=()=>{if(!saving&&dialog.open&&cancel.isConnected)closeDialog();};
 save.onclick=async()=>{
  if(saving||!dialog.open||!save.isConnected||!$('roleGate').hidden||!requireManager())return;
  const current=state?.shifts[shift]?.rows.find(r=>r.id===rowId);
  if(day!==state?.day||shift!==selectedShift||!current||current.cut||current.server!==expectedServer||current.section!==expectedSection||JSON.stringify(signature(current))!==JSON.stringify(expectedEntries))return toast('This Board row changed. Close and reopen SKIP BEFORE.');
  if(!connection?.connected||connection.busy)return toast('Wait until LIVE before editing SKIPs.');
  const plan=newPlan();if(!plan){refresh();return;}
  saving=true;targetInput.disabled=modeInput.disabled=cancel.disabled=true;refresh();
  try{
   await send('SKIP_BEFORE',{rowId,beforeEntryId:plan.target.id,expectedServer,expectedSection,expectedEntries,...(plan.moving?{moveEntryIds:plan.moveEntryIds}:{count:plan.count})},{message:plan.count+' MANUAL SKIP'+(plan.count===1?'':'S')+(plan.moving?' MOVED':' ADDED')+' BEFORE '+plan.target.primary});
  }catch(_){/* send shows the error; no optimistic Board change. */}
  finally{saving=false;if(save.isConnected&&dialog.open){targetInput.disabled=modeInput.disabled=cancel.disabled=false;refresh();}}
 };
 setDefaultMode();
}
function clearBoardEntryDialog(rowId){const row=shiftBoard()?.rows.find(r=>r.id===rowId);if(!row)return;const entries=row.entries.filter(e=>e.kind==='party');openDialog('Clear Wrong Table',`<p class="helper">${esc(C.staffName(row.server))} · ${esc(selectedShift)}. Choose the incorrect Board entry. Active party tables become READY. Undo Delete can restore it.</p>${entries.map((e,i)=>`<button class="full danger" data-clear-entry="${esc(e.id)}">CLEAR ${esc(e.primary)} · ${e.people} guests · Entry ${i+1}${state.parties[e.id]?' · ACTIVE':' · BOARD ONLY'}</button>`).join('')||'<p>No table entries to clear.</p>'}`);$('modalBody').querySelectorAll('[data-clear-entry]').forEach(button=>{const entry=row.entries.find(e=>e.id===button.dataset.clearEntry),partyVersion=state.parties[entry.id]?.version||null;button.onclick=()=>{void send('CLEAR_ENTRY',{rowId,entryId:entry.id,partyVersion},{message:'WRONG TABLE CLEARED · UNDO AVAILABLE'}).catch(()=>{});};});}
function openPartyEdit(p,moving){const frozen=partyValues(p);openDialog(moving?'Move / Change Party':'Edit Secondary',`<p class="helper">${esc(p.primary)} · ${p.people} guests · ${esc(C.staffName(currentRow(p)?.server))}</p>${moving?`<label for="newPrimary">Move to table</label><select id="newPrimary" class="field">${config.tables.filter(t=>state.tables[t.id].status==='ready'||C.members(p).includes(t.id)).map(t=>`<option ${t.id===p.primary?'selected':''}>${esc(t.id)}</option>`).join('')}</select><label for="newServer">Receiving server</label><select id="newServer" class="field">${rowOptions(p.rowId)}</select><p id="movePreview" class="panel-info" role="status"></p><p class="helper">To add or remove joined tables, use Edit Secondary.</p>`:`<label>Secondary tables</label><div id="secondaryOptions">${secondaryChoices(C.list(p.secondary),p.primary)}</div>`}<button id="savePartyEdit" class="primary full">SAVE ${moving?'MOVE / CHANGE':'SECONDARY'}</button>`);
 if(moving){const preview=()=>{const target=$('newPrimary').value;$('movePreview').textContent=target===p.primary?'Current table: '+p.primary+'. Choose a destination to move, or change the server.':'MOVE '+p.primary+' → '+target+'. '+p.primary+' becomes READY. Existing secondary tables stay linked.';};$('newPrimary').onchange=()=>{
  const target=$('newPrimary').value;
  const owners=C.tableRows(shiftBoard(),config,target).filter(row=>row.server&&!row.cut);
  $('newServer').value=target===p.primary?p.rowId:owners.length===1?owners[0].id:owners.length?'':p.rowId;
  preview();
 };preview();}
 $('savePartyEdit').onclick=()=>{const target=moving?$('newPrimary').value:p.primary,rowId=moving?$('newServer').value:p.rowId;if(moving&&target===p.primary&&rowId===p.rowId)return toast('Choose a destination table or change the server.');if(moving&&!rowId)return toast('Choose the server.');void send(moving?'MOVE':'SECONDARY',{...frozen,...(moving?{target,rowId}:{}),secondary:moving?C.list(p.secondary).filter(id=>id!==target&&id!==p.primary):checkedSecondary($('modalBody'))},{message:moving?'PARTY MOVED · OLD TABLE READY':'SECONDARY TABLES UPDATED'}).then(()=>{if(moving){selected=target;lastPanel='';renderMap();renderPanel();}}).catch(()=>{});};}

const hiddenOperations=new Set();
const operations=[['weekHistory','History Log','Owner only · Last 14 business days and PDF reports.'],['tableHistory','Table Log Book','Owner only · Today’s table activity.'],['setup','Formation & Servers','Choose formation and assign your servers.'],['join','Breaking Section','Split tables to a new server at the end of rotation.'],['map','Edit Table Map','Change tables inside a formation section.'],['formation','Edit Formation','Edit formation structure and current server rows.'],['correct','Correct Wrong AM / PM','Move this shift and its Floor links together.'],['roster','Manage Server List','Add or delete names in the shared server list.'],['cut','Cut / Uncut Employee','Manage active rotation employees.'],['reservations','Reservations','Create and manage upcoming reservations.'],['chat','Manager Chat / VN / Call','Messages, voice notes and live calls.'],['shout','Team Shout Out','Send a large announcement to connected devices.'],['password','Edit Manager Password','Update the shared manager gate.'],['bar','Repair BAR · Auto SKIP','Convert matching manual skips to automatic skips.'],['undo','Undo Delete','Restore a deleted party and its secondary tables.'],['pending','Recheck Pending Operation','Resolve a save whose connection was interrupted.'],['clearAM','Clear Board + Shift AM','Clear AM Board, formation, parties, skips and Undo.'],['clearPM','Clear Board + Shift PM','Clear PM Board, formation, parties, skips and Undo.']];
function operation(name){if(hiddenOperations.has(name))return;if(!state||!config)return toast('Wait until the database is ready.');$('seatWizard').close();if(name==='cut'&&!$('roleGate').hidden)return toast('Choose a device role to start.');if(['map','formation','correct','shout','password','bar','clearAM','clearPM','roster'].includes(name)&&!requireManager())return;
 if(name==='party')return partyDialog?.open();if(name==='weekHistory')return pane('historyLog','');if(name==='tableHistory')return tableHistoryDialog();if(name==='roster')return rosterDialog();if(name==='setup')return setupDialog();if(name==='join')return joinDialog();if(name==='cut')return cutDialog();if(name==='map')return mapDialog();if(name==='formation')return formationDialog();if(name==='reservations')return reservationDialog();if(name==='chat')return communications.openChat();
 if(name==='correct'){if(confirm('Correct '+selectedShift+' to '+(selectedShift==='AM'?'PM':'AM')+'?\n\nThe other shift must be empty. Party and secondary links move together.'))void send('CORRECT',{}, {message:'SHIFT CORRECTED'}).then(r=>{if(r){selectedShift=selectedShift==='AM'?'PM':'AM';$('shift').value=selectedShift;lastPanel='';selectFloorRotation();render();}}).catch(()=>{});return;}
 if(name==='clearAM'||name==='clearPM'){const shift=name==='clearAM'?'AM':'PM';if(confirm('CLEAR BOARD + SHIFT '+shift+'?\n\nRemove '+shift+' formation, servers, Board entries, party tables, skips and Undo. The other shift stays unchanged. Reservations and server list remain.'))void send('CLEAR_SHIFT',{shift},{message:'BOARD + SHIFT '+shift+' CLEARED'}).catch(()=>{});return;}
 if(name==='undo'){const records=Object.values(state.undo).sort((a,b)=>b.at-a.at);const readyRecords=['AM','PM'].flatMap(sh=>C.list(state.shifts[sh]?.rows).flatMap(r=>r.entries.filter(e=>e.kind==='party'&&!state.parties[e.id]&&[e.primary,...C.list(e.secondary)].every(t=>state.tables[t]?.status==='ready')).map(e=>({sh,r,e})))).sort((a,b)=>b.e.at-a.e.at).slice(0,25);openDialog('Undo Delete / Wrong Ready','<h3>Deleted parties</h3>'+ (records.map(u=>`<button class="full" data-undo="${esc(u.id)}">RESTORE ${esc(C.members(u.party).join(' + '))} · ${u.party.people} guests · ${esc(u.shift)}</button>`).join('')||'<p class="helper">No deleted parties.</p>')+'<h3>Restore Wrong Ready · existing Board record</h3><p class="helper">Choose the original party. This restores Floor occupancy without adding another turn.</p>'+ (readyRecords.map(({sh,r,e})=>`<button class="full" data-restore-ready="${esc(e.id)}" data-row="${esc(r.id)}" data-shift="${sh}">RESTORE ${esc([e.primary,...C.list(e.secondary)].join(' + '))} · ${esc(C.staffName(r.server))} · ${e.people} guests · ${sh} · ${esc(new Date(e.at).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'}))}</button>`).join('')||'<p class="helper">No released parties with all tables READY.</p>'));$('modalBody').querySelectorAll('[data-undo]').forEach(b=>b.onclick=()=>send('UNDO',{undoId:b.dataset.undo},{message:'PARTY + BOARD RESTORED'}).catch(()=>{}));$('modalBody').querySelectorAll('[data-restore-ready]').forEach(b=>b.onclick=()=>{if(confirm(b.textContent+'?\n\nRestore this original party to the Floor without adding a turn?'))void send('RESTORE_READY',{shift:b.dataset.shift,rowId:b.dataset.row,entryId:b.dataset.restoreReady},{message:'WRONG READY UNDONE · ORIGINAL PARTY RESTORED'}).catch(()=>{});});return;}

 if(name==='pending'){notice('Rechecking the same operation ID…','saving');void connection.recoverPending().then(()=>{notice('Pending operation resolved.');toast('Operation rechecked.');}).catch(e=>{notice(e.message,'error');toast(e.message);});return;}
 if(name==='bar'){openDialog('Repair BAR Manual → Auto SKIP',`<p class="helper">Matching manual SKIPs after each two BAR parties become automatic. Other manual SKIPs stay.</p><select id="barRow" class="field">${rowOptions('',true)}</select><button class="primary full" id="barRepair">REPAIR PM BAR</button>`);$('barRepair').onclick=()=>send('BAR_REPAIR',{rowId:$('barRow').value},{message:'BAR AUTO SKIP REPAIRED'}).catch(()=>{});return;}
 if(name==='shout'){openDialog('Team Shout Out','<label for="shoutText">Message</label><textarea id="shoutText" class="field" maxlength="400"></textarea><button id="sendShout" class="primary full">SEND TO CONNECTED HOSTS</button>');$('sendShout').onclick=async()=>{try{const text=$('shoutText').value.trim();if(!text)return;await connection.ref.child('shout').set({id:HostCore.uid(),text,at:connection.now(),expiresAt:connection.now()+120000,from:role});closeDialog();toast('SHOUT SENT');}catch(e){toast(e.message);}};return;}
 if(name==='password')return passwordDialog();}
async function addServerName(value){const name=C.canonical(value);if(!name||name.length>100)throw Error('Enter a server name, up to 100 characters.');await connection.updateConfig(c=>{c.servers=C.list(c.servers);if(!c.servers.some(s=>s.toLowerCase()===name.toLowerCase()))c.servers.push(name);return c;});return name;}
function rosterDialog(){openDialog('Manage Server List',`<label for="newServerName">New server name</label><input id="newServerName" class="field" maxlength="100"><button id="addServerName" class="primary full">ADD NEW SERVER</button><p class="helper">Changes apply to the shared employee list. Current shift rows and seated parties stay unchanged.</p><label for="deleteServerName">Delete name from employee list</label><select id="deleteServerName" class="field"><option value="">Choose a server…</option>${config.servers.slice().sort((a,b)=>C.staffName(a).localeCompare(C.staffName(b))).map(name=>`<option value="${esc(name)}">${esc(C.staffName(name))}</option>`).join('')}</select><button id="deleteServerNameAction" class="danger full">DELETE SERVER NAME</button>`);$('addServerName').onclick=async()=>{try{const name=await addServerName($('newServerName').value);rosterDialog();toast('SERVER ADDED · '+C.staffName(name));}catch(e){toast(e.message);}};$('deleteServerNameAction').onclick=async()=>{const name=$('deleteServerName').value;if(!name)return toast('Choose a server name.');if(!confirm('Delete '+C.staffName(name)+' from the employee list? Current shift rows and seated parties will remain.'))return;const button=$('deleteServerNameAction');button.disabled=true;try{await connection.updateConfig(c=>{c.servers=C.list(c.servers).filter(s=>s!==name);return c;});rosterDialog();toast('SERVER NAME DELETED · '+C.staffName(name));}catch(e){button.disabled=false;toast(e.message);}};}

function cutTimeField(row) {
 const time=esc(row?.cutTime||'');
 return `<label class="cut-time-field">Cut time<input class="field" type="time" data-cut-time value="${time}" data-original="${time}"></label>`;
}
function loadCutTime(input,row,draft) {
 input.dataset.original=row?.cutTime||'';
 input.value=draft===undefined?input.dataset.original:draft;
}
function cutChange(input) {
 return input.value===input.dataset.original?{}:{cutTime:input.value,expectedCutTime:input.dataset.original};
}
function syncCutInputs(root,input) {
 const serverSelect=box=>box.querySelector('[data-section],[data-change-section]');
 const name=serverSelect(input.closest('.form-row')).value;
 if(!name)return;
 for(const box of root.querySelectorAll('.form-row')){
  if(serverSelect(box).value===name)box.querySelector('[data-cut-time]').value=input.value;
 }
}
function boardCutLabel(row) {
 return row.cutTime?'Cut at '+C.cutTimeLabel(row.cutTime):'';
}
function setupDialog(){openDialog('Formation & Servers',`<p class="helper cut-rules">Save each section when its employee arrives. Set a cut time to get a reminder five minutes beforehand.</p><label for="setupFormation">Formation</label><select id="setupFormation" class="field"><option value="" ${!shiftBoard()?.formation?'selected':''} disabled>Choose formation…</option>${Object.keys(config.formations).map(k=>`<option value="${esc(k)}" ${k===shiftBoard()?.formation?'selected':''}>${esc(formationLabel(k))}</option>`).join('')}</select><button id="openAddSection" class="primary full" type="button">+ ADD SECTION</button><div id="sectionAssignments"></div><details class="new-server-box"><summary>+ ADD NEW SERVER</summary><label for="setupNewServer">New server name</label><input id="setupNewServer" class="field" maxlength="100"><button id="setupAddServer" class="full">ADD SERVER NAME</button></details>`);const draw=()=>{$('openAddSection').disabled=!shiftBoard()?.formation;$('sectionAssignments').innerHTML=Object.keys(C.shiftFormation(shiftBoard(),config,$('setupFormation').value)||{}).map(sec=>{const owner=shiftBoard()?.formation===$('setupFormation').value?shiftBoard().rows.find(r=>!r.cut&&r.section.split(' / ').includes(sec)):null;const names=[...new Set([...config.servers,...(owner?[owner.server]:[])])];return `<div class="form-row arrival-section"><label>SECTION ${esc(sec)}</label><select class="field" data-section="${esc(sec)}" data-owner="${esc(owner?.id||'')}"><option value="">Choose employee…</option>${names.map(name=>`<option value="${esc(name)}" ${name===owner?.server?'selected':''}>${esc(C.staffName(name))}</option>`).join('')}</select><div class="arrival-settings"><label>Shift<select class="field" data-arrival-shift>${['AM','PM','Double','Long Shift'].map(type=>`<option value="${type}" ${type===(owner?.workShift||selectedShift)?'selected':''}>${type==='Double'?'Double Shift':type}</option>`).join('')}</select></label>${cutTimeField(owner)}</div><button class="primary" data-save-section="${esc(sec)}">SAVE</button><span class="arrival-status">${owner?'SAVED · '+esc(C.staffName(owner.server)):'Not assigned yet'}</span></div>`;}).join('');$('sectionAssignments').querySelectorAll('[data-save-section]').forEach(button=>button.onclick=async()=>{
 const box=button.parentElement,sec=button.dataset.saveSection,select=box.querySelector('[data-section]');
 const server=select.value;
 if(!server&&!select.dataset.owner)return toast('Choose an employee who has arrived.');
 button.disabled=true;
 try{
  const values={formation:$('setupFormation').value,section:sec,server,expectedOwner:select.dataset.owner};
  if(server){
   values.workShift=box.querySelector('[data-arrival-shift]').value;
   Object.assign(values,cutChange(box.querySelector('[data-cut-time]')));
  }
  const message='SECTION '+sec+(server?' SAVED · '+C.staffName(server):' · NOT ASSIGNED');
  const result=await send('SECTION_SERVER',values,{keepDialog:true,message});
  if(result){
   const owner=shiftBoard().rows.find(r=>!r.cut&&r.section.split(' / ').includes(sec));
   select.dataset.owner=owner?.id||'';
   if(!server){
    if(!select.value){
     box.querySelector('[data-arrival-shift]').value=selectedShift;
     loadCutTime(box.querySelector('[data-cut-time]'),null);
    }
    box.querySelector('.arrival-status').textContent='Not assigned yet';
   }else{
    for(const peer of $('sectionAssignments').querySelectorAll('[data-section]'))if(peer.value===server)loadCutTime(peer.parentElement.querySelector('[data-cut-time]'),owner);
    box.querySelector('.arrival-status').textContent='SAVED · '+C.staffName(owner?.server);
   }
  }
 }catch(_){}finally{button.disabled=false;}
});};$('sectionAssignments').addEventListener('change',event=>{if(event.target.matches('[data-cut-time]'))syncCutInputs($('sectionAssignments'),event.target);});$('sectionAssignments').addEventListener('change',event=>{const select=event.target;if(!select.matches('[data-section]'))return;const box=select.parentElement,row=shiftBoard().rows.find(r=>!r.cut&&r.server===select.value)||shiftBoard().rows.find(r=>!r.section&&r.server===select.value);box.querySelector('[data-arrival-shift]').value=row?.workShift||selectedShift;loadCutTime(box.querySelector('[data-cut-time]'),row||shiftBoard().rows.find(r=>r.server===select.value));});$('setupFormation').onchange=async()=>{const value=$('setupFormation').value;if(shiftBoard()?.formation&&value!==shiftBoard().formation){if(!requireManager()){$('setupFormation').value=shiftBoard().formation;return;}return formationDialog(value);}if(!shiftBoard()?.formation){try{await send('FORMATION_SELECT',{formation:value},{keepDialog:true,message:'FORMATION SAVED · ASSIGN SERVERS AS THEY ARRIVE'});}catch(_){$('setupFormation').value=shiftBoard()?.formation||'';}}draw();};draw();$('openAddSection').onclick=addSectionDialog;$('setupAddServer').onclick=async()=>{try{const name=await addServerName($('setupNewServer').value);if(!name)return;for(const select of $('sectionAssignments').querySelectorAll('[data-section]'))if(![...select.options].some(o=>o.value===name)){const option=document.createElement('option');option.value=name;option.textContent=C.staffName(name);select.appendChild(option);}$('setupNewServer').value='';toast('SERVER ADDED · '+C.staffName(name));}catch(e){toast(e.message);}};}

function addSectionDialog(){
 const board=shiftBoard(),formation=board?.formation;
 if(!formation)return toast('Choose a formation first.');
 const {sections,tables}=C.openSectionOptions(board,config);
 const servers=config.servers.filter(name=>!board.rows.some(r=>!r.cut&&C.canonical(r.server).toLowerCase()===C.canonical(name).toLowerCase()));
 const tableChoices=()=>`<div class="secondary-grid">${tables.map(id=>`<label class="secondary-choice"><input type="checkbox" value="${esc(id)}"> ${esc(id)}</label>`).join('')}</div>`;
 openDialog('Add Section',`<p class="helper">${esc(selectedShift)} · ${esc(formationLabel(formation))}</p>
  <label for="extraSection">Section</label><select class="field" id="extraSection">${sections.map(sec=>`<option value="${esc(sec)}">Section ${esc(sec)}</option>`).join('')}</select>
  ${sections.length>1?`<details id="extraSectionOptions" class="new-server-box"><summary>Add more sections (optional)</summary><p class="helper">Assign additional available sections to the same arriving server.</p><div class="secondary-grid">${sections.map(sec=>`<label class="secondary-choice"><input type="checkbox" data-extra-section value="${esc(sec)}"> S${esc(sec)}</label>`).join('')}</div></details>`:''}
  <label for="extraServer">Arriving server</label><select class="field" id="extraServer"><option value="">Choose employee…</option>${servers.map(name=>`<option value="${esc(name)}">${esc(C.staffName(name))}</option>`).join('')}</select>
  ${cutTimeField(null)}
  <fieldset id="extraTables"><legend>Tables in this section</legend>${tableChoices()}</fieldset>
  <div id="extraAdditionalTables" class="secondary-categories"></div>
  <p class="helper" id="extraSummary" role="status"></p><button id="saveExtraSection" class="primary full" type="button">ADD SECTION</button>
  <button id="returnToSetup" class="full" type="button">Back to Formation &amp; Servers</button>`);
 let renderedPrimary='';const edited=new Set();
 const checkboxes=root=>[...root.querySelectorAll('input[type="checkbox"]')];
 const additional=[...$('modalBody').querySelectorAll('[data-extra-section]')];
 const groups=()=>[{section:renderedPrimary,root:$('extraTables')},...Array.from($('extraAdditionalTables').querySelectorAll('[data-extra-group]'),root=>({section:root.dataset.extraGroup,root}))].filter(group=>group.section);
 const selected=()=>groups().map(group=>({section:group.section,tables:checkboxes(group.root).filter(box=>box.checked).map(box=>box.value)}));
 function update(){
  const choices=selected(),count=choices.reduce((sum,group)=>sum+group.tables.length,0);
  const used=new Set(choices.flatMap(group=>group.tables));
  for(const group of groups()){
   const others=new Set(choices.filter(choice=>choice.section!==group.section).flatMap(choice=>choice.tables));
   for(const box of checkboxes(group.root))box.disabled=!box.checked&&others.has(box.value);
  }
  $('extraSummary').textContent=!sections.length?'All sections are already in use.':!tables.length?'No unassigned tables in this formation.':choices.length>1?choices.length+' sections · '+count+' tables selected'+(choices.some(group=>!group.tables.length)?' · Choose tables in every section.':''):count+' table'+(count===1?'':'s')+' selected';
  $('saveExtraSection').disabled=!$('extraSection').value||!$('extraServer').value||!count||used.size!==count||choices.some(group=>!group.tables.length);
 }
 function drawGroups(){
  const drafts=new Map(selected().map(group=>[group.section,group.tables]));
  const primary=$('extraSection').value;
  for(const box of additional){box.disabled=box.value===primary;if(box.disabled)box.checked=false;}
  const extraSections=additional.filter(box=>box.checked).map(box=>box.value);
  const chosen=[primary,...extraSections].filter(Boolean);
  for(const section of edited)if(!chosen.includes(section))edited.delete(section);
  renderedPrimary=primary;
  $('extraTables').querySelector('legend').textContent=extraSections.length?'Tables in Section '+primary:'Tables in this section';
  $('extraAdditionalTables').innerHTML=extraSections.map(sec=>`<fieldset class="secondary-category" data-extra-group="${esc(sec)}"><legend>Tables in Section ${esc(sec)}</legend>${tableChoices()}</fieldset>`).join('');
  // For multiple sections use one coherent template when possible. In particular,
  // the full S2/S3/S4/S5 layout has all of the S3 and S5 tables (including E4/R7).
  const forms=Object.values(config.formations);
  const common=chosen.length>1?(chosen.every(sec=>config.formations['4 SERVER']?.[sec])?config.formations['4 SERVER']:forms.filter(form=>chosen.every(sec=>form[sec])).sort((a,b)=>Object.keys(a).length-Object.keys(b).length)[0]):null;
  const claimed=new Set();
  const ordered=groups().sort((a,b)=>Number(edited.has(b.section))-Number(edited.has(a.section)));
  for(const group of ordered){
   const templates=forms.filter(form=>form[group.section]).sort((a,b)=>Object.keys(a).length-Object.keys(b).length);
   const ids=edited.has(group.section)&&drafts.has(group.section)?drafts.get(group.section):C.list((common||templates[0])?.[group.section]);
   for(const box of checkboxes(group.root)){box.checked=ids.includes(box.value)&&!claimed.has(box.value);if(box.checked)claimed.add(box.value);}
   group.root.onchange=()=>{edited.add(group.section);update();};
  }
  update();
 }
 if(sections.includes('6'))$('extraSection').value='6';
 $('extraSection').onchange=drawGroups;$('extraServer').onchange=update;
 for(const box of additional)box.onchange=drawGroups;
 $('returnToSetup').onclick=setupDialog;
 $('saveExtraSection').onclick=async()=>{
  const button=$('saveExtraSection'),section=$('extraSection').value,server=$('extraServer').value,choices=selected();
  if(button.disabled)return;
  button.disabled=true;
  try{
   const coverage=choices.length>1?{sections:choices}:{section,tables:choices[0]?.tables||[]};
   const result=await send('ADD_SECTION',{formation,server,...coverage,cutTime:$('modalBody').querySelector('[data-cut-time]').value},{keepDialog:true,message:(choices.length>1?'SECTIONS '+choices.map(group=>group.section).join(' / '):'SECTION '+section)+' ADDED · '+C.staffName(server)});
   if(result)setupDialog();
  }catch{/* send displays the transaction error. */}
  finally{if(button.isConnected)update();}
 };
 drawGroups();
}
function joinDialog(){openDialog('Breaking Section',`<label for="joinServer">Arriving server</label><input id="joinServer" class="field" list="employeeNames"><datalist id="employeeNames">${config.servers.map(s=>`<option value="${esc(C.staffName(s))}">`).join('')}</datalist><label for="joinSection">Section label</label><input id="joinSection" class="field" placeholder="e.g. 4B"><label>Transfer these table assignments</label><div class="secondary-grid">${config.tables.map(t=>`<label class="secondary-choice"><input type="checkbox" name="joinTable" value="${esc(t.id)}">${esc(t.id)}</label>`).join('')}</div><p class="helper">The new employee joins at the end of the rotation. Existing parties keep their original server.</p><button id="saveJoin" class="primary full">BREAK SECTION + ADD SERVER</button>`);$('saveJoin').onclick=()=>{
 const typed=$('joinServer').value.trim(), matches=config.servers.filter(s=>C.staffName(s).toLowerCase()===typed.toLowerCase());
 const exact=config.servers.find(s=>s.toLowerCase()===typed.toLowerCase());
 if(!exact&&matches.length>1)return toast('More than one employee uses that name. Enter the full name.');
 return send('JOIN',{server:exact||matches[0]||typed,section:$('joinSection').value,tables:[...$('modalBody').querySelectorAll('[name=joinTable]:checked')].map(x=>x.value)},{message:'SECTION SPLIT · SERVER ADDED TO ROTATION END'}).catch(()=>{});};}

function tableHistoryDialog(table=''){
 if(!owner())return toast('Table Log Book is available to the Owner only.');
 closeTable();openDialog('Table Log Book',`<p class="helper">Owner only · Today’s activity · Huntsville time. This view starts a new business day at 4:00 AM. Ready and Reserved are not logged.</p><button type="button" id="openWeekHistory">Open 14-day History Log</button><div class="table-history-toolbar"><label for="historyTable">Table<select id="historyTable" class="field"><option value="">All tables</option>${config.tables.map(t=>t.id).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).map(id=>`<option value="${esc(id)}" ${id===table?'selected':''}>${esc(id)}</option>`).join('')}</select></label><p id="tableHistorySummary" role="status"></p></div><div id="tableHistoryRows"></div>`);$('historyTable').onchange=drawTableHistory;$('openWeekHistory').onclick=()=>{const table=$('historyTable').value;closeDialog();pane('historyLog',table);};drawTableHistory();
}
function drawTableHistory(){
 const root=$('tableHistoryRows');if(!root||!$('modal').open)return;if(!owner()){$('modal').close();$('modalBody').replaceChildren();return;}
 const now=connection.now(),rows=C.tableHistoryRows(state,$('historyTable').value,now),day=C.dayAt(now);
 $('tableHistorySummary').textContent=day+' · '+rows.length+' '+(rows.length===1?'entry':'entries')+' · Newest first';
 const time=at=>new Date(at).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',second:'2-digit'});
 const tables=p=>[p.primary,...C.list(p.secondary)].join(' + '),server=p=>C.staffName(p.server)||'Unassigned';
 const labels={SEATED:'Done',MOVED:'Moved table',SERVER_CHANGED:'Moved server',PEOPLE_CHANGED:'Ppl updated',TABLES_CHANGED:'Linked tables changed',CLEANING:'Cleaning',DELETED:'Deleted',RESTORED:'Restored',SHIFT_CHANGED:'Shift corrected',SHIFT_CLEARED:'Shift cleared'};
 const entries=rows.map(e=>{const from=e.from,to=e.to,p=to||from,movedTable=from&&to&&tables(from)!==tables(to),movedServer=from&&to&&from.server!==to.server,changedPeople=from&&to&&from.people!==to.people;
  const status=e.action==='MOVED'&&movedServer?'Moved server + table':labels[e.action]||e.action;
  return `<tr class="table-history-event" data-history-action="${esc(e.action)}"><td data-label="Time"><time datetime="${esc(new Date(e.at).toISOString())}">${esc(time(e.at))}</time><small>${esc(from&&to&&from.shift!==to.shift?from.shift+' → '+to.shift:p.shift)}</small></td><td data-label="Table"><strong>${esc(movedTable?tables(from)+' → '+tables(to):tables(p))}</strong></td><td data-label="Server">${esc(movedServer?server(from)+' → '+server(to):server(p))}</td><td data-label="Ppl">${esc(changedPeople?from.people+' → '+to.people:p.people)}</td><td data-label="Status"><span class="table-log-status">${esc(status)}</span></td></tr>`;
 }).join('');
 const html=entries?`<div class="table-log-scroll"><table class="table-log"><caption class="sr-only">Today’s table log book</caption><thead><tr><th scope="col">Time</th><th scope="col">Table</th><th scope="col">Server</th><th scope="col">Ppl</th><th scope="col">Status</th></tr></thead><tbody>${entries}</tbody></table></div>`:'<p class="table-history-empty">No recorded activity for the selected table today. New seating and party changes will appear here.</p>';
 if(root.dataset.content!==html){root.dataset.content=html;root.innerHTML=html;}
}

function cutDialog(){
 const board=shiftBoard(),rows=C.list(board?.rows),suggested=C.suggestTwoServerFormation(board,config);
 const reviewedShift=selectedShift,reviewedDay=state?.day;
 const rowSignature=b=>JSON.stringify(C.list(b?.rows).map(r=>[r.id,r.server,r.section,r.cut]));
 const reviewedRows=rowSignature(board);
 openDialog('Cut / Uncut Employee','<button id="reviewPmCut" class="full">EDIT CUT TIMES</button>'+rows.map(row=>`<div class="form-row"><label><b>${esc(C.staffName(row.server))} · ${esc(row.section)}</b><br>${esc(row.workShift||selectedShift)}${row.cutTime?' · '+esc(boardCutLabel(row)):''}</label><button data-cut="${esc(row.id)}" class="${row.cut?'primary':''}">${row.cut?'UNCUT':'CUT EMPLOYEE'}</button></div>`).join('')+(suggested?`<div class="new-server-box"><b>Suggested Formation: ${esc(formationLabel(suggested.formation))}</b><p class="helper">${Object.entries(suggested.servers).filter(([,server])=>server).map(([sec,server])=>esc(sec+' · '+C.staffName(server))).join(' · ')}</p><p class="helper">Review and save to change formation. Existing rotation and parties stay with their servers.</p><button id="suggestedFormationReview" class="primary full" type="button">REVIEW SUGGESTED FORMATION</button></div>`:''));
 $('reviewPmCut').onclick=setupDialog;
 if(suggested)$('suggestedFormationReview').onclick=()=>{
  if(!requireManager()||!$('roleGate').hidden)return;
  const current=shiftBoard(),recommendation=C.suggestTwoServerFormation(current,config);
  if(selectedShift!==reviewedShift||state?.day!==reviewedDay||rowSignature(current)!==reviewedRows||JSON.stringify(recommendation)!==JSON.stringify(suggested)){toast('Formation changed. Review current employees again.');cutDialog();return;}
  formationDialog(suggested.formation,suggested.servers);
 };
 for(const button of $('modalBody').querySelectorAll('[data-cut]')){
  const row=rows.find(r=>r.id===button.dataset.cut);
  button.onclick=()=>{
   if(!row.cut&&!confirm('Cut '+C.staffName(row.server)+'?'))return;
   void send('CUT',{rowId:row.id,cut:!row.cut},{keepDialog:true,message:'EMPLOYEE STATUS CONFIRMED'}).then(cutDialog).catch(()=>{});
  };
 }
}

function formationDialog(preferredFormation,suggestedServers){const original=shiftBoard(),reviewedShift=selectedShift,reviewedDay=state?.day,expectedRows=original.rows.map(r=>[r.id,r.server,r.section,r.cut]);openDialog('Edit Formation',`<p class="helper"><b>Current Board: ${esc(formationLabel(original.formation))}. Select the new formation, then SAVE FORMATION below to apply it.</b></p><p class="helper">Choose the new formation and assign each section. Rotation, parties and SKIPs follow the same server. Unassigned servers remain CUT with their existing entries.</p><label for="changeFormation">Formation</label><select id="changeFormation" class="field">${Object.keys(config.formations).map(k=>`<option value="${esc(k)}" ${k===(preferredFormation||original.formation)?'selected':''}>${esc(formationLabel(k))}</option>`).join('')}</select><div id="changeFormationRows"></div><button id="saveFormationChange" class="primary full">SAVE FORMATION · KEEP ROTATION</button>`);const draw=()=>{const form=C.shiftFormation(original,config,$('changeFormation').value),names=[...new Set([...original.rows.map(r=>r.server),...config.servers])];$('changeFormationRows').innerHTML=Object.entries(form).map(([sec,ids])=>{const prefilled=suggestedServers&&$('changeFormation').value===preferredFormation;const owner=prefilled?original.rows.find(r=>!r.cut&&r.server===suggestedServers[sec]):original.rows.find(r=>!r.cut&&r.section.split(' / ').includes(sec));return `<div class="form-row"><div><b>SECTION ${esc(sec)}</b><p class="helper">${esc(sectionTableSummary($('changeFormation').value,sec,ids))}</p></div><select class="field" data-change-section="${esc(sec)}"><option value="">No server</option>${names.map(name=>`<option value="${esc(name)}" ${name===owner?.server?'selected':''}>${esc(C.staffName(name))}</option>`).join('')}</select>${cutTimeField(owner)}</div>`;}).join('');};$('changeFormation').onchange=draw;draw();
 const root=$('changeFormationRows');
 root.addEventListener('change',event=>{
  const el=event.target;
  if(el.matches('[data-cut-time]'))syncCutInputs(root,el);
  if(el.matches('[data-change-section]')){
   const row=original.rows.find(r=>!r.cut&&r.server===el.value)||original.rows.find(r=>r.server===el.value);
   const peer=[...root.querySelectorAll('[data-change-section]')].find(x=>x!==el&&x.value===el.value&&el.value);
   loadCutTime(el.parentElement.querySelector('[data-cut-time]'),row,peer?peer.parentElement.querySelector('[data-cut-time]').value:undefined);
  }
 });
 $('saveFormationChange').onclick=()=>{
  if(suggestedServers&&(!requireManager()||!$('roleGate').hidden))return;
  if(suggestedServers&&(selectedShift!==reviewedShift||state?.day!==reviewedDay||JSON.stringify(C.list(shiftBoard()?.rows).map(r=>[r.id,r.server,r.section,r.cut]))!==JSON.stringify(expectedRows))){toast('Formation changed. Reopen Edit Formation.');return;}
  const servers={},changes=new Map();
  for(const select of root.querySelectorAll('[data-change-section]')){
   servers[select.dataset.changeSection]=select.value;
   const input=select.parentElement.querySelector('[data-cut-time]');
   if(select.value&&input.value!==input.dataset.original)changes.set(select.value,{server:select.value,time:input.value,expected:input.dataset.original});
  }
  return send('FORMATION',{formation:$('changeFormation').value,expectedRows,servers,cutTimes:[...changes.values()]},{message:'FORMATION UPDATED · SERVER ROTATION RETAINED'}).catch(()=>{});
 };
}
function mapDialog(){let draft={},base='',dirty=false;openDialog('Edit Table Map',`<p class="helper">Choose a formation and target section, then tap a table to move it there. Choose UNASSIGNED to remove a table from its section. E1 and F1 stay in Section 3. In 8 SERVER, H1–H4 and M1–M2 are shared 1/Bar.</p><label for="mapTemplate">Formation</label><select id="mapTemplate" class="field">${Object.keys(config.formations).map(k=>`<option value="${esc(k)}" ${k===shiftBoard()?.formation?'selected':''}>${esc(formationLabel(k))}</option>`).join('')}</select><label for="mapSection">Move table to</label><select id="mapSection" class="field"></select><div id="mapSectionSummary"></div><div id="mapTableChoices"></div><button id="reloadMap" class="full">RELOAD SAVED</button><button id="saveTemplate" class="primary full">SAVE FORMATION TABLES</button>`);
const draw=()=>{const owner=id=>Object.keys(draft).find(sec=>draft[sec].includes(id));$('mapSectionSummary').innerHTML=Object.entries(draft).map(([sec,ids])=>`<p><b>SECTION ${esc(sec)}</b> · ${esc(sectionTableSummary($('mapTemplate').value,sec,ids)||'No tables')}</p>`).join('');const groups={};for(const t of config.tables.slice().sort((a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true}))){const group=/^Bar /i.test(t.id)?'BAR':t.id.match(/^[A-Za-z]+/)[0];(groups[group]??=[]).push(t);} $('mapTableChoices').innerHTML=Object.entries(groups).map(([group,tables])=>`<fieldset class="secondary-category"><legend>${esc(group)}</legend><div class="secondary-grid">${tables.map(t=>`<button data-map-table="${esc(t.id)}" class="pick-btn"><strong>${esc(t.id)}</strong><small>${esc(C.tableSectionLabel({formation:$('mapTemplate').value},config,t.id)||owner(t.id)||'UNASSIGNED')}</small></button>`).join('')}</div></fieldset>`).join('');$('mapTableChoices').querySelectorAll('[data-map-table]').forEach(button=>button.onclick=()=>{const id=button.dataset.mapTable,target=$('mapSection').value;if(C.fixedSection(config,id))return toast(id+' stays in Section 3.');if(C.sharedSections({formation:$('mapTemplate').value},config,id).length)return toast(id+' is shared by Server 1 and Bartender (1/Bar).');for(const sec of Object.keys(draft))draft[sec]=draft[sec].filter(t=>t!==id);if(target)draft[target].push(id);dirty=true;draw();});};
const load=()=>{draft=JSON.parse(JSON.stringify(config.formations[$('mapTemplate').value]));base=JSON.stringify(draft);dirty=false;$('mapSection').innerHTML='<option value="">UNASSIGNED · remove from section</option>'+Object.keys(draft).map(sec=>`<option value="${esc(sec)}">SECTION ${esc(sec)}</option>`).join('');$('mapSection').selectedIndex=1;draw();};$('mapTemplate').onchange=()=>{if(dirty&&!confirm('Discard unsaved table changes?')){$('mapTemplate').value=loadedName;return;}loadedName=$('mapTemplate').value;load();};let loadedName=$('mapTemplate').value;$('reloadMap').onclick=load;load();$('saveTemplate').onclick=async()=>{const name=$('mapTemplate').value,form=JSON.parse(JSON.stringify(draft));try{await connection.updateConfig(c=>{if(JSON.stringify(c.formations[name])!==base&&JSON.stringify(c.formations[name])!==JSON.stringify(form))throw Error('This table map changed on another device. Reload saved before editing.');c.formations[name]=form;return c;});if(shiftBoard().formation===name){const mapping={};for(const [sec,ids]of Object.entries(form)){const row=shiftBoard().rows.find(r=>!r.cut&&r.section.split(' / ').includes(sec));if(row)ids.forEach(id=>mapping[id]=row.id);}await send('ASSIGNMENTS',{mapping,expectedFormation:name},{keepDialog:true,message:'SECTION TABLES UPDATED'});}base=JSON.stringify(form);dirty=false;toast('FORMATION TABLES SAVED');}catch(error){toast(error.message);}};}

async function verifyPassword(value){const auth=config.managerAuth;if(!auth)throw Error('Manager access is not configured.');const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(value),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:Uint8Array.from(auth.salt.match(/../g).map(x=>parseInt(x,16))),iterations:auth.iterations,hash:'SHA-256'},key,256);return [...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,'0')).join('')===auth.hash;}
function passwordDialog(){openDialog('Edit Manager Password','<label for="oldPassword">Current manager password</label><input type="password" id="oldPassword" autocomplete="current-password" class="field"><label for="newPassword">New password · at least 8 characters</label><input type="password" id="newPassword" autocomplete="new-password" class="field"><label for="confirmPassword">Confirm new password</label><input type="password" id="confirmPassword" autocomplete="new-password" class="field"><button id="savePassword" class="primary full">UPDATE SHARED PASSWORD</button>');$('savePassword').onclick=async()=>{try{if(!await verifyPassword($('oldPassword').value))throw Error('Current password does not match.');const value=$('newPassword').value;if(value.length<8||value!==$('confirmPassword').value)throw Error('Use matching passwords with at least 8 characters.');const salt=crypto.getRandomValues(new Uint8Array(16)),key=await crypto.subtle.importKey('raw',new TextEncoder().encode(value),'PBKDF2',false,['deriveBits']),iterations=150000,bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations,hash:'SHA-256'},key,256),hex=a=>[...new Uint8Array(a)].map(x=>x.toString(16).padStart(2,'0')).join('');await connection.updateConfig(c=>{c.managerAuth={salt:hex(salt),iterations,hash:hex(bits)};return c;});managerAuthorized=false;role='Front Host';$('role').value=role;closeDialog();toast('PASSWORD UPDATED · SIGN IN AGAIN');}catch(e){toast(e.message);}};}
function reservationDialog(){communications.openReservations();}
async function createManagerGate(value){openDialog('First Manager Setup','<p class="helper">Create a new shared manager password for this app. The old app password is not copied.</p><form id="firstPasswordForm"><label for="firstPassword">New manager password · at least 8 characters</label><input id="firstPassword" type="password" autocomplete="new-password" class="field" required><label for="firstPasswordConfirm">Confirm password</label><input id="firstPasswordConfirm" type="password" autocomplete="new-password" class="field" required><button class="primary full">CREATE MANAGER ACCESS</button></form>');$('firstPasswordForm').onsubmit=async event=>{event.preventDefault();try{const password=$('firstPassword').value;if(password.length<8||password!==$('firstPasswordConfirm').value)throw Error('Use matching passwords with at least 8 characters.');const salt=crypto.getRandomValues(new Uint8Array(16)),iterations=150000,key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']),bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations,hash:'SHA-256'},key,256),hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join(''),auth={salt:hex(salt),iterations,hash:hex(bits)};await connection.updateConfig(c=>{if(c.managerAuth)return undefined;c.managerAuth=auth;return c;});managerAuthorized=true;role=value;$('role').value=value;closeDialog();communications.publishPresence();finishRole();toast('MANAGER ACCESS CREATED');}catch(e){toast(e.message);}};}
async function changeRole(value){if(['Manager','Owner'].includes(value)){if(!config.managerAuth){$('role').value=role;return createManagerGate(value);}openDialog(value+' Access','<form id="roleForm"><label for="managerPassword">Manager password</label><input id="managerPassword" type="password" autocomplete="current-password" class="field" required><button class="primary full" type="submit">ENTER '+esc(value.toUpperCase())+'</button></form>');$('roleForm').onsubmit=async e=>{e.preventDefault();try{if(!await verifyPassword($('managerPassword').value))throw Error('Password does not match.');managerAuthorized=true;role=value;$('role').value=role;closeDialog();communications?.publishPresence();communications?.reservationAlertCheck();finishRole();toast(value+' ready');}catch(e){toast(e.message);}};$('role').value=role;}else{managerAuthorized=false;role=value;$('role').value=role;communications?.publishPresence();communications?.reservationAlertCheck();finishRole();}}
async function checkDay(){if(!state||!connection?.connected||connection.busy)return;if(C.dayAt(connection.now())>state.day)try{await send('DAILY_RESET',{}, {message:'NEW DAY · BOARD + FLOOR READY'});}catch(_){};}
async function handleVoiceCommand(value){clearTimeout(toastTimer);$('toast').style.display='none';try{if(value==='tutup'){$('logout').click();return;}if(value==='buka'){if(!state||!config)throw Error('Wait until the database is ready.');document.querySelectorAll('dialog[open]').forEach(d=>d.close());managerAuthorized=false;role='Front Host';$('role').value=role;sessionStorage.setItem('fz_next_entered','1');$('roleGate').hidden=true;render();pane('floor');communications?.publishPresence();communications?.reservationAlertCheck();return;}if(!$('roleGate').hidden)throw Error('Say Buka before using table commands.');if(!state||!connection?.connected||!connection.config)throw Error('Wait until LIVE.');if(connection.busy)throw Error('One action is still saving. Repeat after confirmation.');const {table,action}=value;if(!state.tables[table])throw Error('Unknown table '+table);const p=C.partyFor(state,table),guard={table,expectedPartyId:p?.id||'',...(p?{partyId:p.id,partyVersion:p.version||1}:{})};if(action==='seat'){const b=shiftBoard(),row=VoiceCommands.resolveServer(value.server,b.rows.filter(r=>!r.cut&&Object.values(b.assignments).includes(r.id)));if(!row){if(!value.englishName&&voiceCommands?.captureEnglishName(value))return;throw Error('Server not recognized.');}if(!b.assignments[table])throw Error('Assign a server to this table section first.');if(state.tables[table].status!=='ready')throw Error(table+' is not READY.');const warnings=C.risk(state,selectedShift,row.id,connection.now());if(warnings.length&&!confirm('RECENT PARTY WARNING — '+C.staffName(row.server)+'\nSeat '+table+' anyway?'))return;await send('SEAT',{table,rowId:row.id,people:value.people,secondary:[],confirmedRiskIds:warnings.map(x=>x.id)},{quiet:true,message:table+' SEATED · '+value.people+' GUESTS · '+C.staffName(row.server)});}else if(action==='reserved')await send('TABLE_HOLD',{table,reserved:true},{quiet:true,message:table+' RESERVED'});else if(action==='delete'){if(!p)throw Error('No active party on '+table);await send('DELETE',guard,{quiet:true,message:table+' PARTY DELETED · UNDO AVAILABLE'});}else if(action==='ready'||action==='cleaning')await send('STATUS',{...guard,status:action},{quiet:true,message:table+' '+(action==='ready'?'READY':'CLEANING')});closeTable();pane('floor');}catch(e){voiceCommands?.display('VOICE ERROR · RETRY');}}
async function boot(){initClassic();
 const options=await fetch('./app-config.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('App configuration missing.');return r.json();});
 // Both pages follow the current flag. The legacy guestListsPaused flag is retired.
 const guestListsPaused=options.guestsTabPaused===true;
 if(options.floorPartyShortcut===false)$('partyFloorButton').remove();
 else $('partyFloorButton').hidden=false;
 if(options.teamToolsHidden){
   hiddenOperations.add('chat');
   hiddenOperations.add('shout');
   $('chatOpen').remove();
 }else{
   $('chatOpen').hidden=false;
   $('chatOpen').onclick=()=>operation('chat');
 }
 if(guestListsPaused){
   hiddenOperations.add('reservations');
   document.querySelectorAll('#waiting, #reservations, [data-pane="waiting"], [data-pane="reservations"], [data-op="reservations"]').forEach(el=>el.remove());
 }else{
   document.documentElement.removeAttribute('data-guest-lists');
 }
 setupShoutSlots();
 setInterval(refreshShoutSlots,1000);
 $('messageForm').onsubmit=sendServerMessage;
 $('dailyMotivationText').dataset.example=$('dailyMotivationText').placeholder;
 for(const item of messageComposers){
  const form=$(item.form);
  form.onsubmit=event=>saveComposer(event,item);
  $(item.field).oninput=()=>{$(item.status).textContent='';refreshComposers();};
 }
 for(const id of ['messageServer','messageTable'])$(id).onchange=()=>{$('messageStatus').textContent='';refreshMessageForm();};
 voiceCommands=new VoiceCommands({button:$('voiceToggle'),onError:()=>voiceCommands?.display('VOICE ERROR · RETRY'),onCommand:handleVoiceCommand});document.querySelectorAll('[data-pane]').forEach(b=>b.onclick=()=>pane(b.dataset.pane));if($('waitingForm'))$('waitingForm').onsubmit=async e=>{e.preventDefault();const name=$('waitingName').value,phone=$('waitingPhone').value,people=Number($('waitingGuests').value);try{const result=await send('WAIT_SAVE',{name,phone,people},{keepDialog:true,message:'GUEST SAVED TO WAITING LIST'});if(result&&$('waitingName').value===name&&$('waitingPhone').value===phone)$('waitingForm').reset();}catch(_){};};$('modalClose').onclick=closeDialog;$('shift').value=selectedShift;$('shift').onchange=()=>{selectedShift=$('shift').value;localStorage.setItem('fz_next_shift',selectedShift);seatDraft={};lastPanel='';selectFloorRotation();render();};$('role').onchange=()=>changeRole($('role').value);const menuGroups=[['SHIFT & SECTIONS',['setup','join','map','formation','correct']],['STAFF',['roster','cut']],['DATA & COMMUNICATION',['weekHistory','tableHistory','chat','shout','password','bar','undo','pending','clearAM','clearPM']]];$('operations').innerHTML=menuGroups.map(([title,ids])=>'<section class="menu-group"><div class="menu-group-title">'+title+'</div><div class="menu-grid">'+operations.filter(([id])=>ids.includes(id)&&!hiddenOperations.has(id)).map(([id,title,desc])=>`<button class="op-card ${id.startsWith('clear')?'danger':''}" data-op="${id}" ${['tableHistory','weekHistory'].includes(id)?'data-owner-only hidden':''}><strong>${title}</strong><small>${desc}</small></button>`).join('')+'</div></section>').join('');document.querySelectorAll('[data-op]').forEach(b=>b.onclick=()=>operation(b.dataset.op));
 connection=new HostConnection(options);
 connection.onConfig=c=>{if(lastAuthHash&&lastAuthHash!==c.managerAuth?.hash){managerAuthorized=false;role='Front Host';$('role').value=role;}lastAuthHash=c.managerAuth?.hash||'';config=c;render();};connection.onState=s=>{state=s;render();const resumePane=sessionStorage.getItem('fz_update_pane');if(['board','floor','messages','settings','waiting','reservations'].includes(resumePane)){sessionStorage.removeItem('fz_update_pane');pane(resumePane);}drawTableHistory();cutAlerts?.check();tableAlerts?.check();};connection.onStatus=status=>{refreshShiftButtons(status.connected&&status.ready&&!status.busy);if(weekHistory?.active)weekHistory.refresh();if($('messages').classList.contains('active'))refreshMessageForm();partyDialog?.refresh();if(status.connected&&!wasConnected)communications?.publishPresence();communications?.reservationAlertCheck();wasConnected=!!status.connected;$('connection').className='connection '+(status.connected&&status.ready?'live':'offline');$('connection').textContent=status.connected&&status.ready?'LIVE':'OFFLINE / CONNECTING';document.querySelectorAll('#waitingSave,#waitingRows button,#tablePanel button,#seatForm select,#seatForm input,#wizardNext,#wizardMarkReserved,#seatNext,[data-row-seat],[data-skip],[data-bar-toggle]').forEach(b=>b.disabled=status.busy||!status.connected||!status.ready||b.hasAttribute('data-sms-locked')||!!(b.dataset.rowSeat&&shiftBoard()?.rows.find(r=>r.id===b.dataset.rowSeat)?.cut));document.querySelectorAll('[data-skip-before]').forEach(b=>b.disabled=status.busy||!status.connected||!status.ready||!shiftBoard()?.rows.find(r=>r.id===b.dataset.skipBefore&&!r.cut)?.entries.some(e=>e.kind==='party'));if(status.error)notice(status.error,'error');else if(status.busy)notice('SAVING · waiting for the database…','saving');else if(status.connected&&status.ready)notice('LIVE · ready for host operations.');else notice('Connection not ready. Saves are blocked until LIVE.','error');cutAlerts?.check();};floorAlerts=new FloorAlerts();cutAlerts=new CutAlerts({state:()=>state,now:()=>connection.now(),enabled:()=>$('roleGate').hidden,live:()=>!!state&&!!config&&connection.connected&&!connection.busy&&!connection.readPending(),sound:()=>floorAlerts.sound(),decide:values=>{if(!$('roleGate').hidden)return null;return send('SCHEDULED_CUT_DECISION',values,{keepDialog:true,message:values.cut?'EMPLOYEE CUT':'EMPLOYEE KEPT ACTIVE'});}});tableAlerts=new TableAlerts({enabled:()=>$('roleGate').hidden,state:()=>state,now:()=>connection.now(),sound:()=>floorAlerts.sound()});connection.start();
 let initializedScreen=false;
 const firstScreen=()=>{if(initializedScreen||!state||!connection.connected||state.serverScreen||!Object.keys(state.parties).length)return;initializedScreen=true;
 const cmd=connection.command('SCREEN_INIT');
 void connection.liveRef.transaction(raw=>raw&&!raw.serverScreen?C.reduce(raw,cmd,config,connection.now()):undefined,undefined,false).catch(()=>{initializedScreen=false;});};
 const screenInitTimer=setInterval(()=>{if(state?.serverScreen){clearInterval(screenInitTimer);return;}firstScreen();},5000);
 communications=new HostCommunications({connection,guestListsPaused,navigate:pane,teamToolsHidden:options.teamToolsHidden,getRole:()=>role,getShift:()=>selectedShift,isEntered:()=>$('roleGate').hidden,reservationSound:()=>floorAlerts.sound(),isManager:manager,isOwner:owner,openDialog,closeDialog,toast,escape:esc,acceptRecommendation,onReservationsChange:()=>{renderMap();if(state&&config&&renderBoard()!==false)renderFrontiers();partyDialog?.refresh();}});communications.start();if(communications.modeB){communications.onModeBUpdate=()=>renderWaiting();$('modeBStatus').onclick=()=>communications.modeB.connect();$('waitingHistoryButton').onclick=openWaitingHistory;}partyDialog=new PartyDialog({openDialog,escape:esc,accept:acceptRecommendation,context:()=>({state,config,shift:selectedShift,records:communications?.reservations||{},now:connection.now(),live:connection.connected&&!connection.busy&&!!connection.state&&!!connection.config,formationLabel:formationLabel(shiftBoard()?.formation)})});setInterval(()=>{checkDay();if(weekHistory?.active)weekHistory.refresh();partyDialog?.refresh();cutAlerts?.check();if(state&&renderBoard()!==false)renderFrontiers();},15000);window.addEventListener('online',checkDay);setTimeout(checkDay,2000);appUpdates=new AppUpdates({version:document.querySelector('meta[name=app-version]').content,isSafe:()=>!!state&&!connection.busy&&!connection.readPending()&&!communications?.hasReservationDraft()&&!document.querySelector('dialog[open]')&&!document.activeElement?.matches('input,select,textarea')&&(guestListsPaused||(!$('waitingName').value.trim()&&!$('waitingPhone').value.trim()&&$('waitingGuests').value==='2')),beforeReload:()=>{try{sessionStorage.setItem('fz_update_pane',document.querySelector('.pane.active')?.id||'board');}catch(_){}},onAvailable:version=>{$('appUpdateStatus').textContent='Version '+version+' available · applying when idle';}});void appUpdates.start();}
window.FZHostApp={get state(){return state;},get config(){return config;},get connection(){return connection;},get cutAlerts(){return cutAlerts;},get updates(){return appUpdates;},send,operation,pane,handleVoiceCommand};
boot().catch(e=>{notice(e.message,'error');toast(e.message);});


