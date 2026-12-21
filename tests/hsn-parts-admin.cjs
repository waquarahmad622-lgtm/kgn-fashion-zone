// Offline admin fixtures only: no remote database, provider, image upload, or browser resource calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const copy = value => JSON.parse(JSON.stringify(value));
const productId = '11111111-1111-4111-8111-111111111111';
const initialRevision = '2026-12-20T04:00:00.000Z';
let passed = 0, failed = 0;

async function check(name, fn) {
  try {await fn(); passed++; console.log('PASS', name);}
  catch (error) {failed++; console.error('FAIL', name, '\n' + error.stack);}
}

const garment = (name = 'Top', hsn = '6206', count = 1) => ({name, hsn, count});
const group = (size = '*', parts = [garment()]) => ({size, parts});

function product(overrides = {}) {
  return {
    id: productId, updated_at: initialRevision, sku: 'FIXTURE-SET', category: 'ladies',
    name_hi: 'Fixture Hindi', name_en: 'Fixture set', name_ur: 'Fixture Urdu',
    desc_hi: '', desc_en: 'Saved description', desc_ur: '', unit: 'set',
    rate: 100, sale_rate: null, moq: 3, stock_qty: 24,
    size_options: ['S', 'M'], pack_options: [3],
    size_rates: {S: 100, M: 120}, size_original_rates: {S: 150, M: 180},
    image_path: '', image_paths: [], published: false, is_new: false, is_featured: false,
    hsn: null, hsn_parts: [group(), group('M', [garment('Shorts', '6209', 2)])],
    ...overrides,
  };
}

