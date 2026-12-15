import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDocs, getDoc, setDoc, addDoc, serverTimestamp, query, where, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

// Staging-only config is loaded from an ignored local file. Never point this beta at production.
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const $ = id => document.getElementById(id);
const state = { user:null, products:[], customers:[], purchases:[], invoices:[], receipts:[], batches:[], settings:[] };
const money = n => "₹" + Number(n||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
const esc = value => String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function toast(message){$("toast").textContent=message;$("toast").classList.add("show");setTimeout(()=>$("toast").classList.remove("show"),2600);}
function showPage(name){document.querySelectorAll(".page").forEach(p=>p.classList.add("hidden"));$(name+"Page").classList.remove("hidden");document.querySelectorAll(".tab").forEach(b=>b.classList.toggle("active",b.dataset.page===name));}
document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>showPage(b.dataset.page)));
$("loginForm").addEventListener("submit",async e=>{e.preventDefault();$("loginError").textContent="";try{await signInWithEmailAndPassword(auth,$("email").value.trim(),$("password").value);}catch(err){$("loginError").textContent="Sign-in failed. Check your email, password and Firebase Authentication setup.";console.error(err);}});
$("logout").addEventListener("click",()=>signOut(auth));
onAuthStateChanged(auth,async user=>{
 state.user=user;
 if(!user){$("appView").classList.add("hidden");$("loginView").classList.remove("hidden");return;}
 try{
   const roleSnap=await getDoc(doc(db,"user_roles",user.uid));
   if(!roleSnap.exists()||roleSnap.data().role!=="admin"||roleSnap.data().active!==true){await signOut(auth);$("loginError").textContent="This account has not been approved as an active Meditrue administrator.";return;}
   $("loginView").classList.add("hidden");$("appView").classList.remove("hidden");$("userEmail").textContent=user.email||"Administrator";
   await refreshAll();
 }catch(err){console.error(err);await signOut(auth);$("loginError").textContent="Unable to verify administrator access. Ask the project owner to check the role record and Firestore rules.";}
});
async function readAll(name){const snap=await getDocs(collection(db,name));return snap.docs.map(d=>({id:d.id,...d.data()}));}
async function refreshAll(){
 [state.products,state.customers,state.purchases,state.invoices,state.receipts,state.batches,state.settings]=await Promise.all([readAll("products"),readAll("customers"),readAll("purchases"),readAll("invoices"),readAll("receipts"),readAll("stock_batches"),readAll("settings")]);
 renderAll();
}
function renderAll(){
 $("metricProducts").textContent=state.products.length;
 $("metricCustomers").textContent=state.customers.length;
 $("metricPurchases").textContent=state.purchases.length;
 $("metricStock").textContent=state.products.reduce((s,p)=>s+Number(p.stockQty||0),0).toLocaleString("en-IN");
 $("productsBody").innerHTML=state.products.map(p=>'<tr><td><strong>'+esc(p.name)+'</strong></td><td>'+esc(p.pack)+'</td><td>'+esc(p.gstRate||5)+'%</td><td>'+money(p.mrp)+'</td><td>'+money(p.pts)+'</td><td>'+Number(p.stockQty||0)+'</td><td><button class="small-action" data-edit-product="'+esc(p.id)+'">Edit</button></td></tr>').join("")||'<tr><td colspan="7">No products added yet.</td></tr>';
 $("customersBody").innerHTML=state.customers.map(c=>'<tr><td><strong>'+esc(c.firm)+'</strong></td><td>'+esc(c.category)+'</td><td>'+esc(c.phone)+'</td><td>'+esc(c.gstin)+'</td><td>'+esc(c.address)+'</td></tr>').join("")||'<tr><td colspan="5">No customers added yet.</td></tr>';
 $("purchasesBody").innerHTML=state.purchases.slice().sort((a,b)=>(b.purchaseDate||"").localeCompare(a.purchaseDate||"")).slice(0,30).map(p=>'<tr><td>'+esc(p.purchaseDate)+'</td><td>'+esc(p.supplier)+'</td><td>'+esc(p.productName)+'</td><td>'+esc(p.batchNo)+'</td><td>'+Number(p.totalQty||0)+'</td><td>'+money(p.rate)+'</td></tr>').join("")||'<tr><td colspan="6">No purchases recorded yet.</td></tr>';
 $("purchaseProduct").innerHTML='<option value="">Choose product</option>'+state.products.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+' — '+esc(p.pack)+'</option>').join("");
 const partyOptions='<option value="">Choose customer / party</option>'+state.customers.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.firm)+'</option>').join("");
 if($("invoiceCustomer")) $("invoiceCustomer").innerHTML=partyOptions;
 if($("receiptCustomer")) $("receiptCustomer").innerHTML=partyOptions;
 renderInvoiceList(); renderReceiptList(); renderPartyLedger(); renderSalesReport(); renderBatchList(); renderCompanySettings();
}
$("newProduct").addEventListener("click",()=>{$("productForm").reset();$("productId").value="";$("productCost").required=true;$("productForm").classList.remove("hidden");});
$("cancelProduct").addEventListener("click",()=>$("productForm").classList.add("hidden"));
$("productsBody").addEventListener("click",e=>{const id=e.target.dataset.editProduct;if(!id)return;const p=state.products.find(x=>x.id===id);if(!p)return;$("productId").value=id;$("productName").value=p.name||"";$("productPack").value=p.pack||"";$("productHsn").value=p.hsn||"30049099";$("productGst").value=String(p.gstRate||5);$("productMrp").value=p.mrp||0;$("productPts").value=p.pts||0;$("productMin").value=p.minSell||0;$("productCost").value="";$("productCost").required=false;$("productCost").placeholder="Optional: re-enter cost to update";$("productForm").classList.remove("hidden");});
$("productForm").addEventListener("submit",async e=>{e.preventDefault();try{
 const existingId=$("productId").value;
 if(!existingId && $("productCost").value==="") throw new Error("Enter the initial purchase cost for this product.");
 const id=existingId||doc(collection(db,"products")).id;
 const previous=state.products.find(p=>p.id===id)||{};
 const data={name:$("productName").value.trim(),pack:$("productPack").value.trim(),hsn:$("productHsn").value.trim(),gstRate:Number($("productGst").value),mrp:Number($("productMrp").value),pts:Number($("productPts").value),minSell:Number($("productMin").value),stockQty:Number(previous.stockQty||0),updatedAt:serverTimestamp()};
 if(!data.name||!data.pack||![data.mrp,data.pts,data.minSell].every(Number.isFinite)||[data.mrp,data.pts,data.minSell].some(v=>v<0))throw new Error("Check product details and prices.");
 await setDoc(doc(db,"products",id),data,{merge:true});
 if($("productCost").value!==""){const cost=Number($("productCost").value);if(!Number.isFinite(cost)||cost<0)throw new Error("Purchase cost must be zero or greater.");await setDoc(doc(db,"product_costs",id),{productId:id,cost,updatedAt:serverTimestamp()},{merge:true});}
 $("productForm").classList.add("hidden");await refreshAll();toast("Product saved.");
 }catch(err){toast(err.message||"Could not save product.");console.error(err);}});
