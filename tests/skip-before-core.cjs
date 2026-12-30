const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../dist/core.js');
const config={
 tables:['F6','R7','F5','R6','A1','A2','Bar 1','Bar 2'].map(id=>({id})),
 formations:{test:{'2':['A1','A2'],'3':['F6','R7','F5','R6'],BAR:['Bar 1','Bar 2']}},
 servers:['Emily','Brandi','Angela']
};
const start=Date.parse('2026-12-30T18:00:00Z');
let sequence=0;
function command(type,values={}){
 return {type,id:'skip_before_test_'+(++sequence),at:start+sequence*1000,day:C.dayAt(start),shift:'AM',...values};
}
function apply(s,type,values){return C.reduce(s,command(type,values),config);}
function setup(shift='AM'){
 const s=C.initial(config,start);
 s.shifts[shift]={formation:'test',rows:[
  {id:'emily',server:'Emily',section:'2',cut:false,barAuto:true,entries:[]},
  {id:'brandi',server:'Brandi',section:'3',cut:false,barAuto:true,entries:[]},
  {id:'bar',server:'Angela',section:'BAR',cut:false,barAuto:true,entries:[]}
 ],assignments:{A1:'emily',A2:'emily',F6:'brandi',R7:'brandi',F5:'brandi',R6:'brandi','Bar 1':'bar','Bar 2':'bar'}};
 return s;
}
const row=(s,id='brandi',shift='AM')=>C.rowOf(s,shift,id);
const signature=r=>r.entries.map(e=>[e.id,e.kind,e.primary||'',e.people||0]);
function correction(s,values={}){
 const target=row(s,values.rowId||'brandi',values.shift||'AM');
 return command('SKIP_BEFORE',{
  rowId:target.id,beforeEntryId:target.entries.find(e=>e.kind==='party')?.id,
  expectedEntries:signature(target),expectedServer:target.server,expectedSection:target.section,...values
 });
}
function exactCase(){
 let s=setup();
 s=apply(s,'SEAT',{rowId:'emily',table:'A1',people:2});
 s=apply(s,'SKIP',{rowId:'brandi',count:2});
 s=apply(s,'SEAT',{rowId:'brandi',table:'F6',people:2});
 s=apply(s,'SEAT',{rowId:'brandi',table:'R7',people:6,secondary:['R6']});
 s=apply(s,'SKIP',{rowId:'brandi',count:2});
 return s;
}
function rejectAtomically(s,values,pattern){
 const before=JSON.stringify(s),cmd=correction(s,values);
 assert.throws(()=>C.reduce(s,cmd,config),pattern);
 assert.equal(JSON.stringify(s),before);
}

test('moves Brandi’s two late manual SKIPs before F6 without adding turns or touching any actual party',()=>{
 const s=exactCase(),before=C.copy(s),entries=row(s).entries;
 const trailing=entries.slice(-2);
 // Supply them out of order; retain the order originally shown on the Board.
 const cmd=correction(s,{moveEntryIds:trailing.map(e=>e.id).reverse()});
 const n=C.reduce(s,cmd,config);
 assert.deepEqual(row(n).entries,[...entries.slice(0,2),...trailing,...entries.slice(2,4)]);
 assert.equal(C.slots(row(n)),7);
 assert.equal(C.rotationTurns(row(n)),C.rotationTurns(row(s)));
 assert.equal(C.boardTableCount(row(n)),2);
 assert.deepEqual(n.parties,s.parties);
 assert.deepEqual(n.tables,s.tables);
 assert.deepEqual(n.tableHistory,s.tableHistory);
 assert.deepEqual(n.undo,s.undo);
 assert.deepEqual(n.serverScreen,s.serverScreen);
 assert.deepEqual(n.tvMessagePins,s.tvMessagePins);
 assert.deepEqual(n.shifts.AM.deferredTurns,s.shifts.AM.deferredTurns);
 assert.deepEqual(n.shifts.AM.assignments,s.shifts.AM.assignments);
 assert.deepEqual(row(n,'emily'),row(s,'emily'));
 assert.deepEqual(n.shifts.PM,s.shifts.PM);
 assert.deepEqual(s,before);
 assert.equal(C.partyFor(n,'R7').id,C.partyFor(n,'R6').id);
 assert.deepEqual(C.reduce(n,cmd,config),n,'same receipt is idempotent');
});

