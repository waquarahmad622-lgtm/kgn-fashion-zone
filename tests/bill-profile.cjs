// Local DOM fixtures only. The UI saves a retailer profile, never issues an order bill.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const source = fs.readFileSync(path.join(__dirname, '../admin-bill-issue.js'), 'utf8');
const uid = '11111111-1111-4111-8111-111111111111';
const buyer = '22222222-2222-4222-8222-222222222222';
const retailer = {user_id:buyer,shop_name:'Fixture Shop',contact_name:'Fixture Owner',address:'Fixture shop address',city:'Fixture City',gst:''};
const tick = () => new Promise(resolve => setImmediate(resolve));
function setup({savedProfile=null,deferProfile=false,deferSave=false,retailerGst=''}={}) {
  const dom = new JSDOM('<section id="adminPanel"><div id="kgnAdminOrders"></div></section>',{runScripts:'outside-only',url:'https://fixture.invalid/admin.html'});
  const w = dom.window, calls = [], deferred = {};
  w.sessionUser = {id:uid};
  w.db = {
    from(table) {
      assert.equal(table,'kgn_retailers');
      const query = {select(){return query},eq(column,value){assert.equal(column,'status');assert.equal(value,'approved');return query},order(){return query},async limit(count){assert.equal(count,250);return {data:[{...retailer,gst:retailerGst}],error:null}}};
      return query;
    },
    async rpc(name,args) {
      calls.push({name,args});
      if (name==='kgn_bill_automation_status') return {data:{enabled:false,enabled_from:null,signer_ready:false},error:null};
      if (name==='kgn_get_retailer_bill_profile') {
        if(deferProfile) return new Promise(resolve=>{deferred.profile=resolve});
        return {data:savedProfile,error:null};
      }
      if(name==='kgn_save_retailer_bill_profile') {
        if(deferSave) return new Promise(resolve=>{deferred.save=resolve});
        return {data:{retailer_user_id:args.p_retailer},error:null};
      }
      throw Error('Unexpected RPC: '+name);
    },
  };
  w.eval(source);
  const el=id=>w.document.getElementById('kgnBillProfile'+id);
  async function choose(){await el('Load').onclick();el('Retailer').value=buyer;el('Retailer').dispatchEvent(new w.Event('change'));await tick()}
  async function save(){return el('Form').onsubmit({preventDefault(){}})}
  return {w,dom,calls,deferred,el,choose,save,close(){dom.window.close()}};
}
let passed=0;
async function check(name,fn){await fn();passed++;console.log('PASS '+name)}
(async()=>{
  await check('no per-order Issue action and no automatic profile mutation on page load',async()=>{
    const f=setup();try{assert.equal(f.w.document.getElementById('kgnBillReviewIssue'),null);assert.equal(f.w.document.getElementById('kgnBillReviewNumber'),null);assert.equal(f.calls.length,0);assert.match(f.w.document.body.textContent,/HSN product listing/)}finally{f.close()}
  });
  await check('empty optional GST remains unknown until explicit registration and state selection',async()=>{
    const f=setup();try{await f.choose();assert.equal(f.el('Reg').value,'');assert.equal(f.el('State').value,'');assert.equal(f.el('Name').value,'Fixture Shop');assert.equal(f.el('Tax').value,'');assert.equal(f.calls.filter(c=>c.name.startsWith('kgn_save')).length,0)}finally{f.close()}
  });
  await check('one-time profile save uses selected customer and never calls issuance/payment RPCs',async()=>{
    const f=setup();try{await f.choose();f.el('Reg').value='unregistered';f.el('State').value='09';f.el('Reviewed').checked=true;await f.save();const save=f.calls.find(c=>c.name==='kgn_save_retailer_bill_profile');assert.equal(save.args.p_retailer,buyer);assert.equal(save.args.p_registration,'unregistered');assert.equal(save.args.p_tax_id,'');assert.equal(save.args.p_state_code,'09');assert.equal(f.el('Reviewed').checked,false);assert.ok(!f.calls.some(c=>/issue_composition|payment|checkout/.test(c.name)))}finally{f.close()}
  });
  await check('unregistered saved profile never revives a stale optional retailer GST value',async()=>{
    const f=setup({retailerGst:'09ABCDE1234F1Z5',savedProfile:{retailer_user_id:buyer,name:'Saved Shop',address:'Saved billing address',registration:'unregistered',tax_id:'',billing_state_code:'09'}});try{await f.choose();assert.equal(f.el('Tax').value,'');assert.equal(f.el('Reg').value,'unregistered');assert.equal(f.el('Address').value,'Saved billing address')}finally{f.close()}
  });
  await check('incomplete registration and unregistered-with-tax-ID cannot be saved',async()=>{
    const f=setup();try{await f.choose();f.el('Reviewed').checked=true;await f.save();f.el('Reg').value='unregistered';f.el('State').value='09';f.el('Tax').value='09ABCDE1234F1Z5';await f.save();assert.equal(f.calls.filter(c=>c.name==='kgn_save_retailer_bill_profile').length,0)}finally{f.close()}
  });
  await check('logout during delayed profile lookup clears and rejects the stale customer result',async()=>{
    const f=setup({deferProfile:true});try{await f.choose();f.w.sessionUser=null;f.w.document.getElementById('adminPanel').hidden=true;await tick();f.deferred.profile({data:{retailer_user_id:buyer,name:'Private Name',address:'Private saved address',registration:'unregistered',tax_id:'',billing_state_code:'09'},error:null});await tick();assert.equal(f.el('Form').hidden,true);assert.equal(f.el('Name').value,'');assert.equal(f.el('Retailer').options.length,1)}finally{f.close()}
  });
  await check('double save is blocked and account switch suppresses stale success',async()=>{
    const f=setup({deferSave:true});try{await f.choose();f.el('Reg').value='unregistered';f.el('State').value='09';f.el('Reviewed').checked=true;const save=f.save();await f.save();assert.equal(f.calls.filter(c=>c.name==='kgn_save_retailer_bill_profile').length,1);f.w.sessionUser={id:'other-admin'};f.deferred.save({data:{retailer_user_id:buyer},error:null});await save;assert.doesNotMatch(f.el('Status').textContent,/सेव हो गई/)}finally{f.close()}
  });
  await check('automation setup status is read-only and reports a disabled setup truthfully',async()=>{
    const f=setup();try{await f.w.document.getElementById('kgnBillSetupCheck').onclick();assert.match(f.w.document.getElementById('kgnBillSetupStatus').textContent,/सक्रिय नहीं/);assert.equal(f.calls.length,1);assert.equal(f.calls[0].name,'kgn_bill_automation_status')}finally{f.close()}
  });
  console.log(`${passed}/${passed} one-time billing profile checks passed`);
})().catch(error=>{console.error(error);process.exitCode=1});
