// Offline renderer fixtures only: no external scripts, resources, RPCs, or signer loads.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('receipt.html');
const source = read('composition-bill.js');
const controlsOnly = process.argv.includes('--controls-only');
let passed = 0;
let failed = 0;

function fixture(fn) {
  // outside-only deliberately leaves the shipped template's scripts/resources inert.
  const dom = new JSDOM(html, {
    url: 'https://fixture.invalid/receipt.html', runScripts: 'outside-only',
  });
  try {
    dom.window.eval(source);
    const document = dom.window.document;
    fn({
      window: dom.window, document, api: dom.window.KGNCompositionBill,
      node: id => document.getElementById(id),
      rows: () => Array.from(document.getElementById('items').children),
    });
  } finally {dom.window.close();}
}

function check(name, fn) {
  if (controlsOnly && !name.startsWith('component names reject ASCII and C1 controls')) return;
  try {
    fn();
    passed++;
    console.log('PASS', name);
  } catch (error) {
    failed++;
    console.error('FAIL', name, '\n' + error.stack);
  }
}

function scalarItem(overrides = {}) {
  return {
    name: 'Fixture blouse', sku: 'FIXTURE', size: 'M', hsn: '6206',
    quantity: 3, rate_paise: 10000, ...overrides,
  };
}

function parts() {
  return [
    {name: 'Top', hsn: '6206', count: 2},
    {name: 'Bottom', hsn: '620462', count: 7},
    {name: 'Dupatta', hsn: '62149090', count: 9},
  ];
}

function partsItem(overrides = {}) {
  return {
    name: 'Fixture suit set', sku: 'FIXTURE-SET', size: 'M', hsn: null,
    hsn_parts: parts(), quantity: 3, rate_paise: 10000, ...overrides,
  };
}

function issued(items = [scalarItem()], overrides = {}) {
  return {
    id: 'fixture-only', order_number: 10030, items,
    subtotal_paise: 30000, shipping_paise: 0, delivery_payment: 'courier_collect',
    paid_at: '2026-12-20T04:00:00Z', payment_verified: true,
    payment_status: 'paid', payment_method: 'online',
    bill_issued: true, issue_date: '2026-12-20', template_version: 'composition-v1',
    billing_state_code: '09', supplier: {gstin: '09AXKPA0346E1ZV'},
    recipient: {
      name: 'Fixture recipient', address: 'Fixture billing address',
      gstin: 'Unregistered', registration: 'unregistered', state_code: '09',
    },
    delivery_recipient: {address: 'Fixture delivery address', city: 'Fixture city', pincode: '272175'},
    ...overrides,
  };
}

function v2(items = [partsItem()], overrides = {}) {
  return issued(items, {template_version: 'composition-v2', ...overrides});
}

const cells = row => Array.from(row.cells, cell => cell.textContent);

function assertCommercialCells(row, {index = 1, quantity = '3', rate = '₹100.00', amount = '₹300.00'} = {}) {
  const values = cells(row);
  assert.equal(values.length, 9, 'Components must not add commercial columns');
  assert.equal(values[0], String(index));
  assert.deepEqual(values.slice(3), ['PCS', quantity, rate, amount, '—', amount]);
}

function assertComponentText(row, components) {
  const value = cells(row).join(' | ');
  for (const part of components) {
    assert.ok(value.includes(part.name), 'Missing component name: ' + part.name);
    assert.ok(value.includes(part.hsn), 'Missing component HSN: ' + part.hsn);
    assert.match(value, new RegExp('(?:^|[^0-9])' + part.count + '(?:[^0-9]|$)'),
      'Missing displayed component count for ' + part.name);
  }
}

function rejectsItem(item, label) {
  fixture(f => {
    assert.throws(() => f.api.render(v2([item])), label);
    assert.equal(f.rows().length, 0, 'An invalid snapshot must not publish commercial rows');
  });
}