test('adds historical manual SKIPs directly before the whole selected party without creating a current deferred turn',()=>{
 let s=setup();
 s=apply(s,'SEAT',{rowId:'brandi',table:'F6',people:2});
 s=apply(s,'SEAT',{rowId:'brandi',table:'R7',people:6,secondary:['R6']});
 // A normal SKIP now would defer a recently seated server. A past correction must not.
 const previous=row(s).entries;
 const cmd=correction(s,{beforeEntryId:previous[1].id,count:2});
 const n=C.reduce(s,cmd,config);
 assert.deepEqual(row(n).entries,[previous[0],{id:cmd.id,kind:'manual',at:cmd.at},{id:cmd.id+'_1',kind:'manual',at:cmd.at},previous[1]]);
 assert.equal(C.slots(row(n)),5,'R7 still occupies two continuation turns');
 assert.deepEqual(n.shifts.AM.deferredTurns,s.shifts.AM.deferredTurns);
 assert.deepEqual(n.parties,s.parties);
 assert.deepEqual(n.tables,s.tables);
 assert.deepEqual(n.tableHistory,s.tableHistory);
 let old=C.reduce(n,command('SKIP',{rowId:'brandi',count:1}),config);
 assert.notDeepEqual(old.shifts.AM.deferredTurns,n.shifts.AM.deferredTurns,'normal current skip still works');
 assert.equal(row(old).entries.at(-1).kind,'manual');
});

test('targets a specific historical party ID even if the same table was used again',()=>{
 let s=setup();
 s=apply(s,'SEAT',{rowId:'brandi',table:'F6',people:2});
 const prior=row(s).entries[0];
 s=apply(s,'STATUS',{table:'F6',status:'ready'});
 s=apply(s,'SEAT',{rowId:'brandi',table:'R7',people:2});
 s=apply(s,'SEAT',{rowId:'brandi',table:'F6',people:2});
 const [first,middle,current]=row(s).entries;
 const c=correction(s,{beforeEntryId:current.id,count:1});
 const n=C.reduce(s,c,config);
 assert.deepEqual(row(n).entries.map(e=>e.id),[first.id,middle.id,c.id,current.id]);
 assert.equal(first.id,prior.id);
 assert.equal(C.partyFor(n,'F6').id,current.id);
 assert.deepEqual(n.parties,s.parties);
});

test('rejects stale Board snapshots after another tablet appends or edits party turns',()=>{
 const s=exactCase();
 const cmd=correction(s,{count:1});
 for(const changed of [
  apply(s,'SKIP',{rowId:'brandi',count:1}),
  apply(s,'PEOPLE',{table:'F6',people:4}),
  apply(s,'ROW_EDIT',{rowId:'brandi',server:'Different employee'}),
  apply(s,'ROW_EDIT',{rowId:'brandi',section:'5'})
 ]){
  const before=JSON.stringify(changed);
  assert.throws(()=>C.reduce(changed,cmd,config),/changed on another device/);
  assert.equal(JSON.stringify(changed),before);
 }
});

test('rejects invalid cut row, target, modes, count and move IDs without changing input',()=>{
 const s=exactCase(),entries=row(s).entries;
 const after=entries.at(-1).id,prior=entries[0].id,party=entries[3].id;
 for(const bad of [0,-1,61,1.5,'2',null])rejectAtomically(s,{count:bad},/1–60/);
 for(const bad of [[],null,[after,after],[5],['missing'],[prior],[party],[after,prior],[row(s,'emily').entries[0].id]])
  rejectAtomically(s,{moveEntryIds:bad},/manual SKIP/);
 rejectAtomically(s,{count:1,moveEntryIds:[after]},/whether to add or move/);
 rejectAtomically(s,{},/whether to add or move/);
 rejectAtomically(s,{count:1,beforeEntryId:prior},/selected table entry/);
 rejectAtomically(s,{count:1,beforeEntryId:'missing'},/selected table entry/);
 rejectAtomically(s,{count:1,beforeEntryId:row(s,'emily').entries[0].id},/selected table entry/);
 rejectAtomically(s,{count:1,expectedEntries:null},/changed on another device/);
 const cut=apply(s,'CUT',{rowId:'brandi',cut:true});
 rejectAtomically(cut,{count:1},/CUT/);
});

