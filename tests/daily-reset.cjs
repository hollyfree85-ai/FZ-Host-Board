const {test}=require('node:test'),assert=require('node:assert/strict'),{reset}=require('../scripts/daily-reset.cjs'),C=require('../dist/core.js');
const config={tables:[{id:'B2'}],formations:{}},now=Date.parse('2026-10-22T09:00:00Z');
test('daily worker only touches isolated live state and retries concurrent writes',async()=>{let writes=0;const paths=[];const result=await reset({now,fetcher:async(url,opt={})=>{paths.push(url);assert.ok(url.includes('/hostBoardNextV1/'));if(url.endsWith('/config.json'))return {ok:true,json:async()=>config};if(opt.method==='PUT'){assert.equal(opt.headers['if-match'],'"rev"');const next=JSON.parse(opt.body);assert.equal(next.day,C.dayAt(now));assert.equal(Object.keys(next.parties).length,0);writes++;return {ok:writes>1,status:writes===1?412:200};}return {ok:true,headers:{get:()=> '"rev"'},json:async()=>C.initial(config,now-86400000)};}});assert.equal(result.reset,true);assert.equal(writes,2);assert.equal(paths.filter(p=>p.endsWith('/config.json')).length,1);});
test('daily worker skips outside four AM without network',async()=>{assert.equal((await reset({now:now+7200000,fetcher:()=>{throw Error('Unexpected request');}})).skipped,'Outside daily reset hour');});
test('daily worker never replaces an already-current live day',async()=>{let writes=0;const result=await reset({now,fetcher:async(url,opt={})=>{if(opt.method)writes++;return {ok:true,headers:{get:()=> '"rev"'},json:async()=>url.endsWith('/config.json')?config:C.initial(config,now)};}});assert.equal(result.skipped,'Already reset');assert.equal(writes,0);});
test('archive failure preserves the outgoing Board, and a changed live ETag archives the additional event',async()=>{
 const old=C.initial(config,now-86400000);
 const event={day:old.day,at:now-86400000,sequence:1,changes:[{action:'SEATED',tables:['R2','R3']}]};
 old.tableHistory={first:event};
 const historyDays={'2026-10-08':{expired:event},'2026-10-09':{retained:event}};
 let failArchive=true,live=old,reads=0,liveWrites=0;
 const fetcher=async(url,opt={})=>{
  if(url.endsWith('/config.json'))return {ok:true,json:async()=>config};
  if(url.endsWith('?shallow=true'))return {ok:true,json:async()=>Object.fromEntries(Object.keys(historyDays).map(date=>[date,true]))};
  if(url.endsWith('/historyDays.json')){
   assert.equal(opt.method,'PATCH');for(const date of Object.keys(JSON.parse(opt.body)))delete historyDays[date];
   return {ok:true};
  }
  if(url.endsWith('/historyDays/'+old.day+'.json')){
   if(failArchive)return {ok:false};
   historyDays[old.day]={...historyDays[old.day],...JSON.parse(opt.body)};
   return {ok:true};
  }
  assert(url.endsWith('/live.json'));
  if(!opt.method){const tag=String(++reads);return {ok:true,headers:{get:()=>tag},json:async()=>structuredClone(live)};}
  if(++liveWrites===1){live.tableHistory.second={...event,sequence:2};return {ok:false,status:412};}
  assert.equal(opt.headers['if-match'],String(reads));live=JSON.parse(opt.body);
  return {ok:true};
 };
 await assert.rejects(reset({now,fetcher}),/archive failed/);
 assert.equal(liveWrites,0);assert.equal(live.day,old.day);
 failArchive=false;assert.equal((await reset({now,fetcher})).reset,true);
 assert.deepEqual(Object.keys(historyDays[old.day]),['first','second']);
 assert.equal(historyDays['2026-10-08'],undefined);
 assert.ok(historyDays['2026-10-09']);assert.equal(live.historyDays,undefined);
 assert.equal(live.day,C.dayAt(now));
});
