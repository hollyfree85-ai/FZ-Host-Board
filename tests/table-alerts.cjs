const {test}=require('node:test'),assert=require('node:assert/strict'),{batches}=require('../dist/table-alerts.js');
const base=1000000;
function state(){return {parties:{one:{id:'one',at:base,primary:'A1',secondary:[],shift:'PM',rowId:'a'},two:{id:'two',at:base+60000,primary:'L6',secondary:['F6'],shift:'PM',rowId:'b'}},shifts:{PM:{rows:[{id:'a',server:'Angela',beeper:4},{id:'b',server:'AJ'}]}}};}
test('Immediate beep names the assigned server; nearby tables share a three-minute service check',()=>{const s=state();let b=batches(s,base);assert.equal(b[0].kind,'beep');assert.equal(b[0].rows[0].server,'Angela');assert.equal(b[0].rows[0].beeper,4);assert.equal(batches(s,base+60000)[1].rows[0].beeper,'not assigned');const seen={'beep:one':base,'beep:two':base};assert.equal(batches(s,base+239999,seen).length,0);b=batches(s,base+240000,seen);assert.equal(b[0].kind,'check');assert.equal(b[0].rows.length,2);assert.equal(b[0].rows[1].table,'L6 + F6');});
test('Acknowledgements deduplicate and Ready/deleted parties cannot produce alerts',()=>{const s=state();delete s.parties.one;assert.equal(batches(s,base+120000)[0].rows.length,1);assert.equal(batches(s,base+120000,{'beep:two':base}).length,0);s.parties={};assert.deepEqual(batches(s,base+300000),[]);});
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
    let now = base;
    const alerts = new window.TableAlerts({ state, now: () => now });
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
      now += 60000;
    }
  } finally {
    window.close();
  }
});
