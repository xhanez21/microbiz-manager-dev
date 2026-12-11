import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { SignInButton, SignUpButton, UserButton, useAuth, useUser } from "@clerk/react";
import "./App.css";

type Business = { id: string; name: string; address?: string | null; phone?: string | null; email?: string | null };
type Branch = { id: string; name: string; address?: string | null; phone?: string | null; email?: string | null; is_active?: number };
type Product = { id: string; name: string; sku?: string | null; price: number; cost: number };
type StockItem = Product & { product_id: string; quantity: number };
type Sale = { id: string; receipt_number: string; total: number; payment_method: string; created_at: string; status: string; branch_id?: string; branch_name?: string };
type Expense = { id: string; category: string; description: string; amount: number; expense_date: string };
type DashboardData = { today_sales: number; sales_count: number; today_expenses: number; estimated_profit: number; product_count: number; low_stock_count: number };
type IntelligenceInsight = { type: string; severity: "urgent" | "warning"; title: string; product_id: string; product_name: string; branch_id: string; branch_name: string; current_stock: number; sold_last_7: number; sold_previous_7: number; daily_rate: number; days_cover: number | null; reason: string };
type Module = "Dashboard" | "Products" | "Inventory" | "Sales" | "Expenses" | "Reports" | "Branches" | "Support" | "Settings";
type Theme = "light" | "dark" | "gray";

const API_URL = (import.meta.env.VITE_API_URL || "https://microbiz-manager-dev-api.xhanez21.workers.dev").replace(/\/$/, "");
const nav: Module[] = ["Dashboard", "Products", "Inventory", "Sales", "Expenses", "Reports", "Branches", "Support", "Settings"];

function money(value: number) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "PHP" }).format(Number(value || 0));
}

function normalizeProductCode(value: string | null | undefined) {
  return String(value || "").trim().toLocaleUpperCase();
}

function App() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user, isLoaded: userLoaded } = useUser();
  const [apiStatus, setApiStatus] = useState("Waiting for sign-in");

  if (!isLoaded || !userLoaded) return <div className="auth-screen"><div className="auth-card"><div className="brand-mark">M</div><h1>MicroBiz Manager</h1><p>Loading secure sign-in…</p></div></div>;
  if (!isSignedIn) return <div className="auth-screen"><div className="auth-card">
    <div className="brand-mark auth-mark">M</div><p className="eyebrow">BUSINESS MANAGEMENT WORKSPACE</p>
    <h1>Welcome to MicroBiz</h1><p className="auth-copy">Sign in to manage your business workspace.</p>
    <SignInButton mode="modal"><button className="auth-primary">Sign in</button></SignInButton>
    <SignUpButton mode="modal"><button className="auth-secondary">Create owner account</button></SignUpButton>
    <small className="auth-footnote">Secure account access powered by Clerk.</small>
  </div></div>;

  return <><div className="auth-session-bar"><span>Signed in as <strong>{user?.fullName || user?.primaryEmailAddress?.emailAddress || "Owner"}</strong></span><span className="api-status">{apiStatus}</span><UserButton /></div><Workspace getToken={getToken} onApiStatus={setApiStatus} /></>;
}

