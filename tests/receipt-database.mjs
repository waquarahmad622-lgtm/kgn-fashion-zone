// Local PostgreSQL regression tests. No production database, gateway or provider calls.
// Auth/storage/Vault are local platform fixtures. PGlite lacks pgcrypto, so the
// HMAC adapter resolves exact Node-crypto fixture tuples; this tests dispatch
// state handling, not cryptography or true concurrent database sessions.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import assert from 'node:assert/strict';

const db = new PGlite();
const baseline = process.argv.includes('--baseline');
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const oldId = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const otherId = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
const newId = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003';
const executionId = '33333333-3333-4333-8333-333333333333';
const wrongClaim = '44444444-4444-4444-8444-444444444444';
const dispatchKey = 'local-fixture-dispatch-key';
let passed = 0;
let lastStamp = 0;

const apply = name => db.exec(readFileSync(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
const value = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.v;
const check = async (name, fn) => {await fn(); passed++; console.log('PASS', name);};
async function as(role, user, fn) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user || '']);
  await db.exec('set role ' + role);
  try {return await fn();} finally {await db.exec('reset role');}
}
const service = fn => as('service_role', null, fn);
const customer = (user, fn) => as('authenticated', user, fn);
const optIn = (id, user = owner) => customer(user, () => value('select public.kgn_opt_in_order_whatsapp($1) as v', [id]));
const verify = (id, amount = 12345, reference = 'pay-' + id, currency = 'INR') => service(() =>
  db.query('select public.kgn_verify_payment($1,$2,$3,$4,$5)', [id, 'plink-' + id, reference, amount, currency]));
const finish = (job, result, reference) => service(() => reference === undefined
  ? value('select public.kgn_finish_order_whatsapp($1,$2,$3,$4,$5::smallint) as v',
    [job.order_id, job.audience, job.dispatch_claim, result, result === 'retry' ? 429 : 200])
  : value('select public.kgn_finish_order_whatsapp($1,$2,$3,$4,$5::smallint,$6) as v',
    [job.order_id, job.audience, job.dispatch_claim, result, 200, reference]));
const row = async (id, audience = 'customer') => (await db.query(
  'select * from private.kgn_order_whatsapp_outbox where order_id=$1 and audience=$2', [id, audience])).rows[0];
