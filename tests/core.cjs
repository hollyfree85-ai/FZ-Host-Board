const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const C=require('../dist/core.js');const config={tables:JSON.parse(fs.readFileSync(path.join(__dirname,'../dist/seed-tables.json'))),servers:['A.J.','Sarah Kibler','Other'],formations:JSON.parse(fs.readFileSync(path.join(__dirname,'../dist/seed-formations.json')))};const at=Date.parse('2026-10-21T22:00:00Z');let seq=0;const cmd=(type,v={})=>({type,id:'test_'+(++seq),at,day:C.dayAt(at),shift:'PM',...v});
function setup(){const s=C.initial(config,at);s.shifts.PM={formation:'test',rows:[{id:'aj',server:'A.J.',section:'2',cut:false,beeper:'',barAuto:true,entries:[]},{id:'other',server:'Other',section:'4',cut:false,beeper:'',barAuto:true,entries:[]},{id:'bar',server:'Sarah Kibler',section:'BAR',cut:false,beeper:'',barAuto:true,entries:[]}],assignments:{B2:'aj',B3:'aj'}};return s;}
function seat(s,values={}){return C.reduce(s,cmd('SEAT',{table:'B2',rowId:'aj',people:6,secondary:['B3'],...values}),config);}
for(const [name,form]of Object.entries(config.formations))test('formation '+name+' loads every assigned table once',()=>{const servers=Object.fromEntries(Object.keys(form).map((sec,i)=>[sec,'Employee '+i]));const s=C.reduce(C.initial(config,at),cmd('SETUP',{formation:name,servers}),config);assert.equal(s.shifts.PM.rows.length,Object.keys(form).length);assert.equal(Object.keys(s.shifts.PM.assignments).length,Object.values(form).flat().length);});
test('business day changes at 04:00 Huntsville in CST and CDT',()=>{assert.equal(C.dayAt(Date.parse('2026-10-22T08:59:59Z')),'2026-10-21');assert.equal(C.dayAt(Date.parse('2026-10-22T09:00:00Z')),'2026-10-22');assert.equal(C.dayAt(Date.parse('2026-12-22T09:59:59Z')),'2026-12-21');assert.equal(C.dayAt(Date.parse('2026-12-22T10:00:00Z')),'2026-12-22');});
test('one seat links the entire party; secondary consumes no extra party',()=>{const s=seat(setup()),p=C.partyFor(s,'B3');assert.equal(p.primary,'B2');assert.equal(p.people,6);assert.equal(s.tables.B2.partyId,s.tables.B3.partyId);assert.equal(s.shifts.PM.rows[0].entries.length,1);assert.equal(C.slots(s.shifts.PM.rows[0]),2);});
test('delete highlighted secondary removes the whole Board party and makes all tables READY',()=>{const s=seat(setup()),p=C.partyFor(s,'B3'),n=C.reduce(s,cmd('DELETE',{table:'B3',partyId:p.id,partyVersion:p.version}),config);assert.equal(n.tables.B2.status,'ready');assert.equal(n.tables.B3.status,'ready');assert.equal(n.shifts.PM.rows[0].entries.length,0);assert.equal(Object.keys(n.parties).length,0);assert.equal(Object.values(n.undo).length,1);});
test('Undo restores primary/secondary and original Board party after another server has seated',()=>{let s=seat(setup());const id=C.partyFor(s,'B2').id;s=C.reduce(s,cmd('DELETE',{table:'B2',partyId:id}),config);const u=Object.keys(s.undo)[0];s=seat(s,{table:'A1',rowId:'other',people:2,secondary:[]});s=C.reduce(s,cmd('UNDO',{undoId:u}),config);assert.equal(s.tables.B2.partyId,id);assert.equal(s.tables.B3.partyId,id);assert.equal(C.partyFor(s,'A1').rowId,'other');assert.equal(Object.keys(s.undo).length,0);});
test('Undo inserts into the same row without erasing a newer party',()=>{let s=seat(setup());s=C.reduce(s,cmd('DELETE',{table:'B2'}),config);const u=Object.keys(s.undo)[0];s=seat(s,{table:'A1',people:2,secondary:[]});s=C.reduce(s,cmd('UNDO',{undoId:u}),config);assert.deepEqual(s.shifts.PM.rows[0].entries.filter(e=>e.kind==='party').map(e=>e.primary),['B2','A1']);});
test('Undo refuses a reused primary or secondary and keeps input untouched',()=>{let s=seat(setup());s=C.reduce(s,cmd('DELETE',{table:'B2'}),config);const u=Object.keys(s.undo)[0];s=seat(s,{table:'B3',rowId:'other',people:2,secondary:[]});const before=JSON.stringify(s);assert.throws(()=>C.reduce(s,cmd('UNDO',{undoId:u}),config),/no longer READY/);assert.equal(JSON.stringify(s),before);});
test('duplicate command replay never adds another party',()=>{const c=cmd('SEAT',{table:'B2',rowId:'aj',people:2,secondary:[]}),s=C.reduce(setup(),c,config),n=C.reduce(s,c,config);assert.equal(n.revision,s.revision);assert.equal(n.shifts.PM.rows[0].entries.length,1);});
test('two clients competing for B2: stale second command cannot overwrite the first',()=>{const base=setup(),a=cmd('SEAT',{table:'B2',rowId:'aj',people:2}),b=cmd('SEAT',{table:'B2',rowId:'other',people:4});const s=C.reduce(base,a,config);assert.throws(()=>C.reduce(s,b,config),/no longer READY/);assert.equal(s.tables.B2.partyId,a.id);});
test('failed command leaves all input data unchanged',()=>{const s=seat(setup()),before=JSON.stringify(s);assert.throws(()=>seat(s),/no longer READY/);assert.equal(JSON.stringify(s),before);});
test('Ready preserves rotation and releases secondary',()=>{const s=seat(setup()),n=C.reduce(s,cmd('STATUS',{table:'B3',status:'ready'}),config);assert.equal(n.shifts.PM.rows[0].entries.length,1);assert.equal(n.tables.B2.status,'ready');assert.equal(n.tables.B3.status,'ready');});
test('Clean marks the whole party cleaning; ready transition works afterward',()=>{let s=seat(setup());s=C.reduce(s,cmd('STATUS',{table:'B2',status:'cleaning'}),config);assert.equal(s.tables.B3.status,'cleaning');s=C.reduce(s,cmd('STATUS',{table:'B3',status:'ready'}),config);assert.equal(s.tables.B3.status,'ready');});
test('Move / Change atomically releases old tables and changes the correct server row',()=>{let s=seat(setup());const id=C.partyFor(s,'B2').id;s=C.reduce(s,cmd('MOVE',{table:'B3',partyId:id,target:'A1',secondary:['A2'],rowId:'other'}),config);assert.equal(s.tables.B2.status,'ready');assert.equal(s.tables.B3.status,'ready');assert.equal(C.partyFor(s,'A2').primary,'A1');assert.equal(C.partyFor(s,'A1').rowId,'other');assert.equal(s.shifts.PM.rows[0].entries.length,0);assert.equal(s.shifts.PM.rows[1].entries[0].id,id);});
test('same-server table move keeps its original rotation position',()=>{let s=seat(setup());const id=C.partyFor(s,'B2').id;s=seat(s,{table:'A3',people:2,secondary:[],confirmedRiskIds:[id]});s=C.reduce(s,cmd('MOVE',{table:'B2',target:'A1',secondary:[],rowId:'aj'}),config);assert.deepEqual(s.shifts.PM.rows[0].entries.map(e=>e.primary),['A1','A3']);});
test('Edit People changes slots, preserving later party identities',()=>{let s=seat(setup());const id=C.partyFor(s,'B2').id;s=seat(s,{table:'A1',people:2,secondary:[],confirmedRiskIds:[id]});s=C.reduce(s,cmd('PEOPLE',{table:'B2',people:9}),config);assert.equal(C.slots(s.shifts.PM.rows[0]),4);assert.equal(C.partyFor(s,'B3').people,9);assert.equal(s.shifts.PM.rows[0].entries[1].primary,'A1');});
test('Edit Secondary frees removed links and does not add rotation turns',()=>{let s=seat(setup());s=C.reduce(s,cmd('SECONDARY',{table:'B2',secondary:['A2']}),config);assert.equal(s.tables.B3.status,'ready');assert.equal(C.partyFor(s,'A2').primary,'B2');assert.equal(s.shifts.PM.rows[0].entries.length,1);});
test('party version prevents stale edit/delete after a remote edit',()=>{let s=seat(setup()),p=C.partyFor(s,'B2');const old={table:'B2',partyId:p.id,partyVersion:p.version};s=C.reduce(s,cmd('PEOPLE',{...old,people:8}),config);assert.throws(()=>C.reduce(s,cmd('DELETE',old),config),/edited on another tablet/);});
test('Cut prevents new seats and Uncut restores availability',()=>{let s=C.reduce(setup(),cmd('CUT',{rowId:'aj',cut:true}),config);assert.throws(()=>seat(s),/CUT/);s=C.reduce(s,cmd('CUT',{rowId:'aj',cut:false}),config);assert.equal(seat(s).tables.B2.status,'seated');});
test('Breaking Section appends a server and changes only future assignments',()=>{let s=seat(setup());s=C.reduce(s,cmd('JOIN',{server:'New Employee',section:'2B',tables:['B2','B3']}),config);assert.equal(s.shifts.PM.rows.at(-1).server,'New Employee');assert.equal(C.partyFor(s,'B2').rowId,'aj');assert.equal(s.shifts.PM.assignments.B2,s.shifts.PM.rows.at(-1).id);});
test('PM BAR: two real parties generate one auto skip; delete/Undo rebuilds the cycle',()=>{let s=seat(setup(),{table:'Bar 1',rowId:'bar',people:2,secondary:[]});s=seat(s,{table:'Bar 2',rowId:'bar',people:2,secondary:[]});assert.equal(s.shifts.PM.rows[2].entries.filter(e=>e.kind==='auto').length,1);s=C.reduce(s,cmd('DELETE',{table:'Bar 1'}),config);assert.equal(s.shifts.PM.rows[2].entries.filter(e=>e.kind==='auto').length,0);s=C.reduce(s,cmd('UNDO',{undoId:Object.keys(s.undo)[0]}),config);assert.equal(s.shifts.PM.rows[2].entries.filter(e=>e.kind==='auto').length,1);});
test('Correct Wrong AM/PM keeps party + secondary links and removes AM BAR skips',()=>{let s=seat(setup(),{table:'Bar 1',rowId:'bar',people:5,secondary:['Bar 2']});s=seat(s,{table:'Bar 3',rowId:'bar',people:2,secondary:[],confirmedRiskIds:[C.partyFor(s,'Bar 1').id]});s=C.reduce(s,cmd('CORRECT'),config);assert.equal(C.partyFor(s,'Bar 2').shift,'AM');assert.equal(s.shifts.AM.rows[2].entries.filter(e=>e.kind==='auto').length,0);assert.equal(s.shifts.PM.rows.length,0);});
test('Clear resets both shifts/Floor/Undo and does not change external templates',()=>{let s=seat(setup());s=C.reduce(s,cmd('DELETE',{table:'B2'}),config);const before=JSON.stringify(config);s=C.reduce(s,cmd('CLEAR'),config);assert.equal(s.shifts.PM.rows.length,0);assert.equal(Object.keys(s.undo).length,0);assert(Object.values(s.tables).every(t=>t.status==='ready'));assert.equal(JSON.stringify(config),before);});
test('daily reset is idempotent and rejects an old queued party after 4am',()=>{let s=seat(setup());const next=Date.parse('2026-10-22T09:00:00Z');s=C.reduce(s,cmd('DAILY_RESET',{at:next}),config);assert.equal(s.day,'2026-10-22');assert(Object.values(s.tables).every(t=>t.status==='ready'));assert.throws(()=>seat(s),/day changed/);});
test('double-seat confirmation must identify every recent risk party',()=>{let s=seat(setup()),id=C.partyFor(s,'B2').id;assert.throws(()=>seat(s,{table:'A1',people:2,secondary:[]}),/confirmation/);assert.equal(seat(s,{table:'A1',people:2,secondary:[],confirmedRiskIds:[id]}).tables.A1.status,'seated');});
test('invalid people, duplicate secondary, unknown tables and overflow are rejected atomically',()=>{for(const v of [0,-1,4.5,121])assert.throws(()=>seat(setup(),{people:v}),/1–120/);assert.throws(()=>seat(setup(),{secondary:['B2']}),/only once/);assert.throws(()=>seat(setup(),{table:'UNKNOWN'}),/Unknown/);const s=setup();s.shifts.PM.rows[0].entries=Array.from({length:59},(_,i)=>({id:'skip'+i,kind:'manual',at}));assert.throws(()=>seat(s),/remaining Board slots/);});
test('expired unconfirmed commands cannot appear much later',()=>{assert.throws(()=>C.reduce(setup(),cmd('SEAT',{table:'B2',rowId:'aj',people:2}),config,at+120001),/too old/);});
test('reservation reminders use Chicago time in summer and winter and exclude cancelled reservations',()=>{assert.equal(new Date(C.reservationTime('2026-10-23','19:00')).toISOString(),'2026-10-24T00:00:00.000Z');assert.equal(new Date(C.reservationTime('2026-12-23','19:00')).toISOString(),'2026-12-24T01:00:00.000Z');const r={date:'2026-10-23',time:'19:00',status:'Scheduled'};assert.equal(C.reservationDue(r,Date.parse('2026-10-23T21:59:59Z')),false);assert.equal(C.reservationDue(r,Date.parse('2026-10-23T22:00:00Z')),true);assert.equal(C.reservationDue({...r,status:'Cancelled'},Date.parse('2026-10-23T22:00:00Z')),false);assert.equal(C.reservationDue(r,Date.parse('2026-10-24T00:00:00Z')),false);});