$("newCustomer").addEventListener("click",()=>{$("customerForm").reset();$("customerId").value="";$("customerForm").classList.remove("hidden");});
$("cancelCustomer").addEventListener("click",()=>$("customerForm").classList.add("hidden"));
$("customerForm").addEventListener("submit",async e=>{e.preventDefault();try{
 const id=$("customerId").value||doc(collection(db,"customers")).id;
 const data={firm:$("customerFirm").value.trim(),category:$("customerCategory").value,phone:$("customerPhone").value.trim(),gstin:$("customerGstin").value.trim().toUpperCase(),address:$("customerAddress").value.trim(),updatedAt:serverTimestamp()};
 if(!data.firm)throw new Error("Party name is required.");
 await setDoc(doc(db,"customers",id),data,{merge:true});$("customerForm").classList.add("hidden");await refreshAll();toast("Customer saved.");
 }catch(err){toast(err.message||"Could not save customer.");console.error(err);}});
$("purchaseDate").value=new Date().toISOString().slice(0,10);
$("purchaseForm").addEventListener("submit",async e=>{e.preventDefault();$("purchaseStatus").textContent="Saving…";try{
 const productId=$("purchaseProduct").value,product=state.products.find(p=>p.id===productId);
 const billedQty=Number($("billedQty").value),freeQty=Number($("freeQty").value),rate=Number($("purchaseRate").value);
 if(!product)throw new Error("Choose a valid product.");
 if(!Number.isInteger(billedQty)||billedQty<1||!Number.isInteger(freeQty)||freeQty<0||!Number.isFinite(rate)||rate<=0)throw new Error("Check quantities and purchase rate.");
 const expiryKey=expirySortKey($("expiry").value);const currentKey=new Date().getFullYear()*100+(new Date().getMonth()+1);if(expiryKey==="999999"||Number(expiryKey)<currentKey)throw new Error("Do not inward an expired or invalid batch. Enter expiry as MM/YY.");
 const totalQty=billedQty+freeQty,batchRef=doc(collection(db,"stock_batches")),purchaseRef=doc(collection(db,"purchases")),ledgerRef=doc(collection(db,"stock_ledger")),productRef=doc(db,"products",productId);
 const supplier=$("supplier").value.trim(),supplierInvoice=$("supplierInvoice").value.trim(),batchNo=$("batchNo").value.trim().toUpperCase(),expiry=$("expiry").value.trim(),purchaseDate=$("purchaseDate").value;
 await runTransaction(db,async tx=>{
  const productSnap=await tx.get(productRef);
  if(!productSnap.exists())throw new Error("Product no longer exists. Refresh and try again.");
  const currentStock=Number(productSnap.data().stockQty||0);
  if(!Number.isFinite(currentStock)||currentStock<0)throw new Error("Product stock balance is invalid. Reconcile before inward.");
  tx.set(batchRef,{productId,productName:product.name,batchNo,expiry,billedQty,freeQty,availableQty:totalQty,rate,supplier,supplierInvoice,purchaseDate,createdAt:serverTimestamp()});
  tx.set(purchaseRef,{supplier,supplierInvoice,purchaseDate,productId,productName:product.name,batchNo,expiry,billedQty,freeQty,totalQty,rate,purchaseValue:Number((billedQty*rate).toFixed(2)),createdAt:serverTimestamp()});
  tx.set(ledgerRef,{productId,productName:product.name,batchId:batchRef.id,batchNo,type:"PURCHASE_IN",quantity:totalQty,referenceId:purchaseRef.id,createdAt:serverTimestamp()});
  tx.update(productRef,{stockQty:currentStock+totalQty,updatedAt:serverTimestamp()});
 });
 $("purchaseForm").reset();$("purchaseDate").value=new Date().toISOString().slice(0,10);$("purchaseStatus").textContent="";await refreshAll();toast("Stock inward saved with a separate batch record.");
 }catch(err){$("purchaseStatus").textContent=err.message||"Save failed";console.error(err);}});


