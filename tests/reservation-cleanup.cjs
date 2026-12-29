const {test}=require('node:test');const assert=require('node:assert/strict');
const C=require('../dist/core.js');const {cleanup,pruneReservationLogDays,runCleanup}=require('../scripts/reservation-cleanup.cjs');
const cfg=require('../dist/app-config.json'),base=cfg.databaseURL+'/'+cfg.path,logUrl=base+'/reservationLogDays.json';
const at=1794000000000,now=at+72*3600000,deleted={status:'deleted',deletedAt:at,phone:'5551234'};
test('Reservation undo expires exactly 72 hours after deletion',()=>{
 assert.equal(C.reservationUndoAvailable(deleted,now-1),true);
 assert.equal(C.reservationUndoAvailable(deleted,now),false);
 assert.equal(C.reservationUndoExpired(deleted,now),true);
 for(const r of [{...deleted,status:'scheduled'},{status:'deleted'},{status:'deleted',deletedAt:'bad'}])assert.equal(C.reservationUndoExpired(r,now),false);
});
test('Cleanup deletes only expired records with a fresh ETag guard',async()=>{
 const calls=[];const response=(value,status=200)=>({ok:status<300,status,json:async()=>value,headers:{get:()=> '"v1"'}});
 const fetcher=async(url,options={})=>{calls.push([url,options]);if(calls.length===1)return response({old:deleted,active:{...deleted,status:'scheduled'},recent:{...deleted,deletedAt:now-1}});if(options.method==='DELETE'){assert.equal(options.headers['if-match'],'"v1"');return response(null);}return response(deleted);};
 assert.deepEqual(await cleanup({now,fetcher}),{removed:1,conflicts:0});assert.equal(calls.length,3);
});
test('Cleanup preserves a reservation restored during cleanup and skips write conflicts',async()=>{
 let step=0;const response=(v,status=200)=>({ok:status<300,status,json:async()=>v,headers:{get:()=> '"v2"'}});
 const fetcher=async()=>{step++;return step===1?response({restored:deleted,changed:deleted}):step===2?response({...deleted,status:'scheduled'}):step===3?response(deleted):response(null,412);};
 assert.deepEqual(await cleanup({now,fetcher}),{removed:0,conflicts:1});assert.equal(step,4);
});
function logFixture(days){
 const writes=[];
 const fetcher=async(url,options={})=>{
  if(!options.method){
   assert.equal(url,logUrl+'?shallow=true');
   return {ok:true,json:async()=>days};
  }
  assert.equal(url,logUrl);assert.equal(options.method,'PATCH');
  assert.equal(options.headers['Content-Type'],'application/json');
  writes.push(JSON.parse(options.body));return {ok:true};
 };
 return {fetcher,writes};
}
test('Reservation log retains 14 Huntsville business days at the 4 AM boundary in winter and DST',async()=>{
 for(const [instant,lastExpired,first] of [
  ['2027-01-01T10:00:00Z','2026-12-18','2026-12-19'],
  ['2027-03-16T09:00:00Z','2027-03-02','2027-03-03']
 ]){
  const boundary=Date.parse(instant);
  const {fetcher,writes}=logFixture({[lastExpired]:true,[first]:true,[C.dayAt(boundary)]:true,'2028-01-01':true});
  assert.equal(await pruneReservationLogDays({now:boundary-1,fetcher}),0);
  assert.deepEqual(writes,[]);
  assert.equal(await pruneReservationLogDays({now:boundary,fetcher}),1);
  assert.deepEqual(writes,[{[lastExpired]:null}]);
 }
});
test('Only existing, expired calendar days are removed, ignoring malformed dates and non-day keys',async()=>{
 const days={'2024-02-29':true,'2026-12-17':true,'2026-12-19':true,'2026-00-01':true,'2026-13-01':true,
  '2026-02-29':true,'2026-04-31':true,'2026-1-1':true,'2026-01-01/r':true,'2026-01-01x':true,'':true,other:true};
 const {fetcher,writes}=logFixture(days);
 assert.equal(await pruneReservationLogDays({now:Date.parse('2027-01-01T10:00:00Z'),fetcher}),2);
 assert.deepEqual(writes,[{'2024-02-29':null,'2026-12-17':null}]);
 for(const value of [null,{}, {invalid:true}]){
  const empty=logFixture(value);
  assert.equal(await pruneReservationLogDays({now,fetcher:empty.fetcher}),0);
  assert.deepEqual(empty.writes,[]);
 }
});
test('Scheduled cleanup runs independent undo and log retention without copying or rewriting reservations',async()=>{
 const time=Date.parse('2027-01-01T10:00:00Z'),calls=[];
 const undo={status:'deleted',deletedAt:time-72*3600000};
 const log=logFixture({'2026-12-01':true,'2026-12-20':true});
 const fetcher=async(url,options={})=>{
  if(url.startsWith(logUrl))return log.fetcher(url,options);
  calls.push([url,options.method||'GET']);
  if(url===base+'/reservations.json')return {ok:true,json:async()=>({expired:undo,recent:{...undo,deletedAt:undo.deletedAt+1}})};
  assert.equal(url,base+'/reservations/expired.json');
  if(options.method==='DELETE'){assert.equal(options.headers['if-match'],'"v1"');return {ok:true,status:200};}
  return {ok:true,json:async()=>undo,headers:{get:()=>'"v1"'}};
 };
 assert.deepEqual(await runCleanup({now:time,fetcher}),{removed:1,conflicts:0,prunedDays:1});
 assert.deepEqual(calls,[[base+'/reservations.json','GET'],[base+'/reservations/expired.json','GET'],[base+'/reservations/expired.json','DELETE']]);
 assert.deepEqual(log.writes,[{'2026-12-01':null}]);
});
test('Reservation log read and write errors fail the scheduled task without fallback writes',async()=>{
 let calls=0;
 await assert.rejects(pruneReservationLogDays({now,fetcher:async()=>{calls++;return {ok:false};}}),/date read failed/);
 assert.equal(calls,1);
 const fetcher=async(url,opts)=>opts?{ok:false}:{ok:true,json:async()=>({'2024-12-15':true})};
 await assert.rejects(pruneReservationLogDays({now,fetcher}),/log expiration failed/);
});
