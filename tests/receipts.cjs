// Local-only regression coverage: every provider and database call is a fixture.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const ts = require('typescript');
const {JSDOM} = require('jsdom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const id = '11111111-1111-4111-8111-111111111111';
const claim = '22222222-2222-4222-8222-222222222222';
const execution = '33333333-3333-4333-8333-333333333333';
const route = {id: '44444444-4444-4444-8444-444444444444', key: 'a'.repeat(64)};
// Synthetic one-pixel PNG: never load or embed the real private signer images.
const signerPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS3sAAAAASUVORK5CYII=', 'base64');
const signerBase64 = signerPng.toString('base64');
const signerHash = crypto.createHash('sha256').update(signerPng).digest('hex');
const job = {
  order_id: id, order_number: 10029, audience: 'customer', dispatch_claim: claim,
  phone: '919000000000', recipient_name: ' Test retailer ', amount_paise: 12345, route,
};
let passed = 0;
let failed = 0;
let frontendPhase = false;

function dispatcher(options = {}) {
  let handler;
  const sends = [], calls = [];
  const db = {
    rpc: async (name, args) => {
      calls.push({name, args});
      if (name === 'kgn_claim_order_whatsapp') return {data: options.jobs ?? [job]};
      assert.equal(name, 'kgn_finish_order_whatsapp');
      return {data: options.finished ?? true};
    },
  };
  const source = read('supabase/functions/kgn-order-whatsapp-dispatch/index.ts').replace(/^import[^\n]*\n/, '');
  const code = ts.transpileModule(source, {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None},
    reportDiagnostics: true,
  });
  assert.equal((code.diagnostics || []).filter(item => item.category === ts.DiagnosticCategory.Error).length, 0);
  vm.runInNewContext(code.outputText, {
    Deno: {env: {get: () => 'fixture'}, serve: fn => {handler = fn;}},
    createClient: () => db, crypto: crypto.webcrypto, TextEncoder, Uint8Array,
    URL, Response, Request, AbortSignal,
    fetch: async (url, init) => {
      sends.push({url, init, body: JSON.parse(init.body)});
      if (options.timeout) throw new Error('Fixture timeout');
      if (options.invalidJSON) return new Response('not-json', {status: 200});
      return Response.json(options.response ?? {success: true, data: {executionId: execution}}, {status: options.httpStatus ?? 200});
    },
  });
  return {
    sends, calls,
    run: () => handler(new Request('https://fixture.invalid/dispatch', {
      method: 'POST', headers: {'x-kgn-dispatch-time': '1797735600', 'x-kgn-dispatch-signature': 'b'.repeat(64)},
    })),
  };
}

async function check(name, fn) {
  if (process.argv.includes('--frontend') && !frontendPhase) return;
  if (process.env.RECEIPT_TEST_FILTER && !name.includes(process.env.RECEIPT_TEST_FILTER)) return;
  try {
    await fn();
    passed++;
    console.log('PASS', name);
  } catch (error) {
    failed++;
    console.error('FAIL', name, '\n' + error.stack);
  }
}

