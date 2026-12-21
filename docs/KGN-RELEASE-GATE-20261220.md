# KGN review candidate — 20 December 2026

This is an unmerged review candidate based on 65b0b87be6e6ba51fcba1e28b51253824c482b5d, including automatic bill, private signer retrieval, HSN part/size classification, shared inventory, and the latest stock response and admin history guards. No private signer images, private customer records, or production credentials are included.

DO NOT run `supabase db push`, publish web assets, or deploy Edge Functions from this branch until staged database and compatibility checks pass. Several historical migration filenames differ from the applied production history; reconcile exact definitions and version IDs before any production migration. The pending size-inventory SQL is a review draft, not an authorized production migration. Keep existing stock quantities and existing order reservations. Actual HSN classification/size allocations, billing profiles, composition compliance, mobile/print checks, and real receipt delivery must be verified. No Android build should run from the review-only test workflow. Existing production `main` must stay unchanged until release checks pass.

The test-only workflow uses synthetic fixture data and no production keys. A successful fixture does not prove hosted-schema compatibility, external Botbiz delivery, or an Android device installation.