test('Formation change carries three and four parties by server identity, preserving secondary, skips and Undo',()=>{let s=setup();const cfg={...config,formations:{...config.formations,new7:{4:['A1','A2'],5:['B2','B3'],BAR:['Bar 1']}}};for(const [rowId,tables]of [['aj',['B2','A1','A2']],['other',['C1','C2','C3','C4']]])for(const table of tables)s=seat(s,{table,rowId,people:2,secondary:table==='B2'?['B3']:[],confirmedRiskIds:Object.keys(s.parties)});s=C.reduce(s,cmd('SKIP',{rowId:'other',count:2}),cfg);s=seat(s,{table:'D1',rowId:'other',people:2,secondary:[],confirmedRiskIds:Object.keys(s.parties)});s=C.reduce(s,cmd('DELETE',{table:'D1'}),cfg);const before=C.copy(s),servers={4:'A.J.',5:'Other',BAR:'Sarah Kibler'};s=C.reduce(s,cmd('FORMATION',{formation:'new7',servers,expectedRows:s.shifts.PM.rows.map(r=>[r.id,r.server,r.section,r.cut])}),cfg);assert.equal(s.shifts.PM.formation,'new7');assert.equal(s.shifts.PM.rows[0].section,'4');assert.equal(s.shifts.PM.rows[1].section,'5');assert.equal(s.shifts.PM.rows[0].entries.filter(e=>e.kind==='party').length,3);assert.equal(s.shifts.PM.rows[1].entries.filter(e=>e.kind==='party').length,4);assert.deepEqual(s.shifts.PM.rows.map(r=>r.entries),before.shifts.PM.rows.map(r=>r.entries));assert.deepEqual(s.parties,before.parties);assert.deepEqual(s.tables,before.tables);assert.equal(s.shifts.PM.assignments.A1,'aj');assert.equal(s.shifts.PM.assignments.B2,'other');s=C.reduce(s,cmd('UNDO',{undoId:Object.keys(s.undo)[0]}),cfg);assert.equal(C.partyFor(s,'D1').rowId,'other');assert.equal(C.partyFor(s,'B3').rowId,'aj');});
test('Formation preserves omitted server rows as CUT and rejects stale section edits atomically',()=>{const cfg={...config,formations:{one:{4:['B2']}}};const before=seat(setup()),rows=before.shifts.PM.rows.map(r=>[r.id,r.server,r.section,r.cut]);const next=C.reduce(before,cmd('FORMATION',{formation:'one',servers:{4:'Other'},expectedRows:rows}),cfg);assert.equal(next.shifts.PM.rows.find(r=>r.id==='aj').cut,true);assert.equal(C.partyFor(next,'B2').rowId,'aj');assert.equal(next.shifts.PM.assignments.B2,'other');assert.throws(()=>C.reduce(next,cmd('FORMATION',{formation:'one',servers:{4:'Other'},expectedRows:rows}),cfg),/changed on another device/);assert.deepEqual(before.shifts.PM.rows.map(r=>[r.id,r.server,r.section,r.cut]),rows);});

