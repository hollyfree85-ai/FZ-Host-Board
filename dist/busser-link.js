/* Isolated Busser relay. Only an entered Host with its own private link or saved session can connect. */
(function () {
  'use strict';
  const floor = window.FZBusserFloor;
  if (!window.FZHostApp || !floor || !window.FZBusserPanel || !document.querySelector('#messages h1')) return;
  const key = 'fz_busser_host_link_1';
  const url = 'https://fz-busser-board.hollyfree85.chatgpt.site/api/board';
  let token = localStorage.getItem(key) || '', last, error = '', pending = [], inFlight, timer, panel;
  const staff='https://hollyfree85-ai.github.io/FZ-Host-Board/busser/#join=';
  let ticket='', connecting=false, retryAfter=0;
  function readLink(){
    const fragment=window.location?.hash||'';
    if(!fragment.startsWith('#host='))return;
    const entry=/^#host=([a-f0-9]{64})$/.exec(fragment);
    window.history.replaceState(window.history.state,'',window.location.pathname+window.location.search);
    ticket=entry?.[1]||'';retryAfter=0;
  }
  readLink();
  const authorized = () => window.document && document.getElementById('roleGate')?.hidden &&
    (role==='Front Host'||role==='Floor Host'||(managerAuthorized&&(role==='Manager'||role==='Owner')));
  const ready = () => authorized() && connection?.connected && !!state && !!config && !!communications?.reservations;
  const usable = () => ready() && !connection.busy && !connection.readPending();
  const snapshot = () => floor.snapshot({live:state,config,reservations:communications.reservations},connection.now());
  const offline = 'Busser unavailable. Check the connection and try again.';
  const expired = 'Reopen the private Host link on this tablet.';
  function paint() {
    panel.update({authorized:!!authorized(),paired:!!token,connecting:connecting||!!(!token&&ticket),online:!!(ready()&&token&&last?.online&&!error),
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
    if(!r.ok)throw Error(r.status===403?expired:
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
    if(!authorized()||(!token&&!ticket)||Date.now()<retryAfter){paint();return Promise.resolve();}
    if(token&&!ready()){paint();return Promise.resolve();}
    inFlight=(async()=>{
      try {
        // A previously linked tablet continues using its own device session.
        if(!token&&ticket) {
          connecting=true;error='';paint();
          const result=await post({action:'connect',ticket});
          if(!authorized())return;
          if(!/^[a-f0-9]{64}$/.test(result.token||''))throw Error(expired);
          token=result.token;ticket='';retryAfter=0;
          try{localStorage.setItem(key,token);}catch{/* Use in-memory session on this tablet. */}
          connecting=false;paint();
        }
        if(!ready()){paint();return;}
        await exchange();
        ticket='';
        if(pending.length&&token&&ready())await exchange();
      } catch(e){
        if(!token&&ticket&&connecting){
          if(e.message===expired)ticket='';
          else retryAfter=Date.now()+(e.message===offline?5000:300000);
        }
        error=e.message===expired?expired:e.message===offline?offline:e.message;
      }
      finally {connecting=false;inFlight=null;paint();}
    })();
    return inFlight;
  }
  function tick() {
    clearTimeout(timer);
    void sync().finally(()=>{clearTimeout(timer);if((token||ticket)&&authorized())timer=setTimeout(tick,document.hidden?4000:1600);});
  }
  panel=window.FZBusserPanel({
    async share(){
      if(!token||!ready())throw Error(offline);
      const result=await post({action:'share'});
      if(!authorized()||!/^[a-f0-9]{64}$/.test(result.ticket||''))throw Error(offline);
      return staff+result.ticket;
    },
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
  window.addEventListener('hashchange',()=>{readLink();tick();});
  window.addEventListener('online',tick);
  document.addEventListener('visibilitychange',tick);
  tick();
})();
