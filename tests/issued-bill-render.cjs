// Offline unit fixture: no browser, Supabase, payments, or provider calls.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../composition-bill.js'),'utf8');
function element(){return {textContent:'',hidden:true,attrs:{},children:[],setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},replaceChildren(...c){this.children=c},insertCell(){const c=element();this.children.push(c);return c}}}
function setup(){const nodes=new Map();const document={getElementById(id){if(!nodes.has(id))nodes.set(id,element());return nodes.get(id)},createElement(){return element()}}; const window={};vm.runInNewContext(source,{window,document,Intl,Date});return {api:window.KGNCompositionBill,node:id=>document.getElementById(id)}}
const draft={id:'fixture-only',order_number:10030,items:[{name:'Fixture blouse',sku:'FIXTURE',size:'M',hsn:'6206',quantity:3,rate_paise:10000}],subtotal_paise:30000,shipping_paise:0,delivery_payment:'courier_collect',paid_at:'2026-12-20T04:00:00Z',payment_verified:true,payment_status:'paid',payment_method:'online',recipient:{name:'Fixture recipient',address:'Fixture billing address'}};
const issued={...draft,bill_issued:true,issue_date:'2026-12-20',template_version:'composition-v1',billing_state_code:'09',supplier:{gstin:'09AXKPA0346E1ZV'},recipient:{name:'Fixture recipient',address:'Fixture billing address',gstin:'Unregistered',registration:'unregistered',state_code:'09'},delivery_recipient:{address:'Separate fixture delivery address',city:'Fixture city',pincode:'272175'}};
let n=0;function check(name,fn){fn();n++;console.log('PASS '+name)}
check('legacy paid receipt remains draft with no issue date',()=>{const f=setup();f.api.render(draft);assert.match(f.node('billState').textContent,/प्रारूप/);assert.equal(f.node('issueDate').textContent,'');assert.equal(String(f.node('billNo').textContent),'10030')});
check('issued snapshot renders same bill number and fixed issue date',()=>{const f=setup();f.api.render(issued);assert.match(f.node('billState').textContent,/जारी/);assert.equal(f.node('issueDate').textContent,'2026-12-20');assert.equal(String(f.node('billNo').textContent),'10030');f.api.render(issued);assert.equal(f.node('issueDate').textContent,'2026-12-20')});
check('billing and shipping address remain distinct',()=>{const f=setup();f.api.render(issued);assert.equal(f.node('recipientAddress').textContent,'Fixture billing address');assert.match(f.node('deliveryAddress').textContent,/Separate fixture delivery address/)});
check('missing HSN prevents issued rendering',()=>{const f=setup();assert.throws(()=>f.api.render({...issued,items:[{...issued.items[0],hsn:null}]}),/Incomplete issued bill/)});
check('invalid issue date prevents issued rendering',()=>{const f=setup();assert.throws(()=>f.api.render({...issued,issue_date:'2026-02-31'}),/Incomplete issued bill/)});
check('inconsistent billing state prevents issued rendering',()=>{const f=setup();assert.throws(()=>f.api.render({...issued,billing_state_code:'19'}),/Incomplete issued bill/)});
check('billing state is displayed without inventing place of supply',()=>{const f=setup();f.api.render({...issued,billing_state_code:'19',recipient:{...issued.recipient,state_code:'19'}});assert.match(f.node('billState').textContent,/जारी/);assert.doesNotMatch(f.node('billNotice').textContent,/उत्तर प्रदेश/)});
check('unpaid issued bill keeps its date, shows due and hides payment date',()=>{const f=setup();f.api.render({...issued,payment_verified:false,payment_status:'unpaid',paid_at:null});assert.equal(f.node('issueDate').textContent,'2026-12-20');assert.equal(f.node('paidAt').textContent,'');assert.equal(f.node('paidAtRow').hidden,true);assert.equal(f.node('paidMark').hidden,true);assert.match(f.node('paymentStatus').textContent,/भुगतान बाकी/);assert.equal(f.node('amountDue').textContent,'₹300.00')});
check('unknown payment never becomes due or paid by inference',()=>{const f=setup();f.api.render({...issued,payment_verified:false,payment_status:'unknown',paid_at:null});assert.match(f.node('paymentStatus').textContent,/उपलब्ध नहीं/);assert.match(f.node('amountDue').textContent,/उपलब्ध नहीं/);assert.equal(f.node('paidAt').textContent,'')});
check('pending WhatsApp delivery preserves billing address without fabricated ship-to',()=>{const f=setup();f.api.render({...issued,delivery_recipient:{pending:true}});assert.match(f.node('deliveryAddress').textContent,/देना बाकी/);assert.equal(f.node('recipientAddress').textContent,'Fixture billing address')});
check('verified payment still requires a real date and consistent status',()=>{const f=setup();assert.throws(()=>f.api.render({...issued,paid_at:null}),/payment verification/);assert.throws(()=>f.api.render({...issued,payment_status:'unpaid'}),/payment verification/)});
check('amount mismatch still rejected',()=>{const f=setup();assert.throws(()=>f.api.render({...issued,subtotal_paise:1}),/Receipt total/)});
check('clear removes previous issue date, items, signature and stamp',()=>{const f=setup();f.api.render(issued);f.api.clear();assert.equal(f.node('issueDate').textContent,'');assert.equal(f.node('items').children.length,0);assert.equal(f.node('issuerSignature').attrs.src,undefined);assert.equal(f.node('issuerStamp').attrs.src,undefined);assert.match(f.node('billState').textContent,/प्रारूप/)});
check('A crore-scale Indian invoice preserves exact paise and words',()=>{
 const fixture=setup();
 const items=[{...issued.items[0],quantity:10000,rate_paise:1_234_567},{...issued.items[0],quantity:7,rate_paise:113}];
 const expected=12_345_670_791;
 assert.equal(items.reduce((sum,row)=>sum+BigInt(row.quantity)*BigInt(row.rate_paise),0n),BigInt(expected));
 fixture.api.render({...issued,items,subtotal_paise:expected,shipping_paise:0,payment_verified:false,payment_status:'unpaid',paid_at:null});
 assert.equal(fixture.node('total').textContent,'₹12,34,56,707.91');
 assert.equal(fixture.node('totalWords').textContent,'Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Seven Rupees and Ninety One Paise Only');
 assert.throws(()=>fixture.api.render({...issued,items,subtotal_paise:expected+1}),/Receipt total/);
});
console.log(`${n}/${n} offline renderer checks passed`);