function expirySortKey(value){
 const parts=String(value||"").split("/");
 if(parts.length!==2)return "999999";
 const month=Number(parts[0]);let year=Number(parts[1]);
 if(!Number.isInteger(month)||month<1||month>12||!Number.isInteger(year))return "999999";
 if(year<100)year+=2000;
 return String(year).padStart(4,"0")+String(month).padStart(2,"0");
}
function invoiceItemRow(){
 const wrap=document.createElement("div");wrap.className="invoice-item";
 wrap.innerHTML='<label>Product<select class="line-product" required><option value="">Choose product</option>'+state.products.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+' ('+esc(p.pack)+')</option>').join("")+'</select></label><label>Qty<input class="line-qty" type="number" min="1" step="1" value="1" required></label><label>Free<input class="line-free" type="number" min="0" step="1" value="0"></label><label>Rate ₹<input class="line-rate" type="number" min="0" step=".01" required></label><label>Discount %<input class="line-discount" type="number" min="0" max="100" step=".01" value="0"></label><button type="button" class="remove-line outline" aria-label="Remove item">Remove</button>';
 const product=wrap.querySelector(".line-product");
 product.addEventListener("change",()=>{const p=state.products.find(x=>x.id===product.value);wrap.querySelector(".line-rate").value=p?Number(p.pts||0).toFixed(2):"";calculateInvoice();});
 wrap.querySelectorAll("input").forEach(el=>el.addEventListener("input",calculateInvoice));
 wrap.querySelector(".remove-line").addEventListener("click",()=>{wrap.remove();calculateInvoice();});
 $("invoiceItems").appendChild(wrap);calculateInvoice();
}
function getInvoiceLines(){
 return [...document.querySelectorAll(".invoice-item")].map(row=>{
  const product=state.products.find(p=>p.id===row.querySelector(".line-product").value);
  return {product,productId:product?.id||"",name:product?.name||"",pack:product?.pack||"",qty:Number(row.querySelector(".line-qty").value),freeQty:Number(row.querySelector(".line-free").value),rate:Number(row.querySelector(".line-rate").value),discPct:Number(row.querySelector(".line-discount").value),gstRate:Number(product?.gstRate||5)};
 }).filter(x=>x.productId);
}
function calculateInvoice(){
 const lines=getInvoiceLines();let taxable=0,gst=0;
 lines.forEach(x=>{const base=x.qty*x.rate*(1-x.discPct/100);taxable+=base;gst+=base*x.gstRate/100;});
 const interstate=$("invoiceState")?.value==="OTHER";
 $("invoiceTotals").innerHTML='<div>Taxable value <strong>'+money(taxable)+'</strong></div><div>'+(interstate?'IGST':'CGST + SGST')+' <strong>'+money(gst)+'</strong></div><div class="grand-total">Invoice total <strong>'+money(taxable+gst)+'</strong></div>';
 return {lines,taxable,gst,total:taxable+gst};
}
function renderInvoiceList(){
 const rows=state.invoices.slice().sort((a,b)=>(b.invoiceDate||"").localeCompare(a.invoiceDate||"")).slice(0,40);
 $("invoicesBody").innerHTML=rows.map(x=>'<tr><td>'+esc(x.invoiceNo)+'</td><td>'+esc(x.invoiceDate)+'</td><td>'+esc(x.firm)+'</td><td>'+money(x.taxableTotal)+'</td><td>'+money(x.gstTotal)+'</td><td><strong>'+money(x.grandTotal)+'</strong></td><td><button class="small-action" data-print-invoice="'+esc(x.id)+'">Print preview</button></td></tr>').join("")||'<tr><td colspan="6">No invoices recorded yet.</td></tr>';
}
function renderReceiptList(){
 const rows=state.receipts.slice().sort((a,b)=>(b.receiptDate||"").localeCompare(a.receiptDate||"")).slice(0,40);
 $("receiptsBody").innerHTML=rows.map(x=>'<tr><td>'+esc(x.receiptDate)+'</td><td>'+esc(x.firm)+'</td><td>'+money(x.amount)+'</td><td>'+esc(x.mode)+'</td><td>'+esc(x.note)+'</td></tr>').join("")||'<tr><td colspan="5">No receipts recorded yet.</td></tr>';
}

