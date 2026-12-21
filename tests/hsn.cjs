// HSN admin tests use only local DOM and database fixtures; nothing is saved remotely.
const {JSDOM} = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const baseline = process.argv.includes('--baseline');
const pickerOnly = process.argv.includes('--picker');
const customOnly = process.argv.includes('--custom');
let passed = 0, failed = 0;

async function check(name, fn) {
  if (pickerOnly && !name.startsWith('Excel category picker')) return;
  if (customOnly && !name.startsWith('Custom HSN')) return;
  try {await fn(); passed++; console.log('PASS', name);}
  catch (error) {failed++; console.error('FAIL', name, '\n' + error.message);}
}

async function fixture() {
  const dom = new JSDOM(read('admin.html'), {url: 'https://fixture.invalid/admin.html', runScripts: 'outside-only'});
  const w = dom.window;
  w.eval = code => vm.runInContext(code, dom.getInternalVMContext());
  await new Promise(resolve => w.setTimeout(resolve, 0));
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.URL.createObjectURL = () => 'blob:fixture';
  w.URL.revokeObjectURL = () => {};
  const presetsScript = [...w.document.scripts].find(script => /\/hsn-presets\.js(?:\?|$)/.test(script.src));
  if (presetsScript) w.eval(read(new URL(presetsScript.src).pathname.slice(1)));
  w.eval(read('admin.js'));
  w.eval('gallerySupported=true; products=[]; sessionUser={id:"fixture-admin"};');
  w.eval(read('admin-bundles.js'));
  const probes = [], saved = [];
  const options = {hsnAvailable: true};
  const db = {from(table) {
    if (table === 'store_settings') return {select: () => ({eq: () => ({maybeSingle: async () => ({data: {festive_enabled: true}})})})};
    assert.equal(table, 'products');
    const save = row => ({select: () => ({single: async () => {saved.push(row); return {data: row, error: null};}})});
    return {
      select(columns) {
        const query = {
          order: () => query,
          limit: async count => {
            probes.push({columns, count});
            if (columns === 'hsn' && !options.hsnAvailable) return {error: {code: '42703', message: 'Column hsn does not exist'}};
            return {data: [], error: null};
          },
        };
        return query;
      },
      insert: save,
      update: row => ({eq: () => save(row)}),
    };
  }};
  w.fixtureDB = db;
  w.eval('db=window.fixtureDB;');
  const validForm = () => {
    w.openEditor();
    for (const lang of ['hi', 'en', 'ur']) w.document.getElementById('name_' + lang).value = 'Fixture ' + lang;
    w.document.getElementById('published').checked = false;
    w.document.querySelector('[data-size="S"]').click();
    w.document.querySelector('[data-pack="3"]').click();
    const rate = w.document.querySelector('[data-rate-size="S"]');
    rate.value = '100';
    rate.dispatchEvent(new w.Event('input', {bubbles: true}));
  };
  return {dom, w, probes, saved, options, validForm};
}

