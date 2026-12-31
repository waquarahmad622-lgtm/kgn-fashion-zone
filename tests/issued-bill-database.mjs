// Isolated automatic-billing checks. No production database, payment or provider calls.
// Real signer images are never loaded: these fixtures use only the PNG header bytes.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const admin = '11111111-1111-4111-8111-111111111111';
const owner = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const blocked = '44444444-4444-4444-8444-444444444444';
const items = [{name: 'Fixture blouse', hsn: '6206', quantity: 3, rate_paise: 10000}];
const delivery = {address: 'Fixture delivery street', city: 'Fixture city', pincode: '272175'};
const q = (sql, args = []) => db.query(sql, args);
const value = async (sql, args = []) => (await q(sql, args)).rows[0]?.v;
let count = 0, nextId = 1, nextNumber = 10030;
async function check(name, fn) {await fn(); count++; console.log('PASS ' + name);}
async function as(role, uid, fn) {
  await db.exec('reset role');
  await q("select set_config('request.jwt.claim.sub',$1,false)", [uid || '']);
  await db.exec('set role ' + role);
  try {return await fn();} finally {
    await db.exec('reset role');
    await q("select set_config('request.jwt.claim.sub','',false)");
  }
}
const user = (uid, fn) => as('authenticated', uid, fn);
const service = fn => as('service_role', null, fn);
const read = (order, uid = owner, numeric = false) => user(uid, () => numeric
  ? value('select public.kgn_app_payment_receipt_number($1) as v', [String(order.order_number)])
  : value('select public.kgn_app_payment_receipt($1) as v', [order.id]));
const stored = order => value('select snapshot as v from private.kgn_issued_composition_bills where order_id=$1', [order.id]);
const issuedCount = order => value('select count(*)::int as v from private.kgn_issued_composition_bills where order_id=$1', [order.id]);
const automationStatus = () => user(admin, () => value('select public.kgn_bill_automation_status() as v'));
const profile = (uid = owner) => user(admin, () => value('select public.kgn_get_retailer_bill_profile($1) as v', [uid]));
const saveProfile = (uid = owner, changes = {}, actor = admin) => {
  const p = {name: 'Fixture billing shop', address: 'Fixture billing street, UP', registration: 'unregistered', tax_id: '', state: '09', ...changes};
  return user(actor, () => value('select public.kgn_save_retailer_bill_profile($1,$2,$3,$4,$5,$6) as v',
    [uid, p.name, p.address, p.registration, p.tax_id, p.state]));
};
async function seed(overrides = {}, optionalDeliveryColumn = true) {
  const row = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-' + String(nextId++).padStart(12, '0'),
    order_number: nextNumber++, retailer_user_id: owner,
    checkout_mode: 'direct', payment_method: 'online', payment_status: 'unpaid', status: 'confirmed',
    payment_reference: null, payment_link_id: null, whatsapp_delivery_pending: false,
    ...delivery, delivery_payment: 'courier_collect', shipping_paise: 0,
    items: JSON.stringify(items), subtotal_paise: 30000, buyer_name: 'Fixture checkout name', ...overrides,
  };
  if (!optionalDeliveryColumn) delete row.whatsapp_delivery_pending;
  const columns = Object.keys(row);
  await service(() => q('insert into public.kgn_orders(' + columns.join(',') + ') values(' +
    columns.map((_, i) => '$' + (i + 1)).join(',') + ')', Object.values(row)));
  return row;
}
const paidFields = order => service(() => q("update public.kgn_orders set payment_status='paid',payment_link_id=$2,payment_reference=$3 where id=$1",
  [order.id, 'fixture-link-' + order.order_number, 'fixture-payment-' + order.order_number]));
const paidEvent = order => service(() => q("insert into public.kgn_order_events(order_id,status) values($1,'payment_verified')", [order.id]));
const touch = order => service(() => q('update public.kgn_orders set buyer_name=buyer_name where id=$1', [order.id]));
const available = (orders, uid = owner) => user(uid, () => value('select public.kgn_my_bill_availability($1::uuid[]) as v',
  ['{' + orders.map(o => o.id).join(',') + '}']));