check('legacy composition-v1 keeps its exact scalar line, issued identity and amounts', () => {
  fixture(f => {
    const order = issued();
    const before = JSON.stringify(order);
    f.api.render(order);
    assert.equal(f.rows().length, 1);
    assert.deepEqual(cells(f.rows()[0]), [
      '1', 'Fixture blouse · FIXTURE · M', '6206', 'PCS', '3', '₹100.00', '₹300.00', '—', '₹300.00',
    ]);
    assert.equal(f.node('billNo').textContent, '10030');
    assert.equal(f.node('issueDate').textContent, '2026-12-20');
    assert.equal(f.node('totalQuantity').textContent, '3');
    assert.equal(f.node('subtotal').textContent, '₹300.00');
    assert.equal(f.node('total').textContent, '₹300.00');
    assert.equal(f.node('amountDue').textContent, '₹0.00');
    assert.equal(JSON.stringify(order), before, 'Rendering must not rewrite saved v1 data');
  });
});

check('legacy scalar snapshots also accept an explicitly null hsn_parts field', () => {
  fixture(f => {
    f.api.render(issued([scalarItem({hsn_parts: null})]));
    assert.equal(f.rows().length, 1);
    assert.equal(cells(f.rows()[0])[2], '6206');
    assertCommercialCells(f.rows()[0]);
  });
});

check('composition-v2 displays resolved component names, codes and counts in one commercial line', () => {
  fixture(f => {
    const order = v2();
    const before = JSON.stringify(order);
    f.api.render(order);
    assert.equal(f.rows().length, 1, 'A bundle remains one commercial line');
    assert.equal(f.node('items').querySelectorAll('tr').length, 1);
    assertComponentText(f.rows()[0], order.items[0].hsn_parts);
    assertCommercialCells(f.rows()[0]);
    assert.equal(f.node('totalQuantity').textContent, '3', 'Per-unit component counts must not multiply quantity');
    assert.equal(f.node('subtotal').textContent, '₹300.00');
    assert.equal(f.node('shipping').textContent, 'कूरियर को अलग से दें');
    assert.equal(f.node('total').textContent, '₹300.00');
    assert.equal(f.node('totalWords').textContent, 'Three Hundred Rupees Only');
    assert.equal((f.node('items').textContent.match(/₹/g) || []).length, 3,
      'Components must not introduce prices, tax, or price allocations');
    assert.equal(JSON.stringify(order), before, 'Rendering must not mutate resolved components');
  });
});

check('composition-v2 supports mixed scalar and component lines with unchanged product totals', () => {
  fixture(f => {
    const kit = partsItem();
    const blouse = scalarItem({quantity: 2, rate_paise: 4115});
    f.api.render(v2([kit, blouse], {subtotal_paise: 38230}));
    assert.equal(f.rows().length, 2);
    assertComponentText(f.rows()[0], kit.hsn_parts);
    assertCommercialCells(f.rows()[0]);
    assert.equal(cells(f.rows()[1])[2], '6206');
    assertCommercialCells(f.rows()[1], {index: 2, quantity: '2', rate: '₹41.15', amount: '₹82.30'});
    assert.equal(f.node('totalQuantity').textContent, '5');
    assert.equal(f.node('subtotal').textContent, '₹382.30');
    assert.equal(f.node('total').textContent, '₹382.30');
  });
});

check('resolved arrays accept one or eight components, boundary names/counts and omitted scalar HSN', () => {
  const variants = [
    [{name: 'AB', hsn: '6206', count: 1}],
    Array.from({length: 8}, (_, index) => ({
      name: index === 0 ? 'X'.repeat(80) : 'Part ' + index,
      hsn: ['6206', '620462', '62149090'][index % 3], count: index === 7 ? 9 : 1,
    })),
  ];
  for (const components of variants) {
    fixture(f => {
      const item = partsItem({hsn_parts: components});
      delete item.hsn;
      f.api.render(v2([item]));
      assert.equal(f.rows().length, 1);
      assertComponentText(f.rows()[0], components);
      assertCommercialCells(f.rows()[0]);
      assert.equal(f.node('totalQuantity').textContent, '3');
    });
  }
});