function renderSalesReport(){
 const month=$("reportMonth")?.value||new Date().toISOString().slice(0,7);
 const invoices=state.invoices.filter(x=>String(x.invoiceDate||"").startsWith(month));
 const taxable=invoices.reduce((s,x)=>s+Number(x.taxableTotal||0),0);
 const profit=invoices.reduce((s,x)=>s+Number(x.grossProfit||0),0);
 const qty=invoices.reduce((s,x)=>s+(x.items||[]).reduce((a,i)=>a+Number(i.qty||0),0),0);
 $("reportSales").textContent=money(taxable);$("reportProfit").textContent=money(profit);$("reportQty").textContent=qty.toLocaleString("en-IN");$("reportCount").textContent=invoices.length;
 const products={};
 invoices.forEach(inv=>(inv.items||[]).forEach(item=>{
  if(!products[item.productId])products[item.productId]={name:item.name,qty:0,sales:0,profit:0};
  products[item.productId].qty+=Number(item.qty||0);
  products[item.productId].sales+=Number(item.taxable||0);
  products[item.productId].profit+=Number(item.grossProfit||0);
 }));
 $("productReportBody").innerHTML=Object.values(products).sort((a,b)=>b.sales-a.sales).map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+x.qty+'</td><td>'+money(x.sales)+'</td><td>'+money(x.profit)+'</td></tr>').join("")||'<tr><td colspan="4">No sales for this month.</td></tr>';
}

function renderBatchList(){
 const current=String(new Date().getFullYear()).padStart(4,"0")+String(new Date().getMonth()+1).padStart(2,"0");
 const rows=state.batches.slice().sort((x,y)=>expirySortKey(x.expiry).localeCompare(expirySortKey(y.expiry)));
 $("batchesBody").innerHTML=rows.map(b=>{const key=expirySortKey(b.expiry),expired=key==="999999"||key<current;return '<tr><td>'+esc(b.productName)+'</td><td>'+esc(b.batchNo)+'</td><td>'+esc(b.expiry)+'</td><td>'+Number(b.billedQty||0)+'</td><td>'+Number(b.freeQty||0)+'</td><td>'+Number(b.availableQty||0)+'</td><td>'+money(b.rate)+'</td><td>'+(expired?'<strong>Expired / verify</strong>':'Usable by expiry date')+'</td></tr>';}).join("")||'<tr><td colspan="8">No stock batches recorded.</td></tr>';
}


