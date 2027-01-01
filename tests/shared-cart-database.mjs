// Isolated PostgreSQL fixture. Never contacts Supabase, Botbiz or Razorpay.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite(),q=(sql,args=[])=>db.query(sql,args),v=async(sql,args=[])=> (await q(sql,args)).rows[0]?.v;
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',P='11111111-1111-4111-8111-111111111111',Q='22222222-2222-4222-8222-222222222222';
const line=(id=P,size='16-18',pieces=3,bundles=1)=>({id,size,pack:pieces,pieces,bundles});
let checks=0;const test=async(name,fn)=>{await fn();checks++;console.log('PASS '+name)};
const wa=(uid,revision=null,lines=null)=>v('select public.kgn_whatsapp_cart($1,$2,$3) v',[uid,revision,lines]);
const app=(uid,revision=null,lines=null)=>v("select set_config('fixture.uid',$1,false)",[uid]).then(()=>v('select public.kgn_my_cart($1,$2) v',[revision,lines]));
try{
await db.exec(`create role anon;create role authenticated;create role service_role;create schema private;create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
create table public.kgn_retailers(user_id uuid primary key,status text);
create table public.products(id uuid primary key,published boolean,unit text,size_options text[],pack_options int[],size_rates jsonb,name_hi text,name_en text,sku text);
create table public.kgn_storefront_offer_rates(singleton boolean,rates jsonb,revision int);
create table public.kgn_storefront_promotions(section text,visible boolean,priced boolean,revision int,product_ids uuid[]);
create table public.kgn_orders(id uuid primary key default gen_random_uuid(),retailer_user_id uuid,checkout_mode text default 'direct',payment_status text default 'unpaid',status text default 'confirmed',created_at timestamptz default now(),items jsonb,subtotal_paise bigint,payment_url text,payment_link_state text default 'ready',order_number bigint generated always as identity,tracking_hash bytea);
create function public.kgn_prepare_phone_checkout(p_buyer jsonb,p_lines jsonb,p_token text,p_policy text,p_expected_subtotal bigint,p_phone_user uuid) returns jsonb language plpgsql as $$declare oid uuid;begin
 select id into oid from public.kgn_orders where tracking_hash=sha256(convert_to(p_token,'UTF8'));if found then return jsonb_build_object('id',oid);end if;
 insert into public.kgn_orders(items,subtotal_paise,tracking_hash,payment_url) values(p_lines,p_expected_subtotal,sha256(convert_to(p_token,'UTF8')),'https://rzp.io/fixture') returning id into oid;return jsonb_build_object('id',oid);end$$;
`);
await q("insert into public.kgn_retailers values($1,'approved'),($2,'approved')",[A,B]);
await q("insert into public.products values($1,true,'piece',array['16-18','32-34'],array[3,6],'{\"16-18\":135,\"32-34\":225}','Fixture frock','Fixture frock','KGN-A'),($2,true,'piece',array['20-30'],array[3,6],'{\"20-30\":200}','Fixture set','Fixture set','KGN-B')",[P,Q]);
await db.exec(readFileSync(new URL('../supabase/migrations/20270101192212_kgn_shared_customer_cart.sql',import.meta.url),'utf8'));
await test('app and WhatsApp start with one empty retailer cart',async()=>{assert.equal((await app(A)).revision,0);assert.deepEqual((await wa(A)).lines,[])});
await test('app edit immediately visible through WhatsApp read with server rates',async()=>{let s=await app(A,0,[line()]);assert.equal(s.pieces,3);assert.equal(s.subtotal_paise,40500);assert.deepEqual((await wa(A)).lines,s.lines)});
await test('WhatsApp 3-to-6 pieces visible through app read',async()=>{let s=await wa(A,1,[line(P,'16-18',6)]);assert.equal(s.pieces,6);assert.equal((await app(A)).subtotal_paise,81000)});
await test('stale write cannot overwrite concurrent edit',async()=>{const r=await app(A,1,[line()]);assert.equal(r.state,'conflict');assert.equal(r.pieces,6);assert.equal(r.revision,2)});
await test('accounts isolated and no anonymous cart access',async()=>{assert.deepEqual((await app(B)).lines,[]);await assert.rejects(app(''),/login/);await assert.rejects(wa('cccccccc-cccc-4ccc-8ccc-cccccccccccc'),/approval/)});
await test('rate injection ignored and invalid bundles rejected',async()=>{const s=await app(A,2,[{...line(),expected_unit_paise:1}]);assert.equal(s.subtotal_paise,40500);await assert.rejects(wa(A,s.revision,[line(Q,'20-30',3)]),/size or pieces/);await assert.rejects(wa(A,s.revision,[line(),line()]),/Duplicate/)});
await test('remove and clear sync in both directions',async()=>{let s=await wa(A);s=await wa(A,s.revision,[line(),line(Q,'20-30',6)]);assert.equal((await app(A)).subtotal_paise,160500);s=await app(A,s.revision,[line(Q,'20-30',6)]);assert.equal((await wa(A)).pieces,6);s=await wa(A,s.revision,[]);assert.equal((await app(A)).pieces,0)});
await test('offer rates are canonical for both channels',async()=>{await q("insert into public.kgn_storefront_offer_rates values(true,$1,1)",[JSON.stringify({[P]:12000})]);await q("insert into public.kgn_storefront_promotions values('offers',true,true,1,$1)",[[P]]);let s=await wa(A);s=await wa(A,s.revision,[line()]);assert.equal(s.subtotal_paise,36000);assert.equal((await app(A)).subtotal_paise,36000);await db.exec('delete from public.kgn_storefront_offer_rates;delete from public.kgn_storefront_promotions;')});
let order;
await test('existing 10037-like order adopted without an order or payment write',async()=>{const items=[{...line(),rate_paise:13500},{...line(Q,'20-30',6),rate_paise:20000},{...line(P,'32-34',3),rate_paise:13500}];await q("insert into public.kgn_orders(retailer_user_id,items,subtotal_paise,payment_url) values($1,$2,201000,'https://rzp.io/already-exists')",[B,items]);const count=await v('select count(*)::int v from public.kgn_orders');const s=await app(B);order=s.order.id;assert.equal(s.state,'checkout');assert.equal(s.pieces,12);assert.equal(s.subtotal_paise,201000);assert.equal((await wa(B)).order.id,order);assert.equal(await v('select count(*)::int v from public.kgn_orders'),count)});
await test('pending payment freezes amount and rejects edits without creating another order',async()=>{const s=await wa(B),r=await app(B,s.revision,[]);assert.equal(r.state,'checkout');assert.equal(r.pieces,12);assert.equal(r.subtotal_paise,201000);const result=await v('select public.kgn_prepare_retailer_checkout($1,$2,$3,$4,$5,null,$6) v',[{},[line()],'a'.repeat(64),'fixture',40500,B]);assert.equal(result.shared_existing,true);assert.equal(result.id,order);assert.equal(await v('select count(*)::int v from public.kgn_orders'),1)});
await test('paid order clears both carts exactly once',async()=>{await q("update public.kgn_orders set payment_status='paid' where id=$1",[order]);const s=await wa(B);assert.equal(s.pieces,0);assert.equal(s.order,null);assert.equal((await app(B)).revision,s.revision)});
await test('new checkout is atomically attached and cross-channel retry reuses it',async()=>{let s=await wa(A);s=await wa(A,s.revision,[line()]);const params=[{},[line()],'b'.repeat(64),'fixture',40500,A];const first=await v('select public.kgn_prepare_retailer_checkout($1,$2,$3,$4,$5,null,$6) v',params);params[2]='c'.repeat(64);const second=await v('select public.kgn_prepare_retailer_checkout($1,$2,$3,$4,$5,null,$6) v',params);assert.equal(second.id,first.id);assert.equal(second.shared_existing,true);assert.equal(await v('select count(*)::int v from public.kgn_orders'),2)});
await test('API privileges deny other-account and anonymous service entry',async()=>{assert.equal(await v("select has_function_privilege('anon','public.kgn_my_cart(bigint,jsonb)','execute') v"),false);assert.equal(await v("select has_function_privilege('authenticated','public.kgn_whatsapp_cart(uuid,bigint,jsonb)','execute') v"),false);assert.equal(await v("select has_table_privilege('authenticated','private.kgn_customer_carts','select') v"),false)});
console.log(checks+' shared cart database scenarios passed');
}finally{await db.close()}
