const test=require('node:test'),assert=require('node:assert/strict'),C=require('../dist/core.js'),Q=require('../dist/reservation-quota.js');
const now=Date.parse('2026-11-18T20:00:00Z'),date='2026-11-18';
function fixture(ids=['L5','L6','R5','R6','H2','H3']){const config={tables:ids.map(id=>({id})),formations:{test:{'4':ids.filter(id=>!id.startsWith('R')),'5':ids.filter(id=>id.startsWith('R'))}}};const live=C.initial(config,now);live.shifts.PM={formation:'test',rows:[{id:'l',section:'4',server:'Server L',entries:[]},{id:'r',section:'5',server:'Server R',entries:[]}],assignments:Object.fromEntries(ids.map(id=>[id,id.startsWith('R')?'r':'l']))};live.shifts.AM=C.copy(live.shifts.PM);return {live,config,records:{},date,time:'17:00',people:6,now};}
test('all reservation windows are unlimited and retain Chicago seating-hour boundaries',()=>{
 for(const d of ['2026-11-15','2026-11-16','2026-11-17','2026-11-18','2026-11-19']){
  assert.equal(Q.windowFor(d,'14:59').limit,null);assert.equal(Q.windowFor(d,'15:00').limit,null);assert.equal(Q.windowFor(d,'16:59').limit,null);assert.equal(Q.windowFor(d,'17:00').limit,null);assert.equal(Q.windowFor(d,'19:00').limit,null);assert.equal(Q.windowFor(d,'20:30').limit,null);assert.equal(Q.windowFor(d,'20:31'),null);
 }
 for(const d of ['2026-11-20','2026-11-21']){assert.equal(Q.windowFor(d,'15:00').limit,null);assert.equal(Q.windowFor(d,'17:00').limit,null);assert.equal(Q.windowFor(d,'19:00').limit,null);assert.equal(Q.windowFor(d,'21:00').limit,null);assert.equal(Q.windowFor(d,'21:30').limit,null);assert.equal(Q.windowFor(d,'21:31'),null);}
});
test('all host/online reservations count people including seated until completed; release only this party',()=>{
 const records=Object.fromEntries(['scheduled','confirmed','arrived','seated','completed','deleted'].map((status,i)=>[i,{date,time:'17:00',people:10,status,source:i%2?'online':'host'}]));
 assert.equal(Q.usage(records,date,'18:00').used,40);assert.equal(Q.usage(records,date,'18:00').remaining,null);records[3].status='completed';assert.equal(Q.usage(records,date,'18:00').remaining,null);assert.equal(Q.usage(records,date,'19:00').used,0);assert.equal(Q.usage(records,date,'18:00').used,30);
});
test('reservation deletion requires three acknowledgements and cancel at any step stops immediately',()=>{
 for(const stop of [0,1,2]){let calls=0;assert.equal(Q.confirmReservationDelete(()=>calls++!==stop,'Party'),false);assert.equal(calls,stop+1);}
 const texts=[];assert.equal(Q.confirmReservationDelete(t=>{texts.push(t);return true;},'Party'),true);assert.equal(texts.length,3);assert.match(texts[0],/DELETE RESERVATION/);assert.match(texts[1],/TABLE STATUS/);assert.match(texts[2],/manager/i);
});
test('atomic linked party completion updates usage once, preserves rotation and undo can restore usage',()=>{
 const f=fixture(),b={live:f.live,config:f.config,reservations:{a:{date,time:'17:00',people:6,status:'scheduled'}}};
 let s=Q.reduceBoard(b,{id:'seat',type:'SEAT',day:date,shift:'PM',at:now,table:'L5',people:6,rowId:'l',reservationId:'a'},now);assert.equal(s.reservations.a.status,'seated');
 const cmd={id:'del',type:'DELETE',day:date,shift:'PM',at:now+1,table:'L5',partyId:'seat'};s=Q.reduceBoard(s,cmd,now+1);assert.equal(s.reservations.a.status,'completed');assert.equal(Q.usage(s.reservations,date,'17:00').used,0);assert.deepEqual(Q.reduceBoard(s,cmd,now+2),s);
 s=Q.reduceBoard(s,{id:'undo',type:'UNDO',day:date,shift:'PM',at:now+3,undoId:'del'},now+3);assert.equal(s.reservations.a.status,'seated');assert.equal(Q.usage(s.reservations,date,'17:00').used,6);assert.equal(s.live.tables.L5.status,'seated');
});