function renderCompanySettings(){
 const v=state.settings.find(x=>x.id==="company_profile")||{};
 $("sellerLegalName").value=v.legalName||"Meditrue Pharmaceuticals";
 $("sellerGstin").value=v.gstin||"";
 $("sellerAddress").value=v.address||"";
 $("sellerState").value=v.state||"Maharashtra";
 $("sellerStateCode").value=v.stateCode||"27";
 $("sellerPhone").value=v.phone||"";
 $("sellerEmail").value=v.email||"";
 $("sellerDrugLicence").value=v.drugLicence||"";
 $("invoiceTerms").value=v.terms||"";
}
$("companySettingsForm").addEventListener("submit",async e=>{
 e.preventDefault();
 try{
  const data={legalName:$("sellerLegalName").value.trim(),gstin:$("sellerGstin").value.trim().toUpperCase(),address:$("sellerAddress").value.trim(),state:$("sellerState").value.trim(),stateCode:$("sellerStateCode").value.trim(),phone:$("sellerPhone").value.trim(),email:$("sellerEmail").value.trim(),drugLicence:$("sellerDrugLicence").value.trim(),terms:$("invoiceTerms").value.trim(),updatedAt:serverTimestamp()};
  if(!data.legalName||!data.address||!data.state||!data.stateCode)throw new Error("Enter legal name, address and state details.");
  await setDoc(doc(db,"settings","company_profile"),data,{merge:true});await refreshAll();toast("Seller profile saved.");
 }catch(err){toast(err.message||"Could not save seller profile.");}
});