function receiptFixture(overrides = {}, search = '?order=' + id, options = {}) {
  // Use the shipped template, but never run its external scripts or load resources.
  const dom = new JSDOM(read('receipt.html'), {
    url: 'https://fixture.invalid/receipt.html' + search, runScripts: 'outside-only',
  });
  const calls = [];
  const imageDecodes = [];
  const decodedImages = new WeakMap();
  let authEvent;
  const issued = options.issued ? {
    bill_issued: true, issue_date: '2026-12-20', template_version: 'composition-v1',
    billing_state_code: '09', shipping_paise: 0, delivery_payment: 'courier_collect',
    supplier: {gstin: '09AXKPA0346E1ZV', signer_version: 'fixture-v1', signature_sha256: signerHash, stamp_sha256: signerHash},
    recipient: {name: 'Fixture retailer', address: 'Fixture billing street', gstin: 'Unregistered', registration: 'unregistered', state_code: '09'},
    delivery_recipient: {address: 'Fixture delivery street', city: 'Fixture City', pincode: '272175'},
    items: [{name: 'Fixture item', sku: 'TEST', size: 'M', hsn: '6206', quantity: 3, rate_paise: 4115}],
  } : {};
  const order = {
    id, order_number: 10029, paid_at: '2026-12-18T16:42:00Z',
    payment_verified: true, payment_status: 'paid', payment_method: 'online',
    items: [{name: 'Fixture item', sku: 'TEST', size: 'M', quantity: 3, rate_paise: 4115}],
    subtotal_paise: 12345, shipping_paise: 1205, delivery_payment: 'included', ...issued, ...overrides,
  };
  const client = {
    auth: {
      getSession: async () => ({data: {session: options.signedOut ? null : {user: {id: options.userId || 'fixture-user'}}}}),
      onAuthStateChange: fn => {authEvent = fn;},
    },
    rpc: async (name, args) => {
      calls.push({name, args});
      if (name === 'kgn_read_bill_signer_assets') {
        return {data: {version: 'fixture-v1', signature_png: signerBase64, stamp_png: signerBase64}};
      }
      return {data: options.unavailable ? null : Object.hasOwn(options, 'response') ? options.response : order};
    },
  };
  Object.defineProperties(dom.window.HTMLImageElement.prototype, {
    complete: {configurable: true, get() {
      const src = this.getAttribute('src');
      return !src || decodedImages.get(this) === src;
    }},
    naturalWidth: {configurable: true, get() {
      const src = this.getAttribute('src');
      return src && decodedImages.get(this) === src ? 128 : 0;
    }},
  });
  dom.window.HTMLImageElement.prototype.decode = async function () {
    const src = this.getAttribute('src');
    if (!src) throw new Error('Fixture image has no source');
    imageDecodes.push(this.id);
    if (options.decodeImage) await options.decodeImage(this);
    decodedImages.set(this, src);
  };
  dom.window.KGN_CLOUD_CONFIG = {url: 'https://fixture.invalid', publishableKey: 'fixture'};
  dom.window.supabase = {createClient: () => client};
  Object.defineProperty(dom.window, 'crypto', {configurable: true, value: crypto.webcrypto});
  dom.window.eval(read('composition-bill.js'));
  dom.window.eval(read('receipt.js'));
  return {dom, calls, order, imageDecodes, emitAuth: event => {if (authEvent) authEvent(event);}, load: async (event = 'INITIAL_SESSION') => {
    if (authEvent) authEvent(event);
    await new Promise(resolve => dom.window.setTimeout(resolve, 0));
    // Issued receipts await private PNG digest verification before becoming visible.
    for (let attempts = 0; attempts < 200 && dom.window.document.getElementById('status').textContent === 'रसीद खोली जा रही है…'; attempts++) {
      await new Promise(resolve => dom.window.setTimeout(resolve, 5));
    }
    assert.notEqual(dom.window.document.getElementById('status').textContent, 'रसीद खोली जा रही है…', 'Receipt fixture must finish loading');
  }};
}

