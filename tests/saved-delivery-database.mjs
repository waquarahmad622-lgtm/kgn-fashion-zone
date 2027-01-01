// Local PostgreSQL fixtures only. No hosted order/payment/provider writes.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const source = name => readFileSync(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8');
const patch = source('20270101095857_kgn_saved_delivery_confirmation.sql');
const q = (sql,args=[]) => db.query(sql,args);
const value = async (sql,args=[]) => (await q(sql,args)).rows[0]?.v;
const form = (o,delivery=null,billing=null) => value('select public.kgn_whatsapp_bill_form($1,$2,$3) as v',[o.id,delivery,billing]);
let next=1,checks=0;
const id = () => 'aaaaaaaa-aaaa-4aaa-8aaa-' + String(next++).padStart(12,'0');
const saved = {address:'Fixture shop street 12',city:'Fixture City',pin:'272175',phone:'9000000001'};
async function check(name,fn) {await fn();checks++;console.log('PASS '+name);}
async function buyer() {
  const uid=id(),phone='9'+String(next).padStart(9,'0');
  await q("insert into public.kgn_retailers values($1,$2,'approved')",[uid,phone]);
  await q("insert into private.kgn_retailer_bill_profiles values($1,'Fixture shop','Fixture billing street','unregistered','','09',$1,now())",[uid]);
  return {uid,phone};
}
async function seed(b,changes={}) {
  const o={id:id(),retailer_user_id:b.uid,phone:b.phone,order_number:next+50000,status:'confirmed',checkout_mode:'direct',payment_method:'online',
    payment_status:'paid',payment_link_id:'fixture-link',payment_reference:'fixture-payment',whatsapp_delivery_pending:false,
    whatsapp_receipt_consent_at:'2027-01-01T00:00:00Z',address:saved.address,city:saved.city,pincode:saved.pin,delivery_phone:saved.phone,
    created_at:'2027-01-01T01:00:00Z',updated_at:'2027-01-01T02:00:00Z',...changes};
  const names=Object.keys(o);
  await q('insert into public.kgn_orders('+names.join(',')+') values('+names.map((_,i)=>'$'+(i+1)).join(',')+')',Object.values(o));
  return o;
}
async function pair(previousChanges={}) {
  const b=await buyer(),previous=await seed(b,previousChanges);
  await q("insert into public.kgn_order_events values($1,'payment_verified')",[previous.id]);
  const current=await seed(b,{created_at:'2027-01-01T03:00:00Z',updated_at:null,whatsapp_delivery_pending:true,address:'Pending address',pincode:null});
  return {b,previous,current};
}
try {
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema private;
    create table public.kgn_retailers(user_id uuid primary key,phone text,status text);
    create table public.kgn_orders(id uuid primary key,retailer_user_id uuid,phone text,order_number bigint,status text,checkout_mode text,payment_method text,
      payment_status text,payment_link_id text,payment_reference text,whatsapp_delivery_pending boolean,whatsapp_receipt_consent_at timestamptz,
      address text,city text,pincode text,delivery_phone text,created_at timestamptz,updated_at timestamptz);
    create table public.kgn_order_events(order_id uuid,status text);
    create table private.kgn_retailer_bill_profiles(retailer_user_id uuid primary key,name text,address text,registration text,tax_id text,billing_state_code text,reviewed_by uuid,reviewed_at timestamptz);
    create table private.kgn_issued_composition_bills(order_id uuid primary key,snapshot jsonb);
    create table private.kgn_bill_issuance_control(singleton boolean,enabled boolean,enabled_from timestamptz);
    insert into private.kgn_bill_issuance_control values(true,true,'2026-01-01');
    create function private.kgn_maybe_issue_composition_bill(p_order uuid) returns jsonb language plpgsql as $$begin
      insert into private.kgn_issued_composition_bills select id,to_jsonb(o) from public.kgn_orders o where id=p_order and not whatsapp_delivery_pending on conflict do nothing;
      return '{}'::jsonb;end$$;`);
  await db.exec(source('20261231134500_kgn_whatsapp_billing_self_service.sql'));
  await db.exec(patch);
  const definition=await value("select pg_get_functiondef('public.kgn_whatsapp_bill_form(uuid,jsonb,jsonb)'::regprocedure) as v");
  await db.exec(patch);
  await check('migration is idempotent and form stays service-only',async()=>{
    assert.equal(await value("select pg_get_functiondef('public.kgn_whatsapp_bill_form(uuid,jsonb,jsonb)'::regprocedure) as v"),definition);
    for(const role of ['anon','authenticated'])assert.equal(await value("select has_function_privilege($1,'public.kgn_whatsapp_bill_form(uuid,jsonb,jsonb)','execute') as v",[role]),false);
    assert.equal(await value("select has_function_privilege('service_role','public.kgn_whatsapp_bill_form(uuid,jsonb,jsonb)','execute') as v"),true);
  });
  await check('ready suggests only the same customer address and a read never issues or saves',async()=>{
    const {current}=await pair();const before=await value('select to_jsonb(o) as v from public.kgn_orders o where id=$1',[current.id]);
    assert.deepEqual(await form(current),{state:'ready',delivery_required:true,billing_required:false,saved_delivery:saved});
    assert.deepEqual(await value('select to_jsonb(o) as v from public.kgn_orders o where id=$1',[current.id]),before);
    assert.equal(await value('select count(*)::int as v from private.kgn_issued_composition_bills where order_id=$1',[current.id]),0);
  });
  await check('unpaid current order returns no previous address',async()=>{
    const {current}=await pair();await q("update public.kgn_orders set payment_status='unpaid' where id=$1",[current.id]);
    assert.deepEqual(await form(current),{state:'awaiting_payment'});
  });
  for(const [name,changes] of Object.entries({unpaid:{payment_status:'unpaid'},cancelled:{status:'cancelled'},expired:{status:'expired'},pending:{whatsapp_delivery_pending:true},wrongPhone:{phone:'9000000088'},invalidPin:{pincode:'000000'},invalidMobile:{delivery_phone:'123'},future:{created_at:'2027-01-02'},noReference:{payment_reference:''}})) {
    await check('no suggestion from '+name+' previous order',async()=>{const {current}=await pair(changes);assert.equal((await form(current)).saved_delivery,undefined);});
  }
  await check('paid flag without actual verification event supplies no suggestion',async()=>{
    const {current,previous}=await pair();await q('delete from public.kgn_order_events where order_id=$1',[previous.id]);assert.equal((await form(current)).saved_delivery,undefined);
  });
  await check('another retailer with the same order phone cannot supply an address',async()=>{
    const {current,previous}=await pair();const other=await buyer();await q('update public.kgn_orders set retailer_user_id=$2 where id=$1',[previous.id,other.uid]);
    assert.equal((await form(current)).saved_delivery,undefined);
  });
  await check('first-time customer and already-saved order expose no historical suggestion',async()=>{
    const b=await buyer();const current=await seed(b,{whatsapp_delivery_pending:true});assert.equal((await form(current)).saved_delivery,undefined);
    await q('update public.kgn_orders set whatsapp_delivery_pending=false where id=$1',[current.id]);
    assert.equal((await form(current)).saved_delivery,undefined);
  });
  for(const separator of ['\\n','\n'])await check('strip exact trailing mobile annotation ('+JSON.stringify(separator)+')',async()=>{
    const {current}=await pair({address:saved.address+separator+'डिलीवरी मोबाइल '+saved.phone});assert.deepEqual((await form(current)).saved_delivery,saved);
  });
  await check('newest eligible saved shipping is offered',async()=>{
    const {b,current}=await pair();const newer=await seed(b,{updated_at:'2027-01-01T02:30:00Z',address:'Newer saved fixture street'});
    await q("insert into public.kgn_order_events values($1,'payment_verified')",[newer.id]);assert.equal((await form(current)).saved_delivery.address,newer.address);
  });
  await check('later fulfillment update of an older order cannot replace the most recent order address',async()=>{
    const {b,current,previous}=await pair();
    await q("update public.kgn_orders set updated_at='2027-01-03' where id=$1",[previous.id]);
    const recent=await seed(b,{created_at:'2027-01-01T02:00:00Z',address:'Most recent order shipping street'});
    await q("insert into public.kgn_order_events values($1,'payment_verified')",[recent.id]);
    assert.equal((await form(current)).saved_delivery.address,recent.address);
  });
  await check('customer confirmation saves shown facts once without changing the profile or previous order',async()=>{
    const {b,current,previous}=await pair();const before=await value('select to_jsonb(o) as v from public.kgn_orders o where id=$1',[previous.id]);
    const profile=await value('select to_jsonb(p) as v from private.kgn_retailer_bill_profiles p where retailer_user_id=$1',[b.uid]);
    const shown=(await form(current)).saved_delivery;
    assert.equal((await form(current,shown)).state,'saved');
    assert.equal((await form(current,shown)).state,'already_saved');
    assert.equal(await value('select count(*)::int as v from private.kgn_issued_composition_bills where order_id=$1',[current.id]),1);
    assert.deepEqual(await value('select to_jsonb(p) as v from private.kgn_retailer_bill_profiles p where retailer_user_id=$1',[b.uid]),profile);
    assert.deepEqual(await value('select to_jsonb(o) as v from public.kgn_orders o where id=$1',[previous.id]),before);
  });
  await check('customer may change shipping while keeping saved billing',async()=>{
    const {current}=await pair();assert.equal((await form(current,{...saved,address:'Edited customer shipping street'})).state,'saved');
    assert.match(await value('select address as v from public.kgn_orders where id=$1',[current.id]),/^Edited customer shipping street/);
  });
  console.log(`${checks} saved-delivery database scenarios passed`);
}finally{await db.close();}
