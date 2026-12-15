import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDocs, getDoc, setDoc, addDoc, serverTimestamp, writeBatch } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Firebase web configuration identifies the project; access is enforced by Authentication and Firestore Rules.
const firebaseConfig = {
  apiKey: "AIzaSyANx5rnN4Wz38oswCOC-HbQH_7UnvC0vzE",
  authDomain: "meditrue-erp.firebaseapp.com",
  projectId: "meditrue-erp",
  storageBucket: "meditrue-erp.firebasestorage.app",
  messagingSenderId: "102859430763",
  appId: "1:102859430763:web:1df31b70b926c78585ca2e"
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const $ = id => document.getElementById(id);
const state = { user:null, products:[], customers:[], purchases:[] };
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
 [state.products,state.customers,state.purchases]=await Promise.all([readAll("products"),readAll("customers"),readAll("purchases")]);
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
}
$("newProduct").addEventListener("click",()=>{$("productForm").reset();$("productId").value="";$("productForm").classList.remove("hidden");});
$("cancelProduct").addEventListener("click",()=>$("productForm").classList.add("hidden"));
$("productsBody").addEventListener("click",e=>{const id=e.target.dataset.editProduct;if(!id)return;const p=state.products.find(x=>x.id===id);if(!p)return;$("productId").value=id;$("productName").value=p.name||"";$("productPack").value=p.pack||"";$("productHsn").value=p.hsn||"30049099";$("productGst").value=String(p.gstRate||5);$("productMrp").value=p.mrp||0;$("productPts").value=p.pts||0;$("productMin").value=p.minSell||0;$("productCost").value="";$("productCost").placeholder="Re-enter cost to update";$("productForm").classList.remove("hidden");});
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
 const totalQty=billedQty+freeQty,batchRef=doc(collection(db,"stock_batches")),purchaseRef=doc(collection(db,"purchases")),ledgerRef=doc(collection(db,"stock_ledger")),productRef=doc(db,"products",productId);
 const batch=writeBatch(db);
 batch.set(batchRef,{productId,productName:product.name,batchNo:$("batchNo").value.trim().toUpperCase(),expiry:$("expiry").value.trim(),billedQty,freeQty,availableQty:totalQty,rate,supplier:$("supplier").value.trim(),supplierInvoice:$("supplierInvoice").value.trim(),purchaseDate:$("purchaseDate").value,createdAt:serverTimestamp()});
 batch.set(purchaseRef,{supplier:$("supplier").value.trim(),supplierInvoice:$("supplierInvoice").value.trim(),purchaseDate:$("purchaseDate").value,productId,productName:product.name,batchNo:$("batchNo").value.trim().toUpperCase(),expiry:$("expiry").value.trim(),billedQty,freeQty,totalQty,rate,purchaseValue:Number((billedQty*rate).toFixed(2)),createdAt:serverTimestamp()});
 batch.set(ledgerRef,{productId,productName:product.name,batchId:batchRef.id,batchNo:$("batchNo").value.trim().toUpperCase(),type:"PURCHASE_IN",quantity:totalQty,referenceId:purchaseRef.id,createdAt:serverTimestamp()});
 batch.update(productRef,{stockQty:Number(product.stockQty||0)+totalQty,updatedAt:serverTimestamp()});
 await batch.commit();$("purchaseForm").reset();$("purchaseDate").value=new Date().toISOString().slice(0,10);$("purchaseStatus").textContent="";await refreshAll();toast("Stock inward saved with a separate batch record.");
 }catch(err){$("purchaseStatus").textContent=err.message||"Save failed";console.error(err);}});
