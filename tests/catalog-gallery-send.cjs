// Real HTTP handler and existing media helper, with a local fetch stub only.
// No HTTP request, customer message, order or payment is made by this suite.
const assert=require('node:assert/strict');
const {setup,fixtureProduct,cleared}=require('./catalog-gallery-route.cjs');
const products=[1,2,3,4,5].map(fixtureProduct);
const accepted=()=>({ok:true,json:async()=>({success:true,data:{messages:[{id:'fixture-message-id'}]}})});
function provider(result=()=>accepted()){
  const calls=[];let active=0,maxActive=0;
  return {calls,get maxActive(){return maxActive;},fetch:async(url,args)=>{
    assert.equal(url,'https://app.botbiz.io/api/workspace/v1/whatsapp/message/send');
    assert.equal(args.method,'POST');assert.equal(args.redirect,'error');assert.ok(args.signal instanceof AbortSignal);
    assert.equal(args.headers['X-API-Key'],'fixture-only-workspace-key');
    const body=JSON.parse(args.body);assert.equal(body.channelId,'ec6c58cc-28a0-4420-b142-6523cd54a2af');assert.equal(body.to,'919000000000');assert.equal(body.type,'image');
    assert.match(body.url,/^https:\/\/fixture\.supabase\.co\/storage\/v1\/object\/public\/public-catalogue\/products\/fixture-\d\.jpg$/);
    calls.push(body);active++;maxActive=Math.max(maxActive,active);
    try{await new Promise(resolve=>setImmediate(resolve));return await result(calls.length);}finally{active--;}
  }};
}
let passed=0;
function checkPurchaseButton(url, product) {
  const whatsapp = new URL(url);
  assert.equal(whatsapp.origin,'https://wa.me');
  assert.equal(whatsapp.searchParams.get('text'),'KGNSHOP P'+product.wa_purchase_code);
}
async function check(name,fn){await fn();passed++;console.log('PASS '+name);}
function sendFixture(p,options={}){return setup({action:'gallery_send',products,providerFetch:p.fetch,...options});}
(async()=>{
  await check('approved gallery uses existing provider contract sequentially and accepts at most four covers',async()=>{
    const p=provider(),r=await sendFixture(p).invoke();assert.equal(r.body.state,'gallery_approved');assert.equal(p.calls.length,4);assert.equal(p.maxActive,1);
    assert.deepEqual(p.calls.map(x=>x.url.match(/fixture-(\d)/)[1]),['1','2','3','4']);
    assert.deepEqual(p.calls.map(x=>new URL(x.caption.split('\n').at(-1)).searchParams.get('product')),
      products.slice(0,4).map(product=>product.id));
    assert.ok(p.calls.every(x=>x.caption.includes('₹135.00')&&!x.caption.includes('retailer=register')));assert.equal(r.body.order_button,'WhatsApp पर ऑर्डर');assert.equal(r.body.next_cursor,'page:'+products[3].id);
  });
  await check('guest ignores body approval/phone, never selects rates and sends only public covers',async()=>{
    const p=provider(),f=sendFixture(p,{retailers:[]}),r=await f.invoke({approved:true,phone:'7999999999'});
    assert.equal(r.body.state,'gallery_registration');assert.equal(p.calls.length,4);assert.ok(p.calls.every(x=>!/[₹]|135|size_rates|private/.test(x.caption)));
    for (const photo of p.calls) {
      const action = new URL(photo.caption.split('\n').at(-1));
      assert.equal(action.searchParams.get('retailer'),'register');
      assert.equal(action.searchParams.has('product'),false);
    }
    assert.equal(f.calls.find(x=>x.table==='products').columns,'id,public_image_paths');assert.equal(r.body.order_button,'');assert.match(r.body.registration_url,/retailer=register$/);
  });
  await check('ambiguous approval remains guest with no rate columns',async()=>{
    const p=provider(),f=sendFixture(p,{retailers:[{user_id:'one'},{user_id:'two'}]}),r=await f.invoke();assert.equal(r.body.state,'gallery_registration');assert.equal(f.calls.find(x=>x.table==='products').columns,'id,public_image_paths');assert.ok(p.calls.every(x=>!x.caption.includes('₹')));
  });
  for(const [name,extra,options] of [
    ['missing authentication',{headers:{'x-kgn-whatsapp-key':''}},{}],
    ['rejected authentication',{}, {bot:false}],
    ['invalid sender',{headers:{'x-kgn-whatsapp-sender':''}},{}],
    ['wrong method',{method:'GET'},{}],
  ])await check(name+' cannot send or keep mapped gallery fields',async()=>{const p=provider(),r=await sendFixture(p,options).invoke({},extra);assert.equal(p.calls.length,0);cleared(r);});
  await check('revocation before first photo stops all priced media',async()=>{
    const p=provider(),r=await sendFixture(p,{retailers:n=>n===1?[{user_id:'owner'}]:[]}).invoke();assert.equal(r.body.state,'gallery_error');assert.equal(p.calls.length,0);cleared(r);
  });
  await check('revocation after one accepted photo stops remaining photos and actions',async()=>{
    const p=provider(),r=await sendFixture(p,{retailers:n=>n<=2?[{user_id:'owner'}]:[]}).invoke();assert.equal(p.calls.length,1);assert.equal(r.body.state,'gallery_error');cleared(r);
  });
  await check('approval lookup failure sends nothing',async()=>{
    const p=provider(),r=await sendFixture(p,{errorTable:'kgn_retailers'}).invoke();assert.equal(p.calls.length,0);cleared(r);
  });
  await check('lookup exception during batch stops after prior accepted photo',async()=>{
    const p=provider(),r=await sendFixture(p,{retailers:n=>{if(n===3)throw Error('Synthetic lookup failure');return [{user_id:'owner'}];}}).invoke();assert.equal(p.calls.length,1);cleared(r);
  });
  for(const [name,fail] of [
    ['non-success payload',()=>({ok:true,json:async()=>({success:false})})],
    ['HTTP failure',()=>({ok:false,json:async()=>({success:true,data:{messages:[{id:'fixture'}]}})})],
    ['missing provider message id',()=>({ok:true,json:async()=>({success:true,data:{messages:[]}})})],
    ['empty provider message id',()=>({ok:true,json:async()=>({success:true,data:{messages:[{id:''}]}})})],
    ['blank provider message id',()=>({ok:true,json:async()=>({success:true,data:{messages:[{id:'   '}]}})})],
    ['invalid provider JSON',()=>({ok:true,json:async()=>{throw Error('Synthetic JSON failure')}})],
    ['timeout or ambiguous transport',()=>{throw Error('Synthetic timeout')}],
  ])await check(name+' stops on first unaccepted photo without retry or successful actions',async()=>{
    const p=provider(n=>n===1?accepted():fail()),r=await sendFixture(p).invoke();assert.equal(p.calls.length,2);assert.equal(r.body.state,'gallery_error');cleared(r);
  });
  await check('final approval revocation suppresses actions even when four photos were accepted',async()=>{
    const p=provider(),r=await sendFixture(p,{retailers:n=>n<6?[{user_id:'owner'}]:[]}).invoke();assert.equal(p.calls.length,4);assert.equal(r.body.state,'gallery_error');cleared(r);
  });
  for(const [name,options] of [
    ['missing sender configuration',{workspaceKey:''}],
    ['missing safe public cover',{products:[{...fixtureProduct(1),public_image_paths:[],image_paths:['products/private.jpg']}]}],
    ['empty catalogue',{products:[]}],
  ])await check(name+' fails before sending',async()=>{const p=provider(),r=await sendFixture(p,options).invoke();assert.equal(p.calls.length,0);assert.equal(r.body.state,'gallery_error');cleared(r);});

  await check('native-button cards keep captions clean and return exact product CTA URLs', async()=>{
    const all=[1,2,3,4,5,6].map(fixtureProduct), p=provider();
    const fixture=sendFixture(p,{action:'gallery_send_card',products:query=>{
      const after=query.filters.find(filter=>filter[0]==='gt')?.[2]||'';
      return all.filter(product=>product.id>after).slice(0,query.limit);
    }});
    let cursor='page:start';
    const slots=[1,2,3,4,1,2];
    for (const [i,slot] of slots.entries()) {
      const result=await fixture.invoke({cursor,slot});
      assert.equal(result.body.state,'gallery_approved');
      assert.equal(new URL(result.body.button_url).searchParams.get('product'),all[i].id);
      assert.equal(p.calls.length,i+1);
      assert.match(p.calls[i].caption,/₹135\.00/);
      assert.doesNotMatch(p.calls[i].caption,/https?:\/\//);
      checkPurchaseButton(result.body.purchase_url,all[i]);
      assert.equal(result.body.whatsapp_url,result.body.purchase_url);
      assert.equal(result.body.cards,undefined);
      cursor=result.body.next_cursor;
      const expectedPrefix=i===3?'page:':'card:';
      assert.equal(cursor,i===slots.length-1?'':expectedPrefix+all[i].id);
    }
  });
  await check('the existing purchase entry sends product cards before navigation only',async()=>{
    const p=choices(),f=sendFixture(p,{action:'catalog_photos_with_menu'});
    const result=await f.invoke({cursor:'page:start'});
    const pictured=products.slice(0,4);
    assert.equal(p.calls.length,pictured.length);
    assert.deepEqual(result.body.data.map(row=>row.id),[
      'page:'+pictured.at(-1).id,'menu:main',
    ]);
    p.calls.forEach((row,i)=>{
      assert.ok(row.body.startsWith((i+1)+'. '));
      assert.doesNotMatch(row.body,/https?:\/\//);
    });
    const fail=await sendFixture(choices(()=>({ok:false,json:async()=>({success:false})})),{action:'catalog_photos_with_menu'}).invoke();
    assert.deepEqual(fail.body.data.map(row=>row.id),['menu:main']);
  });
  await check('photos-first entry accepts four photos before offering their exact design IDs',async()=>{
    const m=provider(),card=await sendFixture(m,{action:'gallery_purchase_page'}).invoke({cursor:'page:start'});
    const ids=products.slice(0,4).map(product=>'P'+product.id.replaceAll('-','').toUpperCase());
    const next='page:'+products[3].id;
    assert.equal(card.body.state,'gallery_approved');
    assert.equal(m.calls.length,4);
    m.calls.forEach((call,i)=>{
      assert.ok(call.caption.startsWith((i+1)+'. '));
      assert.doesNotMatch(call.caption,/https?:\/\//);
    });
    assert.equal(card.body.selection,[...ids,next].join('|'));
    const opts={action:'gallery_purchase_page_options',products:[...products.slice(0,4)].reverse()};
    const result=await setup(opts).invoke({selection:card.body.selection});
    assert.deepEqual(result.body.data.map(row=>row.id),[...ids,next,'menu:main']);
    const guest=await setup({...opts,retailers:[]}).invoke({selection:card.body.selection});
    assert.deepEqual(guest.body.data.map(row=>row.id),[next,'menu:main']);
    const inconsistent=await setup(opts).invoke({selection:[ids[0],next].join('|')});
    assert.deepEqual(inconsistent.body.data.map(row=>row.id),['menu:main']);
    const failed=await sendFixture(provider(()=>({ok:false})),{action:'gallery_purchase_page'}).invoke();
    assert.equal(failed.body.selection,'');
  });
  await check('purchase gallery returns the pictured product and keeps a native next-page cursor',async()=>{
    const p=provider(),f=sendFixture(p,{action:'gallery_purchase_card'});
    const card=await f.invoke({slot:1,cursor:'page:start'});
    const product=products[0];
    const sku='P'+product.id.replaceAll('-','').toUpperCase();
    assert.equal(p.calls.length,1);
    assert.equal(card.body.product_key,sku);
    assert.equal(card.body.next_cursor,'page:'+product.id);
    assert.equal(new URL(card.body.button_url).searchParams.get('product'),product.id);
    assert.equal(new URL(card.body.purchase_url).searchParams.get('text'),'KGNSHOP P'+product.wa_purchase_code);
    assert.doesNotMatch(p.calls[0].caption,/https?:\/\//);
    checkPurchaseButton(card.body.purchase_url,product);
    const options={action:'gallery_purchase_options',products:{...product,pack_options:[3,6],stock_qty:36},
      stock:ids=>ids.map(id=>({id,managed:true,available:{'16-18':36},total_available:36}))};
    const order=await setup(options).invoke({sku,next:card.body.next_cursor});
    assert.deepEqual(order.body.data.map(row=>row.id),[sku,card.body.next_cursor,'menu:main']);
    const guest=await setup({...options,retailers:[]}).invoke({sku,next:card.body.next_cursor});
    assert.deepEqual(guest.body.data.map(row=>row.id),[card.body.next_cursor,'menu:main']);
  });
  await check('native guest card returns only the registration action and caption without rates',async()=>{
    const p=provider(),fixture=sendFixture(p,{action:'gallery_send_card',retailers:[]});
    const result=await fixture.invoke({slot:1,approved:true});
    assert.equal(result.body.state,'gallery_registration');
    assert.equal(new URL(result.body.button_url).search,'?retailer=register');
    assert.equal(p.calls.length,1);
    assert.doesNotMatch(p.calls[0].caption,/https?:\/\/|₹/);
    assert.equal(fixture.calls.find(call=>call.table==='products').columns,'id,public_image_paths');
    const rejected=await fixture.invoke({slot:2,cursor:'page:start'});
    assert.equal(rejected.status,400);
    assert.equal(rejected.body.button_url,'');
    assert.equal(rejected.body.next_cursor,'');
    assert.equal(p.calls.length,1);
  });
  await check('catalog_gallery remains read-only with the same provider configured',async()=>{
    const p=provider(),r=await sendFixture(p,{action:'catalog_gallery'}).invoke();assert.equal(r.body.state,'gallery_approved');assert.equal(p.calls.length,0);
  });
  function choices(result=()=>accepted()) {
    const calls=[];
    return {calls,fetch:async(url,args)=>{
      assert.equal(url,'https://app.botbiz.io/api/workspace/v1/whatsapp/message/interactive');
      const body=JSON.parse(args.body);assert.equal(body.to,'919000000000');
      assert.equal(body.type,'cta_url');assert.equal(body.headerType,'image');
      assert.equal(body.buttonLabel,'साइज़/पैक/पीस चुनें');assert.ok(body.buttonLabel.length<=20);
      assert.ok(body.body.length<=1024);assert.match(body.body,/साइज़, पैक और पीस चुनें।$/);
      assert.doesNotMatch(body.body,/ऐप|https?:\/\//);calls.push(body);return result(calls.length);
    }};
  }
  await check('WhatsApp order attaches an immutable product-specific option to each of four photos',async()=>{
    const p=choices(),r=await sendFixture(p,{action:'catalog_photos_with_menu'}).invoke();
    assert.equal(r.body.state,'catalog');assert.equal(p.calls.length,4);
    p.calls.forEach((card,i)=>{assert.match(card.headerUrl,new RegExp('fixture-'+(i+1)+'\\.jpg$'));checkPurchaseButton(card.buttonUrl,products[i]);});
    assert.deepEqual(r.body.data.map(x=>x.id),['page:'+products[3].id,'menu:main']);
    assert.equal(new Set(p.calls.map(c=>c.buttonUrl)).size,4);
  });
  await check('old product button remains tied to its own code after later cards and pages',async()=>{
    const p=choices(),f=sendFixture(p,{action:'catalog_photos_with_menu'});await f.invoke();
    const original=p.calls.map(c=>c.buttonUrl);await f.invoke();
    original.forEach((url,i)=>checkPurchaseButton(url,products[i]));
    assert.deepEqual(p.calls.slice(0,4).map(c=>c.buttonUrl),original);
  });
  await check('no trailing product chooser on last page, only existing main menu',async()=>{
    const p=choices(),r=await sendFixture(p,{action:'catalog_photos_with_menu',products:products.slice(0,2)}).invoke();
    assert.equal(p.calls.length,2);assert.deepEqual(r.body.data.map(x=>x.id),['menu:main']);
  });
  await check('per-card order options stop if approval changes during the batch',async()=>{
    const p=choices(),r=await sendFixture(p,{action:'catalog_photos_with_menu',retailers:n=>n<=2?[{user_id:'owner'}]:[]}).invoke();
    assert.equal(p.calls.length,1);assert.equal(r.body.state,'gallery_error');
  });
  await check('interactive failure is not retried or replaced by an app/photo fallback',async()=>{
    const p=choices(()=>({ok:false,json:async()=>({success:false})})),r=await sendFixture(p,{action:'catalog_photos_with_menu'}).invoke();
    assert.equal(p.calls.length,1);assert.equal(r.body.state,'gallery_error');
  });
  await check('manual next page uses the returned cursor and refreshes revoked approval before sending',async()=>{
    let approved=true;const all=[1,2,3,4,5,6].map(fixtureProduct),p=provider();
    const f=sendFixture(p,{retailers:()=>approved?[{user_id:'owner'}]:[],products:query=>{
      const after=query.filters.find(x=>x[0]==='gt')?.[2]||'';
      return all.filter(x=>x.id>after).slice(0,query.limit);
    }});
    const first=await f.invoke();assert.equal(first.body.state,'gallery_approved');assert.equal(p.calls.length,4);
    assert.equal(f.calls.filter(x=>x.table==='products').length,1,'No automatic next-page request');
    approved=false;const second=await f.invoke({cursor:first.body.next_cursor});
    assert.equal(second.body.state,'gallery_registration');assert.equal(second.body.next_cursor,'');assert.equal(p.calls.length,6);
    assert.ok(p.calls.slice(4).every(x=>!x.caption.includes('₹')));
    const queries=f.calls.filter(x=>x.table==='products');assert.equal(queries[1].columns,'id,public_image_paths');
    assert.deepEqual(queries[1].filters,[['eq','published',true],['gt','id',all[3].id]]);
  });
  await check('a separate deliberate request reads current catalogue and can send again; no exactly-once claim',async()=>{
    const p=provider(),f=sendFixture(p);await f.invoke();await f.invoke();assert.equal(p.calls.length,8);assert.equal(f.calls.filter(x=>x.table==='products').length,2);
  });
  console.log(`${passed}/${passed} gallery send fixture checks passed; zero real provider calls`);
})().catch(error=>{console.error(error);process.exitCode=1;});
