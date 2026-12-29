const C=require('../dist/core.js');
const cfg=require('../dist/app-config.json');
async function cleanup({now=Date.now(),fetcher=fetch}={}){
 const base=cfg.databaseURL+'/'+cfg.path+'/reservations';
 const response=await fetcher(base+'.json');if(!response.ok)throw Error('Reservation read failed');
 const records=await response.json();let removed=0,conflicts=0;
 for(const [id,r]of Object.entries(records||{})){
  if(!C.reservationUndoExpired(r,now))continue;
  const url=base+'/'+encodeURIComponent(id)+'.json';
  const checked=await fetcher(url,{headers:{'X-Firebase-ETag':'true'}});if(!checked.ok)throw Error('Reservation verification failed');
  if(!C.reservationUndoExpired(await checked.json(),now))continue;
  const etag=checked.headers.get('etag');if(!etag)throw Error('Missing concurrency guard');
  const result=await fetcher(url,{method:'DELETE',headers:{'if-match':etag}});
  if(result.status===412){conflicts++;continue;}if(!result.ok)throw Error('Reservation cleanup failed');removed++;
 }
 return {removed,conflicts};
}
async function pruneReservationLogDays({now=Date.now(),fetcher=fetch}={}){
 const first=C.historyStart(now),url=cfg.databaseURL+'/'+cfg.path+'/reservationLogDays.json';
 // Read day keys only. A null patch removes those buckets without replacing current logs.
 const response=await fetcher(url+'?shallow=true');
 if(!response.ok)throw Error('Reservation log date read failed');
 const expired=Object.keys(await response.json()||{}).filter(day=>{
  if(day>=first||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;
  const at=Date.parse(day+'T00:00:00Z');
  return Number.isFinite(at)&&new Date(at).toISOString().slice(0,10)===day;
 });
 if(!expired.length)return 0;
 const result=await fetcher(url,{method:'PATCH',headers:{'Content-Type':'application/json'},
  body:JSON.stringify(Object.fromEntries(expired.map(day=>[day,null])))});
 if(!result.ok)throw Error('Reservation log expiration failed');
 return expired.length;
}
async function runCleanup({now=Date.now(),fetcher=fetch}={}){
 const result=await cleanup({now,fetcher});
 const prunedDays=await pruneReservationLogDays({now,fetcher});
 return {...result,prunedDays};
}
module.exports={cleanup,pruneReservationLogDays,runCleanup};
if(require.main===module)runCleanup().then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.message);process.exitCode=1;});