(async () => {
  await check('admin exposes an optional, initially hidden HSN input with qualified suggestions', async () => {
    const {dom, w} = await fixture();
    try {
      const d = w.document;
      assert.ok(d.getElementById('hsnField'), 'HSN field is missing from the admin form');
      assert.equal(d.getElementById('hsnField').hidden, true);
      assert.ok(d.getElementById('hsn'));
      assert.equal(d.getElementById('hsn').required, false);
      assert.equal(d.getElementById('hsn').getAttribute('list'), 'hsnOptions');
      const choices = [...d.querySelectorAll('#hsnOptions option')].map(option => [option.value, option.label || option.textContent.trim()]);
      assert.deepEqual(choices, [
        ['6111', 'Baby Knit / Hosiery · body height ≤86 cm'],
        ['6209', 'Baby Woven · body height ≤86 cm'],
        ['6203', 'Boys Woven Jeans / Trousers / Qualifying Sets'],
        ['6204', 'Girls Woven Dresses / Skirts / Trousers / Qualifying Sets'],
        ['6109', 'Kids Knitted T-Shirts / Vests'],
        ['6110', 'Kids Knitted Sweaters / Pullovers / Cardigans'],
        ['6205', 'Boys Woven Shirts · additional'],
        ['6206', 'Girls Woven Shirts / Blouses · additional'],
      ]);
      assert.match(d.getElementById('hsnField').textContent, /supplier|सप्लायर/i);
      assert.match(d.getElementById('hsnField').textContent, /confirm|पुष्टि|जाँच/i);
      assert.match(d.getElementById('hsnHelp').textContent, /GST अलग से नहीं/);
      const shared = require('../hsn-presets.js');
      assert.equal(shared.filter(preset => !preset.additional).length, 6);
      assert.equal(shared.filter(preset => preset.additional).length, 2);
      assert.equal(new Set(shared.map(preset => preset.id)).size, 8);
      assert.deepEqual(JSON.parse(JSON.stringify(w.KGN_HSN_PRESETS)), shared);
      assert.deepEqual([...d.querySelectorAll('#hsnOptions option')].map(option => option.dataset.preset), shared.map(preset => preset.id));
      assert.ok(shared.every(preset => !Object.keys(preset).some(key => /tax|gst|rate/i.test(key))));
    } finally {dom.window.close();}
  });

  if (!baseline) {
    await check('Custom HSN outside the preset list saves exactly and survives reopening and category changes', async () => {
      const {dom,w,saved,validForm}=await fixture();
      try {
        await w.loadAdmin();
        assert.match(w.document.getElementById('hsnField').textContent,/Custom code/);
        for(const code of ['6211','621143','62114390']){
          validForm(); const input=w.document.getElementById('hsn');
          input.value=code;input.dispatchEvent(new w.Event('input',{bubbles:true}));
          assert.equal(w.document.getElementById('hsnPreset').value,'');
          assert.ok(!w.KGN_HSN_PRESETS.some(preset=>preset.hsn===code));
          await w.saveProduct({preventDefault(){}});
          const stored=saved.at(-1);assert.equal(stored.hsn,code);assert.equal(stored.size_rates.S,100);
          assert.equal(Object.hasOwn(stored,'stock_qty'),false);assert.equal(Object.hasOwn(stored,'gst_rate'),false);
          w.fixtureProduct={...stored,id:'11111111-1111-4111-8111-111111111111'};
          w.eval('products=[window.fixtureProduct];');w.openEditor(w.fixtureProduct.id);
          w.document.getElementById('category').value='kids';
          w.document.getElementById('category').dispatchEvent(new w.Event('change',{bubbles:true}));
          assert.equal(input.value,code);
        }
        assert.equal(saved.length,3);
      } finally {dom.window.close();}
    });
    await check('Excel category picker fills only HSN after an explicit name selection, never rates, stock or products', async () => {
      const {dom, w, saved, validForm} = await fixture();
      try {
        await w.loadAdmin(); validForm();
        const picker=w.document.getElementById('hsnPreset');
        assert.ok(picker, 'Name-based category picker is missing');
        assert.equal(picker.options.length,9);
        assert.equal(picker.value,'');
        for(const preset of w.KGN_HSN_PRESETS){
          const option=[...picker.options].find(option=>option.value===preset.id);
          assert.equal(option.textContent,preset.label+' — '+preset.hsn);
        }
        for(const hsn of ['6203','6204']){
          const preset=w.KGN_HSN_PRESETS.find(preset=>preset.hsn===hsn);
          assert.match(preset.label,/Woven.*Qualifying Sets/);
          assert.match(preset.hint,/अलग fabrics.*(?:shirt|top) \+ denim pants.*ensemble HSN न दें/);
        }
        for(const preset of w.KGN_HSN_PRESETS){
          const before=w.formPayload();
          picker.value=preset.id; picker.dispatchEvent(new w.Event('change',{bubbles:true}));
          const after=w.formPayload();
          assert.equal(after.hsn,preset.hsn);
          assert.equal(w.document.getElementById('hsnPresetHelp').textContent,preset.hint);
          delete before.hsn; delete after.hsn; delete before.updated_at; delete after.updated_at;
          assert.deepEqual(after,before);
          assert.equal(saved.length,0);
        }
        picker.value=''; picker.dispatchEvent(new w.Event('change',{bubbles:true}));
        assert.equal(w.document.getElementById('hsn').value,'6206');
        w.openEditor(); assert.equal(picker.value,''); assert.equal(w.document.getElementById('hsn').value,'');
      } finally {dom.window.close();}
    });
    await check('Excel category picker retains detailed HSN and respects missing schema and busy state', async () => {
      const {dom,w,options,validForm}=await fixture();
      try {
        await w.loadAdmin(); validForm();
        const picker=w.document.getElementById('hsnPreset'),input=w.document.getElementById('hsn');
        assert.ok(picker, 'Name-based category picker is missing');
        for(const code of ['611100','61110000']){
          input.value=code; picker.value='baby-knit'; picker.dispatchEvent(new w.Event('change',{bubbles:true}));
          assert.equal(input.value,code); assert.equal(w.formPayload().hsn,code);
          assert.match(w.document.getElementById('hsnPresetHelp').textContent,/6\/8/);
        }
        w.setBusy(true); assert.equal(picker.disabled,true);
        picker.value='baby-woven'; picker.dispatchEvent(new w.Event('change',{bubbles:true}));
        assert.equal(input.value,'61110000');
        w.setBusy(false); assert.equal(picker.disabled,false);
        options.hsnAvailable=false; await w.loadAdmin(); assert.equal(picker.disabled,true);
        picker.value='baby-woven'; picker.dispatchEvent(new w.Event('change',{bubbles:true}));
        assert.equal(input.value,'61110000'); assert.equal(Object.hasOwn(w.formPayload(),'hsn'),false);
      } finally {dom.window.close();}
    });
    await check('capability probe enables HSN only when available and keeps an older schema usable', async () => {
      const {dom, w, probes, options, validForm} = await fixture();
      try {
        await w.loadAdmin();
        assert.ok(probes.some(probe => probe.columns === 'hsn' && probe.count === 0));
        assert.equal(w.eval('hsnSupported'), true);
        assert.equal(w.document.getElementById('hsnField').hidden, false);
        options.hsnAvailable = false;
        await w.loadAdmin();
        assert.equal(w.eval('hsnSupported'), false);
        assert.equal(w.document.getElementById('hsnField').hidden, true);
        validForm();
        w.document.getElementById('hsn').value = 'not-a-code';
        const payload = w.formPayload();
        assert.equal(Object.hasOwn(payload, 'hsn'), false);
        assert.equal(payload.name_en, 'Fixture en');
        assert.equal(payload.size_rates.S, 100);
      } finally {dom.window.close();}
    });

    await check('supported product payload trims explicit 4/6/8 digit HSN and maps blank to null', async () => {
      const {dom, w, validForm} = await fixture();
      try {
        await w.loadAdmin();
        validForm();
        for (const [input, expected] of [[' 6111 ', '6111'], ['620600', '620600'], ['62040000', '62040000'], ['0001', '0001'], ['', null], ['   ', null]]) {
          w.document.getElementById('hsn').value = input;
          const payload = w.formPayload();
          assert.equal(payload.hsn, expected);
          assert.equal(payload.rate, 100);
          assert.equal(payload.size_rates.S, 100);
          assert.deepEqual([...payload.pack_options], [3]);
          assert.equal(Object.hasOwn(payload, 'stock_qty'), false);
        }
      } finally {dom.window.close();}
    });

    await check('malformed HSN cannot enter the supported product save payload', async () => {
      const {dom, w, validForm} = await fixture();
      try {
        await w.loadAdmin();
        validForm();
        for (const input of ['123', '12345', '1234567', '123456789', '6111.0', '6e3', 'abcd', '６１１１', '6111 00', '+6111']) {
          w.document.getElementById('hsn').value = input;
          assert.throws(() => w.formPayload(), /HSN/i, input);
        }
      } finally {dom.window.close();}
    });

    await check('editing retains a saved HSN and category changes never classify a product automatically', async () => {
      const {dom, w} = await fixture();
      try {
        await w.loadAdmin();
        const category = w.document.getElementById('category');
        for (const savedHsn of ['6206', '620600', '62040000']) {
          w.fixtureProduct = {id: '11111111-1111-4111-8111-111111111111', hsn: savedHsn, name_en: 'Fixture', category: 'ladies', published: false};
          w.eval('products=[window.fixtureProduct];');
          w.openEditor(w.fixtureProduct.id);
          assert.equal(w.document.getElementById('hsn').value, savedHsn);
          for (const option of category.options) {
            category.value = option.value;
            category.dispatchEvent(new w.Event('change', {bubbles: true}));
            assert.equal(w.document.getElementById('hsn').value, savedHsn);
          }
          if (savedHsn.length > 4) assert.equal(w.document.getElementById('hsnPresetHelp').textContent, '');
        }
        w.openEditor();
        assert.equal(w.document.getElementById('hsn').value, '');
        assert.equal(w.document.getElementById('hsnPresetHelp').textContent, '');
        for (const option of category.options) {
          category.value = option.value;
          category.dispatchEvent(new w.Event('change', {bubbles: true}));
          assert.equal(w.document.getElementById('hsn').value, '');
        }
      } finally {dom.window.close();}
    });

    await check('explicit preset selection shows its qualification without changing prices, category, packs or saving', async () => {
      const {dom, w, saved, validForm} = await fixture();
      try {
        await w.loadAdmin();
        validForm();
        const input = w.document.getElementById('hsn');
        const originalCategory = w.document.getElementById('category').value;
        for (const preset of w.KGN_HSN_PRESETS) {
          input.value = preset.hsn;
          input.dispatchEvent(new w.Event('input', {bubbles: true}));
          assert.equal(w.document.getElementById('hsnPresetHelp').textContent, preset.hint);
          const payload = w.formPayload();
          assert.equal(payload.hsn, preset.hsn);
          assert.equal(payload.category, originalCategory);
          assert.equal(payload.rate, 100);
          assert.equal(payload.size_rates.S, 100);
          assert.deepEqual([...payload.pack_options], [3]);
          assert.equal(saved.length, 0);
          assert.equal(Object.hasOwn(payload, 'gst_rate'), false);
        }
        input.value = '620600';
        input.dispatchEvent(new w.Event('change', {bubbles: true}));
        assert.equal(input.value, '620600');
        assert.equal(w.document.getElementById('hsnPresetHelp').textContent, '');
      } finally {dom.window.close();}
    });

    await check('actual admin save includes explicit HSN on the new schema and omits it on the old schema', async () => {
      for (const supported of [true, false]) {
        const {dom, w, saved, options, validForm} = await fixture();
        try {
          options.hsnAvailable = supported;
          await w.loadAdmin();
          validForm();
          w.document.getElementById('hsn').value = supported ? ' 6111 ' : 'invalid-hidden-code';
          await w.saveProduct({preventDefault() {}});
          assert.equal(saved.length, 1);
          assert.equal(Object.hasOwn(saved[0], 'hsn'), supported);
          if (supported) assert.equal(saved[0].hsn, '6111');
          assert.equal(saved[0].size_rates.S, 100);
          assert.equal(w.document.getElementById('productForm').hidden, true);
        } finally {dom.window.close();}
      }
    });
    await check('publishing requires an explicit HSN on the supported schema while drafts remain editable', async () => {
      const {dom, w, validForm} = await fixture();
      try {
        await w.loadAdmin();
        validForm();
        w.eval('photoItems=[{path:"products/11111111-1111-4111-8111-111111111111.jpg"}];');
        w.document.getElementById('hsn').value = '';
        assert.equal(w.formPayload().hsn, null);
        w.document.getElementById('published').checked = true;
        assert.throws(() => w.formPayload(), /Publish.*HSN/);
        w.document.getElementById('hsn').value = '620600';
        assert.equal(w.formPayload().hsn, '620600');
      } finally {dom.window.close();}
    });
  }
  console.log(`${passed} HSN admin scenarios passed; ${failed} failed`);
  if (failed) process.exitCode = 1;
})().catch(error => {console.error(error.stack); process.exitCode = 1;});