async function fixture(settings = {}) {
  const dom = new JSDOM(read('admin.html'), {
    url: 'https://fixture.invalid/admin.html', runScripts: 'outside-only',
  });
  const w = dom.window;
  w.eval = code => vm.runInContext(code, dom.getInternalVMContext());
  await new Promise(resolve => w.setTimeout(resolve, 0));
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.URL.createObjectURL = () => 'blob:fixture';
  w.URL.revokeObjectURL = () => {};
  w.fetch = async () => {throw Error('Unexpected network request in offline admin fixture');};
  const presetsScript = [...w.document.scripts].find(script => /\/hsn-presets\.js(?:\?|$)/.test(script.src));
  if (presetsScript) w.eval(read(new URL(presetsScript.src).pathname.slice(1)));
  w.eval(read('admin.js'));
  w.eval('gallerySupported=true; products=[]; sessionUser={id:"fixture-admin"};');
  w.eval(read('admin-bundles.js'));

  const options = {hsnAvailable: true, partsAvailable: true, ...settings};
  const catalog = copy(settings.catalog || []);
  const probes = [], attempts = [], saved = [];
  const saveQuery = (operation, row) => {
    const filters = [];
    const query = {
      eq(key, value) {filters.push([key, value]); return query;},
      select() {return query;},
      async single() {
        assert.equal(operation, 'insert');
        const stored = {...copy(row), id: productId};
        attempts.push({operation, row: copy(row), filters: copy(filters)});
        saved.push(copy(row)); catalog.push(stored);
        return {data: copy(stored), error: null};
      },
      async maybeSingle() {
        assert.equal(operation, 'update');
        attempts.push({operation, row: copy(row), filters: copy(filters)});
        const index = catalog.findIndex(item => filters.every(([key, value]) => item[key] === value));
        if (index < 0) return {data: null, error: null};
        catalog[index] = {...catalog[index], ...copy(row)};
        saved.push(copy(row));
        return {data: copy(catalog[index]), error: null};
      },
    };
    return query;
  };
  const db = {
    from(table) {
      if (table === 'store_settings') {
        return {select: () => ({eq: () => ({maybeSingle: async () => ({data: {festive_enabled: true}, error: null})})})};
      }
      assert.equal(table, 'products');
      return {
        select(columns) {
          const query = {
            order: () => query,
            async limit(count) {
              probes.push({columns, count});
              if (columns === 'hsn' && !options.hsnAvailable) return {error: {code: '42703', message: 'Column hsn does not exist'}};
              if (columns === 'hsn_parts' && !options.partsAvailable) return {error: {code: '42703', message: 'Column hsn_parts does not exist'}};
              return {data: columns === '*' ? copy(catalog) : [], error: null};
            },
          };
          return query;
        },
        insert: row => saveQuery('insert', row),
        update: row => saveQuery('update', row),
      };
    },
    storage: {from: bucket => {
      assert.equal(bucket, 'product-photos');
      return {
        createSignedUrls: async paths => ({data: paths.map(value => ({path: value, signedUrl: 'https://fixture.invalid/' + value})), error: null}),
        getPublicUrl: value => ({data: {publicUrl: 'https://fixture.invalid/' + value}}),
        upload: async () => {throw Error('Unexpected image upload in offline admin fixture');},
      };
    }},
  };
  w.fixtureDB = db;
  w.eval('db=window.fixtureDB;');
  const d = w.document;
  const node = id => d.getElementById(id);
  const input = (element, value) => {
    assert.ok(element, 'Expected form input');
    element.value = String(value);
    element.dispatchEvent(new w.Event('input', {bubbles: true}));
  };
  const change = (element, value) => {
    assert.ok(element, 'Expected form select');
    element.value = value;
    assert.equal(element.value, value, 'Expected selectable value: ' + value);
    element.dispatchEvent(new w.Event('change', {bubbles: true}));
  };
  const groupNode = index => d.querySelector('[data-hsn-group="' + index + '"]');
  const partInput = (groupIndex, partIndex, field) => groupNode(groupIndex)?.querySelector(
    '[data-hsn-part="' + partIndex + '"] [data-hsn-part-field="' + field + '"]');
  const mode = value => change(node('hsnMode'), value);
  const setPart = (groupIndex, partIndex, part) => {
    for (const field of ['name', 'hsn', 'count']) input(partInput(groupIndex, partIndex, field), part[field]);
  };
  const configure = groups => {
    mode('parts');
    while (d.querySelectorAll('[data-hsn-group]').length < groups.length) node('addHsnGroup').click();
    while (d.querySelectorAll('[data-hsn-group]').length > groups.length) {
      [...d.querySelectorAll('[data-hsn-remove-group]')].at(-1).click();
    }
    groups.forEach((item, index) => {
      change(groupNode(index).querySelector('[data-hsn-size]'), item.size);
      while (groupNode(index).querySelectorAll('[data-hsn-part]').length < item.parts.length) groupNode(index).querySelector('[data-hsn-add-part]').click();
      while (groupNode(index).querySelectorAll('[data-hsn-part]').length > item.parts.length) {
        [...groupNode(index).querySelectorAll('[data-hsn-remove-part]')].at(-1).click();
      }
      item.parts.forEach((part, partIndex) => setPart(index, partIndex, part));
    });
  };
  const validForm = (sizes = ['S']) => {
    w.openEditor();
    for (const lang of ['hi', 'en', 'ur']) node('name_' + lang).value = 'Fixture ' + lang;
    node('published').checked = false;
    node('desc_en').value = 'Unrelated draft description';
    node('stock_qty').value = '27';
    for (const size of sizes) d.querySelector('[data-size="' + size + '"]').click();
    d.querySelector('[data-pack="3"]').click();
    for (const size of sizes) {
      input(d.querySelector('[data-rate-size="' + size + '"]'), '100');
      input(d.querySelector('[data-original-size="' + size + '"]'), '150');
    }
  };
  const addPhoto = () => w.eval('photoItems=[{path:"products/11111111-1111-4111-8111-111111111111.jpg"}];');
  return {dom, w, d, options, catalog, probes, attempts, saved, node, input, change, mode, groupNode, partInput, setPart, configure, validForm, addPhoto};
}

async function withFixture(settings, fn) {
  const f = await fixture(settings);
  try {await fn(f);} finally {f.dom.window.close();}
}

function assertCommercialPayload(row) {
  assert.equal(row.rate, 100);
  assert.equal(row.sale_rate, null);
  assert.deepEqual(copy(row.size_rates), {S: 100});
  assert.deepEqual(copy(row.size_original_rates), {S: 150});
  assert.deepEqual(copy(row.pack_options), [3]);
  assert.equal(row.moq, 3);
  for (const key of ['stock_qty', 'gst_rate', 'tax_paise', 'price_allocations']) assert.equal(Object.hasOwn(row, key), false, key);
}