test('linked party undo is allowed above the old numeric quota',()=>{
 const f=fixture(),root={live:f.live,config:f.config,reservations:{a:{date,time:'17:00',people:6,status:'scheduled'}}};
 let state=Q.reduceBoard(root,{id:'seat',type:'SEAT',day:date,shift:'PM',at:now,table:'L5',people:6,rowId:'l',reservationId:'a'},now);
 state=Q.reduceBoard(state,{id:'del',type:'DELETE',day:date,shift:'PM',at:now+1,table:'L5',partyId:'seat'},now+1);
 state.reservations.other={date,time:'17:00',people:60,status:'seated'};
 state=Q.reduceBoard(state,{id:'undo',type:'UNDO',day:date,shift:'PM',at:now+2,undoId:'del'},now+2);
 assert.equal(state.reservations.a.status,'seated');assert.equal(Q.usage(state.reservations,date,'17:00').used,66);
});

test('reservation intake ignores current Floor status, missing formation and party fit',()=>{
 for(const status of ['seated','cleaning','reserved','ready'])for(const people of [6,12,25,40,120]){
  const f=fixture(['A1']);f.people=people;f.live.tables.A1={status,partyId:status==='seated'?'p':undefined};
  f.records.existing={date,time:'18:30',people:25,status:'scheduled',table:'A1'};
  const before=JSON.stringify(f);assert.equal(Q.assess(f).available,true,status+' '+people);assert.equal(JSON.stringify(f),before);
 }
 for(const extra of [{live:null,config:null},{live:{day:'2020-01-01',shifts:{}},config:{formations:{},tables:[]}}])assert.equal(Q.assess({...fixture(),...extra,people:12}).available,true);
});
test('existing bookings never cap today or future reservation intake',()=>{
 for(const day of ['2026-11-18','2026-11-20'])for(const time of ['11:00','15:00','17:00','19:00',...(day==='2026-11-20'?['21:00']:[])]){
  const records=Object.fromEntries(Array.from({length:100},(_,i)=>[i,{date:day,time,people:120,status:'scheduled',table:'L5'}]));
  const result=Q.assess({records,date:day,time,people:12});assert.equal(result.available,true);assert.equal(result.used,12000);assert.equal(result.limit,null);assert.equal(result.remaining,null);
 }
});
test('reservation intake retains valid seating hours and party-size validation',()=>{
 for(const patch of [{people:5},{people:6.5},{people:121},{time:'10:59'},{time:'20:31'},{date:'bad'},{time:'25:00'}])assert.equal(Q.assess({...fixture(),...patch}).reason,'invalid');
});
test('Huntsville Christmas seating times include first and last minute only on the two 2026 dates',()=>{
 for(const [day,early,first,last,late] of [['2026-12-24','10:59','11:00','19:00','19:01'],['2026-12-25','11:59','12:00','21:00','21:01']]){
  const check=(time,people=6)=>Q.assess({date:day,time,people,now});
  for(const time of [early,late]){assert.equal(check(time).available,false);assert.match(check(time).message,/Last seating/);}
  for(const time of [first,last]){assert.equal(check(time).available,true);assert.equal(check(time,5).available,false);}
 }
 assert(Q.windowFor('2027-12-24','21:30'));assert(Q.windowFor('2027-12-25','11:00'));
});
test('Every day requires 120 full minutes in Huntsville including a winter Friday and summer Sunday',()=>{
 for(const [day,arrival] of [['2026-12-24','2026-12-25T01:00Z'],['2026-12-25','2026-12-26T01:00Z'],['2026-12-26','2026-12-27T01:00Z'],['2026-12-27','2026-12-28T01:00Z'],['2027-06-20','2027-06-21T00:00Z']]){
  const cutoff=Date.parse(arrival)-7200000;
  const check=at=>Q.assess({date:day,time:'19:00',people:6,now:at});
  assert.equal(check(cutoff).available,true,day);assert.equal(check(cutoff+1).reason,'lead-time',day);assert.equal(check(cutoff+60000).available,false,day);
 }
 for(const day of ['2026-12-21','2026-12-22','2026-12-23'])assert.equal(Q.assess({date:day,time:'19:00',people:6,now:C.reservationTime(day,'18:59')}).available,false);
});
test('manual saves recheck the clock on transaction retry and preserve old assignments and Undo',async()=>{
 const vm=require('node:vm'),ctx={ReservationQuota:Q,HostCore:C};
 vm.runInNewContext(require('node:fs').readFileSync(require.resolve('../dist/reservation-log.js'),'utf8'),ctx);
 vm.runInNewContext(require('node:fs').readFileSync(require.resolve('../dist/communications.js'),'utf8'),ctx);
 const reservation={date:'2026-12-24',time:'19:00',people:6},old={...reservation,time:'20:00',status:'deleted'};
 const board={live:{},config:{},reservations:{old}},cutoff=Date.parse('2026-12-24T23:30Z');
 let clock=cutoff;
 const instance=Object.create(ctx.HostCommunications.prototype);
 instance.syncReservationSms=()=>{};
 instance.connection={now:()=>clock,boardTransaction:async fn=>{
  const candidate=fn(board);assert(candidate);
  clock=cutoff+1;
  const retried=fn(board);if(retried)Object.assign(board,retried);
  return {committed:!!retried};
 }};
 await assert.rejects(instance.changeReservation('new',null,()=>reservation),/90 minutes/);
 assert(!board.reservations.new);
 await instance.changeReservation('old',old,r=>({...r,status:'scheduled'}));
 await instance.changeReservation('old',board.reservations.old,r=>({...r,table:'A1'}));
 assert.equal(board.reservations.old.time,'20:00');assert.equal(board.reservations.old.table,'A1');
 assert.equal(Q.assess({records:board.reservations,excludeId:'old',...reservation,now:clock}).reason,'lead-time');
});
test('party cutoffs include the final minute, require two hours and preserve later bookings already made',()=>{
 for(const [date,last,late,old,message] of [
  ['2027-01-07','20:30','20:31','21:20',/8:30 PM/],
  ['2027-01-08','21:30','21:31','22:20',/9:30 PM/]
 ]){
  const now=C.reservationTime(date,last)-7200000;
  const check=(time,extra={})=>Q.assess({date,time,now,people:6,...extra});
  assert.equal(check(last).available,true);
  assert.equal(check(last,{now:now+1}).reason,'lead-time');
  assert.equal(check(late).available,false);
  assert.match(check(late).message,message);
  assert.equal(check(old).available,false);
  const existing={records:{r:{date,time:old,people:6}},excludeId:'r',people:8};
  assert.equal(check(old,existing).available,true);
  assert.equal(check(late,existing).available,false);
 }
});
test('Only new Host reservations allow 90 minutes, while web bookings and time changes require 120',async()=>{
 const ctx={ReservationQuota:Q,HostCore:C};
 require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../dist/communications.js'),'utf8'),ctx);
 const board={live:{},config:{},reservations:{}};
 const instance=Object.create(ctx.HostCommunications.prototype);
 instance.syncReservationSms=()=>{};
 const clock=C.reservationTime('2026-12-29','17:00');
 instance.connection={now:()=>clock,boardTransaction:async fn=>{
  const next=fn(board);if(next)Object.assign(board,next);
  return {committed:!!next};
 }};
 const request={name:'Guest',date:'2026-12-29',time:'18:30',people:6,phone:'2565550101'};
 const create=(patch={})=>instance.changeReservation('res_example',null,()=>({...request,...patch}));
 await assert.rejects(create({time:'18:29'}),/90 minutes/);
 await assert.rejects(create({source:'online',time:'18:59'}),/2 hours/);
 await assert.rejects(create({people:5}),/6 or more/);
 await assert.rejects(create({time:'20:31'}),/8:30 PM/);
 await create();
 const saved=board.reservations.res_example;
 assert.equal(saved.time,'18:30');
 await assert.rejects(instance.changeReservation('res_example',saved,r=>({...r,time:'18:59'})),/2 hours/);
 await instance.changeReservation('res_example',saved,r=>({...r,time:'19:00'}));
 assert.equal(board.reservations.res_example.time,'19:00');
 for(const [lead,allowed] of [[90,false],[119,false],[120,true]]){
  assert.equal(Q.assess({...request,now:C.reservationTime(request.date,request.time)-lead*60000}).available,allowed);
 }
});
test('New Year reservations observe local start, inclusive cutoffs and existing notice periods',()=>{
 for(const [date,first,before,last,end] of [['2026-12-31','11:00','10:59','18:45','18:46'],['2027-01-01','12:00','11:59','19:45','19:46']]){
  const rule=Q.specialHours(date);
  assert.equal(rule.first,first);assert.equal(rule.last,last);assert.equal(rule.end,end);
  assert.match(rule.message,/Last reservation/);
  assert.equal(Q.windowFor(date,before),null);assert(Q.windowFor(date,first));
  assert.equal(Q.windowFor(date,last).end,end);assert.equal(Q.windowFor(date,end),null);
  for(const newHostReservation of [false,true]){
   const cutoff=C.reservationTime(date,last)-(newHostReservation?90:120)*60000;
   const check=(time,now)=>Q.assess({date,time,people:6,now,newHostReservation});
   assert.equal(check(last,cutoff).available,true);
   assert.equal(check(last,cutoff+1).reason,'lead-time');
   assert.equal(check(end,cutoff).reason,'invalid');
  }
 }
 for(const day of ['2027-01-02','2027-12-31','2028-01-01']){
  assert.equal(Q.specialHours(day),undefined);assert(Q.windowFor(day,'21:30'));
 }
});
