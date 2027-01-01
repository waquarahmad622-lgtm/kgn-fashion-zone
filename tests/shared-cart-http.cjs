// Actual WhatsApp HTTP handler; in-memory database and forbidden provider/payment calls.
const fs=require('fs'),vm=require('vm'),path=require('path'),ts=require('typescript'),assert=require('assert/strict'),{webcrypto}=require('crypto');
const root=path.join(__dirname,'../supabase/functions/kgn-chat-checkout'),P='11111111-1111-4111-8111-111111111111',uid='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const product={id:P,sku:'KGN-A',published:true,unit:'piece',name_hi:'Fixture frock',size_options:['16-18'],pack_options:[3,6],size_rates:{'16-18':135},stock_qty:36};
let handler,state={state:'ready',revision:0,lines:[],pieces:0,subtotal_paise:0,order:null},writes=0,network=0,conflict=false;
const norm=rows=>rows.map(l=>({...l,name:'Fixture frock',expected_unit_paise:13500}));
const db={from(table){let single=false;const x={select:()=>x,eq:()=>x,in:()=>x,limit:()=>x,single:()=>{single=true;return x},maybeSingle:()=>{single=true;return x},then(resolve,reject){let data=table==='kgn_whatsapp_pay_bot'?{id:true}:table==='kgn_retailers'?[{user_id:uid,contact_name:'Fixture customer',address:'Fixture Street Market',city:'Fixture City'}]:table==='kgn_commerce_settings'?{orders_enabled:true,online_enabled:true,direct_checkout_enabled:true,phone_verification_required:false,policy_version:'fixture'}:table==='products'?(single?product:[product]):null;return Promise.resolve({data,error:null}).then(resolve,reject)}};return x},rpc:async(name,args)=>{
 if(name==='kgn_whatsapp_cart'){if(args.p_lines){writes++;if(conflict){state={...state,revision:state.revision+1};return {data:{...state,state:'conflict'}}}assert.equal(args.p_revision,state.revision);const lines=norm(args.p_lines);state={...state,revision:state.revision+1,lines,pieces:lines.reduce((n,l)=>n+l.pieces*l.bundles,0),subtotal_paise:lines.reduce((n,l)=>n+l.pieces*l.bundles*13500,0)}}return {data:structuredClone(state)}}
 if(name==='kgn_shared_cart_price')return {data:norm(args.p_lines)};
 if(name==='kgn_size_stock_whatsapp')return {data:[{id:P,managed:false,listed_sizes:['16-18'],physical:{'16-18':null},reserved:{},available:{'16-18':null},total_physical:36,total_reserved:0,total_available:36}]};
 throw Error('Forbidden RPC '+name);
}};
const cache=new Map();function load(file){if(cache.has(file))return cache.get(file);const m={exports:{}};const source=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});assert.equal(source.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);vm.runInNewContext(source.outputText,{module:m,exports:m.exports,require(name){if(name==='./catalog-add.ts')return {};if(name.startsWith('node:'))return require(name);if(name.startsWith('npm:'))return {createClient:()=>db};return load(name)},Deno:{env:{get:k=>k==='SUPABASE_URL'?'https://fixture.supabase.co':'fixture-secret'},serve:h=>handler=h},crypto:webcrypto,TextEncoder,Uint8Array,URL,Response,Request,AbortSignal,atob,btoa,fetch(){network++;throw Error('Provider/payment calls forbidden')}});cache.set(file,m.exports);return m.exports}
load('index.ts');const key=load('checkout.ts').listingProductKey(P);
const invoke=async(action,body)=>{const res=await handler(new Request('https://fixture.supabase.co/functions/v1/kgn-chat-checkout',{method:'POST',headers:{'content-type':'application/json','x-kgn-whatsapp-key':'a'.repeat(64),'x-kgn-whatsapp-sender':'919000000000','x-kgn-whatsapp-action':action},body:JSON.stringify({sku:key,...body})}));return res.json()};
(async()=>{
 let r=await invoke('cart_add',{choice:key+'_16-18_3_3'});assert.equal(r.state,'cart_open');assert.match(r.message,/405/);let token=r.cart_token;assert.equal(state.pieces,3);
 // An app change must supersede the old contact's token and obsolete quantity buttons.
 state={...state,revision:state.revision+1,lines:norm([{id:P,size:'16-18',pack:6,pieces:6,bundles:1}]),pieces:6,subtotal_paise:81000};
 let options=await invoke('cart_options',{cart:token});assert.ok(options.data.some(x=>x.id==='cart:bill'));
 const n=writes;r=await invoke('cart_add',{cart:token,choice:'cart:clear'});assert.match(r.message,/बदल चुका/);assert.equal(writes,n);token=r.cart_token;
 r=await invoke('cart_add',{cart:token,choice:'cart:bill',confirmation_mode:'button'});assert.equal(r.state,'review');assert.match(r.message,/810/);const quote=r.quote_token,confirmation=r.confirmation_code;
 state={...state,revision:state.revision+1};r=await invoke('confirm',{quote_token:quote,confirmation});assert.equal(r.state,'invalid','obsolete bill cannot place an order');assert.equal(network,0);
 r=await invoke('cart_add',{choice:key+'_16-18_3_3'});token=r.cart_token;assert.equal(state.pieces,3);
 conflict=true;r=await invoke('cart_add',{cart:token,choice:'cart:clear'});assert.match(r.message,/दूसरी जगह/);assert.equal(state.pieces,3);conflict=false;
 state={...state,state:'checkout',pieces:12,subtotal_paise:201000,order:{id:'existing-order',order_number:10037,payment_url:'https://rzp.io/existing'}};
 r=await invoke('cart_add',{choice:key+'_16-18_3_3'});assert.match(r.message,/10037/);
 r=await invoke('cart_add',{choice:'cart:bill',confirmation_mode:'button'});assert.equal(r.state,'review');assert.match(r.message,/2010/);
 r=await invoke('confirm',{quote_token:r.quote_token,confirmation:r.confirmation_code});assert.equal(r.state,'payment_ready');assert.equal(r.order_id,'existing-order');assert.equal(r.payment_url,'https://rzp.io/existing');assert.equal(network,0);
 console.log('PASS shared WhatsApp HTTP: authoritative database rows, app changes, stale menu/bill rejection, CAS conflict, same #10037 payment link; zero provider/payment calls');
})().catch(e=>{console.error(e);process.exitCode=1});
