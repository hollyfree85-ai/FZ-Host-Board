const {test}=require('node:test'),assert=require('node:assert/strict'),C=require('../dist/core.js');
const config={tables:['A1','A2','A3','A4','B2','B3'].map(id=>({id}))},at=Date.parse('2026-11-16T18:00:00Z');
function fixture(){let s=C.initial(config,at),seq=0;for(const shift of ['AM','PM'])s.shifts[shift]={formation:'test',assignments:{},rows:[{id:'angela',server:'Angela Grizzad',section:'2',entries:[],cut:false},{id:'alaina',server:'Alaina Montalvo',section:'3',entries:[],cut:false}]};return {get state(){return s;},run(type,values={}){const cmd={id:'event_'+(++seq),type,day:s.day,at:at+seq*1000,shift:'PM',...values};s=C.reduce(s,cmd,config,cmd.at);return cmd;},set(v){s=v;}};}
const history=f=>C.tableHistoryRows(f.state,'',at+100000);
const seat=(f,values={})=>f.run('SEAT',{table:'A4',rowId:'angela',people:2,secondary:[],...values});
test('seating records original time, people, server and all joined tables atomically',()=>{const f=fixture(),cmd=seat(f,{secondary:['B2'],people:4}),e=history(f)[0];assert.equal(e.action,'SEATED');assert.equal(e.at,cmd.at);assert.equal(e.to.seatedAt,cmd.at);assert.equal(e.to.server,'Angela Grizzad');assert.equal(e.to.people,4);assert.deepEqual(e.tables,['A4','B2']);assert.equal(C.tableHistoryRows(f.state,'B2',at).length,1);assert.equal(C.tableHistoryRows(f.state,'A1',at).length,0);});
test('move and server change preserve both ends, guest changes, links, and original seating',()=>{const f=fixture(),seated=seat(f);f.run('MOVE',{table:'A4',target:'A3',rowId:'alaina',secondary:['B2']});f.run('PEOPLE',{table:'A3',people:5});f.run('SECONDARY',{table:'A3',secondary:['B3']});const rows=history(f),move=rows.find(e=>e.action==='MOVED');assert.equal(move.from.primary,'A4');assert.equal(move.to.primary,'A3');assert.equal(move.from.server,'Angela Grizzad');assert.equal(move.to.server,'Alaina Montalvo');assert.equal(move.to.seatedAt,seated.at);assert.equal(rows.find(e=>e.action==='PEOPLE_CHANGED').from.people,2);assert.equal(rows.find(e=>e.action==='PEOPLE_CHANGED').to.people,5);assert(C.tableHistoryRows(f.state,'A4',at).some(e=>e.action==='MOVED'));assert(C.tableHistoryRows(f.state,'A3',at).some(e=>e.action==='MOVED'));assert(C.tableHistoryRows(f.state,'B2',at).some(e=>e.action==='TABLES_CHANGED'));assert(C.tableHistoryRows(f.state,'B3',at).some(e=>e.action==='TABLES_CHANGED'));});
test('Ready and Reserved produce no events and never erase seating records',()=>{const f=fixture();seat(f);const old=JSON.stringify(f.state.tableHistory);f.run('STATUS',{table:'A4',status:'ready'});f.run('TABLE_HOLD',{table:'A4',reserved:true});f.run('TABLE_HOLD',{table:'A4',reserved:false});f.run('STATUS',{table:'A1',status:'ready'});assert.equal(JSON.stringify(f.state.tableHistory),old);});
test('Clean records the seated party, not an empty table status',()=>{const f=fixture();seat(f,{secondary:['B2']});f.run('STATUS',{table:'B2',status:'cleaning'});assert.equal(history(f)[0].action,'CLEANING');assert.deepEqual(history(f)[0].tables,['A4','B2']);const count=history(f).length;f.run('STATUS',{table:'A1',status:'cleaning'});assert.equal(history(f).length,count);});
test('delete, Undo and wrong Ready restoration append without deleting earlier activity',()=>{const f=fixture(),original=seat(f),del=f.run('DELETE',{table:'A4'});f.run('UNDO',{undoId:del.id});f.run('STATUS',{table:'A4',status:'ready'});f.run('RESTORE_READY',{rowId:'angela',entryId:original.id});assert.deepEqual(history(f).map(e=>e.action),['RESTORED','RESTORED','DELETED','SEATED']);assert.equal(history(f)[0].to.seatedAt,original.at);});
test('Board-only Undo logs only its restored entry, excluding unrelated closed parties',()=>{const f=fixture(),one=seat(f);f.run('STATUS',{table:'A4',status:'ready'});seat(f,{table:'A1',rowId:'alaina'});f.run('STATUS',{table:'A1',status:'ready'});const del=f.run('CLEAR_ENTRY',{rowId:'angela',entryId:one.id,partyVersion:null});assert.equal(history(f)[0].action,'DELETED');f.run('UNDO',{undoId:del.id});const restored=history(f).filter(e=>e.action==='RESTORED');assert.equal(restored.length,1);assert.equal(restored[0].partyId,one.id);assert.equal(Object.keys(f.state.parties).length,0);});
test('no-op party edits and row section changes do not inflate history',()=>{const f=fixture();seat(f);f.run('PEOPLE',{table:'A4',people:2});f.run('SECONDARY',{table:'A4',secondary:[]});f.run('MOVE',{table:'A4',target:'A4',rowId:'angela',secondary:[]});f.run('ROW_EDIT',{rowId:'angela',section:'4'});assert.equal(history(f).length,1);f.run('ROW_EDIT',{rowId:'angela',server:'Angela Updated'});assert.equal(history(f)[0].action,'SERVER_CHANGED');assert.equal(history(f)[1].to.server,'Angela Grizzad');});
test('Clear Shift and Clear preserve today’s history; 4 AM reset discards it',()=>{const f=fixture();seat(f);seat(f,{shift:'AM',table:'A1'});f.run('CLEAR_SHIFT',{shift:'PM'});assert.equal(history(f).length,3);assert(f.state.parties[Object.keys(f.state.parties)[0]].shift==='AM');f.run('CLEAR');assert.equal(history(f).length,4);const next=Date.parse('2026-11-17T10:00:00Z');f.run('DAILY_RESET',{at:next});assert.deepEqual(f.state.tableHistory,{});assert.deepEqual(C.tableHistoryRows(f.state,'',next),[]);});
test('history stays hidden outside its operational day, including stale offline state',()=>{const f=fixture();seat(f);assert.equal(C.tableHistoryRows(f.state,'',Date.parse('2026-11-17T09:59:00Z')).length,1);assert.equal(C.tableHistoryRows(f.state,'',Date.parse('2026-11-17T10:00:00Z')).length,0);assert.equal(C.tableHistoryRows(f.state,'',Date.parse('2026-11-15T18:00:00Z')).length,0);});
test('retries are idempotent even after the short command receipt list is pruned',()=>{const f=fixture(),cmd=seat(f);const saved=JSON.stringify(f.state.tableHistory);f.set({...f.state,receipts:{}});f.set(C.reduce(f.state,cmd,config,cmd.at+200000));assert.equal(JSON.stringify(f.state.tableHistory),saved);assert.equal(Object.keys(f.state.parties).length,1);});
test('rejected or stale move cannot leave an audit event or alter the original state',()=>{const f=fixture();seat(f);seat(f,{table:'A3',rowId:'alaina'});const before=JSON.stringify(f.state);assert.throws(()=>f.run('MOVE',{table:'A4',target:'A3',rowId:'angela',secondary:[]}));assert.equal(JSON.stringify(f.state),before);assert.throws(()=>f.run('PEOPLE',{table:'A4',people:4,partyVersion:99}));assert.equal(JSON.stringify(f.state),before);});
test('existing states start recording new events without inventing earlier seating times',()=>{const f=fixture();seat(f);const old=f.state;delete old.tableHistory;f.set(old);f.run('PEOPLE',{table:'A4',people:3});assert.deepEqual(history(f).map(e=>e.action),['PEOPLE_CHANGED']);assert.equal(history(f)[0].from.people,2);});
test('shift correction records party ownership moving to the other shift',()=>{const f=fixture();seat(f);f.state.shifts.AM={formation:'',rows:[],assignments:{}};f.run('CORRECT');const e=history(f)[0];assert.equal(e.action,'SHIFT_CHANGED');assert.equal(e.from.shift,'PM');assert.equal(e.to.shift,'AM');});

