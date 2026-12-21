// Local DOM/RPC fixtures only. No live services, payments or messages.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(predicate) {
  for (let i = 0; i < 200; i++) {if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 2));}
  assert.fail('Fixture did not settle');
}
const deferred = () => {let resolve; const promise = new Promise(done => {resolve = done;}); return {promise, resolve};};

// Reuse the existing local fixtures, stopping before either suite's runner.
// This does not execute the earlier regression scenarios.
function fixtureHelpers(file, names) {
  const source = read('tests/' + file);
  const boundary = source.indexOf('\n(async () => {');
  assert.ok(boundary > 0, 'Existing fixture/runner boundary exists');
  const context = {require, __dirname, Buffer, URL, Request, Response, AbortSignal, TextEncoder,
    Uint8Array, setTimeout, setImmediate, module: {exports: {}}};
  vm.runInNewContext(source.slice(0, boundary) + '\nmodule.exports = {' + names.join(',') + '};', context);
  return context.module.exports;
}
const history = fixtureHelpers('bill-links.cjs', ['fixture', 'order', 'oneReceiptLink']);
const receipts = fixtureHelpers('receipts.cjs', ['receiptFixture']);

function visibility(window) {
  let hidden = false;
  Object.defineProperty(window.document, 'hidden', {configurable: true, get: () => hidden});
  return value => {hidden = value; window.document.dispatchEvent(new window.Event('visibilitychange'));};
}

async function adminFixture() {
  const dom = new JSDOM(read('admin.html'), {url: 'https://fixture.invalid/admin.html', runScripts: 'outside-only'});
  const w = dom.window;
  w.eval = code => vm.runInContext(code, dom.getInternalVMContext());
  await tick();
  const setHidden = visibility(w);
  const timers = [];
  w.setInterval = fn => {timers.push(fn); return timers.length;};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.confirm = () => true;
  const id = '11111111-1111-4111-8111-111111111111';
  let row = {id, sku: 'FIXTURE', updated_at: '2026-12-20T00:00:00.000Z', hsn: '6206',
    category: 'ladies', name_hi: 'नमूना', name_en: 'Original garment', name_ur: 'نمونہ',
    desc_hi: '', desc_en: '', desc_ur: '', unit: 'piece', rate: 100, sale_rate: null, moq: 3,
    published: true, stock_qty: 12, is_new: false, is_featured: false,
    image_path: 'fixture/original.jpg', image_paths: ['fixture/original.jpg']};
  let reads = 0;
  let hold = null;
  const writes = [];
  const uploads = [];
  const removed = [];
  const db = {rpc: async (name,args) => {
    assert.equal(name,'kgn_size_stock_read');assert.deepEqual(Array.from(args.p_ids),[id]);
    const listed=row.size_options||[],physical=Object.fromEntries(listed.map(size=>[size,null]));
    return {data:[{id,managed:false,revision:row.updated_at,listed_sizes:listed,physical,reserved:{},available:{...physical},
      total_physical:row.stock_qty,total_reserved:0,total_available:row.stock_qty}],error:null};
  },storage: {from: () => ({
    createSignedUrls: async paths => ({data: paths.map(path => ({path, signedUrl: 'https://fixture.invalid/' + path}))}),
    upload: async path => {uploads.push(path); return {error: null};},
    remove: async paths => {removed.push(...paths); return {error: null};},
  })}, from: table => {
    let operation = 'read', payload, filters = [], limit = 250;
    const query = {
      select() {return query;}, order() {return query;}, eq(key, value) {filters.push([key, value]); return query;},
      limit(value) {limit = value; return query;}, update(value) {operation = 'update'; payload = value; return query;},
      insert(value) {operation = 'insert'; payload = value; return query;},
      async maybeSingle() {
        if (table === 'store_settings') return {data: {festive_enabled: true}, error: null};
        return query.single();
      },
      async single() {
        writes.push({operation, payload, filters});
        if (operation === 'update' && !filters.every(([key, value]) => row[key] === value)) return {data: null, error: null};
        row = {...row, ...payload};
        return {data: {...row}, error: null};
      },
      then(resolve, reject) {
        return (async () => {
          if (table === 'products' && limit !== 0) {reads++; if (hold) await hold.promise;}
          return {data: table === 'products' && limit !== 0 ? [{...row}] : [], error: null};
        })().then(resolve, reject);
      },
    };
    return query;
  }};
  w.KGN_CLOUD_CONFIG = {url: 'https://fixture.supabase.co', publishableKey: 'sb_publishable_fixture'};
  w.fixtureDB = db;
  w.eval(read('admin.js'));
  w.eval(read('size-stock-ui.js'));
  w.eval("db=window.fixtureDB;sessionUser={id:'fixture-admin'};");
  await w.loadAdmin();
  w.eval('imageBlob=async()=>new Blob(["fixture"],{type:"image/jpeg"});');
  return {w, id, timers, writes, uploads, removed, setHidden, get reads() {return reads;},
    get row() {return row;}, change(fields) {row = {...row, ...fields};},
    hold(value) {hold = value;}, close() {w.close();}};
}

