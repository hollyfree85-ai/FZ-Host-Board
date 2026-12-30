const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../dist/core.js');
const config={tables:require('../dist/seed-tables.json'),formations:require('../dist/seed-formations.json'),sectionRules:require('../dist/seed-section-rules.json'),servers:['Emily','Ashley','Brandi','Bartender','Other']};
const at=Date.parse('2026-12-30T17:30:00Z');
function fixture(){
 let state=C.initial(config,at),seq=0;
 const command=(type,v={})=>({type,id:'multi'+(++seq),at:at+seq,day:C.dayAt(at),shift:'AM',...v});
 const send=(type,v)=>state=C.reduce(state,command(type,v),config);
 const board=()=>state.shifts.AM;
 const row=name=>board().rows.find(r=>r.server===name);
 send('SETUP',{formation:'2 SERVER - 2',servers:{'2':'Emily','4':'Ashley','BAR':'Bartender'}});
 return{send,board,row,state:()=>state,command};
}
const groups=()=>[{section:'3',tables:['F2','F3','E2']},{section:'5',tables:['R1','R7','F6']}];
function add(f,sections=groups()){return f.send('ADD_SECTION',{formation:'2 SERVER - 2',server:'Brandi',sections});}
function seat(f,server,table){const r=f.row(server),state=f.state(),confirmedRiskIds=C.risk(state,'AM',r.id,at+60000).map(x=>x.id);return f.send('SEAT',{rowId:r.id,table,people:2,secondary:[],confirmedRiskIds});}

test('Add Section creates one arriving row, distinct table groups, same formation and intact existing rows',()=>{
 const f=fixture();seat(f,'Emily','A1');seat(f,'Ashley','L1');
 const original=C.copy(f.state()),arrival=original.revision+1;
 add(f);
 const b=f.board(),r=f.row('Brandi');
 assert.equal(b.formation,'2 SERVER - 2');
 assert.deepEqual(b.rows.slice(0,3),original.shifts.AM.rows);
 assert.equal(b.rows.length,4);
 assert.equal(r.section,'3 / 5');
 assert.equal(r.arrivalOrder,arrival);
 assert.deepEqual(r.entries,[]);
 assert.equal(C.rotationTurns(r),0);
 assert.equal(C.nextBoardRow(b).id,r.id);
 assert.deepEqual(b.addedSections,{'3':['F2','F3','E2'],'5':['R1','R7','F6']});
 for(const g of groups())for(const id of g.tables){
  assert.equal(b.assignments[id],r.id);
  assert.equal(C.sectionFor(b,config,id,r),g.section);
 }
 for(const id of ['E1','F1'])assert.equal(b.assignments[id],r.id);
 assert.deepEqual(f.state().parties,original.parties);
 assert.deepEqual(f.state().tables,original.tables);
 assert.deepEqual(f.state().shifts.PM,original.shifts.PM);
 assert.equal(C.suggestTwoServerFormation(b,config),null);
});

test('After explicit cut, preset recommendation is read-only and explicit FORMATION save keeps all party and rotation rows',()=>{
 const f=fixture();seat(f,'Emily','A1');seat(f,'Ashley','L1');add(f);seat(f,'Brandi','F6');
 f.send('SKIP',{rowId:f.row('Brandi').id,count:2});
 f.send('CUT',{rowId:f.row('Ashley').id,cut:true});
 const snapshot=C.copy(f.state());
 const suggestion=C.suggestTwoServerFormation(f.board(),config);
 assert.deepEqual(suggestion,{formation:'2 SERVER',servers:{'2-4':'Emily','3-5':'Brandi',BAR:'Bartender'}});
 assert.deepEqual(f.state(),snapshot);
 f.send('FORMATION',{...suggestion,expectedRows:f.board().rows.map(r=>[r.id,r.server,r.section,r.cut]),cutTimes:[]});
 const b=f.board();
 assert.equal(b.formation,'2 SERVER');
 assert.equal(b.addedSections,undefined);
 assert.equal(f.row('Emily').section,'2-4');
 assert.equal(f.row('Brandi').section,'3-5');
 assert.equal(f.row('Ashley').cut,true);
 assert.equal(f.row('Bartender').section,'BAR');
 assert.deepEqual(f.state().parties,snapshot.parties);
 assert.deepEqual(f.state().tables,snapshot.tables);
 assert.deepEqual(f.state().shifts.PM,snapshot.shifts.PM);
 for(const old of snapshot.shifts.AM.rows){
  const actual=f.row(old.server);
  assert.equal(actual.id,old.id);
  assert.deepEqual(actual.entries,old.entries);
 }
 assert.equal(b.assignments.L1,f.row('Emily').id);
 assert.equal(C.partyFor(f.state(),'L1').rowId,f.row('Ashley').id);
 assert.equal(b.assignments.R7,f.row('Brandi').id);
 assert.equal(C.suggestTwoServerFormation(b,config),null);
});

