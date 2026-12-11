const {test}=require('node:test'),assert=require('node:assert/strict'),{batches}=require('../dist/table-alerts.js');
const base=1000000;
function state(){return {parties:{one:{id:'one',at:base,primary:'A1',secondary:[],shift:'PM',rowId:'a'},two:{id:'two',at:base+60000,primary:'L6',secondary:['F6'],shift:'PM',rowId:'b'}},shifts:{PM:{rows:[{id:'a',server:'Angela',beeper:4},{id:'b',server:'AJ'}]}}};}
test('Only the grouped three-minute service check remains',()=>{
 const s=state();
 for(const offset of [0,60000,239999]) assert.deepEqual(batches(s,base+offset),[]);
 const [check]=batches(s,base+240000);
 assert.equal(check.kind,'check');
 assert.equal(check.rows.length,2);
 assert.equal(check.rows[0].server,'Angela');
 assert.equal(check.rows[0].beeper,undefined);
 assert.equal(check.rows[1].table,'L6 + F6');
});
test('Acknowledgements and Ready prevent duplicate service checks',()=>{
 const s=state();
 delete s.parties.one;
 assert.equal(batches(s,base+240000)[0].rows.length,1);
 assert.deepEqual(batches(s,base+240000,{'check:two':base+240000}),[]);
 s.parties={};
 assert.deepEqual(batches(s,base+300000),[]);
});
test('Old parties do not flood a device after reopening',()=>assert.deepEqual(batches(state(),base+3600000),[]));

test('Dismissing a table reminder preserves the shared Floor confirmation', () => {
  const { JSDOM } = require('jsdom');
  const fs = require('node:fs');
  const dom = new JSDOM('<div id="toast" role="status">Seating confirmed</div>', {
    url: 'https://floor.test',
    pretendToBeVisual: true,
    runScripts: 'outside-only'
  });
  const { window } = dom;
  const { document } = window;
  try {
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    window.HostCore = require('../dist/core.js');
    window.eval(fs.readFileSync(require.resolve('../dist/table-alerts.js'), 'utf8'));
    let now = base + 240000;
    const current = state();
    delete current.parties.two;
    const alerts = new window.TableAlerts({ state: () => current, now: () => now });
    const confirmation = document.getElementById('toast');
    for (const dismiss of ['acknowledge', 'cancel']) {
      alerts.check();
      const reminder = document.querySelector('#tableServiceAlert[open]');
      assert.ok(reminder);
      reminder.appendChild(confirmation);
      if (dismiss === 'acknowledge') reminder.querySelector('button').click();
      else reminder.dispatchEvent(new window.Event('cancel', { cancelable: true }));
      assert.equal(document.querySelector('#tableServiceAlert'), null);
      assert.equal(confirmation.parentElement, document.body);
      assert.equal(document.getElementById('toast'), confirmation);
      current.parties = {two: state().parties.two};
      now += 60000;
    }
  } finally {
    window.close();
  }
});
