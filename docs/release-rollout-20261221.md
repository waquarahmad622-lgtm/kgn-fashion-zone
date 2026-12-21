# KGN release rollout — 21 December 2026

## Scope

Continue the combined review branch from `65b0b87be6e6ba51fcba1e28b51253824c482b5d`, preserving the WhatsApp receipt migration `f3974fdfa1bc63f91ad5289b884cde4f6d64d3a4`. The owner explicitly authorized applying the reviewed updates live. Android APK/AAB builds, real payments, fabricated orders and test/customer message sends are outside this verification.

The combined release includes the composition Bill of Supply renderer, order-number bill series, versioned private signature/stamp handling, HSN presets/custom/component entry, optional size inventory, shared app/WhatsApp stock and catalogue reads, public rate-free covers, approval-gated rates, direct registration entry and the nested catalogue actions. Missing factual billing or stock data remains explicit; the release does not invent it.

## Gates completed

| Gate | Evidence | Result |
|---|---|---|
| PostgreSQL 17.6 migration and transaction checks | [Actions 50734475156](https://github.com/waquarahmad622-lgtm/kgn-fashion-zone/actions/runs/50734475156), source `acc69f90d7ba9be6d004761d4c4afb3a3ed7c761` | 37 assertions, including real concurrent sessions, rollback, oversell protection, idempotent dispatch and preservation of old order/tracking/bill data |
| Chrome receipt and print checks | [Actions 50736028220](https://github.com/waquarahmad622-lgtm/kgn-fashion-zone/actions/runs/50736028220), source `32c4b449eafa9b8823c396321b547a7d86a0572a` | 14 checks; desktop, 390px mobile and one-page A4; zero unexpected requests or browser errors |
| Gallery and registration | [Actions 50736723455](https://github.com/waquarahmad622-lgtm/kgn-fashion-zone/actions/runs/50736723455), source `a74c1c78735d31d5986252cbc538b6c7855fd510` | 15 HTTP-route and 25 media-send fixture checks, gallery/privacy/menu guards and registration-link checks |

The browser fixtures use synthetic transparent marks and synthetic billing/payment data. Their rendering does not claim a new production bill or payment. The four browser images were separately visually inspected after the automated run.

The first browser CI attempt failed on an unrelated package-feed refresh. Removing the unnecessary global refresh fixed that environment issue without disabling certificate or package-signature checks.

## Production prerequisites applied

- HSN components migration: `kgn_product_hsn_parts`, tracked version `20261221052639`.
- Optional size inventory migration: `kgn_size_inventory`, tracked version `20261221052656`.
- Existing migration history was not replayed or reset. The old branch failure entry is historical metadata; it is not evidence that the currently healthy project rejected these changes.
- Product wording was corrected using compare-and-set updates; protected prices, stock, product identifiers and supplier size labels were retained.
- Read-only postflight confirmed required RPCs, constraints, RLS and grants, preserved order/tracking records, no duplicate receipt groups and no invented size allocations.
- `kgn-chat-checkout` version **18** is active. All seven deployed source files match source commit `a74c1c78735d31d5986252cbc538b6c7855fd510`. Existing custom-key/trusted-sender authentication and `verify_jwt: false` were preserved.
- `kgn-order-whatsapp-dispatch` version 6 already matched this release byte-for-byte and was not redeployed.

## Botbiz changes saved and checked

The working automation route is `/automation` (singular). The old `/automations` URL produced the reported 404; the authenticated editor is now accessible.

- Imported and activated **KGN | सैंपल और कैटलॉग फोटो** (`da8ad914-9f0d-4c13-b370-0ca06b12b081`): 14 action nodes, 18 edges, existing custom fields only. It uses the tested `gallery_send` action and an internal keyword; normal customer entry is through the existing catalogue route.
- Exported the saved flow and compared every edge, condition handle and reply-button route with the reviewed graph. The structures match.
- Existing catalogue flow (`f1832ece-f2bc-4ea4-8a43-b03a6591cbf5`) retains its keywords and now switches directly to the photo helper.
- Main menu (`61b864f9-9fcd-4a1f-b1a6-fa3a04f22a49`) now has eight options. Only the standalone rates option and its unused switch were removed. Catalogue selection routes to the catalogue flow. Other routing remains in place.
- Approved catalogue actions are ordered **थोक रेट और पैक**, then **WhatsApp पर ऑर्डर**. A third next-page button appears when needed. Guests receive a registration CTA and, where applicable, a next-page button, without prices.
- Each page sends up to four public product covers. Another page requires a customer reply-button press; every page rechecks approval. There is no automatic loop or retry.
- The temporary schema-example flow remains inactive; it is not connected to the menu.

Private before/after exports are kept outside the public repository because they contain existing integration headers. No export containing credentials is committed here.

An automatic approval check initially rejected import before its backend prerequisite was live. The backend was then deployed and verified, the import was created inactive, its saved graph was inspected, and only then was it activated and connected.

## Existing receipt delivery evidence

Read-only Botbiz history and Team Inbox inspection found the existing customer receipt and corresponding store notification marked **Read**. Earlier `missing_phone_mapping` history predates those successful runs. No historical receipt was resent to backfill a provider reference. This supports the observed historical messages only, not every future delivery or the actual parameter inside a generic button preview.

## Publication and practical limits

The repository uses managed GitHub Pages on `main`. Verify its deployment run against the actual merge SHA. The service-worker release marker is `kgn-cloud-v63-registration-link`; all 41 referenced precache assets exist in this source tree. No Android workflow trigger path changed.

Issued bills still require accurate product HSN information, customer billing details and the configured signer version. Unknown per-size quantities remain unknown. These are business-data requirements, not fields to fill with assumed tax status or fabricated quantities.

The Botbiz HTTP node exposes no reviewed timeout/retry setting. Four near-timeout photo requests can approach 28 seconds plus database checks. An uncertain or partial response suppresses successful actions and is not retried automatically. Provider acceptance alone is not recipient delivery. A real handset catalogue/order interaction has not been performed as a verification send in this rollout.

The Excel sheet in the earlier shared chat was not imported as part of this release; no spreadsheet data is claimed as processed without reading the actual file.