test('enforces the 60-slot limit for new SKIPs but allows moving existing SKIPs on a full row',()=>{
 let s=setup();
 s=apply(s,'SKIP',{rowId:'brandi',count:58});
 s=apply(s,'SEAT',{rowId:'brandi',table:'F6',people:2});
 s=apply(s,'SKIP',{rowId:'brandi',count:1});
 assert.equal(C.slots(row(s)),60);
 rejectAtomically(s,{count:1},/remaining Board slots/);
 const last=row(s).entries.at(-1);
 const n=C.reduce(s,correction(s,{moveEntryIds:[last.id]}),config);
 assert.equal(C.slots(row(n)),60);
 assert.equal(row(n).entries.at(-2).id,last.id);
 assert.equal(row(n).entries.at(-1).primary,'F6');
});

test('SKIP BEFORE rejects all BAR rows and leaves normal BAR manual/automatic SKIPs unchanged',()=>{
 let s=setup('PM');
 for(const table of ['Bar 1','Bar 2']){
  s=apply(s,'SEAT',{rowId:'bar',table,people:2,shift:'PM'});
 }
 s=apply(s,'SKIP',{rowId:'bar',count:1,shift:'PM'});
 const [a,b,automatic,manual]=row(s,'bar','PM').entries;
 assert.equal(automatic.kind,'auto');
 for(const mode of [{count:1},{moveEntryIds:[manual.id]},{moveEntryIds:[automatic.id]}])
  rejectAtomically(s,{rowId:'bar',shift:'PM',...mode},/BAR AUTO SKIP is unchanged/);
 const combined=apply(s,'ROW_EDIT',{rowId:'bar',section:'3 / BAR',shift:'PM'});
 rejectAtomically(combined,{rowId:'bar',shift:'PM',count:1},/BAR AUTO SKIP is unchanged/);
 let am=setup('AM');
 am=apply(am,'SEAT',{rowId:'bar',table:'Bar 1',people:2});
 rejectAtomically(am,{rowId:'bar',count:1},/BAR AUTO SKIP is unchanged/);
 const withoutManual=apply(s,'SKIP',{rowId:'bar',entryId:manual.id,shift:'PM'});
 assert.deepEqual(row(withoutManual,'bar','PM').entries,[a,b,automatic]);
 const added=apply(withoutManual,'SKIP',{rowId:'bar',count:1,shift:'PM'});
 assert.deepEqual(row(added,'bar','PM').entries.slice(0,3),[a,b,automatic]);
 assert.equal(row(added,'bar','PM').entries.at(-1).kind,'manual');
 assert.equal(C.slots(row(added,'bar','PM')),4);
 assert.deepEqual(added.parties,s.parties);
});

test('retains pending Delete/Undo records and original SKIP removal behavior',()=>{
 let s=exactCase();
 s=apply(s,'SEAT',{rowId:'brandi',table:'F5',people:2,confirmedRiskIds:[C.partyFor(s,'R7').id]});
 s=apply(s,'DELETE',{table:'F5'});
 const before=C.copy(s.undo),moving=row(s).entries.at(-1);
 s=C.reduce(s,correction(s,{moveEntryIds:[moving.id]}),config);
 assert.deepEqual(s.undo,before);
 s=apply(s,'UNDO',{undoId:Object.keys(before)[0]});
 assert.equal(C.partyFor(s,'F5').primary,'F5');
 assert.equal(Object.keys(s.undo).length,0);
 s=apply(s,'SKIP',{rowId:'brandi',entryId:moving.id});
 assert(!row(s).entries.some(e=>e.id===moving.id));
 assert.equal(C.partyFor(s,'R7').primary,'R7');
});