test('Section callouts avoid rotated tables, each other and map bounds across all formations and device sizes',()=>{const overlap=(a,b)=>a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;for(const [name,form]of Object.entries(config.formations))for(const [w,h]of [[1600,700],[1024,650],[750,450],[1100,387],[732,237],[380,450],[640,250]]){const groups=Object.values(form).map(tables=>({tables})),positions=C.placeSectionLabels(w,h,config.tables,groups),placed=positions.filter(Boolean);if(w===1600)assert(placed.length>0,name);for(let i=0;i<placed.length;i++){const a=placed[i];assert(a.x>=0&&a.y>=0&&a.x+a.w<=w&&a.y+a.h<=h);for(const b of placed.slice(i+1))assert(!overlap(a,b));for(const t of config.tables){const angle=(t.r||0)*Math.PI/180,tw=w*t.w/100,th=h*Math.max(5,t.h)/100,rw=Math.abs(tw*Math.cos(angle))+Math.abs(th*Math.sin(angle)),rh=Math.abs(tw*Math.sin(angle))+Math.abs(th*Math.cos(angle));assert(!overlap(a,{x:w*t.x/100-rw/2,y:h*Math.min(t.y,94)/100-rh/2,w:rw,h:rh}),name+' '+t.id);}}}});

test('Section saves start with first arrival and append later servers without resetting parties or rotation',()=>{const cfg={...config,formations:{arrival:{1:['A1','A2'],2:['B2','B3'],BAR:['Bar 1']}}};let s=C.initial(cfg,at);s=C.reduce(s,cmd('SECTION_SERVER',{formation:'arrival',section:'BAR',server:'Sarah Kibler',expectedOwner:''}),cfg);assert.equal(s.shifts.PM.rows.length,1);assert.equal(s.shifts.PM.assignments.A1,undefined);const bar=s.shifts.PM.rows[0].id;s=C.reduce(s,cmd('SEAT',{table:'Bar 1',rowId:bar,people:2}),cfg);const entries=C.copy(s.shifts.PM.rows[0].entries);s=C.reduce(s,cmd('SECTION_SERVER',{formation:'arrival',section:'1',server:'A.J.',expectedOwner:''}),cfg);assert.equal(s.shifts.PM.rows.length,2);assert.equal(s.shifts.PM.rows[1].server,'A.J.');assert.deepEqual(s.shifts.PM.rows[0].entries,entries);assert.equal(C.partyFor(s,'Bar 1').rowId,bar);assert.equal(s.shifts.PM.assignments.B2,undefined);const rowId=s.shifts.PM.rows[1].id;s=C.reduce(s,cmd('SECTION_SERVER',{formation:'arrival',section:'1',server:'A.J.',expectedOwner:rowId}),cfg);assert.equal(s.shifts.PM.rows.length,2);assert.throws(()=>C.reduce(s,cmd('SECTION_SERVER',{formation:'arrival',section:'1',server:'Other',expectedOwner:''}),cfg),/changed on another device/);});

