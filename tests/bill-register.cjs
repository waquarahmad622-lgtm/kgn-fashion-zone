// Read-only admin register fixture; no real account, customer records or network.
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../admin-bill-issue.js'),'utf8');
const tick=()=>new Promise(r=>setImmediate(r));
const records=(start,n,year=2026)=>Array.from({length:n},(_,i)=>({bill_issued:true,financial_year_start:year,order_number:start+i,issue_date:'2026-12-20',subtotal_paise:30000}));
function setup(){
 const nodes=new Map(),calls=[],downloads=[];let observer,resolveRPC,blob,confirmYes=true;
 const node=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,disabled:false,textContent:'',value:'',listeners:{},addEventListener(t,fn){this.listeners[t]=fn},prepend(){},reset(){},remove(){},click(){downloads.push(this.download)}});return nodes.get(id)};
 const document={getElementById:node,createElement:t=>node('created-'+t),body:{append(){}}};
 const context={document,sessionUser:{id:'fixture-admin'},Intl,Date,Blob,URL:{createObjectURL(b){blob=b;return 'blob:fixture'},revokeObjectURL(){}},setTimeout:()=>{},confirm:()=>confirmYes,MutationObserver:class{constructor(fn){observer=fn}observe(){}},db:{rpc(name,args){calls.push({name,args});return new Promise(r=>resolveRPC=r)}}};
 vm.runInNewContext(src,context);node('kgnBillRegisterYear').value='2026';
 return {node,context,calls,downloads,get blob(){return blob},respond(data,error=null){resolveRPC({data,error})},logout(){context.sessionUser=null;node('adminPanel').hidden=true;observer()},cancel(){confirmYes=false}};
}
let n=0;async function check(name,fn){await fn();n++;console.log('PASS '+name)}
(async()=>{
 await check('register queries fiscal year with bounded page',async()=>{const f=setup();const p=f.node('kgnBillRegisterLoad').onclick();assert.equal(f.calls[0].name,'kgn_list_issued_composition_bills');assert.equal(f.calls[0].args.p_fy,2026);assert.equal(f.calls[0].args.p_limit,100);f.respond(records(10030,2));await p;assert.match(f.node('kgnBillRegisterRows').textContent,/10030/);assert.equal(f.node('kgnBillRegisterNext').disabled,true);assert.equal(f.node('kgnBillRegisterExport').disabled,false)});
 await check('next page uses stable last bill number cursor',async()=>{const f=setup();let p=f.node('kgnBillRegisterLoad').onclick();f.respond(records(10030,100));await p;assert.equal(f.node('kgnBillRegisterNext').disabled,false);f.node('kgnBillRegisterNext').onclick();assert.equal(f.calls[1].args.p_after,10129);f.respond(records(10130,1));await tick();assert.match(f.node('kgnBillRegisterRows').textContent,/10130/)});
 await check('export is explicit, page scoped and confirmed',async()=>{const f=setup();const p=f.node('kgnBillRegisterLoad').onclick();f.respond(records(10030,2));await p;assert.equal(f.downloads.length,0);f.node('kgnBillRegisterExport').onclick();assert.equal(f.downloads[0],'KGN-bill-register-2026-after-0.json');assert.equal(JSON.parse(await f.blob.text()).records.length,2)});
 await check('cancel export does not download',async()=>{const f=setup();const p=f.node('kgnBillRegisterLoad').onclick();f.respond(records(10030,1));await p;f.cancel();f.node('kgnBillRegisterExport').onclick();assert.equal(f.downloads.length,0)});
 await check('changing fiscal year invalidates stale result',async()=>{const f=setup();const p=f.node('kgnBillRegisterLoad').onclick();f.node('kgnBillRegisterYear').value='2025';f.node('kgnBillRegisterYear').listeners.input();f.respond(records(10030,1));await p;assert.equal(f.node('kgnBillRegisterRows').textContent,'');assert.equal(f.node('kgnBillRegisterExport').disabled,true)});
 await check('logout while loading clears register and blocks export',async()=>{const f=setup();const p=f.node('kgnBillRegisterLoad').onclick();f.logout();f.respond(records(10030,1));await p;assert.equal(f.node('kgnBillRegisterRows').textContent,'');f.node('kgnBillRegisterExport').onclick();assert.equal(f.downloads.length,0)});
 await check('account switch blocks previous page export',async()=>{const f=setup();const p=f.node('kgnBillRegisterLoad').onclick();f.respond(records(10030,1));await p;f.context.sessionUser={id:'other'};f.node('kgnBillRegisterExport').onclick();assert.equal(f.downloads.length,0)});
 await check('invalid register response cannot be exported',async()=>{const f=setup();const p=f.node('kgnBillRegisterLoad').onclick();f.respond(records(10030,1,2025));await p;assert.equal(f.node('kgnBillRegisterExport').disabled,true);assert.match(f.node('kgnBillRegisterStatus').textContent,/उपलब्ध नहीं/)});
 console.log(`${n}/${n} admin register fixture checks passed`);
})().catch(e=>{console.error(e);process.exitCode=1});
