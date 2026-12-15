import { readFile } from "node:fs/promises";
import { beforeAll, afterAll, beforeEach, describe, it } from "vitest";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc } from "firebase/firestore";

let testEnv;
beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "demo-meditrue-erp",
    firestore: { rules: await readFile("firestore.rules", "utf8") }
  });
});
afterAll(async () => { await testEnv.cleanup(); });
beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), "user_roles/owner"), { role: "admin", active: true });
  });
});

describe("Firestore access control", () => {
  it("denies operational data to signed-out users", async () => {
    await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), "invoices/sample")));
  });
  it("denies operational data to signed-in non-admins", async () => {
    const db = testEnv.authenticatedContext("staff").firestore();
    await assertFails(getDoc(doc(db, "invoices/sample")));
    await assertFails(setDoc(doc(db, "products/new"), { name: "Test" }));
  });
  it("allows an active admin to use operational collections", async () => {
    const db = testEnv.authenticatedContext("owner").firestore();
    await assertSucceeds(setDoc(doc(db, "products/p1"), { name: "Test" }));
    await assertSucceeds(getDoc(doc(db, "products/p1")));
    await assertSucceeds(setDoc(doc(db, "invoices/i1"), { invoiceNo: "TEST-1" }));
  });
  it("does not allow a user to grant itself an admin role", async () => {
    const db = testEnv.authenticatedContext("attacker").firestore();
    await assertFails(setDoc(doc(db, "user_roles/attacker"), { role: "admin", active: true }));
  });
  it("allows public catalogue reads but blocks unauthorised writes", async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(getDoc(doc(db, "public_catalog/p1")));
    await assertFails(setDoc(doc(db, "public_catalog/p1"), { name: "Public product" }));
  });
});
