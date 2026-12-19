/* Isolated Busser relay. No requests are made until this Host is activated. */
(function () {
  'use strict';
  const floor = window.FZBusserFloor;
  if (!window.FZHostApp || !floor || !window.FZBusserPanel || !document.querySelector('#messages h1')) return;
  const key = 'fz_busser_host_link_1';
  const url = 'https://fz-busser-board.hollyfree85.chatgpt.site/api/board';
  let token = localStorage.getItem(key) || '', last, error = '', pending = [], inFlight, timer, panel;
  const authorized = () => window.document && document.getElementById('roleGate')?.hidden &&
    (role==='Front Host'||role==='Floor Host'||(managerAuthorized&&(role==='Manager'||role==='Owner')));
  const ready = () => authorized() && connection?.connected && !!state && !!config && !!communications?.reservations;
  const usable = () => ready() && !connection.busy && !connection.readPending();
  const snapshot = () => floor.snapshot({live:state,config,reservations:communications.reservations},connection.now());
  const offline = 'Busser unavailable. Check the connection and try again.';
  const expired = 'Activate this Host device to reconnect Busser.';
  function paint() {
    panel.update({authorized:!!authorized(),paired:!!token,online:!!(ready()&&token&&last?.online&&!error),
      tables:last?.tables||[],jobs:last?.jobs||[],error});
  }
  async function post(data) {
    if (!authorized()) throw Error('Enter as Host first.');
    const headers = {'Content-Type':'application/json'};
    const current = token;
    if(current) headers.Authorization='Bearer '+current;
    const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),9000);
    let r, body;
    try {
      r=await fetch(url,{method:'POST',headers,body:JSON.stringify(data),credentials:'omit',
        mode:'cors',cache:'no-store',signal:controller.signal,referrerPolicy:'no-referrer'});
      body=await r.json();
    } catch { throw Error(offline); }
    finally {clearTimeout(timeout);}
    if(r.status===401&&current===token){
      token='';localStorage.removeItem(key);last=null;pending=[];paint();throw Error(expired);
    }
    if(!r.ok)throw Error(r.status===403?'Check the Host activation code.':
      r.status===429?'Too many tries. Please wait five minutes.':
      r.status===409?'Check the latest Floor and calls, then try again.':offline);
    return body;
  }
  async function confirm(op) {
    if(!usable()||op.expires<=connection.now())return;
    let checked=false;
    const r=await connection.boardTransaction(root=>{
      checked=false;
      if(!usable()||!root?.live||!root.config||op.expires<=connection.now())return;
      const next=floor.apply(root,op,connection.now());
      checked=true;
      return next===root?undefined:next;
    });
    if(!checked||!authorized())return;
    const live=r.snapshot?.val()?.live;
    if(!live)return;
    const receipt=live.busserReceipts?.[op.id];
    if(!receipt&&r.committed)return;
    const done=Object.values(receipt?.done||{});
    pending.push({id:op.id,done});
  }
  async function exchange() {
    const results=pending.slice();
    const reply=await post({action:'sync',floor:snapshot(),results});
    if(!authorized()||!token)return;
    pending.splice(0,results.length);
    last=reply;error='';paint();
    for(const op of reply.ops||[])if(usable())await confirm(op);
  }
  function sync() {
    if(inFlight)return inFlight;
    if(!token||!ready()){paint();return Promise.resolve();}
    inFlight=(async()=>{
      try {
        await exchange();
        if(pending.length&&token&&ready())await exchange();
      } catch(e){error=e.message===expired?expired:offline;paint();}
      finally {inFlight=null;}
    })();
    return inFlight;
  }
  function tick() {
    clearTimeout(timer);
    void sync().finally(()=>{clearTimeout(timer);if(token&&authorized())timer=setTimeout(tick,document.hidden?4000:1600);});
  }
  panel=window.FZBusserPanel({
    async activate(code) {
      const result=await post({action:'activate',code});
      if(!authorized()||!result.token)throw Error(expired);
      localStorage.setItem(key,result.token);
      token=result.token;error='';paint();tick();await inFlight;
    },
    pair:()=>post({action:'invite'}),
    async send(kind,ids){
      if(!token||!ready()||!last?.online)throw Error(offline);
      const current=snapshot();
      const items=ids.map(id=>{
        const cycle=last.tables.find(t=>t.id===id)?.cycle;
        if(!cycle||!current.tables.some(t=>t.id===id&&t.cycle===cycle))throw Error('The Floor changed. Check the tables.');
        return {id,cycle};
      });
      await post({action:'send',kind,id:crypto.randomUUID(),items});
      if(inFlight)await inFlight;
      await sync();
    },
    refresh:sync
  });
  new MutationObserver(()=>{
    if(!authorized()){last=null;panel.close();}
    paint();tick();
  }).observe(document.getElementById('roleGate'),{attributes:true,attributeFilter:['hidden']});
  window.addEventListener('online',tick);
  document.addEventListener('visibilitychange',tick);
  tick();
})();