test('multi-section validation rejects any invalid group atomically and retains the old single-section path',()=>{
 const f=fixture(),base=()=>({formation:'2 SERVER - 2',server:'Brandi'});
 const cases=[
  [{...base(),sections:[]},/valid sections/i],
  [{...base(),sections:[null]},/valid sections/i],
  [{...base(),sections:[{section:'3',tables:[]},{section:'5',tables:['R1']}]},/available tables/i],
  [{...base(),sections:[{section:'3',tables:['F2']},{section:'3',tables:['R1']}]},/section.*unavailable/i],
  [{...base(),sections:[{section:'3',tables:['F2']},{section:'5',tables:['F2']}]},/available tables/i],
  [{...base(),sections:[{section:'3',tables:['F2']},{section:'4',tables:['R1']}]},/section.*unavailable/i],
  [{...base(),sections:[{section:'3',tables:['A1']}]},/available tables/i],
  [{...base(),sections:[{section:'BAR',tables:['F2']}]},/section.*unavailable/i],
  [{...base(),sections:[{section:'3',tables:['E1']}]},/available tables/i],
  [{...base(),server:'Emily',sections:groups()},/active section/i],
  [{...base(),formation:'2 SERVER',sections:groups()},/formation changed/i],
  [{...base(),sections:groups(),section:'3',tables:['F2']},/valid sections/i],
 ];
 for(const [v,error]of cases){const before=C.copy(f.state());assert.throws(()=>f.send('ADD_SECTION',v),error);assert.deepEqual(f.state(),before);}
 f.send('ADD_SECTION',{...base(),section:'3',tables:['F2','F3']});
 const before=C.copy(f.state());
 assert.throws(()=>add(f,[{section:'5',tables:['R1']}]),/active section/i);
 assert.deepEqual(f.state(),before);
 assert.equal(f.row('Brandi').section,'3');
 assert.deepEqual(f.board().addedSections,{'3':['F2','F3']});
 const stale=f.command('ADD_SECTION',{...base(),server:'Other',sections:groups()});
 assert.throws(()=>C.reduce(f.state(),stale,config),/section.*unavailable/i);
 assert.deepEqual(f.state(),before);
});

test('recommendation refuses unsafe or ambiguous cases; accepts existing 4 SERVER with exact combined and BAR ownership',()=>{
 const f=fixture();add(f);f.send('CUT',{rowId:f.row('Ashley').id,cut:true});
 const valid=C.copy(f.board()),expect={formation:'2 SERVER',servers:{'2-4':'Emily','3-5':'Brandi',BAR:'Bartender'}};
 assert.deepEqual(C.suggestTwoServerFormation(valid,config),expect);
 for(const name of ['2 SERVER - 1','4 SERVER']){
  const b=C.copy(valid);b.formation=name;assert.deepEqual(C.suggestTwoServerFormation(b,config),expect);
 }
 const variations=[
  b=>b.formation='3 SERVER',
  b=>b.rows.find(r=>r.server==='Ashley').cut=false,
  b=>b.rows.find(r=>r.server==='Ashley').section='BAR',
  b=>b.rows.find(r=>r.server==='Ashley').section='4 / BAR',
  b=>b.rows.find(r=>r.server==='Ashley').section='6',
  b=>b.rows.find(r=>r.server==='Emily').section='2 / BAR',
  b=>b.rows.find(r=>r.server==='Brandi').section='3 / 6',
  b=>b.rows.find(r=>r.server==='Brandi').section='3 / 3',
  b=>b.rows.find(r=>r.server==='Brandi').section='',
  b=>b.rows.find(r=>r.server==='Brandi').section='4',
  b=>b.rows.find(r=>r.server==='Brandi').server='Emily',
  b=>b.rows.push({server:'Other',section:'BAR',cut:false}),
  b=>b.rows.push({server:'Other',section:'6',cut:false}),
  b=>b.rows.find(r=>r.server==='Brandi').cut=true,
 ];
 for(const mutate of variations){const b=C.copy(valid);mutate(b);assert.equal(C.suggestTwoServerFormation(b,config),null);}
 const withoutBar=C.copy(valid);withoutBar.rows.find(r=>r.server==='Bartender').cut=true;
 assert.deepEqual(C.suggestTwoServerFormation(withoutBar,config),{...expect,servers:{...expect.servers,BAR:''}});
 const missingTemplate={...config,formations:{...config.formations}};delete missingTemplate.formations['2 SERVER'];
 assert.equal(C.suggestTwoServerFormation(valid,missingTemplate),null);
});

test('multi-section with more than two sections remains one row and BAR PM auto-SKIP still works unchanged',()=>{
 const f=fixture();
 f.send('SETUP',{shift:'PM',formation:'2 SERVER - 2',servers:{'2':'Emily','4':'Ashley','BAR':'Bartender'}});
 const pmRow=()=>f.state().shifts.PM.rows.find(r=>r.server==='Bartender');
 f.send('SEAT',{shift:'PM',rowId:pmRow().id,table:'Bar 1',people:2,secondary:[]});
 f.send('SEAT',{shift:'PM',rowId:pmRow().id,table:'A1',people:2,secondary:[],confirmedRiskIds:C.risk(f.state(),'PM',pmRow().id,at+60000).map(x=>x.id)});
 assert.deepEqual(pmRow().entries.map(e=>e.kind),['party','party','auto']);
 const pm=C.copy(f.state().shifts.PM);
 add(f,[...groups(),{section:'6',tables:['C1','C2']}]);
 assert.equal(f.row('Brandi').section,'3 / 5 / 6');
 assert.equal(f.board().assignments.C1,f.row('Brandi').id);
 f.send('CUT',{rowId:f.row('Ashley').id,cut:true});
 assert.equal(C.suggestTwoServerFormation(f.board(),config),null);
 assert.deepEqual(f.state().shifts.PM,pm);
});
