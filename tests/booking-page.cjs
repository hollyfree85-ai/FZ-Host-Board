const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,ResourceLoader,VirtualConsole}=require('jsdom'),ROOT=path.resolve(__dirname,'../dist'),pause=n=>new Promise(r=>setTimeout(r,n));
class Resources extends ResourceLoader{fetch(url){const u=new URL(url);if(u.origin!=='https://guest.test')throw Error('External guest test traffic blocked');return Promise.resolve(fs.readFileSync(ROOT+u.pathname));}}
async function page(now){let available=false;const calls=[],errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));const dom=new JSDOM(fs.readFileSync(ROOT+'/book.html','utf8'),{url:'https://guest.test/book.html',resources:new Resources(),runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){if(now){const DateBase=w.Date;w.Date=class extends DateBase{constructor(...args){super(...(args.length?args:[now.value]));}};}w.HTMLElement.prototype.scrollIntoView=function(){};w.fetch=async(url,options)=>{calls.push({url,options});if(url.includes('/api/availability'))return {ok:true,json:async()=>({available,message:available?'Reservations are open for this time.':'Choose a valid seating time.'})};if(url.includes('/api/session'))return {ok:true,json:async()=>({token:'test'})};return {ok:false,json:async()=>({error:'Reservations could not be saved. Please try again.'})};};}});await new Promise(r=>dom.window.addEventListener('load',r,{once:true}));return {dom,w:dom.window,calls,errors,setAvailable:v=>available=v};}
test('guest mobile headline keeps the space when the line break is hidden',()=>{const html=fs.readFileSync(ROOT+'/book.html','utf8'),dom=new JSDOM(html);assert.equal(dom.window.document.querySelector('h1').textContent,'A table for your whole crew.');assert.match(html,/for <br>your/);dom.window.close();});
test('guest validation blocks invalid times and a failed final save never confirms a booking',async()=>{
 const p=await page();try{const d=p.w.document;assert(d.getElementById('submit').disabled);d.getElementById('name').value='Fixture Guest';d.getElementById('phone').value='2565550123';d.getElementById('date').value='2026-12-01';d.getElementById('time').value='18:00';d.getElementById('check-availability').click();await pause(20);assert.match(d.getElementById('availability').textContent,/valid seating time/);assert(d.getElementById('submit').disabled);
  d.getElementById('booking-form').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await pause(20);assert.equal(p.calls.filter(c=>c.url.includes('/api/book')).length,0);
  p.setAvailable(true);d.getElementById('check-availability').click();await pause(20);assert.equal(d.getElementById('submit').disabled,false);
  d.getElementById('booking-form').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await pause(25);assert.equal(p.calls.filter(c=>c.url.includes('/api/book')).length,1);assert(d.getElementById('confirmation').hidden);assert.match(d.getElementById('form-error').textContent,/could not be saved/);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
test('an uncertain save can be retried with the same request ID when a later precheck fails',async()=>{
 const p=await page();try{const d=p.w.document;p.setAvailable(true);d.getElementById('name').value='Fixture Guest';d.getElementById('phone').value='2565550123';d.getElementById('date').value='2026-12-01';d.getElementById('time').value='18:00';d.getElementById('check-availability').click();await pause(15);let submitted=[];
  p.w.fetch=async(url,options)=>{if(url.includes('/api/availability'))return {ok:true,json:async()=>({available:false,message:'Unable to check booking details'})};if(url.includes('/api/session'))return {ok:true,json:async()=>({token:'test'})};const body=JSON.parse(options.body);submitted.push(body.requestId);if(submitted.length===1)throw new p.w.TypeError('Failed to fetch');return {ok:true,status:200,json:async()=>({status:'confirmed',reference:'fixture',arrival:Date.parse('2026-12-02T00:00:00Z')})};};
  const submit=()=>d.getElementById('booking-form').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));submit();await pause(25);assert.equal(d.getElementById('submit').disabled,false);assert.equal(d.getElementById('submit').textContent,'CHECK MY RESERVATION');submit();await pause(25);assert.equal(submitted.length,2);assert.equal(submitted[0],submitted[1]);assert.equal(d.getElementById('confirmation').hidden,false);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
test('holiday opening and last seating follow Huntsville dates, reverting to regular hours on other dates',async()=>{
 const now={value:'2026-12-25T05:59:59Z'},p=await page(now);
 try{
  const d=p.w.document,by=id=>d.getElementById(id),date=by('date'),time=by('time'),notice=by('holiday-hours');
  assert.equal(date.min,'2026-12-24');
  assert.deepEqual(Array.from(d.querySelectorAll('.hours p b'),b=>b.textContent),['8:30 PM','9:30 PM']);
  assert.match(notice.textContent,/Dec 24 · 11:00 AM – 8:00 PM\. Last seating at 7:00 PM/);
  assert.match(notice.textContent,/Dec 25 · 12:00 PM – 10:00 PM\. Last seating at 9:00 PM/);
  assert.match(d.getElementById('booking-panel').textContent,/Reserve at least 2 hours in advance every day/);
  p.setAvailable(true);
  for(const [day,first,last,before,after] of [
   ['2026-12-24','11:00','19:00','10:59','19:01'],
   ['2026-12-25','12:00','21:00','11:59','21:01'],
   ['2026-12-26','11:00','21:30','10:59','21:31'],
   ['2026-12-27','11:00','20:30','10:59','20:31'],
   ['2026-12-31','11:00','18:45','10:59','18:46'],
   ['2027-01-01','11:00','19:45','10:59','19:46'],
   ['2027-01-02','11:00','21:30','10:59','21:31'],
   ['2027-12-24','11:00','21:30','10:59','21:31']
  ]){
   date.value=day;date.dispatchEvent(new p.w.Event('input'));
   assert.equal(time.min,first);assert.equal(time.max,last);
   by('manage-date').value=day;by('manage-date').dispatchEvent(new p.w.Event('change'));
   assert.equal(by('manage-time').min,first);assert.equal(by('manage-time').max,last);
   assert.match(by('time-help').textContent,/Huntsville time/);
   for(const arrival of [before,first,last,after]){
    const allowed=arrival===first||arrival===last;
    time.value=arrival;
    assert.equal(time.validity.valid,allowed);
    by('check-availability').click();await pause(1);
    assert.equal(by('submit').disabled,!allowed);
   }
  }
  date.value='';date.dispatchEvent(new p.w.Event('change'));
  assert.equal(time.min,'11:00');assert.equal(time.max,'20:30');
  assert.match(by('time-help').textContent,/Choose a date/);
  now.value='2026-12-25T06:00:00Z';d.dispatchEvent(new p.w.Event('visibilitychange'));
  assert.equal(date.min,'2026-12-25');assert.doesNotMatch(notice.textContent,/Dec 24/);
  assert.match(notice.textContent,/Dec 25/);
  now.value='2026-12-26T06:00:00Z';d.dispatchEvent(new p.w.Event('visibilitychange'));
  assert.doesNotMatch(notice.textContent,/Dec 2[45]|Last seating/);
  assert.match(notice.textContent,/Dec 31, 2026 · 11:00 AM – 8:00 PM\. Last reservation at 6:45 PM/);
  assert.match(notice.textContent,/Jan 1, 2027 · 11:00 AM – 9:00 PM\. Last reservation at 7:45 PM/);
  now.value='2027-01-01T05:59:59Z';d.dispatchEvent(new p.w.Event('visibilitychange'));
  assert.match(notice.textContent,/Dec 31, 2026/);
  now.value='2027-01-01T06:00:00Z';d.dispatchEvent(new p.w.Event('visibilitychange'));
  assert.doesNotMatch(notice.textContent,/Dec 31/);assert.match(notice.textContent,/Jan 1, 2027/);
  now.value='2027-01-02T06:00:00Z';d.dispatchEvent(new p.w.Event('visibilitychange'));
  assert(notice.hidden);assert.equal(notice.textContent,'');
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
test('booking form blocks groups below six and displays the server’s short-notice refusal',async()=>{
 const p=await page({value:'2026-12-24T15:00:00Z'});
 try{
  const d=p.w.document,by=id=>d.getElementById(id);
  by('date').value='2026-12-25';by('time').value='15:00';
  by('people').value='5';by('check-availability').click();
  assert(by('submit').disabled);assert.equal(p.calls.length,0);
  assert.match(by('availability').textContent,/6 to 120 guests/);
  by('people').value='6';
  const message='Reservations require at least 30 minutes of advance notice.';
  const requests=[];
  p.w.fetch=async url=>{requests.push(url);return {ok:true,json:async()=>({available:false,message})};};
  by('check-availability').click();await pause(5);
  assert.equal(by('availability').textContent,message);
  assert(by('submit').disabled);
  by('booking-form').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await pause(5);
  assert(requests.length>0&&requests.every(url=>url.includes('/api/availability')));
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
test('Manage uses the selected arrival day and preserves only the exact original late time',async()=>{
 const p=await page({value:'2026-12-29T04:00:00Z'});
 try{
  const by=id=>p.w.document.getElementById(id);
  p.w.fetch=async url=>({ok:true,json:async()=>url.includes('/api/session')?{token:'test'}:{name:'Fixture',date:'2027-01-07',time:'21:20',people:6,status:'scheduled'}});
  by('manage-lookup').dispatchEvent(new p.w.Event('submit',{cancelable:true}));
  await pause(10);
  const time=by('manage-time'),date=by('manage-date');
  assert.equal(time.value,'21:20');assert(time.checkValidity());
  time.value='20:31';time.dispatchEvent(new p.w.Event('input'));assert(!time.checkValidity());
  date.value='2027-01-08';date.dispatchEvent(new p.w.Event('change'));assert.equal(time.max,'21:30');
  time.value='21:30';assert(time.checkValidity());
  time.value='21:31';assert(!time.checkValidity());
  date.value='2027-01-10';date.dispatchEvent(new p.w.Event('input'));assert.equal(time.max,'20:30');
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
test('print shows a confirmed reservation and its own codes without lookup fields or app controls',async()=>{
 for(const phone of ['2565550198','']){
  const p=await page({value:'2026-12-29T04:00:00Z'});
  try{
   const w=p.w,d=w.document,by=id=>d.getElementById(id);
   const code=phone?'ABCDEF0123456789':'',reference='web_0123456789abcd';
   const email=phone?'':'guest@example.com';
   p.setAvailable(true);
   for(const [id,value] of Object.entries({name:'Test Guest',date:'2027-01-08',time:'12:30',phone,email}))by(id).value=value;
   by('check-availability').click();await pause(10);
   w.fetch=async url=>({ok:true,json:async()=>url.includes('/api/session')?{token:'fixture'}:{
    status:'confirmed',reference,arrival:Date.parse('2027-01-08T18:30:00Z'),manageCode:code}});
   by('booking-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await pause(15);
   assert.equal(by('confirmation').hidden,false);
   assert.equal(by('manage-code-line').hidden,!code);
   const visible=element=>{
    for(let n=element;n;n=n.parentElement)if(n.hidden||w.getComputedStyle(n).display==='none')return false;
    return true;
   };
   assert(visible(by('manage-reservation')));assert(visible(by('print')));
   assert(!visible(d.querySelector('.print-help')));
   let printed=0;w.print=()=>printed++;by('print').click();assert.equal(printed,1);
   // JSDOM has no printer. Apply the actual print cascade as the final stylesheet.
   const printRules=Array.from(d.styleSheets).flatMap(s=>Array.from(s.cssRules))
    .filter(rule=>rule.media?.mediaText==='print').flatMap(rule=>Array.from(rule.cssRules,r=>r.cssText));
   assert(printRules.length);
   const media=d.createElement('style');media.textContent=printRules.join('\n');d.head.append(media);
   assert(visible(d.querySelector('header .brand')));assert(visible(d.querySelector('#confirmation .print-only')));
   assert(visible(by('confirmation-details')));assert.equal(by('reference').textContent,reference);
   assert.match(by('confirmation-details').textContent,/Test Guest.*6 guests.*January 8, 2027.*12:30 PM/);
   assert(by('confirmation-details').textContent.includes(phone||email));
   assert.equal(visible(by('manage-code')),!!code);assert.equal(by('manage-code').textContent,code);
   for(const element of d.querySelectorAll('#manage-reservation, form, input, button, .text-button, .intro, .fine, .manage-link'))
    assert(!visible(element),element.id||element.className||element.tagName);
   assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
 }
});
test('The manage link targets a separate, labeled form outside the restaurant hours and booking card',()=>{
 const dom=new JSDOM(fs.readFileSync(ROOT+'/book.html','utf8'));
 try{
  const d=dom.window.document;
  const manage=d.querySelector(d.querySelector('header .manage-link').hash);
  assert.equal(manage,d.querySelector('main > #manage-reservation'));
  assert(!manage.contains(d.querySelector('.hours')));
  assert(d.querySelector('main > .intro .hours'));
  assert(d.querySelector('main > .booking-card #confirmation'));
  for(const field of manage.querySelectorAll('input'))assert.equal(field.labels.length,1);
  assert(!/\.intro\s*\{[^}]*position:\s*(sticky|fixed)/i.test(fs.readFileSync(ROOT+'/booking/style.css','utf8')));
 }finally{dom.window.close();}
});
