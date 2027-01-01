// Exercise the actual HTTP handler with a mocked database. No provider requests,
// customer messages, orders or payments are created by this fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const ts = require('typescript');
const root = path.resolve(__dirname, '../supabase/functions/kgn-chat-checkout');
const modules = new Map();
function localModule(file) {
  if (modules.has(file)) return modules.get(file);
  const result = {exports:{}};
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}, reportDiagnostics:true,
  });
  assert.deepEqual((compiled.diagnostics||[]).filter(x=>x.category===ts.DiagnosticCategory.Error),[]);
  vm.runInNewContext(compiled.outputText,{exports:result.exports,module:result,URL,TextEncoder,crypto:webcrypto,atob,btoa,Buffer});
  modules.set(file,result.exports);
  return result.exports;
}
const checkout = localModule('checkout.ts');
const gallery = localModule('catalog-gallery.mjs');
const senderSource = ts.transpileModule(fs.readFileSync(path.join(root,'catalog-card.ts'),'utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true,
});
assert.deepEqual((senderSource.diagnostics||[]).filter(x=>x.category===ts.DiagnosticCategory.Error),[]);
const source = ts.transpileModule(fs.readFileSync(path.join(root,'index.ts'),'utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true,
});
assert.deepEqual((source.diagnostics||[]).filter(x=>x.category===ts.DiagnosticCategory.Error),[]);
const serial = value => JSON.parse(JSON.stringify(value));
const fixtureProduct = n => ({id:`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`,
  sku:`KGN-${n}`,wa_purchase_code:1000+n,name_hi:'Fixture product',unit:'piece',size_options:['16-18'],size_rates:{'16-18':135},
  public_image_paths:[`products/fixture-${n}.jpg`],image_paths:['products/private.jpg']});

function setup(options={}) {
  const calls=[];
  let eligibilityReads=0;
  const db={from(table){
    const call={table,filters:[]};calls.push(call);
    const query={
      select(columns){call.columns=columns;return query;},
      eq(...args){call.filters.push(['eq',...args]);return query;},
      in(...args){call.filters.push(['in',...args]);return query;},
      gt(...args){call.filters.push(['gt',...args]);return query;},
      order(column){call.order=column;return query;},
      limit(n){call.limit=n;return query;},
      maybeSingle(){return query;},
      then(resolve,reject){
        try {
          if(options.throwTable===table)throw new Error('Synthetic database failure');
          const data=table==='kgn_whatsapp_pay_bot'?(options.bot===false?null:{id:true}):
            table==='kgn_retailers'?(typeof options.retailers==='function'?options.retailers(++eligibilityReads):(options.retailers??[{user_id:'fixture-user'}])):
            table==='products'?(typeof options.products==='function'?options.products(call):(options.products??[fixtureProduct(1)])):undefined;
          assert.notEqual(data,undefined,'Unexpected database table');
          return Promise.resolve({data,error:options.errorTable===table?new Error('Synthetic error'):null}).then(resolve,reject);
        }catch(e){return Promise.reject(e).then(resolve,reject);}
      },
    };
    return query;
  },
  storage:{from(bucket){assert.equal(bucket,'public-catalogue');return {getPublicUrl(p){return {data:{publicUrl:'https://fixture.supabase.co/storage/v1/object/public/'+bucket+'/'+p}};}};}},
  rpc(name,args){
    if (name==='kgn_size_stock_whatsapp' && options.stock) return {data:options.stock(args.p_ids),error:null};
    throw new Error('Unexpected database RPC');
  }};
  let handler;
  const sender={exports:{}};
  vm.runInNewContext(senderSource.outputText,{
    exports:sender.exports,module:sender,AbortSignal,URL,
    require(name){assert.equal(name,'./checkout.ts');return checkout;},
    fetch:options.providerFetch||(()=>{throw new Error('Provider requests forbidden in read-only gallery fixture');}),
  });
  const m={exports:{}};
  vm.runInNewContext(source.outputText,{
    exports:m.exports,module:m,Response,URL,TextEncoder,crypto:webcrypto,AbortSignal,
    Deno:{env:{get(name){return name==='SUPABASE_URL'?'https://fixture.supabase.co':name==='KGN_BOTBIZ_WORKSPACE_KEY'?(options.workspaceKey??'fixture-only-workspace-key'):'fixture-secret';}},serve(fn){handler=fn;}},
    require(name){
      if(name.startsWith('npm:@supabase/supabase-js@'))return {createClient:()=>db};
      if(name==='../_shared/order-address-token.ts')return localModule('../_shared/order-address-token.ts');
      if(name==='./delivery-chat.ts')return localModule('./delivery-chat.ts');
      if(name==='./checkout.ts')return {...checkout,signingKey:()=>Promise.resolve({})};
      if(name==='./catalog-gallery.mjs')return gallery;
      if(name==='./catalog-add.ts'||name==='./cart.ts')return {};
      if(name==='./catalog-card.ts')return sender.exports;
      throw new Error('Unexpected import '+name);
    },
    fetch(){throw new Error('Network forbidden in fixture');},
  },{filename:'kgn-chat-checkout/index.ts'});
  return {calls,async invoke(body={},extra={}){
    const method=extra.method||'POST';
    const headers={'x-kgn-whatsapp-action':options.action||'catalog_gallery','x-kgn-whatsapp-key':'a'.repeat(64),'x-kgn-whatsapp-sender':'919000000000',...extra.headers};
    const response=await handler(new Request('https://fixture.invalid/gallery',{method,headers,
      ...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body)}:{})}));
    return {status:response.status,headers:response.headers,body:await response.json()};
  }};
}

