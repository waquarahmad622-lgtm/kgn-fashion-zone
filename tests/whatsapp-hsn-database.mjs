// Local in-memory PostgreSQL only: no live database, checkout, payment or messages.
// Representative existing product/access/storage tables and audited stock action
// isolate the exact candidate WhatsApp RPCs and publication guard under test.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync, readdirSync} from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const owner = '11111111-1111-4111-8111-111111111111';
const unregistered = '22222222-2222-4222-8222-222222222222';
const ownerPhone = '7905275441';
const wrongPhone = '9000000000';
const legacyId = '33333333-3333-4333-8333-333333333333';
const migrations = new URL('../supabase/migrations/', import.meta.url);
const signatures = [
  'public.kgn_whatsapp_catalog_draft(text,text,text,jsonb)',
  'public.kgn_apply_whatsapp_catalog_visibility(text,text,boolean)',
  'public.kgn_can_add_whatsapp_catalog_product(text)',
];
let passed = 0;
let failed = 0;
let nextSku = 0;
const q = (sql, args = []) => db.query(sql, args);
const value = async (sql, args = []) => (await q(sql, args)).rows[0]?.v;
const apply = name => db.exec(readFileSync(new URL(name, migrations), 'utf8'));
const definition = signature => value('select pg_get_functiondef($1::regprocedure) as v', [signature]);
const product = sku => value('select to_jsonb(p) as v from public.products p where sku=$1', [sku]);
const countProducts = () => value('select count(*)::int as v from public.products');
const stockDefinitionSignature = 'public.kgn_stock_action(uuid,text,integer,text)';
const snapshotDefinitionSignature = 'private.kgn_snapshot_order_hsn()';
const accessDefinitionSignature = 'public.kgn_can_add_whatsapp_catalog_product(text)';

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS', name);
  } catch (error) {
    failed++;
    console.error('FAIL', name, '\n' + error.stack);
  }
}

async function as(role, user, fn) {
  await db.exec('reset role');
  await q("select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claims',$2,false)", [
    user || '', JSON.stringify({sub: user || '', role, fixture: true}),
  ]);
  await db.exec('set role ' + role);
  try {return await fn();} finally {await db.exec('reset role');}
}

const service = fn => as('service_role', unregistered, fn);
const draft = (sku, action, data = {}, phone = ownerPhone) => service(() =>
  value('select public.kgn_whatsapp_catalog_draft($1,$2,$3,$4::jsonb) as v', [phone, sku, action, JSON.stringify(data)]));
const visibility = (sku, published, phone = ownerPhone) => service(() =>
  value('select public.kgn_apply_whatsapp_catalog_visibility($1,$2,$3) as v', [phone, sku, published]));
const canAdd = (phone = ownerPhone) => service(() =>
  value('select public.kgn_can_add_whatsapp_catalog_product($1) as v', [phone]));

const listing = (extra = {}) => ({
  category: 'ladies', name_hi: 'नमूना प्रोडक्ट', name_en: 'Fixture garment', name_ur: 'نمونہ',
  desc_hi: 'नमूना विवरण', desc_en: 'Fixture description', desc_ur: 'نمونہ تفصیل',
  unit: 'pcs', rate: 159.5, size_options: ['M', 'L'], pack_options: [3, 6],
  size_rates: {M: 159.5, L: 169.5}, size_original_rates: {M: 199.5, L: 209.5},
  is_new: true, is_featured: false, original: ['fixture/original-1.webp'],
  ...extra,
});

async function seed({sku = 'FIXTURE-' + (++nextSku), hsn = null, published = false, stock = null} = {}) {
  await q(`insert into public.products(sku,hsn,published,stock_qty,image_path,image_paths)
    values($1,$2,$3,$4,'fixture/original-1.webp',array['fixture/original-1.webp'])`,
  [sku, hsn, published, stock]);
  return product(sku);
}

