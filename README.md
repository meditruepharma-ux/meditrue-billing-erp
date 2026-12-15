# Meditrue ERP — Supabase migration foundation

**Status: migration foundation only. Not a live app and not approved for live billing.**

## Architecture decision
The target backend is Supabase (PostgreSQL + Auth + Row Level Security). It is intended to support the same private business data from mobile and desktop. The previous Firebase beta is retained unchanged for reference; this branch does not point to or alter the existing Firebase project.

## What is included here
- `supabase/migrations/202612150001_initial_schema.sql`: normalized PostgreSQL tables for products, private product costs, customers, suppliers, batches, purchases, invoices, invoice items, receipts, receipt allocations, stock ledger, company settings and expenses.
- Row Level Security enabled on all business tables. Reads and writes require an active administrator profile.
- Profiles cannot be created or promoted by a browser client. The first administrator must be provisioned by the project owner through the Supabase SQL editor after creating the Auth user.
- `v2/supabase-config.example.js`: browser configuration template. Only the publishable/anon key belongs in browser code. Never expose the service-role key.
- Local credential files are excluded by `.gitignore`.

## Important: app connection is not finished
The current `v2/app.js` still uses Firebase SDK calls. The Supabase schema and config template are a backend foundation, **not a completed Firebase-to-Supabase application migration**. Do not configure this branch as a production app and do not enter live business data.

## Supabase staging setup
1. Create a new Supabase project under the business owner's account.
2. Open SQL Editor and run `supabase/migrations/202612150001_initial_schema.sql` in that new empty project only.
3. In Authentication, create the owner's email/password user.
4. Copy that user's Auth UUID. In SQL Editor, activate that one user:
   ```sql
   insert into public.profiles (user_id, role, active)
   values ('PASTE_OWNER_AUTH_UUID_HERE', 'admin', true);
   ```
5. Copy `v2/supabase-config.example.js` to `v2/supabase-config.js` and enter the project URL and publishable/anon key. Never use the service-role key in the browser.
6. Keep the existing Firebase project unchanged until the Supabase app migration, data migration and reconciliation have been fully tested.

## Release blockers
- Replace Firebase Auth/Firestore calls in the UI with Supabase Auth/PostgREST/RPC calls.
- Implement database-side transactional purchase inward, FEFO invoice posting, invoice sequence allocation, receipt allocation, returns and reversals.
- Add automated SQL/RLS tests and end-to-end Android/desktop tests against staging.
- Build opening-stock import with batch-level reconciliation and backups.
- Complete supplier ledger, GST-compliant invoice/PDF and exports, expenses, and requested party/product/month/scheme/trend reports.
- Verify calculations with the accountant and complete user acceptance testing.

**No production database has been created or changed by this repository update. The existing Firebase project and its data remain untouched.**
