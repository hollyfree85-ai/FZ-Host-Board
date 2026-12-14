const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../dist/core.js');

const now=Date.parse('2026-12-14T20:00:00Z');
const day=C.dayAt(now);
const config={tables:[{id:'A1'},{id:'A2'}],formations:{demo:{'1':['A1','A2']}}};
const command=(type,id,at=now,extra={})=>({type,id,at,day:C.dayAt(at),shift:'PM',...extra});
const press=(id,at=now)=>command('PM_SHIFT_START',id,at);
const event=(id,at=now)=>({id,day,at});

function board(){
 const state=C.initial(config,now);
 state.shifts.AM={formation:'demo',rows:[{id:'row',section:'1',server:'Staff',entries:[],barAuto:false}],assignments:{A1:'row',A2:'row'}};
 return C.reduce(state,command('SEAT','fixtureParty',now,{shift:'AM',table:'A1',rowId:'row',people:4}),config);
}

test('an explicit PM start leaves both shifts, occupying party and tables intact',()=>{
 const initial=board();
 assert.equal(initial.pmShiftStart,undefined);
 assert.equal(initial.serverScreen.pmShiftStart,undefined);
 const init=C.reduce(initial,command('SCREEN_INIT','project'),config);
 assert.equal(init.pmShiftStart,undefined);
 const next=C.reduce(init,press('host1-press'),config);
 assert.deepEqual(next.pmShiftStart,event('host1-press'));
 assert.deepEqual(next.serverScreen.pmShiftStart,event('host1-press'));
 assert.deepEqual(next.parties,init.parties);
 assert.deepEqual(next.tables,init.tables);
 assert.deepEqual(next.shifts,init.shifts);
});

test('concurrent independent PM starts coalesce for 20 seconds, then a fresh deliberate press may replay',()=>{
 const first=press('host1-press');
 let state=C.reduce(board(),first,config);
 for(const [id,ms] of [['host2-press',0],['tap-early',19999]]){
  state=C.reduce(state,press(id,now+ms),config);
  assert.deepEqual(state.pmShiftStart,event(first.id));
  assert.deepEqual(state.serverScreen.pmShiftStart,event(first.id));
 }
 const replay=press('tap-again',now+20000);
 state=C.reduce(state,replay,config);
 assert.deepEqual(state.pmShiftStart,event(replay.id,replay.at));
 assert.deepEqual(state.serverScreen.pmShiftStart,event(replay.id,replay.at));
 state=C.reduce(state,first,config,now+21000);
 assert.deepEqual(state.pmShiftStart,event(replay.id,replay.at),'an already acknowledged command cannot create another replay');
});

test('live marker restores an older tablet projection while fresh, and expires on a later board write or day reset',()=>{
 const state=C.reduce(board(),press('host-press'),config);
 const old=C.copy(state);
 delete old.serverScreen.pmShiftStart;
 const repaired=C.reduce(old,command('SCREEN_INIT','project-fresh',now+179999),config);
 assert.deepEqual(repaired.serverScreen.pmShiftStart,event('host-press'));
 const expired=C.reduce(repaired,command('SCREEN_INIT','project-old',now+180000),config);
 assert.equal(expired.pmShiftStart,undefined);
 assert.equal(expired.serverScreen.pmShiftStart,undefined);

 const newDay=Date.parse('2026-12-15T10:00:00Z');
 const reset=C.reduce(state,command('DAILY_RESET','new-day',newDay),config);
 assert.equal(reset.pmShiftStart,undefined);
 assert.equal(reset.serverScreen?.pmShiftStart,undefined);
 assert.throws(()=>C.reduce(reset,press('previous-day',now),config,now),e=>e.code==='DAY_CHANGED');
});

test('expired and non-PM requests cannot announce',()=>{
 const initial=board();
 assert.throws(()=>C.reduce(initial,press('delayed'),config,now+30001));
 assert.throws(()=>C.reduce(initial,{...press('wrong-shift'),shift:'AM'},config));
 const beforeRollover=Date.parse('2026-12-15T09:59:50Z');
 assert.equal(C.dayAt(beforeRollover),initial.day);
 assert.throws(()=>C.reduce(initial,press('rollover',beforeRollover),config,beforeRollover+15000));
 assert.equal(initial.pmShiftStart,undefined);
});

test('closing has an independent replay window, expires, and survives rebuilding the TV projection',()=>{
 const pressClosing=(id,ms)=>command('CLOSING_SHIFT',id,now+ms,{shift:'AM'});
 const started=C.reduce(board(),press('start'),config);
 const closed=C.reduce(started,pressClosing('closing',5),config);
 assert.deepEqual(closed.pmShiftStart,started.pmShiftStart);
 assert.deepEqual(closed.serverScreen.closingShift,event('closing',now+5));
 const staleProjection=C.copy(closed);
 delete staleProjection.serverScreen.closingShift;
 const duplicate=C.reduce(staleProjection,pressClosing('duplicate',20006),config);
 assert.deepEqual(duplicate.serverScreen.closingShift,closed.closingShift);
 const replay=C.reduce(duplicate,pressClosing('replay',25005),config);
 assert.deepEqual(replay.closingShift,event('replay',now+25005));
 const expired=C.reduce(replay,command('SCREEN_INIT','project',now+205005),config);
 assert.equal(expired.serverScreen.closingShift,undefined);
 assert.equal(expired.closingShift,undefined);
 assert.throws(()=>C.reduce(started,pressClosing('stale',0),config,now+30000),e=>e.code==='EXPIRED');
});
