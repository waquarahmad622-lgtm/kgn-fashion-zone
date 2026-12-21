# Database release gate — 21 December 2026

## Scope and evidence

The pending HSN component migration and size inventory migration were compared
against schema-only production metadata from `vmvyubzpuncasirgjptn` on
21 December 2026. The reviewed base was
`0ea93b4867acefd347fc73ce8ba8ada585253f38` on
`codex/kgn-release-review-20261221`.

The captured fixture contains the actual table columns, checks, foreign keys,
relevant RLS policies, function definitions and function privileges. No customer
rows, credentials, stored signature bytes or actual payment events are copied.
The auth identity helper, minimal storage and commerce settings, and external
WhatsApp queue are explicitly local fixtures. Queue calls only insert into a fixture table;
they cannot contact a provider.

The native PostgreSQL 17.6 single-user backend passed **34 assertions** locally.
This includes applying both migrations in a transaction and rolling them back,
then applying them successfully and exercising their resulting functions.
The workspace does not permit a server socket (`Operation not permitted`), so
the local run is actual PostgreSQL transaction evidence but not concurrent
session evidence. The GitHub workflow runs the same fixtures against the
PostgreSQL 17.6 service, adding three assertions with concurrent sessions.

## Behaviours verified locally

- Existing order numbers, tracking hashes, line snapshots and issued scalar
  bill snapshots survive both migrations unchanged.
- Missing HSN keeps the order `confirmed` and records `hsn_required`; missing
  reviewed retailer profile keeps the order `confirmed` and records
  `billing_profile_required`. Neither path silently invents a classification,
  profile, issued bill or payment evidence.
- A component bill uses the existing order number and original commercial
  amount. Historical bills remain immutable; an unpaid bill has no paid marker.
- Allocation preserves aggregate physical stock and existing reservations.
  It rejects mismatched totals, insufficient allocations and stale updates.
- An unknown size remains unknown. Unlisted stock is hidden from retailer
  availability totals. The stock ledger balances after size movements.
- Unpaid online orders cannot pack. Dispatch reduces the correct size once;
  repeating the same dispatch adds no duplicate sale. A legacy aggregate writer
  cannot corrupt a product after size allocation.
- Anonymous allocation, unapproved inventory reads and direct authenticated
  writes to private size counts are denied by the relevant function checks and
  grants. WhatsApp inventory reads stay service-only.

## Concurrent release gate

Run `.github/workflows/kgn-release-database.yml`, or provide a fresh local
PostgreSQL 17 database named `kgn_release_fixture` and run:

```sh
DATABASE_URL=postgresql://fixture_admin:local-fixture-only@127.0.0.1:5432/kgn_release_fixture python3 tests/release-database.py
```

The runner refuses remote hosts or any other database name. The fixture refuses
a nonempty application schema. The second order session must visibly wait on a
database lock, then reject overselling after the first session commits. Another
counted size must still reserve successfully. Success reports **37 assertions**.
No Supabase credentials, provider tokens, Android build or deployment are used.

## Release order

1. Require the PostgreSQL workflow to pass on the exact release commit.
2. Apply `20261220093004_kgn_product_hsn_parts.sql`, then the reviewed
   `pending-migrations/size-inventory.sql` as a tracked Supabase migration.
3. Verify the new columns and service RPCs exist before deploying the dependent
   edge function and app code. The checkout now requires
   `kgn_size_stock_whatsapp`.
4. Do not populate size stock from assumed ages or guessed inventory. Size
   allocation is opt-in and requires a physical count that preserves stock and
   reservations. Do not infer mixed-set HSNs or retailer billing profiles.

At this checkpoint no production mutation or SQL behaviour change was needed
to make the two migrations compatible. The native checks do not verify real
provider delivery, production payment settlement, Botbiz editor state, or an
entire production data migration. Those remain separate release observations.