let passed = 0, failed = 0;
async function check(name, fn) {
  if(process.env.APP_SYNC_TEST_FILTER&&!name.includes(process.env.APP_SYNC_TEST_FILTER))return;
  try {await fn(); passed++; console.log('PASS', name);}
  catch (error) {failed++; console.error('FAIL', name, '\n' + error.stack);}
}

(async () => {
  await check('admin foreground refresh coalesces reads and pauses for hidden, signed-out and editing states', async () => {
    const f = await adminFixture();
    try {
      const first = f.reads;
      f.change({stock_qty: 4});
      const hold = deferred(); f.hold(hold);
      f.w.dispatchEvent(new f.w.Event('focus'));
      f.setHidden(false);
      f.timers[0]();
      await tick();
      assert.equal(f.reads, first + 1, 'Foreground events share one pending refresh');
      hold.resolve(); f.hold(null);
      await waitFor(() => f.w.eval('products[0].stock_qty') === 4);
      const loaded = f.reads;
      f.w.openEditor(f.id);
      f.w.document.getElementById('name_en').value = 'Unsaved editor text';
      await f.timers[0]();
      assert.equal(f.reads, loaded);
      assert.equal(f.w.document.getElementById('name_en').value, 'Unsaved editor text');
      f.w.closeEditor();
      f.w.KGNInventoryEditing = () => true;
      await f.timers[0](); assert.equal(f.reads, loaded);
      f.w.KGNInventoryEditing = () => false;
      f.w.KGNAdminOrdersEditing = () => true;
      await f.timers[0](); assert.equal(f.reads, loaded);
      f.w.KGNAdminOrdersEditing = () => false;
      f.setHidden(true); await f.timers[0](); assert.equal(f.reads, loaded);
      f.w.eval('sessionUser=null;'); f.setHidden(false);
      await f.timers[0](); assert.equal(f.reads, loaded);
    } finally {f.close();}
  });

  await check('inventory navigation keeps refresh active while quantity, action and note edits pause it', async () => {
    const f = await adminFixture();
    try {
      f.w.eval(read('admin-inventory-v25.js')); await f.w.loadAdmin();
      const d=f.w.document;
      d.getElementById('invProduct').dispatchEvent(new f.w.Event('change',{bubbles:true}));
      await tick(); assert.equal(f.w.KGNInventoryEditing(),false);
      f.change({stock_qty:3}); const before=f.reads;
      await f.timers[0](); assert.equal(f.reads,before+1);
      assert.match(d.getElementById('invCurrent').textContent,/3/);
      for(const [id,value,event] of [['invQty','2','input'],['invAction','damage','change'],['invNote','Unsaved note','input']]) {
        d.getElementById(id).value=value;
        d.getElementById(id).dispatchEvent(new f.w.Event(event,{bubbles:true}));
        assert.equal(f.w.KGNInventoryEditing(),true,id+' is an active edit');
        const reads=f.reads; await f.timers[0](); assert.equal(f.reads,reads);
        assert.equal(d.getElementById(id).value,value);
        d.getElementById('invQty').value='';d.getElementById('invNote').value='';
        await f.w.loadAdmin();
      }
    }finally{f.close();}
  });

  await check('a late admin refresh cannot overwrite an editor opened while the read was pending', async () => {
    const f = await adminFixture();
    const hold = deferred();
    try {
      f.hold(hold); f.change({name_en: 'WhatsApp version', updated_at: '2026-12-20T01:00:00.000Z'});
      const pending = f.w.refreshAdminForeground();
      await tick();
      f.w.openEditor(f.id);
      f.w.document.getElementById('name_en').value = 'Unsaved local draft';
      hold.resolve(); f.hold(null); await pending;
      assert.equal(f.w.document.getElementById('name_en').value, 'Unsaved local draft');
      assert.equal(f.w.eval('editorRevision'), '2026-12-20T00:00:00.000Z');
    } finally {hold.resolve(); f.close();}
  });

  await check('stale product save/archive preserve unsaved inputs and clean only newly uploaded photos', async () => {
    const f = await adminFixture();
    try {
      f.w.openEditor(f.id);
      f.w.document.getElementById('name_en').value = 'Unsaved local draft';
      f.w.eval('photoItems.push({file:new File(["fixture"],"fixture.png",{type:"image/png"})});');
      f.change({name_en: 'WhatsApp edit', updated_at: '2026-12-20T01:00:00.000Z'});
      await f.w.saveProduct({preventDefault() {}});
      assert.equal(f.row.name_en, 'WhatsApp edit');
      assert.equal(f.w.document.getElementById('name_en').value, 'Unsaved local draft');
      assert.equal(f.w.document.getElementById('productForm').hidden, false);
      assert.match(f.w.document.getElementById('status').textContent, /कहीं और/);
      assert.deepEqual(f.writes[0].filters, [['id', f.id], ['updated_at', '2026-12-20T00:00:00.000Z']]);
      assert.deepEqual(f.removed, f.uploads);
      assert.equal(f.removed.length, 1);
      await f.w.archiveProduct();
      assert.equal(f.row.published, true);
      assert.equal(f.w.document.getElementById('productForm').hidden, false);
      f.w.closeEditor(); await f.w.loadAdmin(); f.w.openEditor(f.id);
      f.w.document.getElementById('name_en').value = 'Reviewed new edit';
      await f.w.saveProduct({preventDefault() {}});
      assert.equal(f.row.name_en, 'Reviewed new edit');
      assert.equal(f.w.document.getElementById('productForm').hidden, true);
    } finally {f.close();}
  });

  await check('same-owner catalogue refresh updates all loaded history pages and bill/payment links', async () => {
    const rows = Array.from({length: 22}, (_, n) => history.order(n + 1));
    let paid = false;
    const f = history.fixture({rpc: (name, args) => {
      if (name === 'kgn_my_bill_availability') return {data: paid ? args.p_order_ids : [], error: null};
      const start = args.p_before_id ? rows.findIndex(row => row.id === args.p_before_id) + 1 : 0;
      return {data: rows.slice(start, start + 21).map(row => ({...row, payment_status: paid ? 'paid' : 'unpaid'})), error: null};
    }});
    try {
      visibility(f.w);
      await f.ready(); await f.byId('kgnMyOrdersOlder').onclick(); await f.ready();
      assert.equal(f.cards().length, 22);
      paid = true;
      f.setOwner('fixture-owner-a'); await f.ready();
      assert.equal(f.cards().length, 22, 'Automatic refresh retains previously loaded pages');
      history.oneReceiptLink(f.card(rows[21]), rows[21], 'View bill');
      assert.ok([...f.card(rows[21]).querySelectorAll('p')].some(node => node.textContent === 'Paid'));
      assert.ok(f.calls.filter(call => call.name === 'kgn_my_bill_availability').every(call => call.args.p_order_ids.length <= 20));
    } finally {f.close();}
  });

  await check('checkout settings refresh preserves buyer/OTP controls while tracking receives external payment', async () => {
    const dom = new JSDOM(read('index.html'), {url: 'https://fixture.invalid/index.html', runScripts: 'outside-only'});
    const w = dom.window;
    w.eval = code => vm.runInContext(code, dom.getInternalVMContext());
    await tick(); visibility(w);
    w.scrollTo = () => {}; w.HTMLElement.prototype.scrollIntoView = () => {};
    w.eval(read('customer.js'));
    const id = '11111111-1111-4111-8111-111111111111';
    let paid = false, tracks = 0, pendingTrack = null;
    const cfg = {orders_enabled: true, online_enabled: true, cod_enabled: false, direct_checkout_enabled: true, retailer_access_required: true};
    w.fixtureDB = {from: () => ({select: () => ({eq: () => ({maybeSingle: async () => ({data: {...cfg}, error: null})})})}),
      rpc: async () => {tracks++; if(pendingTrack)await pendingTrack.promise; return {data: {id, order_number: 10029, created_at: '2026-12-20T00:00:00Z', status: 'confirmed',
        checkout_mode: 'direct', payment_method: 'online', payment_status: paid ? 'paid' : 'unpaid',
        payment_url: paid ? null : 'https://rzp.io/fixture', subtotal_paise: 10000, shipping_paise: 0,
        delivery_payment: 'courier_collect', items: [], events: []}, error: null};}};
    w.eval('sb=window.fixtureDB;products=[];');
    w.KGNBundle = {getLines: () => [], ready: () => true};
    w.eval(read('commerce.js'));
    try {
      await tick();
      const buyer = w.document.getElementById('kgnBuyer'); buyer.value = 'Unsaved buyer';
      await w.refreshCloud();
      assert.equal(w.document.getElementById('kgnBuyer'), buyer, 'Unchanged settings do not rebuild checkout controls');
      assert.equal(buyer.value, 'Unsaved buyer');
      w.document.getElementById('kgnTrackId').value = id;
      w.document.getElementById('kgnTrackKey').value = 'a'.repeat(64);
      pendingTrack = deferred();
      const firstTrack = w.document.getElementById('kgnTrackForm').onsubmit({preventDefault() {}});
      await waitFor(() => tracks === 1);
      w.document.getElementById('kgnTrackId').value = 'invalid';
      await w.document.getElementById('kgnTrackForm').onsubmit({preventDefault() {}});
      w.document.getElementById('kgnTrackId').value = id;
      pendingTrack.resolve(); pendingTrack = null; await firstTrack;
      assert.equal(w.document.getElementById('kgnTrackSubmit').disabled, false, 'Invalid input cannot strand an active tracking request');
      paid = true;
      w.document.dispatchEvent(new w.CustomEvent('kgn:retailer-profile', {detail: null}));
      await waitFor(() => tracks === 2 && !w.document.getElementById('kgnTrackSubmit').disabled);
      assert.match(w.document.getElementById('kgnTrackResult').textContent, /Payment verified/);
      assert.equal(w.document.querySelector('#kgnTrackResult a[href="https://rzp.io/fixture"]'), null);
      assert.ok(w.document.querySelector('#kgnTrackResult a[href="./receipt.html?order=' + id + '"]'));
      w.document.getElementById('kgnTrackKey').value = 'b'.repeat(64);
      w.document.dispatchEvent(new w.CustomEvent('kgn:retailer-profile', {detail: null})); await tick();
      assert.equal(tracks, 2, 'Typing another private key does not submit it automatically');
    } finally {w.close();}
  });

  await check('an open bundle follows refreshed price/size data and closes after unpublication', async () => {
    const dom = new JSDOM(read('index.html'), {url: 'https://fixture.invalid/index.html', runScripts: 'outside-only'});
    const w = dom.window;
    w.eval = code => vm.runInContext(code, dom.getInternalVMContext());
    await tick();
    w.scrollTo=()=>{};
    w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    w.HTMLDialogElement.prototype.close=function(){this.open=false;};
    w.eval(read('customer.js'));
    const id='11111111-1111-4111-8111-111111111111';
    const raw={id,size_options:['M'],pack_options:[3],size_rates:{M:100},size_original_rates:{}};
    w.fixtureProduct={id,name:{hi:'नमूना',en:'Fixture garment'},category:'ladies',unit:'piece',moq:3};
    w.eval('products=[window.fixtureProduct];cloudConfigured=true;sb={};window.refreshCloud=async()=>{};window.renderAll=()=>{};');
    w.eval(read('size-stock-ui.js'));
    w.fixtureStockRPC=async(name,args)=>{
      assert.equal(name,'kgn_size_stock_read');assert.deepEqual(Array.from(args.p_ids),[id]);
      return {data:[{id,managed:false,total_available:12,available:Object.fromEntries(raw.size_options.map(size=>[size,null]))}],error:null};
    };
    w.eval('sb.rpc=window.fixtureStockRPC;');
    w.KGNRetailer={allowed:()=>true,rows:()=>[raw]};
    w.eval(read('customer-bundles.js'));
    try{
      await w.refreshCloud();
      const button=w.document.createElement('button');button.dataset.add=id;w.document.body.append(button);button.click();
      w.document.querySelector('[data-kgn-size="M"]').click();
      const dialog=w.document.getElementById('kgnBundleDialog');
      assert.equal(dialog.open,true);assert.match(dialog.textContent,/100/);
      raw.size_rates={M:250};
      w.eval('products=products.map(item=>({...item}));');
      await w.refreshCloud();
      assert.match(dialog.textContent,/250/);
      assert.equal(w.document.querySelector('[data-kgn-size="M"]').getAttribute('aria-pressed'),'true');
      raw.size_options=['L'];raw.size_rates={L:300};w.eval('products=products.map(item=>({...item}));');
      await w.refreshCloud();
      assert.equal(w.document.querySelector('[data-kgn-size="M"]'),null);
      assert.equal(w.document.querySelector('[data-kgn-size="L"]').getAttribute('aria-pressed'),'false');
      w.eval('products=[];');await w.refreshCloud();assert.equal(dialog.open,false);
    }finally{w.close();}
  });

  await check('foreground receipt refresh updates unpaid payment evidence and stops after verified payment', async () => {
    const f = receipts.receiptFixture({payment_verified: false, payment_status: 'unpaid', paid_at: null}, undefined, {issued: true});
    try {
      const setHidden = visibility(f.dom.window);
      await f.load();
      assert.equal(f.dom.window.document.getElementById('paidMark').hidden, true);
      const initial = f.calls.length;
      setHidden(true); f.dom.window.dispatchEvent(new f.dom.window.Event('focus')); await tick();
      assert.equal(f.calls.length, initial);
      f.order.payment_verified = true; f.order.payment_status = 'paid'; f.order.paid_at = '2026-12-20T01:00:00Z';
      setHidden(false);
      await waitFor(() => !f.dom.window.document.getElementById('paidMark').hidden);
      assert.equal(f.calls.length, initial + 2);
      f.dom.window.dispatchEvent(new f.dom.window.Event('focus')); await tick();
      assert.equal(f.calls.length, initial + 2, 'A verified immutable bill needs no payment poll');
    } finally {f.dom.window.close();}
  });

  await check('automatic receipt refresh does not interrupt pending print or read after logout', async () => {
    const ready = deferred();
    const options = {issued: true, signedOut: false, decodeImage: () => ready.promise};
    const f = receipts.receiptFixture({payment_verified: false, payment_status: 'unpaid', paid_at: null}, undefined, options);
    try {
      visibility(f.dom.window); await f.load();
      const count = f.calls.length;
      let prints = 0; f.dom.window.print = () => {prints++;};
      const printing = f.dom.window.document.getElementById('print').onclick();
      await tick();
      f.dom.window.dispatchEvent(new f.dom.window.Event('focus')); await tick();
      assert.equal(f.calls.length, count);
      ready.resolve(); await printing; assert.equal(prints, 1);
      options.signedOut = true; await f.load('SIGNED_OUT');
      f.dom.window.dispatchEvent(new f.dom.window.Event('focus')); await tick();
      assert.equal(f.calls.length, count);
      assert.equal(f.dom.window.document.getElementById('receipt').hidden, true);
    } finally {ready.resolve(); f.dom.window.close();}
  });

  console.log(`${passed} local app-sync scenarios passed; ${failed} failed`);
  if (failed) process.exitCode = 1;
})().catch(error => {console.error(error); process.exitCode = 1;});
