const test=require('node:test'),assert=require('node:assert/strict'),C=require('../dist/core.js');
test('daily queue restarts at Huntsville midnight, archive retains original number and outcome',()=>{
 const state={waiting:{}},before=Date.parse('2026-12-29T05:59:00Z'),after=Date.parse('2026-12-29T06:00:00Z');
 assert.equal(C.addWaiting(state,{id:'a',name:'A',at:before},before).queueNumber,1);
 C.finishWaiting(state,'a','seated',before,'Front Host');
 assert.equal(C.addWaiting(state,{id:'b',name:'B',at:before},before).queueNumber,2);
 assert.equal(C.addWaiting(state,{id:'c',name:'C',at:after},after).queueNumber,1);
 assert.equal(state.waitingHistory.a.status,'seated');assert.equal(state.waitingHistory.b.status,'expired');assert.equal(state.waitingHistory.a.queueDay,'2026-12-28');assert.equal(state.waiting.c.queueDay,'2026-12-29');C.finishWaiting(state,'c','cancelled',after,'Front Host');assert.equal(state.waitingHistory.c.status,'cancelled');
});