(async () => {
  await check('WhatsApp payload uses short order number and exact rupees; finish retains UUID and claim', async () => {
    const f = dispatcher();
    const response = await f.run();
    assert.equal(response.status, 200);
    assert.equal(f.sends.length, 1);
    assert.equal(f.sends[0].body.order_id, '10029');
    assert.equal(f.sends[0].body.amount, '123.45');
    assert.equal(f.sends[0].body.name, 'Test retailer');
    assert.equal(f.sends[0].init.redirect, 'error');
    const finished = f.calls.find(call => call.name === 'kgn_finish_order_whatsapp');
    assert.equal(finished.args.p_order_id, id);
    assert.equal(finished.args.p_claim, claim);
    assert.equal(finished.args.p_result, 'accepted');
    assert.equal(finished.args.p_http_status, 200);
    assert.equal(finished.args.p_provider_reference, execution);
  });

  await check('legacy job without a display number retains its UUID', async () => {
    const f = dispatcher({jobs: [{...job, order_number: undefined}]});
    await f.run();
    assert.equal(f.sends[0].body.order_id, id);
  });

  await check('empty database claim result triggers no provider send', async () => {
    const f = dispatcher({jobs: []});
    assert.deepEqual(await (await f.run()).json(), {claimed: 0, accepted: 0, needs_attention: 0});
    assert.equal(f.sends.length, 0);
    assert.equal(f.calls.length, 1);
  });

  for (const [name, options, state] of [
    ['timeout', {timeout: true}, 'review'],
    ['server error', {httpStatus: 500}, 'review'],
    ['unreadable response', {invalidJSON: true}, 'review'],
    ['success without execution evidence', {response: {success: true}}, 'review'],
    ['provider did not accept', {response: {success: false}}, 'review'],
    ['explicit rate limit', {httpStatus: 429}, 'retry'],
    ['explicit rejection', {httpStatus: 403}, 'rejected'],
  ]) {
    await check(name + ' records the correct state without resending in the same invocation', async () => {
      const f = dispatcher(options);
      await f.run();
      assert.equal(f.sends.length, 1);
      const finished = f.calls.find(call => call.name === 'kgn_finish_order_whatsapp');
      assert.equal(finished.args.p_result, state);
      assert.equal(finished.args.p_provider_reference, null);
    });
  }

  await check('invalid paise amount never reaches the provider', async () => {
    const f = dispatcher({jobs: [{...job, amount_paise: 123.45}]});
    await f.run();
    assert.equal(f.sends.length, 0);
    assert.equal(f.calls.find(call => call.name === 'kgn_finish_order_whatsapp').args.p_result, 'review');
  });

  await check('failed finish acknowledgment is reported for review without sending twice', async () => {
    const f = dispatcher({finished: false});
    assert.equal((await (await f.run()).json()).needs_attention, 1);
    assert.equal(f.sends.length, 1);
  });

  frontendPhase = true;

  await check('automatic issued unpaid bill renders exact amount with private marks and no PAID claim', async () => {
    const {dom, calls, load} = receiptFixture({payment_verified: false, payment_status: 'unpaid', paid_at: null}, '?order=10029', {issued: true});
    try {
      await load();
      const d = dom.window.document;
      assert.equal(d.getElementById('receipt').hidden, false);
      assert.equal(d.getElementById('paidMark').hidden, true);
      assert.equal(d.getElementById('paidAt').textContent, '');
      assert.equal(d.getElementById('paidAtRow').hidden, true);
      assert.match(d.getElementById('paymentStatus').textContent, /भुगतान बाकी/);
      assert.equal(d.getElementById('amountDue').textContent, '₹123.45');
      assert.equal(d.getElementById('total').textContent, '₹123.45');
      assert.equal(d.getElementById('issueDate').textContent, '2026-12-20');
      assert.equal(d.getElementById('issuerMarks').hidden, false);
      assert.equal(calls[1].name, 'kgn_read_bill_signer_assets');
      let prints = 0;
      dom.window.print = () => prints++;
      await d.getElementById('print').onclick();
      assert.equal(prints, 1);
    } finally {dom.window.close();}
  });

  await check('automatic bill PAID requires explicit boolean verification and ignores stale payment dates', async () => {
    for (const verified of [false, undefined, 'true']) {
      const {dom, load} = receiptFixture({payment_verified: verified, payment_status: 'paid'}, '?order=10029', {issued: true});
      try {
        await load();
        const d = dom.window.document;
        assert.equal(d.getElementById('receipt').hidden, false);
        assert.equal(d.getElementById('paidMark').hidden, true);
        assert.equal(d.getElementById('paidAt').textContent, '');
        assert.match(d.getElementById('paymentStatus').textContent, /उपलब्ध नहीं/);
        assert.match(d.getElementById('amountDue').textContent, /उपलब्ध नहीं/);
      } finally {dom.window.close();}
    }
  });

  await check('automatic bill payment overlay can become paid without changing the issued legal fields', async () => {
    const {dom, order, load} = receiptFixture({payment_verified: false, payment_status: 'unpaid', paid_at: null}, '?order=10029', {issued: true});
    try {
      await load();
      const d = dom.window.document;
      const before = ['billNo', 'issueDate', 'recipientName', 'recipientAddress', 'total'].map(key => d.getElementById(key).textContent);
      Object.assign(order, {payment_verified: true, payment_status: 'paid', paid_at: '2026-12-20T08:00:00Z'});
      await d.getElementById('retry').onclick();
      assert.equal(d.getElementById('paidMark').hidden, false);
      assert.equal(d.getElementById('paidAtRow').hidden, false);
      assert.equal(d.getElementById('amountDue').textContent, '₹0.00');
      assert.deepEqual(['billNo', 'issueDate', 'recipientName', 'recipientAddress', 'total'].map(key => d.getElementById(key).textContent), before);
    } finally {dom.window.close();}
  });

  await check('automatic bill accepts pending WhatsApp delivery without inventing a shipping address', async () => {
    const {dom, load} = receiptFixture({delivery_recipient: {pending: true}, payment_verified: false, payment_status: 'unpaid', paid_at: null}, '?order=10029', {issued: true});
    try {
      await load();
      const d = dom.window.document;
      assert.equal(d.getElementById('receipt').hidden, false);
      assert.match(d.getElementById('deliveryAddress').textContent, /देना बाकी/);
      assert.equal(d.getElementById('recipientAddress').textContent, 'Fixture billing street');
      assert.doesNotMatch(d.getElementById('deliveryAddress').textContent, /Fixture/);
    } finally {dom.window.close();}
  });

  await check('automatic pending bill shows safe retryable status without receipt, signer or print', async () => {
    for (const reason of ['billing_profile_required', 'hsn_required', 'signer_not_ready', '<img src=x onerror=alert(1)>']) {
      const {dom, calls, load} = receiptFixture({}, '?order=10029', {response: {bill_pending: true, order_number: 10029, reason}});
      try {
        await load();
        const d = dom.window.document;
        assert.equal(d.getElementById('receipt').hidden, true);
        assert.equal(d.getElementById('signIn').hidden, true);
        assert.match(d.getElementById('status').textContent, /10029/);
        assert.doesNotMatch(d.getElementById('status').textContent, /भुगतान रसीद उपलब्ध नहीं|<img/);
        assert.equal(d.getElementById('retry').closest('[hidden]'), null);
        assert.equal(calls.length, 1);
        assert.equal(d.getElementById('issuerSignature').getAttribute('src'), null);
        assert.equal(d.getElementById('paidMark').hidden, true);
        let prints = 0;
        dom.window.print = () => prints++;
        await d.getElementById('print').onclick();
        assert.equal(prints, 0);
      } finally {dom.window.close();}
    }
  });

  await check('automatic pending bill status clears synchronously on logout or account change', async () => {
    for (const event of ['SIGNED_OUT', 'SIGNED_IN', 'INITIAL_SESSION']) {
      const {dom, emitAuth, load} = receiptFixture({}, '?order=10029', {response: {bill_pending: true, order_number: 10029, reason: 'awaiting_automation'}});
      try {
        await load();
        const d = dom.window.document;
        assert.match(d.getElementById('status').textContent, /10029/);
        emitAuth(event);
        assert.equal(d.getElementById('status').textContent, '');
        assert.equal(d.getElementById('receipt').hidden, true);
        assert.equal(d.getElementById('paidMark').hidden, true);
      } finally {dom.window.close();}
    }
  });

  await check('receipt URL and RPC keep the UUID while rendered number and paid total are exact', async () => {
    const {dom, calls, load} = receiptFixture();
    try {
      await load();
      const d = dom.window.document;
      assert.equal(calls.length, 1);
      assert.equal(calls[0].name, 'kgn_app_payment_receipt');
      assert.equal(calls[0].args.p_id, id);
      assert.equal(d.getElementById('orderId').textContent, '10029');
      assert.equal(d.getElementById('subtotal').textContent, '₹123.45');
      assert.equal(d.getElementById('shipping').textContent, '₹12.05');
      assert.equal(d.getElementById('total').textContent, '₹135.50');
      assert.equal(d.getElementById('receipt').hidden, false);
    } finally {dom.window.close();}
  });

  await check('courier-collect receipt keeps freight separate and legacy UUID display still works', async () => {
    const {dom, load} = receiptFixture({order_number: undefined, shipping_paise: 0, delivery_payment: 'courier_collect'});
    try {
      await load();
      const d = dom.window.document;
      assert.equal(d.getElementById('orderId').textContent, id);
      assert.equal(d.getElementById('billNo').textContent.trim(), '');
      assert.equal(d.getElementById('shipping').textContent, 'कूरियर को अलग से दें');
      assert.equal(d.getElementById('total').textContent, '₹123.45');
    } finally {dom.window.close();}
  });

  await check('numeric receipt URL uses authenticated numbered RPC and renders the correct amount', async () => {
    const {dom, calls, load} = receiptFixture({}, '?order=10029');
    try {
      await load();
      assert.equal(calls.length, 1);
      assert.equal(calls[0].name, 'kgn_app_payment_receipt_number');
      assert.equal(calls[0].args.p_order_number, '10029');
      assert.equal(dom.window.document.getElementById('orderId').textContent, '10029');
      assert.equal(dom.window.document.getElementById('total').textContent, '₹135.50');
      assert.equal(dom.window.document.getElementById('receipt').hidden, false);
    } finally {dom.window.close();}
  });

  await check('numbered receipt keeps signed-out and wrong-owner results private', async () => {
    for (const options of [{signedOut: true}, {unavailable: true}]) {
      const {dom, calls, load} = receiptFixture({}, '?order=10029', options);
      try {
        await load();
        assert.equal(calls.length, options.signedOut ? 0 : 1);
        assert.equal(dom.window.document.getElementById('receipt').hidden, true);
        assert.equal(dom.window.document.getElementById('orderId').textContent, '');
        assert.equal(dom.window.document.getElementById('signIn').hidden, false);
        assert.equal(dom.window.document.getElementById('paidMark').hidden, true);
        assert.equal(dom.window.document.getElementById('issuerMarks').hidden, true);
        for (const imageId of ['issuerSignature', 'issuerStamp']) {
          assert.equal(dom.window.document.getElementById(imageId).hasAttribute('src'), false);
        }
      } finally {dom.window.close();}
    }
  });

  await check('malformed numeric receipt identifiers make no database request', async () => {
    for (const value of ['1002', '010029', '10029.5', '10029abc', '1e5', '1000000000000000']) {
      const {dom, calls, load} = receiptFixture({}, '?order=' + value);
      try {
        await load();
        assert.equal(calls.length, 0);
        assert.equal(dom.window.document.getElementById('receipt').hidden, true);
      } finally {dom.window.close();}
    }
  });

  await check('composition bill keeps the declaration, verified supplier and stable order-number bill series in draft', async () => {
    const {dom, load} = receiptFixture({
      bill_of_supply: {status: 'issued', number: 'FAKE-BILL-999', issue_date: '2099-01-01'},
      cgst_paise: 100, sgst_paise: 100, igst_paise: 200,
    });
    try {
      await load();
      const d = dom.window.document;
      const declaration = 'composition taxable person, not eligible to collect tax on supplies';
      const declarationNode = [...d.body.querySelectorAll('*')]
        .find(node => node.textContent.trim() === declaration);
      assert.ok(declarationNode, 'The exact declaration is visible in the bill header');
      assert.ok(declarationNode.compareDocumentPosition(d.getElementById('items')) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
        'The declaration precedes the line-item table');
      for (const value of ['09AXKPA0346E1ZV', 'Ground Floor', 'Haji Islam Market', 'Nedula Chauraha',
        'Khalilabad', 'Sant Kabir Nagar', '272175']) assert.ok(d.body.textContent.includes(value), value);
      assert.equal(d.getElementById('billState').textContent.trim(), 'प्रारूप — अंतिम बिल नहीं');
      assert.match(d.getElementById('billNotice').textContent, /पुष्टि बाकी/);
      assert.equal(d.getElementById('billNo').textContent.trim(), '10029');
      assert.equal(d.getElementById('issueDate').textContent.trim(), '');
      assert.equal(d.getElementById('orderId').textContent, '10029');
      assert.ok(d.getElementById('paidAt').textContent.trim(), 'The payment date remains separate from the unissued bill date');
      assert.doesNotMatch(d.body.textContent, /FAKE-BILL-999|2099-01-01/);
      const taxLabels = [...d.querySelectorAll('dt,th')].map(node => node.textContent).join(' ');
      assert.doesNotMatch(taxLabels, /\b(?:CGST|SGST|IGST)\b/i);
      assert.doesNotMatch(d.body.textContent, /\bGST\s*[:=]?\s*0\s*%/i);
      await d.getElementById('retry').onclick();
      let prints = 0;
      dom.window.print = () => {prints++;};
      await d.getElementById('print').onclick();
      await d.getElementById('print').onclick();
      assert.equal(prints, 2);
      assert.equal(d.getElementById('billNo').textContent.trim(), '10029');
      assert.equal(d.getElementById('issueDate').textContent.trim(), '');
    } finally {dom.window.close();}
  });

  await check('composition bill renders recipient details as text and never invents a recipient GSTIN', async () => {
    const recipient = {
      name: '<img src=x onerror="window.receiptInjected=true">',
      address: '<svg onload="window.receiptInjected=true">Fixture Street</svg>',
      city: '<script>window.receiptInjected=true</script>',
      pincode: '272175',
    };
    const {dom, load} = receiptFixture({recipient});
    try {
      await load();
      const d = dom.window.document;
      assert.equal(d.getElementById('receipt').hidden, false);
      assert.equal(d.getElementById('recipientName').textContent, recipient.name);
      const address = d.getElementById('recipientAddress');
      for (const key of ['address', 'city', 'pincode']) assert.ok(address.textContent.includes(recipient[key]));
      assert.equal(d.getElementById('recipientName').querySelector('img,svg,script'), null);
      assert.equal(address.querySelector('img,svg,script'), null);
      assert.equal(dom.window.receiptInjected, undefined);
      assert.equal(d.getElementById('recipientGstin').textContent.trim(), 'दर्ज नहीं है');
    } finally {dom.window.close();}
  });

  await check('legacy paid receipt marks missing recipient and HSN as unrecorded instead of guessing', async () => {
    const {dom, load} = receiptFixture();
    try {
      await load();
      const d = dom.window.document;
      for (const field of ['recipientName', 'recipientAddress', 'recipientGstin']) {
        assert.equal(d.getElementById(field).textContent.trim(), 'दर्ज नहीं है');
      }
      const headers = [...d.querySelectorAll('table thead th')];
      const hsnIndex = headers.findIndex(node => /HSN/i.test(node.textContent));
      assert.ok(hsnIndex >= 0, 'HSN has a distinct column');
      const row = d.getElementById('items').rows[0];
      assert.equal(row.cells[hsnIndex].textContent.trim(), 'दर्ज नहीं है');
      assert.equal(d.getElementById('billState').textContent.trim(), 'प्रारूप — अंतिम बिल नहीं');
    } finally {dom.window.close();}
  });

  await check('composition bill keeps explicit HSN values and refuses malformed codes', async () => {
    const items = [
      {name: 'Fixture A', sku: 'A', size: 'M', quantity: 1, rate_paise: 6000, hsn: '6204'},
      {name: 'Fixture B', sku: 'B', size: 'L', quantity: 1, rate_paise: 6345, hsn: '123'},
    ];
    const {dom, load} = receiptFixture({items});
    try {
      await load();
      const d = dom.window.document;
      const hsnIndex = [...d.querySelectorAll('table thead th')].findIndex(node => /HSN/i.test(node.textContent));
      assert.ok(hsnIndex >= 0);
      const rows = d.getElementById('items').rows;
      assert.equal(rows[0].cells[hsnIndex].textContent.trim(), '6204');
      assert.equal(rows[1].cells[hsnIndex].textContent.trim(), 'दर्ज नहीं है');
      assert.equal(d.getElementById('total').textContent, '₹135.50');
    } finally {dom.window.close();}
  });

  await check('composition bill spells the exact integer-paise amount including paise and Indian grouping', async () => {
    const {dom, load} = receiptFixture();
    try {
      await load();
      const words = dom.window.KGNCompositionBill.amountInWords;
      for (const [paise, expected] of [
        [0, 'Zero Rupees Only'],
        [12345, 'One Hundred Twenty Three Rupees and Forty Five Paise Only'],
        [67500, 'Six Hundred Seventy Five Rupees Only'],
        [67890123, 'Six Lakh Seventy Eight Thousand Nine Hundred One Rupees and Twenty Three Paise Only'],
      ]) assert.equal(words(paise), expected);
      assert.equal(dom.window.document.getElementById('totalWords').textContent,
        'One Hundred Thirty Five Rupees and Fifty Paise Only');
    } finally {dom.window.close();}
  });

  await check('composition bill amount words reject invalid or unsafe paise values', async () => {
    const {dom} = receiptFixture();
    try {
      for (const paise of [-1, 123.45, NaN, Infinity, '67500', Number.MAX_SAFE_INTEGER + 1]) {
        assert.throws(() => dom.window.KGNCompositionBill.amountInWords(paise));
      }
    } finally {dom.window.close();}
  });

  await check('composition bill refuses inconsistent or noninteger money instead of showing a paid total', async () => {
    for (const overrides of [
      {subtotal_paise: 12344},
      {shipping_paise: -1},
      {shipping_paise: 0.5},
      {subtotal_paise: '12345'},
      {items: [{name: 'Fixture', quantity: 3, rate_paise: 4115.5}]},
      {items: [{name: 'Fixture', quantity: 2.5, rate_paise: 4938}]},
      {items: [{name: 'Fixture', quantity: 3, rate_paise: Number.MAX_SAFE_INTEGER}]},
    ]) {
      const {dom, load} = receiptFixture(overrides);
      try {
        await load();
        assert.equal(dom.window.document.getElementById('receipt').hidden, true);
        assert.match(dom.window.document.getElementById('status').textContent, /रसीद|रकम|भुगतान|लोड/);
        assert.equal(dom.window.document.getElementById('paidMark').hidden, true);
        assert.equal(dom.window.document.getElementById('issuerMarks').hidden, true);
      } finally {dom.window.close();}
    }
  });

  await check('receipt logout clears previously rendered private details without another RPC', async () => {
    const options = {signedOut: false};
    const recipient = {
      name: 'Fixture Recipient', address: 'Private Fixture Street 20', city: 'Fixture City',
      pincode: '272175', gstin: '09ABCDE1234F1Z5',
    };
    const {dom, calls, load} = receiptFixture({recipient}, '?order=10029', options);
    try {
      await load();
      const d = dom.window.document;
      assert.equal(calls.length, 1);
      assert.equal(d.getElementById('receipt').hidden, false);
      assert.equal(d.getElementById('recipientName').textContent, recipient.name);
      assert.equal(d.getElementById('recipientGstin').textContent, recipient.gstin);
      assert.equal(d.getElementById('billNo').textContent, '10029');
      assert.ok(d.getElementById('items').childElementCount > 0);
      assert.equal(d.getElementById('paidMark').hidden, false);
      assert.equal(d.getElementById('issuerMarks').hidden, true, 'A verified paid draft has no authorised marks');

      options.signedOut = true;
      await load('SIGNED_OUT');
      assert.equal(d.getElementById('receipt').hidden, true);
      assert.equal(calls.length, 1, 'Signing out must not fetch another receipt');
      for (const field of ['recipientName', 'recipientAddress', 'recipientGstin', 'deliveryAddress',
        'orderId', 'billNo', 'paidAt', 'subtotal', 'shipping', 'total', 'totalWords', 'items']) {
        assert.equal(d.getElementById(field).textContent.trim(), '', field + ' was cleared');
      }
      assert.equal(d.getElementById('items').childElementCount, 0);
      assert.equal(d.getElementById('paidMark').hidden, true);
      assert.equal(d.getElementById('issuerMarks').hidden, true);
      for (const imageId of ['issuerSignature', 'issuerStamp']) {
        assert.equal(d.getElementById(imageId).hasAttribute('src'), false);
      }
    } finally {dom.window.close();}
  });

  await check('issued marks attach through the private RPC and PAID requires the authenticated receipt result', async () => {
    const {dom, calls, order, imageDecodes, load} = receiptFixture({}, '?order=' + id, {issued: true});
    try {
      const d = dom.window.document;
      let prints = 0;
      dom.window.print = () => {prints++;};
      assert.equal(d.getElementById('paidMark').hidden, true);
      assert.equal(d.getElementById('issuerMarks').hidden, true);
      for (const imageId of ['issuerSignature', 'issuerStamp']) {
        assert.equal(d.getElementById(imageId).hasAttribute('src'), false);
      }

      dom.window.KGNCompositionBill.render(order);
      assert.equal(d.getElementById('issuerMarks').hidden, true);
      assert.equal(d.getElementById('paidMark').hidden, true);
      assert.equal(calls.length, 0, 'The presentation helper does not verify a payment');
      await d.getElementById('print').onclick();
      assert.equal(prints, 0, 'A hidden, helper-only preview cannot be printed as the verified receipt');
      assert.equal(imageDecodes.length, 0);

      await load();
      assert.equal(calls.length, 2);
      assert.equal(calls[1].name, 'kgn_read_bill_signer_assets');
      assert.equal(calls[1].args.p_reference, id);
      assert.equal(d.getElementById('receipt').hidden, false);
      assert.equal(d.getElementById('paidMark').hidden, false);
      assert.equal(d.getElementById('issuerMarks').hidden, false);
      assert.equal(d.getElementById('issuerSignature').src, 'data:image/png;base64,' + signerBase64);
      assert.equal(d.getElementById('issuerStamp').src, 'data:image/png;base64,' + signerBase64);
      assert.equal(d.getElementById('billState').textContent.trim(), 'जारी किया गया Bill of Supply');
    } finally {dom.window.close();}
  });

  await check('issuer marks prevent printing when either image fails or has no source', async () => {
    for (const imageId of ['issuerSignature', 'issuerStamp']) {
      for (const failure of ['decode', 'missing-source']) {
        const options = {issued: true, decodeImage: async image => {
          if (failure === 'decode' && image.id === imageId) throw new Error('Fixture asset load failed');
        }};
        const {dom, load} = receiptFixture({}, '?order=' + id, options);
        try {
          await load();
          const d = dom.window.document;
          let prints = 0;
          dom.window.print = () => {prints++;};
          if (failure === 'missing-source') d.getElementById(imageId).removeAttribute('src');
          await d.getElementById('print').onclick();
          assert.equal(prints, 0, failure + ': ' + imageId);
          assert.equal(d.getElementById('print').disabled, false);
          assert.ok(d.getElementById('status').textContent.trim(), 'The user can see the image-loading failure');
        } finally {dom.window.close();}
      }
    }
  });

  await check('issuer marks wait for image readiness and suppress a duplicate pending print', async () => {
    let release;
    const ready = new Promise(resolve => {release = resolve;});
    const {dom, calls, imageDecodes, load} = receiptFixture({}, '?order=' + id, {issued: true, decodeImage: () => ready});
    try {
      await load();
      const d = dom.window.document;
      const button = d.getElementById('print');
      let prints = 0;
      dom.window.print = () => {prints++;};
      const first = button.onclick();
      const duplicate = button.onclick();
      assert.equal(prints, 0);
      assert.equal(button.disabled, true);
      release();
      await Promise.all([first, duplicate]);
      assert.equal(prints, 1);
      assert.equal(button.disabled, false);
      assert.ok(imageDecodes.includes('issuerSignature'));
      assert.ok(imageDecodes.includes('issuerStamp'));
      assert.equal(calls.length, 2, 'Printing neither refetches nor creates an order');
      assert.equal(d.getElementById('billNo').textContent, '10029');
    } finally {dom.window.close();}
  });

  await check('issuer marks cancel a pending print immediately when auth state changes', async () => {
    for (const event of ['SIGNED_OUT', 'SIGNED_IN', 'INITIAL_SESSION']) {
      let release;
      const ready = new Promise(resolve => {release = resolve;});
      const options = {issued: true, signedOut: false, userId: 'fixture-user', decodeImage: () => ready};
      const {dom, calls, imageDecodes, load, emitAuth} = receiptFixture({}, '?order=' + id, options);
      try {
        await load();
        const d = dom.window.document;
        assert.equal(d.getElementById('receipt').hidden, false);
        let prints = 0;
        dom.window.print = () => {prints++;};
        const pending = d.getElementById('print').onclick();
        await Promise.resolve();
        assert.ok(imageDecodes.length > 0, 'Image decoding is pending before ' + event);
        options.signedOut = event === 'SIGNED_OUT';
        options.userId = 'fixture-other-user';
        options.unavailable = true;
        emitAuth(event);
        assert.equal(d.getElementById('receipt').hidden, true, event + ' hides the old receipt synchronously');
        // Resolve pending image work before the auth event's deferred session reload.
        release();
        await pending;
        await new Promise(resolve => dom.window.setTimeout(resolve, 0));
        assert.equal(prints, 0, event + ' cannot print the old receipt');
        assert.equal(calls.length, event === 'SIGNED_OUT' ? 2 : 3);
        assert.equal(d.getElementById('receipt').hidden, true);
        assert.equal(d.getElementById('paidMark').hidden, true);
        assert.equal(d.getElementById('issuerMarks').hidden, true);
        for (const imageId of ['issuerSignature', 'issuerStamp']) {
          assert.equal(d.getElementById(imageId).hasAttribute('src'), false);
        }
      } finally {release(); dom.window.close();}
    }
  });

  await check('issuer marks cancel an old pending print after a newer receipt request', async () => {
    let release;
    const ready = new Promise(resolve => {release = resolve;});
    const {dom, calls, load} = receiptFixture({}, '?order=' + id, {issued: true, decodeImage: () => ready});
    try {
      await load();
      const d = dom.window.document;
      let prints = 0;
      dom.window.print = () => {prints++;};
      const pending = d.getElementById('print').onclick();
      await d.getElementById('retry').onclick();
      assert.equal(calls.length, 4);
      assert.equal(d.getElementById('receipt').hidden, false);
      release();
      await pending;
      assert.equal(prints, 0, 'A print prepared for the previous request must not print the newer data');
      assert.equal(d.getElementById('print').disabled, false);
      assert.equal(d.getElementById('paidMark').hidden, false);
    } finally {dom.window.close();}
  });

  console.log(`${passed} local order-receipt scenarios passed; ${failed} failed`);
  if (failed) process.exitCode = 1;
})().catch(error => {console.error(error); process.exitCode = 1;});
