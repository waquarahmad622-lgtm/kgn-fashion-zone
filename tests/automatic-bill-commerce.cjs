// Local DOM and RPC fixtures only; no payment, browser, database or provider call.
const {JSDOM, VirtualConsole} = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const orderId = '11111111-1111-4111-8111-111111111111';
const shortNumber = 10031;
const wait = () => new Promise(resolve => setTimeout(resolve, 0));

async function fixture(retailerAccess = true) {
  const errors = [], calls = [], requests = [];
  const console = new VirtualConsole();
  console.on('jsdomError', error => {if (!/navigation/.test(error.message)) errors.push(error);});
  const dom = new JSDOM(read('index.html'), {url:'https://fixture.invalid/index.html', runScripts:'outside-only', pretendToBeVisual:true, virtualConsole:console});
  const w = dom.window;
  w.eval = code => vm.runInContext(code, dom.getInternalVMContext());
  await wait();
  Object.defineProperty(w, 'crypto', {value:crypto.webcrypto});
  w.TextEncoder = TextEncoder;
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.eval(read('customer.js'));
  const items = [{id:'p1',size:'S',pack:3,pieces:3,bundles:1,quantity:3,rate_paise:11000}];
  const tracked = {id:orderId,order_number:shortNumber,checkout_mode:'direct',delivery_payment:'courier_collect',status:'confirmed',payment_method:'online',payment_status:'unpaid',shipping_paise:0,subtotal_paise:33000,items,events:[{status:'confirmed',at:'2026-12-20T04:00:00Z'}],created_at:'2026-12-20T04:00:00Z',courier:'Fixture Courier',awb:'FIXTURE',tracking_url:'https://courier.fixture.invalid/track/FIXTURE'};
  w.fixtureDB = {
    from: () => ({select: () => ({eq: () => ({maybeSingle: async () => ({data:{orders_enabled:true,online_enabled:true,cod_enabled:false,direct_checkout_enabled:true,retailer_access_required:retailerAccess,phone_verification_required:false,policy_version:'fixture-policy'}})})})}),
    functions: {invoke: async (name, options) => {
      assert.equal(name, 'kgn-checkout');
      requests.push(options.body);
      return {data:{id:orderId,order_number:shortNumber,amount:33000,url:'https://rzp.io/fixture-only'},error:null};
    }},
    rpc: async (name, args) => {
      assert.ok(['kgn_track_order','kgn_track_order_number'].includes(name), 'Only fixture tracking is used');
      calls.push({name,args});
      return {data:tracked};
    },
  };
  w.eval('sb=window.fixtureDB; products=[{id:"p1"}];');
  w.KGNBundle = {ready:()=>true,getLines:()=>items.map(item=>({...item})),priceFor:()=>110,clearPurchased:()=>{}};
  w.KGNRetailer = {allowed:()=>true,profile:()=>({user_id:'fixture-owner'})};
  w.eval(read('commerce.js'));
  await wait();
  const node = id => w.document.getElementById(id);
  const place = async () => {
    for (const [id,value] of Object.entries({kgnBuyer:'Fixture buyer',kgnPhone:'9000000000',kgnAddress:'10 Fixture Street Market',kgnCity:'Fixture City',kgnPin:'272175'})) node(id).value = value;
    node('kgnOrderForm').elements.consent.checked = true;
    await node('kgnOrderForm').onsubmit({preventDefault(){}});
  };
  const track = async reference => {
    node('kgnTrackId').value = reference;
    await node('kgnTrackForm').onsubmit({preventDefault(){}});
  };
  return {dom,w,node,place,track,tracked,calls,requests,errors};
}

(async () => {
  let passed = 0;
  for (const retailerAccess of [true,false]) {
    const f = await fixture(retailerAccess);
    try {
      await f.place();
      assert.equal(f.requests.length, 1);
      assert.equal(f.requests[0].expected_subtotal, 33000);
      assert.equal(f.node('kgnContinuePayment').href, 'https://rzp.io/fixture-only');
      const receipt = f.node('kgnOrderReceipt');
      const createdBillLink = receipt.querySelector('a[href*="receipt.html"]');
      assert.equal(Boolean(createdBillLink), retailerAccess);
      if (retailerAccess) {
        assert.equal(createdBillLink.textContent, 'बिल की स्थिति देखें');
        assert.equal(new URL(createdBillLink.href).searchParams.get('order'), orderId);
        assert.doesNotMatch(receipt.textContent, /बिल जारी|PAID|भुगतान सत्यापित/);
      }
      assert.equal(f.node('kgnOrderForm').querySelector('[id*="hsn"],[name*="hsn"],datalist'), null);
      console.log('PASS created order acknowledgement keeps amounts and shows neutral bill status only for retailer checkout (' + retailerAccess + ')');
      passed++;

      const saved = JSON.parse(f.w.localStorage.getItem('kgn_private_orders_v34'))[0];
      assert.equal(saved.order_number, shortNumber);
      await f.track(String(shortNumber));
      assert.equal(f.calls.at(-1).name, 'kgn_track_order_number');
      assert.equal(f.calls.at(-1).args.p_order_number, String(shortNumber));
      assert.equal(f.calls.at(-1).args.p_token, saved.token);
      const tracked = f.node('kgnTrackResult');
      const unpaidLink = tracked.querySelector('a[href*="receipt.html"]');
      assert.equal(Boolean(unpaidLink), retailerAccess);
      if (retailerAccess) assert.equal(unpaidLink.textContent, 'बिल की स्थिति देखें');
      assert.match(tracked.textContent, /Payment बाकी/);
      assert.equal(tracked.querySelector('a[href*="courier.fixture.invalid"]').href, f.tracked.tracking_url);
      await f.track(orderId);
      assert.equal(f.calls.at(-1).name, 'kgn_track_order');
      assert.equal(f.calls.at(-1).args.p_id, orderId);
      assert.equal(f.calls.at(-1).args.p_token, saved.token);
      console.log('PASS unpaid tracking preserves numeric/UUID keys and courier links (' + retailerAccess + ')');
      passed++;

      f.tracked.payment_status = 'paid';
      await f.track(orderId);
      const paidLink = tracked.querySelector('a[href*="receipt.html"]');
      assert.equal(paidLink.textContent, 'भुगतान रसीद देखें');
      assert.equal(new URL(paidLink.href).searchParams.get('order'), orderId);
      assert.deepEqual(f.errors, []);
      console.log('PASS existing paid receipt navigation remains available (' + retailerAccess + ')');
      passed++;
    } finally {f.dom.window.close();}
  }
  console.log(`${passed}/${passed} automatic bill commerce checks passed`);
})().catch(error => {console.error(error);process.exitCode=1;});
