// Local DOM/RPC fixtures only: no live database, payment, or provider calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '..', 'app-orders.js'), 'utf8');
const ownerA = 'fixture-owner-a';
const ownerB = 'fixture-owner-b';
const uuid = n => '11111111-1111-4111-8111-' + String(n).padStart(12, '0');
const order = (n, overrides = {}) => ({
  id: uuid(n), order_number: 10000 + n,
  created_at: new Date(Date.UTC(2026, 11, 20, 12, 0, n)).toISOString(),
  status: 'confirmed', payment_status: 'unpaid', receipt_available: false,
  courier: 'Fixture courier', awb: 'FIXTURE-' + n,
  tracking_url: 'https://courier.fixture.invalid/track?awb=FIXTURE-' + n,
  ...overrides,
});

const tick = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(predicate, message) {
  for (let attempts = 0; attempts < 100; attempts++) {
    if (predicate()) return;
    await tick();
  }
  assert.fail(message || 'Fixture did not settle');
}

function deferred() {
  let resolve;
  const promise = new Promise(done => {resolve = done;});
  return {promise, resolve};
}

function fixture({history = [], available = [], owner = ownerA, rpc} = {}) {
  const dom = new JSDOM(`<!doctype html><html lang="en"><body>
    <section id="kgnMyOrders">
      <h3 id="kgnMyOrdersTitle"></h3>
      <button id="kgnMyOrdersLogin"></button>
      <button id="kgnMyOrdersRefresh"></button>
      <button id="kgnMyOrdersOlder"></button>
      <p id="kgnMyOrdersStatus"></p>
      <div id="kgnMyOrdersList"></div>
    </section>
  </body></html>`, {url: 'https://fixture.invalid/index.html', runScripts: 'outside-only'});
  const w = dom.window;
  const calls = [];
  let currentOwner = owner;
  Object.defineProperty(w.document, 'readyState', {configurable: true, value: 'complete'});
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.requestAnimationFrame = callback => callback();
  w.setPage = () => {};
  w.applyLang = language => {w.document.documentElement.lang = language;};
  w.KGNRetailer = {profile: () => currentOwner ? {user_id: currentOwner} : null, open() {}};
  w.sb = {rpc: async (name, args) => {
    const call = {name, args: JSON.parse(JSON.stringify(args)), owner: currentOwner};
    calls.push(call);
    assert.ok(['kgn_my_app_orders', 'kgn_my_bill_availability'].includes(name), 'Unexpected RPC: ' + name);
    if (rpc) return rpc(name, args, call);
    return {data: name === 'kgn_my_app_orders' ? history : available, error: null};
  }};
  w.eval(source);
  const byId = id => w.document.getElementById(id);
  return {
    w, calls, byId,
    cards: () => [...byId('kgnMyOrdersList').querySelectorAll('article')],
    card: entry => [...byId('kgnMyOrdersList').querySelectorAll('article')]
      .find(node => node.querySelector('bdi')?.textContent === String(entry.order_number ?? entry.id)),
    ready: () => waitFor(() => !byId('kgnMyOrdersRefresh').disabled, 'Order history remains loading'),
    setOwner(next) {
      currentOwner = next;
      w.document.dispatchEvent(new w.CustomEvent('kgn:retailer-profile', {detail: next ? {user_id: next} : null}));
    },
    close: () => w.close(),
  };
}

const receiptLinks = card => [...card.querySelectorAll('a')]
  .filter(link => new URL(link.href).pathname === '/receipt.html');
