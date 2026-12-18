const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../dist/core.js');
const at=Date.parse('2026-11-11T22:00:00Z');
const config={tables:['A1','A2','A3','A4','H1','H2','R2','R3'].map(id=>({id})),formations:{}};
function fixture(servers,shift='PM'){
 const state=C.initial(config,at);
 state.shifts[shift].rows=servers.map(([server,n],i)=>({
  id:server,server,section:String(i+1),cut:false,barAuto:true,
  entries:Array.from({length:n},(_,j)=>({id:server+'_'+j,kind:'party',primary:'H1',people:2,at:at-3600000}))
 }));
 return {state,shift};
}
function send(f,type,data){
 const cmd={type,day:f.state.day,id:'cmd_'+f.state.revision,at,shift:f.shift,...data};
 f.state=C.reduce(f.state,cmd,config);
 return cmd;
}
const board=f=>f.state.shifts[f.shift];
const order=f=>C.boardRotationRows(board(f)).map(r=>r.server);
const transfer=(f,rowId,table='A3',target=table,secondary=[])=>send(f,'MOVE',{table,target,rowId,secondary});

test('A3 goes to the receiving server once, behind peers on the same turn',()=>{
 const f=fixture([['Angela',0],['Ukie',1],['Megan',2],['Brandi',2]]);
 assert.equal(C.nextBoardRow(board(f)).server,'Angela');
 const seat=send(f,'SEAT',{table:'A3',rowId:'Angela',people:3});
 const original=C.copy(f.state.parties[seat.id]);
 const move=transfer(f,'Ukie');
 assert.deepEqual(order(f),['Angela','Megan','Brandi','Ukie']);
 assert.deepEqual(board(f).rows.map(C.rotationTurns),[0,2,2,2]);
 assert.deepEqual(C.rotationRows(board(f)).map(r=>r.id),['Angela','Ukie','Megan','Brandi']);
 assert.deepEqual(C.partyFor(f.state,'A3'),{...original,rowId:'Ukie',version:2});
 assert.deepEqual(C.reduce(f.state,move,config),f.state);
 f.state=C.normalize(JSON.parse(JSON.stringify(f.state)),config);
 assert.deepEqual(order(f),['Angela','Megan','Brandi','Ukie']);
 transfer(f,'Ukie','A3','A4');
 assert.deepEqual(order(f),['Angela','Megan','Brandi','Ukie']);
 transfer(f,'Angela','A4');
 assert.deepEqual(order(f),['Angela','Ukie','Megan','Brandi']);
});

test('changing both server and table restores the giver first on ties, even for a linked party',()=>{
 const f=fixture([['Ukie',0],['Megan',2],['Angela',2],['Brandi',3]],'AM');
 const pm=C.copy(f.state.shifts.PM);
 const seat=send(f,'SEAT',{table:'R2',secondary:['R3'],people:7,rowId:'Angela'});
 transfer(f,'Ukie','R2','H2',['R3']);
 assert.deepEqual(order(f),['Angela','Megan','Ukie','Brandi']);
 assert.deepEqual(board(f).rows.map(C.rotationTurns),[2,2,2,3]);
 assert.equal(C.partyFor(f.state,'R3').id,seat.id);
 assert.equal(C.partyFor(f.state,'H2').rowId,'Ukie');
 assert.equal(f.state.tables.R2.status,'ready');
 assert.deepEqual(f.state.shifts.PM,pm);
 send(f,'SEAT',{table:'A1',people:2,rowId:'Angela'});
 assert.deepEqual(order(f),['Megan','Ukie','Angela','Brandi']);
});

test('redirecting one transfer, deleting it and Undo never leave a penalty on an intermediate server',()=>{
 const f=fixture([['Ukie',1],['Megan',1],['Brandi',2],['Angela',1]]);
 send(f,'SEAT',{table:'A3',rowId:'Angela',people:2});
 transfer(f,'Ukie');
 assert.deepEqual(order(f),['Angela','Megan','Brandi','Ukie']);
 transfer(f,'Megan');
 assert.deepEqual(order(f),['Angela','Ukie','Brandi','Megan']);
 const del=send(f,'DELETE',{table:'A3'});
 assert.deepEqual(order(f),['Ukie','Megan','Angela','Brandi']);
 send(f,'UNDO',{undoId:del.id});
 assert.deepEqual(order(f),['Angela','Ukie','Brandi','Megan']);
});