try {
  // Match the existing permission boundary: service-only writes, admin/self reads,
  // authenticated receipt RPCs; no direct client access to private billing tables.
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema private; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth,private to anon,authenticated,service_role;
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
  `);
  for (const uid of [admin, owner, other, blocked]) await q('insert into auth.users values($1)', [uid]);
  await q('insert into public.admin_users values($1)', [admin]);
  for (const uid of [owner, other, blocked]) await q('insert into public.kgn_retailers(user_id,status) values($1,$2)', [uid, uid === blocked ? 'blocked' : 'approved']);
  const legacy = await seed({created_at: '2000-01-01T00:00:00Z'});
  const legacyOther = await seed({created_at: '2000-01-01T00:00:00Z', retailer_user_id: other});
  await paidFields(legacy); await paidEvent(legacy);
  await db.exec(readFileSync(new URL('../supabase/migrations/20261220072747_kgn_issued_composition_bill.sql', import.meta.url), 'utf8'));
  const datePatch = readFileSync(new URL('../supabase/migrations/20261231141203_kgn_persist_issued_order_date.sql', import.meta.url), 'utf8');
  await db.exec(datePatch); await db.exec(datePatch); // Guard migration idempotence.

  await check('setup gate defaults closed and migration performs no historical issuance', async () => {
    assert.deepEqual(await automationStatus(), {enabled: false, enabled_from: null, signer_ready: false});
    assert.equal(await value('select count(*)::int as v from private.kgn_issued_composition_bills'), 0);
    assert.equal(await profile(), null);
    assert.equal(await value("select to_regprocedure('public.kgn_issue_composition_bill(text,text,text,text,text,text,boolean,jsonb,bigint,jsonb)')::text as v"), null);
  });
  await check('profile/status access is admin-only and clients cannot execute the private issuer', async () => {
    await assert.rejects(() => saveProfile(owner, {}, other), /Admin access required/);
    await assert.rejects(() => user(other, () => value('select public.kgn_get_retailer_bill_profile($1) as v', [owner])), /Admin access required/);
    await assert.rejects(() => user(other, () => value('select public.kgn_bill_automation_status() as v')), /Admin access required/);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await assert.rejects(() => as(role, owner, () => value('select private.kgn_maybe_issue_composition_bill($1) as v', [legacy.id])), /permission denied/);
      await assert.rejects(() => as(role, owner, () => q('select * from private.kgn_bill_signer_assets')), /permission denied/);
      await assert.rejects(() => as(role, owner, () => q('select * from private.kgn_retailer_bill_profiles')), /permission denied/);
    }
    await assert.rejects(() => as('anon', null, () => value('select public.kgn_my_bill_availability(array[]::uuid[]) as v')), /permission denied/);
  });
  await check('one-time profile requires approved retailer and explicit registration/tax/state facts', async () => {
    await assert.rejects(() => saveProfile(blocked), /Approved retailer/);
    await assert.rejects(() => saveProfile(owner, {registration: ''}), /registration status/);
    await assert.rejects(() => saveProfile(owner, {registration: 'gstin'}), /tax ID/);
    await assert.rejects(() => saveProfile(owner, {tax_id: '09ABCDE1234F1Z5'}), /Unregistered/);
    await assert.rejects(() => saveProfile(owner, {state: ''}), /billing state/);
    const p = await saveProfile();
    assert.equal(p.registration, 'unregistered'); assert.equal(p.tax_id, '');
    assert.equal(p.retailer_user_id, owner); assert.equal(p.reviewed_by, admin); assert.ok(p.reviewed_at);
    assert.deepEqual(await profile(), p);
  });
  const closed = await seed();
  await check('closed gate returns a safe owner-only pending result without aborting an order', async () => {
    assert.deepEqual(await read(closed), {bill_pending: true, order_number: closed.order_number, reason: 'setup_disabled'});
    assert.equal(await issuedCount(closed), 0);
    assert.equal(await read(closed, other), null);
  });
  await db.exec('update private.kgn_bill_issuance_control set enabled=true');
  const activation = (await automationStatus()).enabled_from;
  await check('activation sets a server boundary and attempts to backdate it are ignored', async () => {
    assert.ok(activation);
    await db.exec("update private.kgn_bill_issuance_control set enabled_from='2000-01-01'");
    assert.equal((await automationStatus()).enabled_from, activation);
    await touch(closed);
    assert.equal((await read(closed)).reason, 'earlier_order');
    assert.equal(await issuedCount(closed), 0);
  });
  const noSigner = await seed();
  await check('missing signer configuration is pending and reads never issue a bill', async () => {
    assert.equal((await read(noSigner)).reason, 'signer_not_ready');
    await q("insert into private.kgn_bill_signer_assets(version,signature_png,stamp_png,approved_by) values('fixture-v1',decode('89504e470d0a1a0a','hex'),decode('89504e470d0a1a0a','hex'),$1)", [admin]);
    await db.exec("update private.kgn_bill_issuance_control set signer_version='fixture-v1'");
    assert.equal((await automationStatus()).signer_ready, true);
    await read(noSigner); assert.equal(await issuedCount(noSigner), 0);
    await touch(noSigner); assert.equal(await issuedCount(noSigner), 1);
  });

  let placed;
  await check('deferred order trigger waits for final retailer owner assignment in the wrapper transaction', async () => {
    await db.exec('begin');
    try {
      placed = await seed({retailer_user_id: null});
      assert.equal(await issuedCount(placed), 0);
      await service(() => q('update public.kgn_orders set retailer_user_id=$2 where id=$1', [placed.id, owner]));
      assert.equal(await issuedCount(placed), 0, 'No issuance before transaction completion');
      await db.exec('commit');
    } catch (e) {await db.exec('rollback'); throw e;}
    assert.equal(await issuedCount(placed), 1);
  });
  let original;
  await check('new unpaid order receives its original same-number bill with system/configured signer provenance', async () => {
    original = await stored(placed);
    const expectedOrderDate = await value("select (created_at at time zone 'Asia/Kolkata')::date::text as v from public.kgn_orders where id=$1", [placed.id]);
    assert.equal(original.order_date, expectedOrderDate, 'New issued snapshot must retain order creation date for automatic PDF claims');
    const bill = await read(placed);
    assert.equal(bill.bill_issued, true); assert.equal(bill.order_number, placed.order_number);
    assert.equal(bill.payment_verified, false); assert.equal(bill.payment_status, 'unpaid'); assert.equal(bill.paid_at, null);
    assert.equal(bill.payment_method, 'online'); assert.deepEqual(bill.items, items);
    assert.equal(bill.subtotal_paise, 30000); assert.equal(bill.shipping_paise, 0);
    assert.equal(bill.recipient.address, 'Fixture billing street, UP');
    assert.equal(bill.delivery_recipient.address, delivery.address);
    assert.equal(bill.billing_state_code, '09'); assert.equal(bill.recipient.state_code, '09');
    assert.equal('place_of_supply_state' in bill, false, 'Billing state does not infer legal supply state');
    assert.match(bill.issue_date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal('payment_verified' in original, false);
    assert.equal(await value('select issued_by as v from private.kgn_issued_composition_bills where order_id=$1', [placed.id]), admin);
    assert.equal(await value('select issue_source as v from private.kgn_issued_composition_bills where order_id=$1', [placed.id]), 'automatic');
  });
  await check('paid flag/reference/link without the verification event never displays PAID', async () => {
    await paidFields(placed);
    const bill = await read(placed);
    assert.equal(bill.payment_verified, false); assert.equal(bill.payment_status, 'unknown'); assert.equal(bill.paid_at, null);
    assert.equal(await value('select count(*)::int as v from private.kgn_bill_payment_evidence where order_id=$1', [placed.id]), 0);
    assert.deepEqual(await stored(placed), original);
  });
  let paidReceipt;
  await check('later verification event updates only the payment overlay and captures permanent evidence', async () => {
    await paidEvent(placed); paidReceipt = await read(placed);
    assert.equal(paidReceipt.payment_verified, true); assert.equal(paidReceipt.payment_status, 'paid'); assert.ok(paidReceipt.paid_at);
    assert.equal(await value('select count(*)::int as v from private.kgn_bill_payment_evidence where order_id=$1', [placed.id]), 1);
    assert.deepEqual(await stored(placed), original);
  });
  await check('duplicate order/payment events preserve one bill and the first captured payment fact', async () => {
    await touch(placed); await touch(placed); await paidEvent(placed);
    assert.equal(await issuedCount(placed), 1);
    assert.equal(await value('select count(*)::int as v from private.kgn_bill_payment_evidence where order_id=$1', [placed.id]), 1);
    assert.deepEqual(await read(placed), paidReceipt); assert.deepEqual(await stored(placed), original);
  });
  const wa = await seed({whatsapp_delivery_pending: true, address: 'Registered contact address', pincode: null});
  await check('confirmed Bill To permits automatic WhatsApp billing with an explicitly pending Ship To', async () => {
    const bill = await read(wa);
    assert.equal(bill.bill_issued, true); assert.deepEqual(bill.delivery_recipient, {pending: true});
    assert.equal(bill.recipient.address, 'Fixture billing street, UP');
    const saved = await stored(wa);
    await service(() => q('update public.kgn_orders set whatsapp_delivery_pending=false,address=$2,city=$3,pincode=$4 where id=$1',
      [wa.id, 'Later shipping address', 'Later city', '272176']));
    assert.deepEqual(await stored(wa), saved, 'Later delivery edits do not rewrite the original bill');
  });
  const noHsn = await seed({items: JSON.stringify([{...items[0], hsn: undefined}])});
  const wrongAmount = await seed({subtotal_paise: 29999});
  await check('missing saved HSN and inconsistent paise remain pending without guessing or rejecting checkout', async () => {
    assert.equal((await read(noHsn)).reason, 'hsn_required');
    assert.equal((await read(wrongAmount)).reason, 'order_data_invalid');
    assert.equal(await issuedCount(noHsn), 0); assert.equal(await issuedCount(wrongAmount), 0);
  });
  await check('new-period verified payment receipt remains available when its statutory bill is pending', async () => {
    await paidFields(noHsn); await paidEvent(noHsn);
    const receipt = await read(noHsn);
    assert.equal(receipt.bill_issued, undefined); assert.equal(receipt.bill_pending, undefined);
    assert.equal(receipt.payment_verified, true); assert.equal(receipt.payment_status, 'paid'); assert.ok(receipt.paid_at);
    assert.equal(receipt.subtotal_paise, 30000); assert.equal(receipt.items[0].quantity * receipt.items[0].rate_paise, 30000);
    assert.equal(await issuedCount(noHsn), 0);
  });
  const missingProfile = await seed({retailer_user_id: other});
  await check('blank legacy retailer GST does not silently supply unregistered billing facts', async () => {
    const pending = await read(missingProfile, other);
    assert.deepEqual(pending, {bill_pending: true, order_number: missingProfile.order_number, reason: 'billing_profile_required'});
    assert.equal(await read(missingProfile), null);
    assert.equal(await value('select count(*)::int as v from private.kgn_retailer_bill_profiles where retailer_user_id=$1', [other]), 0);
  });
  await check('one-time profile completion retries only eligible new-period orders', async () => {
    await saveProfile(other, {name: 'Other fixture retailer'});
    assert.equal((await read(missingProfile, other)).bill_issued, true);
    assert.equal(await issuedCount(legacyOther), 0);
    assert.equal((await read(legacyOther, other)).reason, 'earlier_order');
    assert.equal(await issuedCount(legacy), 0);
    assert.equal((await read(legacy)).payment_verified, true, 'Old paid receipt remains available');
  });
  await check('profile corrections affect future bills and do not infer place of supply', async () => {
    await assert.rejects(() => saveProfile(owner, {registration: 'gstin', tax_id: '19ABCDE1234F1Z5', state: '09'}), /billing state/);
    await saveProfile(owner, {name: 'Updated fixture billing name', address: 'Updated fixture billing street', registration: 'gstin', tax_id: '19ABCDE1234F1Z5', state: '19'});
    const future = await seed(); const bill = await read(future);
    assert.equal(bill.recipient.name, 'Updated fixture billing name'); assert.equal(bill.recipient.gstin, '19ABCDE1234F1Z5');
    assert.equal(bill.billing_state_code, '19'); assert.equal('place_of_supply_state' in bill, false);
    assert.deepEqual(await stored(placed), original);
  });
  await check('numeric/UUID reads, private signer bytes and availability remain owner-only', async () => {
    assert.deepEqual(await read(placed, owner, true), await read(placed));
    assert.equal(await read(placed, other, true), null);
    const marks = await user(owner, () => value('select public.kgn_read_bill_signer_assets($1) as v', [String(placed.order_number)]));
    assert.equal(marks.version, 'fixture-v1');
    assert.equal(await user(other, () => value('select public.kgn_read_bill_signer_assets($1) as v', [placed.id])), null);
    assert.deepEqual(await available([placed, placed, missingProfile, noHsn]), [placed.id]);
    assert.deepEqual(await available([placed, missingProfile], other), [missingProfile.id]);
    assert.deepEqual(await available([]), []);
    await assert.rejects(() => available(Array(101).fill(placed)), /at most 100/);
    for (const invalid of ['00010030', '10030.5', '1000000000000000', 'not-an-order']) {
      assert.equal(await user(owner, () => value('select public.kgn_app_payment_receipt_number($1) as v', [invalid])), null);
    }
    await assert.rejects(() => as('anon', null, () => value('select public.kgn_app_payment_receipt($1) as v', [placed.id])), /permission denied/);
  });
  await check('legacy/manual and unowned orders are not silently promoted into this direct-flow bill engine', async () => {
    const manual = await seed({checkout_mode: 'manual', payment_method: 'cod', status: 'requested', shipping_paise: null});
    assert.equal((await read(manual)).reason, 'order_not_eligible');
    const unowned = await seed({retailer_user_id: null});
    assert.equal(await issuedCount(unowned), 0); assert.equal(await read(unowned), null);
  });
  await check('unexpected bill insert failure is recorded safely and does not roll back the order', async () => {
    await db.exec(`create function private.fixture_bill_failure() returns trigger language plpgsql as $$begin raise exception 'synthetic issuer failure'; end$$;
      create trigger fixture_bill_failure before insert on private.kgn_issued_composition_bills for each row execute function private.fixture_bill_failure();`);
    const failed = await seed();
    assert.equal((await read(failed)).reason, 'automation_error'); assert.equal(await issuedCount(failed), 0);
    assert.equal(await value('select count(*)::int as v from public.kgn_orders where id=$1', [failed.id]), 1);
    await db.exec('drop trigger fixture_bill_failure on private.kgn_issued_composition_bills;drop function private.fixture_bill_failure();');
    await touch(failed); assert.equal((await read(failed)).bill_issued, true);
  });
  await check('payment for a changed order amount is not represented as payment of the original bill', async () => {
    const mismatch = await seed(); const originalBill = await stored(mismatch);
    await service(() => q('update public.kgn_orders set subtotal_paise=30001 where id=$1', [mismatch.id]));
    await paidFields(mismatch); await paidEvent(mismatch);
    const bill = await read(mismatch);
    assert.equal(bill.payment_verified, false); assert.equal(bill.payment_status, 'unknown');
    assert.equal(await value('select count(*)::int as v from private.kgn_bill_payment_evidence where order_id=$1', [mismatch.id]), 0);
    assert.deepEqual(await stored(mismatch), originalBill);
  });
  await check('optional hosted delivery flag can be absent without breaking automatic issuance', async () => {
    await db.exec('alter table public.kgn_orders drop column whatsapp_delivery_pending');
    const plain = await seed({}, false); const bill = await read(plain);
    assert.equal(bill.bill_issued, true); assert.equal(bill.delivery_recipient.pending, false);
    assert.equal(bill.delivery_recipient.address, delivery.address);
  });
  await check('admin register exposes original immutable snapshots and is unavailable to customers', async () => {
    const records = await user(admin, () => value('select public.kgn_list_issued_composition_bills($1) as v', [original.financial_year_start]));
    assert.ok(records.some(b => b.id === placed.id));
    for (let i = 1; i < records.length; i++) assert.ok(records[i].order_number > records[i - 1].order_number);
    assert.deepEqual(records.find(b => b.id === placed.id), original);
    await assert.rejects(() => user(other, () => value('select public.kgn_list_issued_composition_bills($1) as v', [original.financial_year_start])), /Admin access/);
  });
  await check('closed/reopened automation excludes prior-period orders but existing bills remain readable', async () => {
    await db.exec('update private.kgn_bill_issuance_control set enabled=false');
    const paused = await seed({}, false);
    assert.equal((await read(paused)).reason, 'setup_disabled');
    assert.deepEqual(await read(placed), paidReceipt);
    await db.exec('update private.kgn_bill_issuance_control set enabled=true');
    assert.ok(Date.parse((await automationStatus()).enabled_from) > Date.parse(activation));
    await saveProfile(); await touch(paused);
    assert.equal((await read(paused)).reason, 'earlier_order'); assert.equal(await issuedCount(paused), 0);
  });
  await check('bill and captured payment survive order retention and all immutable records reject mutation', async () => {
    await service(() => q('delete from public.kgn_orders where id=$1', [placed.id]));
    assert.deepEqual(await read(placed), paidReceipt); assert.deepEqual(await read(placed, owner, true), paidReceipt);
    assert.equal(await read(placed, other), null);
    assert.deepEqual(await available([placed]), [placed.id]);
    await assert.rejects(() => q('delete from private.kgn_issued_composition_bills where order_id=$1', [placed.id]), /immutable/);
    await assert.rejects(() => q("update private.kgn_issued_composition_bills set snapshot='{}' where order_id=$1", [placed.id]), /immutable/);
    await assert.rejects(() => q('delete from private.kgn_bill_payment_evidence where order_id=$1', [placed.id]), /immutable/);
    await assert.rejects(() => q("delete from private.kgn_bill_signer_assets where version='fixture-v1'"), /immutable/);
    const unpaid = await seed({}, false); const before = await stored(unpaid);
    await service(() => q('delete from public.kgn_orders where id=$1', [unpaid.id]));
    const bill = await read(unpaid);
    assert.equal(bill.bill_issued, true); assert.equal(bill.payment_verified, false); assert.equal(bill.payment_status, 'unknown'); assert.equal(bill.paid_at, null);
    assert.deepEqual(await stored(unpaid), before);
  });
  console.log(`${count} automatic bill database scenarios passed (isolated fixtures; no production calls)`);
} finally {await db.close();}