test('AM and PM accept staggered arrivals independently with different formations and preserve both rotations',()=>{const cfg={...config,formations:{morning:{1:['A1'],BAR:['Bar 1']},evening:{4:['A1'],5:['B2'],BAR:['Bar 1']}}};let s=C.initial(cfg,at);s=C.reduce(s,cmd('SECTION_SERVER',{shift:'AM',formation:'morning',section:'1',server:'A.J.',expectedOwner:''}),cfg);const amId=s.shifts.AM.rows[0].id;s=C.reduce(s,cmd('SEAT',{shift:'AM',table:'A1',rowId:amId,people:2}),cfg);const am=C.copy(s.shifts.AM);s=C.reduce(s,cmd('SECTION_SERVER',{shift:'PM',formation:'evening',section:'5',server:'Other',expectedOwner:''}),cfg);assert.deepEqual(s.shifts.AM,am);assert.equal(s.shifts.PM.rows.length,1);assert.equal(s.shifts.PM.assignments.A1,undefined);const pm=C.copy(s.shifts.PM);s=C.reduce(s,cmd('SECTION_SERVER',{shift:'AM',formation:'morning',section:'BAR',server:'Sarah Kibler',expectedOwner:''}),cfg);assert.deepEqual(s.shifts.PM,pm);assert.deepEqual(s.shifts.AM.rows[0].entries,am.rows[0].entries);assert.equal(C.partyFor(s,'A1').rowId,amId);s=C.reduce(s,cmd('SECTION_SERVER',{shift:'PM',formation:'evening',section:'4',server:'A.J.',expectedOwner:''}),cfg);assert.equal(s.shifts.AM.formation,'morning');assert.equal(s.shifts.PM.formation,'evening');assert.equal(s.shifts.AM.rows.length,2);assert.equal(s.shifts.PM.rows.length,2);assert.notEqual(s.shifts.AM.rows[0].id,s.shifts.PM.rows[1].id);assert.equal(C.partyFor(s,'A1').shift,'AM');});