async function signature() {
  const now = await value('select floor(extract(epoch from clock_timestamp()))::bigint as v');
  lastStamp = Math.max(Number(now), lastStamp + 1);
  const message = 'kgn-order-whatsapp:v1:' + lastStamp;
  const digest = createHmac('sha256', dispatchKey).update(message).digest('hex');
  await db.query('insert into test_support.hmac_vectors(message,key_text,digest) values($1,$2,decode($3,\'hex\'))',
    [message, dispatchKey, digest]);
  return [lastStamp, digest];
}
const claimWith = args => service(() => value('select public.kgn_claim_order_whatsapp($1,$2) as v', args));
const claim = async () => claimWith(await signature());
async function seed(id, user, token, created, mode = 'direct', shipping = 0) {
  return db.query(`insert into public.kgn_orders
    (id,tracking_hash,buyer_name,phone,address,city,pincode,items,subtotal_paise,shipping_paise,
     status,payment_method,payment_status,policy_version,checkout_mode,delivery_payment,
     retailer_user_id,payment_link_id,created_at)
    values($1,sha256(convert_to($2,'UTF8')),'Fixture shop',$3,'Fixture street address','Fixture city','272175',
      '[{"name":"Fixture item","sku":"TEST","size":"M","quantity":3,"rate_paise":4115}]',12345,$4,
      'confirmed','online','unpaid','orders-v1-20261003',$5,$6,$7,$8,$9)`,
  [id, token, user === owner ? '9000000001' : '9000000002', shipping, mode,
    mode === 'direct' ? 'courier_collect' : 'included', user, 'plink-' + id, created]);
}

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema private; create schema extensions;
    create schema storage; create schema vault; create schema test_support;
    create table auth.users(id uuid primary key,phone text,phone_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to anon,authenticated;
    grant usage on schema private to anon,authenticated;
    create table public.admin_users(user_id uuid primary key);
    grant select on public.admin_users to authenticated;
    create function private.is_kgn_admin() returns boolean language sql security definer set search_path='' as
      $$select exists(select 1 from public.admin_users where user_id=auth.uid())$$;
    create table public.products(id uuid primary key,sku text,name_en text,name_hi text,name_ur text,
      image_path text,category text,unit text,rate numeric,sale_rate numeric,size_options text[],
      pack_options int[],size_rates jsonb,published boolean,stock_qty int);
    alter table public.products enable row level security;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid,bucket_id text,name text);
    alter table storage.objects enable row level security;
    create table vault.decrypted_secrets(name text primary key,decrypted_secret text);
    create table test_support.hmac_vectors(message text primary key,key_text text,digest bytea);
    create function extensions.hmac(message text,key_text text,algorithm text) returns bytea
      language sql strict as $$select v.digest from test_support.hmac_vectors v
        where v.message=$1 and v.key_text=$2 and $3='sha256'$$;
  `);
  // Only the schema dependencies needed by the actual payment/receipt migrations.
  // Hosted HTTP/cron installation and scheduling are deliberately not invoked.
  for (const migration of [
    '202610030001_catalog_gallery.sql',
    '202610030002_orders.sql',
    '202610030003_payment_links.sql',
    '20261006072847_direct_customer_checkout.sql',
    '20261006093600_checkout_phone_verification.sql',
    '20261006123604_retailer_access.sql',
    '20261007112237_customer_data_retention_and_backup.sql',
    '20261218060249_kgn_app_payment_receipts.sql',
    '20261218063227_kgn_order_whatsapp_delivery_claims.sql',
    '20261218063345_kgn_fix_order_whatsapp_claim_statement.sql',
    '20261218070430_kgn_retailer_app_order_history.sql',
    '20261218091920_kgn_enable_separate_whatsapp_order_route_settings.sql',
  ]) await apply(migration);
  await db.query('insert into auth.users values($1,$2,now()),($3,$4,now())',
    [owner, '919000000001', other, '919000000002']);
  await db.query(`insert into public.kgn_retailers(user_id,phone,shop_name,contact_name,address,city,proof_path,status)
    values($1,'9000000001','Fixture shop','Fixture owner','Fixture street address','Fixture city','fixture-a.jpg','approved'),
          ($2,'9000000002','Other shop','Other owner','Other street address','Other city','fixture-b.jpg','approved')`, [owner, other]);
  await seed(otherId, other, 'b'.repeat(64), '2026-12-19T00:00:00Z');
  await seed(oldId, owner, 'a'.repeat(64), '2026-12-18T00:00:00Z');
  const before = (await db.query("select id,encode(tracking_hash,'hex') as token_hash from public.kgn_orders order by id")).rows;
  await apply('20261219204521_kgn_order_numbers.sql');
  await apply('20261219210921_kgn_payment_receipt_order_number.sql');
  if (!baseline) await apply('20261220040000_kgn_whatsapp_provider_reference.sql');

  await check('recorded migration backfills by date and keeps existing UUID/token hashes', async () => {
    const rows = (await db.query('select id,order_number from public.kgn_orders order by order_number')).rows;
    assert.deepEqual(rows, [{id: oldId, order_number: 10000}, {id: otherId, order_number: 10001}]);
    assert.deepEqual((await db.query("select id,encode(tracking_hash,'hex') as token_hash from public.kgn_orders order by id")).rows, before);
  });
  await check('new order numbers continue uniquely after backfill', async () => {
    await seed(newId, owner, 'c'.repeat(64), '2026-12-20T00:00:00Z');
    assert.equal(await value('select order_number as v from public.kgn_orders where id=$1', [newId]), 10002);
    await assert.rejects(() => db.query('update public.kgn_orders set order_number=10000 where id=$1', [newId]), /unique constraint/);
  });
  await check('old UUID tracking and short-number tracking require the same private key', async () => {
    await as('anon', null, async () => {
      const old = await value('select public.kgn_track_order($1,$2) as v', [oldId, 'a'.repeat(64)]);
      const numbered = await value('select public.kgn_track_order_number($1,$2) as v', ['10000', 'a'.repeat(64)]);
      assert.deepEqual(numbered, old);
      assert.equal(numbered.id, oldId);
      assert.equal(numbered.order_number, 10000);
      for (const key of ['phone', 'address', 'tracking_hash']) assert.equal(key in numbered, false);
      await assert.rejects(() => value('select public.kgn_track_order_number($1,$2) as v', ['10000', 'b'.repeat(64)]), /incorrect/);
      await assert.rejects(() => value('select public.kgn_track_order($1,$2) as v', [oldId, 'b'.repeat(64)]), /incorrect/);
    });
  });
  await check('unpaid orders expose no receipt; another customer cannot opt them in', async () => {
    assert.equal(await customer(owner, () => value('select public.kgn_app_payment_receipt_number($1) as v', ['10000'])), null);
    assert.equal(await optIn(oldId, other), false);
    assert.equal(await value('select count(*)::int as v from private.kgn_order_whatsapp_outbox'), 0);
  });
  await check('wrong amount or currency never marks payment verified or queues receipts', async () => {
    await assert.rejects(() => verify(oldId, 12344), /does not match/);
    await assert.rejects(() => verify(oldId, 12345, 'pay-' + oldId, 'USD'), /does not match/);
    assert.equal(await value('select count(*)::int as v from public.kgn_order_events'), 0);
    assert.equal(await value('select count(*)::int as v from private.kgn_order_whatsapp_outbox'), 0);
  });
  await check('verified payment is idempotent and absent consent prevents customer receipt', async () => {
    await verify(oldId); await verify(oldId);
    assert.equal(await value("select count(*)::int as v from public.kgn_order_events where status='payment_verified'"), 1);
    assert.equal(await value("select count(*)::int as v from private.kgn_order_whatsapp_outbox where audience='staff'"), 1);
    assert.equal(await value("select count(*)::int as v from private.kgn_order_whatsapp_outbox where audience='customer'"), 0);
    await assert.rejects(() => verify(oldId, 12345, 'different-payment'), /reference mismatch/);
  });
  await check('late consent queues one receipt and preserves its original consent timestamp', async () => {
    assert.equal(await optIn(oldId), true);
    const first = await value('select whatsapp_receipt_consent_at::text as v from public.kgn_orders where id=$1', [oldId]);
    assert.equal(await optIn(oldId), true);
    await db.query('select private.kgn_queue_app_whatsapp($1,true)', [oldId]);
    assert.equal(await value('select whatsapp_receipt_consent_at::text as v from public.kgn_orders where id=$1', [oldId]), first);
    assert.equal(await value('select count(*)::int as v from private.kgn_order_whatsapp_outbox where order_id=$1', [oldId]), 2);
  });
  await check('draft recipient migration adds only order details and preserves receipt identity, grants and facts', async () => {
    const metadata = async () => (await db.query(`select oid,proowner,proacl::text,provolatile,prosecdef,proconfig
      from pg_proc where oid='public.kgn_app_payment_receipt(uuid)'::regprocedure`)).rows[0];
    const originalMetadata = await metadata();
    const originalReceipt = await customer(owner, () => value('select public.kgn_app_payment_receipt($1) as v', [oldId]));
    await apply('20261220050000_kgn_receipt_bill_format_details.sql');
    assert.deepEqual(await metadata(), originalMetadata);
    const {recipient, ...receiptFacts} = await customer(owner, () => value('select public.kgn_app_payment_receipt($1) as v', [oldId]));
    assert.deepEqual(receiptFacts, originalReceipt);
    assert.deepEqual(recipient, {name: 'Fixture shop', address: 'Fixture street address', city: 'Fixture city', pincode: '272175'});
  });
  await check('draft recipient reflects current order delivery details without joining mutable profile or GST', async () => {
    const originalReceipt = await customer(owner, () => value('select public.kgn_app_payment_receipt($1) as v', [oldId]));
    await db.exec('begin');
    try {
      // Local fixtures prove this read uses the order, not today's retailer profile.
      await db.query(`update public.kgn_retailers set shop_name='Changed profile shop',contact_name='Changed profile name',
        address='Changed profile address',city='Changed profile city',gst=$2 where user_id=$1`, [owner, 'X'.repeat(15)]);
      const sameOrder = await customer(owner, () => value('select public.kgn_app_payment_receipt($1) as v', [oldId]));
      assert.deepEqual(sameOrder, originalReceipt);
      await db.query(`update public.kgn_orders set buyer_name='Current delivery name',address='Updated delivery street',
        city='Updated delivery city',pincode='272176' where id=$1`, [oldId]);
      const {recipient, ...receiptFacts} = await customer(owner, () => value('select public.kgn_app_payment_receipt($1) as v', [oldId]));
      const {recipient: originalRecipient, ...originalFacts} = originalReceipt;
      assert.deepEqual(receiptFacts, originalFacts);
      assert.notDeepEqual(recipient, originalRecipient);
      assert.deepEqual(recipient, {name: 'Current delivery name', address: 'Updated delivery street', city: 'Updated delivery city', pincode: '272176'});
    } finally {await db.exec('rollback');}
  });
  await check('secure bill migration preserves draft receipts and RPC grants with issuance disabled', async () => {
    const metadata = async () => (await db.query(`select oid,proowner,proacl::text,provolatile,prosecdef,proconfig
      from pg_proc where oid in ('public.kgn_app_payment_receipt(uuid)'::regprocedure,
        'public.kgn_app_payment_receipt_number(text)'::regprocedure) order by oid`)).rows;
    const beforeMetadata = await metadata();
    const draft = await customer(owner, () => value('select public.kgn_app_payment_receipt($1) as v', [oldId]));
    await apply('20261220072747_kgn_issued_composition_bill.sql');
    assert.deepEqual(await metadata(), beforeMetadata);
    const {payment_verified, payment_status, payment_method, ...draftFacts} =
      await customer(owner, () => value('select public.kgn_app_payment_receipt($1) as v', [oldId]));
    assert.equal(payment_verified, true);
    assert.equal(payment_status, 'paid');
    assert.equal(payment_method, 'online');
    assert.deepEqual(draftFacts, draft);
    assert.equal(await value('select enabled as v from private.kgn_bill_issuance_control where singleton'), false);
    assert.equal(await value('select count(*)::int as v from private.kgn_bill_signer_assets'), 0);
    assert.equal(await customer(owner, () => value('select public.kgn_read_bill_signer_assets($1) as v', [oldId])), null);
  });
  await check('numeric and UUID receipts preserve ownership and exact paid paise', async () => {
    await customer(owner, async () => {
      const uuid = await value('select public.kgn_app_payment_receipt($1) as v', [oldId]);
      const number = await value('select public.kgn_app_payment_receipt_number($1) as v', ['10000']);
      assert.deepEqual(number, uuid);
      assert.equal(number.subtotal_paise + number.shipping_paise, 12345);
      assert.equal(number.delivery_payment, 'courier_collect');
      assert.equal(number.items[0].quantity * number.items[0].rate_paise, 12345);
      const pending = {bill_pending: true, order_number: 10002, reason: 'setup_disabled'};
      assert.deepEqual(await value('select public.kgn_app_payment_receipt($1) as v', [newId]), pending);
      assert.deepEqual(await value('select public.kgn_app_payment_receipt_number($1) as v', ['10002']), pending);
      for (const invalid of ['1', '00010000', '10000x', '9999999999999999', '99999'])
        assert.equal(await value('select public.kgn_app_payment_receipt_number($1) as v', [invalid]), null);
    });
    await customer(other, async () => {
      assert.equal(await value('select public.kgn_app_payment_receipt($1) as v', [oldId]), null);
      assert.equal(await value('select public.kgn_app_payment_receipt_number($1) as v', ['10000']), null);
    });
    await as('anon', null, async () => {
      await assert.rejects(() => value('select public.kgn_app_payment_receipt($1) as v', [oldId]), /permission denied/);
      await assert.rejects(() => value('select public.kgn_app_payment_receipt_number($1) as v', ['10000']), /permission denied/);
      const tracking = await value('select public.kgn_track_order($1,$2) as v', [oldId, 'a'.repeat(64)]);
      for (const key of ['recipient', 'buyer_name', 'address', 'city', 'pincode', 'phone']) assert.equal(key in tracking, false);
    });
  });
  await db.query('insert into vault.decrypted_secrets values($1,$2),($3,$4),($5,$6)', [
    'kgn_whatsapp_order_cron', dispatchKey,
    'kgn_whatsapp_order_customer', JSON.stringify({key: 'customer-fixture-key'}),
    'kgn_whatsapp_order_staff', JSON.stringify({key: 'staff-fixture-key'}),
  ]);
  await db.exec(`insert into private.kgn_whatsapp_order_targets
    (audience,workflow_id,enabled,recipient_phone,recipient_name) values
    ('customer','55555555-5555-4555-8555-555555555555',true,null,null),
    ('staff','66666666-6666-4666-8666-666666666666',true,'919000000003','Fixture staff')`);
  let jobs;
  await check('claiming returns correct short number/amount once and protects active claims', async () => {
    const signed = await signature();
    await assert.rejects(() => claimWith([signed[0], 'f'.repeat(64)]), /Invalid dispatch request/);
    jobs = await claimWith(signed);
    assert.equal(jobs.length, 2);
    for (const job of jobs) {
      assert.equal(job.order_id, oldId); assert.equal(job.order_number, 10000);
      assert.equal(job.amount_paise, 12345); assert.ok(job.dispatch_claim);
    }
    assert.deepEqual(await claimWith(signed), []);
    assert.deepEqual(await claim(), []);
    assert.equal(await finish({...jobs[0], dispatch_claim: wrongClaim}, 'accepted'), false);
    assert.equal((await row(oldId, jobs[0].audience)).dispatch_state, 'sending');
  });
  await check('legacy five-argument completion remains compatible and cannot be replayed', async () => {
    const staff = jobs.find(job => job.audience === 'staff');
    assert.equal(await finish(staff, 'accepted'), true);
    assert.equal(await finish(staff, 'accepted'), false);
    const saved = await row(oldId, 'staff');
    assert.equal(saved.dispatch_state, 'accepted'); assert.ok(saved.submitted_at);
    assert.equal(saved.provider_reference, null);
  });
  await check('explicit retries wait, then stop after the third attempt without duplicate queue rows', async () => {
    let job = jobs.find(job => job.audience === 'customer');
    for (let attempt = 1; attempt <= 3; attempt++) {
      assert.equal(await finish(job, 'retry'), true);
      const saved = await row(oldId);
      assert.equal(saved.attempts, attempt);
      assert.equal(saved.dispatch_state, attempt < 3 ? 'queued' : 'rejected');
      assert.equal(saved.submitted_at, null);
      assert.deepEqual(await claim(), []);
      if (attempt < 3) {
        // Local time fixture: make only this retry due; no production state changes.
        await db.query("update private.kgn_order_whatsapp_outbox set next_attempt_at=now()-interval '1 second' where order_id=$1 and audience='customer'", [oldId]);
        [job] = await claim(); assert.ok(job);
      }
    }
    assert.equal(await value('select count(*)::int as v from private.kgn_order_whatsapp_outbox where order_id=$1', [oldId]), 2);
  });
  await check('consent before payment queues only after verification; stale sends require review', async () => {
    assert.equal(await optIn(newId), true);
    assert.equal(await value('select count(*)::int as v from private.kgn_order_whatsapp_outbox where order_id=$1', [newId]), 0);
    await verify(newId);
    const ready = await claim();
    const stale = ready.find(job => job.audience === 'customer');
    assert.ok(stale);
    assert.equal(await finish(ready.find(job => job.audience === 'staff'), 'accepted'), true);
    await db.query("update private.kgn_order_whatsapp_outbox set claimed_at=now()-interval '11 minutes' where order_id=$1 and audience='customer'", [newId]);
    assert.deepEqual(await claim(), []);
    assert.equal((await row(newId)).dispatch_state, 'review');
    assert.equal(await finish(stale, 'accepted'), false);
    assert.deepEqual(await claim(), []);
  });
  await check('provider reference is persisted only for accepted matching claims and cannot be overwritten by replay', async () => {
    await optIn(otherId, other); await verify(otherId);
    const ready = await claim();
    const job = ready.find(item => item.audience === 'customer');
    assert.ok(job);
    if (baseline) {
      // Existing production contract has only five parameters and loses this
      // independently known fixture execution ID. This is the expected red case.
      await finish(job, 'accepted');
      assert.equal((await row(otherId)).provider_reference, executionId);
    }
    await assert.rejects(() => finish(job, 'accepted', 'not-an-execution-id'), /Invalid provider reference/);
    await assert.rejects(() => finish(job, 'review', executionId), /Invalid provider reference/);
    assert.equal((await row(otherId)).dispatch_state, 'sending');
    assert.equal(await finish(job, 'accepted', executionId), true);
    assert.equal((await row(otherId)).provider_reference, executionId);
    assert.equal(await finish(job, 'accepted', wrongClaim), false);
    assert.equal((await row(otherId)).provider_reference, executionId);
    assert.equal(await finish(ready.find(item => item.audience === 'staff'), 'review'), true);
    const reviewed = await row(otherId, 'staff');
    assert.equal(reviewed.provider_reference, null); assert.equal(reviewed.submitted_at, null);
    assert.deepEqual(await claim(), []);
  });
  await check('customer cannot invoke privileged receipt completion with either argument form', async () => {
    await customer(owner, async () => {
      await assert.rejects(() => value('select public.kgn_finish_order_whatsapp($1,$2,$3,$4,$5::smallint) as v',
        [oldId, 'customer', wrongClaim, 'accepted', 200]), /permission denied/);
      await assert.rejects(() => value('select public.kgn_finish_order_whatsapp($1,$2,$3,$4,$5::smallint,$6) as v',
        [oldId, 'customer', wrongClaim, 'accepted', 200, executionId]), /permission denied/);
    });
  });
  console.log(`${passed} receipt database scenarios passed (local fixtures; no production calls)`);
} finally {
  await db.close();
}