check('composition-v1 rejects resolved components, including mixed scalar and component bills', () => {
  for (const items of [[partsItem()], [scalarItem(), partsItem()]]) {
    fixture(f => {
      assert.throws(() => f.api.render(issued(items, {subtotal_paise: items.length * 30000})));
      assert.equal(f.rows().length, 0);
    });
  }
});

check('composition-v2 requires at least one resolved component line', () => {
  for (const item of [scalarItem(), scalarItem({hsn_parts: null})]) {
    fixture(f => {
      assert.throws(() => f.api.render(v2([item])));
      assert.equal(f.rows().length, 0);
    });
  }
});

check('composition-v2 still rejects a line without either a scalar HSN or resolved components', () => {
  for (const hsn_parts of [undefined, null]) {
    rejectsItem(partsItem({hsn_parts}), 'Missing classification must remain invalid');
  }
});

check('composition-v2 rejects non-array, empty and oversized component collections', () => {
  for (const hsn_parts of [
    {}, '6206', true, 1, [],
    Array.from({length: 9}, (_, index) => ({name: 'Part ' + index, hsn: '6206', count: 1})),
  ]) {
    rejectsItem(partsItem({hsn_parts}), 'Invalid component collection must be rejected');
  }
});

check('composition-v2 rejects product size groups where a resolved inner component array is required', () => {
  for (const hsn_parts of [
    [{size: '*', parts: [{name: 'Top', hsn: '6111', count: 1}, {name: 'Shorts', hsn: '6209', count: 1}]}],
    [{size: '16-18', parts: [{name: 'Top', hsn: '6111', count: 1}]}],
    {size: '*', parts: [{name: 'Top', hsn: '6111', count: 1}]},
  ]) {
    rejectsItem(partsItem({hsn_parts}), 'Product grouping must not be interpreted as a resolved receipt line');
  }
});

check('composition-v2 rejects malformed or incomplete component entries', () => {
  for (const part of [
    null, [], 'Top', 1, {},
    {name: 'Top', hsn: '6206'},
    {name: 'Top', count: 1},
    {hsn: '6206', count: 1},
  ]) {
    rejectsItem(partsItem({hsn_parts: [part]}), 'Malformed component entry must be rejected');
  }
});

check('composition-v2 rejects noncanonical, blank, short and oversized component names', () => {
  for (const name of [null, 12, true, {}, [], '', '   ', 'A', ' A ', ' Top', 'Top ', ' Top ', 'X'.repeat(81)]) {
    rejectsItem(partsItem({hsn_parts: [{name, hsn: '6206', count: 1}]}), 'Invalid component name must be rejected');
  }
});

check('component names reject ASCII and C1 controls inside otherwise valid labels', () => {
  for (const name of ['To\u0000p', 'To\u0009p', 'To\u001fp', 'To\u007fp', 'To\u0085p', 'To\u009fp']) {
    rejectsItem(partsItem({hsn_parts: [{name, hsn: '6206', count: 1}]}),
      'Control characters must not enter a resolved component label');
  }
});

check('composition-v2 rejects component names duplicated after trimming and case normalization', () => {
  for (const duplicate of ['Top', 'top', 'TOP', ' top ']) {
    rejectsItem(partsItem({hsn_parts: [
      {name: 'Top', hsn: '6206', count: 1},
      {name: duplicate, hsn: '620462', count: 2},
    ]}), 'Duplicate component names must be rejected');
  }
});

check('composition-v2 rejects non-string and invalid 4/6/8-digit component codes', () => {
  for (const hsn of [null, 6206, {}, [], '', '620', '62061', '6206123', '620612345', '620A', ' 6206', '6206 ']) {
    rejectsItem(partsItem({hsn_parts: [{name: 'Top', hsn, count: 1}]}), 'Invalid component HSN must be rejected');
  }
});