test('Section save ignores legacy beeper assignments and preserves shift and last cut',()=>{const cfg={...config,formations:{test:{2:['B2','B3'],4:['A1'],BAR:['Bar 1']}}};let s=setup();s=C.reduce(s,cmd('SECTION_SERVER',{formation:'test',section:'2',server:'A.J.',expectedOwner:'aj',beeper:'12',workShift:'Double',longStart:'14:00',lastCut:true}),cfg);assert.equal(s.shifts.PM.rows[0].workShift,'Double');assert.equal(s.shifts.PM.rows[0].lastCut,true);assert.notEqual(s.shifts.PM.rows[0].beeper,'12');assert.equal(s.beeperHistory,undefined);});

test('Short tablet Floor keeps all server labels inside the map, including Bar',()=>{
 for(const name of ['5_4 SERVER','9 SERVER']){
  const groups=Object.values(config.formations[name]).map(tables=>({tables}));
  for(const [w,h] of [[1270,430],[1100,387],[1014,345],[790,320],[790,228],[732,237],[731,255],[750,250]]){
   const positions=C.placeSectionLabels(w,h,config.tables,groups);
   assert.equal(positions.filter(Boolean).length,groups.length,name+' '+w+'x'+h);
   for(const p of positions){
    assert(p.x>=0&&p.x+p.w<=w&&p.y>=0&&p.y+p.h<=h);
    assert(p.w>=60&&p.h>=24);
   }
  }
 }
});
test('Five-section and nine-section Floor identities fit beside their tables without footer overflow',()=>{for(const name of ['5_4 SERVER','9 SERVER'])for(const [w,h]of [[1400,550],[1024,500],[800,500]]){const extras=[{x:w*.46,y:h*.015,w:w*.08,h:h*.09},{x:w*.205,y:h*.295,w:w*.09,h:h*.07},{x:w*.42,y:h*.31,w:w*.14,h:h*.08},{x:w*.8,y:h*.355,w:w*.08,h:h*.07}],groups=Object.values(config.formations[name]).map(tables=>({tables})),positions=C.placeSectionLabels(w,h,config.tables,groups,extras);assert.equal(positions.filter(Boolean).length,groups.length);for(const p of positions)assert(Math.hypot((p.x+p.w/2-p.anchor.x)/w,(p.y+p.h/2-p.anchor.y)/h)<.35,name);}});