function Workspace({ getToken, onApiStatus }: { getToken: () => Promise<string | null>; onApiStatus: (value: string) => void }) {
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [businessId, setBusinessId] = useState("");
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [active, setActive] = useState<Module>("Dashboard");
  const [jumpToAlerts, setJumpToAlerts] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  useEffect(() => {
    if (!jumpToAlerts || active !== "Dashboard") return;
    document.getElementById("business-intelligence-alerts")?.scrollIntoView({ behavior: "smooth", block: "start" });
    setJumpToAlerts(false);
  }, [active, jumpToAlerts]);
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = window.localStorage.getItem("microbiz-theme");
    return saved === "dark" || saved === "gray" ? saved : "light";
  });
  useEffect(() => { window.localStorage.setItem("microbiz-theme", theme); }, [theme]);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [intelligence, setIntelligence] = useState<IntelligenceInsight[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [inventory, setInventory] = useState<StockItem[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [ownerPinConfigured, setOwnerPinConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [branchName, setBranchName] = useState("Main Branch");
  const [productForm, setProductForm] = useState({ name: "", sku: "", price: "", cost: "" });
  const [scannerTarget, setScannerTarget] = useState<"product" | "sale" | null>(null);
  const [stockForm, setStockForm] = useState({ product_id: "", quantity_change: "", notes: "" });
  const [saleForm, setSaleForm] = useState({ product_id: "", quantity: "1", payment_method: "cash" });
  const [expenseForm, setExpenseForm] = useState({ category: "Operating", description: "", amount: "", payment_method: "cash" });

  const api = useCallback(async (path: string, options: RequestInit = {}) => {
    const token = await getToken();
    if (!token) throw new Error("Your sign-in session has expired. Please sign in again.");
    const response = await fetch(API_URL + path, {
      ...options,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  }, [getToken]);

  const refresh = useCallback(async (selectedBusiness = businessId, selectedBranch = branchId) => {
    if (!selectedBusiness) return;
    const [dash, productData, branchData, saleData, expenseData, intelligenceData, pinStatus] = await Promise.all([
      api(`/api/dashboard?business_id=${encodeURIComponent(selectedBusiness)}${selectedBranch ? `&branch_id=${encodeURIComponent(selectedBranch)}` : ""}`),
      api(`/api/products?business_id=${encodeURIComponent(selectedBusiness)}`),
      api(`/api/branches?business_id=${encodeURIComponent(selectedBusiness)}`),
      api(`/api/sales?business_id=${encodeURIComponent(selectedBusiness)}`),
      api(`/api/expenses?business_id=${encodeURIComponent(selectedBusiness)}`),
      api(`/api/intelligence?business_id=${encodeURIComponent(selectedBusiness)}${selectedBranch ? `&branch_id=${encodeURIComponent(selectedBranch)}` : ""}`),
      api(`/api/security/owner-pin/status?business_id=${encodeURIComponent(selectedBusiness)}`)
    ]);
    setDashboard(dash);
    setIntelligence(intelligenceData.insights || []);
    setProducts(productData.products || []);
    setBranches(branchData.branches || []);
    setSales(saleData.sales || []);
    setExpenses(expenseData.expenses || []);
    setOwnerPinConfigured(!!pinStatus.configured);
    const chosen = (branchData.branches || []).find((b: Branch) => b.id === selectedBranch) || (branchData.branches || [])[0];
    if (chosen && chosen.id !== branchId) setBranchId(chosen.id);
    if (chosen) {
      const stockData = await api(`/api/inventory?business_id=${encodeURIComponent(selectedBusiness)}&branch_id=${encodeURIComponent(chosen.id)}`);
      setInventory(stockData.inventory || []);
    } else setInventory([]);
  }, [api, businessId, branchId]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const data = await api("/api/businesses");
        if (!alive) return;
        const list = data.businesses || [];
        setBusinesses(list);
        if (list.length) setBusinessId(list[0].id);
        onApiStatus("Connected · owner verified");
      } catch (e) {
        if (alive) {
          setError(e instanceof Error ? e.message : "API connection failed");
          onApiStatus("API connection failed");
        }
      } finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [api, onApiStatus]);

  useEffect(() => {
    if (!businessId) return;
    let alive = true;
    setLoading(true);
    refresh(businessId, branchId).catch(e => { if (alive) setError(e instanceof Error ? e.message : "Could not load business data"); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [businessId, branchId, refresh]);

  const selectedBranch = useMemo(() => branches.find(b => b.id === branchId), [branches, branchId]);

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true); setError(""); setNotice("");
    try { await action(); setNotice(success); }
    catch (e) { setError(e instanceof Error ? e.message : "Something went wrong"); }
    finally { setBusy(false); }
  }

  async function createBusiness(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      const result = await api("/api/businesses", { method: "POST", body: JSON.stringify({ name: businessName, branch_name: branchName }) });
      setBusinesses([result.business]); setBusinessId(result.business.id); setBranchId(result.branch.id);
      setBusinessName("");
    }, "Your business workspace is ready.");
  }
  async function createProduct(e: FormEvent) {
    e.preventDefault();
    const enteredCode = normalizeProductCode(productForm.sku);
    const duplicate = enteredCode ? products.find(product => normalizeProductCode(product.sku) === enteredCode) : undefined;
    if (duplicate) {
      setError(`The code ${productForm.sku} is already assigned to ${duplicate.name}. Select the existing product instead of creating a duplicate.`);
      setNotice("");
      return;
    }
    await run(async () => {
      await api("/api/products", { method: "POST", body: JSON.stringify({ business_id: businessId, ...productForm, price: Number(productForm.price), cost: Number(productForm.cost || 0) }) });
      setProductForm({ name: "", sku: "", price: "", cost: "" }); await refresh();
    }, "Product saved.");
  }
  async function adjustStock(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      await api("/api/inventory/adjust", { method: "POST", body: JSON.stringify({ business_id: businessId, branch_id: branchId, ...stockForm, quantity_change: Number(stockForm.quantity_change), movement_type: Number(stockForm.quantity_change) > 0 ? "stock_in" : "stock_out" }) });
      setStockForm({ product_id: "", quantity_change: "", notes: "" }); await refresh();
    }, "Inventory updated.");
  }
  async function recordSale(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      await api("/api/sales", { method: "POST", body: JSON.stringify({ business_id: businessId, branch_id: branchId, payment_method: saleForm.payment_method, items: [{ product_id: saleForm.product_id, quantity: Number(saleForm.quantity) }] }) });
      setSaleForm({ product_id: "", quantity: "1", payment_method: "cash" }); await refresh();
    }, "Sale recorded and stock deducted.");
  }
  async function recordExpense(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      await api("/api/expenses", { method: "POST", body: JSON.stringify({ business_id: businessId, branch_id: branchId, ...expenseForm, amount: Number(expenseForm.amount) }) });
      setExpenseForm({ category: "Operating", description: "", amount: "", payment_method: "cash" }); await refresh();
    }, "Expense saved.");
  }


  async function archiveProduct(product: Product) {
    if (!window.confirm(`Archive "${product.name}"? It will be hidden from active product and inventory lists. Historical records will remain.`)) return;
    await run(async () => { await api(`/api/products/${encodeURIComponent(product.id)}/archive`, { method: "POST", body: JSON.stringify({ reason: "Archived from product catalog" }) }); await refresh(); }, "Product archived. Historical records were preserved.");
  }
  async function clearInventory(item: StockItem) {
    if (Number(item.quantity) <= 0) return;
    if (!window.confirm(`Clear all ${item.quantity} units of "${item.name}" from ${selectedBranch?.name || "this branch"}? This creates a stock movement record.`)) return;
    await run(async () => { await api("/api/inventory/clear", { method: "POST", body: JSON.stringify({ business_id: businessId, branch_id: branchId, product_id: item.product_id }) }); await refresh(); }, "Inventory cleared and recorded.");
  }
  async function configureOwnerPin() {
    const oldPin = ownerPinConfigured ? window.prompt("Enter your current owner PIN.") : null;
    if (ownerPinConfigured && oldPin === null) return;
    const pin = window.prompt("Create a new 6–12 digit owner PIN. Keep it private.");
    if (pin === null) return;
    const confirmPin = window.prompt("Enter the new owner PIN again to confirm.");
    if (confirmPin === null) return;
    if (pin !== confirmPin) { setError("The new PIN entries do not match."); return; }
    await run(async () => { await api("/api/security/owner-pin", { method: "PUT", body: JSON.stringify({ business_id: businessId, pin, ...(ownerPinConfigured ? { old_pin: oldPin } : {}) }) }); setOwnerPinConfigured(true); }, "Owner PIN saved securely.");
  }

  async function voidSale(sale: Sale) {
    if (sale.status !== "completed") return;
    if (!ownerPinConfigured) { setError("Set an owner PIN before voiding a sale."); return; }
    if (!window.confirm(`Void receipt ${sale.receipt_number}? Its sold quantities will be returned to inventory. This cannot be undone.`)) return;
    const pin = window.prompt("Enter your owner PIN to authorize this void.");
    if (pin === null) return;
    const reason = window.prompt("Why is this sale being voided?");
    if (reason === null) return;
    await run(async () => { await api(`/api/sales/${encodeURIComponent(sale.id)}/void`, { method: "POST", body: JSON.stringify({ pin, reason }) }); await refresh(); }, "Sale voided and stock restored.");
  }
  async function voidExpense(expense: Expense) {
    if (!window.confirm(`Void expense "${expense.description}" for ${money(expense.amount)}? It will be removed from active expense totals, but its record will be preserved.`)) return;
    await run(async () => { await api(`/api/expenses/${encodeURIComponent(expense.id)}/void`, { method: "POST", body: JSON.stringify({ reason: "Voided from expense history" }) }); await refresh(); }, "Expense voided. Historical record preserved.");
  }

  if (loading && !businesses.length) return <div className="loading-screen">Connecting to your secure business workspace…</div>;
  if (!businesses.length) return <div className="onboarding-wrap"><form className="onboarding-card" onSubmit={createBusiness}>
    <div className="brand-mark">M</div><p className="eyebrow">GET STARTED</p><h1>Create your business workspace</h1><p className="muted">Your records will be stored securely in your own business workspace.</p>
    <label>Business name<input required value={businessName} onChange={e => setBusinessName(e.target.value)} placeholder="e.g. Northside General Store" /></label>
    <label>First branch name<input required value={branchName} onChange={e => setBranchName(e.target.value)} /></label>
    {error && <div className="alert error">{error}</div>}<button className="primary-button full" disabled={busy}>{busy ? "Creating…" : "Create workspace"}</button>
  </form></div>;

  return <><div className={`app-shell theme-${theme}`}>
    <aside className="sidebar"><div className="brand"><div className="brand-mark">M</div><div><strong>MicroBiz</strong><span>MANAGER</span></div></div>
      <div className="nav-label">WORKSPACE</div><nav>{nav.map((item, i) => <button key={item} className={`nav-item ${active === item ? "active" : ""}`} onClick={() => setActive(item)}><span className="nav-icon">{["▦","▤","▥","↗","＋","▧","⌂","?","⚙"][i]}</span>{item}</button>)}</nav>
      <div className="sidebar-bottom"><div className="store-avatar">MB</div><div className="store-info"><strong>{businesses.find(b => b.id === businessId)?.name || "My Business"}</strong><span>Owner workspace</span></div><span className="online-dot" /></div>
    </aside>
    <main className="main-area"><header className="topbar"><div className="mobile-brand"><div className="brand-mark">M</div><strong>MicroBiz</strong></div><div className="breadcrumb">Workspace <span>/</span> {active}</div><div className="topbar-right">
      <select aria-label="Select business" value={businessId} onChange={e => { setBusinessId(e.target.value); setBranchId(""); }}><option value="">Select business</option>{businesses.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      <select aria-label="Select branch" value={branchId} onChange={e => setBranchId(e.target.value)}><option value="">All branches</option>{branches.filter(b => b.is_active !== 0).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      <div className="notification-wrap">
        <button type="button" className="notification-button" aria-label={`${intelligence.length} business intelligence alerts`} aria-expanded={notificationsOpen} aria-controls="notification-panel" title="View notifications" onClick={() => setNotificationsOpen(value => !value)}>🔔{intelligence.length > 0 && <span>{intelligence.length}</span>}</button>
        {notificationsOpen && <section className="notification-panel" id="notification-panel" aria-label="Notifications">
          <div className="notification-panel-heading"><div><strong>Notifications</strong><small>{intelligence.length ? `${intelligence.length} business alerts need your attention` : "Business alerts and updates"}</small></div><button type="button" className="notification-close" aria-label="Close notifications" onClick={() => setNotificationsOpen(false)}>×</button></div>
          {intelligence.length ? <div className="notification-items">{intelligence.map(item => <button type="button" className="notification-item" key={item.product_id + "-" + item.branch_id + "-" + item.type} onClick={() => { setNotificationsOpen(false); setJumpToAlerts(true); setActive("Dashboard"); }}>
            <span className={`notification-severity ${item.severity}`}>{item.severity === "urgent" ? "URGENT" : "REVIEW"}</span>
            <strong>{item.product_name}</strong><span className="notification-type">{item.title} · {item.branch_name}</span><small>{item.reason}</small>
          </button>)}</div> : <div className="notification-empty"><strong>You're all caught up.</strong><span>No business intelligence alerts for the selected branch.</span></div>}
          <button type="button" className="notification-view-all" onClick={() => { setNotificationsOpen(false); setJumpToAlerts(true); setActive("Dashboard"); }}>View Business Intelligence</button>
        </section>}
      </div>
    </div></header>
    <div className={`page-content page-${active.toLowerCase()}`}>
      <div className="live-notice"><span className="notice-dot" /> LIVE BUSINESS DATA</div>
      <section className="page-heading"><div><p className="eyebrow">BUSINESS MANAGEMENT</p><h1>{active}</h1><p className="subheading">{selectedBranch ? `Managing ${selectedBranch.name}` : "Your business overview across branches."}</p></div>{active === "Products" && <button className="primary-button" onClick={() => document.getElementById("product-name")?.focus()}>+ Add product</button>}</section>
      {error && <div className="alert error">{error}</div>}{notice && <div className="alert success">{notice}</div>}
      {loading && <div className="inline-loading">Refreshing records…</div>}
      {active === "Dashboard" && <DashboardView data={dashboard} sales={sales} insights={intelligence} branchId={branchId} onNavigate={setActive} />}
      {active === "Products" && <section className="module-grid"><div className="panel"><PanelTitle title="Add a product" subtitle="Create a product in your business catalog."/><form className="stack-form" onSubmit={createProduct}>
        <label>Product name<input id="product-name" required value={productForm.name} onChange={e=>setProductForm({...productForm,name:e.target.value})} placeholder="Product name"/></label>
        <label>Product code / Barcode<input value={productForm.sku} onChange={e=>setProductForm({...productForm,sku:e.target.value})} placeholder="Scan or enter barcode / SKU"/></label><button type="button" className="table-action" onClick={()=>setScannerTarget("product")}>▦ Scan product code with camera</button>{scannerTarget === "product" && <CameraCodeScanner onDetected={code=>{setProductForm(current=>({...current,sku:code}));setScannerTarget(null);const match=products.find(item=>normalizeProductCode(item.sku)===normalizeProductCode(code));setError(match?`This code already belongs to ${match.name}.`:"");setNotice(match?"Existing product detected. No new product was created.":"New code detected. Complete the details to register this product.");}} onClose={()=>setScannerTarget(null)}/>}
        {normalizeProductCode(productForm.sku) && products.some(item=>normalizeProductCode(item.sku)===normalizeProductCode(productForm.sku)) && <div className="alert error">Existing product found: <strong>{products.find(item=>normalizeProductCode(item.sku)===normalizeProductCode(productForm.sku))?.name}</strong>. Code: {productForm.sku}. This code cannot be registered again.</div>}
        <div className="form-row"><label>Selling price<input type="number" min="0" step="0.01" required value={productForm.price} onChange={e=>setProductForm({...productForm,price:e.target.value})}/></label><label>Unit cost<input type="number" min="0" step="0.01" value={productForm.cost} onChange={e=>setProductForm({...productForm,cost:e.target.value})}/></label></div><button className="primary-button" disabled={busy || (!!normalizeProductCode(productForm.sku) && products.some(item=>normalizeProductCode(item.sku)===normalizeProductCode(productForm.sku)))}>Save product</button>
      </form></div><div className="panel"><PanelTitle title="Product catalog" subtitle={`${products.length} products`}/><DataTable headers={["PRODUCT","SKU","PRICE","COST"]} rows={products.map(p=>[p.name,p.sku || "—",money(p.price),money(p.cost)])} empty="No products yet. Add your first product." actionLabel="Archive" onAction={i=>archiveProduct(products[i])} /></div></section>}
      {active === "Inventory" && <section className="module-grid"><div className="panel"><PanelTitle title="Adjust stock" subtitle="Add stock or record a stock reduction for the selected branch."/><form className="stack-form" onSubmit={adjustStock}>
        <label>Product<select required value={stockForm.product_id} onChange={e=>setStockForm({...stockForm,product_id:e.target.value})}><option value="">Select product</option>{products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Quantity change<input type="number" step="0.01" required value={stockForm.quantity_change} onChange={e=>setStockForm({...stockForm,quantity_change:e.target.value})} placeholder="Use a positive number to add, negative to remove"/></label>
        <label>Note (optional)<input value={stockForm.notes} onChange={e=>setStockForm({...stockForm,notes:e.target.value})}/></label><button className="primary-button" disabled={busy || !branchId}>Update stock</button>{!branchId&&<small className="form-hint">Select a branch first.</small>}
      </form></div><div className="panel"><PanelTitle title="Current inventory" subtitle={selectedBranch?.name || "Select a branch to view stock"}/><DataTable headers={["PRODUCT","SKU","ON HAND","SELLING PRICE"]} rows={inventory.map(p=>[p.name,p.sku||"—",String(p.quantity),money(p.price)])} empty="No inventory records yet. Add products and adjust stock." actionLabel="Clear stock" onAction={i=>clearInventory(inventory[i])} /></div></section>}
      {active === "Sales" && <section className="module-grid"><div className="panel"><PanelTitle title="Record a sale" subtitle="Choose a product and quantity. Stock is deducted automatically."/><form className="stack-form" onSubmit={recordSale}>
        <button type="button" className="table-action" onClick={()=>setScannerTarget("sale")}>▦ Scan product code</button>{scannerTarget === "sale" && <CameraCodeScanner onDetected={code=>{const match=products.find(item=>normalizeProductCode(item.sku)===normalizeProductCode(code));if(match){setSaleForm(current=>({...current,product_id:match.id}));setNotice(`${match.name} selected from scanned code.`);}else{setError(`No product is registered with code ${code}. Add the code in Products first.`);}setScannerTarget(null);}} onClose={()=>setScannerTarget(null)}/>}<label>Product<select required value={saleForm.product_id} onChange={e=>setSaleForm({...saleForm,product_id:e.target.value})}><option value="">Select product</option>{inventory.filter(p=>p.quantity>0).map(p=><option key={p.id} value={p.product_id}>{p.name} · {p.quantity} available · {money(p.price)}</option>)}</select></label>
        <label>Quantity<input type="number" min="0.01" step="0.01" required value={saleForm.quantity} onChange={e=>setSaleForm({...saleForm,quantity:e.target.value})}/></label>
        <label>Payment method<select value={saleForm.payment_method} onChange={e=>setSaleForm({...saleForm,payment_method:e.target.value})}><option value="cash">Cash</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option><option value="e_wallet">E-wallet</option></select></label>
        <button className="primary-button" disabled={busy || !branchId}>Complete sale</button>{!branchId&&<small className="form-hint">Select a branch first.</small>}
      </form></div><div className="panel"><PanelTitle title="Recent sales" subtitle="Completed transactions and void history"/><div className="security-pin-row"><span>{ownerPinConfigured ? "Owner PIN is configured." : "An owner PIN is required to void sales."}</span><button type="button" className="table-action" onClick={configureOwnerPin}>{ownerPinConfigured ? "Change PIN" : "Set owner PIN"}</button></div><DataTable headers={["RECEIPT","BRANCH","DATE","TOTAL","STATUS"]} rows={sales.map(s=>[s.receipt_number,s.branch_name||"—",new Date(s.created_at).toLocaleString(),money(s.total),s.status||"completed"])} empty="No sales recorded yet." actionLabel={i=>sales[i].status === "completed" ? "Void sale" : "Voided"} actionDisabled={i=>sales[i].status !== "completed"} onAction={i=>voidSale(sales[i])}/></div></section>}
      {active === "Expenses" && <section className="module-grid"><div className="panel"><PanelTitle title="Record an expense" subtitle="Track business spending by category."/><form className="stack-form" onSubmit={recordExpense}>
        <label>Category<select value={expenseForm.category} onChange={e=>setExpenseForm({...expenseForm,category:e.target.value})}><option>Operating</option><option>Supplies</option><option>Utilities</option><option>Rent</option><option>Transport</option><option>Payroll</option><option>Other</option></select></label>
        <label>Description<input required value={expenseForm.description} onChange={e=>setExpenseForm({...expenseForm,description:e.target.value})} placeholder="What was this expense for?"/></label>
        <label>Amount<input type="number" min="0.01" step="0.01" required value={expenseForm.amount} onChange={e=>setExpenseForm({...expenseForm,amount:e.target.value})}/></label>
        <label>Payment method<select value={expenseForm.payment_method} onChange={e=>setExpenseForm({...expenseForm,payment_method:e.target.value})}><option value="cash">Cash</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option><option value="e_wallet">E-wallet</option></select></label><button className="primary-button" disabled={busy}>Save expense</button>
      </form></div><div className="panel"><PanelTitle title="Expense history" subtitle={`${expenses.length} recorded expenses`}/><DataTable headers={["DESCRIPTION","CATEGORY","DATE","AMOUNT"]} rows={expenses.map(x=>[x.description,x.category,new Date(x.expense_date).toLocaleDateString(),money(x.amount)])} empty="No expenses recorded yet." actionLabel="Void" onAction={i=>voidExpense(expenses[i])}/></div></section>}
      {active === "Reports" && <section className="panel"><PanelTitle title="Business summary" subtitle="Current totals from saved records."/><div className="stats-grid"><Stat label="Sales today" value={money(dashboard?.today_sales||0)} note={`${dashboard?.sales_count||0} transactions`} tone="green"/><Stat label="Expenses today" value={money(dashboard?.today_expenses||0)} note="Saved expenses" tone="orange"/><Stat label="Estimated net today" value={money(dashboard?.estimated_profit||0)} note="Product costs and expenses deducted" tone="blue"/><Stat label="Low-stock items" value={String(dashboard?.low_stock_count||0)} note="At or below 5 units" tone="purple"/></div></section>}
      {active === "Branches" && <section className="panel"><PanelTitle title="Your branches" subtitle="Manage branch locations and contact details in Settings → Branch Management."/><DataTable headers={["BRANCH","ADDRESS","PHONE","EMAIL","STATUS"]} rows={branches.map(b=>[b.name,b.address||"—",b.phone||"—",b.email||"—",b.is_active===0?"Inactive":"Active"])} empty="No branches found."/></section>}
      {active === "Settings" && <SettingsView theme={theme} onThemeChange={setTheme} business={businesses.find(b => b.id === businessId)} branches={branches} selectedBranchId={branchId} api={api} onRefresh={refresh} onBusinessUpdated={updated => setBusinesses(current => current.map(item => item.id === updated.id ? updated : item))} ownerPinConfigured={ownerPinConfigured} onConfigurePin={configureOwnerPin} />}
      {active === "Support" && <SupportView api={api} businessId={businessId} />}
      <footer>MicroBiz Manager · Development Workspace · Your records are saved to your business database.</footer>
    </div></main>
  </div><AiSupportWidget api={api} businessId={businessId} branchId={branchId} onOpenSupport={() => setActive("Support")} /></>;
}



function CameraCodeScanner({ onDetected, onClose }: { onDetected: (code: string) => void; onClose: () => void }) {
  const videoRef = useState<{ current: HTMLVideoElement | null }>({ current: null })[0];
  const [scannerError, setScannerError] = useState("");
  const onDetectedRef = useState<{ current: (code: string) => void }>({ current: onDetected })[0];
  onDetectedRef.current = onDetected;

  useEffect(() => {
    let controls: { stop: () => void } | undefined;
    let stopped = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setScannerError("Camera access is unavailable in this browser. Enter the product code manually instead.");
      return;
    }

    const reader = new BrowserMultiFormatReader();
    const startScanner = async () => {
      try {
        const video = videoRef.current;
        if (!video) return;
        controls = await reader.decodeFromVideoDevice(undefined, video, result => {
          if (result && !stopped) {
            const code = result.getText().trim();
            if (!code) return;
            stopped = true;
            controls?.stop();
            onDetectedRef.current(code);
          }
        });
        if (stopped) controls.stop();
      } catch (error) {
        setScannerError(error instanceof Error ? error.message : "Could not start the camera. Check camera permission and try again.");
      }
    };

    void startScanner();
    return () => {
      stopped = true;
      controls?.stop();
    };
  }, [videoRef]);

  return <div className="camera-scanner"><div className="camera-scanner-head"><strong>Scan a product code</strong><button type="button" className="table-action" onClick={onClose}>Close</button></div>{scannerError ? <p className="form-hint">{scannerError}</p> : <><video ref={node => { videoRef.current = node; }} playsInline muted/><p className="form-hint">Center the product barcode or QR code in the camera view. Camera access requires a secure connection and permission.</p></>}</div>;
}

function SettingsView({ theme, onThemeChange, business, branches, selectedBranchId, api, onRefresh, onBusinessUpdated, ownerPinConfigured, onConfigurePin }: { theme: Theme; onThemeChange: (theme: Theme) => void; business?: Business; branches: Branch[]; selectedBranchId: string; api: (path: string, options?: RequestInit) => Promise<any>; onRefresh: () => Promise<void>; onBusinessUpdated: (business: Business) => void; ownerPinConfigured: boolean; onConfigurePin: () => void }) {
  const [businessForm, setBusinessForm] = useState({ name: business?.name || "", address: business?.address || "", phone: business?.phone || "", email: business?.email || "" });
  const [branchForm, setBranchForm] = useState({ name: "", address: "", phone: "", email: "" });
  const [newBranchForm, setNewBranchForm] = useState({ name: "", address: "", phone: "", email: "" });
  const [editingBranchId, setEditingBranchId] = useState(selectedBranchId || "");
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState("");
  const [localNotice, setLocalNotice] = useState("");
  const selectedEditBranch = branches.find(item => item.id === editingBranchId);
  useEffect(() => { setBusinessForm({ name: business?.name || "", address: business?.address || "", phone: business?.phone || "", email: business?.email || "" }); }, [business?.id, business?.name, business?.address, business?.phone, business?.email]);
  useEffect(() => { if (!branches.some(item => item.id === editingBranchId)) setEditingBranchId(branches[0]?.id || ""); }, [branches, editingBranchId]);
  useEffect(() => { const branch = branches.find(item => item.id === editingBranchId); setBranchForm({ name: branch?.name || "", address: branch?.address || "", phone: branch?.phone || "", email: branch?.email || "" }); }, [editingBranchId, branches]);
  const themeOptions: { id: Theme; label: string; description: string; icon: string }[] = [{ id: "light", label: "Light", description: "Clean and bright", icon: "☀" }, { id: "dark", label: "Dark", description: "Comfortable in low light", icon: "☾" }, { id: "gray", label: "Gray", description: "Neutral and understated", icon: "◐" }];
  async function saveBusiness(e: FormEvent) { e.preventDefault(); if (!business?.id) return; setSaving(true); setLocalError(""); setLocalNotice(""); try { const result = await api("/api/businesses/" + encodeURIComponent(business.id), { method: "PATCH", body: JSON.stringify(businessForm) }); onBusinessUpdated(result.business); setLocalNotice("Business profile saved."); } catch (error) { setLocalError(error instanceof Error ? error.message : "Business profile could not be saved."); } finally { setSaving(false); } }
  async function saveBranch(e: FormEvent) { e.preventDefault(); if (!selectedEditBranch) return; setSaving(true); setLocalError(""); setLocalNotice(""); try { await api("/api/branches/" + encodeURIComponent(selectedEditBranch.id), { method: "PATCH", body: JSON.stringify(branchForm) }); await onRefresh(); setLocalNotice("Branch details saved. Other branches were not changed."); } catch (error) { setLocalError(error instanceof Error ? error.message : "Branch details could not be saved."); } finally { setSaving(false); } }
  async function addBranch(e: FormEvent) { e.preventDefault(); if (!business?.id) return; setSaving(true); setLocalError(""); setLocalNotice(""); try { const result = await api("/api/branches", { method: "POST", body: JSON.stringify({ business_id: business.id, ...newBranchForm }) }); setNewBranchForm({ name: "", address: "", phone: "", email: "" }); await onRefresh(); setEditingBranchId(result.branch.id); setLocalNotice("New branch added."); } catch (error) { setLocalError(error instanceof Error ? error.message : "Branch could not be added."); } finally { setSaving(false); } }
  return <div className="settings-layout">
    {localError && <div className="alert error">{localError}</div>}{localNotice && <div className="alert success">{localNotice}</div>}
    <section className="panel settings-section"><div className="settings-section-heading"><div><span className="settings-icon">◐</span><div><h2>Appearance</h2><p>Choose how MicroBiz Manager looks on this device.</p></div></div><span className="settings-status ready">Available now</span></div>
      <div className="theme-options">{themeOptions.map(option => <button type="button" key={option.id} className={"theme-option theme-preview-" + option.id + (theme === option.id ? " selected" : "")} onClick={() => onThemeChange(option.id)} aria-pressed={theme === option.id}><span className="theme-swatch"><span>{option.icon}</span><b>Aa</b><i /></span><strong>{option.label}</strong><small>{option.description}</small>{theme === option.id && <span className="theme-selected">Selected</span>}</button>)}</div><p className="settings-note">Your appearance preference is saved in this browser.</p></section>
    <section className="panel settings-section"><div className="settings-section-heading"><div><span className="settings-icon">🏢</span><div><h2>Business Profile</h2><p>Update the main business identity and contact information.</p></div></div><span className="settings-status ready">Available now</span></div>
      <form className="stack-form" onSubmit={saveBusiness}><label>Business name<input required value={businessForm.name} onChange={e => setBusinessForm({ ...businessForm, name: e.target.value })}/></label><label>Business address<input value={businessForm.address} onChange={e => setBusinessForm({ ...businessForm, address: e.target.value })} placeholder="Street, city, region"/></label><div className="form-row"><label>Business phone<input value={businessForm.phone} onChange={e => setBusinessForm({ ...businessForm, phone: e.target.value })} placeholder="Phone number"/></label><label>Business email<input type="email" value={businessForm.email} onChange={e => setBusinessForm({ ...businessForm, email: e.target.value })} placeholder="name@example.com"/></label></div><button className="primary-button" disabled={saving || !business?.id}>{saving ? "Saving…" : "Save business profile"}</button></form></section>
    <section className="panel settings-section"><div className="settings-section-heading"><div><span className="settings-icon">⌂</span><div><h2>Branch Management</h2><p>Each branch has its own location and contact details.</p></div></div><span className="settings-status ready">Available now</span></div>
      <div className="settings-detail-row"><div><strong>Choose a branch to edit</strong><small>Changes apply only to the selected branch.</small></div><select value={editingBranchId} onChange={e => setEditingBranchId(e.target.value)}>{branches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
      {selectedEditBranch ? <form className="stack-form" onSubmit={saveBranch}><label>Branch name<input required value={branchForm.name} onChange={e => setBranchForm({ ...branchForm, name: e.target.value })}/></label><label>Branch address<input value={branchForm.address} onChange={e => setBranchForm({ ...branchForm, address: e.target.value })} placeholder="Street, city, region"/></label><div className="form-row"><label>Branch phone<input value={branchForm.phone} onChange={e => setBranchForm({ ...branchForm, phone: e.target.value })} placeholder="Phone number"/></label><label>Branch email<input type="email" value={branchForm.email} onChange={e => setBranchForm({ ...branchForm, email: e.target.value })} placeholder="name@example.com"/></label></div><button className="primary-button" disabled={saving}>{saving ? "Saving…" : "Save branch details"}</button></form> : <p className="muted">No branches are available for this business yet.</p>}
      <div className="settings-subheading"><div><h3>Add a branch</h3><p>Create a separate location with its own contact information.</p></div></div>
      <form className="stack-form" onSubmit={addBranch}><label>Branch name<input required value={newBranchForm.name} onChange={e => setNewBranchForm({ ...newBranchForm, name: e.target.value })} placeholder="New branch name"/></label><label>Branch address<input value={newBranchForm.address} onChange={e => setNewBranchForm({ ...newBranchForm, address: e.target.value })} placeholder="Street, city, region"/></label><div className="form-row"><label>Branch phone<input value={newBranchForm.phone} onChange={e => setNewBranchForm({ ...newBranchForm, phone: e.target.value })} placeholder="Phone number"/></label><label>Branch email<input type="email" value={newBranchForm.email} onChange={e => setNewBranchForm({ ...newBranchForm, email: e.target.value })} placeholder="name@example.com"/></label></div><button className="primary-button" disabled={saving || !business?.id}>{saving ? "Saving…" : "Add branch"}</button></form></section>
    <section className="panel settings-section"><div className="settings-section-heading"><div><span className="settings-icon">♙</span><div><h2>Account & Security</h2><p>Protect access to important business actions.</p></div></div><span className="settings-status ready">Available now</span></div><div className="settings-detail-row"><div><strong>Owner authorization PIN</strong><small>{ownerPinConfigured ? "An owner PIN is configured for protected actions." : "Set an owner PIN to authorize sale voids."}</small></div><button className="table-action" type="button" onClick={onConfigurePin}>{ownerPinConfigured ? "Change PIN" : "Set owner PIN"}</button></div><div className="settings-detail-row"><div><strong>Sign-in and account access</strong><small>Account sign-in is managed securely through your identity provider.</small></div><span className="settings-status ready">Managed</span></div></section>
    <section className="panel settings-section"><div className="settings-section-heading"><div><span className="settings-icon">▦</span><div><h2>Current Workspace</h2><p>Business and branch currently selected.</p></div></div><span className="settings-status ready">Connected</span></div><div className="settings-detail-row"><div><strong>Business</strong><small>{business?.name || "No business selected"}</small></div></div><div className="settings-detail-row"><div><strong>Branch view</strong><small>{branches.find(item => item.id === selectedBranchId)?.name || "All branches"}</small></div></div><div className="settings-detail-row"><div><strong>Base currency</strong><small>PHP · Philippine Peso (current application default)</small></div></div></section>
    <div className="settings-subheading"><div><p className="eyebrow">WORKSPACE CONTROLS</p><h2>More settings</h2><p>These sections are planned for upcoming development.</p></div></div>
  </div>;
}
function getAppHelpAnswer(question: string): string | null {
  const q = question.toLowerCase();
  const asksAboutAppearance = /dark mode|light mode|gray mode|grey mode|theme|appearance|display mode/.test(q);
  if (asksAboutAppearance) {
    return "You can change the appearance in MicroBiz Manager: open Settings from the left sidebar, find Appearance, then select Light, Dark, or Gray. Your choice is saved in this browser. I can guide you, but I have not changed the theme for you.";
  }
  if (/owner pin|security pin|change.*pin|set.*pin/.test(q)) {
    return "To set or change your Owner authorization PIN, open Settings → Account & Security. Select Set owner PIN or Change PIN. The PIN is used to authorize protected actions such as voiding a sale.";
  }
  if (/business profile|business address|business contact|currency|tax setting/.test(q)) {
    return "Open Settings → Business Profile to edit the business name, address, phone, and email. Use Settings → Branch Management to edit each branch separately or add a new branch. Saving one branch does not change the others.";
  }
  if (/branch setting|manage branch|branch location|default branch/.test(q)) {
    return "Open Settings → Branch Management to choose a branch, update its name, address, phone, or email, or add another branch. You can switch the active branch using the selector at the top.";
  }
  if (/notification setting|alert preference|email notification/.test(q)) {
    return "Notification preferences are not configurable yet. The dashboard currently displays Business Intelligence alerts based on recorded sales and inventory.";
  }
  if (/subscription|billing|payment plan|cancel.*plan/.test(q)) {
    return "Subscription and billing controls are not active in this development build. No subscription, renewal, or payment changes can be made here.";
  }
  if (/export.*data|download.*data|backup/.test(q)) {
    return "Business data export and backup controls are not available in Settings yet. Your records remain in the connected development database; I won't suggest that a backup or export has been created.";
  }
  if (/sales.*inventory setting|receipt setting|stock threshold|payment default/.test(q)) {
    return "Sales and inventory preferences are not configurable from Settings yet. Current sales and stock operations use the defaults built into this development version.";
  }
  if (/ai.*setting|intelligence.*setting|forecast setting/.test(q)) {
    return "AI Support can investigate available business records, and the dashboard shows current Business Intelligence signals. Custom AI, alert, and forecast preferences are not configurable yet.";
  }
  return null;
}

type AiMessage = { role: "user" | "assistant"; text: string };
function AiSupportWidget({ api, businessId, branchId, onOpenSupport }: { api: (path: string, options?: RequestInit) => Promise<any>; businessId: string; branchId: string; onOpenSupport: () => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [notice, setNotice] = useState("");
  const [listening, setListening] = useState(false);
  const [sending, setSending] = useState(false);
  const [escalationSuggested, setEscalationSuggested] = useState(false);
  const [ticketCreated, setTicketCreated] = useState(false);
  const recognitionRef = useState<{ current: any }>({ current: null })[0];

  function startVoiceInput() {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setNotice("Voice input is not supported in this browser. You can type your question instead.");
      return;
    }
    try {
      const recognition = new SpeechRecognition();
      recognition.lang = navigator.language || "en-US";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;
      recognition.onstart = () => { setListening(true); setNotice("Listening…"); };
      recognition.onresult = (event: any) => {
        const spoken = event.results?.[0]?.[0]?.transcript || "";
        setDraft(current => current ? current + " " + spoken : spoken);
        setNotice("Voice input added. Review your message before sending.");
      };
      recognition.onerror = () => setNotice("Microphone input was unavailable. Please check browser permission.");
      recognition.onend = () => setListening(false);
      recognition.start();
    } catch {
      setListening(false);
      setNotice("Could not start the microphone. Please check browser permission.");
    }
  }

  function stopVoiceInput() {
    recognitionRef.current?.stop?.();
    setListening(false);
  }

  async function submitQuestion(e: FormEvent) {
    e.preventDefault();
    const question = draft.trim();
    if (!question || sending) return;
    setMessages(current => [...current, { role: "user", text: question }]);
    setDraft("");
    setNotice("");
    setSending(true);
    setEscalationSuggested(false);
    setTicketCreated(false);
    stopVoiceInput();
    try {
      const appHelp = getAppHelpAnswer(question);
      if (appHelp) {
        setMessages(current => [...current, { role: "assistant", text: appHelp }]);
        setNotice("MicroBiz feature guidance · no business records changed.");
        return;
      }
      const history = messages.slice(-10).map(message => ({
        role: message.role,
        content: message.text
      }));
      const result = await api("/api/ai-support/chat", {
        method: "POST",
        body: JSON.stringify({ question, history, business_id: businessId, branch_id: branchId || null })
      });
      if (result.error) throw new Error(result.error);
      setMessages(current => [...current, { role: "assistant", text: result.reply || "I couldn't prepare an answer from the available records." }]);
      setEscalationSuggested(!!result.escalationSuggested);
      if (result.contextScope) setNotice("Checked: " + result.contextScope + ".");
    } catch (error) {
      const message = error instanceof Error ? error.message : "AI Support is temporarily unavailable.";
      setMessages(current => [...current, { role: "assistant", text: message }]);
      setEscalationSuggested(false);
      setNotice("Please try your question again. Human Support is available if the issue continues.");
    } finally {
      setSending(false);
    }
  }

  async function createTicket() {
    if (!businessId || ticketCreated) return;
    const lastUser = [...messages].reverse().find(message => message.role === "user")?.text || "Customer requested assistance.";
    const lastAssistant = [...messages].reverse().find(message => message.role === "assistant")?.text || "";
    setSending(true);
    setNotice("Creating your support ticket…");
    try {
      const result = await api("/api/support/conversations", {
        method: "POST",
        body: JSON.stringify({
          subject: ("AI Support: " + lastUser).slice(0, 115),
          message: ("Customer request:\n" + lastUser + (lastAssistant ? "\n\nAI Support response / diagnostic notes:\n" + lastAssistant : "") + "\n\nSubmitted from AI Support for Human Support investigation.").slice(0, 4900),
          business_id: businessId
        })
      });
      setTicketCreated(true);
      setEscalationSuggested(false);
      setNotice("Support ticket created successfully. Ticket reference: " + result.conversation.id);
      setMessages(current => [...current, { role: "assistant", text: "Your support request has been sent to the MicroBiz Support team. You can continue the conversation in the Support section." }]);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The support ticket could not be created. Please open the Support section.");
    } finally {
      setSending(false);
    }
  }

  return <div className="ai-support-widget">
    {open && <section className="ai-support-panel" aria-label="AI Support chat">
      <header className="ai-support-header">
        <div className="ai-support-avatar"><span>AI</span></div>
        <div><strong>AI Business Support</strong><small>Investigations · Help · Troubleshooting</small></div>
        <button className="ai-support-close" aria-label="Close support chat" onClick={() => setOpen(false)}>×</button>
      </header>
      <div className="ai-support-body">
        {messages.length === 0 && <>
          <div className="ai-support-greeting">Hi! I can investigate your business records, calculate totals, answer questions about all workspace modules, and help report technical problems.</div>
          <p className="ai-support-hint">I only access data from your selected business and branch.</p>
        </>}
        <div className="ai-support-transcript">
          {messages.map((message, index) => <div key={index} className={"ai-support-message " + message.role}>{message.text}</div>)}
          {sending && <div className="ai-support-message assistant">Checking your question and available records…</div>}
        </div>
        {escalationSuggested && !ticketCreated && <div className="ai-support-escalate">
          <strong>Would you like Human Support to investigate?</strong>
          <p>I'll send your question and the troubleshooting details as a support ticket.</p>
          <button type="button" className="primary-button" disabled={sending || !businessId} onClick={createTicket}>Create support ticket</button>
        </div>}
        {ticketCreated && <button type="button" className="text-button ai-support-open-ticket" onClick={onOpenSupport}>Open Support inbox</button>}
        {notice && <div className="ai-support-notice" role="status">{notice}</div>}
      </div>
      <form className="ai-support-input" onSubmit={submitQuestion}>
        <input value={draft} onChange={e => setDraft(e.target.value)} placeholder="Ask about totals, stock, sales…" aria-label="Your question" />
        <button type="button" className={listening ? "voice-button listening" : "voice-button"} onClick={listening ? stopVoiceInput : startVoiceInput} aria-label={listening ? "Stop voice input" : "Use microphone"} title={listening ? "Stop voice input" : "Use microphone"}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3Z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v4m-4 0h8"/></svg>
        </button>
        <button type="submit" className="ai-support-send" disabled={!draft.trim() || sending} aria-label="Send question">➤</button>
      </form>
    </section>}
    <button className="ai-support-launcher" onClick={() => setOpen(value => !value)} aria-label={open ? "Close help chat" : "Open AI Support"} title="AI Business Support">
      {open ? <span>×</span> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8 10h8M8 14h5"/></svg>}
    </button>
  </div>;
}

type SupportConversation = { id: string; subject: string; status: string; owner_email?: string; last_message_at: string };
type SupportMessage = { id: string; sender_type: string; message: string; created_at: string };
function SupportView({api,businessId}:{api:(path:string,options?:RequestInit)=>Promise<any>;businessId:string}) {
  const [isAdmin,setIsAdmin] = useState(false);
  const [items,setItems] = useState<SupportConversation[]>([]);
  const [selected,setSelected] = useState("");
  const [reminderDismissedFor,setReminderDismissedFor] = useState("");
  const [messages,setMessages] = useState<SupportMessage[]>([]);
  const [subject,setSubject] = useState("");
  const [draft,setDraft] = useState("");
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState("");
  const loadList = useCallback(async () => {
    const [adminData,list] = await Promise.all([api("/api/support/admin-check"),api("/api/support/conversations")]);
    setIsAdmin(!!adminData.is_admin);
    setItems(list.conversations || []);
  },[api]);
  const loadMessages = useCallback(async (id:string) => {
    const data = await api("/api/support/conversations/"+encodeURIComponent(id)+"/messages");
    setMessages(data.messages || []);
  },[api]);
  useEffect(()=>{let live=true;(async()=>{try{await loadList();}catch(e){if(live)setError(e instanceof Error?e.message:"Could not load support");}finally{if(live)setLoading(false);}})();return()=>{live=false;};},[loadList]);
  useEffect(()=>{if(!selected)return;loadMessages(selected).catch(e=>setError(e instanceof Error?e.message:"Could not load messages"));},[selected,loadMessages]);
  async function startConversation(e:FormEvent){e.preventDefault();setError("");try{const result=await api("/api/support/conversations",{method:"POST",body:JSON.stringify({subject,message:draft,business_id:businessId||null})});setSubject("");setDraft("");await loadList();setSelected(result.conversation.id);await loadMessages(result.conversation.id);}catch(e){setError(e instanceof Error?e.message:"Could not start conversation");}}
  async function sendReply(e:FormEvent){e.preventDefault();if(!selected||!draft.trim())return;setError("");try{await api("/api/support/conversations/"+encodeURIComponent(selected)+"/messages",{method:"POST",body:JSON.stringify({message:draft})});setDraft("");await loadMessages(selected);await loadList();}catch(e){setError(e instanceof Error?e.message:"Message could not be sent");}}
  async function changeStatus(next:string){try{await api("/api/support/conversations/"+encodeURIComponent(selected)+"/status",{method:"PATCH",body:JSON.stringify({status:next})});await loadList();}catch(e){setError(e instanceof Error?e.message:"Status could not be updated");}}
  async function deleteConversation(){if(!selected)return;const confirmed=window.confirm("Delete this support conversation and all its messages? This cannot be undone.");if(!confirmed)return;try{await api("/api/support/conversations/"+encodeURIComponent(selected),{method:"DELETE"});setSelected("");setMessages([]);await loadList();}catch(e){setError(e instanceof Error?e.message:"Conversation could not be deleted");}}
  if(loading)return <div className="panel">Loading support…</div>;
  return <section className="support-layout">
    <div className="panel support-list"><PanelTitle title={isAdmin?"Support inbox":"Your support requests"} subtitle={isAdmin?"Customer conversations":"Get help from the MicroBiz team"}/>
      {!isAdmin&&<form className="stack-form support-new" onSubmit={startConversation}><label>What do you need help with?<input required value={subject} onChange={e=>setSubject(e.target.value)} placeholder="Short subject"/></label><label>Your message<textarea required rows={3} value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Describe what you need help with…"/></label><button className="primary-button">Start a conversation</button></form>}
      {items.length===0?<p className="muted">No conversations yet.</p>:items.map(item=><button key={item.id} className={"support-thread "+(selected===item.id?"selected":"")} onClick={()=>setSelected(item.id)}><strong>{item.subject}</strong><span>{isAdmin?(item.owner_email||"Customer")+" · ":""}{item.status} · {new Date(item.last_message_at).toLocaleString()}</span></button>)}
    </div>
    <div className="panel support-chat"><PanelTitle title={selected?(items.find(x=>x.id===selected)?.subject||"Conversation"):"Messages"} subtitle={selected?"Reply here and our team will follow up.":"Select a conversation to view messages."}/>
      {selected&&<><div className="support-messages">{messages.map(m=><div key={m.id} className={"support-message "+(m.sender_type==="admin"?"from-admin":"from-owner")}><small>{isAdmin?(m.sender_type==="admin"?"You":"Customer"):(m.sender_type==="admin"?"MicroBiz Support":"You")} · {new Date(m.created_at).toLocaleString()}</small><p>{m.message}</p></div>)}</div>{isAdmin&&<div className="support-status"><span>Status: {items.find(x=>x.id===selected)?.status}</span><select value={items.find(x=>x.id===selected)?.status||"open"} onChange={e=>changeStatus(e.target.value)}><option value="open">Open</option><option value="pending">Pending</option><option value="closed">Closed</option></select></div>}{items.find(x=>x.id===selected)?.status==="closed"&&reminderDismissedFor!==selected&&<div className="alert success support-resolved-reminder"><strong>This issue appears to be resolved.</strong><span>Would you like to delete this conversation to keep your support inbox tidy?</span><div><button type="button" className="text-button" onClick={()=>setReminderDismissedFor(selected)}>Keep chat</button><button type="button" className="text-button" onClick={deleteConversation}>Delete chat</button></div></div>}<div className="support-delete-action"><button type="button" className="text-button" onClick={deleteConversation}>Delete conversation</button></div><form className="support-reply" onSubmit={sendReply}><textarea required rows={2} value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Write a reply…"/><button className="primary-button">Send</button></form></>}
      {!selected&&<p className="muted">Choose a conversation from the list.</p>}
      {error&&<div className="alert error">{error}</div>}
    </div>
  </section>;
}

function PanelTitle({title,subtitle}:{title:string;subtitle:string}) { return <div className="panel-heading"><div><h2>{title}</h2><p>{subtitle}</p></div></div>; }
function Stat({label,value,note,tone}:{label:string;value:string;note:string;tone:string}) { return <div className="stat-card"><div className="stat-top"><span>{label}</span><span className={`stat-icon ${tone}`}>{tone==="green"?"↗":tone==="orange"?"−":tone==="blue"?"₱":"▤"}</span></div><strong>{value}</strong><small>{note}</small></div>; }
function DataTable({headers,rows,empty,actionLabel,onAction,actionDisabled}:{headers:string[];rows:string[][];empty:string;actionLabel?:string|((index:number)=>string);onAction?:(index:number)=>void;actionDisabled?:(index:number)=>boolean}) { return <div className="table-wrap"><table><thead><tr>{headers.map(h=><th key={h}>{h}</th>)}{onAction&&<th>ACTION</th>}</tr></thead><tbody>{rows.length?rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{cell}</td>)}{onAction&&<td><button type="button" className="table-action" disabled={!!actionDisabled?.(i)} onClick={()=>onAction(i)}>{typeof actionLabel==="function"?actionLabel(i):actionLabel||"Manage"}</button></td>}</tr>):<tr><td colSpan={headers.length+(onAction?1:0)} className="empty-cell">{empty}</td></tr>}</tbody></table></div>; }
function DashboardView({data,sales,insights,branchId,onNavigate}:{data:DashboardData|null;sales:Sale[];insights:IntelligenceInsight[];branchId:string;onNavigate:(m:Module)=>void}) {
  const fastSelling = insights.filter(item => item.type === "sales_spike").length;
  const stockRisks = insights.filter(item => item.type === "stockout_risk" || item.type === "low_stock").length;
  const currentWeekKey = (() => {
    const now = new Date();
    const sunday = new Date(now.getFullYear(),now.getMonth(),now.getDate()-now.getDay());
    return `${sunday.getFullYear()}-${String(sunday.getMonth()+1).padStart(2,"0")}-${String(sunday.getDate()).padStart(2,"0")}`;
  })();
  const targetKey = "microbiz-weekly-target-" + (branchId || "all");
  const weeklyTargetKey = "microbiz-weekly-sales-goal-" + (branchId || "all") + "-" + currentWeekKey;
  const [dailyTarget,setDailyTarget] = useState<number>(() => {
    const saved = Number(window.localStorage.getItem(targetKey));
    return [2000,4000,6000,8000,10000].includes(saved) ? saved : 2000;
  });
  useEffect(() => {
    const saved = Number(window.localStorage.getItem(targetKey));
    setDailyTarget([2000,4000,6000,8000,10000].includes(saved) ? saved : 2000);
  },[targetKey]);
  const [weeklyTarget,setWeeklyTarget] = useState<number>(() => {
    const saved = Number(window.localStorage.getItem(weeklyTargetKey));
    return Number.isFinite(saved) && saved > 0 ? saved : dailyTarget*7;
  });
  useEffect(() => {
    const saved = Number(window.localStorage.getItem(weeklyTargetKey));
    setWeeklyTarget(Number.isFinite(saved) && saved > 0 ? saved : dailyTarget*7);
  },[weeklyTargetKey,dailyTarget]);
  function changeTarget(value:number) {
    setDailyTarget(value);
    window.localStorage.setItem(targetKey,String(value));
  }
  function changeWeeklyTarget(value:number) {
    if (!Number.isFinite(value) || value < 0) return;
    setWeeklyTarget(value);
    if (value > 0) window.localStorage.setItem(weeklyTargetKey,String(value));
  }
  const week = useMemo(() => {
    const now = new Date();
    const today = new Date(now.getFullYear(),now.getMonth(),now.getDate());
    const sunday = new Date(today);
    sunday.setDate(today.getDate()-today.getDay());
    const days = Array.from({length:7},(_,index) => {
      const date = new Date(sunday);
      date.setDate(sunday.getDate()+index);
      return { date, label: date.toLocaleDateString(undefined,{weekday:"short"}), total:0, isToday:date.getTime()===today.getTime() };
    });
    for (const sale of sales) {
      if (sale.status !== "completed" || (branchId && sale.branch_id !== branchId)) continue;
      const created = new Date(sale.created_at);
      if (Number.isNaN(created.getTime())) continue;
      const index = Math.floor((new Date(created.getFullYear(),created.getMonth(),created.getDate()).getTime()-sunday.getTime())/86400000);
      if (index>=0 && index<7) days[index].total += Number(sale.total || 0);
    }
    return days;
  },[sales,branchId]);
  const weeklySales = week.reduce((sum,day)=>sum+day.total,0);
  const weeklyGoal = weeklyTarget;
  const bestDay = week.reduce((best,day)=>day.total>best.total?day:best,week[0]);
  const todayData = week.find(day=>day.isToday)!;
  const achieved = weeklyTarget>0 ? Math.min(100,weeklySales/weeklyGoal*100) : 0;
  const chartMax = Math.max(dailyTarget,...week.map(day=>day.total),1)*1.18;
  const x = (index:number)=>52+index*96;
  const y = (value:number)=>178-(value/chartMax)*145;
  const actualPoints = week.map((day,index)=>`${x(index)},${y(day.total)}`).join(" ");
  let coachComment = "Every sale counts. Keep recording your transactions to build a clearer picture of this week's performance.";
  if (weeklySales===0) coachComment = "A new week is a fresh opportunity. Record your sales and watch your progress grow.";
  else if (weeklySales>=weeklyGoal) coachComment = "You reached your weekly sales target. Excellent work—keep that momentum going!";
  else if (bestDay.total>0 && bestDay.total>=dailyTarget) coachComment = `You achieved your highest sales day this week on ${bestDay.label}. Congratulations!`;
  else if (todayData.total>=dailyTarget) coachComment = "You've reached today's sales target. Great work—keep the momentum going!";
  else if (weeklySales/weeklyGoal>=0.7) coachComment = "You're making good progress toward your weekly target. Keep going—you are getting closer!";
  else coachComment = "Every step forward matters. Keep serving your customers and building toward your target.";
  return <>
    <div className="stats-grid"><Stat label="Today's sales" value={money(data?.today_sales||0)} note={`${data?.sales_count||0} completed transactions`} tone="green"/><Stat label="Today's expenses" value={money(data?.today_expenses||0)} note="Recorded expenses" tone="orange"/><Stat label="Estimated profit" value={money(data?.estimated_profit||0)} note="Product costs and expenses deducted" tone="blue"/><Stat label="Products" value={String(data?.product_count||0)} note={`${data?.low_stock_count||0} low-stock items`} tone="purple"/></div>
    <section className="panel weekly-sales-panel">
      <div className="panel-heading"><div><h2>Weekly Sales</h2><p>Sunday to Saturday · {branchId ? "Selected branch" : "All branches"}</p></div><div className="weekly-target-controls"><label className="weekly-target-control">Daily target<select value={dailyTarget} onChange={event=>changeTarget(Number(event.target.value))}>{[2000,4000,6000,8000,10000].map(value=><option key={value} value={value}>{money(value)}</option>)}</select></label><label className="weekly-target-control">Weekly target<input aria-label="Custom weekly sales target in Philippine pesos" type="number" min="1" step="100" value={weeklyTarget || ""} onChange={event=>changeWeeklyTarget(event.target.value === "" ? 0 : Number(event.target.value))} onBlur={()=>{if(weeklyTarget<=0)changeWeeklyTarget(dailyTarget*7);}}/></label></div></div>
      <div className="weekly-chart-summary"><div><span>Sales this week</span><strong>{money(weeklySales)}</strong></div><div><span>Weekly target</span><strong>{money(weeklyGoal)}</strong></div><div><span>Target achieved</span><strong>{Math.round(achieved)}%</strong></div></div>
      <div className="weekly-chart-wrap"><svg className="weekly-chart" viewBox="0 0 680 220" role="img" aria-label="Weekly sales chart from Sunday to Saturday. The current day is highlighted.">
        {[0,1,2,3].map(tick=><g key={tick}><line x1="42" x2="650" y1={33+tick*48} y2={33+tick*48} className="weekly-gridline"/><text x="35" y={37+tick*48} textAnchor="end" className="weekly-axis-label">{money(chartMax*(1-tick/3)).replace("PHP","₱").replace("₱","")}</text></g>)}
        {week.map((day,index)=>day.isToday?<rect key={day.label} x={x(index)-34} y="15" width="68" height="184" rx="9" className="weekly-today-band"/>:null)}
        <line x1="52" x2="628" y1={y(dailyTarget)} y2={y(dailyTarget)} className="weekly-target-line"/>
        <polyline points={actualPoints} className="weekly-actual-line"/>
        {week.map((day,index)=><g key={day.label}><circle cx={x(index)} cy={y(day.total)} r={day.isToday?7:5} className={day.isToday?"weekly-point weekly-point-today":"weekly-point"}/><text x={x(index)} y="204" textAnchor="middle" className={day.isToday?"weekly-day-label is-today":"weekly-day-label"}>{day.label}{day.isToday?" •":""}</text></g>)}
      </svg></div>
      <div className="weekly-legend"><span><i className="legend-actual"/>Actual sales</span><span><i className="legend-target"/>Daily target</span><span className="weekly-today-key">Highlighted day: Today</span></div>
      <div className="weekly-coach"><span className="weekly-coach-icon">✦</span><div><strong>Weekly Sales Coach</strong><p>{coachComment}</p></div></div>
      <p className="weekly-best-day">Best sales day: <strong>{bestDay.total>0?bestDay.label+" · "+money(bestDay.total):"No completed sales yet"}</strong></p>
    </section>
    <section id="business-intelligence-alerts" className="panel intelligence-panel"><div className="panel-heading"><div><h2>Business Intelligence</h2><p>Demand changes and stock risks detected from your saved sales and inventory.</p></div><span className={insights.some(item=>item.severity==="urgent")?"intelligence-status urgent":"intelligence-status"}>{insights.length ? `${insights.length} alerts` : "Monitoring"}</span></div>
      <div className="intelligence-metrics"><div><strong>{fastSelling}</strong><span>Sales accelerating</span></div><div><strong>{stockRisks}</strong><span>Stock risks</span></div><div><strong>{insights.filter(item=>item.severity==="urgent").length}</strong><span>Urgent</span></div></div>
      <div className="intelligence-list">{insights.length ? insights.slice(0,8).map(item=><article className={`intelligence-item ${item.severity}`} key={item.product_id+"-"+item.branch_id+"-"+item.type}><div className="intelligence-item-top"><strong>{item.product_name}</strong><span className={`intelligence-badge ${item.severity}`}>{item.severity==="urgent"?"URGENT":"REVIEW"}</span></div><p>{item.title} · {item.branch_name}</p><small>{item.reason}</small><div className="intelligence-meta"><span>{item.current_stock} units on hand</span><span>{item.sold_last_7} sold in 7 days</span>{item.days_cover !== null && <span>{item.days_cover} days of stock</span>}</div></article>) : <div className="intelligence-empty"><strong>No demand or stock risks detected.</strong><span>As sales are recorded, MicroBiz will compare the last 7 days with the previous 7 days and monitor stock coverage.</span></div>}</div>
      <p className="intelligence-footnote">Signals use recorded sales from the last 14 days and current stock. Recommendations improve as more sales history and supplier lead-time data become available.</p>
    </section>
    <div className="content-grid"><section className="panel"><PanelTitle title="Business performance" subtitle="Live totals from your saved transactions"/><div className="summary-lines"><div><span>Sales today</span><strong>{money(data?.today_sales||0)}</strong></div><div><span>Expenses today</span><strong>{money(data?.today_expenses||0)}</strong></div><div><span>Estimated profit today</span><strong>{money(data?.estimated_profit||0)}</strong></div></div></section><section className="panel"><PanelTitle title="Quick actions" subtitle="Go straight to a task"/><div className="quick-actions"><button onClick={()=>onNavigate("Products")}>＋ Add product</button><button onClick={()=>onNavigate("Inventory")}>▥ Adjust stock</button><button onClick={()=>onNavigate("Sales")}>↗ Record a sale</button><button onClick={()=>onNavigate("Expenses")}>− Record expense</button></div></section></div>
    <section className="panel activity-panel"><div className="panel-heading"><div><h2>Recent sales</h2><p>Latest saved transactions</p></div><button className="text-button" onClick={()=>onNavigate("Sales")}>View all →</button></div><DataTable headers={["RECEIPT","BRANCH","DATE","TOTAL"]} rows={sales.slice(0,5).map(s=>[s.receipt_number,s.branch_name||"—",new Date(s.created_at).toLocaleString(),money(s.total)])} empty="Your sales will appear here after the first transaction."/></section>
  </>;
}
export default App;