test('transfer ties never bypass a lower turn count, skips or cut status',()=>{
 const f=fixture([['Ukie',0],['Megan',1],['Angela',3],['Brandi',0]]);
 send(f,'SEAT',{table:'A3',rowId:'Angela',people:2});
 transfer(f,'Ukie');
 assert.deepEqual(order(f),['Brandi','Megan','Ukie','Angela']);
 send(f,'SKIP',{rowId:'Ukie',count:2});
 send(f,'CUT',{rowId:'Angela',cut:true});
 assert.deepEqual(order(f),['Brandi','Megan','Ukie']);
 assert.equal(C.rotationTurns(board(f).rows[0]),3);
});

test('a later transfer after a new seating uses the current owner, with no extra skips',()=>{
 const f=fixture([['Megan',1],['Angela',0],['Ukie',0]]);
 send(f,'SEAT',{table:'A3',rowId:'Angela',people:2});
 transfer(f,'Ukie');
 send(f,'SEAT',{table:'A2',rowId:'Ukie',people:2});
 transfer(f,'Angela');
 assert.deepEqual(board(f).rows.map(C.rotationTurns),[1,1,1]);
 assert.deepEqual(order(f),['Ukie','Megan','Angela']);
});

test('moving only the table leaves the order alone and a failed transfer leaves no tie',()=>{
 const f=fixture([['Ukie',1],['Angela',0],['Megan',1]]);
 send(f,'SEAT',{table:'A3',rowId:'Angela',people:2});
 const before=order(f);
 transfer(f,'Angela','A3','A4');
 assert.deepEqual(order(f),before);
 assert.equal(board(f).rows[1].entries[0].rotationTransfer,undefined);
 const original=C.copy(f.state);
 assert.throws(()=>send(f,'MOVE',{table:'A4',target:'A4',partyVersion:1,rowId:'Ukie'}),/another tablet/);
 assert.deepEqual(f.state,original);
});

test('BAR auto skip and manual skips remain physical entries after a server transfer',()=>{
 const f=fixture([['Angela',0],['Bar staff',1],['Megan',0]]);
 const bar=board(f).rows[1];bar.section='BAR';
 send(f,'SKIP',{rowId:'Angela'});
 send(f,'SEAT',{table:'A3',rowId:'Angela',people:2});
 transfer(f,'Bar staff');
 assert.deepEqual(board(f).rows.map(C.rotationTurns),[1,3,0]);
 assert.deepEqual(board(f).rows[1].entries.map(e=>e.kind),['party','party','auto']);
 assert.equal(board(f).rows[0].entries[0].kind,'manual');
 assert.deepEqual(order(f),['Megan','Angela','Bar staff']);
});

test('removing old JOIN turns preserves Move priority, including an entry restored by Undo',()=>{
 for(const deleted of [false,true]){
  const f=fixture([['Ukie',0],['Megan',1],['Angela',1]],'AM');
  send(f,'SEAT',{table:'A3',rowId:'Angela',people:2});
  transfer(f,'Ukie');
  const expected=['Angela','Megan','Ukie'];
  assert.deepEqual(order(f),expected);
  const del=deleted&&send(f,'DELETE',{table:'A3'});
  // Recreate the turn numbers recorded by clients that displayed JOIN.
  const [to,,from]=board(f).rows;
  const entry=deleted?f.state.undo[del.id].entry:to.entries.at(-1);
  Object.assign(to,{arrivalOffset:17,arrivalOffsetShown:true});
  Object.assign(from,{arrivalOffset:9,arrivalOffsetShown:true});
  entry.rotationTransfer.from.turns+=9;
  entry.rotationTransfer.toTurns+=17;
  f.state=C.normalize(f.state,config);
  assert.deepEqual(C.normalize(f.state,config),f.state);
  if(deleted)send(f,'UNDO',{undoId:del.id});
  assert.deepEqual(order(f),expected);
  assert.deepEqual(board(f).rows.map(C.rotationTurns),[1,1,1]);
 }
});