test('Clear AM or PM resets only that shift, preserving opposite parties, reused tables and Undo',()=>{for(const shift of ['AM','PM']){const other=shift==='AM'?'PM':'AM';let s=C.initial(config,at);for(const sh of ['AM','PM']){s.shifts[sh]={formation:'test',rows:[{id:sh,server:sh,section:'1',entries:[],cut:false}],assignments:{}};}let n=0;const apply=(type,data)=>{s=C.reduce(s,{id:'clear_test_'+(++n),type,at,day:s.day,...data},config);};apply('SEAT',{shift,table:'B1',rowId:shift,people:2,secondary:[]});apply('STATUS',{shift,table:'B1',status:'ready'});apply('SEAT',{shift,table:'A2',rowId:shift,people:2,secondary:[]});apply('DELETE',{shift,table:'A2'});apply('SEAT',{shift,table:'B2',rowId:shift,people:2,secondary:['B3']});apply('SEAT',{shift:other,table:'A1',rowId:other,people:2,secondary:[]});apply('DELETE',{shift:other,table:'A1'});apply('SEAT',{shift:other,table:'B1',rowId:other,people:2,secondary:[]});apply('SKIP',{shift:other,rowId:other,count:2});const otherBoard=JSON.stringify(s.shifts[other]),otherUndo=JSON.stringify(Object.fromEntries(Object.entries(s.undo).filter(([,u])=>u.shift===other))),otherParty=JSON.stringify(C.partyFor(s,'B1'));apply('CLEAR_SHIFT',{shift});assert.equal(s.shifts[shift].rows.length,0);assert.equal(s.shifts[shift].formation,'');assert.equal(s.tables.B2.status,'ready');assert.equal(s.tables.B3.status,'ready');assert.equal(JSON.stringify(s.shifts[other]),otherBoard);assert.equal(JSON.stringify(s.undo),otherUndo);assert.equal(JSON.stringify(C.partyFor(s,'B1')),otherParty);}});

test('Clear wrong Board entry releases its active party and Undo restores all linked tables',()=>{let s=seat(setup()),p=C.partyFor(s,'B2');s=C.reduce(s,cmd('CLEAR_ENTRY',{rowId:p.rowId,entryId:p.id,partyVersion:p.version}),config);assert.equal(s.tables.B2.status,'ready');assert.equal(s.tables.B3.status,'ready');assert.equal(s.shifts.PM.rows[0].entries.length,0);s=C.reduce(s,cmd('UNDO',{undoId:Object.keys(s.undo)[0]}),config);assert.equal(s.tables.B2.status,'seated');assert.equal(s.tables.B3.status,'seated');});
test('Clearing an old entry never touches a newer party using the same table; Board-only Undo stays Board-only',()=>{let s=seat(setup(),{people:2,secondary:[]}),old=C.partyFor(s,'B2');s=C.reduce(s,cmd('STATUS',{table:'B2',status:'ready'}),config);s=seat(s,{rowId:'other',people:2,secondary:[]});const current=JSON.stringify(C.partyFor(s,'B2'));s=C.reduce(s,cmd('CLEAR_ENTRY',{rowId:'aj',entryId:old.id,partyVersion:null}),config);assert.equal(JSON.stringify(C.partyFor(s,'B2')),current);s=C.reduce(s,cmd('UNDO',{undoId:Object.keys(s.undo)[0]}),config);assert.equal(JSON.stringify(C.partyFor(s,'B2')),current);assert.equal(s.shifts.PM.rows[0].entries[0].id,old.id);assert.equal(Object.keys(s.parties).length,1);});