const oneReceiptLink = (card, expectedOrder, label) => {
  const links = receiptLinks(card);
  assert.equal(links.length, 1, 'One bill/receipt link is rendered');
  assert.equal(links[0].textContent, label);
  assert.equal(links[0].href, 'https://fixture.invalid/receipt.html?order=' + expectedOrder.id);
};
const preservedTracking = (card, entry, label = 'Track parcel') => {
  const tracking = [...card.querySelectorAll('a')].find(link => link.textContent === label);
  assert.ok(tracking, 'The existing courier link remains visible');
  assert.equal(tracking.href, entry.tracking_url);
  assert.equal(tracking.target, '_blank');
  assert.equal(tracking.rel, 'noopener noreferrer');
};
const paymentText = card => [...card.querySelectorAll('p')].map(node => node.textContent);

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS', name);
  } catch (error) {
    failed++;
    console.error('FAIL', name, '\n' + error.stack);
  }
}

(async () => {
  await check('mixed history separates issued bills from paid receipts and preserves payment/tracking', async () => {
    const paid = order(1, {payment_status: 'paid', receipt_available: true});
    const unpaidIssued = order(2);
    const unpaidPending = order(3);
    const paidIssued = order(4, {payment_status: 'paid', receipt_available: true});
    const page = [paid, unpaidIssued, unpaidPending, paidIssued];
    const f = fixture({history: page, available: [unpaidIssued.id, paidIssued.id]});
    try {
      await f.ready();
      assert.equal(f.cards().length, 4);
      assert.deepEqual(f.calls.map(call => call.name), ['kgn_my_app_orders', 'kgn_my_bill_availability']);
      assert.deepEqual(f.calls[0].args, {p_before_at: null, p_before_id: null});
      assert.deepEqual(f.calls[1].args, {p_order_ids: page.map(entry => entry.id)});
      oneReceiptLink(f.card(paid), paid, 'Payment receipt');
      oneReceiptLink(f.card(unpaidIssued), unpaidIssued, 'View bill');
      oneReceiptLink(f.card(paidIssued), paidIssued, 'View bill');
      assert.equal(receiptLinks(f.card(unpaidPending)).length, 0);
      for (const entry of page) {
        preservedTracking(f.card(entry), entry);
        assert.ok(paymentText(f.card(entry)).includes(entry.payment_status === 'paid' ? 'Paid' : 'Payment pending'));
      }
      assert.equal(unpaidIssued.receipt_available, false, 'Bill availability does not rewrite receipt eligibility');
      f.w.applyLang('hi');
      oneReceiptLink(f.card(unpaidIssued), unpaidIssued, 'बिल देखें');
      oneReceiptLink(f.card(paid), paid, 'भुगतान रसीद');
      preservedTracking(f.card(unpaidIssued), unpaidIssued, 'पार्सल ट्रैक करें');
      assert.ok(paymentText(f.card(unpaidIssued)).includes('भुगतान बाकी'));
    } finally {f.close();}
  });

  await check('empty history performs no bill-availability request', async () => {
    const f = fixture();
    try {
      await f.ready();
      assert.equal(f.calls.length, 1);
      assert.equal(f.calls[0].name, 'kgn_my_app_orders');
      assert.equal(f.cards().length, 0);
      assert.match(f.byId('kgnMyOrdersStatus').textContent, /Orders from this retailer account/);
      assert.equal(f.byId('kgnMyOrdersOlder').hidden, true);
    } finally {f.close();}
  });

  await check('availability errors and malformed data retain legacy receipt and courier fallback', async () => {
    const paid = order(5, {payment_status: 'paid', receipt_available: true});
    const unpaid = order(6);
    const scenarios = [
      ['null', {data: null, error: null}],
      ['RPC error', {data: [unpaid.id], error: new Error('Fixture RPC unavailable')}],
      ['string', {data: unpaid.id, error: null}],
      ['object', {data: {order_id: unpaid.id}, error: null}],
      ['mixed array', {data: [unpaid.id, 7], error: null}],
      ['object array', {data: [{order_id: unpaid.id}], error: null}],
      ['rejected request', null],
    ];
    for (const [label, result] of scenarios) {
      const f = fixture({rpc: name => {
        if (name === 'kgn_my_app_orders') return {data: [paid, unpaid], error: null};
        if (!result) throw new Error('Fixture network failure');
        return result;
      }});
      try {
        await f.ready();
        assert.equal(f.cards().length, 2, label + ' keeps order history');
        assert.equal(f.byId('kgnMyOrdersStatus').textContent, '', label + ' is not an order-history error');
        oneReceiptLink(f.card(paid), paid, 'Payment receipt');
        assert.equal(receiptLinks(f.card(unpaid)).length, 0, label + ' cannot imply an issued bill');
        preservedTracking(f.card(paid), paid);
        preservedTracking(f.card(unpaid), unpaid);
        assert.ok(paymentText(f.card(unpaid)).includes('Payment pending'));
      } finally {f.close();}
    }
  });

  await check('availability is intersected with validated current-page UUIDs', async () => {
    const visible = order(7);
    const invalid = order(8, {id: 'not-an-order-uuid'});
    const outsidePage = order(9);
    const f = fixture({history: [visible, invalid], available: [outsidePage.id]});
    try {
      await f.ready();
      assert.equal(f.cards().length, 1);
      assert.deepEqual(f.calls[1].args, {p_order_ids: [visible.id]});
      assert.equal(receiptLinks(f.card(visible)).length, 0);
      assert.equal(f.card(invalid), undefined);
      assert.equal(f.card(outsidePage), undefined);
      preservedTracking(f.card(visible), visible);
    } finally {f.close();}
  });

  await check('pagination checks at most 20 UUIDs and retains earlier issued bill links', async () => {
    const entries = Array.from({length: 22}, (_, index) => order(index + 20));
    let histories = 0;
    const f = fixture({rpc: (name, args) => {
      if (name === 'kgn_my_app_orders') return {data: ++histories === 1 ? entries.slice(0, 21) : entries.slice(20), error: null};
      return {data: [args.p_order_ids[0], args.p_order_ids[args.p_order_ids.length - 1], entries[20].id], error: null};
    }});
    try {
      await f.ready();
      assert.equal(f.cards().length, 20);
      assert.equal(f.byId('kgnMyOrdersOlder').hidden, false);
      assert.deepEqual(f.calls[1].args.p_order_ids, entries.slice(0, 20).map(entry => entry.id));
      assert.equal(f.card(entries[20]), undefined, 'The pagination sentinel is not a visible row');
      oneReceiptLink(f.card(entries[0]), entries[0], 'View bill');
      oneReceiptLink(f.card(entries[19]), entries[19], 'View bill');
      await f.byId('kgnMyOrdersOlder').onclick();
      await f.ready();
      assert.equal(f.cards().length, 22);
      assert.deepEqual(f.calls[2].args, {p_before_at: entries[19].created_at, p_before_id: entries[19].id});
      assert.deepEqual(f.calls[3].args.p_order_ids, entries.slice(20).map(entry => entry.id));
      for (const index of [0, 19, 20, 21]) oneReceiptLink(f.card(entries[index]), entries[index], 'View bill');
      assert.equal(f.byId('kgnMyOrdersOlder').hidden, true);
      for (const call of f.calls.filter(call => call.name === 'kgn_my_bill_availability')) {
        assert.ok(call.args.p_order_ids.length <= 20, 'Availability stays within the current page and server batch bound');
      }
    } finally {f.close();}
  });

  await check('refresh removes prior availability while preserving receipt and tracking fallback', async () => {
    const paid = order(50, {payment_status: 'paid', receipt_available: true});
    const unpaid = order(51);
    let lookups = 0;
    const f = fixture({rpc: name => name === 'kgn_my_app_orders'
      ? {data: [paid, unpaid], error: null}
      : {data: ++lookups === 1 ? [unpaid.id] : [], error: null}});
    try {
      await f.ready();
      oneReceiptLink(f.card(unpaid), unpaid, 'View bill');
      await f.byId('kgnMyOrdersRefresh').onclick();
      await f.ready();
      assert.equal(lookups, 2);
      assert.equal(receiptLinks(f.card(unpaid)).length, 0, 'The refreshed page does not reuse its earlier bill flag');
      oneReceiptLink(f.card(paid), paid, 'Payment receipt');
      preservedTracking(f.card(unpaid), unpaid);
      assert.ok(paymentText(f.card(unpaid)).includes('Payment pending'));
    } finally {f.close();}
  });

  await check('logout discards an in-flight availability response immediately', async () => {
    const oldOrder = order(60);
    const pending = deferred();
    const f = fixture({rpc: name => name === 'kgn_my_app_orders'
      ? {data: [oldOrder], error: null} : pending.promise});
    try {
      await waitFor(() => f.calls.some(call => call.name === 'kgn_my_bill_availability'));
      f.setOwner('');
      assert.equal(f.cards().length, 0);
      assert.equal(f.byId('kgnMyOrdersRefresh').hidden, true);
      assert.match(f.byId('kgnMyOrdersStatus').textContent, /Sign in/);
      pending.resolve({data: [oldOrder.id], error: null});
      await tick();
      assert.equal(f.cards().length, 0);
      assert.equal(f.byId('kgnMyOrdersList').querySelector('a'), null);
      assert.equal(f.calls.length, 2, 'Signing out does not request another account history');
    } finally {pending.resolve({data: [], error: null}); f.close();}
  });

  await check('an old owner availability response cannot overwrite the new owner page', async () => {
    const oldOrder = order(70);
    const newOrder = order(71);
    const pending = deferred();
    const f = fixture({rpc: (name, args, call) => {
      const entry = call.owner === ownerA ? oldOrder : newOrder;
      if (name === 'kgn_my_app_orders') return {data: [entry], error: null};
      return call.owner === ownerA ? pending.promise : {data: [entry.id], error: null};
    }});
    try {
      await waitFor(() => f.calls.some(call => call.name === 'kgn_my_bill_availability'));
      f.setOwner(ownerB);
      assert.equal(f.card(oldOrder), undefined, 'Changing owner clears the old account immediately');
      await f.ready();
      oneReceiptLink(f.card(newOrder), newOrder, 'View bill');
      pending.resolve({data: [oldOrder.id], error: null});
      await tick();
      assert.equal(f.cards().length, 1);
      assert.equal(f.card(oldOrder), undefined);
      oneReceiptLink(f.card(newOrder), newOrder, 'View bill');
      preservedTracking(f.card(newOrder), newOrder);
      assert.deepEqual(f.calls.map(call => call.owner), [ownerA, ownerA, ownerB, ownerB]);
    } finally {pending.resolve({data: [], error: null}); f.close();}
  });

  await check('an old owner history response cannot start a bill lookup after an account change', async () => {
    const oldOrder = order(80);
    const newOrder = order(81);
    const pending = deferred();
    const f = fixture({rpc: (name, args, call) => {
      if (name === 'kgn_my_app_orders') return call.owner === ownerA ? pending.promise : {data: [newOrder], error: null};
      return {data: [newOrder.id], error: null};
    }});
    try {
      assert.equal(f.calls.length, 1);
      f.setOwner(ownerB);
      await f.ready();
      pending.resolve({data: [oldOrder], error: null});
      await tick();
      assert.equal(f.calls.length, 3);
      assert.equal(f.calls.filter(call => call.name === 'kgn_my_bill_availability' && call.owner === ownerA).length, 0);
      assert.equal(f.card(oldOrder), undefined);
      oneReceiptLink(f.card(newOrder), newOrder, 'View bill');
    } finally {pending.resolve({data: [], error: null}); f.close();}
  });

  console.log(`${passed} local bill-link scenarios passed; ${failed} failed`);
  if (failed) process.exitCode = 1;
})().catch(error => {console.error(error); process.exitCode = 1;});
