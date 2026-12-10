import { useEffect, useState } from "react";
import { SignInButton, SignUpButton, UserButton, useAuth, useUser } from "@clerk/react";
import "./App.css";


export default function App() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user, isLoaded: userLoaded } = useUser();
  const [apiStatus, setApiStatus] = useState("Waiting for sign-in");

  useEffect(() => {
    if (!isLoaded || !isSignedIn) {
      setApiStatus("Sign in to connect");
      return;
    }
    let cancelled = false;
    async function verifyApi() {
      try {
        const token = await getToken();
        if (!token) throw new Error("No session token returned");
        const apiUrl = import.meta.env.VITE_API_URL || "https://microbiz-manager-dev-api.xhanez21.workers.dev";
        const response = await fetch(`${apiUrl}/api/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `API returned ${response.status}`);
        if (!cancelled) setApiStatus("Connected · owner verified");
      } catch (error) {
        if (!cancelled) setApiStatus(error instanceof Error ? error.message : "API connection failed");
      }
    }
    verifyApi();
    return () => { cancelled = true; };
  }, [isLoaded, isSignedIn, getToken]);

  if (!isLoaded || !userLoaded) {
    return <div className="auth-screen"><div className="auth-card"><div className="brand-mark">M</div><h1>MicroBiz Manager</h1><p>Loading secure sign-in…</p></div></div>;
  }

  if (!isSignedIn) {
    return <div className="auth-screen"><div className="auth-card">
      <div className="brand-mark auth-mark">M</div><p className="eyebrow">SARI-SARI STORE EDITION</p>
      <h1>Welcome to MicroBiz</h1><p className="auth-copy">Sign in to manage your business workspace.</p>
      <SignInButton mode="modal"><button className="auth-primary">Sign in</button></SignInButton>
      <SignUpButton mode="modal"><button className="auth-secondary">Create owner account</button></SignUpButton>
      <small className="auth-footnote">Secure account access powered by Clerk.</small>
    </div></div>;
  }

  return <><div className="auth-session-bar"><span>Signed in as <strong>{user?.fullName || user?.primaryEmailAddress?.emailAddress || "Owner"}</strong></span><span className="api-status">{apiStatus}</span><UserButton /></div><Dashboard /></>;
}

const nav = ["Dashboard","Products","Inventory","Sales","Expenses","Orders","Delivery","Customers","Reports","Settings"];
const icons = ["▦","▤","▥","₱","↗","▣","➤","♙","▥","⚙"];

function Dashboard() {
  const [active, setActive] = useState("Dashboard");
  const [branch, setBranch] = useState("Main Branch");
  const dashboard = active === "Dashboard";

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">M</div><div><strong>MicroBiz</strong><span>MANAGER</span></div></div>
      <div className="nav-label">WORKSPACE</div>
      <nav>{nav.map((item,i)=><button key={item} className={`nav-item ${active===item?"active":""}`} onClick={()=>setActive(item)}><span className="nav-icon">{icons[i]}</span>{item}{item==="Orders"&&<span className="nav-count">3</span>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="store-avatar">MB</div><div className="store-info"><strong>My Business</strong><span>Owner workspace</span></div><span className="online-dot"/></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="mobile-brand"><div className="brand-mark">M</div><strong>MicroBiz</strong></div><div className="breadcrumb">Workspace <span>/</span> {active}</div><div className="topbar-right"><select value={branch} onChange={e=>setBranch(e.target.value)} aria-label="Select branch"><option>Main Branch</option><option>Branch 2 (Preview)</option></select><div className="profile-circle">O</div></div></header>
      <div className="page-content">
        <div className="preview-notice"><span className="notice-dot"/> DEVELOPMENT PREVIEW · SAMPLE DATA ONLY</div>
        <section className="page-heading"><div><p className="eyebrow">YOUR BUSINESS AT A GLANCE</p><h1>{active}</h1><p className="subheading">{dashboard?"Here's what's happening with your store today.":`${active} management will be connected to your business data in the next stages.`}</p></div>{dashboard&&<button className="primary-button" onClick={()=>setActive("Sales")}>+ Record a Sale</button>}</section>
        {dashboard ? <>
          <div className="stats-grid">
            <Stat label="Today's Sales" value="₱4,850.00" note="Sample preview amount" icon="₱" tone="green"/>
            <Stat label="Expenses" value="₱1,250.00" note="Sample preview amount" icon="↗" tone="orange"/>
            <Stat label="Estimated Profit" value="₱980.00" note="Illustrative only" icon="₱" tone="blue"/>
            <Stat label="Products" value="128" note="Sample product count" icon="▤" tone="purple"/>
          </div>
          <div className="content-grid">
            <section className="panel"><div className="panel-heading"><div><h2>Sales Overview</h2><p>Your store's sales activity</p></div><span className="period-tag">This week</span></div><div className="chart-placeholder"><div className="chart-bars">{[38,62,45,78,55,90,68].map((h,i)=><div className="bar-column" key={i}><div className="bar" style={{height:`${h}%`}}/><span>{["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][i]}</span></div>)}</div><p className="chart-caption">Illustrative chart · not actual records</p></div></section>
            <section className="panel"><div className="panel-heading"><div><h2>Inventory Alerts</h2><p>Items that need attention</p></div><span className="alert-count">2 items</span></div>
              <div className="inventory-row"><div className="product-symbol">🥫</div><div className="product-details"><strong>Canned Sardines</strong><span>Remaining stock</span></div><span className="stock-low">4 left</span></div>
              <div className="inventory-row"><div className="product-symbol">🥤</div><div className="product-details"><strong>Soft Drinks 1L</strong><span>Remaining stock</span></div><span className="stock-low">3 left</span></div>
              <button className="text-button" onClick={()=>setActive("Inventory")}>View inventory →</button>
            </section>
          </div>
          <section className="panel activity-panel"><div className="panel-heading"><div><h2>Recent Activity</h2><p>Latest transactions · sample only</p></div><button className="text-button" onClick={()=>setActive("Sales")}>View all →</button></div><div className="table-wrap"><table><thead><tr><th>TRANSACTION</th><th>TYPE</th><th>DATE</th><th>AMOUNT</th><th>STATUS</th></tr></thead><tbody><tr><td>Sale #0001</td><td>Sales</td><td>Today</td><td>₱850.00</td><td><span className="status-paid">Sample</span></td></tr><tr><td>Expense #0001</td><td>Expense</td><td>Today</td><td>₱250.00</td><td><span className="status-paid">Sample</span></td></tr><tr><td>Sale #0002</td><td>Sales</td><td>Yesterday</td><td>₱1,200.00</td><td><span className="status-paid">Sample</span></td></tr></tbody></table></div></section>
        </> : <section className="panel module-placeholder"><div className="module-icon">▦</div><h2>{active} module</h2><p>This section is included in the MicroBiz Manager plan. Its forms, records, and actions will be connected in the next development stages.</p><span className="coming-soon">UNDER DEVELOPMENT</span><button className="primary-button" onClick={()=>setActive("Dashboard")}>Back to Dashboard</button></section>}
        <footer>MicroBiz Manager · Sari-Sari Store Edition · Development Preview</footer>
      </div>
    </main>
  </div>;
}

function Stat({label,value,note,icon,tone}:{label:string;value:string;note:string;icon:string;tone:string}) {
  return <div className="stat-card"><div className="stat-top"><span>{label}</span><span className={`stat-icon ${tone}`}>{icon}</span></div><strong>{value}</strong><small>{note}</small></div>;
}