test('Manual Reserved blocks primary, secondary and move seating until explicitly released',()=>{let s=setup();s=C.reduce(s,cmd('TABLE_HOLD',{table:'B2',reserved:true}),config);assert.equal(s.tables.B2.status,'reserved');assert.throws(()=>seat(s),/no longer READY/);assert.throws(()=>seat(s,{table:'A1',secondary:['B2']}),/no longer READY/);assert.equal(Object.keys(s.parties).length,0);s=C.reduce(s,cmd('TABLE_HOLD',{table:'B2',reserved:false}),config);s=seat(s);assert.equal(s.tables.B2.status,'seated');assert.throws(()=>C.reduce(s,cmd('TABLE_HOLD',{table:'B2',reserved:true}),config),/no longer READY/);});
test('Clear Shift releases its manual holds but keeps other shift holds; reset releases all',()=>{let s=setup();s=C.reduce(s,cmd('TABLE_HOLD',{table:'B2',reserved:true}),config);s=C.reduce(s,cmd('TABLE_HOLD',{table:'A1',reserved:true,shift:'AM'}),config);s=C.reduce(s,cmd('CLEAR_SHIFT',{shift:'AM'}),config);assert.equal(s.tables.A1.status,'ready');assert.equal(s.tables.B2.status,'reserved');s=C.reduce(s,cmd('CLEAR_SHIFT'),config);assert.equal(s.tables.B2.status,'ready');});
test('A stale seat or move cannot overwrite a held table',()=>{let s=seat(setup(),{table:'A1',secondary:[]});s=C.reduce(s,cmd('TABLE_HOLD',{table:'B2',reserved:true}),config);assert.throws(()=>C.reduce(s,cmd('MOVE',{table:'A1',target:'B2',rowId:'aj',secondary:[]}),config),/no longer READY/);assert.equal(s.tables.B2.status,'reserved');assert.equal(s.tables.A1.status,'seated');});


test('Voice Ready/Clean cannot clear a party seated after an empty-table snapshot',()=>{const stale=cmd('STATUS',{table:'B2',expectedPartyId:'',status:'ready'});const s=seat(setup());assert.throws(()=>C.reduce(s,stale,config),/Party changed/);const id=C.partyFor(s,'B2').id;const n=C.reduce(s,cmd('STATUS',{table:'B2',expectedPartyId:id,partyId:id,partyVersion:1,status:'cleaning'}),config);assert.equal(n.tables.B2.status,'cleaning');assert.equal(n.tables.B3.status,'cleaning');assert.equal(n.shifts.PM.rows[0].entries.length,1);});


test('recommendation acceptance rejects stale revisions and formation edits, while receipt retries remain idempotent',()=>{
 const s=setup(),recommendation={revision:s.revision,formation:'test',formationKey:JSON.stringify(config.formations.test||{}),assignments:{B2:'aj',B3:'aj'}},accept=cmd('SEAT',{table:'B2',secondary:['B3'],people:10,rowId:'aj',recommendation});
 const changed=C.copy(s);changed.revision++;assert.throws(()=>C.reduce(changed,accept,config),/Floor or rotation changed/);const before=JSON.stringify(changed);assert.equal(changed.tables.B2.status,'ready');assert.equal(JSON.stringify(changed),before);
 const changedConfig={...config,formations:{...config.formations,test:{'4':['B2','B3']}}};assert.throws(()=>C.reduce(s,accept,changedConfig),/Floor or rotation changed/);
 const moved=C.copy(s);moved.shifts.PM.assignments.B3='other';assert.throws(()=>C.reduce(moved,accept,config),/assignment or availability changed/);
 const accepted=C.reduce(s,accept,config);assert.equal(accepted.shifts.PM.rows[0].entries.length,1);assert.deepEqual(C.reduce(accepted,accept,config),accepted);
});
test('the same reservation cannot create a second seated party even on different tables',()=>{
 let s=setup();s=C.reduce(s,cmd('SEAT',{table:'B2',secondary:[],people:3,rowId:'aj',reservationId:'res_test'}),config);assert.throws(()=>C.reduce(s,cmd('SEAT',{table:'B3',secondary:[],people:3,rowId:'aj',reservationId:'res_test'}),config),/already seated/);
});

test('added sections ignore old JOIN offsets without losing real turns or assignments',()=>{
 for(const arrivalOffsetShown of [true, false]){
  const state=setup(),row={id:'late',section:'6',arrivalOffset:17,arrivalOffsetShown,
   arrivalOrder:9,entries:[{id:'skip',kind:'manual'},{id:'party',kind:'party',primary:'C1',people:6}]};
  state.shifts.PM.rows.push(row);
  state.shifts.PM.assignments.C1=row.id;
  assert.equal(C.rotationTurns(row),3);
  const normalized=C.normalize(state,config),joined=normalized.shifts.PM.rows.at(-1);
  assert.equal(C.startingTurns(joined),0);
  assert.equal(C.rotationTurns(joined),3);
  assert.equal(C.boardTableCount(joined),1);
  assert.deepEqual(joined.entries,row.entries);
  assert.equal(joined.arrivalOrder,9);
  assert.equal(normalized.shifts.PM.assignments.C1,row.id);
  assert.equal(row.arrivalOffset,17);
  assert.deepEqual(C.normalize(normalized,config),normalized);
 }
});

