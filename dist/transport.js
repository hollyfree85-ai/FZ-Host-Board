(function(root){'use strict';
class HostConnection{
 constructor(options){this.options=options;this.config=null;this.state=null;this.connected=false;this.offset=0;this.busy=false;this.onState=()=>{};this.onConfig=()=>{};this.onStatus=()=>{};this.pendingKey='fz_host_next_pending_v1';this.unsub=[];this.app=root.firebase.apps.find(a=>a.name==='fz-host-next')||root.firebase.initializeApp({databaseURL:options.databaseURL},'fz-host-next');this.db=this.app.database();this.ref=this.db.ref(options.path);this.liveRef=this.ref.child('live');}
 readPending(){let cmd=this.pendingMemory;if(!cmd)try{cmd=JSON.parse(localStorage.getItem(this.pendingKey)||'null');}catch(_){}if(HostCore.shiftAnnouncements[cmd?.type]){this.clearPending();return null;}if(cmd&&cmd.type!=='DAILY_RESET'&&Number.isFinite(cmd.at)&&this.now()-cmd.at>120000){this.clearPending();return null;}return cmd||null;}
 savePending(cmd){this.pendingMemory=cmd;try{localStorage.setItem(this.pendingKey,JSON.stringify(cmd));}catch(_){} }
 clearPending(){this.pendingMemory=null;try{localStorage.removeItem(this.pendingKey);}catch(_){} }
 now(){return Date.now()+this.offset;}
 status(){this.onStatus({connected:this.connected,ready:!!this.state&&!!this.config,busy:this.busy});}
 start(){
  const attach=(ref,handler)=>{ref.on('value',handler,e=>{this.onStatus({error:e.message,connected:false,ready:false,busy:this.busy});});this.unsub.push(()=>ref.off('value',handler));};
  attach(this.db.ref('.info/connected'),s=>{this.connected=!!s.val();this.status();});
  attach(this.db.ref('.info/serverTimeOffset'),s=>{this.offset=Number(s.val())||0;});
  attach(this.ref.child('config'),s=>{const value=s.val();if(!value){this.onStatus({error:'Host database has not been initialized.',connected:this.connected,ready:false});return;}const configKey=JSON.stringify(value);if(this.configKey===configKey)return;this.configKey=configKey;this.config=value;this.onConfig(value);this.adopt(true);});
  attach(this.liveRef,s=>{this.raw=s.val();this.adopt();});return this;
 }
 adopt(force=false){if(this.raw&&this.config){const key=[this.raw.day,this.raw.revision,this.raw.updatedAt].join('|');if(!force&&this.adoptedKey===key)return;this.adoptedKey=key;this.state=HostCore.normalize(this.raw,this.config);this.onState(this.state);const pending=this.readPending();if(pending&&this.state.receipts[pending.id])this.clearPending();this.status();}}
 command(type,values={}){return {id:'op_'+this.now()+'_'+HostCore.uid(),type,at:this.now(),day:this.state?.day,shift:'PM',...values};}
 async boardTransaction(update){
  if(!this.connected)throw Error('Not connected. Wait for LIVE before saving.');
  let listener,timer;
  try{
   // Firebase get() removes its temporary root cache when it resolves. Keep a
   // complete root listener attached until the transaction is acknowledged.
   // Otherwise the first update callback can receive null and abort a valid save.
   await new Promise((resolve,reject)=>{
    timer=setTimeout(()=>reject(Error('Could not load the current Board. Check the connection and try again.')),15000);
    listener=snapshot=>{const board=snapshot.val();if(!board?.live||!board.config)reject(Error('Current Board is unavailable.'));else resolve();};
    this.ref.on('value',listener,reject);
   });
   clearTimeout(timer);
   if(!this.connected)throw Error('Not connected. Wait for LIVE before saving.');
   return await this.ref.transaction(update,undefined,false);
  }finally{clearTimeout(timer);if(listener)this.ref.off('value',listener);}
 }
 async run(cmd){
  if(this.busy)throw Error('An operation is still waiting for confirmation.');if(!this.connected||!this.state||!this.config)throw Error('Not connected. Wait for LIVE before changing the Board.');
  const previous=this.readPending();
  if(previous&&previous.id!==cmd.id&&!this.state.receipts[previous.id])throw Error('A previous operation is unresolved. Use Recheck pending operation in Operations.');
  this.busy=true;this.status();
  // Shift announcements require a live button press. Never replay a stored button press after a restart.
  if(!HostCore.shiftAnnouncements[cmd.type])this.savePending(cmd);
  const started=performance.now();let reductionError=null,attempts=0;
  try{
   const rollover=cmd.type==='DAILY_RESET',atRoot=rollover||cmd.quotaAtomic;
   const update=current=>{
    attempts++;reductionError=null;
    try{
     if(HostCore.shiftAnnouncements[cmd.type]&&!this.connected)throw Error('Not connected. Press '+HostCore.shiftAnnouncements[cmd.type].label+' when LIVE.');
     if(rollover)return HostCore.resetBoardDay(current,cmd,this.now());
     if(cmd.quotaAtomic)return ReservationQuota.reduceBoard(current,cmd,this.now());
     return HostCore.reduce(current,cmd,this.config,this.now());
    }catch(e){reductionError=e;return undefined;}
   };
   const result=await (atRoot?this.boardTransaction(update):this.liveRef.transaction(update,undefined,false));
   if(!result.committed)throw reductionError||Error('Operation was not committed. Reload the current table.');
   const databaseMs=Math.round(performance.now()-started);this.raw=atRoot?result.snapshot.val().live:result.snapshot.val();this.adopt();this.clearPending();return {state:this.state,elapsed:Math.round(performance.now()-started),databaseMs,attempts,id:cmd.id};
  }catch(e){if(reductionError){this.clearPending();throw reductionError;}throw Error('Database did not confirm this operation. Recheck before retrying. '+e.message);}
  finally{this.busy=false;this.status();}
 }
 async readHistoryDays(){
  if(!this.connected)throw Error('Reconnect to load previous operating days.');
  const snapshot=await this.ref.child('historyDays').get();
  if(!this.connected)throw Error('Disconnected while loading previous operating days.');
  return snapshot.val()||{};
 }
 async recoverPending(){const cmd=this.readPending();if(!cmd)return {resolved:true};if(this.state.receipts[cmd.id]){this.clearPending();return {resolved:true};}return this.run(cmd);}
 updateConfig(change){if(!this.connected)throw Error('Not connected.');return this.ref.child('config').transaction(value=>{if(!value)return;return change(HostCore.copy(value));},undefined,false).then(r=>{if(!r.committed)throw Error('Configuration changed. Try again.');return r.snapshot.val();});}
 close(){this.unsub.forEach(fn=>fn());this.unsub=[];}
}
root.HostConnection=HostConnection;
})(globalThis);
