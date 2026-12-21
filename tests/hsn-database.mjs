// In-memory PostgreSQL only: no production database, payments or provider calls.
// Product ACL/RLS below is a representative existing owner-write/retailer-read
// boundary. The repository does not contain the original complete product DDL.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const baseline = process.argv.includes('--baseline');
const admin = '11111111-1111-4111-8111-111111111111';
const buyer = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const product = '44444444-4444-4444-8444-444444444444';
const noCodeProduct = '55555555-5555-4555-8555-555555555555';
const unknownProduct = '99999999-9999-4999-8999-999999999999';
const migration = '20261220051349_kgn_product_hsn_snapshot.sql';
let passed = 0, failed = 0, serial = 0;
const apply = name => db.exec(readFileSync(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
const value = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.v;
const check = async (name, fn) => {
  try {await fn(); passed++; console.log('PASS', name); return true;}
  catch (error) {failed++; console.error('FAIL', name, '\n' + error.message); return false;}
};
async function as(role, user, fn) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user || '']);
  await db.exec('set role ' + role);
  try {return await fn();} finally {await db.exec('reset role');}
}
const itemsOf = id => value('select items as v from public.kgn_orders where id=$1', [id]);
const rowOf = id => value('select to_jsonb(o) as v from public.kgn_orders o where id=$1', [id]);
const receipt = (id, user = buyer) => as('authenticated', user,
  () => value('select public.kgn_app_payment_receipt($1) as v', [id]));
const line = (id, extra = {}) => ({id, sku: 'FIXTURE', name: 'Fixture garment', name_hi: 'नमूना',
  name_ur: 'نمونہ', size: '20-30', pack: 3, pieces: 3, bundles: 1, quantity: 3, rate_paise: 1000, ...extra});
async function insertOrder(items, extra = {}) {
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-' + String(++serial).padStart(12, '0');
  await as('service_role', null, () => db.query(`insert into public.kgn_orders
    (id,retailer_user_id,buyer_name,phone,address,city,pincode,checkout_mode,payment_method,payment_status,
     payment_link_id,payment_reference,items,subtotal_paise,shipping_paise,delivery_payment,tracking_hash,status,created_at)
    values($1::uuid,$2,'Fixture Shop','9000000001','Fixture street','Fixture city','272175','direct','online',$3,
      $4,$5,$6,12000,0,'courier_collect',sha256(convert_to($1::text,'UTF8')),'confirmed','2026-12-20T00:00:00Z')`,
  [id, buyer, extra.paid ? 'paid' : 'unpaid', extra.paid ? 'plink_' + serial : null,
    extra.paid ? 'pay_' + serial : null, JSON.stringify(items)]));
  if (extra.paid) await db.query("insert into public.kgn_order_events(order_id,status) values($1,'payment_verified')", [id]);
  return id;
}
const policies = async () => (await db.query(`select policyname,permissive,roles,cmd,qual,with_check
  from pg_policies where schemaname='public' and tablename='products' order by policyname`)).rows;
