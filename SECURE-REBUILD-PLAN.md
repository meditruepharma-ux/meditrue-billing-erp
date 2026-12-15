# Meditrue ERP — Secure Rebuild Plan

## Status
Not launch-ready. This branch contains a development beta and security foundation only. It is not deployed. The live Firebase project, live rules, and main branch have not been changed.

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

## Beta implementation added in this branch
A separate mobile-first prototype is available under `v2/`:
- Email/password sign-in and active-admin role check.
- The beta requires a local, ignored Firebase configuration file; no production Firebase project is hardcoded into the beta.
- Product master with private purchase-cost collection.
- Customer master.
- Purchase inward that creates a separate batch, purchase record and stock-ledger entry in one Firestore transaction with a fresh stock read.
- Seller business-profile settings for the invoice preview.
- Batch-wise stock screen with expiry visibility.
- Sales invoice workflow with atomic transaction, financial-year invoice sequence, earliest-expiry-first batch allocation, stock deduction, tax split and batch-cost gross-profit capture.
- Receipts with FIFO allocation to open invoices (new receipts), plus a party outstanding view.
- Escaped rendering for user-entered values.
- Invoice print preview with an explicit NOT A VALID TAX INVOICE warning until seller details and statutory fields are configured.
- Product editing no longer requires re-entering an unchanged private cost.
- Expired/invalid-expiry batches are blocked from inward and excluded from sales allocation.
- Added GitHub Actions checks for JavaScript syntax and Firestore rules emulator tests.

## Remaining before any real use
- No Firebase rules have been deployed and no admin role has been provisioned.
- No database has been deleted or modified; no production app has been replaced.
- Public order intake is not implemented in v2. Existing public order flow is incompatible with these proposed rules and must not be enabled by deploying the rules as-is.
- Opening stock migration and reconciliation from the old data model is not implemented. Batch-wise purchase inward exists, but it is not a controlled opening-stock migration tool.
- A production-compliant tax invoice template/PDF with verified seller details, invoice terms and statutory particulars; WhatsApp sharing; invoice correction/credit notes; sales returns; supplier ledger; full GST export; monthly/product/party trend reports; and expense/break-even reports remain to be built.
- Need test Firebase rules in Emulator / Rules Playground, JavaScript in browsers, transaction concurrency, invoice calculations, batch allocation, mobile layouts and backup/restore in a separate staging Firebase project.
- Need create the first admin Auth user and provision its role through a trusted owner process before login can work.
- Keep this as a test-only beta until all checks pass.


## Release decision — 15 December 2026
**NO-GO for live launch.** GitHub Actions completed successfully on commit b668f703648e852b321602de82dc1429de504e33, including JavaScript syntax and Firestore Emulator security-rule tests. On the current later code snapshot, JavaScript syntax has passed again; the latest repeated rules-test job is still running. The Firestore rules file has not changed since the successful emulator test. The beta has not been run end-to-end against a staging Firebase project. Do not deploy these rules or enter real transactions yet.

### Mandatory launch blockers
1. Run and pass the GitHub Actions checks and Firestore rules emulator tests.
2. Create a separate staging Firebase project; test login, admin denial, product/customer CRUD, purchase inward, FEFO invoice, partial payment, receipts and concurrent billing.
3. Export and independently verify a backup of any existing Firestore data. Build and reconcile opening stock by product, batch, expiry and cost before billing.
4. Implement invoice print/PDF with legally reviewed invoice fields and numbering, credit notes/returns, receipt allocation, supplier balances and audit/reversal workflows.
5. Complete GST validation/export and the requested Meditrue party/product/month/scheme/trend reports. Confirm GST treatment, HSN and state/place-of-supply logic with the accountant.
6. Add data export/restore and operational backup procedures; test restore, not just backup creation.
7. Resolve public order intake: the current public order UI must not be enabled with the proposed admin-only rules.
8. Provision the owner account securely, verify MFA/password recovery and test access from the actual Android device.
9. Review the public repository for business identifiers and remove unnecessary sensitive configuration before launch.
10. Obtain owner approval after staging acceptance. Only then plan production rules deployment and hosting.

### Known functional limitations
- Existing legacy stock is not migrated into batch records; invoices will fail until opening stock is imported and reconciled.
- Reports are currently limited to a monthly sales/product gross-profit summary and party-level billed/received totals.
- Newly entered manual receipts are allocated FIFO to open invoices; older unallocated receipts still need reconciliation. The outstanding figure remains a party-level aggregate.
- No invoice PDF/print, sales return, credit note, invoice cancellation/reversal, supplier ledger, expenses, stock adjustment approval, full GST export or audit history.
- The prototype is not a validated GST invoicing system and must not be used as a tax-compliant invoice generator without professional review.