test('same-timestamp events retain commit order after Firebase key sorting',()=>{const f=fixture();seat(f,{id:'z-seat',at});f.run('MOVE',{id:'a-move',at,table:'A4',target:'A3',rowId:'angela',secondary:[]});f.set({...f.state,tableHistory:Object.fromEntries(Object.entries(f.state.tableHistory).sort(([a],[b])=>a.localeCompare(b)))});assert.deepEqual(history(f).map(e=>e.action),['MOVED','SEATED']);});

test('a linked-table party and subsequent edit retain their distinct event times after the 4 AM rollover',()=>{
 const f=fixture(),original=seat(f,{table:'A4'}),edit=f.run('SECONDARY',{table:'A4',secondary:['B2']});
 const next=Date.parse('2026-11-17T10:00:00Z');
 const archived=C.resetBoardDay({live:f.state,config},{id:'roll',type:'DAILY_RESET',at:next},next);f.set(archived.live);
 assert.deepEqual(C.tableHistoryRows(f.state,'B2',next),[]);
 const rows=C.historyRows({...f.state,historyDays:archived.historyDays},'B2',next);
 assert.equal(rows.length,1);
 assert.equal(rows[0].day,'2026-11-16');
 assert.equal(rows[0].at,edit.at); assert.equal(rows[0].to.seatedAt,original.at);
 assert.deepEqual(rows[0].to.secondary,['B2']);
 assert.deepEqual(C.historyRows({...f.state,historyDays:archived.historyDays},'A4',next).map(r=>r.action),['TABLES_CHANGED','SEATED']);
 f.run('CLEAR',{at:next+1});
 assert.equal(C.historyRows({...f.state,historyDays:archived.historyDays},'B2',next).length,1);
});

