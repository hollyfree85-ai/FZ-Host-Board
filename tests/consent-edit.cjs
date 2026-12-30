const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom');
const ROOT=path.resolve(__dirname,'../dist');
const NOW=Date.parse('2026-12-30T15:00:00Z'),PHONE='+13215550101',OTHER='+13215550102';
const clone=value=>JSON.parse(JSON.stringify(value));
const reservation=extra=>({name:'Test Guest',date:'2026-12-30',time:'18:30',people:8,phone:PHONE,
 email:'',table:'',note:'Test notes',status:'scheduled',at:NOW-3600000,...extra});
const consent=(phone=PHONE)=>({at:NOW-120000,textVersion:'reservation-sms-v2',phone,source:'host-attested'});

function setup(initial){
 const dom=new JSDOM('<div id="reservationList"><article data-res-row="guest"></article></div>',{
  url:'https://fzhost.test/',runScripts:'outside-only'
 });
 const w=dom.window,d=w.document,card=d.querySelector('[data-res-row=guest]');
 for(const file of ['core.js','reservation-quota.js','reservation-flow.js','mode-b-client.js','communications.js']){
  w.eval(fs.readFileSync(path.join(ROOT,file),'utf8'));
 }
 const config={tables:[]},live={day:'2026-12-30',parties:{}};
 let board={live,config,reservations:{guest:clone(initial)}};
 let writes=0,syncs=0;
 const toasts=[],feedback=[];
 const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
 const c=new w.HostCommunications({
  connection:{now:()=>NOW,config,boardTransaction:async change=>{
   const next=change(board);
   if(next===undefined)return {committed:false};
   board=clone(next);writes++;return {committed:true};
  }},
  escape:esc,toast:msg=>toasts.push(msg)
 });
 c.reservationFeedback=(message,error)=>feedback.push({message,error});
 c.syncReservationSms=async()=>{syncs++;};
 const mode=Object.assign(Object.create(w.ModeBClient.prototype),{sending:new Set(),submitted:new Map(),jobs:[]});
 const current=()=>board.reservations.guest;
 const edit=()=>{c.editReservation(card,'guest',clone(current()));return card.querySelector('form');};
 const stage=()=>mode.textStage('guest',current(),NOW);
 const phoneInput=()=>card.querySelector('[data-res-field=phone]');
 const checkbox=()=>card.querySelector('[data-edit-sms-consent]');
 const setPhone=number=>{phoneInput().value=number;phoneInput().dispatchEvent(new w.Event('input',{bubbles:true}));};
 const submit=()=>card.querySelector('form').onsubmit({preventDefault(){}});
 return {dom,w,d,c,current,edit,stage,phoneInput,checkbox,setPhone,submit,toasts,feedback,
  writes:()=>writes,syncs:()=>syncs,replace:fields=>{board.reservations.guest={...current(),...fields};}};
}

test('Edit Reservation records requested consent and enables morning First Text for manual reservation',async()=>{
 const initial=reservation({}),p=setup(initial);
 try{
  assert.equal(p.stage(),null);
  p.edit();assert.equal(p.checkbox().checked,false);assert.equal(p.checkbox().disabled,false);
  p.checkbox().checked=true;await p.submit();
  assert.deepEqual(p.current(),{...initial,updatedAt:NOW,smsConsent:{phone:PHONE,at:NOW,textVersion:'reservation-sms-v2',source:'host-attested'}});
  assert.equal(p.writes(),1);assert.equal(p.syncs(),1);assert.equal(p.stage(),'reminderFirst');
  assert.equal(p.feedback.at(-1).message,'RESERVATION SAVED');
 }finally{p.dom.window.close();}
});

test('Edit Reservation does not imply consent when unchecked, including if host unchecks before save',async()=>{
 const p=setup(reservation({}));
 try{
  p.edit();p.checkbox().checked=true;p.checkbox().checked=false;
  await p.submit();assert.equal(p.current().smsConsent,undefined);assert.equal(p.stage(),null);
 }finally{p.dom.window.close();}
});

test('Edit Reservation preserves recorded manual/online consent timestamps and keeps checked consent for formatting-only edits',async t=>{
 for(const extra of [{smsConsent:consent()},{source:'online',online:{contactConsent:consent(),other:'preserve'}}]){
  await t.test(extra.source||'manual',async()=>{
   const p=setup(reservation(extra));
   try{
    p.edit();assert.equal(p.checkbox().checked,true);assert.equal(p.checkbox().disabled,true);
    p.setPhone('(321) 555-0101');assert.equal(p.checkbox().checked,true);assert.equal(p.checkbox().disabled,true);
    await p.submit();
    for(const [key,value] of Object.entries(extra))assert.deepEqual(p.current()[key],value);
    if(extra.source==='online')assert.equal(p.current().smsConsent,undefined);
    assert.equal(p.stage(),'reminderFirst');
   }finally{p.dom.window.close();}
  });
 }
});

test('Edit Reservation requires fresh SMS consent when phone number changes, but preserves old permission until a new one is recorded',async()=>{
 const old=consent(),p=setup(reservation({smsConsent:old}));
 try{
  p.edit();p.setPhone(OTHER);
  assert.equal(p.checkbox().checked,false);assert.equal(p.checkbox().disabled,false);
  p.setPhone(PHONE);assert.equal(p.checkbox().checked,true);assert.equal(p.checkbox().disabled,true);
  p.setPhone(OTHER);await p.submit();
  assert.equal(p.current().phone,OTHER);assert.deepEqual(p.current().smsConsent,old);assert.equal(p.stage(),null);
  p.edit();assert.equal(p.checkbox().checked,false);p.checkbox().checked=true;await p.submit();
  assert.deepEqual(p.current().smsConsent,{phone:OTHER,at:NOW,textVersion:'reservation-sms-v2',source:'host-attested'});
  assert.equal(p.stage(),'reminderFirst');
 }finally{p.dom.window.close();}
});

test('Edit Reservation blocks invalid SMS consent and clears stale unsaved assent after phone changes',async()=>{
 const p=setup(reservation({phone:'555'}));
 try{
  p.edit();p.checkbox().checked=true;await p.submit();
  assert.equal(p.writes(),0);assert.match(p.toasts.at(-1),/Enter a valid US phone number/);
  p.setPhone(PHONE);assert.equal(p.checkbox().checked,false);
  p.checkbox().checked=true;p.phoneInput().value=OTHER; // autofill without an input event
  await p.submit();assert.equal(p.current().phone,OTHER);assert.equal(p.current().smsConsent,undefined);
  assert.equal(p.stage(),null);
 }finally{p.dom.window.close();}
});

test('Edit Reservation does not overwrite a consent already recorded by another device during editing',async()=>{
 const p=setup(reservation({}));
 try{
  p.edit();p.checkbox().checked=true;
  p.replace({smsConsent:consent()});
  await p.submit();assert.deepEqual(p.current().smsConsent,consent());
 }finally{p.dom.window.close();}
});
