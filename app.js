import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, doc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, serverTimestamp, query, orderBy
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyANx5rnN4Wz38oswCOC-HbQH_7UnvC0vzE",
  authDomain: "meditrue-erp.firebaseapp.com",
  projectId: "meditrue-erp",
  storageBucket: "meditrue-erp.firebasestorage.app",
  messagingSenderId: "102859430763",
  appId: "1:102859430763:web:1df31b70b926c78585ca2e",
  measurementId: "G-77KLN58Q5Y"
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
let privateCostsCache = {}; // Key: productId -> { purchaseCost, minSellPrice }
let customerRatesCache = {};
let cartQty = {};
let activeBillDraft = { orderId: null, items: [] };

function normalizeFirmKey(firmName) {
  return (firmName || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
}

function getCustomerRateHistory(firmName, productId) {
  const key = `${normalizeFirmKey(firmName)}__${productId}`;
  return customerRatesCache[key] || null;
}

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
          <div class="muted">${p.pack} • MRP ₹${Number(p.mrp).toFixed(2)} • Standard Rate ₹${Number(p.pts).toFixed(2)}</div>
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

  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(btn.dataset.tab).classList.add("active");
    });
  });

  async function loadAdminData() {
    const prodSnap = await getDocs(collection(db, "products"));
    const costSnap = await getDocs(collection(db, "product_costs"));
    privateCostsCache = {};
    costSnap.forEach(d => {
      privateCostsCache[d.id] = {
        purchaseCost: Number(d.data().purchaseCost || 0),
        minSellPrice: Number(d.data().minSellPrice || 0)
      };
    });

    try {
      const ratesSnap = await getDocs(collection(db, "customer_rates"));
      customerRatesCache = {};
      ratesSnap.forEach(d => { customerRatesCache[d.id] = d.data(); });
    } catch (e) {
      console.warn("customer_rates not readable yet.", e);
    }

    catalogCache = prodSnap.docs.map(d => ({
      id: d.id,
      ...d.data(),
      purchaseCost: privateCostsCache[d.id]?.purchaseCost ?? 0,
      minSellPrice: privateCostsCache[d.id]?.minSellPrice ?? 0
    }));
    renderCostSheetTable();
    populateBillBrandSelect();
    await loadOrders();
    await loadInvoices();
  }

  function populateBillBrandSelect() {
    const sel = document.getElementById("billBrandSelect");
    if (!sel) return;
    sel.innerHTML = catalogCache.map(p =>
      `<option value="${p.id}">${p.name} (${p.pack}) — Std ₹${Number(p.pts).toFixed(2)}</option>`
    ).join("");
  }

  function renderCostSheetTable() {
    const tbody = document.getElementById("costSheetTableBody");
    if (!tbody) return;
    if (!catalogCache.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="muted">No brands added yet. Add your first brand above.</td></tr>`;
      return;
    }
    tbody.innerHTML = catalogCache.map(p => {
      const cost = Number(p.purchaseCost || 0);
      const minSell = Number(p.minSellPrice || 0);
      const minProfit = minSell - cost;
      return `
        <tr>
          <td><strong>${p.name}</strong><br><small class="muted">${p.pack}</small></td>
          <td class="num" style="color:#b91c1c; font-weight:600;">₹${cost.toFixed(2)}</td>
          <td class="num" style="color:#0f766e; font-weight:700;">₹${minSell.toFixed(2)}<br><small style="font-weight:400;">(+₹${minProfit.toFixed(2)})</small></td>
          <td class="num">₹${Number(p.pts).toFixed(2)}</td>
          <td class="num">₹${Number(p.mrp).toFixed(2)}</td>
          <td style="white-space:nowrap;">
            <button class="btn-secondary" style="padding:0.25rem 0.45rem; font-size:0.75rem;" onclick="editBrand('${p.id}')">Edit</button>
            <button class="btn-danger" style="padding:0.25rem 0.45rem; font-size:0.75rem;" onclick="deleteBrand('${p.id}')">Del</button>
          </td>
        </tr>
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
      minSellPrice: Number(document.getElementById("prodMinSell").value),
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
    document.getElementById("prodMinSell").value = p.minSellPrice || 0;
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
            <div style="font-weight:600; margin-top:4px;">Est. Total: ₹${Number(o.grandTotal).toFixed(2)} (${o.items.length} items)</div>
          </div>
          <button class="btn-primary" onclick='openOrderInBillEditor(${JSON.stringify(o).replace(/'/g, "&#39;")})'>Set Rate &amp; Bill</button>
        </div>
      </div>
    `).join("");
  }

  document.getElementById("refreshOrdersBtn").addEventListener("click", loadOrders);

  document.getElementById("billFirm")?.addEventListener("input", () => {
    const firmName = document.getElementById("billFirm").value;
    activeBillDraft.items.forEach(item => {
      const hist = getCustomerRateHistory(firmName, item.productId);
      if (hist) {
        item.customRate = Number(hist.rate);
      }
    });
    renderBillItemsEditor();
  });

  window.openOrderInBillEditor = (order) => {
    activeBillDraft = {
      orderId: order.id || null,
      items: order.items.map(it => {
        const hist = getCustomerRateHistory(order.firm, it.productId);
        return {
          productId: it.productId,
          name: it.name,
          pack: it.pack,
          hsn: it.hsn || "30049099",
          qty: Number(it.qty),
          mrp: Number(it.mrp),
          stdPts: Number(it.pts),
          customRate: hist ? Number(hist.rate) : Number(it.pts),
          gstRate: Number(it.gstRate),
          batch: it.batch || ""
        };
      })
    };
    document.getElementById("billFirm").value = order.firm || "";
    document.getElementById("billPhone").value = order.phone || "";
    document.getElementById("billGstin").value = order.gstin || "";
    document.getElementById("billState").value = order.stateCode || "27";
    document.getElementById("billAddress").value = order.address || "";
    renderBillItemsEditor();
    document.querySelector('[data-tab="tab-billing"]').click();
  };

  document.getElementById("newManualBillBtn").addEventListener("click", () => {
    activeBillDraft = { orderId: null, items: [] };
    document.getElementById("billFirm").value = "";
    document.getElementById("billPhone").value = "";
    document.getElementById("billGstin").value = "";
    document.getElementById("billState").value = "27";
    document.getElementById("billAddress").value = "";
    renderBillItemsEditor();
  });

  document.getElementById("addBillItemBtn").addEventListener("click", () => {
    const prodId = document.getElementById("billBrandSelect").value;
    const p = catalogCache.find(x => x.id === prodId);
    if (!p) return;

    const firmName = document.getElementById("billFirm").value;
    const hist = getCustomerRateHistory(firmName, p.id);

    activeBillDraft.items.push({
      productId: p.id, name: p.name, pack: p.pack, hsn: p.hsn || "30049099",
      qty: 1, mrp: Number(p.mrp), stdPts: Number(p.pts),
      customRate: hist ? Number(hist.rate) : Number(p.pts),
      gstRate: Number(p.gstRate), batch: p.batch || ""
    });
    renderBillItemsEditor();
  });

  function renderBillItemsEditor() {
    const el = document.getElementById("billItemsEditor");
    const firmName = document.getElementById("billFirm")?.value || "";

    if (!activeBillDraft.items.length) {
      el.innerHTML = `<p class="muted">No items in bill yet. Select a brand above and tap <strong>+ Add</strong>.</p>`;
      return;
    }
    el.innerHTML = activeBillDraft.items.map((item, idx) => {
      const costObj = privateCostsCache[item.productId] || { purchaseCost: 0, minSellPrice: 0 };
      const unitCost = Number(costObj.purchaseCost || 0);
      const minSell = Number(costObj.minSellPrice || 0);
      const unitProfit = item.customRate - unitCost;

      const floorAlert = (minSell > 0 && item.customRate < minSell)
        ? `<div style="background:#fee2e2; color:#991b1b; font-size:0.8rem; font-weight:600; padding:4px 8px; border-radius:5px; margin-top:4px;">
             ⚠️ Below Minimum Sell Price (Floor: ₹${minSell.toFixed(2)})
           </div>`
        : "";

      const hist = getCustomerRateHistory(firmName, item.productId);
      const historyNote = hist
        ? `<div style="background:#fef3c7; color:#92400e; font-size:0.8rem; padding:4px 8px; border-radius:5px; margin-top:4px;">
             History for <strong>${hist.firm}</strong>: Last billed at <strong>₹${Number(hist.rate).toFixed(2)}</strong> on ${hist.date}
           </div>`
        : "";

      return `
        <div class="card" style="background:#f8fafc;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>${item.name} (${item.pack})</strong>
            <button type="button" class="btn-danger" onclick="removeBillItem(${idx})">Remove</button>
          </div>
          <div class="muted">Cost: ₹${unitCost.toFixed(2)} • Min Sell: ₹${minSell.toFixed(2)} • Std PTR: ₹${Number(item.stdPts || item.customRate).toFixed(2)} • Profit/unit: <strong style="color:#0f766e;">₹${unitProfit.toFixed(2)}</strong></div>
          ${floorAlert}
          ${historyNote}
          <div class="form-grid" style="margin-top:6px;">
            <div>
              <label>Quantity</label>
              <input type="number" min="1" value="${item.qty}" onchange="updateBillItem(${idx}, 'qty', this.value)" />
            </div>
            <div>
              <label>Billing Rate for Customer (₹) *</label>
              <input type="number" step="0.01" value="${item.customRate}" onchange="updateBillItem(${idx}, 'customRate', this.value)" />
            </div>
          </div>
        </div>
      `;
    }).join("");
  }

  window.updateBillItem = (idx, field, val) => {
    activeBillDraft.items[idx][field] = Math.max(0, Number(val));
    renderBillItemsEditor();
  };

  window.removeBillItem = (idx) => {
    activeBillDraft.items.splice(idx, 1);
    renderBillItemsEditor();
  };

  document.getElementById("finalizeInvoiceBtn").addEventListener("click", async () => {
    const firm = document.getElementById("billFirm").value.trim();
    const phone = document.getElementById("billPhone").value.trim();
    const gstin = document.getElementById("billGstin").value.trim().toUpperCase();
    const stateCode = document.getElementById("billState").value;
    const address = document.getElementById("billAddress").value.trim();

    if (!firm || !activeBillDraft.items.length) {
      alert("Enter Customer Name and add at least one brand.");
      return;
    }

    const invNo = "MT-" + new Date().getFullYear() + "-" + Math.floor(1000 + Math.random() * 9000);
    const invDate = new Date().toLocaleDateString("en-IN");
    const isInterstate = stateCode !== SELLER_PROFILE.stateCode;

    let taxableTotal = 0, gstTotal = 0, totalCost = 0;
    const rowsHtml = activeBillDraft.items.map((item, idx) => {
      const lineTaxable = item.qty * item.customRate;
      const lineGst = lineTaxable * (item.gstRate / 100);
      const unitCost = Number(privateCostsCache[item.productId]?.purchaseCost || 0);
      taxableTotal += lineTaxable;
      gstTotal += lineGst;
      totalCost += unitCost * item.qty;

      return `
        <tr>
          <td>${idx + 1}</td>
          <td><strong>${item.name}</strong><br><small>${item.pack} ${item.batch ? "| " + item.batch : ""}</small></td>
          <td>${item.hsn}</td>
          <td class="num">${item.qty}</td>
          <td class="num">₹${item.mrp.toFixed(2)}</td>
          <td class="num">₹${item.customRate.toFixed(2)}</td>
          <td class="num">${item.gstRate}%</td>
          <td class="num">₹${lineTaxable.toFixed(2)}</td>
        </tr>
      `;
    }).join("");

    const grandTotal = taxableTotal + gstTotal;
    const netProfit = taxableTotal - totalCost;
    const taxBreakdown = isInterstate
      ? `<p><strong>IGST:</strong> ₹${gstTotal.toFixed(2)}</p>`
      : `<p><strong>CGST:</strong> ₹${(gstTotal / 2).toFixed(2)} &nbsp;|&nbsp; <strong>SGST:</strong> ₹${(gstTotal / 2).toFixed(2)}</p>`;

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
        <strong>Billed To:</strong> ${firm}<br>
        <strong>Address:</strong> ${address || "Pune"} • <strong>Phone:</strong> ${phone || "-"}<br>
        <strong>Buyer GSTIN:</strong> ${gstin || "Unregistered"}
      </div>
      <table class="inv-table">
        <thead>
          <tr><th>#</th><th>Product &amp; Batch</th><th>HSN</th><th class="num">Qty</th><th class="num">MRP</th><th class="num">Rate</th><th class="num">GST</th><th class="num">Taxable</th></tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div style="text-align:right; font-size:0.92rem;">
        <p><strong>Taxable Amount:</strong> ₹${taxableTotal.toFixed(2)}</p>
        ${taxBreakdown}
        <h3 style="margin-top:6px; color:#0f2942;">Grand Total: ₹${grandTotal.toFixed(2)}</h3>
      </div>
    `;

    for (const item of activeBillDraft.items) {
      const rateKey = `${normalizeFirmKey(firm)}__${item.productId}`;
      const rateRecord = {
        firm,
        productId: item.productId,
        productName: item.name,
        rate: Number(item.customRate),
        date: invDate,
        invNo,
        updatedAt: serverTimestamp()
      };
      await setDoc(doc(db, "customer_rates", rateKey), rateRecord);
      customerRatesCache[rateKey] = rateRecord;
    }

    await addDoc(collection(db, "invoices"), {
      invNo, invDate, firm, gstin,
      taxableTotal, gstTotal, grandTotal, netProfit,
      createdAt: serverTimestamp()
    });

    if (activeBillDraft.orderId) {
      await updateDoc(doc(db, "orders", activeBillDraft.orderId), { status: "Invoiced (" + invNo + ")" });
      activeBillDraft.orderId = null;
    }

    await loadOrders();
    await loadInvoices();
    renderBillItemsEditor();
  });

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
          <div class="muted">Billed: ₹${Number(inv.grandTotal).toFixed(2)} • <span style="color:#0f766e; font-weight:600;">Actual Net Profit: ₹${Number(inv.netProfit || 0).toFixed(2)}</span></div>
        </div>
      `;
    }).join("");
  }
}
