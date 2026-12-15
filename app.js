import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, doc, getDocs, getDoc, setDoc, addDoc, updateDoc, deleteDoc, serverTimestamp, query, orderBy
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
  phone: "8149083490",
  gstin: "27AAYPW0464C2Z8",
  dlNo: "20B-MH-PZ1-557256, 21B-557257",
  upiId: "wani.vijay@okaxis",
  qrImageFile: "MEDITRUE%20SCANNER.jpeg",
  stateCode: "27"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const isAdminPage = Boolean(document.getElementById("authGate"));
let catalogCache = [];
let privateCostsCache = {};
let customerRatesCache = {};
let savedCustomersCache = {};
let invoicesCache = [];
let receiptsCache = [];
let purchasesCache = [];
let partyLedgerMap = {};
let lastPreviewInvoice = null;
let overheadSettings = { rent: 0, salary: 0, field: 0, misc: 0 };
let cartQty = {};
let activeBillDraft = { orderId: null, editingInvoiceId: null, originalItems: [], items: [] };

function normalizeFirmKey(firmName) {
  return (firmName || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
}

function getCustomerRateHistory(firmName, productId) {
  const key = `${normalizeFirmKey(firmName)}__${productId}`;
  return customerRatesCache[key] || null;
}

function daysSince(ms) {
  if (!ms) return null;
  return Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24));
}

function todayIsoDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseIsoDate(isoStr) {
  if (!isoStr || !isoStr.includes("-")) {
    const now = new Date();
    return {
      iso: todayIsoDate(),
      displayDate: now.toLocaleDateString("en-IN"),
      monthKey: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`,
      ms: now.getTime()
    };
  }
  const [y, m, day] = isoStr.split("-").map(Number);
  const dt = new Date(y, m - 1, day, 12, 0, 0);
  return {
    iso: isoStr,
    displayDate: dt.toLocaleDateString("en-IN"),
    monthKey: `${y}-${String(m).padStart(2, "0")}`,
    ms: dt.getTime()
  };
}

// Parse MM/YY or MM/YYYY expiry string into days remaining until end of expiry month
function getExpiryDaysLeft(expStr) {
  if (!expStr) return null;
  const parts = expStr.trim().split(/[\/\-]/);
  if (parts.length !== 2) return null;
  const month = parseInt(parts[0], 10);
  let year = parseInt(parts[1], 10);
  if (isNaN(month) || isNaN(year) || month < 1 || month > 12) return null;
  if (year < 100) year += 2000;
  const expEnd = new Date(year, month, 0, 23, 59, 59); // Last day of expiry month
  return Math.floor((expEnd.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
}

function buildInvoiceWhatsAppUrl(inv) {
  const cleanPhone = (inv.phone || "").replace(/\D/g, "");
  const waPhone = cleanPhone.length === 10 ? "91" + cleanPhone : cleanPhone;
  const lines = (inv.items || []).map(it =>
    `• ${it.name}: ${it.qty}${it.freeQty ? `+${it.freeQty} free` : ""} x ₹${Number(it.customRate).toFixed(2)}`
  ).join("\n");

  const msg = encodeURIComponent(
    `*MEDITRUE PHARMACEUTICALS, PUNE*\n` +
    `GST Tax Invoice: *${inv.invNo}* (${inv.invDate})\n` +
    `Party: *${inv.firm}*\n\n` +
    `${lines}\n\n` +
    `Taxable: ₹${Number(inv.taxableTotal).toFixed(2)}\n` +
    `GST: ₹${Number(inv.gstTotal).toFixed(2)}\n` +
    `*Grand Total: ₹${Number(inv.grandTotal).toFixed(2)}*\n\n` +
    `Pay via UPI / GPay: *${SELLER_PROFILE.upiId}*\n` +
    `Thank you for your business!`
  );
  return waPhone ? `https://wa.me/${waPhone}?text=${msg}` : `https://wa.me/?text=${msg}`;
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
          <strong>${p.name}</strong> <span class="badge-gst">${p.gstRate || 5}% GST</span>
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
        totalGst += lineTaxable * (Number(p.gstRate || 5) / 100);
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
        const gstRate = Number(p.gstRate || 5);
        const lineGst = lineTaxable * (gstRate / 100);
        taxable += lineTaxable;
        totalGst += lineGst;
        items.push({
          productId: p.id, name: p.name, pack: p.pack, hsn: p.hsn || "30049099",
          qty: q, mrp: Number(p.mrp), pts: Number(p.pts), gstRate,
          batch: p.batch || "", expiry: p.expiry || "", taxable: lineTaxable, gstAmount: lineGst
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

  const todayStr = todayIsoDate();
  if (document.getElementById("billDate") && !document.getElementById("billDate").value) {
    document.getElementById("billDate").value = todayStr;
  }
  if (document.getElementById("rcptDate") && !document.getElementById("rcptDate").value) {
    document.getElementById("rcptDate").value = todayStr;
  }
  if (document.getElementById("purDate") && !document.getElementById("purDate").value) {
    document.getElementById("purDate").value = todayStr;
  }
  if (document.getElementById("gstrMonthInput") && !document.getElementById("gstrMonthInput").value) {
    document.getElementById("gstrMonthInput").value = todayStr.slice(0, 7);
  }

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

  function recalcFloorFromTargetMargin() {
    const cost = Number(document.getElementById("prodCost").value || 0);
    const marginPct = Number(document.getElementById("prodTargetMargin").value || 0);
    if (cost > 0 && marginPct > 0 && marginPct < 100) {
      const floor = cost / (1 - marginPct / 100);
      document.getElementById("prodMinSell").value = floor.toFixed(2);
    }
  }
  document.getElementById("prodCost")?.addEventListener("input", recalcFloorFromTargetMargin);
  document.getElementById("prodTargetMargin")?.addEventListener("change", recalcFloorFromTargetMargin);

  function renderExpiryTicker() {
    const tickerEl = document.getElementById("expiryAlertTicker");
    if (!tickerEl) return;
    const alerts = [];
    catalogCache.forEach(p => {
      const stock = Number(p.stockQty || 0);
      if (stock <= 0 || !p.expiry) return;
      const daysLeft = getExpiryDaysLeft(p.expiry);
      if (daysLeft === null) return;
      if (daysLeft < 0) {
        alerts.push(`🚨 EXPIRED: ${p.name} [Batch ${p.batch || "-"}] Exp ${p.expiry} (Stock: ${stock})`);
      } else if (daysLeft <= 90) {
        alerts.push(`⚠️ NEAR EXPIRY (${daysLeft}d): ${p.name} [Batch ${p.batch || "-"}] Exp ${p.expiry} (Stock: ${stock})`);
      }
    });

    if (!alerts.length) {
      tickerEl.classList.add("hidden");
      tickerEl.textContent = "";
      return;
    }
    tickerEl.classList.remove("hidden");
    tickerEl.textContent = alerts.join("   |   ");
  }

  function computePartyLedgers() {
    partyLedgerMap = {};
    Object.entries(savedCustomersCache).forEach(([key, c]) => {
      partyLedgerMap[key] = {
        key,
        firm: c.firm,
        phone: c.phone || "",
        gstin: c.gstin || "",
        address: c.address || "",
        count: 0,
        billed: 0,
        paid: 0,
        balance: 0,
        lastDate: "-",
        lastMs: 0
      };
    });

    invoicesCache.forEach(inv => {
      const key = normalizeFirmKey(inv.firm);
      if (!key) return;
      if (!partyLedgerMap[key]) {
        partyLedgerMap[key] = {
          key, firm: inv.firm, phone: inv.phone || "", gstin: inv.gstin || "", address: inv.address || "",
          count: 0, billed: 0, paid: 0, balance: 0, lastDate: inv.invDate, lastMs: inv.createdMs || 0
        };
      }
      partyLedgerMap[key].count += 1;
      partyLedgerMap[key].billed += Number(inv.grandTotal || 0);
      if ((inv.createdMs || 0) >= partyLedgerMap[key].lastMs) {
        partyLedgerMap[key].lastMs = inv.createdMs || 0;
        partyLedgerMap[key].lastDate = inv.invDate;
      }
    });

    receiptsCache.forEach(r => {
      const key = normalizeFirmKey(r.firm);
      if (!key) return;
      if (!partyLedgerMap[key]) {
        partyLedgerMap[key] = {
          key, firm: r.firm, phone: "", gstin: "", address: "",
          count: 0, billed: 0, paid: 0, balance: 0, lastDate: r.rcptDate || "-", lastMs: r.createdMs || 0
        };
      }
      partyLedgerMap[key].paid += Number(r.amount || 0);
    });

    Object.values(partyLedgerMap).forEach(p => {
      p.balance = Number((p.billed - p.paid).toFixed(2));
    });
  }

  function updatePartyLiveBalanceBadge(firmName) {
    const badge = document.getElementById("partyLiveBalanceBadge");
    if (!badge) return;
    const key = normalizeFirmKey(firmName);
    const entry = partyLedgerMap[key];
    if (!entry) {
      badge.style.background = "#e2e8f0";
      badge.style.color = "#334155";
      badge.textContent = "Cur Bal: ₹0.00";
      return;
    }
    if (entry.balance > 0.01) {
      badge.style.background = "#fee2e2";
      badge.style.color = "#991b1b";
      badge.textContent = `Cur Bal: ₹${entry.balance.toFixed(2)} Dr`;
    } else if (entry.balance < -0.01) {
      badge.style.background = "#dcfce7";
      badge.style.color = "#166534";
      badge.textContent = `Cur Bal: ₹${Math.abs(entry.balance).toFixed(2)} Cr`;
    } else {
      badge.style.background = "#dcfce7";
      badge.style.color = "#166534";
      badge.textContent = "Cur Bal: ₹0.00 (Settled)";
    }
  }

  function populateSavedPartiesSelect() {
    const sel = document.getElementById("savedPartySelect");
    const rcptSel = document.getElementById("rcptPartySelect");
    const list = Object.values(savedCustomersCache).sort((a, b) => (a.firm || "").localeCompare(b.firm || ""));

    if (sel) {
      sel.innerHTML = `<option value="">-- New Customer / Type Below (${list.length} Saved) --</option>` +
        list.map(c => {
          const key = normalizeFirmKey(c.firm);
          const bal = partyLedgerMap[key]?.balance || 0;
          const balTag = bal > 0.01 ? ` [Bal: ₹${bal.toFixed(0)} Dr]` : "";
          const area = c.address ? ` (${c.address})` : "";
          return `<option value="${key}">${c.firm}${area}${balTag}</option>`;
        }).join("");
    }

    if (rcptSel) {
      rcptSel.innerHTML = `<option value="">-- Choose Pharmacy / Party --</option>` +
        list.map(c => {
          const key = normalizeFirmKey(c.firm);
          const bal = partyLedgerMap[key]?.balance || 0;
          return `<option value="${key}">${c.firm} — Cur Bal: ₹${bal.toFixed(2)} Dr</option>`;
        }).join("");
    }
  }

  document.getElementById("savedPartySelect")?.addEventListener("change", (e) => {
    const key = e.target.value;
    if (!key || !savedCustomersCache[key]) {
      updatePartyLiveBalanceBadge("");
      return;
    }
    const c = savedCustomersCache[key];
    document.getElementById("billFirm").value = c.firm || "";
    document.getElementById("billPhone").value = c.phone || "";
    document.getElementById("billGstin").value = c.gstin || "";
    document.getElementById("billState").value = c.stateCode || "27";
    document.getElementById("billAddress").value = c.address || "";
    updatePartyLiveBalanceBadge(c.firm);

    activeBillDraft.items.forEach(item => {
      const hist = getCustomerRateHistory(c.firm, item.productId);
      if (hist) {
        item.customRate = Number(hist.rate);
        item.discPct = Number(hist.discPct || 0);
      }
    });
    renderBillItemsEditor();
  });

  function setEditingBanner(invNo) {
    const banner = document.getElementById("editingInvoiceBanner");
    const btn = document.getElementById("finalizeInvoiceBtn");
    if (invNo) {
      banner.textContent = `✏️ Editing Existing Invoice: ${invNo} — Change date, items, discounts, or rates and click Update below.`;
      banner.classList.remove("hidden");
      btn.textContent = `Update & Save Invoice (${invNo})`;
    } else {
      banner.classList.add("hidden");
      btn.textContent = "Generate & Save GST Invoice";
    }
  }

  document.getElementById("shareCurrentInvoiceWaBtn")?.addEventListener("click", () => {
    if (!lastPreviewInvoice) {
      alert("Generate or open an invoice first so it can be shared on WhatsApp.");
      return;
    }
    window.open(buildInvoiceWhatsAppUrl(lastPreviewInvoice), "_blank");
  });

  function renderInvoicePreviewHtml(data) {
    lastPreviewInvoice = data;
    const isInterstate = data.stateCode !== SELLER_PROFILE.stateCode;
    const rowsHtml = (data.items || []).map((item, idx) => {
      const paidQty = Number(item.qty || 0);
      const freeQty = Number(item.freeQty || 0);
      const discPct = Number(item.discPct || 0);
      const grossLine = paidQty * Number(item.customRate);
      const lineTaxable = grossLine * (1 - discPct / 100);
      return `
        <tr>
          <td>${idx + 1}</td>
          <td><strong>${item.name}</strong><br><small>${item.pack}</small></td>
          <td>${item.batch || "-"}</td>
          <td>${item.expiry || "-"}</td>
          <td>${item.hsn || "30049099"}</td>
          <td class="num">${paidQty}</td>
          <td class="num">${freeQty > 0 ? freeQty : "-"}</td>
          <td class="num">₹${Number(item.mrp).toFixed(2)}</td>
          <td class="num">₹${Number(item.customRate).toFixed(2)}</td>
          <td class="num">${discPct > 0 ? discPct + "%" : "-"}</td>
          <td class="num">${item.gstRate}%</td>
          <td class="num">₹${lineTaxable.toFixed(2)}</td>
        </tr>
      `;
    }).join("");

    const extraDiscPct = Number(data.extraDiscPct || 0);
    const extraDiscAmt = Number(data.extraDiscAmt || 0);
    const crNoteAmt = Number(data.crNoteAmt || 0);
    const drNoteAmt = Number(data.drNoteAmt || 0);
    const roundOff = Number(data.roundOff || 0);

    const adjRows = [
      extraDiscAmt > 0 ? `<p style="color:#b91c1c;"><strong>(-) Bill Discount (${extraDiscPct}%):</strong> -₹${extraDiscAmt.toFixed(2)}</p>` : "",
      crNoteAmt > 0 ? `<p style="color:#b91c1c;"><strong>(-) Credit Note / Scheme Adj:</strong> -₹${crNoteAmt.toFixed(2)}</p>` : "",
      drNoteAmt > 0 ? `<p style="color:#0f766e;"><strong>(+) Debit Note / Freight / Others:</strong> +₹${drNoteAmt.toFixed(2)}</p>` : "",
      Math.abs(roundOff) >= 0.005 ? `<p class="muted"><strong>Round Off:</strong> ${roundOff >= 0 ? "+" : ""}₹${roundOff.toFixed(2)}</p>` : ""
    ].filter(Boolean).join("");

    const taxBreakdown = isInterstate
      ? `<p><strong>IGST:</strong> ₹${Number(data.gstTotal).toFixed(2)}</p>`
      : `<p><strong>CGST:</strong> ₹${(Number(data.gstTotal) / 2).toFixed(2)} &nbsp;|&nbsp; <strong>SGST:</strong> ₹${(Number(data.gstTotal) / 2).toFixed(2)}</p>`;

    const prevBal = Number(data.prevBalance || 0);
    const paidNow = Number(data.paidNow || 0);
    const closingBal = Number((prevBal + Number(data.grandTotal) - paidNow).toFixed(2));
    const ledgerSummaryBox = `
      <div style="margin-top:8px; padding:6px 8px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:6px; font-size:0.78rem; text-align:right;">
        <span>Prev. Balance: <strong>₹${prevBal.toFixed(2)} Dr</strong></span> &nbsp;|&nbsp;
        <span>Bill: <strong>₹${Number(data.grandTotal).toFixed(2)}</strong></span> &nbsp;|&nbsp;
        <span>Paid: <strong style="color:#0f766e;">₹${paidNow.toFixed(2)}</strong></span><br>
        <span style="color:#991b1b; font-size:0.84rem;"><strong>Net Party Balance: ₹${closingBal.toFixed(2)} ${closingBal >= 0 ? "Dr" : "Cr"}</strong></span>
      </div>
    `;

    const upiPayUri = encodeURIComponent(
      `upi://pay?pa=${SELLER_PROFILE.upiId}&pn=${encodeURIComponent(SELLER_PROFILE.name)}&am=${Number(data.grandTotal).toFixed(2)}&cu=INR&tn=${encodeURIComponent(data.invNo)}`
    );
    const fallbackQrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=130x130&data=${upiPayUri}`;

    document.getElementById("invoicePreview").innerHTML = `
      <div class="inv-header">
        <div>
          <h2>${SELLER_PROFILE.name}</h2>
          <p class="muted">${SELLER_PROFILE.address} • <strong>Contact:</strong> ${SELLER_PROFILE.phone}</p>
          <p style="font-size:0.82rem;"><strong>GSTIN:</strong> ${SELLER_PROFILE.gstin} &nbsp;|&nbsp; <strong>DL No:</strong> ${SELLER_PROFILE.dlNo}</p>
        </div>
        <div style="text-align:right;">
          <h3>TAX INVOICE <span style="font-size:0.75rem; background:#e2e8f0; padding:2px 6px; border-radius:4px;">${data.tranType || "Credit"}</span></h3>
          <p style="font-size:0.85rem;"><strong>Invoice No:</strong> ${data.invNo}<br><strong>Date:</strong> ${data.invDate}</p>
        </div>
      </div>
      <div style="margin-bottom:10px; font-size:0.88rem;">
        <strong>Billed To:</strong> ${data.firm}<br>
        <strong>Address:</strong> ${data.address || "Pune"} • <strong>Phone:</strong> ${data.phone || "-"}<br>
        <strong>Buyer GSTIN:</strong> ${data.gstin || "Unregistered"}
      </div>
      <table class="inv-table" style="font-size:0.78rem;">
        <thead>
          <tr><th>#</th><th>Product</th><th>Batch</th><th>Exp</th><th>HSN</th><th class="num">Qty</th><th class="num">Free</th><th class="num">MRP</th><th class="num">Rate</th><th class="num">Disc%</th><th class="num">GST</th><th class="num">Taxable</th></tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div style="display:flex; justify-content:space-between; align-items:flex-end; gap:12px; margin-top:10px; padding-top:8px; border-top:1px solid #cbd5e1;">
        <div style="display:flex; align-items:center; gap:10px;">
          <img src="${SELLER_PROFILE.qrImageFile}" onerror="this.onerror=null; this.src='${fallbackQrUrl}';" alt="Scan to Pay UPI QR" style="width:96px; height:96px; object-fit:contain; border:1px solid #cbd5e1; border-radius:6px; padding:2px; background:#fff;" />
          <div style="font-size:0.78rem; line-height:1.4;">
            <strong style="color:#0f2942; font-size:0.84rem;">Scan &amp; Pay via UPI / GPay</strong><br>
            UPI ID: <strong>${SELLER_PROFILE.upiId}</strong><br>
            Bill Amount: <strong>₹${Number(data.grandTotal).toFixed(2)}</strong><br>
            <span class="muted">Subject to Pune Jurisdiction</span>
          </div>
        </div>
        <div style="text-align:right; font-size:0.9rem;">
          <p><strong>Taxable Amount:</strong> ₹${Number(data.taxableTotal).toFixed(2)}</p>
          ${taxBreakdown}
          ${adjRows}
          <h3 style="margin-top:6px; color:#0f2942;">Grand Total: ₹${Number(data.grandTotal).toFixed(2)}</h3>
          ${ledgerSummaryBox}
          <p style="margin-top:14px; font-size:0.76rem; color:#475569;">For <strong>${SELLER_PROFILE.name}</strong><br>Authorised Signatory</p>
        </div>
      </div>
    `;
  }

  async function loadAdminData() {
    const prodSnap = await getDocs(collection(db, "products"));
    const costSnap = await getDocs(collection(db, "product_costs"));
    privateCostsCache = {};
    costSnap.forEach(d => {
      const data = d.data();
      privateCostsCache[d.id] = {
        purchaseCost: Number(data.purchaseCost || 0),
        minSellPrice: Number(data.minSellPrice || 0),
        targetMargin: data.targetMargin || "",
        stockQty: Number(data.stockQty || 0),
        lastSoldTs: Number(data.lastSoldTs || 0)
      };
    });

    try {
      const ratesSnap = await getDocs(collection(db, "customer_rates"));
      customerRatesCache = {};
      ratesSnap.forEach(d => { customerRatesCache[d.id] = d.data(); });
    } catch (e) {
      console.warn("customer_rates not readable yet.", e);
    }

    savedCustomersCache = {};
    try {
      const custSnap = await getDocs(collection(db, "customers"));
      custSnap.forEach(d => { savedCustomersCache[d.id] = d.data(); });
    } catch (e) {
      console.warn("customers collection not readable yet.", e);
    }

    receiptsCache = [];
    try {
      const rcptSnap = await getDocs(query(collection(db, "receipts"), orderBy("createdAt", "desc")));
      receiptsCache = rcptSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (e) {
      console.warn("receipts collection not readable yet.", e);
    }

    purchasesCache = [];
    try {
      const purSnap = await getDocs(query(collection(db, "purchases"), orderBy("createdAt", "desc")));
      purchasesCache = purSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (e) {
      console.warn("purchases collection not readable yet.", e);
    }

    try {
      const ohSnap = await getDoc(doc(db, "settings", "overheads"));
      if (ohSnap.exists()) {
        overheadSettings = { ...overheadSettings, ...ohSnap.data() };
      }
      document.getElementById("expRent").value = overheadSettings.rent || "";
      document.getElementById("expSalary").value = overheadSettings.salary || "";
      document.getElementById("expField").value = overheadSettings.field || "";
      document.getElementById("expMisc").value = overheadSettings.misc || "";
    } catch (e) {
      console.warn("settings/overheads not readable yet.", e);
    }

    catalogCache = prodSnap.docs.map(d => ({
      id: d.id,
      ...d.data(),
      ...(privateCostsCache[d.id] || { purchaseCost: 0, minSellPrice: 0, stockQty: 0, lastSoldTs: 0 })
    }));
    catalogCache.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    renderCostSheetTable();
    populateBillBrandSelect();
    renderExpiryTicker();
    await loadOrders();
    await loadInvoices();
    computePartyLedgers();
    renderBreakEvenAndAnalytics();
    renderReceiptsList();
    renderPurchasesList();
    populateSavedPartiesSelect();
    updatePartyLiveBalanceBadge(document.getElementById("billFirm")?.value || "");
  }

  function populateBillBrandSelect() {
    const optionsHtml = catalogCache.map(p => {
      const batchInfo = p.batch ? ` • B:${p.batch}` : "";
      const expInfo = p.expiry ? ` Exp:${p.expiry}` : "";
      return `<option value="${p.id}">${p.name} (${p.pack}) — Std ₹${Number(p.pts).toFixed(2)} [Stock: ${p.stockQty || 0}${batchInfo}${expInfo}]</option>`;
    }).join("");

    const sel = document.getElementById("billBrandSelect");
    if (sel) sel.innerHTML = optionsHtml;

    const purSel = document.getElementById("purBrandSelect");
    if (purSel) purSel.innerHTML = optionsHtml;
  }

  function renderCostSheetTable() {
    const tbody = document.getElementById("costSheetTableBody");
    if (!tbody) return;
    if (!catalogCache.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="muted">No brands added yet. Click "Upload All 86 Meditrue Brands Now" above or add one manually.</td></tr>`;
      return;
    }
    tbody.innerHTML = catalogCache.map(p => {
      const cost = Number(p.purchaseCost || 0);
      const minSell = Number(p.minSellPrice || 0);
      const pts = Number(p.pts || 0);
      const floorMarginPct = minSell > 0 ? (((minSell - cost) / minSell) * 100).toFixed(1) : "0.0";
      const stdMarginPct = pts > 0 ? (((pts - cost) / pts) * 100).toFixed(1) : "0.0";

      const stock = Number(p.stockQty || 0);
      const idleDays = daysSince(p.lastSoldTs);
      const expDays = getExpiryDaysLeft(p.expiry);

      let statusBadge = `<span style="color:#0f766e; font-size:0.72rem;">Active</span>`;
      if (stock > 0 && expDays !== null && expDays < 0) {
        statusBadge = `<span style="background:#dc2626; color:#fff; padding:1px 5px; border-radius:4px; font-size:0.7rem; font-weight:700;">EXPIRED (${p.expiry})</span>`;
      } else if (stock > 0 && expDays !== null && expDays <= 90) {
        statusBadge = `<span style="background:#fee2e2; color:#991b1b; padding:1px 5px; border-radius:4px; font-size:0.7rem; font-weight:700;">Exp in ${expDays}d (${p.expiry})</span>`;
      } else if (stock > 0 && idleDays !== null && idleDays >= 45) {
        statusBadge = `<span style="background:#fef3c7; color:#92400e; padding:1px 5px; border-radius:4px; font-size:0.7rem; font-weight:600;">Slow (${idleDays}d idle)</span>`;
      }

      const batchExpText = (p.batch || p.expiry)
        ? ` • B: ${p.batch || "-"} | Exp: ${p.expiry || "-"}`
        : "";

      return `
        <tr>
          <td><strong>${p.name}</strong><br><small class="muted">${p.pack} • ${p.gstRate || 5}% GST${batchExpText}</small><br>${statusBadge}</td>
          <td class="num" style="color:#b91c1c; font-weight:600;">₹${cost.toFixed(2)}</td>
          <td class="num" style="color:#0f766e; font-weight:700;">₹${minSell.toFixed(2)}<br><small style="font-weight:400;">(${floorMarginPct}% margin)</small></td>
          <td class="num">₹${pts.toFixed(2)}<br><small class="muted">(${stdMarginPct}%)</small></td>
          <td class="num" style="font-weight:600; ${stock <= 10 ? "color:#b91c1c;" : ""}">${stock}</td>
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
    const prevPrivate = privateCostsCache[id] || {};

    const publicPayload = {
      name: document.getElementById("prodName").value.trim(),
      pack: document.getElementById("prodPack").value.trim(),
      hsn: document.getElementById("prodHsn").value.trim(),
      gstRate: Number(document.getElementById("prodGst").value),
      mrp: Number(document.getElementById("prodMrp").value),
      pts: Number(document.getElementById("prodPts").value),
      batch: document.getElementById("prodBatch").value.trim().toUpperCase(),
      expiry: document.getElementById("prodExpiry").value.trim()
    };
    const privatePayload = {
      purchaseCost: Number(document.getElementById("prodCost").value),
      minSellPrice: Number(document.getElementById("prodMinSell").value),
      targetMargin: document.getElementById("prodTargetMargin").value,
      stockQty: Number(document.getElementById("prodStock").value || 0),
      lastSoldTs: prevPrivate.lastSoldTs || 0,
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
    document.getElementById("prodGst").value = p.gstRate || 5;
    document.getElementById("prodMrp").value = p.mrp;
    document.getElementById("prodPts").value = p.pts;
    document.getElementById("prodCost").value = p.purchaseCost || 0;
    document.getElementById("prodTargetMargin").value = p.targetMargin || "";
    document.getElementById("prodMinSell").value = p.minSellPrice || 0;
    document.getElementById("prodStock").value = p.stockQty || 0;
    document.getElementById("prodBatch").value = p.batch || "";
    document.getElementById("prodExpiry").value = p.expiry || "";
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  window.deleteBrand = async (id) => {
    if (!confirm("Delete this brand from catalog?")) return;
    await deleteDoc(doc(db, "products", id));
    await deleteDoc(doc(db, "product_costs", id));
    await loadAdminData();
  };

  // Purchase / Stock Inward Form (F9: Purchase)
  document.getElementById("purchaseForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const supplier = document.getElementById("purSupplier").value.trim();
    const supInvNo = document.getElementById("purInvNo").value.trim().toUpperCase();
    const chosenDate = parseIsoDate(document.getElementById("purDate").value);
    const prodId = document.getElementById("purBrandSelect").value;
    const batch = document.getElementById("purBatch").value.trim().toUpperCase();
    const expiry = document.getElementById("purExpiry").value.trim();
    const qty = Number(document.getElementById("purQty").value || 0);
    const freeQty = Number(document.getElementById("purFreeQty").value || 0);
    const rate = Number(document.getElementById("purRate").value || 0);

    const p = catalogCache.find(x => x.id === prodId);
    if (!p || qty <= 0) {
      alert("Select a brand and enter received quantity.");
      return;
    }

    const totalAdded = qty + freeQty;
    const effectiveCost = Number(((qty * rate) / totalAdded).toFixed(2));
    const autoFloor = Number((effectiveCost / 0.70).toFixed(2));
    const newStock = Number(p.stockQty || 0) + totalAdded;

    await updateDoc(doc(db, "products", prodId), {
      batch,
      expiry
    });

    await updateDoc(doc(db, "product_costs", prodId), {
      purchaseCost: effectiveCost,
      minSellPrice: autoFloor,
      targetMargin: "30",
      stockQty: newStock,
      updatedAt: serverTimestamp()
    });

    await addDoc(collection(db, "purchases"), {
      supplier,
      supInvNo,
      purDate: chosenDate.displayDate,
      isoDate: chosenDate.iso,
      createdMs: chosenDate.ms,
      productId: prodId,
      productName: p.name,
      batch,
      expiry,
      qty,
      freeQty,
      rate,
      effectiveCost,
      totalAmount: Number((qty * rate).toFixed(2)),
      createdAt: serverTimestamp()
    });

    document.getElementById("purInvNo").value = "";
    document.getElementById("purBatch").value = "";
    document.getElementById("purExpiry").value = "";
    document.getElementById("purQty").value = "";
    document.getElementById("purFreeQty").value = 0;
    document.getElementById("purRate").value = "";
    await loadAdminData();
    alert(`✅ Added ${totalAdded} units of ${p.name} (Batch ${batch}, Exp ${expiry}) to stock!`);
  });

  window.deletePurchase = async (purId) => {
    const pur = purchasesCache.find(x => x.id === purId);
    if (!pur) return;
    if (!confirm(`Delete Purchase ${pur.supInvNo} (${pur.productName}) and deduct its added stock?`)) return;
    const prevCostDoc = privateCostsCache[pur.productId];
    if (prevCostDoc) {
      const deductQty = Number(pur.qty || 0) + Number(pur.freeQty || 0);
      await updateDoc(doc(db, "product_costs", pur.productId), {
        stockQty: Math.max(0, Number(prevCostDoc.stockQty || 0) - deductQty)
      });
    }
    await deleteDoc(doc(db, "purchases", purId));
    await loadAdminData();
  };

  function renderPurchasesList() {
    const el = document.getElementById("purchasesList");
    if (!el) return;
    if (!purchasesCache.length) {
      el.innerHTML = `<p class="muted">No manufacturer stock inward entries recorded yet.</p>`;
      return;
    }
    el.innerHTML = purchasesCache.map(pur => `
      <div class="card" style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
        <div>
          <strong>${pur.productName}</strong> — +${pur.qty}${pur.freeQty ? `+${pur.freeQty} free` : ""} units (${pur.purDate})
          <div class="muted">${pur.supplier} • Inv: ${pur.supInvNo} • Batch: <strong>${pur.batch}</strong> • Exp: <strong>${pur.expiry}</strong> • Rate: ₹${Number(pur.rate).toFixed(2)}</div>
        </div>
        <button type="button" class="btn-danger" style="padding:0.3rem 0.6rem; font-size:0.78rem;" onclick="deletePurchase('${pur.id}')">Delete</button>
      </div>
    `).join("");
  }

  // Encode untrusted values before placing them in HTML text or attributes.
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[ch]);
  }

  async function loadOrders() {
    const q = query(collection(db, "orders"), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    const orders = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    orders.forEach(o => {
      const k = normalizeFirmKey(o.firm);
      if (k && !savedCustomersCache[k]) {
        savedCustomersCache[k] = {
          firm: o.firm, phone: o.phone || "", gstin: o.gstin || "",
          stateCode: o.stateCode || "27", address: o.address || ""
        };
      }
    });
    const el = document.getElementById("ordersList");
    if (!el) return;
    if (!orders.length) {
      el.innerHTML = `<p class="muted">No incoming customer orders yet.</p>`;
      return;
    }
    el.innerHTML = orders.map(o => `
      <div class="card">
        <div class="product-row">
          <div>
            <strong>${escapeHtml(o.firm)}</strong> <span class="badge-gst">${escapeHtml(o.status)}</span>
            <div class="muted">${escapeHtml(o.phone)} • ${escapeHtml(o.address)} ${o.gstin ? "• GSTIN: " + escapeHtml(o.gstin) : ""}</div>
            <div style="font-weight:600; margin-top:4px;">Est. Total: ₹${Number(o.grandTotal || 0).toFixed(2)} (${Array.isArray(o.items) ? o.items.length : 0} items)</div>
          </div>
          <button type="button" class="btn-primary" data-order-id="${escapeHtml(o.id)}">Set Rate &amp; Bill</button>
        </div>
      </div>
    `).join("");

    // Avoid embedding customer-controlled order JSON in executable inline handlers.
    el.querySelectorAll("[data-order-id]").forEach(button => {
      button.addEventListener("click", () => {
        const order = orders.find(item => item.id === button.dataset.orderId);
        if (order) openOrderInBillEditor(order);
      });
    });
  }

  document.getElementById("refreshOrdersBtn").addEventListener("click", loadOrders);

  document.getElementById("billFirm")?.addEventListener("input", () => {
    const firmName = document.getElementById("billFirm").value;
    updatePartyLiveBalanceBadge(firmName);
    activeBillDraft.items.forEach(item => {
      const hist = getCustomerRateHistory(firmName, item.productId);
      if (hist) {
        item.customRate = Number(hist.rate);
        item.discPct = Number(hist.discPct || 0);
      }
    });
    renderBillItemsEditor();
  });

  window.openOrderInBillEditor = (order) => {
    activeBillDraft = {
      orderId: order.id || null,
      editingInvoiceId: null,
      originalItems: [],
      items: order.items.map(it => {
        const hist = getCustomerRateHistory(order.firm, it.productId);
        const prod = catalogCache.find(x => x.id === it.productId);
        return {
          productId: it.productId,
          name: it.name,
          pack: it.pack,
          hsn: it.hsn || "30049099",
          qty: Number(it.qty),
          freeQty: 0,
          discPct: hist ? Number(hist.discPct || 0) : 0,
          mrp: Number(it.mrp),
          stdPts: Number(it.pts),
          customRate: hist ? Number(hist.rate) : Number(it.pts),
          gstRate: Number(it.gstRate || 5),
          batch: it.batch || prod?.batch || "",
          expiry: it.expiry || prod?.expiry || ""
        };
      })
    };
    setEditingBanner(null);
    document.getElementById("billDate").value = todayIsoDate();
    document.getElementById("billInvNo").value = "";
    document.getElementById("billTranType").value = "Credit";
    document.getElementById("billPaidNow").value = 0;
    document.getElementById("billExtraDiscPct").value = 0;
    document.getElementById("billCrNote").value = 0;
    document.getElementById("billDrNote").value = 0;
    document.getElementById("savedPartySelect").value = normalizeFirmKey(order.firm);
    document.getElementById("billFirm").value = order.firm || "";
    document.getElementById("billPhone").value = order.phone || "";
    document.getElementById("billGstin").value = order.gstin || "";
    document.getElementById("billState").value = order.stateCode || "27";
    document.getElementById("billAddress").value = order.address || "";
    updatePartyLiveBalanceBadge(order.firm || "");
    renderBillItemsEditor();
    document.querySelector('[data-tab="tab-billing"]').click();
  };

  window.editExistingInvoice = (invId) => {
    const inv = invoicesCache.find(x => x.id === invId);
    if (!inv) return;

    const clonedItems = (inv.items || []).map(it => {
      const prod = catalogCache.find(x => x.id === it.productId);
      return {
        productId: it.productId,
        name: it.name,
        pack: it.pack,
        hsn: it.hsn || "30049099",
        qty: Number(it.qty || 1),
        freeQty: Number(it.freeQty || 0),
        discPct: Number(it.discPct || 0),
        mrp: Number(it.mrp || 0),
        stdPts: Number(it.stdPts || it.customRate || 0),
        customRate: Number(it.customRate || 0),
        gstRate: Number(it.gstRate || 5),
        batch: it.batch || prod?.batch || "",
        expiry: it.expiry || prod?.expiry || ""
      };
    });

    activeBillDraft = {
      orderId: null,
      editingInvoiceId: inv.id,
      originalItems: JSON.parse(JSON.stringify(clonedItems)),
      items: clonedItems
    };

    setEditingBanner(inv.invNo);
    document.getElementById("billDate").value = inv.isoDate || todayIsoDate();
    document.getElementById("billInvNo").value = inv.invNo || "";
    document.getElementById("billTranType").value = inv.tranType || "Credit";
    document.getElementById("billPaidNow").value = inv.paidNow || 0;
    document.getElementById("billExtraDiscPct").value = inv.extraDiscPct || 0;
    document.getElementById("billCrNote").value = inv.crNoteAmt || 0;
    document.getElementById("billDrNote").value = inv.drNoteAmt || 0;
    document.getElementById("savedPartySelect").value = normalizeFirmKey(inv.firm);
    document.getElementById("billFirm").value = inv.firm || "";
    document.getElementById("billPhone").value = inv.phone || "";
    document.getElementById("billGstin").value = inv.gstin || "";
    document.getElementById("billState").value = inv.stateCode || "27";
    document.getElementById("billAddress").value = inv.address || "";
    updatePartyLiveBalanceBadge(inv.firm || "");

    renderBillItemsEditor();
    if (inv.items && inv.items.length) {
      renderInvoicePreviewHtml(inv);
    }
    document.querySelector('[data-tab="tab-billing"]').click();
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  window.deleteExistingInvoice = async (invId) => {
    const inv = invoicesCache.find(x => x.id === invId);
    if (!inv) return;
    if (!confirm(`Delete Invoice ${inv.invNo} (${inv.firm}) and restore its stock?`)) return;

    for (const oldItem of (inv.items || [])) {
      const prevCostDoc = privateCostsCache[oldItem.productId];
      if (prevCostDoc) {
        const restoreQty = Number(oldItem.qty || 0) + Number(oldItem.freeQty || 0);
        await updateDoc(doc(db, "product_costs", oldItem.productId), {
          stockQty: Number(prevCostDoc.stockQty || 0) + restoreQty
        });
      }
    }

    await deleteDoc(doc(db, "invoices", invId));
    await loadAdminData();
  };

  document.getElementById("newManualBillBtn").addEventListener("click", () => {
    activeBillDraft = { orderId: null, editingInvoiceId: null, originalItems: [], items: [] };
    setEditingBanner(null);
    document.getElementById("billDate").value = todayIsoDate();
    document.getElementById("billInvNo").value = "";
    document.getElementById("billTranType").value = "Credit";
    document.getElementById("billPaidNow").value = 0;
    document.getElementById("billExtraDiscPct").value = 0;
    document.getElementById("billCrNote").value = 0;
    document.getElementById("billDrNote").value = 0;
    document.getElementById("savedPartySelect").value = "";
    document.getElementById("billFirm").value = "";
    document.getElementById("billPhone").value = "";
    document.getElementById("billGstin").value = "";
    document.getElementById("billState").value = "27";
    document.getElementById("billAddress").value = "";
    updatePartyLiveBalanceBadge("");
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
      qty: 1, freeQty: 0, discPct: hist ? Number(hist.discPct || 0) : 0,
      mrp: Number(p.mrp), stdPts: Number(p.pts),
      customRate: hist ? Number(hist.rate) : Number(p.pts),
      gstRate: Number(p.gstRate || 5),
      batch: p.batch || "",
      expiry: p.expiry || ""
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
      const costObj = privateCostsCache[item.productId] || { purchaseCost: 0, minSellPrice: 0, stockQty: 0 };
      const unitCost = Number(costObj.purchaseCost || 0);
      const minSell = Number(costObj.minSellPrice || 0);
      const paidQty = Number(item.qty || 0);
      const freeQty = Number(item.freeQty || 0);
      const discPct = Number(item.discPct || 0);
      const totalUnits = paidQty + freeQty;

      const grossRevenue = paidQty * item.customRate;
      const lineRevenue = grossRevenue * (1 - discPct / 100);
      const lineTotalCost = totalUnits * unitCost;
      const lineProfit = lineRevenue - lineTotalCost;
      const effectiveRate = totalUnits > 0 ? (lineRevenue / totalUnits) : item.customRate;
      const trueMarginPct = lineRevenue > 0 ? ((lineProfit / lineRevenue) * 100).toFixed(1) : "0.0";

      const floorAlert = (minSell > 0 && effectiveRate < minSell)
        ? `<div style="background:#fee2e2; color:#991b1b; font-size:0.8rem; font-weight:600; padding:4px 8px; border-radius:5px; margin-top:4px;">
             ⚠️ Effective Net Rate (₹${effectiveRate.toFixed(2)}/unit after scheme/disc) is below Minimum Sell Price (Floor: ₹${minSell.toFixed(2)})
           </div>`
        : "";

      const hist = getCustomerRateHistory(firmName, item.productId);
      const historyNote = hist
        ? `<div style="background:#fef3c7; color:#92400e; font-size:0.8rem; padding:4px 8px; border-radius:5px; margin-top:4px;">
             History for <strong>${hist.firm}</strong>: Last billed at <strong>₹${Number(hist.rate).toFixed(2)}</strong>${hist.freeQty ? ` (+${hist.freeQty} free)` : ""}${hist.discPct ? ` (${hist.discPct}% disc)` : ""} on ${hist.date}
           </div>`
        : "";

      return `
        <div class="card" style="background:#f8fafc;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>${item.name} (${item.pack})</strong>
            <button type="button" class="btn-danger" onclick="removeBillItem(${idx})">Remove</button>
          </div>
          <div class="muted">
            Cost: ₹${unitCost.toFixed(2)} • Floor: ₹${minSell.toFixed(2)} • Stock: ${costObj.stockQty || 0} •
            Line Profit (${paidQty}+${freeQty} free${discPct ? `, -${discPct}%` : ""}): <strong style="color:#0f766e;">₹${lineProfit.toFixed(2)} (${trueMarginPct}% margin)</strong>
          </div>
          ${floorAlert}
          ${historyNote}
          <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:8px; margin-top:6px;">
            <div>
              <label>Paid Qty *</label>
              <input type="number" min="1" value="${paidQty}" onchange="updateBillItem(${idx}, 'qty', this.value)" />
            </div>
            <div>
              <label>Free Qty</label>
              <input type="number" min="0" value="${freeQty}" onchange="updateBillItem(${idx}, 'freeQty', this.value)" />
            </div>
            <div>
              <label>Rate (₹) *</label>
              <input type="number" step="0.01" value="${item.customRate}" onchange="updateBillItem(${idx}, 'customRate', this.value)" />
            </div>
            <div>
              <label>Disc %</label>
              <input type="number" step="0.1" min="0" max="100" value="${discPct}" onchange="updateBillItem(${idx}, 'discPct', this.value)" />
            </div>
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:6px;">
            <div>
              <label>Batch No.</label>
              <input type="text" value="${item.batch || ""}" placeholder="e.g., MT-26A" style="text-transform:uppercase;" onchange="updateBillItemText(${idx}, 'batch', this.value.toUpperCase())" />
            </div>
            <div>
              <label>Expiry (MM/YY)</label>
              <input type="text" value="${item.expiry || ""}" placeholder="e.g., 11/28" maxlength="7" onchange="updateBillItemText(${idx}, 'expiry', this.value)" />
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

  window.updateBillItemText = (idx, field, val) => {
    activeBillDraft.items[idx][field] = val.trim();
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
    const chosenDate = parseIsoDate(document.getElementById("billDate").value);
    const customInvNo = document.getElementById("billInvNo").value.trim().toUpperCase();
    const tranType = document.getElementById("billTranType")?.value || "Credit";

    const extraDiscPct = Math.max(0, Number(document.getElementById("billExtraDiscPct")?.value || 0));
    const crNoteAmt = Math.max(0, Number(document.getElementById("billCrNote")?.value || 0));
    const drNoteAmt = Math.max(0, Number(document.getElementById("billDrNote")?.value || 0));

    if (!firm || !activeBillDraft.items.length) {
      alert("Enter Customer Name and add at least one brand.");
      return;
    }

    const invNo = customInvNo || ("MT-" + chosenDate.iso.slice(0, 4) + "-" + Math.floor(1000 + Math.random() * 9000));
    const invDate = chosenDate.displayDate;
    const monthKey = chosenDate.monthKey;

    let rawTaxableTotal = 0, rawGstTotal = 0, totalCost = 0;
    const storedItems = activeBillDraft.items.map(item => {
      const paidQty = Number(item.qty || 0);
      const freeQty = Number(item.freeQty || 0);
      const discPct = Number(item.discPct || 0);
      const lineTaxable = paidQty * item.customRate * (1 - discPct / 100);
      const lineGst = lineTaxable * (item.gstRate / 100);
      const unitCost = Number(privateCostsCache[item.productId]?.purchaseCost || 0);
      rawTaxableTotal += lineTaxable;
      rawGstTotal += lineGst;
      totalCost += unitCost * (paidQty + freeQty);

      return {
        productId: item.productId,
        name: item.name,
        pack: item.pack,
        hsn: item.hsn || "30049099",
        qty: paidQty,
        freeQty,
        discPct,
        mrp: Number(item.mrp),
        stdPts: Number(item.stdPts || item.customRate),
        customRate: Number(item.customRate),
        gstRate: Number(item.gstRate),
        batch: item.batch || "",
        expiry: item.expiry || ""
      };
    });

    const extraDiscAmt = rawTaxableTotal * (extraDiscPct / 100);
    const taxableTotal = Math.max(0, rawTaxableTotal - extraDiscAmt);
    const gstFactor = rawTaxableTotal > 0 ? (taxableTotal / rawTaxableTotal) : 1;
    const gstTotal = rawGstTotal * gstFactor;

    const unroundedGrand = taxableTotal + gstTotal - crNoteAmt + drNoteAmt;
    const grandTotal = Math.round(unroundedGrand);
    const roundOff = Number((grandTotal - unroundedGrand).toFixed(2));
    const netProfit = taxableTotal - crNoteAmt + drNoteAmt - totalCost;

    let paidNow = Math.max(0, Number(document.getElementById("billPaidNow")?.value || 0));
    if (tranType === "Cash" && paidNow === 0) {
      paidNow = grandTotal;
      document.getElementById("billPaidNow").value = grandTotal;
    }

    const firmKey = normalizeFirmKey(firm);
    const currentPartyBal = Number(partyLedgerMap[firmKey]?.balance || 0);
    const prevBalance = activeBillDraft.editingInvoiceId
      ? Number((currentPartyBal - Number(invoicesCache.find(x => x.id === activeBillDraft.editingInvoiceId)?.grandTotal || 0)).toFixed(2))
      : currentPartyBal;

    const invoicePayload = {
      invNo,
      invDate,
      isoDate: chosenDate.iso,
      monthKey,
      createdMs: chosenDate.ms,
      firm,
      phone,
      address,
      stateCode,
      gstin,
      tranType,
      paidNow,
      prevBalance,
      items: storedItems,
      extraDiscPct,
      extraDiscAmt,
      crNoteAmt,
      drNoteAmt,
      roundOff,
      taxableTotal,
      gstTotal,
      grandTotal,
      netProfit
    };

    renderInvoicePreviewHtml(invoicePayload);

    const partyProfile = {
      firm, phone, gstin, stateCode, address,
      updatedAt: serverTimestamp()
    };
    await setDoc(doc(db, "customers", firmKey), partyProfile, { merge: true });
    savedCustomersCache[firmKey] = partyProfile;

    const workingStocks = {};
    Object.keys(privateCostsCache).forEach(pid => {
      workingStocks[pid] = Number(privateCostsCache[pid].stockQty || 0);
    });
    if (activeBillDraft.editingInvoiceId && activeBillDraft.originalItems.length) {
      for (const oldItem of activeBillDraft.originalItems) {
        if (workingStocks[oldItem.productId] !== undefined) {
          workingStocks[oldItem.productId] += (Number(oldItem.qty || 0) + Number(oldItem.freeQty || 0));
        }
      }
    }

    for (const item of storedItems) {
      const rateKey = `${firmKey}__${item.productId}`;
      const rateRecord = {
        firm, productId: item.productId, productName: item.name,
        rate: item.customRate, freeQty: item.freeQty, discPct: item.discPct,
        date: invDate, invNo, updatedAt: serverTimestamp()
      };
      await setDoc(doc(db, "customer_rates", rateKey), rateRecord);
      customerRatesCache[rateKey] = rateRecord;

      if (workingStocks[item.productId] !== undefined) {
        const newStock = Math.max(0, workingStocks[item.productId] - (item.qty + item.freeQty));
        workingStocks[item.productId] = newStock;
        await updateDoc(doc(db, "product_costs", item.productId), {
          stockQty: newStock,
          lastSoldTs: chosenDate.ms
        });
      }
    }

    if (activeBillDraft.editingInvoiceId) {
      await setDoc(doc(db, "invoices", activeBillDraft.editingInvoiceId), {
        ...invoicePayload,
        updatedAt: serverTimestamp()
      }, { merge: true });
      activeBillDraft.editingInvoiceId = null;
      activeBillDraft.originalItems = [];
      setEditingBanner(null);
    } else {
      await addDoc(collection(db, "invoices"), {
        ...invoicePayload,
        createdAt: serverTimestamp()
      });

      if (paidNow > 0) {
        await addDoc(collection(db, "receipts"), {
          firm,
          rcptDate: invDate,
          isoDate: chosenDate.iso,
          createdMs: chosenDate.ms,
          amount: paidNow,
          mode: tranType === "Cash" ? "Cash" : "UPI / Cash on Bill",
          note: `Paid against ${invNo}`,
          createdAt: serverTimestamp()
        });
      }
    }

    if (activeBillDraft.orderId) {
      await updateDoc(doc(db, "orders", activeBillDraft.orderId), { status: "Invoiced (" + invNo + ")" });
      activeBillDraft.orderId = null;
    }

    document.getElementById("billInvNo").value = invNo;
    await loadAdminData();
    document.getElementById("savedPartySelect").value = firmKey;
    renderBillItemsEditor();
  });

  // GSTR-1 / Monthly Sales CSV Export
  function downloadInvoicesCsv(rows, filename) {
    const headers = [
      "Invoice Date", "Invoice No", "Party Name", "Buyer GSTIN", "Supply Type",
      "Place of Supply", "Taxable Value", "CGST", "SGST", "IGST",
      "Cr Note", "Dr Note", "Round Off", "Grand Total", "Gross Profit"
    ];
    const csvLines = [headers.join(",")];
    rows.forEach(inv => {
      const isInterstate = inv.stateCode && inv.stateCode !== SELLER_PROFILE.stateCode;
      const gst = Number(inv.gstTotal || 0);
      const cgst = isInterstate ? 0 : (gst / 2);
      const sgst = isInterstate ? 0 : (gst / 2);
      const igst = isInterstate ? gst : 0;
      const bType = (inv.gstin && inv.gstin.length >= 15) ? "B2B" : "B2C";
      const pos = isInterstate ? "Interstate" : "27-Maharashtra";
      const vals = [
        `"${inv.invDate || ""}"`,
        `"${inv.invNo || ""}"`,
        `"${(inv.firm || "").replace(/"/g, '""')}"`,
        `"${inv.gstin || "UNREGISTERED"}"`,
        `"${bType}"`,
        `"${pos}"`,
        Number(inv.taxableTotal || 0).toFixed(2),
        cgst.toFixed(2),
        sgst.toFixed(2),
        igst.toFixed(2),
        Number(inv.crNoteAmt || 0).toFixed(2),
        Number(inv.drNoteAmt || 0).toFixed(2),
        Number(inv.roundOff || 0).toFixed(2),
        Number(inv.grandTotal || 0).toFixed(2),
        Number(inv.netProfit || 0).toFixed(2)
      ];
      csvLines.push(vals.join(","));
    });

    const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  document.getElementById("exportGstrCsvBtn")?.addEventListener("click", () => {
    const monthVal = document.getElementById("gstrMonthInput").value;
    const filtered = monthVal
      ? invoicesCache.filter(inv => inv.monthKey === monthVal)
      : invoicesCache;
    if (!filtered.length) {
      alert("No invoices found for the selected month.");
      return;
    }
    downloadInvoicesCsv(filtered, `Meditrue_GSTR1_Sales_${monthVal || "All"}.csv`);
  });

  document.getElementById("exportAllInvoicesCsvBtn")?.addEventListener("click", () => {
    if (!invoicesCache.length) {
      alert("No invoices saved yet.");
      return;
    }
    downloadInvoicesCsv(invoicesCache, `Meditrue_All_Invoices_${todayIsoDate()}.csv`);
  });

  // Record Payment Receipt Form (Ledger Tab)
  document.getElementById("receiptForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const firmKey = document.getElementById("rcptPartySelect").value;
    const party = savedCustomersCache[firmKey] || partyLedgerMap[firmKey];
    const amount = Number(document.getElementById("rcptAmount").value || 0);
    const mode = document.getElementById("rcptMode").value;
    const note = document.getElementById("rcptNote").value.trim();
    const chosenDate = parseIsoDate(document.getElementById("rcptDate").value);

    if (!party || amount <= 0) {
      alert("Select a pharmacy and enter a valid amount.");
      return;
    }

    await addDoc(collection(db, "receipts"), {
      firm: party.firm,
      rcptDate: chosenDate.displayDate,
      isoDate: chosenDate.iso,
      createdMs: chosenDate.ms,
      amount,
      mode,
      note,
      createdAt: serverTimestamp()
    });

    document.getElementById("rcptAmount").value = "";
    document.getElementById("rcptNote").value = "";
    await loadAdminData();
  });

  window.deleteReceipt = async (rcptId) => {
    if (!confirm("Delete this payment receipt and restore the party's due balance?")) return;
    await deleteDoc(doc(db, "receipts", rcptId));
    await loadAdminData();
  };

  function renderReceiptsList() {
    const el = document.getElementById("receiptsList");
    if (!el) return;
    if (!receiptsCache.length) {
      el.innerHTML = `<p class="muted">No payment receipts recorded yet.</p>`;
      return;
    }
    el.innerHTML = receiptsCache.map(r => `
      <div class="card" style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <div>
          <strong style="color:#0f766e;">+₹${Number(r.amount).toFixed(2)}</strong> — ${r.firm} (${r.rcptDate})
          <div class="muted">${r.mode}${r.note ? " • " + r.note : ""}</div>
        </div>
        <button type="button" class="btn-danger" style="padding:0.3rem 0.6rem; font-size:0.78rem;" onclick="deleteReceipt('${r.id}')">Delete</button>
      </div>
    `).join("");
  }

  document.getElementById("saveOverheadBtn")?.addEventListener("click", async () => {
    overheadSettings = {
      rent: Number(document.getElementById("expRent").value || 0),
      salary: Number(document.getElementById("expSalary").value || 0),
      field: Number(document.getElementById("expField").value || 0),
      misc: Number(document.getElementById("expMisc").value || 0)
    };
    await setDoc(doc(db, "settings", "overheads"), { ...overheadSettings, updatedAt: serverTimestamp() });
    renderBreakEvenAndAnalytics();
  });

  function renderBreakEvenAndAnalytics() {
    const now = new Date();
    const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const totalFixed = Number(overheadSettings.rent || 0) + Number(overheadSettings.salary || 0) +
                       Number(overheadSettings.field || 0) + Number(overheadSettings.misc || 0);

    const monthInvoices = invoicesCache.filter(inv => !inv.monthKey || inv.monthKey === currentMonthKey);
    const monthSales = monthInvoices.reduce((s, x) => s + Number(x.taxableTotal || 0), 0);
    const monthGrossProfit = monthInvoices.reduce((s, x) => s + Number(x.netProfit || 0), 0);

    let avgMarginRatio = monthSales > 0 ? (monthGrossProfit / monthSales) : 0;
    if (avgMarginRatio <= 0 && catalogCache.length) {
      const ratios = catalogCache.filter(p => p.pts > 0).map(p => (p.pts - (p.purchaseCost || 0)) / p.pts);
      avgMarginRatio = ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : 0.35;
    }

    const breakEvenSales = avgMarginRatio > 0 ? (totalFixed / avgMarginRatio) : 0;
    const netAfterOverhead = monthGrossProfit - totalFixed;
    const progressPct = breakEvenSales > 0 ? Math.min(100, (monthSales / breakEvenSales) * 100) : 100;
    const shortfall = Math.max(0, breakEvenSales - monthSales);

    const beBox = document.getElementById("breakEvenSummaryBox");
    if (beBox) {
      beBox.innerHTML = `
        <div style="display:flex; justify-content:space-between; font-size:0.85rem; margin-bottom:4px;">
          <span>Total Fixed Overheads: <strong>₹${totalFixed.toLocaleString("en-IN")}</strong></span>
          <span>Avg Gross Margin: <strong>${(avgMarginRatio * 100).toFixed(1)}%</strong></span>
        </div>
        <div style="font-size:0.9rem; margin-bottom:6px;">
          Monthly Break-Even Sales Target: <strong style="color:#0f2942;">₹${breakEvenSales.toLocaleString("en-IN", { maximumFractionDigits: 0 })}</strong>
        </div>
        <div style="background:#e2e8f0; border-radius:999px; height:10px; overflow:hidden; margin-bottom:6px;">
          <div style="background:${netAfterOverhead >= 0 ? "#0f766e" : "#f59e0b"}; width:${progressPct}%; height:100%;"></div>
        </div>
        <div style="font-size:0.84rem; font-weight:600; color:${netAfterOverhead >= 0 ? "#0f766e" : "#b45309"};">
          ${netAfterOverhead >= 0
            ? `✅ Break-Even Crossed! Pure Net Profit after Overheads: ₹${netAfterOverhead.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
            : `⏳ Current Month Sales: ₹${monthSales.toLocaleString("en-IN", { maximumFractionDigits: 0 })} • Need ₹${shortfall.toLocaleString("en-IN", { maximumFractionDigits: 0 })} more sales to cover fixed costs`}
        </div>
      `;
    }

    const custRows = Object.values(partyLedgerMap).sort((a, b) => b.balance - a.balance || b.billed - a.billed);
    const totalReceivables = custRows.reduce((s, c) => s + Math.max(0, c.balance), 0);
    const recBadge = document.getElementById("totalMarketReceivablesBadge");
    if (recBadge) {
      recBadge.textContent = `Total Receivable: ₹${totalReceivables.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
    }

    const custBody = document.getElementById("customerAnalyticsBody");
    if (custBody) {
      if (!custRows.length) {
        custBody.innerHTML = `<tr><td colspan="5" class="muted">No customer billing history yet.</td></tr>`;
      } else {
        custBody.innerHTML = custRows.map(c => {
          const cleanPhone = (c.phone || "").replace(/\D/g, "");
          const waPhone = cleanPhone.length === 10 ? "91" + cleanPhone : cleanPhone;
          const waText = encodeURIComponent(
            `Namaste ${c.firm},\n\nGentle payment reminder from *Meditrue Pharmaceuticals, Pune*.\n• Total Billed: ₹${c.billed.toFixed(2)}\n• Paid: ₹${c.paid.toFixed(2)}\n• *Pending Balance: ₹${c.balance.toFixed(2)}*\n\nPay easily via UPI: *${SELLER_PROFILE.upiId}*\nThank you!`
          );
          const waBtn = (c.balance > 0 && waPhone)
            ? `<a href="https://wa.me/${waPhone}?text=${waText}" target="_blank" style="background:#16a34a; color:#fff; padding:3px 7px; border-radius:4px; text-decoration:none; font-size:0.72rem; font-weight:600;">Remind WA</a>`
            : `<span class="muted" style="font-size:0.72rem;">Settled</span>`;

          return `
            <tr>
              <td><strong>${c.firm}</strong><br><small class="muted">Last: ${c.lastDate}</small></td>
              <td class="num">₹${c.billed.toFixed(0)}</td>
              <td class="num" style="color:#0f766e;">₹${c.paid.toFixed(0)}</td>
              <td class="num" style="font-weight:700; color:${c.balance > 0 ? "#b91c1c" : "#0f766e"};">₹${c.balance.toFixed(0)} ${c.balance >= 0 ? "Dr" : "Cr"}</td>
              <td>${waBtn}</td>
            </tr>
          `;
        }).join("");
      }
    }
  }

  async function loadInvoices() {
    const q = query(collection(db, "invoices"), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    invoicesCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));

    invoicesCache.forEach(inv => {
      const k = normalizeFirmKey(inv.firm);
      if (k && !savedCustomersCache[k]) {
        savedCustomersCache[k] = {
          firm: inv.firm, phone: inv.phone || "", gstin: inv.gstin || "",
          stateCode: inv.stateCode || "27", address: inv.address || ""
        };
      }
    });

    const el = document.getElementById("invoicesList");
    if (!invoicesCache.length) {
      el.innerHTML = `<p class="muted">No invoices generated yet.</p>`;
      return;
    }
    el.innerHTML = invoicesCache.map(inv => {
      const waUrl = buildInvoiceWhatsAppUrl(inv);
      return `
        <div class="card" style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div>
            <strong>${inv.invNo}</strong> — ${inv.firm} (${inv.invDate}) <span class="badge-gst">${inv.tranType || "Credit"}</span>
            <div class="muted">Billed: ₹${Number(inv.grandTotal).toFixed(2)} • <span style="color:#0f766e; font-weight:600;">Gross Profit: ₹${Number(inv.netProfit || 0).toFixed(2)}</span></div>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <a href="${waUrl}" target="_blank" style="background:#16a34a; color:#fff; padding:0.35rem 0.65rem; border-radius:6px; text-decoration:none; font-size:0.8rem; font-weight:600;">WhatsApp</a>
            <button type="button" class="btn-secondary" style="padding:0.35rem 0.65rem; font-size:0.8rem;" onclick="editExistingInvoice('${inv.id}')">Edit / Print</button>
            <button type="button" class="btn-danger" style="padding:0.35rem 0.65rem; font-size:0.8rem;" onclick="deleteExistingInvoice('${inv.id}')">Delete</button>
          </div>
        </div>
      `;
    }).join("");
  }

  // ==========================================
  // ONE-CLICK BULK UPLOAD (86 MEDITRUE BRANDS — ALL 5% GST)
  // ==========================================
  const MEDITRUE_CATALOG_IMPORT = [
    { name: "ABSORON TAB", pack: "TAB", mrp: 235.00, pts: 179.05, cost: 32.00, gst: 5 },
    { name: "ADAMFERT", pack: "STRIP", mrp: 655.00, pts: 454.24, cost: 120.00, gst: 5 },
    { name: "ADORGEST 200 SR", pack: "STRIP", mrp: 474.00, pts: 361.14, cost: 60.00, gst: 5 },
    { name: "ADORGEST 300 SR", pack: "STRIP", mrp: 557.00, pts: 425.00, cost: 70.00, gst: 5 },
    { name: "ADORGEST 50AQ", pack: "AMP", mrp: 235.00, pts: 179.05, cost: 39.00, gst: 5 },
    { name: "ADORGEST AQ25", pack: "AMP", mrp: 130.00, pts: 92.86, cost: 26.00, gst: 5 },
    { name: "ADORGEST-DEPOT.500", pack: "INJ", mrp: 283.14, pts: 215.71, cost: 42.56, gst: 5 },
    { name: "ADORTA INJ", pack: "INJ", mrp: 42.00, pts: 30.00, cost: 8.00, gst: 5 },
    { name: "ADORTA MF", pack: "STRIPS", mrp: 128.00, pts: 97.52, cost: 20.00, gst: 5 },
    { name: "ALKACHEM UTI", pack: "STRIPS", mrp: 225.00, pts: 171.43, cost: 40.00, gst: 5 },
    { name: "AMINOABLE CAP", pack: "STP", mrp: 159.00, pts: 121.14, cost: 22.00, gst: 5 },
    { name: "APTWEL XT", pack: "TAB", mrp: 299.00, pts: 213.57, cost: 60.00, gst: 5 },
    { name: "ARGI 8", pack: "SACHET", mrp: 80.00, pts: 60.95, cost: 5.00, gst: 5 },
    { name: "BETALYTE-10 TAB", pack: "TAB", mrp: 40.00, pts: 28.57, cost: 9.00, gst: 5 },
    { name: "BETALYTE-40-SR", pack: "TAB", mrp: 113.00, pts: 86.09, cost: 20.00, gst: 5 },
    { name: "CABERFEM", pack: "TAB", mrp: 389.00, pts: 296.38, cost: 65.00, gst: 5 },
    { name: "CALCIMATE TAB", pack: "STPS", mrp: 131.25, pts: 100.00, cost: 16.00, gst: 5 },
    { name: "CALOSTYLE D3 SG", pack: "STP", mrp: 131.00, pts: 99.81, cost: 12.00, gst: 5 },
    { name: "CALOSTYLE QUICK TAB", pack: "STP", mrp: 175.00, pts: 133.33, cost: 12.00, gst: 5 },
    { name: "CLIDE C", pack: "STPS", mrp: 106.00, pts: 80.76, cost: 16.15, gst: 5 },
    { name: "CORONIZE", pack: "TAB", mrp: 150.00, pts: 101.69, cost: 32.00, gst: 5 },
    { name: "CORPOGEST 400", pack: "CAP", mrp: 654.00, pts: 498.28, cost: 90.00, gst: 5 },
    { name: "CORPOGEST DEPOT 500", pack: "INJ", mrp: 342.00, pts: 260.57, cost: 38.00, gst: 5 },
    { name: "DOXALOOM FORTE", pack: "STP", mrp: 107.80, pts: 82.14, cost: 14.00, gst: 5 },
    { name: "DOXALOOM TAB", pack: "STP", mrp: 74.60, pts: 56.84, cost: 9.90, gst: 5 },
    { name: "DUBALEX N 15CR", pack: "STP", mrp: 215.00, pts: 163.81, cost: 42.00, gst: 5 },
    { name: "DUBALEX N10 CR", pack: "CAP", mrp: 193.00, pts: 147.05, cost: 36.00, gst: 5 },
    { name: "DYDROBLISS", pack: "TAB", mrp: 711.00, pts: 541.71, cost: 90.00, gst: 5 },
    { name: "EZYWASH", pack: "BT", mrp: 190.00, pts: 128.81, cost: 48.00, gst: 5 },
    { name: "FEMENTINA", pack: "BT", mrp: 268.00, pts: 182.86, cost: 45.00, gst: 5 },
    { name: "FERTIEDGE F", pack: "STP", mrp: 436.00, pts: 332.19, cost: 94.00, gst: 5 },
    { name: "FERTIEDGE M", pack: "STP", mrp: 364.90, pts: 278.10, cost: 79.00, gst: 5 },
    { name: "FERTIGRA FEM", pack: "TAB", mrp: 410.00, pts: 312.38, cost: 75.00, gst: 5 },
    { name: "FERTISURE FCM 500", pack: "BT", mrp: 3281.51, pts: 780.00, cost: 250.00, gst: 5 },
    { name: "FERYSKOL 20", pack: "STP", mrp: 271.00, pts: 206.48, cost: 28.00, gst: 5 },
    { name: "FIBROREG", pack: "STRIPS", mrp: 1400.00, pts: 1000.00, cost: 280.00, gst: 5 },
    { name: "FIBROREG-M", pack: "TAB", mrp: 535.00, pts: 382.14, cost: 90.00, gst: 5 },
    { name: "FOLIC DHA Q TAB", pack: "STPS", mrp: 240.30, pts: 183.09, cost: 68.57, gst: 5 },
    { name: "FOSFOHUB SACHET", pack: "PC", mrp: 467.80, pts: 355.81, cost: 145.00, gst: 5 },
    { name: "GYNAXIS 24", pack: "STRIP", mrp: 489.50, pts: 372.95, cost: 26.50, gst: 5 },
    { name: "HB PYRO", pack: "TAB", mrp: 155.00, pts: 104.38, cost: 22.00, gst: 5 },
    { name: "HEMOFY", pack: "TAB", mrp: 146.00, pts: 111.24, cost: 22.00, gst: 5 },
    { name: "IGNYT SACHET", pack: "SACHET", mrp: 71.56, pts: 54.24, cost: 12.00, gst: 5 },
    { name: "LYCONOVA CAP", pack: "CAP", mrp: 124.59, pts: 94.92, cost: 18.00, gst: 5 },
    { name: "MISOCERV 200", pack: "TAB", mrp: 79.00, pts: 60.69, cost: 15.00, gst: 5 },
    { name: "MISOCERV-600", pack: "INJ", mrp: 59.74, pts: 45.52, cost: 16.00, gst: 5 },
    { name: "MUCOFERT", pack: "10 TAB", mrp: 220.69, pts: 168.13, cost: 140.12, gst: 5 },
    { name: "MULTIBOLT E 400 CAP", pack: "STP", mrp: 152.90, pts: 116.49, cost: 21.00, gst: 5 },
    { name: "NANOSHINE MD", pack: "TIN", mrp: 38.00, pts: 28.95, cost: 10.00, gst: 5 },
    { name: "NANOSHINE-D3", pack: "TAB", mrp: 85.00, pts: 60.71, cost: 16.00, gst: 5 },
    { name: "NIFTAFLY SR", pack: "TAB", mrp: 121.28, pts: 92.40, cost: 22.00, gst: 5 },
    { name: "NORTHPLIT 5 TAB", pack: "STP", mrp: 56.50, pts: 43.05, cost: 13.00, gst: 5 },
    { name: "NOVASEED M", pack: "TAB", mrp: 749.00, pts: 570.67, cost: 29.50, gst: 5 },
    { name: "NVP MAC", pack: "TABLET", mrp: 113.00, pts: 86.09, cost: 20.00, gst: 5 },
    { name: "ODYFOS", pack: "SACHET", mrp: 520.00, pts: 396.19, cost: 145.00, gst: 5 },
    { name: "OLIGOFIX", pack: "ST", mrp: 599.00, pts: 456.39, cost: 120.00, gst: 5 },
    { name: "OPTOGENIX PRO. POWDER", pack: "JAR", mrp: 415.00, pts: 316.19, cost: 35.00, gst: 5 },
    { name: "OVALUSH F", pack: "CAP", mrp: 475.00, pts: 322.04, cost: 322.04, gst: 5 },
    { name: "OVALUSH M", pack: "TAB", mrp: 275.00, pts: 196.43, cost: 55.00, gst: 5 },
    { name: "OVATRUE Q10", pack: "TAB", mrp: 590.00, pts: 449.52, cost: 150.00, gst: 5 },
    { name: "PEBLEGEST M 10", pack: "STP", mrp: 65.62, pts: 49.99, cost: 13.00, gst: 5 },
    { name: "PICOEASE-MOM", pack: "BT", mrp: 195.00, pts: 148.57, cost: 33.00, gst: 5 },
    { name: "PROGLEE MOM", pack: "TIN", mrp: 355.00, pts: 270.47, cost: 49.00, gst: 5 },
    { name: "PROTOWAY KP", pack: "TIN", mrp: 311.43, pts: 237.29, cost: 50.00, gst: 5 },
    { name: "PROTOWAY POWDER", pack: "TIN", mrp: 311.43, pts: 237.29, cost: 48.00, gst: 5 },
    { name: "SAMEOVA", pack: "CAPSULE", mrp: 490.00, pts: 332.20, cost: 332.20, gst: 5 },
    { name: "SMILLPILL 21", pack: "STP", mrp: 66.57, pts: 50.00, cost: 14.00, gst: 5 },
    { name: "SPORCALM -LL", pack: "STRIP", mrp: 449.00, pts: 250.00, cost: 85.00, gst: 5 },
    { name: "STRETCH FREE", pack: "TB", mrp: 450.00, pts: 305.08, cost: 90.00, gst: 5 },
    { name: "SUPRAFOL", pack: "STRIPS", mrp: 190.00, pts: 144.76, cost: 11.00, gst: 5 },
    { name: "SUPRAFOL PLUS", pack: "STP", mrp: 240.00, pts: 182.86, cost: 14.00, gst: 5 },
    { name: "TERMFULL", pack: "TAB", mrp: 140.00, pts: 100.00, cost: 25.00, gst: 5 },
    { name: "TERMFULL-QF", pack: "TAB", mrp: 156.00, pts: 118.86, cost: 32.00, gst: 5 },
    { name: "TOLLTIC SACHET", pack: "SACHET", mrp: 19.00, pts: 13.57, cost: 6.00, gst: 5 },
    { name: "TOLTIC CAPSULE", pack: "TAB", mrp: 139.60, pts: 106.39, cost: 21.00, gst: 5 },
    { name: "TRAPRED SR", pack: "TAB", mrp: 194.00, pts: 147.81, cost: 55.00, gst: 5 },
    { name: "TRUEOVA-L", pack: "STRIP", mrp: 160.00, pts: 114.28, cost: 20.00, gst: 5 },
    { name: "VITASEE + TAB", pack: "DSK", mrp: 108.00, pts: 82.29, cost: 18.00, gst: 5 },
    { name: "VITAXING-AMINO", pack: "TAB", mrp: 111.24, pts: 84.75, cost: 20.00, gst: 5 },
    { name: "VYI FEM", pack: "CAP", mrp: 174.00, pts: 132.57, cost: 45.00, gst: 5 },
    { name: "VYI FEM CC", pack: "TAB", mrp: 257.00, pts: 195.81, cost: 50.00, gst: 5 },
    { name: "WELESTRA", pack: "28 TAB", mrp: 511.00, pts: 389.33, cost: 66.00, gst: 5 },
    { name: "WELESTRA 20", pack: "21 TAB", mrp: 200.00, pts: 160.00, cost: 78.00, gst: 5 },
    { name: "WELESTRA 30", pack: "21 TAB", mrp: 212.00, pts: 169.60, cost: 40.00, gst: 5 },
    { name: "WELL PMS", pack: "TAB", mrp: 300.00, pts: 203.45, cost: 34.00, gst: 5 },
    { name: "WELPCOD", pack: "TAB", mrp: 360.00, pts: 274.28, cost: 60.00, gst: 5 },
    { name: "YUXA 35", pack: "TAB", mrp: 415.00, pts: 332.00, cost: 70.00, gst: 5 }
  ];

  document.getElementById("bulkUploadMeditrueBtn")?.addEventListener("click", async () => {
    const statusEl = document.getElementById("bulkUploadStatus");
    if (!confirm(`Upload/Update all ${MEDITRUE_CATALOG_IMPORT.length} Meditrue brands with 5% GST into Firebase?`)) return;
    statusEl.textContent = `Updating ${MEDITRUE_CATALOG_IMPORT.length} brands to 5% GST... please wait...`;
    let count = 0;
    for (const item of MEDITRUE_CATALOG_IMPORT) {
      const slugId = "mt_" + item.name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      const autoFloor = Number((item.cost / 0.70).toFixed(2));
      await setDoc(doc(db, "products", slugId), {
        name: item.name,
        pack: item.pack,
        hsn: "30049099",
        gstRate: 5,
        mrp: item.mrp,
        pts: item.pts
      }, { merge: true });

      await setDoc(doc(db, "product_costs", slugId), {
        purchaseCost: item.cost,
        minSellPrice: autoFloor,
        targetMargin: "30",
        // Preserve live inventory on re-import; initialize new products at zero.
        stockQty: Number(privateCostsCache[slugId]?.stockQty ?? 0),
        updatedAt: serverTimestamp()
      }, { merge: true });

      count++;
      statusEl.textContent = `Updated ${count} / ${MEDITRUE_CATALOG_IMPORT.length} brands (5% GST)...`;
    }
    statusEl.textContent = `✅ All ${count} Meditrue brands updated to 5% GST!`;
    await loadAdminData();
  });
}