let passed=0;
async function check(name,run){await run();passed++;console.log('PASS '+name);}
function cleared(result){
  for(const [key,value] of Object.entries(gallery.emptyGalleryFields()))assert.deepEqual(result.body[key],serial(value),key+' must clear');
  assert.equal(result.headers.get('cache-control'),'no-store');
}
module.exports={setup,fixtureProduct,cleared};
if(require.main===module)(async()=>{
  await check('approved contact receives exact rate, canonical product key and nested buttons',async()=>{
    const f=setup();const r=await f.invoke();
    assert.equal(r.status,200);assert.equal(r.body.state,'gallery_approved');
    assert.match(r.body.caption_1,/₹135\.00/);
    assert.equal(r.body.product_1,checkout.listingProductKey(fixtureProduct(1).id));
    assert.equal(r.body.rate_pack_button,'थोक रेट और पैक');assert.equal(r.body.order_button,'WhatsApp पर ऑर्डर');
    assert.ok(f.calls.find(x=>x.table==='products').columns.includes('size_rates'));
  });
  await check('guest body cannot grant approval, change trusted phone or select price columns',async()=>{
    const f=setup({retailers:[]});const r=await f.invoke({approved:true,phone:'7905275441'});
    assert.equal(r.body.state,'gallery_registration');assert.equal(r.body.rate_pack_button,'');assert.equal(r.body.order_button,'');
    assert.doesNotMatch(JSON.stringify(r.body),/₹135|size_rates|private\.jpg/);
    assert.equal(f.calls.find(x=>x.table==='products').columns,'id,public_image_paths');
    assert.deepEqual(f.calls.find(x=>x.table==='kgn_retailers').filters,[['eq','phone','9000000000'],['eq','status','approved']]);
    assert.match(r.body.registration_url,/\?retailer=register$/);
  });
  await check('ambiguous approved phone uses guest response without rates',async()=>{
    const f=setup({retailers:[{user_id:'one'},{user_id:'two'}]});const r=await f.invoke();
    assert.equal(r.body.state,'gallery_registration');assert.equal(f.calls.find(x=>x.table==='products').columns,'id,public_image_paths');
  });
  await check('subsequent page rechecks approval and uses bounded stable cursor',async()=>{
    const f=setup({products:[1,2,3,4,5].map(fixtureProduct)});const r=await f.invoke({cursor:'page:'+fixtureProduct(7).id});
    const query=f.calls.find(x=>x.table==='products');assert.equal(query.limit,5);assert.equal(query.order,'id');
    assert.deepEqual(query.filters,[['eq','published',true],['gt','id',fixtureProduct(7).id]]);
    assert.equal(f.calls.filter(x=>x.table==='kgn_retailers').length,1);assert.equal(r.body.card_count,4);
    assert.equal(r.body.next_cursor,'page:'+fixtureProduct(4).id);
  });
  for(const table of ['kgn_retailers','products'])await check(table+' lookup error clears every prior mapped field',async()=>{
    const r=await setup({errorTable:table}).invoke();assert.equal(r.status,503);assert.equal(r.body.state,'gallery_error');cleared(r);
  });
  await check('unexpected exception clears every prior mapped field',async()=>{const r=await setup({throwTable:'products'}).invoke();assert.equal(r.status,503);cleared(r);});
  for(const [name,body,extra,status] of [
    ['invalid cursor',{cursor:'page:bad'}, {},400],
    ['invalid JSON','{',{},400],
    ['array body',[],{},400],
    ['oversized body',' '.repeat(4100),{},413],
    ['missing authentication',{}, {headers:{'x-kgn-whatsapp-key':''}},403],
    ['invalid sender',{}, {headers:{'x-kgn-whatsapp-sender':''}},200],
    ['wrong method',{}, {method:'GET'},405],
  ])await check(name+' clears every prior mapped field',async()=>{const r=await setup().invoke(body,extra);assert.equal(r.status,status);cleared(r);});
  await check('rejected bot authentication clears every prior mapped field',async()=>{const r=await setup({bot:false}).invoke();assert.equal(r.status,403);cleared(r);});
  await check('short and original purchase commands select the same published product',async()=>{
    const product={...fixtureProduct(1),pack_options:[3,6]};
    const f=setup({
      products:query=>query.filters.some(([op,key,value])=>op==='eq' &&
        ((key==='id' && value===product.id) || (key==='wa_purchase_code' && value===product.wa_purchase_code)))
        ? product : null,
      stock:ids=>ids.map(id=>({id,managed:true,available:{'16-18':36},total_available:36})),
    });
    const key=checkout.listingProductKey(product.id);
    for (const command of ['KGNSHOP P1001','KGNSHOP '+key]) {
      const result=await f.invoke({sku:command,preview:true},{headers:{'x-kgn-whatsapp-action':'catalog_card'}});
      assert.equal(result.body.state,'catalog_approved');
      assert.equal(result.body.product_key,key);
    }
    for (const command of ['KGNSHOP P9999','KGNSHOP P1001 extra']) {
      const result=await f.invoke({sku:command,preview:true},{headers:{'x-kgn-whatsapp-action':'catalog_card'}});
      assert.equal(result.body.state,'catalog_notice');
      assert.equal(result.body.product_key,'');
    }
    assert.equal(gallery.cataloguePurchaseUrl(key), 'https://wa.me/917388111630?text=KGNSHOP+'+key);
  });
  console.log(passed+'/'+passed+' catalogue HTTP fixture checks passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
