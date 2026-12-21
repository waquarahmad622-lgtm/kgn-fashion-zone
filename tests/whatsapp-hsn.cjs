// Local-only catalogue parser and mocked service calls; no provider/network activity.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const presets = require('../hsn-presets.js');
const sourceRoot = path.resolve(__dirname, '../supabase/functions/kgn-chat-checkout');
const source = fs.readFileSync(path.join(sourceRoot, 'catalog-add.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true},
  reportDiagnostics: true,
});
assert.deepEqual((compiled.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error), []);
const moduleFixture = {exports: {}};
vm.runInNewContext(compiled.outputText, {
  exports: moduleFixture.exports, module: moduleFixture, Buffer,
  require(name) {
    if (name === 'node:buffer') return {Buffer};
    if (name === './hsn-presets.json') return JSON.parse(fs.readFileSync(path.join(sourceRoot, name), 'utf8'));
    if (name === 'npm:jpeg-js@0.4.4') return {};
    if (name === 'npm:pngjs@7.0.0') return {};
    throw new Error('Unexpected module ' + name);
  },
  fetch: () => {throw new Error('Network disabled in catalogue fixture');},
}, {filename: 'catalog-add.ts'});
const {listingDetails, hsnPartsDetails, manageListing, manageAdminMenu} = moduleFixture.exports;
const serial = value => value === undefined ? value : JSON.parse(JSON.stringify(value));
const legacy = 'NEW | KGN-005 | kids | बच्चा सेट | Baby set | بچوں کا لباس | विवरण | Description | تفصیل | 20-24=245/280,32-34=260 | 3,6 | piece | new,featured';
const edit = legacy.replace(/^NEW/, 'EDIT');
const parse = value => serial(listingDetails(value));
const labelsOnly = process.argv.includes('--labels');
const partsOnly = process.argv.includes('--parts');
const menuPartsOnly = process.argv.includes('--menu-parts');
const nameFilter = process.argv.find(arg => arg.startsWith('--match='))?.slice(8);
const labelCases = new Set([
  'every shared preset id, vetted label and workbook alias is an explicit choice',
  'generated edge preset data exactly matches the shared module and contains no rate',
  'listing menu forwards selected HSN only to the existing draft RPC',
  'read-only HSN help gives exact choices with qualifications and no flat GST charge',
]);
let passed = 0, failed = 0;
async function test(name, fn) {
  if (nameFilter && !name.includes(nameFilter)) return;
  if (labelsOnly && !labelCases.has(name)) return;
  if (partsOnly && !name.startsWith('component HSN:')) return;
  if (menuPartsOnly && ![
    'component HSN: existing admin edit menu accepts the same scoped command',
    'listing menu forwards selected HSN only to the existing draft RPC',
    'owner guard rejects strangers before any database, publication or photo call',
    'read-only HSN help gives exact choices with qualifications and no flat GST charge',
  ].includes(name)) return;
  try {await fn(); passed++; console.log('PASS ' + name);}
  catch (error) {failed++; console.error('FAIL ' + name + ': ' + error.message);}
}
function database(status = 'draft_saved') {
  const calls = [];
  return {calls, rpc: async (name, args) => {
    calls.push({name, args: serial(args)});
    if (name === 'kgn_can_add_whatsapp_catalog_product') return {data: true};
    assert.equal(name, 'kgn_whatsapp_catalog_draft');
    return {data: {status}};
  }};
}
function partsDatabase(changes = {}, saveResult = {data: {status: 'edited'}}) {
  const calls = [];
  const item = {id: 'fixture', updated_at: '2026-12-20T10:00:00Z', hsn: null,
    hsn_parts: null, size_options: ['16-18', '20-24'], published: false,
    name_hi: 'सेट', name_en: 'Set', name_ur: 'سیٹ', image_paths: [], public_image_paths: [],
    stock_qty: 9, ...changes};
  return {calls, item, rpc: async (name, args) => {
    calls.push({name, args: serial(args)});
    if (name === 'kgn_can_add_whatsapp_catalog_product') return {data: true};
    if (name === 'kgn_whatsapp_catalog_draft') {
      assert.equal(args.p_action, 'get');
      return {data: {status: 'found', item}};
    }
    assert.equal(name, 'kgn_whatsapp_catalog_hsn_parts');
    return saveResult;
  }};
}
const noVisibility = async () => {throw new Error('No publication from HSN selection');};