const tablePrivileges = async () => value(`select jsonb_build_object('acl',relacl::text,
  'rls',relrowsecurity,'force_rls',relforcerowsecurity) as v from pg_class where oid='public.products'::regclass`);

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema private;
    create function auth.uid() returns uuid language sql as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth,private to anon,authenticated,service_role;
    create table public.products(id uuid primary key,name_en text,published boolean,rate numeric);
    alter table public.products enable row level security;
    create policy fixture_product_admin on public.products for all to authenticated
      using(auth.uid()='${admin}') with check(auth.uid()='${admin}');
    create policy fixture_product_buyer on public.products for select to authenticated
      using(auth.uid()='${buyer}' and published);
    grant select(id,name_en,published,rate) on public.products to anon,authenticated;
    grant insert(id,name_en,published,rate),update(name_en,published,rate) on public.products to authenticated;
    grant all on public.products to service_role;
    create sequence public.fixture_order_numbers start 10000;
    create table public.kgn_orders(
      id uuid primary key, order_number bigint unique default nextval('public.fixture_order_numbers'),
      retailer_user_id uuid,buyer_name text,phone text,address text,city text,pincode text,
      checkout_mode text,payment_method text,payment_status text,payment_link_id text,payment_reference text,
      items jsonb,subtotal_paise bigint,shipping_paise bigint,delivery_payment text,tracking_hash bytea,
      status text,created_at timestamptz
    );
    alter table public.kgn_orders enable row level security;
    grant all on public.kgn_orders to service_role;
    grant usage,select on sequence public.fixture_order_numbers to service_role;
    create table public.kgn_order_events(order_id uuid references public.kgn_orders(id),status text,created_at timestamptz default now());
    create table public.kgn_retailers(user_id uuid primary key,phone text,contact_name text);
  `);
  await db.query('insert into public.products values($1,$2,true,10),($3,$4,true,20)',
    [product, 'Unclassified fixture A', noCodeProduct, 'Unclassified fixture B']);
  await db.query('insert into public.kgn_retailers values($1,$2,$3)', [buyer, '9000000001', 'Fixture Buyer']);
  await apply('20261218060249_kgn_app_payment_receipts.sql');
  await apply('20261219210921_kgn_payment_receipt_order_number.sql');
  await apply('20261220050000_kgn_receipt_bill_format_details.sql');

  const oldWithoutCode = await insertOrder([line(product)]);
  const oldWithCode = await insertOrder([line(product, {hsn: '6204'})]);
  const oldRows = [await rowOf(oldWithoutCode), await rowOf(oldWithCode)];
  const originalPolicies = await policies();
  const originalPrivileges = await tablePrivileges();
  const receiptDefinition = await value("select pg_get_functiondef('public.kgn_app_payment_receipt(uuid)'::regprocedure) as v");
  if (!baseline) await apply(migration);

  const schemaReady = await check('product HSN exists as nullable text without assigning codes to existing products', async () => {
    const column = (await db.query(`select data_type,is_nullable from information_schema.columns
      where table_schema='public' and table_name='products' and column_name='hsn'`)).rows[0];
    assert.ok(column, 'products.hsn is missing before the proposed migration');
    assert.deepEqual(column, {data_type: 'text', is_nullable: 'YES'});
    assert.equal(await value('select count(*)::int as v from public.products where hsn is not null'), 0);
  });

  if (!baseline && schemaReady) {
    await check('database accepts only null or explicit 4/6/8 digit HSN text', async () => {
      for (const code of ['6111', '620600', '62040000', '0001', null]) {
        await as('authenticated', admin, () => db.query('update public.products set hsn=$1 where id=$2', [code, product]));
        assert.equal(await value('select hsn as v from public.products where id=$1', [product]), code);
      }
      for (const code of ['', '123', '12345', '1234567', '123456789', ' 6111 ', '6111.0', '6e3', 'abcd', '６１１１']) {
        await assert.rejects(() => as('authenticated', admin,
          () => db.query('update public.products set hsn=$1 where id=$2', [code, product])), /check constraint/i);
      }
      await as('authenticated', admin, () => db.query("update public.products set hsn='6111' where id=$1", [product]));
    });

    await check('existing product RLS/table grants remain unchanged and customers cannot set HSN', async () => {
      assert.deepEqual(await policies(), originalPolicies);
      assert.deepEqual(await tablePrivileges(), originalPrivileges);
      assert.equal(await as('authenticated', buyer,
        () => value('select hsn as v from public.products where id=$1', [product])), '6111');
      const changed = await as('authenticated', buyer,
        () => db.query("update public.products set hsn='6204' where id=$1 returning id", [product]));
      assert.equal(changed.rows.length, 0);
      await assert.rejects(() => as('authenticated', buyer,
        () => db.query('insert into public.products(id,name_en,published,rate,hsn) values($1,$2,true,10,$3)',
          [unknownProduct, 'Unauthorized fixture', '6204'])), /row-level security/i);
      assert.deepEqual((await as('anon', null, () => db.query('select hsn from public.products'))).rows, []);
      await assert.rejects(() => as('anon', null, () => db.query("update public.products set hsn='6204'")), /permission denied/i);
      assert.equal(await value('select hsn as v from public.products where id=$1', [product]), '6111');
      for (const role of ['anon', 'authenticated']) {
        assert.equal(await value("select has_function_privilege($1,'private.kgn_snapshot_order_hsn()','EXECUTE') as v", [role]), false);
      }
    });

    await check('migration does not backfill or alter historical order facts and does not replace receipt RPC', async () => {
      assert.deepEqual([await rowOf(oldWithoutCode), await rowOf(oldWithCode)], oldRows);
      assert.equal(await value("select pg_get_functiondef('public.kgn_app_payment_receipt(uuid)'::regprocedure) as v"), receiptDefinition);
    });

    let snapshotOrder;
    let expectedItems;
    await check('new order snapshots use catalog HSN, preserve item ordering and remove untrusted codes when unknown', async () => {
      const supplied = [
        line(product, {hsn: '6204', extra: {retain: true}}),
        line(noCodeProduct, {hsn: '6206', size: 'M'}),
        line(unknownProduct, {hsn: '6111'}),
        line('invalid-product-id', {hsn: '6204'}),
        {name: 'Legacy item without id', quantity: 1, rate_paise: 1000, hsn: '6111'},
        'opaque fixture value', null,
        line(product, {hsn: '9999', size: 'L'}),
      ];
      expectedItems = supplied.map(item => {
        if (!item || typeof item !== 'object') return item;
        const {hsn, ...facts} = item;
        return facts.id === product ? {...facts, hsn: '6111'} : facts;
      });
      snapshotOrder = await insertOrder(supplied);
      assert.deepEqual(await itemsOf(snapshotOrder), expectedItems);
      const row = await rowOf(snapshotOrder);
      assert.equal(row.subtotal_paise, 12000);
      assert.equal(row.shipping_paise, 0);
      assert.equal(row.payment_status, 'unpaid');
      assert.equal(row.retailer_user_id, buyer);
      assert.equal(row.id, snapshotOrder);
      assert.ok(row.tracking_hash);
    });

    await check('catalog corrections and ordinary status updates never rewrite a saved order snapshot', async () => {
      const before = await rowOf(snapshotOrder);
      await as('authenticated', admin, () => db.query("update public.products set hsn='6204',name_en='Changed catalog name',rate=999 where id=$1", [product]));
      await as('service_role', null, () => db.query("update public.kgn_orders set status='packed' where id=$1", [snapshotOrder]));
      const after = await rowOf(snapshotOrder);
      assert.deepEqual(after, {...before, status: 'packed'});
      assert.deepEqual(await itemsOf(snapshotOrder), expectedItems);
      const newer = await insertOrder([line(product, {hsn: '6111'})]);
      assert.equal((await itemsOf(newer))[0].hsn, '6204');
      assert.deepEqual([await rowOf(oldWithoutCode), await rowOf(oldWithCode)], oldRows);
    });

    await check('paid owner receipt returns saved HSN unchanged after later product edits', async () => {
      const id = await insertOrder([line(product, {quantity: 6, rate_paise: 2000})], {paid: true});
      const saved = await receipt(id);
      assert.equal(saved.items[0].hsn, '6204');
      assert.equal(saved.items[0].quantity * saved.items[0].rate_paise, saved.subtotal_paise);
      const orderNumber = await value('select order_number as v from public.kgn_orders where id=$1', [id]);
      assert.deepEqual(await as('authenticated', buyer,
        () => value('select public.kgn_app_payment_receipt_number($1) as v', [String(orderNumber)])), saved);
      await as('authenticated', admin, () => db.query('update public.products set hsn=null where id=$1', [product]));
      assert.deepEqual(await receipt(id), saved);
      assert.equal(await receipt(id, other), null);
      await assert.rejects(() => as('anon', null,
        () => value('select public.kgn_app_payment_receipt($1) as v', [id])), /permission denied/i);
      const without = await insertOrder([line(product, {hsn: '6111'})]);
      assert.equal(Object.hasOwn((await itemsOf(without))[0], 'hsn'), false);
    });

    await check('snapshot trigger leaves non-array and empty item containers unchanged', async () => {
      for (const items of [[], {legacy: true, hsn: '6111'}, null]) {
        const id = await insertOrder(items);
        assert.deepEqual(await itemsOf(id), items);
      }
    });
  }
} catch (error) {
  failed++;
  console.error('FAIL HSN database setup\n' + error.message);
} finally {
  await db.close();
}
console.log(`${passed} HSN database scenarios passed; ${failed} failed`);
if (failed) process.exitCode = 1;