test('adding section 6 after 17 turns starts with no skips and retains the other rows',()=>{
 const cfg={...config,servers:[...config.servers,'Late'],sectionRules:require('../dist/seed-section-rules.json')};
 let s=C.initial(cfg,at);
 const apply=(type,data)=>{s=C.reduce(s,cmd(type,{shift:'AM',...data}),cfg);};
 for(const [section,server] of [['2-4','A.J.'],['3-5','Other'],['BAR','Sarah Kibler']])
  apply('SECTION_SERVER',{formation:'2 SERVER',section,server});
 const board=()=>s.shifts.AM;
 for(const [i,count] of [12,17,11].entries())apply('SKIP',{rowId:board().rows[i].id,count});
 const before=C.copy(board().rows),pm=C.copy(s.shifts.PM);
 apply('ADD_SECTION',{formation:'2 SERVER',section:'6',server:'Late',tables:['C1','C2']});
 const rowId=board().rows.at(-1).id,late=()=>board().rows.find(r=>r.id===rowId);
 assert.deepEqual(late().entries,[]);
 assert.equal(C.rotationTurns(late()),0);
 assert.equal(C.nextBoardRow(board()).id,rowId);
 assert.equal(board().assignments.C1,rowId);
 apply('SKIP',{rowId,count:3});
 assert.equal(C.rotationTurns(late()),3);
 assert.ok(late().entries.every(e=>e.kind==='manual'));
 apply('SKIP',{rowId,entryId:late().entries[1].id});
 assert.equal(C.rotationTurns(late()),2);
 apply('SEAT',{rowId,table:'C1',people:2});
 assert.equal(C.boardTableCount(late()),1);
 assert.equal(C.rotationTurns(late()),3);
 assert.deepEqual(board().rows.slice(0,3),before);
 assert.deepEqual(s.shifts.PM,pm);
});

test('Clearing S3 after Ukie covers S7 preserves her row, linked party, skips and other assignments',()=>{
 const cfg={...config,sectionRules:require('../dist/seed-section-rules.json')},formation='7 SERVER';
 let s=C.initial(cfg,at);
 const assign=(section,server,extra={})=>cmd('SECTION_SERVER',{formation,section,server,...extra});
 s=C.reduce(s,assign('3','AM server',{shift:'AM'}),cfg);
 s=C.reduce(s,assign('3','Ukie',{workShift:'Double',cutTime:'21:30'}),cfg);
 const id=s.shifts.PM.rows[0].id;
 s=C.reduce(s,cmd('SEAT',{rowId:id,table:'F2',secondary:['E2'],people:6}),cfg);
 s=C.reduce(s,cmd('SKIP',{rowId:id,count:1}),cfg);
 s=C.reduce(s,assign('7','Ukie'),cfg);
 assert.equal(s.shifts.PM.rows[0].section,'3 / 7');
 const other=C.reduce(s,assign('4','Other'),cfg);
 other.shifts.PM.assignments.E3=other.shifts.PM.rows[1].id;
 const clear=assign('3','',{expectedOwner:id});
 const after=C.reduce(other,clear,cfg),pm=after.shifts.PM;
 assert.deepEqual(pm.rows,[{...other.shifts.PM.rows[0],section:'7'},other.shifts.PM.rows[1]]);
 assert.equal(pm.assignments.E3,other.shifts.PM.assignments.E3);
 for(const t of ['E1','F1','F2','F3','E2'])assert.equal(pm.assignments[t],undefined);
 for(const t of cfg.formations[formation]['7'])assert.equal(pm.assignments[t],id);
 for(const key of ['parties','tables','undo','tableHistory','serverScreen'])assert.deepEqual(after[key],other[key],key);
 assert.deepEqual(after.shifts.AM,other.shifts.AM);
 assert.deepEqual(C.reduce(after,clear,cfg),after);
 const filled=C.reduce(after,assign('3','Late',{expectedOwner:''}),cfg);
 assert.throws(()=>C.reduce(filled,assign('3','',{expectedOwner:id}),cfg),e=>e.code==='CONFLICT');
 assert.throws(()=>C.reduce(filled,assign('3',''),cfg),/Choose an employee/);
 assert.equal(filled.shifts.PM.rows.find(r=>r.section==='3').server,'Late');
});

test('A saved section can be cleared before moving the only server without deleting the row',()=>{
 const formation='7 SERVER',cfg={...config,sectionRules:require('../dist/seed-section-rules.json')};
 const set=(s,section,server,expectedOwner='')=>C.reduce(s,cmd('SECTION_SERVER',{formation,section,server,expectedOwner}),cfg);
 const old=set(C.initial(cfg,at),'3','Ukie'),row=old.shifts.PM.rows[0];
 const blank=set(old,'3','',row.id);
 assert.equal(blank.shifts.PM.formation,formation);
 assert.deepEqual(blank.shifts.PM.assignments,{});
 assert.equal(C.boardRotationRows(blank.shifts.PM).length,0);
 assert.throws(()=>set(blank,'3',''),/Choose an employee/);
 const moved=set(blank,'7','Ukie');
 assert.deepEqual(moved.shifts.PM.rows,[{...row,section:'7'}]);
});