function renderPartyLedger(){
 const totals={};
 state.customers.forEach(c=>totals[c.id]={firm:c.firm,billed:0,paid:0});
 state.invoices.forEach(x=>{if(!totals[x.customerId])totals[x.customerId]={firm:x.firm,billed:0,paid:0};totals[x.customerId].billed+=Number(x.grandTotal||0);});
 state.receipts.forEach(x=>{if(!totals[x.customerId])totals[x.customerId]={firm:x.firm,billed:0,paid:0};totals[x.customerId].paid+=Number(x.amount||0);});
 $("ledgerBody").innerHTML=Object.values(totals).sort((a,b)=>a.firm.localeCompare(b.firm)).map(x=>'<tr><td>'+esc(x.firm)+'</td><td>'+money(x.billed)+'</td><td>'+money(x.paid)+'</td><td><strong>'+money(x.billed-x.paid)+'</strong></td></tr>').join("")||'<tr><td colspan="4">No customer ledger data yet.</td></tr>';
}
$("invoiceDate").value=new Date().toISOString().slice(0,10);
$("receiptDate").value=new Date().toISOString().slice(0,10);
$("addInvoiceItem").addEventListener("click",invoiceItemRow);
$("invoiceState").addEventListener("change",calculateInvoice);
$("refreshReports").addEventListener("click",refreshAll);
$("refreshBatchStock").addEventListener("click",refreshAll);
$("reportMonth").value=new Date().toISOString().slice(0,7);
$("reportMonth").addEventListener("change",renderSalesReport);
$("invoiceForm").addEventListener("submit",async e=>{
 e.preventDefault();$("invoiceStatus").textContent="Checking batches and saving…";
 try{
  const customer=state.customers.find(x=>x.id===$("invoiceCustomer").value);
  const calc=calculateInvoice(),paidNow=Number($("invoicePaid").value||0);
  if(!customer)throw new Error("Choose a saved customer.");
  if(!calc.lines.length)throw new Error("Add at least one product.");
  if(new Set(calc.lines.map(x=>x.productId)).size!==calc.lines.length)throw new Error("Add each product only once per invoice.");
  if(calc.lines.some(x=>!Number.isInteger(x.qty)||x.qty<1||!Number.isInteger(x.freeQty)||x.freeQty<0||!Number.isFinite(x.rate)||x.rate<0||!Number.isFinite(x.discPct)||x.discPct<0||x.discPct>100))throw new Error("Check item quantities, rates and discounts.");
  if(!Number.isFinite(paidNow)||paidNow<0||paidNow>calc.total+0.01)throw new Error("Amount received must be between zero and invoice total.");
  const invoiceRef=doc(collection(db,"invoices"));
  const invoiceDate=$("invoiceDate").value;
  const dateParts=invoiceDate.split("-").map(Number);
  if(dateParts.length!==3||!dateParts.every(Number.isInteger))throw new Error("Enter a valid invoice date.");
  const [invoiceYear,invoiceMonth]=dateParts;
  const financialYear=invoiceMonth>=4?invoiceYear+"-"+String(invoiceYear+1).slice(-2):(invoiceYear-1)+"-"+String(invoiceYear).slice(-2);
  const sequenceRef=doc(db,"settings","invoice_sequence");
  let invoiceNo="";
  await runTransaction(db,async tx=>{
   const sequenceSnap=await tx.get(sequenceRef);
   const storedSequence=sequenceSnap.exists()?sequenceSnap.data():{};
   const nextNumber=storedSequence.financialYear===financialYear?Number(storedSequence.nextNumber||1):1;
   if(!Number.isInteger(nextNumber)||nextNumber<1)throw new Error("Invoice sequence is invalid. Ask the administrator to review settings.");
   invoiceNo="MT/"+financialYear+"/"+String(nextNumber).padStart(4,"0");
   const prepared=[];
   for(const line of calc.lines){
    const productRef=doc(db,"products",line.productId);
    const productSnap=await tx.get(productRef);
    if(!productSnap.exists())throw new Error("Product no longer exists: "+line.name);
    const batchQuery=query(collection(db,"stock_batches"),where("productId","==",line.productId));
    const batchSnap=await tx.get(batchQuery);
    const currentExpiryKey=String(new Date().getFullYear()).padStart(4,"0")+String(new Date().getMonth()+1).padStart(2,"0");
    const batches=batchSnap.docs.map(d=>({ref:d.ref,id:d.id,...d.data()})).filter(b=>Number(b.availableQty||0)>0&&expirySortKey(b.expiry)!=="999999"&&expirySortKey(b.expiry)>=currentExpiryKey).sort((a,b)=>expirySortKey(a.expiry).localeCompare(expirySortKey(b.expiry)));
    const needed=line.qty+line.freeQty;
    const batchAvailable=batches.reduce((s,b)=>s+Number(b.availableQty||0),0);
    const summaryStock=Number(productSnap.data().stockQty||0);
    if(batchAvailable<needed)throw new Error("Insufficient non-expired batch stock for "+line.name+". Available: "+batchAvailable+", required: "+needed+". Expired or invalid-expiry batches are not billable.");
    if(summaryStock<needed)throw new Error("Product stock summary is lower than batch stock needed for "+line.name+". Reconcile opening stock before billing.");
    prepared.push({line,productRef,productSnap,batches});
   }
   tx.set(sequenceRef,{financialYear,nextNumber:nextNumber+1,updatedAt:serverTimestamp()},{merge:true});
   for(const item of prepared){
    let remaining=item.line.qty+item.line.freeQty,allocations=[];
    for(const b of item.batches){if(!remaining)break;const take=Math.min(remaining,Number(b.availableQty));if(take>0){allocations.push({batchId:b.id,batchNo:b.batchNo,expiry:b.expiry,quantity:take,rate:b.rate});tx.update(b.ref,{availableQty:Number(b.availableQty)-take,updatedAt:serverTimestamp()});remaining-=take;}}
    const cogs=allocations.reduce((sum,a)=>sum+(a.quantity*Number(a.rate||0)),0);
    item.line.cogs=Number(cogs.toFixed(2));
    item.line.grossProfit=Number((item.line.qty*item.line.rate*(1-item.line.discPct/100)-cogs).toFixed(2));
    tx.update(item.productRef,{stockQty:Number(item.productSnap.data().stockQty||0)-(item.line.qty+item.line.freeQty),updatedAt:serverTimestamp()});
    const ledgerRef=doc(collection(db,"stock_ledger"));
    tx.set(ledgerRef,{productId:item.line.productId,productName:item.line.name,type:"SALE_OUT",quantity:-(item.line.qty+item.line.freeQty),allocations,referenceId:invoiceRef.id,createdAt:serverTimestamp()});
    item.line.allocations=allocations;
   }
   tx.set(invoiceRef,{invoiceNo,invoiceDate:$("invoiceDate").value,customerId:customer.id,firm:customer.firm,phone:customer.phone||"",gstin:customer.gstin||"",address:customer.address||"",stateCode:$("invoiceState").value,items:calc.lines.map(x=>({productId:x.productId,name:x.name,pack:x.pack,hsn:x.product?.hsn||"",qty:x.qty,freeQty:x.freeQty,rate:x.rate,discPct:x.discPct,gstRate:x.gstRate,taxable:Number((x.qty*x.rate*(1-x.discPct/100)).toFixed(2)),gstAmount:Number((x.qty*x.rate*(1-x.discPct/100)*x.gstRate/100).toFixed(2)),cogs:x.cogs,grossProfit:x.grossProfit,allocations:x.allocations})),taxableTotal:Number(calc.taxable.toFixed(2)),gstTotal:Number(calc.gst.toFixed(2)),cgstTotal:$("invoiceState").value==="27"?Number((calc.gst/2).toFixed(2)):0,sgstTotal:$("invoiceState").value==="27"?Number((calc.gst/2).toFixed(2)):0,igstTotal:$("invoiceState").value==="OTHER"?Number(calc.gst.toFixed(2)):0,cogsTotal:Number(calc.lines.reduce((s,x)=>s+Number(x.cogs||0),0).toFixed(2)),grossProfit:Number(calc.lines.reduce((s,x)=>s+Number(x.grossProfit||0),0).toFixed(2)),grandTotal:Number(calc.total.toFixed(2)),paidNow:Number(paidNow.toFixed(2)),createdAt:serverTimestamp()});
   if(paidNow>0){const receiptRef=doc(collection(db,"receipts"));tx.set(receiptRef,{customerId:customer.id,firm:customer.firm,amount:Number(paidNow.toFixed(2)),receiptDate:$("invoiceDate").value,mode:"Received with invoice",note:"Against "+invoiceNo,invoiceId:invoiceRef.id,createdAt:serverTimestamp()});}
  });
  $("invoiceForm").reset();$("invoiceItems").innerHTML="";$("invoiceDate").value=new Date().toISOString().slice(0,10);$("invoicePaid").value="0";$("invoiceTotals").textContent="Add an item to calculate invoice totals.";await refreshAll();$("invoiceStatus").textContent="";toast("Invoice "+invoiceNo+" saved; batch stock deducted.");
 }catch(err){$("invoiceStatus").textContent=err.message||"Invoice save failed";console.error(err);}
});

