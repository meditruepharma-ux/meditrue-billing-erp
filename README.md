# Meditrue ERP — secure rebuild beta

**Status: development beta only. Not approved for live billing or production deployment.**

## Safety first
- This branch does not deploy Firestore rules or modify the existing Firebase project.
- The beta deliberately has no production Firebase configuration.
- Use a brand-new, separate Firebase **staging** project for all testing.
- Never commit `v2/firebase-config.js`; it is ignored by Git.
- Do not enter real customer, patient, financial or stock data in the staging app.

## Local setup
1. Create a separate Firebase staging project.
2. Enable Firebase Authentication → Email/Password.
3. Create a Firestore database in staging.
4. Copy `v2/firebase-config.example.js` to `v2/firebase-config.js`.
5. Replace every placeholder with the staging project's web app configuration.
6. Create a staging Authentication user. Obtain its UID.
7. In the staging Firestore console, create `user_roles/{UID}` with fields `role: "admin"` and `active: true`. Do this only in staging; role writes are denied to the client.
8. Serve the repository over localhost using a static web server and open `v2/index.html`. Do not open the HTML file directly from disk.

## Validate
- Install dependencies with `npm install`.
- Run `npm run test:rules` through the Firestore emulator using `npx firebase emulators:exec --only firestore --project demo-meditrue-erp "npm run test:rules"`.
- GitHub Actions also checks JavaScript syntax and runs Firestore rules emulator tests.

## Current modules
- Email/password administrator sign-in and active-role check.
- Product and customer masters.
- Batch-wise purchase inward (stock increments use a Firestore transaction) and batch stock view.
- FEFO sales allocation and atomic stock deduction.
- Sales invoices with financial-year sequence numbering, tax calculation and batch-cost gross-profit capture.
- Receipt entry with FIFO allocation for newly entered manual receipts.
- Party outstanding and basic monthly/product reports.
- Seller business-profile settings and invoice print preview, visibly marked **NOT A VALID TAX INVOICE** until statutory review is complete.

## Not yet production-ready
Opening stock migration/reconciliation; complete invoice/PDF and statutory fields; returns and credit notes; supplier ledger; full GST reports/exports; requested Meditrue detailed sales and trend reports; expense reporting; audit/reversal workflows; backup/restore validation; full staging end-to-end testing; and accountant review remain outstanding. Public order intake is intentionally disabled by the proposed security rules.

**Do not deploy `firestore.rules` to the existing Firebase project. Do not merge this PR for production until the release checklist is signed off.**
