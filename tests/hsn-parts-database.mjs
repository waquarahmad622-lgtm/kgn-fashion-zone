// Isolated per-size/component classification regression checks. No live data,
// checkout, payment, provider, source images or production configuration is used.
// Existing fixture grants and stock/access definitions mirror the prior DB suites.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const db=new PGlite();
const admin='11111111-1111-4111-8111-111111111111';
const owner='22222222-2222-4222-8222-222222222222';
const other='33333333-3333-4333-8333-333333333333';
const ownerPhone='7905275441';
const migrations=new URL('../supabase/migrations/',import.meta.url);
const candidate='20261220093004_kgn_product_hsn_parts.sql';
const q=(sql,args=[])=>db.query(sql,args);
const value=async(sql,args=[])=> (await q(sql,args)).rows[0]?.v;
const apply=name=>db.exec(readFileSync(new URL(name,migrations),'utf8'));
let passed=0,failed=0,nextProduct=1,nextOrder=1;
async function check(name,fn){try{await fn();passed++;console.log('PASS',name);}catch(error){failed++;console.error('FAIL',name,'\n'+error.stack);}}
async function as(role,uid,fn){
  await db.exec('reset role');
  await q("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[uid||'',JSON.stringify({sub:uid||'',role,fixture:true})]);
  await db.exec('set role '+role);
  try{return await fn();}finally{await db.exec('reset role');}
}
const service=fn=>as('service_role',null,fn);
const user=(uid,fn)=>as('authenticated',uid,fn);
const product=sku=>value('select to_jsonb(p) as v from public.products p where sku=$1',[sku]);
const signature='public.kgn_whatsapp_catalog_hsn_parts(text,text,timestamptz,jsonb)';
const parts=[{name:'Shirt',hsn:'6205',count:1},{name:'Jeans',hsn:'62034290',count:1}];
const group=(size='*',entries=parts)=>({size,parts:entries});
const groups=[group()];
const json=value=>JSON.stringify(value);
const saved=order=>value('select snapshot as v from private.kgn_issued_composition_bills where order_id=$1',[order.id]);
const storedOrder=order=>value('select to_jsonb(o) as v from public.kgn_orders o where id=$1',[order.id]);
const receipt=(order,uid=owner,numeric=false)=>user(uid,()=>value(numeric?'select public.kgn_app_payment_receipt_number($1) as v':'select public.kgn_app_payment_receipt($1) as v',[numeric?String(order.order_number):order.id]));
const draft=(sku,action,data={},phone=ownerPhone)=>service(()=>value('select public.kgn_whatsapp_catalog_draft($1,$2,$3,$4::jsonb) as v',[phone,sku,action,json(data)]));
const setParts=(sku,expected,classification,phone=ownerPhone)=>service(()=>value('select public.kgn_whatsapp_catalog_hsn_parts($1,$2,$3,$4::jsonb) as v',[phone,sku,expected,json(classification)]));
const visibility=(sku,published,phone=ownerPhone)=>service(()=>value('select public.kgn_apply_whatsapp_catalog_visibility($1,$2,$3) as v',[phone,sku,published]));
async function grantWindow(uid=admin,active=true){
  await db.exec('delete from private.kgn_whatsapp_catalog_access');
  await q("insert into private.kgn_whatsapp_catalog_access values($1,statement_timestamp()+case when $2 then interval '15 minutes' else interval '-1 second' end)",[uid,active]);
}
async function seedProduct(changes={}){
  const row={sku:'PARTS-'+nextProduct++,hsn:null,published:false,size_options:['M','L'],stock_qty:40,...changes};
  const columns=Object.keys(row);
  await q('insert into public.products('+columns.join(',')+') values('+columns.map((_,i)=>'$'+(i+1)).join(',')+')',Object.values(row).map((v,i)=>columns[i]==='hsn_parts'&&v!==null?json(v):v));
  return product(row.sku);
}
async function order(lines,changes={}){
  const row={id:'aaaaaaaa-aaaa-4aaa-8aaa-'+String(nextOrder).padStart(12,'0'),order_number:20000+nextOrder++,retailer_user_id:owner,
    checkout_mode:'direct',payment_method:'online',payment_status:'unpaid',status:'confirmed',address:'Fixture delivery street',city:'Fixture city',pincode:'272175',
    delivery_payment:'courier_collect',shipping_paise:0,items:json(lines),subtotal_paise:lines.reduce((sum,line)=>sum+line.quantity*line.rate_paise,0),buyer_name:'Fixture buyer',...changes};
  const columns=Object.keys(row);
  await service(()=>q('insert into public.kgn_orders('+columns.join(',')+') values('+columns.map((_,i)=>'$'+(i+1)).join(',')+')',Object.values(row)));
  return row;
}
const line=(p,size='M',changes={})=>({id:p.id,name:'Fixture set',size,pack:3,pieces:3,bundles:2,quantity:6,rate_paise:15950,hsn:'9999',hsn_parts:[{name:'Forged',hsn:'0000',count:9}],...changes});
const listing=(extra={})=>({category:'kids',name_hi:'नमूना',name_en:'Fixture set',name_ur:'نمونہ',desc_hi:'नमूना',desc_en:'Fixture description',desc_ur:'نمونہ',unit:'pcs',rate:159.5,
  size_options:['M','L'],pack_options:[3,6],size_rates:{M:159.5,L:169.5},size_original_rates:{M:199.5,L:209.5},is_new:true,is_featured:false,original:['fixture/original.webp'],...extra});

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema private; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to anon,authenticated,service_role;
    grant usage on schema private to service_role;
    create table public.admin_users(user_id uuid primary key references auth.users(id));
    grant select on public.admin_users to authenticated;
    create table public.kgn_retailers(user_id uuid primary key references auth.users(id),status text not null,gst text not null default '');
    alter table public.kgn_retailers enable row level security;
    grant select on public.kgn_retailers to authenticated;
    grant all on public.kgn_retailers to service_role;
    create policy retailer_read on public.kgn_retailers for select to authenticated
      using(user_id=auth.uid() or exists(select 1 from public.admin_users where user_id=auth.uid()));
    create table public.kgn_orders(
      id uuid primary key,order_number bigint not null unique,retailer_user_id uuid references auth.users(id) on delete set null,
      checkout_mode text not null,payment_method text not null,payment_status text not null,status text not null,
      payment_reference text,payment_link_id text,whatsapp_delivery_pending boolean default false,
      address text,city text,pincode text,delivery_payment text,shipping_paise bigint,items jsonb,
      subtotal_paise bigint,buyer_name text,created_at timestamptz not null default now());
    alter table public.kgn_orders enable row level security;
    grant select on public.kgn_orders to authenticated;
    grant all on public.kgn_orders to service_role;
    create policy order_admin_read on public.kgn_orders for select to authenticated
      using(exists(select 1 from public.admin_users where user_id=auth.uid()));
    create table public.kgn_order_events(
      id bigint generated always as identity primary key,
      order_id uuid not null references public.kgn_orders(id) on delete cascade,
      status text not null,created_at timestamptz not null default now());
    alter table public.kgn_order_events enable row level security;
    grant select on public.kgn_order_events to authenticated;
    grant all on public.kgn_order_events to service_role;
    grant usage,select on sequence public.kgn_order_events_id_seq to service_role;
    create policy event_admin_read on public.kgn_order_events for select to authenticated
      using(exists(select 1 from public.admin_users where user_id=auth.uid()));
    create function public.kgn_app_payment_receipt(p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$select null::jsonb$$;
    create function public.kgn_app_payment_receipt_number(p_order_number text) returns jsonb language sql stable security definer set search_path='' as $$select null::jsonb$$;
    revoke all on function public.kgn_app_payment_receipt(uuid),public.kgn_app_payment_receipt_number(text) from public,anon;
    grant execute on function public.kgn_app_payment_receipt(uuid),public.kgn_app_payment_receipt_number(text) to authenticated;
    create schema storage;
    grant usage on schema storage to service_role;
    create table private.kgn_whatsapp_catalog_access(user_id uuid not null,expires_at timestamptz not null);
    create table storage.objects(bucket_id text not null,name text not null,primary key(bucket_id,name));
    create table public.products(
      id uuid primary key default gen_random_uuid(),sku text not null,category text default 'ladies',
      name_hi text default '',name_en text default 'Fixture garment',name_ur text default '',
      desc_hi text default '',desc_en text default '',desc_ur text default '',unit text default 'pcs',
      rate numeric default 100,sale_rate numeric,moq integer default 3,
      size_options text[] default array['M'],pack_options integer[] default array[3],
      size_rates jsonb default '{"M":100}',size_original_rates jsonb default '{}',
      is_new boolean default false,is_featured boolean default false,
      image_path text not null default '',image_paths text[] not null default array[]::text[],
      public_image_paths text[] not null default array[]::text[],
      published boolean not null default false,stock_qty integer,
      updated_at timestamptz not null default clock_timestamp()
    );
    alter table public.products enable row level security;
    create policy fixture_product_admin on public.products for all to authenticated
      using(auth.uid()='${admin}') with check(auth.uid()='${admin}');
    grant select on public.products to anon,authenticated;
    grant insert,update on public.products to authenticated;
    grant all on public.products,public.admin_users,private.kgn_whatsapp_catalog_access,storage.objects to service_role;
    create table public.fixture_stock_audit(
      product_id uuid,action text,quantity integer,note text,actor uuid,claims jsonb
    );
    create function public.kgn_stock_action(p_product_id uuid,p_action text,p_quantity integer,p_note text)
    returns integer language plpgsql security definer set search_path='' as $$
    declare result integer;
    begin
      if not exists(select 1 from public.admin_users where user_id=auth.uid()) then
        raise exception 'Admin only';
      end if;
      if p_action is distinct from 'opening' or p_quantity is null or p_quantity < 0 then
        raise exception 'Invalid stock action';
      end if;
      update public.products set stock_qty=p_quantity where id=p_product_id and stock_qty is null
        returning stock_qty into result;
      if result is null then raise exception 'Opening stock unavailable'; end if;
      insert into public.fixture_stock_audit values(p_product_id,p_action,p_quantity,p_note,auth.uid(),
        current_setting('request.jwt.claims',true)::jsonb);
      return result;
    end;
    $$;
    revoke all on function public.kgn_stock_action(uuid,text,integer,text) from public,anon,authenticated;
    grant execute on function public.kgn_stock_action(uuid,text,integer,text) to service_role;

    create function public.kgn_can_add_whatsapp_catalog_product(p_phone text)
      returns boolean language sql stable set search_path='' as $$
      select coalesce(p_phone = '7905275441', false) and exists (
        select 1 from private.kgn_whatsapp_catalog_access grant_window
        join public.admin_users admin on admin.user_id = grant_window.user_id
        where grant_window.expires_at > statement_timestamp()
      );
      $$;
    revoke all on function public.kgn_can_add_whatsapp_catalog_product(text) from public,anon,authenticated;
    grant execute on function public.kgn_can_add_whatsapp_catalog_product(text) to service_role;
    grant all on public.admin_users,private.kgn_whatsapp_catalog_access,storage.objects to service_role;
  `);

  for(const uid of [admin,owner,other]) await q('insert into auth.users values($1)',[uid]);
  await q('insert into public.admin_users values($1)',[admin]);
  for(const uid of [owner,other]) await q("insert into public.kgn_retailers(user_id,status) values($1,'approved')",[uid]);
  await db.exec("insert into storage.objects values('product-photos','fixture/original.webp')");
  await apply('20261220051349_kgn_product_hsn_snapshot.sql');
  const legacyNull=await seedProduct({sku:'LEGACY-NULL',published:true});
  const scalar=await seedProduct({sku:'SCALAR',hsn:'62063090',published:true});
  await apply('20261220075809_kgn_whatsapp_listing_hsn.sql');
  await apply('20261220072747_kgn_issued_composition_bill.sql');
  // Synthetic setup for this in-memory database only; no real signer or profile.
  await q("insert into private.kgn_bill_signer_assets(version,signature_png,stamp_png,approved_by) values('fixture-parts',decode('89504e470d0a1a0a','hex'),decode('89504e470d0a1a0a','hex'),$1)",[admin]);
  await db.exec("update private.kgn_bill_issuance_control set signer_version='fixture-parts',enabled=true");
  await user(admin,()=>value("select public.kgn_save_retailer_bill_profile($1,'Fixture billing shop','Fixture billing street, UP','unregistered','','09') as v",[owner]));
  const {hsn_parts:ignoredBeforeFeature,...historicalLine}=line(scalar);
  const historical=await order([historicalLine]);
  const historicalOrder=await storedOrder(historical),historicalBill=await saved(historical);
  const unchangedSignatures=[
    'public.kgn_stock_action(uuid,text,integer,text)',
    'public.kgn_can_add_whatsapp_catalog_product(text)',
    'private.kgn_capture_bill_payment(uuid)',
    'private.kgn_bill_payment_overlay(uuid)',
    'public.kgn_app_payment_receipt(uuid)',
    'public.kgn_app_payment_receipt_number(text)',
  ];
  const definitions=new Map();
  for(const name of unchangedSignatures) definitions.set(name,await value('select pg_get_functiondef($1::regprocedure) as v',[name]));
  const controlBefore=await value('select to_jsonb(c) as v from private.kgn_bill_issuance_control c');
  await apply(candidate);

  await check('append-only migration preserves historical order/bill, controls and existing payment/stock/access definitions',async()=>{
    assert.deepEqual(await storedOrder(historical),historicalOrder);
    assert.deepEqual(await saved(historical),historicalBill);
    assert.equal(historicalBill.template_version,'composition-v1');
    assert.deepEqual(await value('select to_jsonb(c) as v from private.kgn_bill_issuance_control c'),controlBefore);
    for(const [name,definition] of definitions) assert.equal(await value('select pg_get_functiondef($1::regprocedure) as v',[name]),definition,name);
    assert.equal((await product(legacyNull.sku)).hsn_parts,null);
  });

  await check('new RPC is service-only invoker; ordinary clients gain no private helper or issuer access',async()=>{
    for(const role of ['anon','authenticated']){
      for(const name of [signature,'private.kgn_hsn_parts_valid(jsonb)','private.kgn_product_hsn_parts_valid(jsonb,text[])','private.kgn_resolve_hsn_parts(jsonb,text)','private.kgn_product_hsn_complete(text,jsonb,text[])'])
        assert.equal(await value("select has_function_privilege($1,$2,'EXECUTE') as v",[role,name]),false);
      await assert.rejects(()=>as(role,admin,()=>value('select public.kgn_whatsapp_catalog_hsn_parts($1,$2,$3,$4::jsonb) as v',[ownerPhone,scalar.sku,scalar.updated_at,json(groups)])),/permission denied/);
    }
    for(const role of ['anon','authenticated','service_role'])
      assert.equal(await value("select has_function_privilege($1,'private.kgn_maybe_issue_composition_bill(uuid)','EXECUTE') as v",[role]),false);
    assert.equal(await value('select prosecdef as v from pg_proc where oid=$1::regprocedure',[signature]),false);
    assert.equal(await value("select has_schema_privilege('authenticated','private','USAGE') as v"),false);
    const editable=await seedProduct();
    await user(admin,()=>q('update public.products set hsn_parts=$2::jsonb where id=$1',[editable.id,json(groups)]));
    assert.deepEqual((await product(editable.sku)).hsn_parts,groups,'Admin RLS write works without helper/schema permission');
    await user(owner,()=>q('update public.products set hsn_parts=null where id=$1',[editable.id]));
    assert.deepEqual((await product(editable.sku)).hsn_parts,groups,'Non-admin RLS write changes nothing');
  });

  await check('component names, HSN digits, counts, shapes and group keys reject malformed input without changing a draft',async()=>{
    const p=await seedProduct(),before=await product(p.sku);
    const bad=[null,{},[],[null],[group('UNKNOWN')],[group('M'),group('M')],Array.from({length:26},()=>group()),
      [{...group(),price:1}],[group('*',[])],[group('*',[null])],
      [group('*',[{name:'S',hsn:'6205',count:1}])],[group('*',[{name:'X'.repeat(81),hsn:'6205',count:1}])],
      [group('*',[{name:' Shirt',hsn:'6205',count:1}])],[group('*',[{name:'Shirt\n',hsn:'6205',count:1}])],
      [group('*',[{name:'Shirt',hsn:'6205',count:1},{name:'shirt',hsn:'6203',count:1}])],
      [group('*',[{name:'Shirt',hsn:'6205',count:1,rate_paise:100}])],
      [group('*',Array.from({length:9},(_,i)=>({name:'Part '+i,hsn:'6205',count:1})))],
      ...['620','62050','6205000','62A5','6205 ',6205].map(hsn=>[group('*',[{name:'Shirt',hsn,count:1}])]),
      ...[0,10,1.5,'1',null].map(count=>[group('*',[{name:'Shirt',hsn:'6205',count}])]),
    ];
    for(const classification of bad){
      await assert.rejects(()=>q('update public.products set hsn_parts=$2::jsonb where id=$1',[p.id,json(classification)]),/Invalid component HSN/);
      assert.deepEqual(await product(p.sku),before);
    }
  });

  await check('valid lower/upper boundaries, 4/6/8 codes and wildcard/exact groups retain metadata exactly',async()=>{
    const sizes=Array.from({length:24},(_,i)=>'SIZE-'+i);
    const entries=Array.from({length:8},(_,i)=>({name:i===0?'AB':i===1?'X'.repeat(80):'Part '+i,hsn:['6111','620342','62034290'][i%3],count:i===7?9:1}));
    const classification=[group('*',entries),...sizes.map(size=>group(size,entries))];
    const p=await seedProduct({size_options:sizes,hsn_parts:classification});
    assert.deepEqual(p.hsn_parts,classification);
    await assert.rejects(()=>q("update public.products set hsn='6111' where id=$1",[p.id]),/either a scalar HSN/);
    assert.deepEqual((await product(p.sku)).hsn_parts,classification);
    await q('update public.products set hsn_parts=null where id=$1',[p.id]);
    assert.equal((await product(p.sku)).hsn_parts,null,'SQL NULL remains a valid draft state');
  });

  let classified;
  const exactParts=[{name:'Hosiery top',hsn:'611120',count:1},{name:'Woven shorts',hsn:'6209',count:1}];
  await check('draft partial coverage is allowed; publication and changed classified size lists require full coverage',async()=>{
    classified=await seedProduct({hsn_parts:[group('M')],image_path:'fixture/original.webp',image_paths:['fixture/original.webp']});
    await assert.rejects(()=>q('update public.products set published=true where id=$1',[classified.id]),/complete component classification/);
    await q('update public.products set hsn_parts=$2::jsonb,published=true where id=$1',[classified.id,json([group('M'),group('L')])]);
    await assert.rejects(()=>q('update public.products set hsn_parts=$2::jsonb where id=$1',[classified.id,json([group('M')])]),/complete component classification/);
    await assert.rejects(()=>q("update public.products set size_options=array['M','L','XL'] where id=$1",[classified.id]),/complete component classification/);
    await q('update public.products set hsn_parts=$2::jsonb where id=$1',[classified.id,json([group('*'),group('M',exactParts)])]);
    await q("update public.products set size_options=array['M','L','XL'] where id=$1",[classified.id]);
    assert.equal((await product(classified.sku)).published,true);
    await assert.rejects(()=>q('update public.products set hsn_parts=null where id=$1',[classified.id]),/complete component classification/);
    await assert.rejects(()=>q("update public.products set size_options=array['L'] where id=$1",[classified.id]),/Invalid component HSN/);
  });

  await check('legacy published NULL classification survives unrelated/no-op edits without allowing new unclassified publication',async()=>{
    await user(admin,()=>q("update public.products set name_en='Legacy revised',size_options=array['M','XL'],published=true where id=$1",[legacyNull.id]));
    assert.equal((await product(legacyNull.sku)).published,true);
    const p=await seedProduct();
    await assert.rejects(()=>user(admin,()=>q('update public.products set published=true where id=$1',[p.id])),/valid HSN/);
    await assert.rejects(()=>seedProduct({published:true}),/valid HSN/);
  });

  let componentOrder,componentBill;
  await check('canonical snapshot strips both caller classifications and resolves exact size before wildcard without splitting money/quantity/stock',async()=>{
    const before=await product(classified.sku);
    const submitted=[line(classified,'M'),line(classified,'L',{quantity:3,rate_paise:16950,bundles:1}),line(scalar,'M',{quantity:3,bundles:1})];
    componentOrder=await order(submitted);
    const o=await storedOrder(componentOrder);
    assert.deepEqual(o.items[0].hsn_parts,exactParts);
    assert.deepEqual(o.items[1].hsn_parts,parts);
    assert.equal(o.items[2].hsn,'62063090'); assert.equal('hsn_parts' in o.items[2],false);
    for(let i=0;i<submitted.length;i++){
      const {hsn,hsn_parts,...originalCommercial}=submitted[i];
      const {hsn:savedHsn,hsn_parts:savedParts,...savedCommercial}=o.items[i];
      assert.deepEqual(savedCommercial,originalCommercial);
    }
    assert.equal(o.items.length,3); assert.equal(o.subtotal_paise,194400);
    assert.deepEqual(await product(classified.sku),before);
    componentBill=await saved(componentOrder);
    assert.equal(componentBill.template_version,'composition-v2');
    assert.equal(componentBill.order_number,componentOrder.order_number);
    assert.equal(componentBill.subtotal_paise,o.subtotal_paise);
    assert.deepEqual(componentBill.items,o.items);
    assert.equal(componentBill.shipping_paise,0);
  });

  await check('new scalar-only orders remain composition-v1 with exact 6/8-digit HSN and original amount',async()=>{
    for(const code of ['6111','620342','62063090']){
      const p=await seedProduct({hsn:code});
      const o=await order([line(p)]),bill=await saved(o);
      assert.equal(bill.template_version,'composition-v1'); assert.equal(bill.items[0].hsn,code);
      assert.equal('hsn_parts' in bill.items[0],false); assert.equal(bill.subtotal_paise,95700);
    }
  });

  await check('catalogue changes and repeated order events never reclassify an existing order or duplicate its issued bill',async()=>{
    const originalOrder=await storedOrder(componentOrder);
    await q('update public.products set hsn_parts=$2::jsonb where id=$1',[classified.id,json([group('*',[{name:'Changed future top',hsn:'6206',count:2}])])]);
    await service(()=>q("update public.kgn_orders set status='packed' where id=$1",[componentOrder.id]));
    await service(()=>q('update public.kgn_orders set buyer_name=buyer_name where id=$1',[componentOrder.id]));
    assert.deepEqual((await storedOrder(componentOrder)).items,originalOrder.items);
    assert.deepEqual(await saved(componentOrder),componentBill);
    assert.equal(await value('select count(*)::int as v from private.kgn_issued_composition_bills where order_id=$1',[componentOrder.id]),1);
    const future=await order([line(classified)]),bill=await saved(future);
    assert.equal(bill.items[0].hsn_parts[0].count,2); assert.equal(bill.items[0].quantity,6);
    assert.equal(bill.subtotal_paise,95700,'Component count never multiplies the commercial line');
  });

  await check('unknown/missing product size never trusts caller parts and safely keeps billing pending',async()=>{
    for(const submitted of [line(classified,'UNKNOWN'),line(classified,undefined,{size:null}),{...line(classified),id:'missing-id'}]){
      const o=await order([submitted]),stored=await storedOrder(o);
      assert.equal('hsn' in stored.items[0],false); assert.equal('hsn_parts' in stored.items[0],false);
      assert.equal(await saved(o),undefined); assert.equal((await receipt(o)).reason,'hsn_required');
    }
  });

  await check('single issuer rejects ambiguous/malformed stored classifications and mismatched money after the new migration',async()=>{
    const badItems=[
      {...line(scalar),hsn:'6206',hsn_parts:parts},
      {...line(scalar),hsn:null,hsn_parts:parts},
      {...line(scalar),hsn:undefined,hsn_parts:[{name:'Shirt',hsn:'6205',count:0}]},
    ];
    for(const item of badItems){
      const o=await order([line(scalar)],{retailer_user_id:null});
      await service(()=>q('update public.kgn_orders set retailer_user_id=$2,items=$3::jsonb where id=$1',[o.id,owner,json([item])]));
      assert.equal((await receipt(o)).reason,'hsn_required'); assert.equal(await saved(o),undefined);
    }
    const badAmount=await order([line(classified)],{subtotal_paise:1});
    assert.equal((await receipt(badAmount)).reason,'order_data_invalid'); assert.equal(await saved(badAmount),undefined);
  });

  await check('unpaid v2 bills are owner-readable; PAID still requires verified payment evidence and leaves the snapshot immutable',async()=>{
    let r=await receipt(componentOrder);
    assert.equal(r.payment_verified,false); assert.equal(r.payment_status,'unpaid');
    assert.deepEqual(await receipt(componentOrder,owner,true),r); assert.equal(await receipt(componentOrder,other),null);
    await service(()=>q("update public.kgn_orders set payment_status='paid',payment_reference='fixture-reference',payment_link_id='fixture-link' where id=$1",[componentOrder.id]));
    r=await receipt(componentOrder); assert.equal(r.payment_verified,false); assert.equal(r.payment_status,'unknown');
    await service(()=>q("insert into public.kgn_order_events(order_id,status) values($1,'payment_verified')",[componentOrder.id]));
    r=await receipt(componentOrder); assert.equal(r.payment_verified,true); assert.equal(r.payment_status,'paid'); assert.ok(r.paid_at);
    assert.deepEqual(await saved(componentOrder),componentBill);
    await service(()=>q('delete from public.kgn_order_events where order_id=$1',[componentOrder.id]));
    assert.equal((await receipt(componentOrder)).payment_verified,true,'Existing append-only payment evidence survives event retention');
  });

  await check('parts RPC requires owner phone plus current registered-admin grant and checks the existing access dependency',async()=>{
    const p=await seedProduct(),before=await product(p.sku);
    assert.equal((await setParts(p.sku,p.updated_at,groups)).status,'locked');
    await grantWindow();
    assert.equal((await setParts(p.sku,p.updated_at,groups,'9000000000')).status,'locked');
    await grantWindow(admin,false); assert.equal((await setParts(p.sku,p.updated_at,groups)).status,'locked');
    await grantWindow(owner); assert.equal((await setParts(p.sku,p.updated_at,groups)).status,'locked');
    assert.deepEqual(await product(p.sku),before); await grantWindow();
    assert.equal((await setParts(p.sku,p.updated_at,groups)).status,'edited');
  });

  let waProduct;
  await check('GET supplies parts/sizes and narrow parts CAS changes only classification plus revision',async()=>{
    waProduct=await seedProduct({hsn:'6206',image_path:'fixture/original.webp',image_paths:['fixture/original.webp']});
    const before=await product(waProduct.sku);
    const get=await draft(waProduct.sku,'get');
    assert.equal(get.item.hsn_parts,null); assert.deepEqual(get.item.size_options,['M','L']);
    assert.equal((await setParts(waProduct.sku,get.item.updated_at,groups)).status,'edited');
    const after=await product(waProduct.sku);
    assert.equal(after.hsn,null); assert.deepEqual(after.hsn_parts,groups); assert.notEqual(after.updated_at,before.updated_at);
    const omit=p=>{const {hsn,hsn_parts,updated_at,...rest}=p;return rest;};
    assert.deepEqual(omit(after),omit(before));
    assert.equal((await setParts(waProduct.sku,get.item.updated_at,[group('M')])).status,'stale');
    assert.deepEqual(await product(waProduct.sku),after);
    const fresh=await draft(waProduct.sku,'get'); assert.deepEqual(fresh.item.hsn_parts,groups);
  });

  await check('parts RPC rejects missing/duplicate/invalid/revisionless input without touching other product fields',async()=>{
    const p=await product(waProduct.sku);
    assert.equal((await setParts(p.sku,null,groups)).status,'invalid');
    await assert.rejects(()=>setParts(p.sku,'',groups),/invalid input syntax/);
    assert.equal((await setParts(p.sku,p.updated_at,[])).status,'invalid');
    assert.equal((await setParts(p.sku,p.updated_at,[group('NO-SUCH-SIZE')])).status,'invalid');
    assert.equal((await setParts('NO-SUCH-SKU',p.updated_at,groups)).status,'missing');
    assert.equal((await setParts('bad|sku',p.updated_at,groups)).status,'invalid');
    await seedProduct({sku:'DUP-PARTS'}); await seedProduct({sku:' dup-parts '});
    assert.equal((await setParts('DUP-PARTS',p.updated_at,groups)).status,'duplicate');
    assert.deepEqual(await product(p.sku),p);
  });

  await check('old EDIT omission preserves component groups; explicit scalar HSN clears them and named heading preserves detailed scalar codes',async()=>{
    assert.equal((await draft(waProduct.sku,'edit',listing())).status,'edited');
    assert.deepEqual((await product(waProduct.sku)).hsn_parts,groups);
    assert.equal((await draft(waProduct.sku,'edit',listing({hsn:'62063090'}))).status,'edited');
    let p=await product(waProduct.sku); assert.equal(p.hsn,'62063090'); assert.equal(p.hsn_parts,null);
    assert.equal((await draft(waProduct.sku,'edit',listing({hsn:'6206',hsn_preset:true}))).status,'edited');
    p=await product(waProduct.sku); assert.equal(p.hsn,'62063090'); assert.equal(p.hsn_parts,null);
    assert.equal((await draft('NEW-LEGACY','new',listing())).status,'draft_saved');
    p=await product('NEW-LEGACY'); assert.equal(p.published,false); assert.equal(p.hsn,null); assert.equal(p.hsn_parts,null);
  });

  await check('WhatsApp visibility requires complete groups and original photos, while partial drafts remain editable',async()=>{
    const p=await seedProduct({image_path:'fixture/original.webp',image_paths:['fixture/original.webp']});
    assert.equal((await setParts(p.sku,p.updated_at,[group('M')])).status,'edited');
    assert.equal(await visibility(p.sku,true),'hsn_required');
    const fresh=await product(p.sku);
    assert.equal((await setParts(p.sku,fresh.updated_at,groups)).status,'edited');
    assert.equal(await visibility(p.sku,true),'listed');
    const published=await product(p.sku);
    assert.equal((await setParts(p.sku,published.updated_at,[group('M')])).status,'hsn_required');
    assert.equal((await draft(p.sku,'edit',listing({size_options:['XL'],size_rates:{XL:99}}))).status,'edited','Wildcard covers the actual new size');
    const noPhoto=await seedProduct({hsn_parts:groups}); assert.equal(await visibility(noPhoto.sku,true),'photo_required');
    assert.equal(await visibility(p.sku,false),'hidden');
  });

  await check('catalogue extension preserves published last-photo and audited opening-stock safeguards',async()=>{
    const p=await seedProduct({stock_qty:null,hsn_parts:groups,image_path:'fixture/original.webp',image_paths:['fixture/original.webp'],published:true});
    assert.equal((await draft(p.sku,'photos',{expected:p.updated_at,original:[],public:[]})).status,'photo_required');
    assert.equal((await draft(p.sku,'stock',{action:'opening',quantity:12,note:'Fixture opening'})).status,'stock_saved');
    assert.equal((await product(p.sku)).stock_qty,12); assert.deepEqual((await product(p.sku)).hsn_parts,groups);
    assert.equal(await value('select count(*)::int as v from public.fixture_stock_audit where product_id=$1 and actor=$2',[p.id,admin]),1);
    await assert.rejects(()=>draft(p.sku,'stock',{action:'opening',quantity:99}),/Opening stock unavailable/);
    assert.equal((await draft(p.sku,'stock',{action:'adjust',quantity:99})).status,'stock_rejected');
    assert.equal((await product(p.sku)).stock_qty,12);
  });

  console.log(`Component HSN database checks: ${passed} passed, ${failed} failed.`);
  if(failed) process.exitCode=1;
} finally {await db.close();}
