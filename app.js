import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, doc, getDocs, getDoc, setDoc, addDoc, updateDoc, deleteDoc, serverTimestamp, query, orderBy
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Replace with your Firebase Web App config from Firebase Console -> Project Settings
const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "meditrue-erp.firebaseapp.com",
  projectId: "meditrue-erp",
  storageBucket: "meditrue-erp.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

const SELLER_PROFILE = {
  name: "MEDITRUE PHARMACEUTICALS",
  address: "218, Bharat Bhawan, Shukrawar Peth, Opp. Vidya Sahakari Bank, Pune - 411002, Maharashtra",
  gstin: "27XXXXX0000X1Z5",
  dlNo: "20B-MH-PU1-XXXXXX / 21B-MH-PU1-XXXXXX",
  stateCode: "27"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const isAdminPage = Boolean(document.getElementById("authGate"));
let catalogCache = [];
let privateCostsCache = {};
let cartQty = {};

// ==========================================
// CUSTOMER ORDER PORTAL (index.html)
// ==========================================
if (!isAdminPage) {
  const listEl = document.getElementById("publicCatalogList");
  const searchEl = document.getElementById("searchCatalog");
  const stateEl = document.getElementById("custState");

  async function loadPublicCatalog() {
    try {
      const snap = await getDocs(collection(db, "products"));
      catalogCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderPublicCatalog();
    } catch (err) {
      listEl.innerHTML = `<p class="error-text">Unable to load products. Check Firebase config &amp; rules.</p>`;
    }
  }

  function renderPublicCatalog() {
    const term = (searchEl?.value || "").toLowerCase();
    const filtered = catalogCache.filter(p => (p.name || "").toLowerCase().includes(term));
    if (!filtered.length) {
      listEl.innerHTML = `<p class="muted">No products available yet.</p>`;
      return;
    }
    listEl.innerHTML = filtered.map(p => `
      <div class="card product-row">
        <div>
          <strong>${p.name}</strong> <span class="badge-gst">${p.gstRate}% GST</span>
          <div class="muted">${p.pack} • MRP ₹${Number(p.mrp).toFixed(2)} • PTS ₹${Number(p.pts).toFixed(2)}</div>
        </div>
        <input type="number" min="0" class="qty-box" data-id="${p.id}" value="${cartQty[p.id] || 0}" />
      </div>
    `).join("");

    listEl.querySelectorAll(".qty-box").forEach(inp => {
      inp.addEventListener("input", () => {
        cartQty[inp.dataset.id] = Math.max(0, parseInt(inp.value || "0", 10));
        recalcOrderSummary();
      });
    });
  }

  function recalcOrderSummary() {
    const isInterstate = stateEl.value !== SELLER_PROFILE.stateCode;
    let taxable = 0, totalGst = 0;

    catalogCache.forEach(p => {
      const q = cartQty[p.id] || 0;
      if (q > 0) {
        const lineTaxable = q * Number(p.pts);
        taxable += lineTaxable;
        totalGst += lineTaxable * (Number(p.gstRate) / 100);
      }
    });

    document.getElementById("sumTaxable").textContent = `₹${taxable.toFixed(2)}`;
    document.getElementById("rowCgst").classList.toggle("hidden", isInterstate);
    document.getElementById("rowSgst").classList.toggle("hidden", isInterstate);
    document.getElementById("rowIgst").classList.toggle("hidden", !isInterstate);

    if (isInterstate) {
      document.getElementById("sumIgst").textContent = `₹${totalGst.toFixed(2)}`;
    } else {
      document.getElementById("sumCgst").textContent = `₹${(totalGst / 2).toFixed(2)}`;
      document.getElementById("sumSgst").textContent = `₹${(totalGst / 2).toFixed(2)}`;
    }
    document.getElementById("sumGrand").textContent = `₹${(taxable + totalGst).toFixed(2)}`;
  }

  searchEl?.addEventListener("input", renderPublicCatalog);
  stateEl?.addEventListener("change", recalcOrderSummary);

  document.getElementById("placeOrderBtn")?.addEventListener("click", async () => {
    const firm = document.getElementById("custFirm").value.trim();
    const phone = document.getElementById("custPhone").value.trim();
    const gstin = document.getElementById("custGstin").value.trim().toUpperCase();
    const address = document.getElementById("custAddress").value.trim();
    const stateCode = stateEl.value;
    const statusEl = document.getElementById("orderStatusMsg");

    if (!firm || !phone || !address) {
      statusEl.textContent = "Please fill Pharmacy Name, Mobile, and Delivery Address.";
      return;
    }

    const items = [];
    let taxable = 0, totalGst = 0;
    catalogCache.forEach(p => {
      const q = cartQty[p.id] || 0;
      if (q > 0) {
        const lineTaxable = q * Number(p.pts);
        const lineGst = lineTaxable * (Number(p.gstRate) / 100);
        taxable += lineTaxable;
        totalGst += lineGst;
        items.push({
          productId: p.id, name: p.name, pack: p.pack, hsn: p.hsn || "30049099",
          qty: q, mrp: Number(p.mrp), pts: Number(p.pts), gstRate: Number(p.gstRate),
          batch: p.batch || "", taxable: lineTaxable, gstAmount: lineGst
        });
      }
    });

    if (!items.length) {
      statusEl.textContent = "Please enter quantity for at least one brand.";
      return;
    }

    statusEl.textContent = "Submitting order...";
    try {
      await addDoc(collection(db, "orders"), {
        firm, phone, gstin, address, stateCode, items,
        taxableTotal: taxable, gstTotal: totalGst, grandTotal: taxable + totalGst,
        status: "Pending", createdAt: serverTimestamp()
      });
      cartQty = {};
      renderPublicCatalog();
      recalcOrderSummary();
      statusEl.textContent = "Order received! Meditrue Pharmaceuticals will dispatch your GST invoice shortly.";
    } catch (e) {
      statusEl.textContent = "Order failed: " + e.message;
    }
  });

  loadPublicCatalog();
}

// ==========================================
// OWNER ADMIN ERP (admin.html)
// ==========================================
if (isAdminPage) {
  const authGate = document.getElementById("authGate");
  const adminApp = document.getElementById("adminApp");
  const authError = document.getElementById("authError");

  document.getElementById("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    authError.textContent = "";
    const email = document.getElementById("adminEmail").value.trim();
    const pass = document.getElementById("adminPassword").value;
    try {
      await signInWithEmailAndPassword(auth, email, pass);
    } catch (err) {
      authError.textContent = "Sign-in failed: " + err.message;
    }
  });

  document.getElementById("logoutBtn").addEventListener("click", () => signOut(auth));

  onAuthStateChanged(auth, async (user) => {
    if (user) {
      authGate.classList.add("hidden");
      adminApp.classList.remove("hidden");
      document.getElementById("adminUserLabel").textContent = user.email;
      await loadAdminData();
    } else {
      authGate.classList.remove("hidden");
      adminApp.classList.add("hidden");
    }
  });

  // Bottom tab switching
  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(btn.dataset.tab).classList.add("active");
    });
  });

  async function loadAdminData() {
    // 1. Public Products + Private Costs (only readable when signed in)
    const prodSnap = await getDocs(collection(db, "products"));
    const costSnap = await getDocs(collection(db, "product_costs"));
    privateCostsCache = {};
    costSnap.forEach(d => { privateCostsCache[d.id] = d.data().purchaseCost; });

    catalogCache = prodSnap.docs.map(d => ({
      id: d.id,
      ...d.data(),
      purchaseCost: privateCostsCache[d.id] ?? 0
    }));
    renderAdminProducts();
    await loadOrders();
    await loadInvoices();
  }

  function renderAdminProducts() {
    const el = document.getElementById("adminProductList");
    if (!catalogCache.length) {
      el.innerHTML = `<p class="muted">No brands added yet. Use the form above to add your first brand.</p>`;
      return;
    }
    el.innerHTML = catalogCache.map(p => {
      const margin = Number(p.pts) - Number(p.purchaseCost || 0);
      const marginPct = p.pts > 0 ? ((margin / p.pts) * 100).toFixed(1) : "0.0";
      return `
        <div class="card">
          <div class="product-row">
            <div>
              <strong>${p.name}</strong> (${p.pack})
              <div class="muted">MRP: ₹${p.mrp} | PTS: ₹${p.pts} | GST: ${p.gstRate}%</div>
              <div style="color:#0f766e; font-size:0.84rem; font-weight:600; margin-top:3px;">
                Private Cost: ₹${Number(p.purchaseCost || 0).toFixed(2)} • Profit: ₹${margin.toFixed(2)} (${marginPct}%)
              </div>
            </div>
            <div>
              <button class="btn-secondary" onclick="editBrand('${p.id}')">Edit</button>
              <button class="btn-danger" onclick="deleteBrand('${p.id}')">Del</button>
            </div>
          </div>
        </div>
      `;
    }).join("");
  }

  document.getElementById("productForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const existingId = document.getElementById("editProductId").value;
    const id = existingId || doc(collection(db, "products")).id;

    const publicPayload = {
      name: document.getElementById("prodName").value.trim(),
      pack: document.getElementById("prodPack").value.trim(),
      hsn: document.getElementById("prodHsn").value.trim(),
      gstRate: Number(document.getElementById("prodGst").value),
      mrp: Number(document.getElementById("prodMrp").value),
      pts: Number(document.getElementById("prodPts").value),
      batch: document.getElementById("prodBatch").value.trim()
    };
    const privatePayload = {
      purchaseCost: Number(document.getElementById("prodCost").value),
      updatedAt: serverTimestamp()
    };

    await setDoc(doc(db, "products", id), publicPayload);
    await setDoc(doc(db, "product_costs", id), privatePayload);

    document.getElementById("productForm").reset();
    document.getElementById("editProductId").value = "";
    await loadAdminData();
  });

  window.editBrand = (id) => {
    const p = catalogCache.find(x => x.id === id);
    if (!p) return;
    document.getElementById("editProductId").value = p.id;
    document.getElementById("prodName").value = p.name;
    document.getElementById("prodPack").value = p.pack;
    document.getElementById("prodHsn").value = p.hsn || "30049099";
    document.getElementById("prodGst").value = p.gstRate;
    document.getElementById("prodMrp").value = p.mrp;
    document.getElementById("prodPts").value = p.pts;
    document.getElementById("prodCost").value = p.purchaseCost || 0;
    document.getElementById("prodBatch").value = p.batch || "";
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  window.deleteBrand = async (id) => {
    if (!confirm("Delete this brand from catalog?")) return;
    await deleteDoc(doc(db, "products", id));
    await deleteDoc(doc(db, "product_costs", id));
    await loadAdminData();
  };

  async function loadOrders() {
    const q = query(collection(db, "orders"), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    const orders = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const el = document.getElementById("ordersList");
    if (!orders.length) {
      el.innerHTML = `<p class="muted">No incoming customer orders yet.</p>`;
      return;
    }
    el.innerHTML = orders.map(o => `
      <div class="card">
        <div class="product-row">
          <div>
            <strong>${o.firm}</strong> <span class="badge-gst">${o.status}</span>
            <div class="muted">${o.phone} • ${o.address} ${o.gstin ? "• GSTIN: " + o.gstin : ""}</div>
            <div style="font-weight:600; margin-top:4px;">Total: ₹${Number(o.grandTotal).toFixed(2)} (${o.items.length} items)</div>
          </div>
          <button class="btn-primary" onclick='generateInvoiceFromOrder(${JSON.stringify(o).replace(/'/g, "&#39;")})'>Generate GST Invoice</button>
        </div>
      </div>
    `).join("");
  }

  document.getElementById("refreshOrdersBtn").addEventListener("click", loadOrders);

  window.generateInvoiceFromOrder = async (order) => {
    const invNo = "MT-" + new Date().getFullYear() + "-" + Math.floor(1000 + Math.random() * 9000);
    const invDate = new Date().toLocaleDateString("en-IN");
    const isInterstate = order.stateCode !== SELLER_PROFILE.stateCode;

    let totalCost = 0;
    const rowsHtml = order.items.map((item, idx) => {
      const unitCost = Number(privateCostsCache[item.productId] || 0);
      totalCost += unitCost * item.qty;
      return `
        <tr>
          <td>${idx + 1}</td>
          <td><strong>${item.name}</strong><br><small>${item.pack} ${item.batch ? "| " + item.batch : ""}</small></td>
          <td>${item.hsn}</td>
          <td class="num">${item.qty}</td>
          <td class="num">₹${Number(item.mrp).toFixed(2)}</td>
          <td class="num">₹${Number(item.pts).toFixed(2)}</td>
          <td class="num">${item.gstRate}%</td>
          <td class="num">₹${Number(item.taxable).toFixed(2)}</td>
        </tr>
      `;
    }).join("");

    const taxBreakdown = isInterstate
      ? `<p><strong>IGST:</strong> ₹${Number(order.gstTotal).toFixed(2)}</p>`
      : `<p><strong>CGST:</strong> ₹${(order.gstTotal / 2).toFixed(2)} &nbsp;|&nbsp; <strong>SGST:</strong> ₹${(order.gstTotal / 2).toFixed(2)}</p>`;

    document.getElementById("invoicePreview").innerHTML = `
      <div class="inv-header">
        <div>
          <h2>${SELLER_PROFILE.name}</h2>
          <p class="muted">${SELLER_PROFILE.address}</p>
          <p style="font-size:0.82rem;"><strong>GSTIN:</strong> ${SELLER_PROFILE.gstin} &nbsp;|&nbsp; <strong>DL No:</strong> ${SELLER_PROFILE.dlNo}</p>
        </div>
        <div style="text-align:right;">
          <h3>TAX INVOICE</h3>
          <p style="font-size:0.85rem;"><strong>Invoice No:</strong> ${invNo}<br><strong>Date:</strong> ${invDate}</p>
        </div>
      </div>
      <div style="margin-bottom:10px; font-size:0.88rem;">
        <strong>Billed To:</strong> ${order.firm}<br>
        <strong>Address:</strong> ${order.address} • <strong>Phone:</strong> ${order.phone}<br>
        <strong>Buyer GSTIN:</strong> ${order.gstin || "Unregistered"}
      </div>
      <table class="inv-table">
        <thead>
          <tr><th>#</th><th>Product &amp; Batch</th><th>HSN</th><th class="num">Qty</th><th class="num">MRP</th><th class="num">PTS</th><th class="num">GST</th><th class="num">Taxable</th></tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div style="text-align:right; font-size:0.92rem;">
        <p><strong>Taxable Amount:</strong> ₹${Number(order.taxableTotal).toFixed(2)}</p>
        ${taxBreakdown}
        <h3 style="margin-top:6px; color:#0f2942;">Grand Total: ₹${Number(order.grandTotal).toFixed(2)}</h3>
      </div>
    `;

    const netProfit = Number(order.taxableTotal) - totalCost;
    await addDoc(collection(db, "invoices"), {
      invNo, invDate, firm: order.firm, gstin: order.gstin || "",
      taxableTotal: order.taxableTotal, gstTotal: order.gstTotal,
      grandTotal: order.grandTotal, netProfit, createdAt: serverTimestamp()
    });
    if (order.id) {
      await updateDoc(doc(db, "orders", order.id), { status: "Invoiced (" + invNo + ")" });
    }
    await loadOrders();
    await loadInvoices();

    document.querySelector('[data-tab="tab-billing"]').click();
  };

  async function loadInvoices() {
    const q = query(collection(db, "invoices"), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    const el = document.getElementById("invoicesList");
    if (snap.empty) {
      el.innerHTML = `<p class="muted">No invoices generated yet.</p>`;
      return;
    }
    el.innerHTML = snap.docs.map(d => {
      const inv = d.data();
      return `
        <div class="card">
          <strong>${inv.invNo}</strong> — ${inv.firm} (${inv.invDate})
          <div class="muted">Billed: ₹${Number(inv.grandTotal).toFixed(2)} • <span style="color:#0f766e; font-weight:600;">Net Profit: ₹${Number(inv.netProfit || 0).toFixed(2)}</span></div>
        </div>
      `;
    }).join("");
  }
}