async function grantWindow(user = owner, active = true) {
  await db.exec('delete from private.kgn_whatsapp_catalog_access');
  await q(`insert into private.kgn_whatsapp_catalog_access(user_id,expires_at)
    values($1,statement_timestamp() + case when $2 then interval '15 minutes' else interval '-1 second' end)`, [user, active]);
}

try {
  const candidates = readdirSync(migrations).filter(name => /^\d{14}_kgn_whatsapp_listing_hsn\.sql$/.test(name));
  assert.equal(candidates.length, 1, 'Exactly one candidate WhatsApp HSN migration is required');
  const candidate = candidates[0];

  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema private;
    create schema storage;
    create function auth.uid() returns uuid language sql as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to anon,authenticated,service_role;
    grant usage on schema private,storage to service_role;
    create table public.admin_users(user_id uuid primary key);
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
      using(auth.uid()='${owner}') with check(auth.uid()='${owner}');
    grant select on public.products to anon,authenticated;
    grant insert,update on public.products to authenticated;
    grant all on public.products,public.admin_users,private.kgn_whatsapp_catalog_access,storage.objects to service_role;
    create table public.kgn_orders(id uuid primary key default gen_random_uuid(),items jsonb,status text default 'confirmed');
    grant all on public.kgn_orders to service_role;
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

    -- Existing signatures/ACLs only; the candidate replaces these fixture bodies.
    create function public.kgn_whatsapp_catalog_draft(p_phone text,p_sku text,p_action text,p_data jsonb)
      returns jsonb language sql as $$select '{"status":"fixture_before_migration"}'::jsonb$$;
    create function public.kgn_apply_whatsapp_catalog_visibility(p_phone text,p_sku text,p_published boolean)
      returns text language sql as $$select 'fixture_before_migration'::text$$;
    -- Exact unchanged access dependency from the saved deployed function.
    create function public.kgn_can_add_whatsapp_catalog_product(p_phone text)
      returns boolean language sql stable set search_path='' as $$
      select coalesce(p_phone = '7905275441', false) and exists (
        select 1 from private.kgn_whatsapp_catalog_access grant_window
        join public.admin_users admin on admin.user_id = grant_window.user_id
        where grant_window.expires_at > statement_timestamp()
      );
      $$;
    revoke all on function public.kgn_whatsapp_catalog_draft(text,text,text,jsonb),
      public.kgn_apply_whatsapp_catalog_visibility(text,text,boolean),
      public.kgn_can_add_whatsapp_catalog_product(text) from public,anon,authenticated;
    grant execute on function public.kgn_whatsapp_catalog_draft(text,text,text,jsonb),
      public.kgn_apply_whatsapp_catalog_visibility(text,text,boolean),
      public.kgn_can_add_whatsapp_catalog_product(text) to service_role;
  `);
  await q('insert into public.admin_users values($1)', [owner]);
  await db.exec(`insert into storage.objects values
    ('product-photos','fixture/original-1.webp'),('product-photos','fixture/original-2.webp'),
    ('public-catalogue','fixture/public-1.webp'),('public-catalogue','fixture/public-2.webp');`);
  await apply('20261220051349_kgn_product_hsn_snapshot.sql');
  await q(`insert into public.products(id,sku,published,image_path,image_paths)
    values($1,'LEGACY-PUBLISHED',true,'fixture/original-1.webp',array['fixture/original-1.webp'])`, [legacyId]);
  const oldProduct = await product('LEGACY-PUBLISHED');
  const stockBefore = await definition(stockDefinitionSignature);
  const snapshotBefore = await definition(snapshotDefinitionSignature);
  const accessBefore = await definition(accessDefinitionSignature);
  await apply(candidate);

  await check('candidate preserves access, stock and order-HSN implementations and legacy product data', async () => {
    assert.equal(await definition(stockDefinitionSignature), stockBefore);
    assert.equal(await definition(snapshotDefinitionSignature), snapshotBefore);
    assert.equal(await definition(accessDefinitionSignature), accessBefore);
    assert.deepEqual(await product('LEGACY-PUBLISHED'), oldProduct);
  });

  await check('owner access requires the active fifteen-minute registered-admin grant', async () => {
    assert.equal(await canAdd(), false);
    assert.equal((await draft('LEGACY-PUBLISHED', 'get')).status, 'locked');
    assert.equal(await visibility('LEGACY-PUBLISHED', false), 'locked');
    await grantWindow();
    const seconds = await value(`select extract(epoch from expires_at-statement_timestamp())::float as v
      from private.kgn_whatsapp_catalog_access`);
    assert.ok(seconds > 14 * 60 && seconds <= 15 * 60);
    assert.equal(await canAdd(), true);
    assert.equal((await draft('LEGACY-PUBLISHED', 'get')).status, 'found');
    assert.equal(await canAdd(wrongPhone), false);
    assert.equal((await draft('LEGACY-PUBLISHED', 'get', {}, wrongPhone)).status, 'locked');
    assert.equal((await draft('LOCKED-NEW', 'new', listing(), wrongPhone)).status, 'locked');
    assert.equal(await visibility('LEGACY-PUBLISHED', false, wrongPhone), 'locked');
    await grantWindow(owner, false);
    assert.equal(await canAdd(), false);
    assert.equal((await draft('LEGACY-PUBLISHED', 'edit', listing())).status, 'locked');
    await grantWindow(unregistered);
    assert.equal(await canAdd(), false);
    assert.equal((await draft('LEGACY-PUBLISHED', 'get')).status, 'locked');
    assert.equal(await visibility('LEGACY-PUBLISHED', false), 'locked');
    assert.equal(await product('LOCKED-NEW'), undefined);
    assert.deepEqual(await product('LEGACY-PUBLISHED'), oldProduct);
    await grantWindow();
  });
  await grantWindow();

  await check('anonymous and authenticated callers cannot execute the service-only WhatsApp RPCs', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const signature of signatures) {
        assert.equal(await value('select has_function_privilege($1,$2,\'EXECUTE\') as v', [role, signature]), false);
      }
      await assert.rejects(() => as(role, owner, () => value(
        'select public.kgn_whatsapp_catalog_draft($1,$2,$3,$4::jsonb) as v',
        [ownerPhone, 'LEGACY-PUBLISHED', 'get', '{}'])), /permission denied/i);
      await assert.rejects(() => as(role, owner, () => value(
        'select public.kgn_apply_whatsapp_catalog_visibility($1,$2,false) as v',
        [ownerPhone, 'LEGACY-PUBLISHED'])), /permission denied/i);
      await assert.rejects(() => as(role, owner, () => value(
        'select public.kgn_can_add_whatsapp_catalog_product($1) as v', [ownerPhone])), /permission denied/i);
    }
    for (const signature of signatures) {
      assert.equal(await value('select has_function_privilege($1,$2,\'EXECUTE\') as v', ['service_role', signature]), true);
    }
  });

  await check('duplicate SKU protection remains case/space aware for reads, writes and publication', async () => {
    const first = await seed({sku: 'DUPLICATE', hsn: '6206'});
    const second = await seed({sku: ' duplicate ', hsn: '6111'});
    const count = await countProducts();
    for (const action of ['get', 'new', 'edit']) {
      assert.equal((await draft('DUPLICATE', action, listing({hsn: '6206'}))).status, 'duplicate');
    }
    assert.equal(await visibility('DUPLICATE', true), 'duplicate');
    assert.equal(await countProducts(), count);
    assert.deepEqual(await product('DUPLICATE'), first);
    assert.deepEqual(await product(' duplicate '), second);
    const unique = await seed({sku: 'EXISTING-SKU', hsn: '6206'});
    assert.equal((await draft('EXISTING-SKU', 'new', listing({hsn: '6111'}))).status, 'duplicate');
    assert.deepEqual(await product('EXISTING-SKU'), unique);
  });

  await check('NEW remains a draft, permits missing HSN and ignores requested publication/stock fields', async () => {
    const data = listing({published: true, stock_qty: 999});
    assert.equal(Object.hasOwn(data, 'hsn'), false);
    assert.equal((await draft('NEW-NO-HSN', 'new', data)).status, 'draft_saved');
    const row = await product('NEW-NO-HSN');
    assert.equal(row.hsn, null);
    assert.equal(row.published, false);
    assert.equal(row.stock_qty, null);
    assert.deepEqual(row.image_paths, ['fixture/original-1.webp']);
    assert.deepEqual(row.public_image_paths, []);
    assert.equal(row.rate, 159.5);
    assert.equal(row.moq, 3);
    assert.equal(await visibility('NEW-NO-HSN', true), 'hsn_required');
    assert.equal((await product('NEW-NO-HSN')).published, false);
  });

  await check('NEW saves an explicit HSN and GET exposes the saved code without publishing', async () => {
    assert.equal((await draft('NEW-WITH-HSN', 'new', listing({hsn: '6206', published: true}))).status, 'draft_saved');
    const result = await draft('NEW-WITH-HSN', 'get');
    assert.equal(result.status, 'found');
    assert.equal(result.item.hsn, '6206');
    assert.equal(result.item.published, false);
    assert.equal((await product('NEW-WITH-HSN')).hsn, '6206');
    assert.equal((await draft('NEW-NO-HSN', 'get')).item.hsn, null);
  });

  await check('the original listing payload without HSN preserves saved detailed HSN on EDIT', async () => {
    const before = await seed({sku: 'OLD13-EDIT', hsn: '61112090', published: true});
    const data = listing({rate: 175});
    assert.equal(Object.hasOwn(data, 'hsn'), false);
    assert.equal((await draft(before.sku, 'edit', data)).status, 'edited');
    const after = await product(before.sku);
    assert.equal(after.hsn, '61112090');
    assert.equal(after.rate, 175);
    assert.equal(after.published, true);
    assert.deepEqual(after.image_paths, before.image_paths);
    assert.equal(after.stock_qty, before.stock_qty);
  });

  await check('explicit 4, 6 and 8 digit HSN edits store exactly the selected code', async () => {
    const entry = await seed({hsn: '61112090'});
    for (const hsn of ['6206', '620640', '62064010', ' 6206 ']) {
      assert.equal((await draft(entry.sku, 'edit', listing({hsn}))).status, 'edited');
      assert.equal((await product(entry.sku)).hsn, hsn.trim());
      assert.equal((await draft(entry.sku, 'get')).item.hsn, hsn.trim());
    }
  });

  await check('a four-digit preset preserves matching saved 6/8 digit detail', async () => {
    for (const saved of ['620640', '62064010']) {
      const entry = await seed({hsn: saved});
      assert.equal((await draft(entry.sku, 'edit', listing({hsn: '6206', hsn_preset: true}))).status, 'edited');
      assert.equal((await product(entry.sku)).hsn, saved);
    }
  });

  await check('an incompatible preset heading replaces saved detail instead of retaining a different class', async () => {
    const entry = await seed({hsn: '61112090'});
    assert.equal((await draft(entry.sku, 'edit', listing({hsn: '6206', hsn_preset: true}))).status, 'edited');
    assert.equal((await product(entry.sku)).hsn, '6206');
  });

  await check('preset mode requires an explicit four-digit HSN', async () => {
    const entry = await seed({hsn: '62064010'});
    for (const extra of [{hsn_preset: true}, {hsn: '620640', hsn_preset: true}, {hsn: '62064010', hsn_preset: true}]) {
      const before = await product(entry.sku);
      assert.equal((await draft(entry.sku, 'edit', listing(extra))).status, 'invalid');
      assert.deepEqual(await product(entry.sku), before);
    }
  });

  await check('malformed explicit HSN rejects edits and new drafts without partial changes', async () => {
    const entry = await seed({hsn: '62064010'});
    const invalid = ['', null, 6206, '123', '12345', '1234567', '123456789', '6206.0', '6e3', 'abcd', '６２０６'];
    for (const hsn of invalid) {
      const before = await product(entry.sku);
      const count = await countProducts();
      assert.equal((await draft(entry.sku, 'edit', listing({hsn}))).status, 'invalid', String(hsn));
      assert.deepEqual(await product(entry.sku), before);
      assert.equal((await draft('INVALID-HSN-NEW', 'new', listing({hsn}))).status, 'invalid', String(hsn));
      assert.equal(await countProducts(), count);
    }
  });

  await check('publication requires HSN while normal publish/hide behavior remains available', async () => {
    const missing = await seed({sku: 'PUBLISH-NO-HSN'});
    const complete = await seed({sku: 'PUBLISH-COMPLETE', hsn: '6206'});
    assert.equal(await visibility(missing.sku, true), 'hsn_required');
    assert.equal((await product(missing.sku)).published, false);
    assert.equal(await visibility(complete.sku, true), 'listed');
    assert.equal((await product(complete.sku)).published, true);
    assert.equal(await visibility(complete.sku, false), 'hidden');
    assert.equal((await product(complete.sku)).published, false);
    assert.equal((await product(complete.sku)).hsn, '6206');
  });

  await check('the global guard blocks published inserts/transitions without HSN and removing a published HSN', async () => {
    await assert.rejects(() => as('authenticated', owner, () => q(
      "insert into public.products(sku,published) values('DIRECT-PUBLISHED-NO-HSN',true)")), /hsn/i);
    const missing = await seed({sku: 'DIRECT-DRAFT-NO-HSN'});
    await assert.rejects(() => as('authenticated', owner, () => q(
      'update public.products set published=true where id=$1', [missing.id])), /hsn/i);
    assert.equal((await product(missing.sku)).published, false);
    const published = await seed({sku: 'DIRECT-PUBLISHED-CODE', hsn: '6206', published: true});
    await assert.rejects(() => as('authenticated', owner, () => q(
      'update public.products set hsn=null where id=$1', [published.id])), /hsn/i);
    assert.equal((await product(published.sku)).hsn, '6206');
    await as('authenticated', owner, () => q('update public.products set hsn=$1 where id=$2', ['6111', published.id]));
    assert.equal((await product(published.sku)).hsn, '6111');
  });

  await check('legacy published products without HSN keep unrelated and unchanged-HSN edits working', async () => {
    await as('authenticated', owner, () => q('update public.products set rate=125 where id=$1', [legacyId]));
    await as('authenticated', owner, () => q(
      'update public.products set hsn=hsn,published=published,rate=130 where id=$1', [legacyId]));
    assert.equal((await draft('LEGACY-PUBLISHED', 'edit', listing({rate: 140}))).status, 'edited');
    const row = await product('LEGACY-PUBLISHED');
    assert.equal(row.hsn, null);
    assert.equal(row.published, true);
    assert.equal(row.rate, 140);
    await as('authenticated', owner, () => q('update public.products set hsn=$1 where id=$2', ['6206', legacyId]));
    assert.equal((await product('LEGACY-PUBLISHED')).hsn, '6206');
  });

  await check('photos/gallery updates preserve HSN and retain the existing stale-update check', async () => {
    const entry = await seed({hsn: '62064010', published: true, stock: 12});
    const data = {expected: entry.updated_at, original: ['fixture/original-2.webp'], public: ['fixture/public-1.webp']};
    assert.equal((await draft(entry.sku, 'photos', data)).status, 'photos_saved');
    const after = await product(entry.sku);
    assert.equal(after.hsn, entry.hsn);
    assert.equal(after.stock_qty, entry.stock_qty);
    assert.equal(after.published, true);
    assert.equal(after.image_path, 'fixture/original-2.webp');
    assert.deepEqual(after.image_paths, ['fixture/original-2.webp']);
    assert.deepEqual(after.public_image_paths, ['fixture/public-1.webp']);
    assert.equal((await draft(entry.sku, 'photos', {...data, expected: '2000-01-01T00:00:00Z'})).status, 'stale');
    assert.deepEqual(await product(entry.sku), after);
  });

  await check('stock still delegates once to the audited admin action and restores both JWT settings', async () => {
    const entry = await seed({hsn: '62064010'});
    const beforeAudit = await value('select count(*)::int as v from public.fixture_stock_audit');
    await service(async () => {
      await db.exec('begin');
      try {
        const prior = (await q(`select current_setting('request.jwt.claim.sub',true) as sub,
          current_setting('request.jwt.claims',true) as claims`)).rows[0];
        const result = await value('select public.kgn_whatsapp_catalog_draft($1,$2,$3,$4::jsonb) as v',
          [ownerPhone, entry.sku, 'stock', JSON.stringify({action: 'opening', quantity: 24, note: 'Fixture opening stock', user_id: unregistered})]);
        assert.deepEqual(result, {status: 'stock_saved', balance: 24});
        assert.deepEqual((await q(`select current_setting('request.jwt.claim.sub',true) as sub,
          current_setting('request.jwt.claims',true) as claims`)).rows[0], prior);
        await db.exec('commit');
      } catch (error) {
        await db.exec('rollback');
        throw error;
      }
    });
    const after = await product(entry.sku);
    assert.equal(after.hsn, entry.hsn);
    assert.equal(after.stock_qty, 24);
    assert.equal(await value('select count(*)::int as v from public.fixture_stock_audit'), beforeAudit + 1);
    const audit = await value('select to_jsonb(a) as v from public.fixture_stock_audit a where product_id=$1', [entry.id]);
    assert.equal(audit.actor, owner);
    assert.equal(audit.claims.sub, owner);
    assert.equal(audit.claims.role, 'authenticated');
    assert.equal(audit.action, 'opening');
    assert.equal(audit.quantity, 24);
    assert.equal(audit.note, 'Fixture opening stock');
    assert.equal((await draft(entry.sku, 'stock', {action: 'sale', quantity: 1})).status, 'stock_rejected');
    assert.equal(await value('select count(*)::int as v from public.fixture_stock_audit'), beforeAudit + 1);
    assert.equal(await definition(stockDefinitionSignature), stockBefore);
  });

  await check('new order snapshots use canonical catalogue HSN and later listing edits leave old snapshots intact', async () => {
    const known = await seed({hsn: '62064010'});
    const unknown = await seed();
    const supplied = [
      {id: known.id, name: 'Fixture item', quantity: 3, rate_paise: 1000, hsn: '9999'},
      {id: unknown.id, name: 'Unclassified fixture', quantity: 1, rate_paise: 1000, hsn: '6111'},
    ];
    const saved = await service(() => value('insert into public.kgn_orders(items) values($1::jsonb) returning to_jsonb(kgn_orders) as v',
      [JSON.stringify(supplied)]));
    assert.equal(saved.items[0].hsn, '62064010');
    assert.equal(Object.hasOwn(saved.items[1], 'hsn'), false);
    assert.equal((await draft(known.sku, 'edit', listing({hsn: '6111'}))).status, 'edited');
    await service(() => q("update public.kgn_orders set status='packed' where id=$1", [saved.id]));
    assert.deepEqual(await value('select items as v from public.kgn_orders where id=$1', [saved.id]), saved.items);
    const newer = await service(() => value('insert into public.kgn_orders(items) values($1::jsonb) returning items as v',
      [JSON.stringify(supplied)]));
    assert.equal(newer[0].hsn, '6111');
    assert.equal(Object.hasOwn(newer[1], 'hsn'), false);
    assert.equal(await definition(snapshotDefinitionSignature), snapshotBefore);
  });
} catch (error) {
  failed++;
  console.error('FAIL WhatsApp HSN database setup\n' + error.stack);
} finally {
  await db.close();
}

console.log(`${passed} WhatsApp HSN database scenarios passed; ${failed} failed`);
if (failed) process.exitCode = 1;
