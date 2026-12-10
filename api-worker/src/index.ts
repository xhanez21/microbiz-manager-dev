// MicroBiz Manager Development API
// Deploy this file to the existing microbiz-manager-dev-api Worker.
// Required binding: DB -> microbiz-manager-dev-db
// This worker intentionally allows only the development and existing production app origins.

interface Env { DB: D1Database }

const ISSUER = "https://expert-eft-293.clerk.accounts.dev";
const JWKS_URL = ISSUER + "/.well-known/jwks.json";
const ALLOWED_PARTIES = [
  "https://microbiz-manager-dev.xhanez21.workers.dev",
  "https://microbiz-manager.xhanez21.workers.dev"
];
let jwksCache: JsonWebKeySet | null = null;
let jwksCacheTime = 0;

type Claims = { sub: string; iss: string; exp: number; nbf?: number; azp?: string; email?: string; [key: string]: unknown };
type Context = { ownerId: string; clerkId: string };

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
function decodeJSON(value: string): any {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}
async function getJWKS(): Promise<JsonWebKeySet> {
  if (jwksCache && Date.now() - jwksCacheTime < 3600000) return jwksCache;
  const response = await fetch(JWKS_URL);
  if (!response.ok) throw new Error("JWKS unavailable");
  jwksCache = await response.json() as JsonWebKeySet;
  jwksCacheTime = Date.now();
  return jwksCache;
}
async function verifyToken(token: string): Promise<Claims> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid token");
  const header = decodeJSON(parts[0]);
  const claims = decodeJSON(parts[1]) as Claims;
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== "RS256" || !header.kid || claims.iss !== ISSUER ||
      !claims.sub || !claims.exp || claims.exp <= now ||
      (claims.nbf && claims.nbf > now) ||
      (claims.azp && !ALLOWED_PARTIES.includes(claims.azp))) {
    throw new Error("Invalid session");
  }
  const jwks = await getJWKS();
  const jwk = jwks.keys.find(key => key.kid === header.kid);
  if (!jwk) throw new Error("Signing key not found");
  const key = await crypto.subtle.importKey("jwk", jwk, {
    name: "RSASSA-PKCS1-v1_5", hash: "SHA-256"
  }, false, ["verify"]);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5", key, decodeBase64Url(parts[2]),
    new TextEncoder().encode(parts[0] + "." + parts[1])
  );
  if (!valid) throw new Error("Invalid signature");
  return claims;
}
function json(data: unknown, status = 200, origin = ""): Response {
  return Response.json(data, { status, headers: corsHeaders(origin) });
}
function corsHeaders(origin: string): HeadersInit {
  return {
    "Access-Control-Allow-Origin": ALLOWED_PARTIES.includes(origin) ? origin : "",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
async function body(request: Request): Promise<any> {
  try { return await request.json(); } catch { throw new Error("A valid JSON request body is required"); }
}
function id(): string { return crypto.randomUUID(); }
function number(value: unknown, label: string, min = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) throw new Error(label + " must be a valid number");
  return n;
}
async function authenticate(request: Request, env: Env): Promise<Context> {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) throw new Error("Authentication required");
  const claims = await verifyToken(token);
  const ownerId = id();
  await env.DB.prepare(`
    INSERT INTO users (id, auth_subject, email)
    VALUES (?, ?, ?)
    ON CONFLICT(auth_subject) DO UPDATE SET email = COALESCE(excluded.email, users.email)
  `).bind(ownerId, claims.sub, typeof claims.email === "string" ? claims.email : null).run();
  const owner = await env.DB.prepare("SELECT id FROM users WHERE auth_subject = ?").bind(claims.sub).first<{id:string}>();
  if (!owner) throw new Error("Owner account could not be loaded");
  await env.DB.prepare(`
    INSERT INTO owner_profiles (id, clerk_user_id, email)
    VALUES (?, ?, ?)
    ON CONFLICT(clerk_user_id) DO UPDATE SET email = COALESCE(excluded.email, owner_profiles.email)
  `).bind(owner.id, claims.sub, typeof claims.email === "string" ? claims.email : null).run();
  return { ownerId: owner.id, clerkId: claims.sub };
}
async function ownsBusiness(env: Env, ownerId: string, businessId: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT id FROM businesses WHERE id = ? AND owner_user_id = ?")
    .bind(businessId, ownerId).first();
  return !!row;
}
async function requireBusiness(env: Env, ownerId: string, businessId: string): Promise<void> {
  if (!businessId || !(await ownsBusiness(env, ownerId, businessId))) throw new Error("Business not found or access denied");
}
async function requireBranch(env: Env, businessId: string, branchId: string): Promise<void> {
  const row = await env.DB.prepare("SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1")
    .bind(branchId, businessId).first();
  if (!row) throw new Error("Active branch not found");
}
async function handle(request: Request, env: Env, ctx: Context, url: URL, origin: string): Promise<Response> {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/me" && method === "GET") {
    const profile = await env.DB.prepare(`
      SELECT u.id, u.email, p.display_name, u.created_at
      FROM users u LEFT JOIN owner_profiles p ON p.clerk_user_id = u.auth_subject
      WHERE u.id = ?
    `).bind(ctx.ownerId).first();
    return json({ authenticated: true, owner: profile }, 200, origin);
  }

  if (path === "/api/businesses" && method === "GET") {
    const result = await env.DB.prepare("SELECT id, name, created_at FROM businesses WHERE owner_user_id = ? ORDER BY created_at")
      .bind(ctx.ownerId).all();
    return json({ businesses: result.results }, 200, origin);
  }
  if (path === "/api/businesses" && method === "POST") {
    const data = await body(request);
    const name = String(data.name || "").trim();
    if (!name) throw new Error("Business name is required");
    const businessId = id();
    const branchId = id();
    const batch = await env.DB.batch([
      env.DB.prepare("INSERT INTO businesses (id, owner_user_id, name) VALUES (?, ?, ?)").bind(businessId, ctx.ownerId, name),
      env.DB.prepare("INSERT INTO branches (id, business_id, name, address) VALUES (?, ?, ?, ?)").bind(branchId, businessId, String(data.branch_name || "Main Branch").trim(), data.address ? String(data.address) : null)
    ]);
    return json({ business: { id: businessId, name }, branch: { id: branchId, name: String(data.branch_name || "Main Branch").trim() } }, 201, origin);
  }

  if (path === "/api/branches" && method === "GET") {
    const businessId = url.searchParams.get("business_id") || "";
    await requireBusiness(env, ctx.ownerId, businessId);
    const result = await env.DB.prepare("SELECT id, name, address, is_active, created_at FROM branches WHERE business_id = ? ORDER BY created_at")
      .bind(businessId).all();
    return json({ branches: result.results }, 200, origin);
  }
  if (path === "/api/branches" && method === "POST") {
    const data = await body(request);
    const businessId = String(data.business_id || "");
    await requireBusiness(env, ctx.ownerId, businessId);
    const name = String(data.name || "").trim();
    if (!name) throw new Error("Branch name is required");
    const branchId = id();
    await env.DB.prepare("INSERT INTO branches (id, business_id, name, address) VALUES (?, ?, ?, ?)")
      .bind(branchId, businessId, name, data.address ? String(data.address) : null).run();
    return json({ branch: { id: branchId, name } }, 201, origin);
  }

  if (path === "/api/products" && method === "GET") {
    const businessId = url.searchParams.get("business_id") || "";
    await requireBusiness(env, ctx.ownerId, businessId);
    const result = await env.DB.prepare("SELECT id, name, sku, price, cost, created_at FROM products WHERE business_id = ? ORDER BY name")
      .bind(businessId).all();
    return json({ products: result.results }, 200, origin);
  }
  if (path === "/api/products" && method === "POST") {
    const data = await body(request);
    const businessId = String(data.business_id || "");
    await requireBusiness(env, ctx.ownerId, businessId);
    const name = String(data.name || "").trim();
    if (!name) throw new Error("Product name is required");
    const productId = id();
    await env.DB.prepare("INSERT INTO products (id, business_id, name, sku, price, cost) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(productId, businessId, name, data.sku ? String(data.sku).trim() : null,
        number(data.price ?? 0, "Price"), number(data.cost ?? 0, "Cost")).run();
    return json({ product: { id: productId, business_id: businessId, name, sku: data.sku || null, price: Number(data.price || 0), cost: Number(data.cost || 0) } }, 201, origin);
  }
  const productMatch = path.match(/^\/api\/products\/([^/]+)$/);
  if (productMatch && method === "PATCH") {
    const data = await body(request);
    const productId = productMatch[1];
    const current = await env.DB.prepare("SELECT id, business_id FROM products WHERE id = ?").bind(productId).first<{id:string;business_id:string}>();
    if (!current) throw new Error("Product not found");
    await requireBusiness(env, ctx.ownerId, current.business_id);
    const name = String(data.name || "").trim();
    if (!name) throw new Error("Product name is required");
    await env.DB.prepare("UPDATE products SET name = ?, sku = ?, price = ?, cost = ? WHERE id = ? AND business_id = ?")
      .bind(name, data.sku ? String(data.sku).trim() : null, number(data.price, "Price"), number(data.cost, "Cost"), productId, current.business_id).run();
    return json({ updated: true }, 200, origin);
  }

  if (path === "/api/inventory" && method === "GET") {
    const businessId = url.searchParams.get("business_id") || "";
    const branchId = url.searchParams.get("branch_id") || "";
    await requireBusiness(env, ctx.ownerId, businessId);
    await requireBranch(env, businessId, branchId);
    const result = await env.DB.prepare(`
      SELECT p.id AS product_id, p.name, p.sku, p.price, p.cost,
             COALESCE(bs.quantity, 0) AS quantity
      FROM products p LEFT JOIN branch_stock bs
        ON bs.product_id = p.id AND bs.branch_id = ?
      WHERE p.business_id = ? ORDER BY p.name
    `).bind(branchId, businessId).all();
    return json({ inventory: result.results }, 200, origin);
  }
  if (path === "/api/inventory/adjust" && method === "POST") {
    const data = await body(request);
    const businessId = String(data.business_id || "");
    const branchId = String(data.branch_id || "");
    const productId = String(data.product_id || "");
    await requireBusiness(env, ctx.ownerId, businessId);
    await requireBranch(env, businessId, branchId);
    const product = await env.DB.prepare("SELECT id FROM products WHERE id = ? AND business_id = ?")
      .bind(productId, businessId).first();
    if (!product) throw new Error("Product not found");
    const delta = Number(data.quantity_change);
    if (!Number.isFinite(delta) || delta === 0) throw new Error("Quantity change must be a non-zero number");
    const stock = await env.DB.prepare("SELECT quantity FROM branch_stock WHERE branch_id = ? AND product_id = ?")
      .bind(branchId, productId).first<{quantity:number}>();
    const before = Number(stock?.quantity || 0);
    const after = before + delta;
    if (after < 0) throw new Error("Insufficient stock. Inventory cannot go below zero.");
    const movementId = id();
    await env.DB.batch([
      env.DB.prepare(`
        INSERT INTO branch_stock (id, branch_id, product_id, quantity) VALUES (?, ?, ?, ?)
        ON CONFLICT(branch_id, product_id) DO UPDATE SET quantity = excluded.quantity
      `).bind(id(), branchId, productId, after),
      env.DB.prepare(`
        INSERT INTO inventory_movements
        (id, business_id, branch_id, product_id, movement_type, quantity_change, quantity_before, quantity_after, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(movementId, businessId, branchId, productId, String(data.movement_type || (delta > 0 ? "stock_in" : "stock_out")), delta, before, after, data.notes ? String(data.notes) : null)
    ]);
    return json({ adjusted: true, quantity_before: before, quantity_after: after }, 200, origin);
  }

  if (path === "/api/sales" && method === "GET") {
    const businessId = url.searchParams.get("business_id") || "";
    await requireBusiness(env, ctx.ownerId, businessId);
    const result = await env.DB.prepare(`
      SELECT s.*, b.name AS branch_name, c.name AS customer_name
      FROM sales s JOIN branches b ON b.id = s.branch_id
      LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.business_id = ? ORDER BY s.created_at DESC LIMIT 200
    `).bind(businessId).all();
    return json({ sales: result.results }, 200, origin);
  }
  if (path === "/api/sales" && method === "POST") {
    const data = await body(request);
    const businessId = String(data.business_id || "");
    const branchId = String(data.branch_id || "");
    await requireBusiness(env, ctx.ownerId, businessId);
    await requireBranch(env, businessId, branchId);
    if (!Array.isArray(data.items) || data.items.length === 0) throw new Error("At least one sale item is required");
    const preparedItems: any[] = [];
    let subtotal = 0;
    for (const item of data.items) {
      const productId = String(item.product_id || "");
      const quantity = number(item.quantity, "Quantity");
      if (quantity <= 0) throw new Error("Quantity must be greater than zero");
      const product = await env.DB.prepare("SELECT id, name, price, cost FROM products WHERE id = ? AND business_id = ?")
        .bind(productId, businessId).first<any>();
      if (!product) throw new Error("A selected product was not found");
      const stock = await env.DB.prepare("SELECT quantity FROM branch_stock WHERE branch_id = ? AND product_id = ?")
        .bind(branchId, productId).first<{quantity:number}>();
      const available = Number(stock?.quantity || 0);
      if (available < quantity) throw new Error("Insufficient stock for " + product.name);
      const unitPrice = item.unit_price === undefined ? Number(product.price) : number(item.unit_price, "Unit price");
      const lineTotal = quantity * unitPrice;
      subtotal += lineTotal;
      preparedItems.push({ productId, name: product.name, quantity, unitPrice, unitCost: Number(product.cost || 0), lineTotal, before: available });
    }
    const discount = number(data.discount ?? 0, "Discount");
    if (discount > subtotal) throw new Error("Discount cannot exceed subtotal");
    const tax = number(data.tax ?? 0, "Tax");
    const total = subtotal - discount + tax;
    const saleId = id();
    const receipt = "MB-" + new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14) + "-" + saleId.slice(0, 6).toUpperCase();
    const statements: D1PreparedStatement[] = [
      env.DB.prepare(`INSERT INTO sales (id, business_id, branch_id, customer_id, receipt_number, subtotal, discount, tax, total, payment_method, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(saleId, businessId, branchId, data.customer_id || null, receipt, subtotal, discount, tax, total, String(data.payment_method || "cash"), data.notes ? String(data.notes) : null)
    ];
    for (const item of preparedItems) {
      const saleItemId = id();
      const movementId = id();
      const after = item.before - item.quantity;
      statements.push(
        env.DB.prepare("INSERT INTO sale_items (id, sale_id, product_id, item_name, quantity, unit_price, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(saleItemId, saleId, item.productId, item.name, item.quantity, item.unitPrice, item.unitCost, item.lineTotal),
        env.DB.prepare("UPDATE branch_stock SET quantity = ? WHERE branch_id = ? AND product_id = ? AND quantity >= ?")
          .bind(after, branchId, item.productId, item.quantity),
        env.DB.prepare("INSERT INTO inventory_movements (id, business_id, branch_id, product_id, movement_type, quantity_change, quantity_before, quantity_after, reference_type, reference_id) VALUES (?, ?, ?, ?, 'sale', ?, ?, ?, 'sale', ?)")
          .bind(movementId, businessId, branchId, item.productId, -item.quantity, item.before, after, saleId)
      );
    }
    await env.DB.batch(statements);
    return json({ sale: { id: saleId, receipt_number: receipt, subtotal, discount, tax, total, payment_method: data.payment_method || "cash" } }, 201, origin);
  }

  if (path === "/api/expenses" && method === "GET") {
    const businessId = url.searchParams.get("business_id") || "";
    await requireBusiness(env, ctx.ownerId, businessId);
    const result = await env.DB.prepare("SELECT * FROM expenses WHERE business_id = ? ORDER BY expense_date DESC LIMIT 300")
      .bind(businessId).all();
    return json({ expenses: result.results }, 200, origin);
  }
  if (path === "/api/expenses" && method === "POST") {
    const data = await body(request);
    const businessId = String(data.business_id || "");
    const branchId = data.branch_id ? String(data.branch_id) : null;
    await requireBusiness(env, ctx.ownerId, businessId);
    if (branchId) await requireBranch(env, businessId, branchId);
    const category = String(data.category || "").trim();
    const description = String(data.description || "").trim();
    const amount = number(data.amount, "Amount");
    if (!category || !description || amount <= 0) throw new Error("Category, description, and a positive amount are required");
    const expenseId = id();
    await env.DB.prepare("INSERT INTO expenses (id, business_id, branch_id, category, description, amount, payment_method, expense_date, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(expenseId, businessId, branchId, category, description, amount, String(data.payment_method || "cash"), data.expense_date ? String(data.expense_date) : new Date().toISOString(), data.notes ? String(data.notes) : null).run();
    return json({ expense: { id: expenseId, business_id: businessId, branch_id: branchId, category, description, amount } }, 201, origin);
  }

  if (path === "/api/dashboard" && method === "GET") {
    const businessId = url.searchParams.get("business_id") || "";
    await requireBusiness(env, ctx.ownerId, businessId);
    const branchId = url.searchParams.get("branch_id") || "";
    if (branchId) await requireBranch(env, businessId, branchId);
    const salesSql = `SELECT COALESCE(SUM(total),0) AS total, COUNT(*) AS count FROM sales WHERE business_id = ? AND status = 'completed' AND date(created_at) = date('now','localtime')${branchId ? " AND branch_id = ?" : ""}`;
    const expenseSql = `SELECT COALESCE(SUM(amount),0) AS total FROM expenses WHERE business_id = ? AND date(expense_date) = date('now','localtime')${branchId ? " AND branch_id = ?" : ""}`;
    const productSql = "SELECT COUNT(*) AS total FROM products WHERE business_id = ?";
    const stockSql = `SELECT COUNT(*) AS total FROM branch_stock bs JOIN products p ON p.id = bs.product_id WHERE p.business_id = ? AND bs.quantity <= 5${branchId ? " AND bs.branch_id = ?" : ""}`;
    const bind = (sql: string) => branchId ? env.DB.prepare(sql).bind(businessId, branchId) : env.DB.prepare(sql).bind(businessId);
    const [sales, expenses, products, lowStock] = await Promise.all([
      bind(salesSql).first<any>(), bind(expenseSql).first<any>(),
      env.DB.prepare(productSql).bind(businessId).first<any>(), bind(stockSql).first<any>()
    ]);
    return json({ today_sales: Number(sales?.total || 0), sales_count: Number(sales?.count || 0), today_expenses: Number(expenses?.total || 0), estimated_profit: Number(sales?.total || 0) - Number(expenses?.total || 0), product_count: Number(products?.total || 0), low_stock_count: Number(lowStock?.total || 0) }, 200, origin);
  }

  return json({ error: "Endpoint not found" }, 404, origin);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      try {
        const result = await env.DB.prepare("SELECT COUNT(*) AS total FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").first<{total:number}>();
        return json({ status: "connected", tables: result?.total ?? 0 }, 200, origin);
      } catch {
        return json({ error: "Database connection failed" }, 500, origin);
      }
    }
    try {
      const ctx = await authenticate(request, env);
      return await handle(request, env, ctx, url, origin);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Request failed";
      const status = message === "Authentication required" || message === "Invalid session" || message === "Invalid signature" ? 401 :
        message.includes("not found or access denied") || message === "Business not found or access denied" ? 403 : 400;
      return json({ error: message }, status, origin);
    }
  }
};