function printInvoicePreview(invoiceId){
 const inv=state.invoices.find(x=>x.id===invoiceId);if(!inv){toast("Invoice not found.");return;}const seller=state.settings.find(x=>x.id==="company_profile")||{};
 const popup=window.open("","_blank","width=900,height=700");if(!popup){toast("Allow pop-ups to print the invoice preview.");return;}
 const rows=(inv.items||[]).map((it,i)=>'<tr><td>'+(i+1)+'</td><td>'+esc(it.name)+'<br><small>'+esc(it.pack||"")+'</small></td><td>'+esc(it.hsn||"")+'</td><td>'+it.qty+'</td><td>'+it.freeQty+'</td><td>'+money(it.rate)+'</td><td>'+money(it.taxable)+'</td><td>'+Number(it.gstRate||0)+'%</td><td>'+money(it.gstAmount||0)+'</td></tr>').join("");
 popup.document.write('<!doctype html><html><head><meta charset="utf-8"><title>'+esc(inv.invoiceNo)+'</title><style>body{font:14px Arial,sans-serif;color:#172b36;margin:28px}h1{margin:0 0 4px}.warning{border:2px solid #a65b00;color:#8a4d00;padding:10px;text-align:center;font-weight:bold;margin:16px 0}.meta{display:flex;justify-content:space-between;margin:18px 0}.box{border:1px solid #ccd6da;padding:12px;width:46%}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{border:1px solid #ccd6da;padding:8px;text-align:left}th{background:#eef3f5}.totals{margin:18px 0 0 auto;width:280px}.totals div{display:flex;justify-content:space-between;padding:5px;border-bottom:1px solid #ddd}.muted{color:#647780;font-size:12px}@media print{button{display:none}}</style></head><body><h1>'+esc(seller.legalName||"Meditrue Pharmaceuticals")+'</h1><div class="muted">'+esc(seller.address||"Seller address not configured")+' · GSTIN: '+esc(seller.gstin||"Not configured")+' · State: '+esc(seller.state||"Not configured")+' ('+esc(seller.stateCode||"")+') · Phone: '+esc(seller.phone||"")+' · Email: '+esc(seller.email||"")+' · Drug licence: '+esc(seller.drugLicence||"")+'</div><div class="warning">PREVIEW ONLY — NOT A VALID TAX INVOICE</div><div class="meta"><div class="box"><b>Bill to</b><br>'+esc(inv.firm)+'<br>'+esc(inv.address||"")+'<br>'+esc(inv.phone||"")+'<br>GSTIN: '+esc(inv.gstin||"")+'</div><div class="box"><b>Invoice</b><br>No: '+esc(inv.invoiceNo)+'<br>Date: '+esc(inv.invoiceDate)+'<br>Place of supply: '+(inv.stateCode==="27"?"Maharashtra":"Outside Maharashtra")+'</div></div><table><thead><tr><th>#</th><th>Product</th><th>HSN</th><th>Qty</th><th>Free</th><th>Rate</th><th>Taxable</th><th>GST</th><th>GST Amt</th></tr></thead><tbody>'+rows+'</tbody></table><div class="totals"><div><span>Taxable</span><b>'+money(inv.taxableTotal)+'</b></div><div><span>GST</span><b>'+money(inv.gstTotal)+'</b></div><div><span>Total</span><b>'+money(inv.grandTotal)+'</b></div><div><span>Received</span><b>'+money(inv.paidNow)+'</b></div><div><span>Balance</span><b>'+money(Number(inv.grandTotal||0)-Number(inv.paidNow||0))+'</b></div></div><p class="muted">'+esc(seller.terms||"")+'</p><p class="muted">This preview is for layout checking only. Verify seller details, tax treatment, place of supply, statutory particulars and invoice numbering with your accountant before production use.</p><button onclick="window.print()">Print preview</button></body></html>');
 popup.document.close();
}
$("invoicesBody").addEventListener("click",e=>{const id=e.target.dataset.printInvoice;if(id)printInvoicePreview(id);});