check('composition-v2 rejects component counts outside integer 1 through 9', () => {
  for (const count of [null, '1', true, {}, [], 0, -1, 10, 1.5, NaN, Infinity]) {
    rejectsItem(partsItem({hsn_parts: [{name: 'Top', hsn: '6206', count}]}), 'Invalid component count must be rejected');
  }
});

check('composition-v2 rejects every non-null scalar HSN combined with resolved components', () => {
  for (const hsn of ['6206', '', 6206, 0, false, {}]) {
    rejectsItem(partsItem({hsn}), 'Scalar HSN and resolved components must not coexist');
  }
});

check('composition-v2 rejects extra component fields including taxes and price allocations', () => {
  for (const extra of [
    {unexpected: true}, {price_paise: 10000}, {rate_paise: 10000},
    {tax_paise: 1800}, {allocation_paise: 5000}, {size: '*'},
  ]) {
    rejectsItem(partsItem({hsn_parts: [{name: 'Top', hsn: '6206', count: 1, ...extra}]}),
      'A resolved component must contain only name, HSN and count');
  }
});

check('component and product labels are literal text and cannot create markup', () => {
  fixture(f => {
    const components = [
      {name: '<img src=x onerror=alert(1)>', hsn: '6206', count: 2},
      {name: '<svg onload=alert(1)>', hsn: '620462', count: 7},
      {name: '<script>window.__fixturePwned=1</script>', hsn: '62149090', count: 9},
    ];
    const name = '<b>Fixture set</b>';
    f.api.render(v2([partsItem({name, hsn_parts: components})]));
    assert.equal(f.rows().length, 1);
    assert.ok(f.rows()[0].textContent.includes(name));
    assertComponentText(f.rows()[0], components);
    assert.equal(f.node('items').querySelectorAll('img, svg, script, iframe, b').length, 0);
    assert.equal(f.window.__fixturePwned, undefined);
    assertCommercialCells(f.rows()[0]);
  });
});

check('an unpaid component bill keeps the full amount due and renders no paid or signer evidence', () => {
  fixture(f => {
    // Simulate stale presentation state without loading any real signer asset.
    f.node('issuerMarks').hidden = false;
    f.node('issuerSignature').setAttribute('src', 'data:image/png;base64,fixture-only');
    f.node('issuerStamp').setAttribute('src', 'data:image/png;base64,fixture-only');
    f.node('paidMark').hidden = false;
    f.api.render(v2(undefined, {
      payment_verified: false, payment_status: 'unpaid', paid_at: null,
    }));
    assert.match(f.node('billState').textContent, /जारी/);
    assert.equal(f.node('issueDate').textContent, '2026-12-20');
    assert.match(f.node('paymentStatus').textContent, /भुगतान बाकी/);
    assert.equal(f.node('paidMark').hidden, true);
    assert.equal(f.node('paidAtRow').hidden, true);
    assert.equal(f.node('paidAt').textContent, '');
    assert.equal(f.node('amountDue').textContent, '₹300.00');
    assert.equal(f.node('total').textContent, '₹300.00');
    assert.equal(f.node('issuerMarks').hidden, true);
    assert.equal(f.node('issuerSignature').getAttribute('src'), null);
    assert.equal(f.node('issuerStamp').getAttribute('src'), null);
  });
});

check('rendering a legacy bill after a component bill removes all previous component content', () => {
  fixture(f => {
    f.api.render(v2());
    f.api.render(issued());
    assert.equal(f.rows().length, 1);
    assert.equal(cells(f.rows()[0])[1], 'Fixture blouse · FIXTURE · M');
    assert.equal(cells(f.rows()[0])[2], '6206');
    assert.doesNotMatch(f.node('items').textContent, /Bottom|Dupatta|620462|62149090/);
    assertCommercialCells(f.rows()[0]);
    assert.equal(f.node('totalQuantity').textContent, '3');
    assert.equal(f.node('subtotal').textContent, '₹300.00');
  });
});

console.log(`${passed}/${passed + failed} offline HSN parts renderer checks passed`);
if (failed) process.exitCode = 1;
