// Exercise the actual bundle picker and +/- controls against the shared cart adapter.
const {JSDOM,VirtualConsole}=require('jsdom'),fs=require('fs'),vm=require('vm'),path=require('path'),assert=require('assert/strict');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8'),wait=()=>new Promise(r=>setTimeout(r,0));
const id='11111111-1111-4111-8111-111111111111';
(async()=>{
 const errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc}),w=dom.window;w.eval=c=>vm.runInContext(c,dom.getInternalVMContext());await wait();
 w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false};
 w.eval(read('garment-categories.js'));w.eval(read('customer.js'));w.eval(read('size-stock-ui.js'));await wait();
 const row={id,size_options:['16-18'],pack_options:[3,6],size_rates:{'16-18':135}};
 w.KGNRetailer={allowed:()=>true,profile:()=>({user_id:'fixture-owner'}),rows:()=>[row]};
 w.fixtureDB={rpc:async(name,args)=>{assert.equal(name,'kgn_size_stock_read');return {data:[{id,managed:false,listed_sizes:['16-18'],physical:{'16-18':null},available:{'16-18':null},reserved:{},total_available:36,total_physical:36,total_reserved:0}]}}};
 w.eval(`sb=window.fixtureDB;cloudConfigured=true;products=[{id:'${id}',name:{hi:'Fixture frock',en:'Fixture frock'},image:'./logo.png',sizeOptions:['16-18'],packOptions:[3,6],sizeRates:{'16-18':135}}];window.refreshCloud=async()=>{};`);
 const timers=[];w.setTimeout=(fn,ms)=>{if(ms===1100)timers.push(fn);return 1};w.eval(read('customer-bundles.js'));await timers[0]();
 let commits=0,pending=null,ready=true;w.KGNSharedCart={ready:()=>ready,checkout:()=>pending,rate:()=>13500,commit:async next=>{commits++;w.KGNBundle.replaceShared(next);return true}};
 w.KGNBundle.replaceShared([{id,size:'16-18',pack:3,pieces:3,bundles:1}]);assert.match(w.document.getElementById('cartItems').textContent,/405/);
 w.document.querySelector('[data-kgn-qty][data-d="1"]').click();await wait();assert.equal(w.KGNBundle.getLines()[0].bundles,2);assert.equal(commits,1);assert.match(w.document.getElementById('cartItems').textContent,/810/);
 w.document.querySelector('[data-kgn-qty][data-d="-1"]').click();await wait();assert.equal(w.KGNBundle.getLines()[0].bundles,1);assert.equal(commits,2);
 w.KGNSharedCart.commit=async()=>false;w.document.querySelector('[data-kgn-qty][data-d="-1"]').click();await wait();assert.equal(w.KGNBundle.getLines().length,1,'failed write must not locally remove the item');
 ready=false;assert.equal(w.KGNBundle.ready(),false);ready=true;assert.equal(w.KGNBundle.ready(),true);
 pending={id:'pending'};w.eval('products=[]');w.KGNBundle.replaceShared([{id,size:'16-18',pack:3,pieces:3,bundles:1,name:'Saved pending product'}]);assert.equal(w.KGNBundle.getLines().length,1);assert.match(w.document.getElementById('cartItems').textContent,/Saved pending product/);
 assert.deepEqual(errors,[]);w.close();console.log('PASS actual bundle adapter: shared totals, +/- commits, failed-write preservation, loading lock and unpublished pending-order snapshot');
})().catch(e=>{console.error(e);process.exitCode=1});
