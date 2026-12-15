# Meditrue ERP — Secure Rebuild Plan

## Status
Planning and security foundation only. This branch is not deployed. The live Firebase project, live rules, and main branch have not been changed.

## Product goals
Build a mobile-first owner-operated pharmacy/pharma distribution ERP for Meditrue Pharmaceuticals.

### Core modules
1. Owner sign-in and user/role management.
2. Product master with HSN, GST, pack size and selling rates.
3. Batch-wise inventory with expiry, purchase rate and stock ledger.
4. Purchase entry with billed/free quantity, supplier invoice and batch details.
5. Sales invoice with party details, line discounts, GST and invoice numbering.
6. Receipts and customer ledger with invoice allocation and outstanding balance.
7. Sales returns / credit notes and stock reversal.
8. Reports: party-wise, product-wise, monthly, scheme/free quantity, margin, inactive parties, expiry and stock valuation.
9. Audit trail for edits, cancellations and stock adjustments.
10. Backup/export and reconciliation reports.

## Security model
- Firebase Authentication is mandatory for the admin ERP.
- No public client-side writes to operational collections.
- Admin access is controlled by a manually provisioned `user_roles/{uid}` record with `role: "admin"` and `active: true`.
- The client is never allowed to create or modify role assignments.
- The public-facing catalog, if needed, uses a separate `public_catalog` collection containing only approved display fields.
- Public order intake must be moved to a trusted Cloud Function with Firebase App Check, strict input validation, spam/rate controls and server-side writes. Until that exists, public order submission is intentionally denied.
- Do not store purchase cost, margins, customer-specific prices, private contact data or internal stock figures in public catalog documents.

## Important deployment sequence
1. Back up Firestore and export any existing records.
2. Create the first Firebase Auth admin user.
3. Obtain that user's UID and provision `user_roles/{uid}` through the Firebase Console or trusted Admin SDK.
4. Test these rules in the Firestore Emulator / Rules Playground.
5. Update the app so it signs in before accessing admin collections and uses the sanitized catalog / trusted order-intake path.
6. Deploy rules only after the app changes are tested together.

## Data integrity requirements
- Use Firestore transactions or batched writes for invoice + stock + ledger effects.
- Never silently clamp negative stock to zero; reject insufficient stock or require an explicit authorised override.
- Store each purchase batch separately. Do not overwrite old batch/expiry data when a new batch arrives.
- Preserve billed quantity and free quantity separately.
- Keep immutable transaction records; corrections should use reversal/credit-note entries with references.
- Calculate outstanding from a reconciled ledger, not independent unlinked counters.
- Store money in integer paise where practical, or use consistent decimal rounding rules.
- Validate dates, quantities, GST rates, prices and identifiers both in the app and trusted server code.

## Not yet done
- No Firebase rules have been deployed.
- No database has been deleted or modified.
- No production app has been replaced.
- Public order intake has not yet been rebuilt.
- The current app still needs a full functional rebuild and test pass.