(async () => {
  await check('separate scalar and component probes enable the mode only after both capabilities exist', async () => {
    await withFixture({}, async f => {
      assert.equal(f.node('hsnModeField').hidden, true);
      assert.equal(f.node('hsnMode').disabled, true);
      await f.w.loadAdmin();
      assert.equal(f.probes.filter(p => p.columns === 'hsn' && p.count === 0).length, 1);
      assert.equal(f.probes.filter(p => p.columns === 'hsn_parts' && p.count === 0).length, 1);
      assert.equal(f.node('hsnModeField').hidden, false);
      assert.equal(f.node('hsnMode').disabled, false);
      assert.equal(f.node('hsnPartsEditor').hidden, true);
    });
  });

  await check('missing component capability preserves scalar editing while missing scalar capability disables the mode', async () => {
    for (const options of [{partsAvailable: false}, {hsnAvailable: false}]) {
      await withFixture(options, async f => {
        await f.w.loadAdmin(); f.validForm();
        assert.equal(f.node('hsnModeField').hidden, true);
        assert.equal(f.node('hsnMode').disabled, true);
        f.input(f.node('hsn'), '62114390');
        const row = f.w.formPayload();
        assert.equal(Object.hasOwn(row, 'hsn_parts'), false);
        if (f.options.hsnAvailable) {
          assert.equal(f.node('hsn').disabled, false);
          assert.equal(row.hsn, '62114390');
        } else {
          assert.equal(f.node('hsn').disabled, true);
          assert.equal(Object.hasOwn(row, 'hsn'), false);
        }
        assertCommercialPayload(row);
      });
    }
  });

  await check('parts mode initializes one wildcard group and count one but rejects incomplete drafts', async () => {
    await withFixture({}, async f => {
      await f.w.loadAdmin(); f.validForm(); f.mode('parts');
      assert.equal(f.node('hsnSingleFields').hidden, true);
      assert.equal(f.node('hsnPartsEditor').hidden, false);
      assert.equal(f.d.querySelectorAll('[data-hsn-group]').length, 1);
      assert.equal(f.groupNode(0).querySelector('[data-hsn-size]').value, '*');
      assert.equal(f.partInput(0, 0, 'name').value, '');
      assert.equal(f.partInput(0, 0, 'hsn').value, '');
      assert.equal(f.partInput(0, 0, 'count').value, '1');
      assert.throws(() => f.w.formPayload(), /Garment|HSN/);
      assert.equal(f.saved.length, 0);
    });
  });

  await check('new component save trims names and codes without changing prices, stock or commercial bundle data', async () => {
    await withFixture({}, async f => {
      await f.w.loadAdmin(); f.validForm();
      f.configure([group('*', [garment(' Top ', ' 6206 ', 2), garment('Bottom', '620462', 3)])]);
      const row = f.w.formPayload();
      assert.equal(row.hsn, null);
      assert.deepEqual(copy(row.hsn_parts), [group('*', [garment('Top', '6206', 2), garment('Bottom', '620462', 3)])]);
      assertCommercialPayload(row);
      await f.w.saveProduct({preventDefault() {}});
      assert.equal(f.saved.length, 1, f.node('status').textContent);
      assert.equal(f.attempts[0].operation, 'insert');
      assertCommercialPayload(f.saved[0]);
      assert.equal(f.catalog.length, 1, 'Component metadata must not create extra products');
      assert.equal(f.node('productForm').hidden, true);
      f.w.openEditor(productId);
      assert.equal(f.node('hsnMode').value, 'parts');
      assert.equal(f.partInput(0, 0, 'name').value, 'Top');
      assert.equal(f.partInput(0, 1, 'count').value, '3');
    });
  });

  await check('existing grouped metadata loads, saves with both CAS predicates and survives reopening unchanged', async () => {
    const original = product();
    await withFixture({catalog: [original]}, async f => {
      await f.w.loadAdmin(); f.w.openEditor(productId);
      assert.equal(f.node('hsnMode').value, 'parts');
      assert.equal(f.groupNode(0).querySelector('[data-hsn-size]').value, '*');
      assert.equal(f.groupNode(1).querySelector('[data-hsn-size]').value, 'M');
      f.setPart(0, 0, garment(' Shirt ', '6206', 3));
      f.node('desc_en').value = 'Edited description';
      await f.w.saveProduct({preventDefault() {}});
      assert.equal(f.saved.length, 1, f.node('status').textContent);
      assert.deepEqual(f.attempts[0].filters, [['id', productId], ['updated_at', initialRevision]]);
      assert.equal(f.saved[0].hsn, null);
      assert.deepEqual(f.saved[0].hsn_parts, [group('*', [garment('Shirt', '6206', 3)]), original.hsn_parts[1]]);
      assert.deepEqual(f.saved[0].size_rates, original.size_rates);
      assert.deepEqual(f.saved[0].size_original_rates, original.size_original_rates);
      assert.equal(f.saved[0].rate, original.rate);
      assert.equal(Object.hasOwn(f.saved[0], 'stock_qty'), false);
      assert.equal(f.catalog[0].stock_qty, original.stock_qty);
      f.w.openEditor(productId);
      assert.equal(f.partInput(0, 0, 'name').value, 'Shirt');
      assert.equal(f.partInput(0, 0, 'count').value, '3');
      assert.equal(f.partInput(1, 0, 'hsn').value, '6209');
      assert.equal(f.node('desc_en').value, 'Edited description');
    });
  });

  await check('CAS conflict preserves unsaved component and unrelated edits without overwriting the newer product', async () => {
    await withFixture({catalog: [product()]}, async f => {
      await f.w.loadAdmin(); f.w.openEditor(productId);
      f.setPart(0, 0, garment('Unsaved shirt', '620600', 4));
      f.node('desc_en').value = 'Unsaved description';
      f.catalog[0].updated_at = '2026-12-20T05:00:00.000Z';
      f.catalog[0].desc_en = 'Newer saved description';
      await f.w.saveProduct({preventDefault() {}});
      assert.deepEqual(f.attempts[0].filters, [['id', productId], ['updated_at', initialRevision]]);
      assert.equal(f.saved.length, 0);
      assert.equal(f.node('productForm').hidden, false);
      assert.match(f.node('status').textContent, /Save failed|बदल चुका/);
      assert.equal(f.partInput(0, 0, 'name').value, 'Unsaved shirt');
      assert.equal(f.partInput(0, 0, 'count').value, '4');
      assert.equal(f.node('desc_en').value, 'Unsaved description');
      assert.equal(f.catalog[0].desc_en, 'Newer saved description');
      assert.deepEqual(f.catalog[0].hsn_parts, product().hsn_parts);
    });
  });

  await check('published components accept complete exact coverage or a wildcard fallback with exact overrides', async () => {
    for (const groups of [
      [group('S'), group('M', [garment('Shorts', '6209', 2)])],
      [group('*'), group('M', [garment('Shorts', '6209', 2)])],
    ]) {
      await withFixture({}, async f => {
        await f.w.loadAdmin(); f.validForm(['S', 'M']); f.configure(groups); f.addPhoto();
        f.node('published').checked = true;
        const row = f.w.formPayload();
        assert.equal(row.published, true);
        assert.equal(row.hsn, null);
        assert.deepEqual(copy(row.hsn_parts), groups);
        assert.deepEqual(copy(row.size_options), ['S', 'M']);
      });
    }
  });

  await check('drafts permit partial size coverage but publishing requires every selected size', async () => {
    await withFixture({}, async f => {
      await f.w.loadAdmin(); f.validForm(['S', 'M']); f.configure([group('S')]); f.addPhoto();
      assert.deepEqual(copy(f.w.formPayload().hsn_parts), [group('S')]);
      f.node('published').checked = true;
      assert.throws(() => f.w.formPayload(), /Publish.*HSN|Publish.*Size/);
      f.configure([group('S'), group('M')]);
      assert.equal(f.w.formPayload().published, true);
    });
  });

  await check('draft validation rejects incomplete names, HSN codes, counts and ASCII/C1 control labels', async () => {
    await withFixture({}, async f => {
      await f.w.loadAdmin(); f.validForm(); f.configure([group()]);
      const invalid = [
        ['name', ''], ['name', '   '], ['name', 'A'], ['name', 'X'.repeat(81)],
        ['name', 'To\u0000p'], ['name', 'To\u0009p'], ['name', 'To\u001fp'],
        ['name', 'To\u007fp'], ['name', 'To\u0085p'], ['name', 'To\u009fp'],
        ['hsn', ''], ['hsn', '123'], ['hsn', '12345'], ['hsn', '1234567'],
        ['hsn', '123456789'], ['hsn', '62A6'], ['hsn', '６２０６'],
        ['count', ''], ['count', '0'], ['count', '-1'], ['count', '10'], ['count', '1.5'], ['count', '1e0'],
      ];
      for (const [field, value] of invalid) {
        f.setPart(0, 0, garment());
        f.input(f.partInput(0, 0, field), value);
        assert.throws(() => f.w.formPayload(), /Garment|HSN|garment|गिनती/, field + ': ' + JSON.stringify(value));
      }
      assert.equal(f.saved.length, 0);
    });
  });

  await check('component names are unique after trimming and case normalization within each size group', async () => {
    await withFixture({}, async f => {
      await f.w.loadAdmin(); f.validForm();
      f.configure([group('*', [garment('Top'), garment('Bottom', '6209', 2)])]);
      for (const name of ['Top', 'top', ' TOP ']) {
        f.input(f.partInput(0, 1, 'name'), name);
        assert.throws(() => f.w.formPayload(), /नाम|Garment/);
      }
      f.input(f.partInput(0, 1, 'name'), 'Bottom');
      assert.equal(f.w.formPayload().hsn_parts[0].parts.length, 2);
    });
  });

  await check('duplicate and unselected size groups cannot be saved even when a wildcard also exists', async () => {
    for (const groups of [[group('S'), group('S')], [group('*'), group('L')]]) {
      await withFixture({catalog: [product({hsn_parts: groups})]}, async f => {
        await f.w.loadAdmin(); f.w.openEditor(productId);
        assert.throws(() => f.w.formPayload(), /HSN.*Size|समूह/);
        assert.equal(f.d.querySelectorAll('[data-hsn-group]').length, groups.length);
      });
    }
  });

  await check('malformed saved groups, out-of-range arrays and extra price fields cannot enter a new payload', async () => {
    const invalid = [
      [], [null], [{size: '*'}], [group('*', [])],
      Array.from({length: 26}, () => group()),
      [group('*', Array.from({length: 9}, (_, index) => garment('Part ' + index)))],
      [{...group(), tax_paise: 100}], [group('*', [{...garment(), rate_paise: 100}])],
      [group('*', [{name: 'Top', hsn: '6206'}])], [group('*', [null])],
    ];
    for (const groups of invalid) {
      await withFixture({catalog: [product({hsn_parts: groups})]}, async f => {
        await f.w.loadAdmin(); f.w.openEditor(productId);
        assert.throws(() => f.w.formPayload(), /HSN|Garment|नाम|समूह/);
        assert.equal(f.saved.length, 0);
      });
    }
  });

  await check('add controls enforce eight components and twenty-five groups without dropping existing edits', async () => {
    await withFixture({}, async f => {
      await f.w.loadAdmin(); f.validForm();
      const components = Array.from({length: 8}, (_, index) => garment(index ? 'Part ' + index : 'X'.repeat(80),
        ['6206', '620462', '62149090'][index % 3], index === 7 ? 9 : 1));
      f.configure([group('*', components)]);
      assert.deepEqual(copy(f.w.formPayload().hsn_parts), [group('*', components)]);
      assert.equal(f.groupNode(0).querySelector('[data-hsn-add-part]').disabled, true);
      f.groupNode(0).querySelector('[data-hsn-add-part]').click();
      assert.equal(f.groupNode(0).querySelectorAll('[data-hsn-part]').length, 8);
      for (let index = 1; index < 25; index++) f.node('addHsnGroup').click();
      assert.equal(f.d.querySelectorAll('[data-hsn-group]').length, 25);
      assert.equal(f.node('addHsnGroup').disabled, true);
      f.node('addHsnGroup').click();
      assert.equal(f.d.querySelectorAll('[data-hsn-group]').length, 25);
      assert.equal(f.partInput(0, 0, 'name').value, 'X'.repeat(80));
      assert.equal(f.partInput(0, 7, 'count').value, '9');
    });
  });

  await check('remove controls preserve remaining components and groups and keep the minimum row editable', async () => {
    await withFixture({}, async f => {
      await f.w.loadAdmin(); f.validForm();
      f.configure([group('*', [garment('Top'), garment('Bottom', '6209', 2), garment('Scarf', '62149090', 3)]), group('S')]);
      f.groupNode(0).querySelector('[data-hsn-part="1"] [data-hsn-remove-part]').click();
      assert.deepEqual(copy(f.w.formPayload().hsn_parts[0].parts), [garment('Top'), garment('Scarf', '62149090', 3)]);
      f.groupNode(1).querySelector('[data-hsn-remove-group]').click();
      assert.equal(f.d.querySelectorAll('[data-hsn-group]').length, 1);
      assert.equal(f.groupNode(0).querySelector('[data-hsn-remove-group]').disabled, true);
      f.groupNode(0).querySelector('[data-hsn-part="1"] [data-hsn-remove-part]').click();
      assert.equal(f.groupNode(0).querySelector('[data-hsn-remove-part]').disabled, true);
      assert.deepEqual(copy(f.w.formPayload().hsn_parts), [group()]);
    });
  });

  await check('explicit mode switches write exactly one HSN form and preserve custom scalar codes', async () => {
    await withFixture({}, async f => {
      await f.w.loadAdmin(); f.validForm();
      f.input(f.node('hsn'), '62114390');
      let row = f.w.formPayload();
      assert.equal(row.hsn, '62114390'); assert.equal(row.hsn_parts, null);
      f.configure([group()]); row = f.w.formPayload();
      assert.equal(row.hsn, null); assert.deepEqual(copy(row.hsn_parts), [group()]);
      f.mode('single'); row = f.w.formPayload();
      assert.equal(f.node('hsnSingleFields').hidden, false);
      assert.equal(f.node('hsnPartsEditor').hidden, true);
      assert.equal(row.hsn, '62114390'); assert.equal(row.hsn_parts, null);
      assertCommercialPayload(row);
    });
  });

  await check('unsupported saved components lock their UI and omit both HSN fields during an unrelated CAS update', async () => {
    const original = product();
    for (const hsnAvailable of [true, false]) await withFixture({catalog: [original], partsAvailable: false, hsnAvailable}, async f => {
      await f.w.loadAdmin(); f.w.openEditor(productId);
      assert.equal(f.node('hsnModeField').hidden, true);
      assert.equal(f.node('hsnMode').disabled, true);
      assert.equal(f.node('hsnPartsEditor').hidden, true);
      assert.equal(f.node('hsnPartsUnavailable').hidden, false);
      assert.equal(f.node('hsnField').hidden, false, 'The preservation warning must remain visible when both probes fail');
      assert.equal(f.node('hsn').disabled, true);
      assert.ok([...f.node('hsnPartGroups').querySelectorAll('input,select,button')].every(element => element.disabled));
      f.node('desc_en').value = 'Unrelated compatible edit';
      const row = f.w.formPayload();
      assert.equal(Object.hasOwn(row, 'hsn'), false);
      assert.equal(Object.hasOwn(row, 'hsn_parts'), false);
      await f.w.saveProduct({preventDefault() {}});
      assert.equal(f.saved.length, 1, f.node('status').textContent);
      assert.deepEqual(f.attempts[0].filters, [['id', productId], ['updated_at', initialRevision]]);
      assert.equal(Object.hasOwn(f.saved[0], 'hsn'), false);
      assert.equal(Object.hasOwn(f.saved[0], 'hsn_parts'), false);
      assert.deepEqual(f.catalog[0].hsn_parts, original.hsn_parts);
      assert.equal(f.catalog[0].hsn, null);
      assert.equal(f.catalog[0].desc_en, 'Unrelated compatible edit');
      assert.equal(f.catalog[0].stock_qty, original.stock_qty);
    });
  });

  await check('new unsaved component metadata blocks payload and save if either or both capabilities disappear', async () => {
    for (const availability of [
      {hsnAvailable: false, partsAvailable: true},
      {hsnAvailable: true, partsAvailable: false},
      {hsnAvailable: false, partsAvailable: false},
    ]) {
      await withFixture({}, async f => {
        await f.w.loadAdmin(); f.validForm(); f.configure([group()]);
        Object.assign(f.options, availability);
        await f.w.loadAdmin();
        assert.throws(() => f.w.formPayload(), /HSN|उपलब्ध/);
        await f.w.saveProduct({preventDefault() {}});
        assert.equal(f.saved.length, 0);
        assert.equal(f.attempts.length, 0, 'Unsupported new metadata must not reach an insert or update');
        assert.equal(f.node('productForm').hidden, false);
        assert.match(f.node('status').textContent, /Save failed/);
        assert.equal(f.partInput(0, 0, 'name').value, 'Top');
      });
    }
  });

  await check('an already published unclassified legacy product may keep blank HSN during unrelated name and price edits', async () => {
    const original = product({
      published: true, hsn: null, hsn_parts: null,
      image_path: 'products/11111111-1111-4111-8111-111111111111.jpg',
    });
    await withFixture({catalog: [original]}, async f => {
      await f.w.loadAdmin(); f.w.openEditor(productId);
      assert.equal(f.node('hsnMode').value, 'single');
      f.node('name_en').value = 'Updated legacy name';
      f.input(f.d.querySelector('[data-rate-size="S"]'), '105');
      const row = f.w.formPayload();
      assert.equal(row.published, true);
      assert.equal(row.hsn, null); assert.equal(row.hsn_parts, null);
      assert.equal(row.name_en, 'Updated legacy name');
      assert.deepEqual(copy(row.size_rates), {S: 105, M: 120});
      await f.w.saveProduct({preventDefault() {}});
      assert.equal(f.saved.length, 1, f.node('status').textContent);
      assert.deepEqual(f.attempts[0].filters, [['id', productId], ['updated_at', initialRevision]]);
      assert.equal(f.catalog[0].published, true);
      assert.equal(f.catalog[0].hsn, null); assert.equal(f.catalog[0].hsn_parts, null);
      assert.equal(f.catalog[0].name_en, 'Updated legacy name');
      assert.equal(f.catalog[0].size_rates.S, 105);
    });
  });

  await check('blank classification still blocks new publishing, draft promotion and removal of an existing classification', async () => {
    for (const scenario of ['new', 'draft', 'scalar', 'parts']) {
      const existing = product({
        published: scenario !== 'draft',
        hsn: scenario === 'scalar' ? '6211' : null,
        hsn_parts: scenario === 'parts' ? [group()] : null,
        image_path: 'products/11111111-1111-4111-8111-111111111111.jpg',
      });
      await withFixture({catalog: scenario === 'new' ? [] : [existing]}, async f => {
        await f.w.loadAdmin();
        if (scenario === 'new') {f.validForm(); f.addPhoto();}
        else f.w.openEditor(productId);
        if (scenario === 'parts') f.mode('single');
        f.input(f.node('hsn'), '');
        f.node('published').checked = true;
        assert.throws(() => f.w.formPayload(), /Publish.*HSN/, scenario);
        assert.equal(f.saved.length, 0);
      });
    }
  });

  await check('scalar custom codes and detailed preset aliases retain their existing category behavior', async () => {
    await withFixture({}, async f => {
      await f.w.loadAdmin(); f.validForm();
      for (const code of ['6211', '621143', '62114390']) {
        f.input(f.node('hsn'), code);
        f.change(f.node('category'), 'kids');
        const row = f.w.formPayload();
        assert.equal(row.hsn, code); assert.equal(row.hsn_parts, null);
        assertCommercialPayload(row);
      }
      f.input(f.node('hsn'), '61110000');
      f.change(f.node('hsnPreset'), 'baby-knit');
      assert.equal(f.node('hsn').value, '61110000');
      assert.equal(f.w.formPayload().hsn, '61110000');
      assert.match(f.node('hsnPresetHelp').textContent, /6\/8/);
      assert.equal(f.saved.length, 0);
    });
  });

  await check('malicious component labels remain input text and serialize without creating markup', async () => {
    const components = [garment('<img src=x onerror=alert(1)>'), garment('<script>window.__fixturePwned=1</script>', '620462', 2)];
    await withFixture({catalog: [product({hsn_parts: [group('*', components)]})]}, async f => {
      await f.w.loadAdmin(); f.w.openEditor(productId);
      assert.equal(f.partInput(0, 0, 'name').value, components[0].name);
      assert.equal(f.partInput(0, 1, 'name').value, components[1].name);
      assert.equal(f.node('hsnPartGroups').querySelectorAll('img,script,svg,iframe').length, 0);
      assert.equal(f.w.__fixturePwned, undefined);
      assert.deepEqual(copy(f.w.formPayload().hsn_parts), [group('*', components)]);
    });
  });

  await check('malicious saved size labels remain literal options and are rejected as unselected sizes', async () => {
    const size = '<img src=x onerror=alert(1)>';
    await withFixture({catalog: [product({hsn_parts: [group(size)]})]}, async f => {
      await f.w.loadAdmin(); f.w.openEditor(productId);
      const select = f.groupNode(0).querySelector('[data-hsn-size]');
      const option = [...select.options].find(item => item.value === size);
      assert.ok(option);
      assert.ok(option.textContent.includes(size));
      assert.equal(select.value, size);
      assert.equal(f.node('hsnPartGroups').querySelectorAll('img,script,svg,iframe').length, 0);
      assert.throws(() => f.w.formPayload(), /HSN.*Size|समूह/);
    });
  });

  await check('size selection updates options without dropping component groups, price edits or other draft fields', async () => {
    await withFixture({}, async f => {
      await f.w.loadAdmin(); f.validForm(); f.configure([group()]);
      f.change(f.groupNode(0).querySelector('[data-hsn-size]'), 'S');
      f.setPart(0, 0, garment('Edited shirt', '620600', 4));
      f.node('desc_en').value = 'Keep this edit';
      f.d.querySelector('[data-size="M"]').click();
      f.input(f.d.querySelector('[data-rate-size="M"]'), '120');
      f.input(f.d.querySelector('[data-original-size="M"]'), '180');
      assert.equal(f.partInput(0, 0, 'name').value, 'Edited shirt');
      assert.equal(f.groupNode(0).querySelector('[data-hsn-size]').value, 'S');
      let row = f.w.formPayload();
      assert.deepEqual(copy(row.hsn_parts), [group('S', [garment('Edited shirt', '620600', 4)])]);
      assert.deepEqual(copy(row.size_rates), {S: 100, M: 120});
      assert.deepEqual(copy(row.size_original_rates), {S: 150, M: 180});
      assert.equal(row.desc_en, 'Keep this edit');
      f.d.querySelector('[data-size="S"]').click();
      assert.equal(f.groupNode(0).querySelector('[data-hsn-size]').value, 'S', 'A removed size group must remain visible for explicit correction');
      assert.equal(f.partInput(0, 0, 'name').value, 'Edited shirt');
      assert.equal(f.node('desc_en').value, 'Keep this edit');
      assert.throws(() => f.w.formPayload(), /HSN.*Size|समूह/);
      f.change(f.groupNode(0).querySelector('[data-hsn-size]'), 'M');
      row = f.w.formPayload();
      assert.deepEqual(copy(row.size_rates), {M: 120});
      assert.equal(row.hsn_parts[0].parts[0].name, 'Edited shirt');
    });
  });

  await check('busy state disables component controls and ignores an attempted mode change', async () => {
    await withFixture({}, async f => {
      await f.w.loadAdmin(); f.validForm(); f.configure([group()]);
      f.w.setBusy(true);
      assert.equal(f.node('hsnMode').disabled, true);
      assert.equal(f.node('addHsnGroup').disabled, true);
      assert.ok([...f.node('hsnPartGroups').querySelectorAll('input,select,button')].every(element => element.disabled));
      f.change(f.node('hsnMode'), 'single');
      assert.equal(f.node('hsnMode').value, 'parts');
      f.w.setBusy(false);
      assert.equal(f.node('hsnMode').disabled, false);
      assert.equal(f.partInput(0, 0, 'name').disabled, false);
      assert.deepEqual(copy(f.w.formPayload().hsn_parts), [group()]);
    });
  });

  console.log(`${passed}/${passed + failed} offline HSN parts admin checks passed`);
  if (failed) process.exitCode = 1;
})().catch(error => {console.error(error.stack); process.exitCode = 1;});