$("receiptForm").addEventListener("submit",async e=>{
 e.preventDefault();$("receiptStatus").textContent="Saving…";
 try{const customer=state.customers.find(x=>x.id===$("receiptCustomer").value),amount=Number($("receiptAmount").value);if(!customer)throw new Error("Choose a saved customer.");if(!Number.isFinite(amount)||amount<=0)throw new Error("Enter a valid receipt amount.");
 const receiptDate=$("receiptDate").value;
 await runTransaction(db,async tx=>{
  const invoiceQuery=query(collection(db,"invoices"),where("customerId","==",customer.id));
  const receiptQuery=query(collection(db,"receipts"),where("customerId","==",customer.id));
  const [invoiceSnap,receiptSnap]=await Promise.all([tx.get(invoiceQuery),tx.get(receiptQuery)]);
  const invoiceRows=invoiceSnap.docs.map(d=>({id:d.id,ref:d.ref,...d.data()})).sort((x,y)=>(x.invoiceDate||"").localeCompare(y.invoiceDate||""));
  const paidByInvoice={};
  receiptSnap.docs.forEach(d=>{const rec=d.data();if(rec.invoiceId)paidByInvoice[rec.invoiceId]=(paidByInvoice[rec.invoiceId]||0)+Number(rec.amount||0);(rec.allocations||[]).forEach(al=>{paidByInvoice[al.invoiceId]=(paidByInvoice[al.invoiceId]||0)+Number(al.amount||0);});});
  let remaining=Number(amount.toFixed(2));const allocations=[];
  for(const inv of invoiceRows){const due=Math.max(0,Number(inv.grandTotal||0)-Number(paidByInvoice[inv.id]||0));const part=Math.min(due,remaining);if(part>0){allocations.push({invoiceId:inv.id,invoiceNo:inv.invoiceNo,amount:Number(part.toFixed(2))});remaining=Number((remaining-part).toFixed(2));}if(remaining<=0)break;}
  const receiptRef=doc(collection(db,"receipts"));
  tx.set(receiptRef,{customerId:customer.id,firm:customer.firm,amount:Number(amount.toFixed(2)),receiptDate,mode:$("receiptMode").value,note:$("receiptNote").value.trim(),allocations,unallocatedAmount:remaining,createdAt:serverTimestamp()});
 });
 $("receiptForm").reset();$("receiptDate").value=new Date().toISOString().slice(0,10);$("receiptStatus").textContent="";await refreshAll();toast("Receipt saved.");
 }catch(err){$("receiptStatus").textContent=err.message||"Receipt save failed";console.error(err);}
});