test('retention is fourteen Chicago operating dates including today, even across DST and skipped reset days',()=>{
 const now=Date.parse('2026-11-02T10:00:00Z');
 assert.equal(C.historyDayCount,14);
 assert.equal(C.historyStart(now),'2026-10-20');
 assert.equal(C.historyStart(now-1),'2026-10-19');
 const config={tables:[]},old=C.initial(config,Date.parse('2026-10-19T18:00:00Z'));
 const makeLog=day=>({log:{day,at:Date.parse(day+'T18:00:00Z'),sequence:1,changes:[{action:'SEATED',tables:['R2','R3']}]}});
 old.tableHistory=makeLog(old.day);const historyDays={'2026-10-18':makeLog('2026-10-18')};
 assert.equal(C.historyRows(old,'R3',now-1).length,1);
 const reset=(s)=>C.resetBoardDay({config,live:s,historyDays},{id:'newDay',type:'DAILY_RESET',at:now,day:s.day},now);
 assert.deepEqual(reset(old).historyDays,{});
 old.day='2026-10-20';old.tableHistory=makeLog(old.day);
 const s=reset(old);assert.deepEqual(Object.keys(s.historyDays),['2026-10-20']);
 assert.equal(C.historyRows({...s.live,historyDays:s.historyDays},'R3',now).length,1);
 assert.deepEqual(C.historyRows({...s.live,historyDays:s.historyDays},'R3',now+86400000),[]);
});

test('when day fifteen begins only the oldest of the fourteen operating dates expires',()=>{
 const first=Date.parse('2026-11-01T19:00:00Z'),oneDay=86400000;
 let board={config,live:C.initial(config,first)};
 const dates=[];
 for(let index=0;index<15;index++){
  const now=first+index*oneDay,day=C.dayAt(now);
  if(index)board=C.resetBoardDay(board,{id:'reset_'+day,type:'DAILY_RESET',at:now},now);
  board.live.tableHistory={['seat_'+day]:{day,at:now,changes:[{action:'SEATED',tables:['R2','R3']}]}};
  dates.push(day);
  const rows=C.historyRows({...board.live,historyDays:board.historyDays},'R3',now);
  assert.deepEqual(rows.map(row=>row.day),dates.slice(-14).reverse());
 }
 assert.deepEqual(Object.keys(board.historyDays).sort(),dates.slice(1,-1));
});

test('history row IDs are stable across filters and unrelated guest records are never archived',()=>{
 const f=fixture();seat(f);seat(f,{table:'A1'});f.run('CLEAR_SHIFT',{shift:'PM'});
 const events=C.historyRows(f.state,'',at+100000);
 assert.equal(C.historyRows(f.state,'A1',at+100000)[0].id,events.find(r=>r.action==='SHIFT_CLEARED'&&r.tables.includes('A1')).id);
 f.state.waiting={a:{name:'PRIVATE GUEST',phone:'PRIVATE NUMBER'}};
 const next=at+86400000;const archived=C.resetBoardDay({live:f.state,config},{id:'daily',type:'DAILY_RESET',at:next},next);
 assert.doesNotMatch(JSON.stringify(archived.historyDays),/PRIVATE/);
 assert.equal(archived.live.historyDays,undefined);
});
