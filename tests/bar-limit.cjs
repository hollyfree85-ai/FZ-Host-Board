const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../dist/core.js'),P=require('../dist/party-recommendations.js'),Q=require('../dist/reservation-quota.js');
const at=Date.parse('2026-11-18T20:00:00Z');let seq=0;
function fixture(shift='PM',now=at){
 const form={'1':['L5','L6'],'2':['B2'],BAR:['H2','H3','H4','M1','M2','Bar 1']};
 const config={tables:Object.values(form).flat().map(id=>({id})),formations:{test:form,backup:{'1':['L5','L6','H4'],BAR:['H2','H3','M1','M2','Bar 1']}}};
 const state=C.initial(config,now);state.shifts[shift]={formation:'test',rows:Object.keys(form).map(section=>({id:section,section,server:'Server '+section,entries:[],barAuto:true})),assignments:Object.fromEntries(Object.entries(form).flatMap(([section,ids])=>ids.map(id=>[id,section])))};
 return {state,config,shift,now,people:6};
}
const command=(type,values={})=>({id:'bar_limit_'+(++seq),type,at,day:C.dayAt(at),shift:'PM',...values});
const operation=(f,type,values)=>C.reduce(f.state,command(type,{at:f.now,day:f.state.day,shift:f.shift,...values}),f.config);
const seat=(f,values={})=>operation(f,'SEAT',{table:'H2',rowId:'BAR',people:5,...values});
test('manual seating and ACCEPT cannot seat six in BAR, even with a different server selected',()=>{
 const f=fixture(),before=JSON.stringify(f.state);
 for(const rowId of ['BAR','1'])assert.throws(()=>seat(f,{people:6,rowId}),/BAR.*maximum of 5/);
 assert.equal(JSON.stringify(f.state),before);
 const seated=seat(f);assert.equal(C.partyFor(seated,'H2').people,5);
 assert.equal(C.partyFor(seat(f,{table:'L5',rowId:'1',people:6}),'L5').people,6);
 assert.throws(()=>seat(f,{table:'L5',rowId:'BAR',people:6}),/BAR.*maximum of 5/);
});
test('people edits, secondary links and moves enforce the destination BAR limit atomically',()=>{
 const f=fixture();f.state=seat(f);let before=JSON.stringify(f.state);
 assert.throws(()=>C.reduce(f.state,command('PEOPLE',{table:'H2',people:6}),f.config),/maximum of 5/);assert.equal(JSON.stringify(f.state),before);
 f.state=seat(f,{table:'L5',rowId:'1',people:6});before=JSON.stringify(f.state);
 for(const values of [{type:'MOVE',target:'H3',rowId:'1'},{type:'MOVE',target:'L5',rowId:'BAR'},{type:'SECONDARY',secondary:['H3']}])assert.throws(()=>C.reduce(f.state,command(values.type,{table:'L5',...values}),f.config),/maximum of 5/);
 assert.equal(JSON.stringify(f.state),before);
 const moved=C.reduce(f.state,command('MOVE',{table:'H2',target:'M1',rowId:'BAR'}),f.config);assert.equal(C.partyFor(moved,'M1').people,5);
});
test('active and overflow recommendations cap BAR tables at five while bar stools remain one seat',()=>{
 const f=fixture();const five=P.search({...f,people:5}).candidates.filter(c=>c.section==='BAR');assert(five.some(c=>c.tables[0]==='H2'));assert(five.every(c=>c.max<=5));
 for(const people of [6,10,20,34])assert(P.search({...f,people}).candidates.every(c=>!c.tables.some(id=>['H2','H3','H4','M1','M2','Bar 1'].includes(id))));
 const stool=P.search({...f,people:1}).candidates.find(c=>c.tables[0]==='Bar 1');assert.equal(stool.max,1);
 f.state.shifts.PM.rows.find(r=>r.id==='BAR').cut=true;
 assert(P.search(f).candidates.every(c=>!c.tables.includes('H2')&&!c.tables.includes('H4')));
});
test('overflow cards cannot send a six-person party to the BAR server',()=>{
 const f=fixture();delete f.state.shifts.PM.assignments.L6;
 const candidate=P.search(f).candidates.find(c=>c.inactive&&c.tables.join()==='L6');assert(candidate);assert(candidate.serverChoices.length);assert(!candidate.serverChoices.some(r=>r.rowId==='BAR'));
});
test('merged BAR and dining rows preserve dining capacity and Breaking Section overrides the template',()=>{
 const f=fixture(),board=f.state.shifts.PM;
 board.rows=board.rows.filter(r=>r.id!=='1');board.rows.find(r=>r.id==='BAR').section='1 / BAR';board.assignments.L5='BAR';board.assignments.L6='BAR';
 assert.equal(C.partyFor(seat(f,{table:'L5',people:6}),'L5').people,6);
 assert.throws(()=>seat(f,{table:'H2',people:6}),/maximum of 5/);
 assert(P.search(f).candidates.some(c=>c.tables.join()==='L5'));
 board.assignments.H2='2';assert.equal(C.partyFor(seat(f,{table:'H2',rowId:'2',people:6}),'H2').people,6);
 assert(P.search(f).candidates.some(c=>c.tables.join()==='H2'&&c.max===6));
});
test('existing oversized BAR records remain intact and can become READY without a confirmation gate',()=>{
 const f=fixture();f.state=seat(f);const p=C.partyFor(f.state,'H2');p.people=6;f.state.shifts.PM.rows.find(r=>r.id==='BAR').entries[0].people=6;
 const next=C.reduce(f.state,command('STATUS',{table:'H2',status:'ready'}),f.config);assert.equal(next.tables.H2.status,'ready');assert.equal(next.shifts.PM.rows.find(r=>r.id==='BAR').entries[0].people,6);
});
test('reservation intake accepts six guests with BAR-only staffing without seating them',()=>{
 const f=fixture();f.config.formations.test={BAR:['H2','H3','H4','M1','M2','Bar 1']};f.state.shifts.PM.assignments=Object.fromEntries(f.config.formations.test.BAR.map(id=>[id,'BAR']));
 const before=JSON.stringify(f.state);for(const date of ['2026-11-18','2026-11-19']){const result=Q.assess({config:f.config,live:f.state,date,time:'18:00',people:6,now:at});assert.equal(result.available,true);}assert.equal(JSON.stringify(f.state),before);assert.throws(()=>seat(f,{people:6}),/BAR.*maximum of 5/);
 f.config.formations.test['1']=['L5'];f.state.shifts.PM.assignments.L5='1';assert.equal(Q.assess({config:f.config,live:f.state,date:'2026-11-18',time:'18:00',people:6,now:at}).available,true);
});

