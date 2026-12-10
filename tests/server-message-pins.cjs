const {test} = require('node:test');
const assert = require('node:assert/strict');
const C = require('../dist/core.js');

test('each server keeps the last assignment or explicit message until replacement or Ready', () => {
 const cfg={tables:['A3','B4','C2'].map(id=>({id})),formations:{two:{1:['A3','B4'],2:['C2']}}};
 let time=C.reservationTime('2026-12-10','17:00'), state=C.initial(cfg,time), seq=0;
 function send(type,values) {
  const id='operation_'+(++seq);
  state=C.reduce(state,{id,type,day:state.day,shift:'PM',at:++time,...values},cfg,time);
  return id;
 }
 send('SETUP',{formation:'two',servers:{1:'Caitlin',2:'Emily'}});
 const [c,e]=state.shifts.PM.rows;
 const seat=(row,table)=>send('SEAT',{rowId:row.id,table,people:2,secondary:[]});
 const pin=server=>state.tvMessagePins.find(p=>p.server===server);
 const a=seat(c,'A3');
 send('SERVER_CALL',{server:'Caitlin',partyId:a,rowId:c.id,table:'A3',messageKind:'help'});
 time+=3600000;
 send('SCREEN_INIT',{});
 assert.equal(pin('Caitlin').kind,'help');assert.equal(pin('Caitlin').partyId,a);
 const b=seat(c,'B4'), other=seat(e,'C2');
 assert.equal(pin('Caitlin').partyId,b);assert.equal(pin('Emily').partyId,other);
 send('STATUS',{table:'B4',partyId:b,status:'ready'});
 assert.equal(pin('Caitlin').partyId,b);assert.equal(state.serverScreen.parties[b],undefined);
 assert(state.serverScreen.parties[a]);assert(state.serverScreen.parties[other]);
 delete state.tvMessagePins;send('SCREEN_INIT',{});
 assert.equal(pin('Caitlin').partyId,b);
});
