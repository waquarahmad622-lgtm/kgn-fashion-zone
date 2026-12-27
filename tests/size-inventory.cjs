const {test}=require('node:test');const assert=require('node:assert/strict');const path=require('node:path');const fs=require('node:fs');const Module=require('node:module');const ui=require('../size-stock-ui.js');
// Transpile the actual edge modules in-memory using the installed compiler.
const ts=require(process.env.TYPESCRIPT_PATH||'typescript');const dir=path.join(__dirname,'../supabase/functions/kgn-chat-checkout');
const old=Module._extensions['.ts'];Module._extensions['.ts']=(m,file)=>{const res=ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});assert.equal(res.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);m._compile(res.outputText,file)};
const {pricedSelection,listVariants,listingProductKey}=require(path.join(dir,'checkout.ts'));const {resolveRows}=require(path.join(dir,'cart.ts'));const {catalogueCard}=require(path.join(dir,'catalog-card.ts'));if(old)Module._extensions['.ts']=old;else delete Module._extensions['.ts'];
const stock={managed:true,available:{'20-30':6,'32-34':3},total_available:9};
const product={id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',sku:'TEST',name_en:'Fixture',name_hi:'',unit:'piece',size_options:['20-30','32-34'],pack_options:[3,6],size_rates:{'20-30':100,'32-34':120},stock_qty:30,size_stock:stock,public_image_paths:[]};const sku=listingProductKey(product.id);const choice=(size,pieces,bundles=1)=>({sku,size,pack:6,pieces,bundles,pin:''});
test('0 is out of stock; unknown is not 0',()=>{assert.equal(ui.text({available:{S:0}},'S','en'),'Out of stock');assert.equal(ui.text({available:{S:null}},'S','en'),'Not counted');assert.equal(ui.text(null,'S','en'),'Stock unavailable')});
test('allocation requires explicit counts and keeps total',()=>{assert.deepEqual({...ui.counts(['S','M'],{S:'0',M:'12'},12)},{S:0,M:12});assert.throws(()=>ui.counts(['S','M'],{S:3,M:''},12));assert.throws(()=>ui.counts(['S','M'],{S:3,M:4},12));assert.throws(()=>ui.counts(['S'],{S:'-1'},null));assert.throws(()=>ui.counts(['S'],{S:'1.2'},null))});
test('cart usage is scoped to product and size',()=>{assert.equal(ui.remaining(stock,'20-30',[{id:product.id,size:'20-30',pieces:3,bundles:1},{id:product.id,size:'32-34',pieces:3,bundles:1},{id:'other',size:'20-30',pieces:3,bundles:1}],product.id),3)});
test('known quantity can be ordered without changing pricing',()=>{assert.deepEqual(pricedSelection(product,choice('20-30',6)),{ratePaise:10000,quantity:6,subtotal:60000})});
test('cannot borrow stock from other size',()=>{assert.equal(pricedSelection(product,choice('32-34',6)),undefined);assert.equal(pricedSelection(product,choice('20-30',6,2)),undefined)});
test('out of stock and managed unknown sizes excluded',()=>{const p={...product,size_stock:{managed:true,available:{'20-30':0},total_available:6}};assert.deepEqual(listVariants(sku,p),[])});
test('legacy stock remains compatible but aggregate availability enforced',()=>{const p={...product,size_stock:{managed:false,available:{'20-30':null,'32-34':null},total_available:6}};assert.ok(pricedSelection(p,choice('20-30',6)));assert.equal(pricedSelection(p,choice('20-30',6,2)),undefined)});
test('combined cart must not exceed aggregate availability',()=>{const p={...product,size_stock:{managed:false,available:{},total_available:6}};assert.equal(resolveRows(new Map([[sku,p]]),[choice('20-30',6),choice('32-34',3)]),undefined);assert.equal(resolveRows(new Map([[sku,product]]),[choice('20-30',6),choice('32-34',3)]).quantity,9)});
test('catalogue reports counts only to approved retailer',()=>{assert.match(catalogueCard(product,true).caption,/6 पीस उपलब्ध/);assert.match(catalogueCard(product,true).caption,/3 पीस उपलब्ध/);assert.doesNotMatch(catalogueCard(product,false).caption,/पीस उपलब्ध/)});
test('edge entrypoint syntax transpiles',()=>{const f=path.join(dir,'index.ts');const res=ts.transpileModule(fs.readFileSync(f,'utf8'),{fileName:f,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},reportDiagnostics:true});assert.equal(res.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0)});

test('mixed bundle prices keep exact paise at the ₹10 lakh automatic checkout limit', () => {
  const large = {
    ...product,
    size_options: ['20-30', 'S'],
    pack_options: [4, 6],
    size_rates: {'20-30': 99999.98, S: 100000.03},
    size_stock: {managed: true, available: {'20-30': 6, S: 4}, total_available: 10},
  };
  const rows = [choice('20-30', 6), {...choice('S', 4), pack: 4}];
  const expected = 9_999_998n * 6n + 10_000_003n * 4n;
  assert.equal(expected, 100_000_000n);
  const bill = resolveRows(new Map([[sku, large]]), rows);
  assert.equal(bill.subtotal, Number(expected));
  assert.equal(bill.quantity, 10);
  const overLimit = {...large, size_rates: {...large.size_rates, S: 100000.04}};
  assert.equal(resolveRows(new Map([[sku, overLimit]]), rows), undefined);
});