test('the manual BAR party limit follows the selected shift and Chicago operating weekday',()=>{
 const monday=Date.parse('2026-11-16T18:00:00Z');
 for(let weekday=0;weekday<7;weekday++){
  for(const shift of ['AM','PM']){
   const f=fixture(shift,monday+weekday*86400000);
   const label=f.state.day+' '+shift;
   if(shift==='AM'&&weekday<5){
    const state=seat(f,{people:120});
    assert.equal(C.partyFor(state,'H2').people,120,label);
    assert.throws(()=>seat(f,{people:121}),/1–120/,label);
   }else{
    assert.equal(C.partyFor(seat(f),'H2').people,5,label);
    assert.throws(()=>seat(f,{people:6}),/BAR.*maximum of 5/,label);
   }
  }
 }
 const friday=fixture('AM',Date.parse('2026-11-21T09:59:00Z'));
 assert.equal(friday.state.day,'2026-11-20');
 assert.equal(C.partyFor(seat(friday,{people:6}),'H2').people,6);
 const saturday=fixture('AM',Date.parse('2026-11-21T10:00:00Z'));
 assert.equal(saturday.state.day,'2026-11-21');
 assert.throws(()=>seat(saturday,{people:6}),/BAR.*maximum of 5/);
 assert.throws(()=>seat(saturday,{people:6,day:friday.state.day}),err=>err.code==='DAY_CHANGED');
});

test('weekday AM BAR seating, edits, moves and restoration use the shift of the affected party',()=>{
 const f=fixture('AM');
 f.state.shifts.PM=C.copy(f.state.shifts.AM);
 f.state=seat(f,{people:6});
 f.state=operation(f,'PEOPLE',{shift:'PM',table:'H2',people:8});
 f.state=operation(f,'SECONDARY',{shift:'PM',table:'H2',secondary:['M1']});
 assert.equal(C.partyFor(f.state,'M1').people,8);
 f.state=operation(f,'MOVE',{table:'H2',target:'H3',rowId:'BAR',secondary:['M2']});
 const id=C.partyFor(f.state,'H3').id;
 assert.deepEqual(C.members(C.partyFor(f.state,'M2')),['H3','M2']);
 const before=C.copy(f.state);
 assert.throws(()=>operation(f,'MOVE',{shift:'PM',table:'H3',target:'H2',rowId:'BAR'}),/BAR.*maximum of 5/);
 assert.deepEqual(f.state,before);
 f.state=operation(f,'STATUS',{table:'H3',status:'ready'});
 f.state=operation(f,'RESTORE_READY',{entryId:id,rowId:'BAR'});
 assert.equal(C.partyFor(f.state,'M2').people,8);
 f.state=operation(f,'DELETE',{id:'deleteWeekdayBar',table:'H3'});
 f.state=operation(f,'UNDO',{shift:'PM',undoId:'deleteWeekdayBar'});
 assert.equal(C.partyFor(f.state,'M2').shift,'AM');
 assert.equal(C.partyFor(f.state,'M2').people,8);
});

test('weekday AM recommendations lift the BAR cap for active and overflow tables but keep physical capacity',()=>{
 const f=fixture('AM');
 const candidates=people=>P.search({...f,people}).candidates;
 const booth=candidates(6).find(c=>c.tables.join()==='H2'&&c.rowId==='BAR');
 assert.equal(booth?.max,6);
 assert.ok(!candidates(7).some(c=>c.tables.join()==='H2'));
 const merged=candidates(10).find(c=>c.tables.join('+')==='M1+M2'&&c.rowId==='BAR');
 assert.equal(merged?.max,10);
 assert.equal(candidates(1).find(c=>c.tables.join()==='Bar 1')?.max,1);
 assert.ok(!candidates(2).some(c=>c.tables.includes('Bar 1')));
 delete f.state.shifts.AM.assignments.H2;
 const overflow=candidates(6).find(c=>c.inactive&&c.tables.join()==='H2');
 assert.ok(overflow?.serverChoices.some(c=>c.rowId==='BAR'));
});
