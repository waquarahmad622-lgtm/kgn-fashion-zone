// DOM-only registration entry checks; no account, message or order is created.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {JSDOM}=require('jsdom');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function fixture(entry,status=null){
  const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid/index.html?retailer='+entry,runScripts:'outside-only'});
  const w=dom.window;w.eval=code=>vm.runInContext(code,dom.getInternalVMContext());await tick();
  w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};w.setInterval=()=>0;
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  w.eval(read('catalog-data.js'));w.eval(read('customer.js'));
  let calls=0;
  w.fixtureDB={functions:{invoke:async(name,args)=>{
    assert.equal(name,'kgn-retailers');assert.equal(args.body.action,'catalog');calls++;
    return {data:{approved:status==='approved',profile:status?{user_id:'fixture-owner',status,shop_name:'Fixture shop',phone:'9000000000'}:null,products:[]}};
  }}};
  w.eval('sb=window.fixtureDB;');w.eval(read('retailer-access.js'));
  if(status)await w.KGNRetailer.catalog();
  const entryScript=[...w.document.querySelectorAll('script:not([src])')].find(s=>s.textContent.includes('const entry = new URLSearchParams'));
  assert.ok(entryScript);w.eval(entryScript.textContent);w.dispatchEvent(new w.Event('DOMContentLoaded'));
  return {w,get calls(){return calls;},close(){w.close();}};
}
(async()=>{
  const register=await fixture('register');
  try{
    const d=register.w.document;
    assert.equal(d.getElementById('kgnRetailerDialog').open,true);
    assert.equal(d.querySelector('[data-retailer-mode="register"]').getAttribute('aria-pressed'),'true');
    assert.ok(d.getElementById('kgnRetailerShop'));assert.equal(d.getElementById('kgnRetailerConsent').checked,false);
    assert.equal(register.w.KGNRetailer.allowed(),false);assert.equal(register.calls,0);
    d.getElementById('kgnRetailerShop').value='Unsent draft';d.getElementById('kgnRetailerClose').click();register.w.KGNRetailer.open();
    assert.equal(d.getElementById('kgnRetailerShop').value,'Unsent draft');
  }finally{register.close();}
  console.log('PASS registration link opens existing registration form without submitting, consenting or granting approval');
  const login=await fixture('login');
  try{assert.equal(login.w.document.getElementById('kgnRetailerDialog').open,true);assert.equal(login.w.document.getElementById('kgnRetailerShop'),null);assert.equal(login.calls,0);}finally{login.close();}
  console.log('PASS existing login link remains compatible');
  for(const status of ['pending','approved']){
    const f=await fixture('register',status);
    try{assert.equal(f.w.document.getElementById('kgnRetailerDialog').open,true);assert.equal(f.w.document.getElementById('kgnRetailerForm'),null);assert.equal(f.w.KGNRetailer.profile().status,status);assert.equal(f.calls,1);}finally{f.close();}
  }
  console.log('PASS existing pending and approved accounts retain their account view instead of duplicate registration');
  const other=await fixture('arbitrary');
  try{assert.equal(other.w.document.getElementById('kgnRetailerDialog').open,false);}finally{other.close();}
  console.log('PASS arbitrary entry value does not open or change account state');
  assert.match(read('index.html'),/retailer-access\.js\?v=50/);assert.match(read('sw.js'),/retailer-access\.js\?v=50/);
  console.log('PASS service-worker cache references the updated registration script');
})().catch(error=>{console.error(error);process.exitCode=1;});