(async () => {
  await test('existing 13-field NEW/EDIT keep exact prices, names, stock and draft payload contract', () => {
    for (const command of [legacy, edit]) {
      const parsed = parse(command);
      assert.ok(parsed);
      assert.deepEqual(parsed.row.size_rates, {'20-24': 245, '32-34': 260});
      assert.deepEqual(parsed.row.size_original_rates, {'20-24': 280});
      assert.equal(parsed.row.rate, 245);
      assert.equal(parsed.row.name_en, 'Baby set');
      assert.deepEqual(parsed.row.pack_options, [3, 6]);
      for (const absent of ['hsn', 'hsn_preset', 'published', 'stock_qty', 'gst', 'gst_rate', 'tax_rate']) {
        assert.equal(Object.hasOwn(parsed.row, absent), false, absent);
      }
    }
  });
  await test('optional blank HSN is omitted, including on old edits', () => {
    for (const command of [legacy, edit]) assert.deepEqual(parse(command + ' |  '), parse(command));
  });
  await test('explicit 4/6/8 digit codes survive without numeric conversion', () => {
    for (const hsn of ['6111', '611120', '61112000', '01011000']) {
      const result = parse(legacy + ' | ' + hsn);
      assert.ok(result, 'Code ' + hsn + ' rejected');
      assert.equal(result.row.hsn, hsn);
      assert.equal(Object.hasOwn(result.row, 'hsn_preset'), false);
      const {hsn: removed, ...unchanged} = result.row;
      assert.deepEqual(unchanged, parse(legacy).row);
    }
  });
  await test('every shared preset id, vetted label and workbook alias is an explicit choice', () => {
    for (const preset of presets) {
      const aliases = [preset.id, preset.label];
      if (preset.sourceLabel) aliases.push(preset.sourceLabel, preset.sourceLabel.replace(/\s*\((?:0-2|2\+) Yr\)$/, ''));
      for (const alias of aliases) {
        const result = parse(edit + ' | ' + alias.toUpperCase());
        assert.ok(result, 'Alias rejected: ' + alias);
        assert.equal(result.row.hsn, preset.hsn);
        assert.equal(result.row.hsn_preset, true);
        const {hsn, hsn_preset, ...unchanged} = result.row;
        assert.deepEqual(unchanged, parse(edit).row);
      }
    }
  });
  await test('unknown/free-text names and malformed codes do not infer classification', () => {
    for (const value of ['kids', 'baby set', 'Baby Wear', 'all girls dresses', '611', '61112', '6111200', '611120000', '6.111e3', '+6111', '6111.0', '6111/6209', '<6111>', '6111\n6209']) {
      assert.equal(parse(legacy + ' | ' + value), undefined, value);
    }
    assert.equal(parse(legacy).row.hsn, undefined);
  });
  await test('extra fields and original invalid price/pack/flags stay rejected', () => {
    for (const value of [legacy + ' | 6111 | extra', legacy.replace('3,6', '3,3'), legacy.replace('new,featured', 'publish'), legacy.replace('245/280', '245/240'), legacy.replace('245/280', '245.123/280')]) {
      assert.equal(parse(value), undefined);
    }
  });
  await test('generated edge preset data exactly matches the shared module and contains no rate', () => {
    const generated = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'hsn-presets.json'), 'utf8'));
    assert.deepEqual(generated, presets);
    for (const preset of generated) for (const key of Object.keys(preset)) assert.equal(/gst|tax|rate/i.test(key), false, key);
  });
  await test('listing menu forwards selected HSN only to the existing draft RPC', async () => {
    const db = database();
    const response = await manageAdminMenu(db, '7905275441', {choice: 'नया ड्राफ़्ट बनाएँ', details: legacy + ' | Baby Wear Hosiery'}, async () => {throw new Error('No publish');});
    assert.equal(db.calls.length, 2);
    assert.equal(db.calls[1].args.p_action, 'new');
    assert.equal(db.calls[1].args.p_data.hsn, '6111');
    assert.equal(db.calls[1].args.p_data.hsn_preset, true);
    assert.equal(Object.hasOwn(db.calls[1].args.p_data, 'published'), false);
    assert.match(response, /ड्राफ़्ट/);
    assert.match(response, /86 cm/);
  });
  await test('owner guard rejects strangers before any database, publication or photo call', async () => {
    const db = database();
    await manageListing(db, '9000000000', legacy + ' | 6111', async () => {throw new Error('No publish');});
    await manageAdminMenu(db, '9000000000', {choice: 'नया ड्राफ़्ट बनाएँ', details: legacy + ' | 6111'}, async () => {throw new Error('No publish');});
    assert.deepEqual(db.calls, []);
  });
  await test('read-only HSN help gives exact choices with qualifications and no flat GST charge', async () => {
    const db = database();
    const response = await manageListing(db, '7905275441', 'HSN', async () => {throw new Error('No publish');});
    assert.equal(db.calls.length, 1);
    for (const preset of presets) {
      assert.ok(response.includes(preset.label + ' — ' + preset.hsn));
      assert.ok(response.includes(preset.hint));
      if (preset.sourceLabel) {
        const oldLabel = preset.sourceLabel.replace(/\s*\((?:0-2|2\+) Yr\)$/, '');
        assert.equal(response.includes(oldLabel + ' — ' + preset.hsn), false);
      }
    }
    for (const hsn of ['6203','6204']) {
      const preset = presets.find(preset => preset.hsn === hsn);
      assert.match(preset.hint, /अलग fabrics.*(?:shirt|top) \+ denim pants.*ensemble HSN न दें/);
    }
    assert.match(response, /86 cm/);
    assert.doesNotMatch(response, /5\s*%/);
    assert.ok(response.length <= 4096, 'WhatsApp HSN help must fit one text message');
  });
  await test('STATUS displays saved precise HSN and treats missing code as pending', async () => {
    for (const hsn of ['61112000', null]) {
      const db = {rpc: async name => name === 'kgn_can_add_whatsapp_catalog_product' ? {data: true} : {data: {status: 'found', item: {id: 'fixture', hsn, published: false, name_hi: 'नाम', name_en: 'Name', name_ur: 'نام', image_paths: [], public_image_paths: [], stock_qty: null}}}};
      const response = await manageListing(db, '7905275441', 'STATUS KGN-005', async () => {throw new Error('No publish');});
      assert.ok(response.includes(hsn || 'HSN दर्ज नहीं'));
    }
  });
  await test('component HSN: parser preserves explicit 4/6/8 digit component codes and counts', () => {
    assert.deepEqual(serial(hsnPartsDetails('HSNPARTS | KGN-001 | ALL | Hosiery top=6111;Shorts=62092000x2')),
      {sku: 'KGN-001', size: '*', parts: [{name: 'Hosiery top', hsn: '6111', count: 1}, {name: 'Shorts', hsn: '62092000', count: 2}]});
    assert.deepEqual(serial(hsnPartsDetails('HSNPARTS | KGN-002 | 20-24 | Frock=620444')),
      {sku: 'KGN-002', size: '20-24', parts: [{name: 'Frock', hsn: '620444', count: 1}]});
    assert.deepEqual(serial(hsnPartsDetails('HSNPARTS | KGN-002 | 20-24 | REMOVE')),
      {sku: 'KGN-002', size: '20-24', parts: null});
  });
  await test('component HSN: malformed headings, duplicate names and noninteger counts are rejected', () => {
    for (const text of ['Top=6111/6209', 'Top=611', 'Top=6111x0', 'Top=6111x10', 'Top=6111x1.5',
      'Top=6111;top=6209', 'Top=6111;', '<Top>=6111', 'T=6111', 'Top=6.111e3', 'Top=6111 | extra',
      Array.from({length: 9}, (_, i) => 'Part' + i + '=6111').join(';')]) {
      assert.equal(hsnPartsDetails('HSNPARTS | KGN-001 | ALL | ' + text), undefined, text);
    }
    assert.equal(hsnPartsDetails('HSNPARTS | KGN-001 |  | Top=6111'), undefined);
    assert.equal(hsnPartsDetails('HSNPARTS | KGN-001 | <age1> | Top=6111'), undefined);
  });
  await test('component HSN: scoped update carries revision and keeps pricing and stock out of the mutation', async () => {
    const db = partsDatabase();
    const response = await manageListing(db, '7905275441', 'HSNPARTS | KGN-001 | ALL | Top=6111;Shorts=6209', noVisibility);
    assert.match(response, /सेव हो गई/);
    assert.equal(db.calls.length, 3);
    assert.deepEqual(db.calls[2], {name: 'kgn_whatsapp_catalog_hsn_parts', args: {
      p_phone: '7905275441', p_sku: 'KGN-001', p_expected: db.item.updated_at,
      p_parts: [{size: '*', parts: [{name: 'Top', hsn: '6111', count: 1}, {name: 'Shorts', hsn: '6209', count: 1}]}],
    }});
    assert.equal(db.item.stock_qty, 9); assert.equal(db.item.hsn_parts, null);
  });
  await test('component HSN: exact-size override preserves other group facts and precise codes', async () => {
    const original = [{size: '*', parts: [{name: 'Frock', hsn: '62044400', count: 1}]},
      {size: '16-18', parts: [{name: 'Frock', hsn: '620920', count: 1}]}];
    const db = partsDatabase({hsn_parts: original});
    await manageListing(db, '7905275441', 'HSNPARTS | KGN-002 | 16-18 | Frock=620990', noVisibility);
    const groups = db.calls.at(-1).args.p_parts;
    assert.deepEqual(groups[0], original[0]);
    assert.deepEqual(groups[1], {size: '16-18', parts: [{name: 'Frock', hsn: '620990', count: 1}]});
    assert.equal(original[1].parts[0].hsn, '620920');
    await manageListing(db, '7905275441', 'HSNPARTS | KGN-002 | 16-18 | REMOVE', noVisibility);
    assert.deepEqual(db.calls.at(-1).args.p_parts, [original[0]]);
  });
  await test('component HSN: unknown SKU-size and missing backend support fail without writes', async () => {
    for (const [changes, selection] of [[{}, '32-34'], [{hsn_parts: undefined, size_options: undefined}, 'ALL']]) {
      const db = partsDatabase(changes);
      const response = await manageListing(db, '7905275441', `HSNPARTS | KGN-002 | ${selection} | Frock=6204`, noVisibility);
      assert.equal(db.calls.length, 2);
      assert.doesNotMatch(response, /सेव हो गई/);
    }
    const db = partsDatabase({hsn_parts: [{size: '*', parts: [{name: 'Frock', hsn: '6204', count: 1}]}]});
    assert.match(await manageListing(db, '7905275441', 'HSNPARTS | KGN-002 | ALL | REMOVE', noVisibility), /हटाई नहीं/);
    assert.equal(db.calls.length, 2);
  });
  await test('component HSN: stale, validation and uncertain save responses never report success', async () => {
    for (const result of [{data: {status: 'stale'}}, {error: {code: '23514'}}, {data: {status: 'hsn_required'}}, {error: {code: 'PGRST202'}}]) {
      const db = partsDatabase({}, result);
      const response = await manageListing(db, '7905275441', 'HSNPARTS | KGN-001 | ALL | Top=6111;Shorts=6209', noVisibility);
      assert.doesNotMatch(response, /सेव हो गई/);
      assert.equal(db.calls.length, 3);
      if (result.data?.status === 'hsn_required') assert.match(response, /हर size.*ALL/);
    }
  });
  await test('component HSN: owner denial precedes data reads and grouped STATUS shows each saved code', async () => {
    const db = partsDatabase({hsn_parts: [{size: '*', parts: [{name: 'Top', hsn: '61112000', count: 1}, {name: 'Shorts', hsn: '6209', count: 1}]}]});
    await manageListing(db, '9000000000', 'HSNPARTS | KGN-001 | ALL | Top=6111', noVisibility);
    assert.equal(db.calls.length, 0);
    const response = await manageListing(db, '7905275441', 'STATUS KGN-001', noVisibility);
    assert.match(response, /Top ×1 — 61112000/); assert.match(response, /Shorts ×1 — 6209/);
    assert.match(response, /स्टॉक 9/); assert.equal(db.calls.length, 2);
  });
  await test('component HSN: long grouped status stays within a WhatsApp message and discloses omitted detail', async () => {
    const groups = Array.from({length: 25}, (_, i) => ({size: 'Size ' + i,
      parts: Array.from({length: 8}, (_, j) => ({name: 'Component ' + j + 'x'.repeat(65), hsn: '62044400', count: 1}))}));
    const db = partsDatabase({hsn_parts: groups});
    const response = await manageListing(db, '7905275441', 'STATUS KGN-001', noVisibility);
    assert.ok(response.length <= 4096);
    assert.match(response, /बाकी HSN विवरण/);
    assert.match(response, /स्टॉक 9/);
    assert.equal(db.calls.length, 2);
  });
  await test('component HSN: existing admin edit menu accepts the same scoped command', async () => {
    const db = partsDatabase();
    const response = await manageAdminMenu(db, '7905275441', {choice: 'जानकारी बदलें',
      details: 'HSNPARTS | KGN-001 | ALL | Top=6111;Shorts=6209'}, noVisibility);
    assert.match(response, /सेव हो गई/);
    assert.equal(db.calls.length, 3);
    assert.equal(db.calls[2].name, 'kgn_whatsapp_catalog_hsn_parts');
    assert.equal(db.calls[2].args.p_expected, db.item.updated_at);
    assert.equal(db.calls[2].args.p_parts[0].parts.length, 2);
    const stranger = partsDatabase();
    await manageAdminMenu(stranger, '9000000000', {choice: 'जानकारी बदलें',
      details: 'HSNPARTS | KGN-001 | ALL | Top=6111'}, noVisibility);
    assert.equal(stranger.calls.length, 0);
  });
  await test('component HSN: literal saved size labels outside the preset list retain their exact spelling', async () => {
    for (const size of ['24-26', 'Age 2Y']) {
      const db = partsDatabase({size_options: [size]});
      const response = await manageListing(db, '7905275441', `HSNPARTS | KGN-003 | ${size} | Shirt=6205;Jeans=6203`, noVisibility);
      assert.match(response, /सेव हो गई/);
      assert.equal(db.calls.at(-1).args.p_parts[0].size, size);
    }
    const db = partsDatabase({size_options: ['Age 2Y']});
    const response = await manageListing(db, '7905275441', 'HSNPARTS | KGN-003 | AGE 2Y | Shirt=6205', noVisibility);
    assert.match(response, /यह size इस SKU में नहीं/);
    assert.equal(db.calls.length, 2);
  });
  console.log(`${passed} passed, ${failed} failed — local WhatsApp HSN parser/fixtures`);
  if (failed) process.exitCode = 1;
})();
