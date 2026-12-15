# Meditrue ERP — Supabase migration foundation

**Status: staging backend work in progress. Not a live app and not approved for live billing.**

## Architecture decision
The target backend is Supabase (PostgreSQL + Auth + Row Level Security). It is intended to support the same private business data from mobile and desktop. The previous Firebase beta is retained unchanged; this branch does not point to or alter the existing Firebase project.

## What is included here
- `supabase/migrations/202612150001_initial_schema.sql`: normalized PostgreSQL tables for products, private product costs, customers, suppliers, batches, purchases, invoices, invoice items, receipts, receipt allocations, stock ledger, company settings and expenses.
- `supabase/migrations/202612150002_transactional_rpcs.sql`: atomic database functions for purchase inward, FEFO billed/free stock allocation during invoice posting, invoice number sequencing, and FIFO receipt allocation.
- Row Level Security on business tables. Direct table access requires an active administrator profile.
- Profiles cannot be created or promoted by a browser client. The first administrator must be provisioned by the project owner through the Supabase SQL editor after creating the Auth user.
- `v2/supabase-config.example.js`: browser configuration template. Only the publishable/anon key belongs in browser code. Never expose the service-role key.
- Local credential files are excluded by `.gitignore`.

## Important: app connection is not finished
The current `v2/app.js` still uses Firebase SDK calls. The Supabase schema and RPCs are backend work, **not a completed Firebase-to-Supabase application migration**. Do not configure this branch as a production app and do not enter live business data.

## Supabase staging setup
1. Use a new, empty Supabase staging project. Do not run these migrations against Firebase or any existing production database.
2. Run `202612150001_initial_schema.sql` first, then `202612150002_transactional_rpcs.sql`, in that order.
3. In Supabase Authentication, create the owner's email/password user.
4. Copy that user's Auth UUID. In SQL Editor, activate only that user:
   ```sql
   insert into public.profiles (user_id, role, active)
   values ('PASTE_OWNER_AUTH_UUID_HERE', 'admin', true);
   ```
5. Copy `v2/supabase-config.example.js` to `v2/supabase-config.js` and enter the project URL and publishable/anon key. Never use the service-role key in the browser.
6. Keep the existing Firebase project unchanged until the Supabase app migration, data migration and reconciliation have been fully tested.

## RPC contract (staging only)
- `post_purchase(p_payload)`: JSON object with `supplier_name`, `supplier_invoice`, `purchase_date`, optional `supplier_id` and `notes`, and an `items` array. Each item requires `product_id`, `batch_no`, `expiry_month` (date), `billed_qty`, `free_qty` and `purchase_rate`.
- `post_invoice(p_payload)`: JSON object with `customer_id`, `invoice_date`, optional `place_of_supply`, and an `items` array. Each item requires `product_id`, billed `qty`, optional `free_qty`, `rate` and optional `discount_pct`. It rejects insufficient or expired stock and consumes earliest-expiry stock first.
- `post_receipt(p_payload)`: JSON object with `customer_id`, `receipt_date`, positive `amount`, `mode` and optional `reference_note`. It allocates against oldest outstanding posted invoices; excess remains unallocated credit.

These functions require an authenticated user whose `profiles` row is active and has role `admin`. Calls are atomic: an error rolls back the entire posting operation.

## Validation still required before use
- Apply both migrations to a disposable staging project and verify they complete without SQL errors.
- Test unauthenticated, authenticated-but-inactive and active-admin access; only the active admin should post.
- Test purchase inward, duplicate physical batch on separate purchase invoices, FEFO across multiple expiries, expired/insufficient stock rejection, scheme/free quantity costing, concurrent invoice attempts, invoice number sequencing across financial years, FIFO receipt allocation and excess unallocated credit.
- Reconcile stock ledger quantities against batch balances and invoice totals against item rows.
- Add sales returns, invoice cancellation/reversal, credit notes, receipt reversal and audit controls before production.
- Replace Firebase Auth/Firestore calls in the UI with Supabase Auth/PostgREST/RPC calls.
- Build opening-stock import with batch-level reconciliation and backups.
- Complete supplier ledger, GST-compliant invoice/PDF and exports, expenses, and requested party/product/month/scheme/trend reports.
- Verify tax treatment and invoice calculations with the accountant; complete Android/desktop user acceptance testing.

**No production database has been created or changed by this repository update. The existing Firebase project and its data remain untouched.**
