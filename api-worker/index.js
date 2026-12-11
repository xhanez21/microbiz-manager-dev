// MicroBiz Manager Development API
// Deploy this file to the existing microbiz-manager-dev-api Worker.
// Required binding: DB -> microbiz-manager-dev-db
// This worker intentionally allows only the development and existing production app origins.

const ISSUER = "https://expert-eft-293.clerk.accounts.dev";
const JWKS_URL = ISSUER + "/.well-known/jwks.json";
const ALLOWED_PARTIES = [
  "https://microbiz-manager-dev.xhanez21.workers.dev",
  "https://feature-core-business-modules-microbiz-manager-dev.xhanez21.workers.dev",
  "https://microbiz-manager.xhanez21.workers.dev"
];
let jwksCache = null;
let jwksCacheTime = 0;


function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
function decodeJSON(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}
async function getJWKS() {
  if (jwksCache && Date.now() - jwksCacheTime < 3600000) return jwksCache;
  const response = await fetch(JWKS_URL);
  if (!response.ok) throw new Error("JWKS unavailable");
  jwksCache = await response.json();
  jwksCacheTime = Date.now();
  return jwksCache;
}
async function verifyToken(token) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid token");
  const header = decodeJSON(parts[0]);
  const claims = decodeJSON(parts[1]);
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
function json(data, status = 200, origin = "") {
  return Response.json(data, { status, headers: corsHeaders(origin) });
}
function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": ALLOWED_PARTIES.includes(origin) ? origin : "",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
async function body(request) {
  try { return await request.json(); } catch { throw new Error("A valid JSON request body is required"); }
}
function id() { return crypto.randomUUID(); }
function number(value, label, min = 0) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) throw new Error(label + " must be a valid number");
  return n;
}
async function authenticate(request, env) {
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
  const owner = await env.DB.prepare("SELECT id FROM users WHERE auth_subject = ?").bind(claims.sub).first();
  if (!owner) throw new Error("Owner account could not be loaded");
  await env.DB.prepare(`
    INSERT INTO owner_profiles (id, clerk_user_id, email)
    VALUES (?, ?, ?)
    ON CONFLICT(clerk_user_id) DO UPDATE SET email = COALESCE(excluded.email, owner_profiles.email)
  `).bind(owner.id, claims.sub, typeof claims.email === "string" ? claims.email : null).run();
  return { ownerId: owner.id, clerkId: claims.sub };
}
async function ownsBusiness(env, ownerId, businessId) {
  const row = await env.DB.prepare("SELECT id FROM businesses WHERE id = ? AND owner_user_id = ?")
    .bind(businessId, ownerId).first();
  return !!row;
}
async function requireBusiness(env, ownerId, businessId) {
  if (!businessId || !(await ownsBusiness(env, ownerId, businessId))) throw new Error("Business not found or access denied");
}
async function requireBranch(env, businessId, branchId) {
  const row = await env.DB.prepare("SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1")
    .bind(branchId, businessId).first();
  if (!row) throw new Error("Active branch not found");
}

// Owner PIN helpers. PINs are stored only as PBKDF2 hashes.
async function hashOwnerPin(pin, saltBytes) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: saltBytes, iterations: 100000, hash: "SHA-256" }, material, 256);
  return new Uint8Array(bits);
}
function toHex(bytes) { return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join(""); }
function fromHex(hex) { return new Uint8Array((hex.match(/.{2}/g) || []).map(x => parseInt(x, 16))); }
function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function handle(request, env, ctx, url, origin) {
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


  // Owner PIN status and setup/change. The PIN is never returned to the browser.
  if (path === "/api/security/owner-pin/status" && method === "GET") {
    const businessId = url.searchParams.get("business_id") || "";
    await requireBusiness(env, ctx.ownerId, businessId);
    const row = await env.DB.prepare("SELECT business_id FROM business_owner_pins WHERE business_id = ?").bind(businessId).first();
    return json({ configured: !!row }, 200, origin);
  }
  if (path === "/api/security/owner-pin" && method === "PUT") {
    const data = await body(request);
    const businessId = String(data.business_id || "");
    const pin = String(data.pin || "");
    await requireBusiness(env, ctx.ownerId, businessId);
    if (!/^\d{6,12}$/.test(pin)) throw new Error("Owner PIN must contain 6 to 12 digits.");
    const current = await env.DB.prepare("SELECT pin_salt, pin_hash, failed_attempts, locked_until FROM business_owner_pins WHERE business_id = ?").bind(businessId).first();
    if (current) {
      const oldPin = String(data.old_pin || "");
      if (!/^\d{6,12}$/.test(oldPin)) throw new Error("Enter your current owner PIN to change it.");
      if (current.locked_until && new Date(current.locked_until + "Z").getTime() > Date.now()) throw new Error("Owner PIN is temporarily locked. Try again later.");
      const oldHash = await hashOwnerPin(oldPin, fromHex(current.pin_salt));
      if (!constantTimeEqual(oldHash, fromHex(current.pin_hash))) {
        const attempts = Number(current.failed_attempts || 0) + 1;
        await env.DB.prepare("UPDATE business_owner_pins SET failed_attempts = ?, locked_until = CASE WHEN ? >= 5 THEN datetime('now', '+15 minutes') ELSE NULL END WHERE business_id = ?")
          .bind(attempts, attempts, businessId).run();
        throw new Error(attempts >= 5 ? "Too many incorrect PIN attempts. Try again in 15 minutes." : "Current owner PIN is incorrect.");
      }
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await hashOwnerPin(pin, salt);
    await env.DB.prepare(`
      INSERT INTO business_owner_pins (business_id, owner_user_id, pin_salt, pin_hash, failed_attempts, locked_until, updated_at)
      VALUES (?, ?, ?, ?, 0, NULL, CURRENT_TIMESTAMP)
      ON CONFLICT(business_id) DO UPDATE SET owner_user_id = excluded.owner_user_id, pin_salt = excluded.pin_salt,
        pin_hash = excluded.pin_hash, failed_attempts = 0, locked_until = NULL, updated_at = CURRENT_TIMESTAMP
    `).bind(businessId, ctx.ownerId, toHex(salt), toHex(hash)).run();
    return json({ configured: true }, 200, origin);
  }

  // Archive products without deleting rows referenced by sales or inventory history.
  const archiveProductMatch = path.match(/^\/api\/products\/([^/]+)\/archive$/);
  if (archiveProductMatch && method === "POST") {
    const data = await body(request);
    const productId = archiveProductMatch[1];
    const product = await env.DB.prepare("SELECT id, business_id FROM products WHERE id = ?").bind(productId).first();
    if (!product) throw new Error("Product not found.");
    await requireBusiness(env, ctx.ownerId, product.business_id);
    const remainingStock = await env.DB.prepare("SELECT COALESCE(SUM(quantity), 0) AS quantity FROM branch_stock WHERE product_id = ?").bind(productId).first();
    if (Number(remainingStock?.quantity || 0) > 0) throw new Error("Clear this product's stock at every branch before archiving it.");
    await env.DB.prepare("INSERT OR IGNORE INTO archived_products (product_id, business_id, archived_by, reason) VALUES (?, ?, ?, ?)")
      .bind(productId, product.business_id, ctx.ownerId, String(data.reason || "Archived by owner").slice(0, 300)).run();
    return json({ archived: true }, 200, origin);
  }

  if (path === "/api/products" && method === "GET") {
    const businessId = url.searchParams.get("business_id") || "";
    await requireBusiness(env, ctx.ownerId, businessId);
    const result = await env.DB.prepare("SELECT p.id, p.name, p.sku, p.price, p.cost, p.created_at FROM products p WHERE p.business_id = ? AND NOT EXISTS (SELECT 1 FROM archived_products ap WHERE ap.product_id = p.id) ORDER BY p.name")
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
    const current = await env.DB.prepare("SELECT id, business_id FROM products WHERE id = ?").bind(productId).first();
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
      WHERE p.business_id = ? AND NOT EXISTS (SELECT 1 FROM archived_products ap WHERE ap.product_id = p.id) ORDER BY p.name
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
    const product = await env.DB.prepare("SELECT id FROM products WHERE id = ? AND business_id = ? AND NOT EXISTS (SELECT 1 FROM archived_products ap WHERE ap.product_id = products.id)")
      .bind(productId, businessId).first();
    if (!product) throw new Error("Product not found");
    const delta = Number(data.quantity_change);
    if (!Number.isFinite(delta) || delta === 0) throw new Error("Quantity change must be a non-zero number");
    const stock = await env.DB.prepare("SELECT quantity FROM branch_stock WHERE branch_id = ? AND product_id = ?")
      .bind(branchId, productId).first();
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


  // Clear current stock with a traceable stock-out movement; never delete movement history.
  if (path === "/api/inventory/clear" && method === "POST") {
    const data = await body(request);
    const businessId = String(data.business_id || "");
    const branchId = String(data.branch_id || "");
    const productId = String(data.product_id || "");
    await requireBusiness(env, ctx.ownerId, businessId);
    await requireBranch(env, businessId, branchId);
    const product = await env.DB.prepare("SELECT id FROM products WHERE id = ? AND business_id = ?").bind(productId, businessId).first();
    if (!product) throw new Error("Product not found.");
    const stock = await env.DB.prepare("SELECT quantity FROM branch_stock WHERE branch_id = ? AND product_id = ?")
      .bind(branchId, productId).first();
    const before = Number(stock?.quantity || 0);
    if (before <= 0) throw new Error("There is no stock to clear.");
    const movementId = id();
    await env.DB.batch([
      env.DB.prepare("UPDATE branch_stock SET quantity = 0 WHERE branch_id = ? AND product_id = ? AND quantity = ?")
        .bind(branchId, productId, before),
      env.DB.prepare("INSERT INTO inventory_movements (id, business_id, branch_id, product_id, movement_type, quantity_change, quantity_before, quantity_after, notes) SELECT ?, ?, ?, ?, 'stock_clear', ?, ?, 0, ? WHERE changes() = 1")
        .bind(movementId, businessId, branchId, productId, -before, before, "Inventory cleared by owner")
    ]);
    return json({ cleared: true, quantity_before: before, quantity_after: 0 }, 200, origin);
  }


  // Void a completed sale with owner PIN verification and one-time stock restoration.
  const voidSaleMatch = path.match(/^\/api\/sales\/([^/]+)\/void$/);
  if (voidSaleMatch && method === "POST") {
    const data = await body(request);
    const saleId = voidSaleMatch[1];
    const sale = await env.DB.prepare("SELECT id, business_id, branch_id, status FROM sales WHERE id = ?").bind(saleId).first();
    if (!sale) throw new Error("Sale not found.");
    await requireBusiness(env, ctx.ownerId, sale.business_id);
    if (sale.status !== "completed") throw new Error("Only completed sales can be voided.");
    const pinRow = await env.DB.prepare("SELECT pin_salt, pin_hash, failed_attempts, locked_until FROM business_owner_pins WHERE business_id = ? AND owner_user_id = ?")
      .bind(sale.business_id, ctx.ownerId).first();
    if (!pinRow) throw new Error("Set an owner PIN before voiding sales.");
    if (pinRow.locked_until && new Date(pinRow.locked_until + "Z").getTime() > Date.now()) throw new Error("Owner PIN is temporarily locked. Try again later.");
    const pin = String(data.pin || "");
    const submittedHash = /^\d{6,12}$/.test(pin) ? await hashOwnerPin(pin, fromHex(pinRow.pin_salt)) : new Uint8Array(32);
    if (!constantTimeEqual(submittedHash, fromHex(pinRow.pin_hash))) {
      const attempts = Number(pinRow.failed_attempts || 0) + 1;
      await env.DB.prepare("UPDATE business_owner_pins SET failed_attempts = ?, locked_until = CASE WHEN ? >= 5 THEN datetime('now', '+15 minutes') ELSE NULL END WHERE business_id = ?")
        .bind(attempts, attempts, sale.business_id).run();
      throw new Error(attempts >= 5 ? "Too many incorrect PIN attempts. Try again in 15 minutes." : "Incorrect owner PIN.");
    }
    const reason = String(data.reason || "").trim();
    if (reason.length < 3) throw new Error("Enter a short reason for voiding this sale.");
    const items = await env.DB.prepare("SELECT product_id, SUM(quantity) AS quantity FROM sale_items WHERE sale_id = ? AND product_id IS NOT NULL GROUP BY product_id")
      .bind(saleId).all();
    const statements = [
      env.DB.prepare("UPDATE sales SET status = 'voided' WHERE id = ? AND business_id = ? AND status = 'completed'")
        .bind(saleId, sale.business_id),
      env.DB.prepare("INSERT INTO sale_voids (sale_id, business_id, voided_by, reason) SELECT ?, ?, ?, ? WHERE changes() = 1")
        .bind(saleId, sale.business_id, ctx.ownerId, reason.slice(0, 300)),
      env.DB.prepare("UPDATE business_owner_pins SET failed_attempts = 0, locked_until = NULL WHERE business_id = ?").bind(sale.business_id)
    ];
    for (const item of items.results) {
      const quantity = Number(item.quantity || 0);
      if (quantity <= 0) continue;
      statements.push(
        env.DB.prepare(`UPDATE branch_stock SET quantity = quantity + ?
          WHERE branch_id = ? AND product_id = ?
          AND EXISTS (SELECT 1 FROM sale_voids WHERE sale_id = ?)
          AND NOT EXISTS (SELECT 1 FROM inventory_movements WHERE reference_type = 'sale_void' AND reference_id = ? AND product_id = ?)`)
          .bind(quantity, sale.branch_id, item.product_id, saleId, saleId, item.product_id),
        env.DB.prepare(`INSERT INTO inventory_movements
          (id, business_id, branch_id, product_id, movement_type, quantity_change, quantity_before, quantity_after, reference_type, reference_id, notes)
          SELECT ?, ?, ?, ?, 'sale_void', ?, quantity - ?, quantity, 'sale_void', ?, ?
          FROM branch_stock
          WHERE branch_id = ? AND product_id = ?
          AND EXISTS (SELECT 1 FROM sale_voids WHERE sale_id = ?)
          AND NOT EXISTS (SELECT 1 FROM inventory_movements WHERE reference_type = 'sale_void' AND reference_id = ? AND product_id = ?)`)
          .bind(id(), sale.business_id, sale.branch_id, item.product_id, quantity, quantity, saleId, reason.slice(0, 300), sale.branch_id, item.product_id, saleId, saleId, item.product_id)
      );
    }
    await env.DB.batch(statements);
    const voided = await env.DB.prepare("SELECT sale_id FROM sale_voids WHERE sale_id = ?").bind(saleId).first();
    if (!voided) throw new Error("Sale could not be voided. It may already have been processed.");
    return json({ voided: true, stock_restored: true }, 200, origin);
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
    const preparedItems = [];
    let subtotal = 0;
    for (const item of data.items) {
      const productId = String(item.product_id || "");
      const quantity = number(item.quantity, "Quantity");
      if (quantity <= 0) throw new Error("Quantity must be greater than zero");
      const product = await env.DB.prepare("SELECT id, name, price, cost FROM products WHERE id = ? AND business_id = ? AND NOT EXISTS (SELECT 1 FROM archived_products ap WHERE ap.product_id = products.id)")
        .bind(productId, businessId).first();
      if (!product) throw new Error("A selected product was not found");
      const stock = await env.DB.prepare("SELECT quantity FROM branch_stock WHERE branch_id = ? AND product_id = ?")
        .bind(branchId, productId).first();
      const available = Number(stock?.quantity || 0);
      if (available < quantity) throw new Error("Insufficient stock for " + product.name);
      const unitPrice = item.unit_price === undefined ? Number(product.price) : number(item.unit_price, "Unit price");
      const lineTotal = quantity * unitPrice;
      subtotal += lineTotal;
      preparedItems.push({ productId, name: product.name, quantity, unitPrice, unitCost: Number(product.cost || 0), lineTotal, before: available });
    }
    if (data.customer_id) {
      const customer = await env.DB.prepare("SELECT id FROM customers WHERE id = ? AND business_id = ?")
        .bind(String(data.customer_id), businessId).first();
      if (!customer) throw new Error("Customer not found in this business");
    }
    const discount = number(data.discount ?? 0, "Discount");
    if (discount > subtotal) throw new Error("Discount cannot exceed subtotal");
    const tax = number(data.tax ?? 0, "Tax");
    const total = subtotal - discount + tax;
    const saleId = id();
    const receipt = "MB-" + new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14) + "-" + saleId.slice(0, 6).toUpperCase();
    const statements = [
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


  const voidExpenseMatch = path.match(/^\/api\/expenses\/([^/]+)\/void$/);
  if (voidExpenseMatch && method === "POST") {
    const data = await body(request);
    const expenseId = voidExpenseMatch[1];
    const expense = await env.DB.prepare("SELECT id, business_id FROM expenses WHERE id = ?").bind(expenseId).first();
    if (!expense) throw new Error("Expense not found.");
    await requireBusiness(env, ctx.ownerId, expense.business_id);
    const reason = String(data.reason || "Voided by owner").trim().slice(0, 300);
    await env.DB.prepare("INSERT OR IGNORE INTO expense_voids (expense_id, business_id, voided_by, reason) VALUES (?, ?, ?, ?)")
      .bind(expenseId, expense.business_id, ctx.ownerId, reason).run();
    return json({ voided: true }, 200, origin);
  }

  if (path === "/api/expenses" && method === "GET") {
    const businessId = url.searchParams.get("business_id") || "";
    await requireBusiness(env, ctx.ownerId, businessId);
    const result = await env.DB.prepare("SELECT e.* FROM expenses e WHERE e.business_id = ? AND NOT EXISTS (SELECT 1 FROM expense_voids ev WHERE ev.expense_id = e.id) ORDER BY e.expense_date DESC LIMIT 300")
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
    const expenseSql = `SELECT COALESCE(SUM(e.amount),0) AS total FROM expenses e WHERE e.business_id = ? AND date(e.expense_date) = date('now','localtime') AND NOT EXISTS (SELECT 1 FROM expense_voids ev WHERE ev.expense_id = e.id)${branchId ? " AND e.branch_id = ?" : ""}`;
    const productSql = "SELECT COUNT(*) AS total FROM products p WHERE business_id = ? AND NOT EXISTS (SELECT 1 FROM archived_products ap WHERE ap.product_id = p.id)";
    const stockSql = `SELECT COUNT(*) AS total FROM products p LEFT JOIN branch_stock bs ON bs.product_id = p.id ${branchId ? "AND bs.branch_id = ?" : ""} WHERE p.business_id = ? AND COALESCE(bs.quantity, 0) <= 5 AND NOT EXISTS (SELECT 1 FROM archived_products ap WHERE ap.product_id = p.id)`;
    const bindBusinessThenBranch = (sql) => branchId
      ? env.DB.prepare(sql).bind(businessId, branchId)
      : env.DB.prepare(sql).bind(businessId);
    const bindStock = (sql) => branchId
      ? env.DB.prepare(sql).bind(branchId, businessId)
      : env.DB.prepare(sql).bind(businessId);
    const [sales, expenses, products, lowStock] = await Promise.all([
      bindBusinessThenBranch(salesSql).first(),
      bindBusinessThenBranch(expenseSql).first(),
      env.DB.prepare(productSql).bind(businessId).first(),
      bindStock(stockSql).first()
    ]);
    return json({ today_sales: Number(sales?.total || 0), sales_count: Number(sales?.count || 0), today_expenses: Number(expenses?.total || 0), estimated_profit: Number(sales?.total || 0) - Number(expenses?.total || 0), product_count: Number(products?.total || 0), low_stock_count: Number(lowStock?.total || 0) }, 200, origin);
  }


  // Business Intelligence: deterministic, read-only sales velocity and stock-risk signals.
  if (path === "/api/intelligence" && method === "GET") {
    const businessId = url.searchParams.get("business_id") || "";
    const branchId = url.searchParams.get("branch_id") || "";
    await requireBusiness(env, ctx.ownerId, businessId);
    if (branchId) await requireBranch(env, businessId, branchId);

    const branchFilter = branchId ? " AND b.id = ?" : "";
    const query = `
      SELECT
        p.id AS product_id,
        p.name AS product_name,
        b.id AS branch_id,
        b.name AS branch_name,
        COALESCE(bs.quantity, 0) AS current_stock,
        COALESCE(SUM(CASE WHEN s.created_at >= datetime('now','-7 days') THEN si.quantity ELSE 0 END), 0) AS sold_last_7,
        COALESCE(SUM(CASE WHEN s.created_at >= datetime('now','-14 days') AND s.created_at < datetime('now','-7 days') THEN si.quantity ELSE 0 END), 0) AS sold_previous_7
      FROM products p
      JOIN branches b ON b.business_id = p.business_id AND b.is_active = 1
      LEFT JOIN branch_stock bs ON bs.product_id = p.id AND bs.branch_id = b.id
      LEFT JOIN sale_items si ON si.product_id = p.id
      LEFT JOIN sales s ON s.id = si.sale_id
        AND s.business_id = p.business_id
        AND s.branch_id = b.id
        AND s.status = 'completed'
        AND s.created_at >= datetime('now','-14 days')
      WHERE p.business_id = ? AND NOT EXISTS (SELECT 1 FROM archived_products ap WHERE ap.product_id = p.id)${branchFilter}
      GROUP BY p.id, b.id
      ORDER BY p.name, b.name
    `;
    const rows = await env.DB.prepare(query).bind(...(branchId ? [businessId, branchId] : [businessId])).all();
    const insights = [];

    for (const row of rows.results || []) {
      const stock = Number(row.current_stock || 0);
      const last7 = Number(row.sold_last_7 || 0);
      const previous7 = Number(row.sold_previous_7 || 0);
      const dailyRate = last7 / 7;
      const previousDailyRate = previous7 / 7;
      const daysCover = dailyRate > 0 ? stock / dailyRate : null;
      const salesSpike = previous7 > 0 && last7 >= 3 && dailyRate >= previousDailyRate * 1.5;

      let type = "";
      let severity = "";
      let title = "";
      let reason = "";
      if (dailyRate > 0 && daysCover <= 3) {
        type = "stockout_risk";
        severity = daysCover <= 2 ? "urgent" : "warning";
        title = "Possible stockout";
        reason = `Current stock may last about ${daysCover.toFixed(1)} days at the recent sales rate.`;
      } else if (salesSpike) {
        type = "sales_spike";
        severity = "warning";
        title = "Sales are accelerating";
        reason = `Sold ${last7} units in the last 7 days, compared with ${previous7} in the previous 7 days.`;
      } else if (stock <= 5 && dailyRate > 0) {
        type = "low_stock";
        severity = "warning";
        title = "Low stock with active demand";
        reason = `Only ${stock} units remain, with an average of ${dailyRate.toFixed(1)} units sold per day.`;
      }

      if (type) insights.push({
        type, severity, title,
        product_id: row.product_id,
        product_name: row.product_name,
        branch_id: row.branch_id,
        branch_name: row.branch_name,
        current_stock: stock,
        sold_last_7: last7,
        sold_previous_7: previous7,
        daily_rate: Number(dailyRate.toFixed(2)),
        days_cover: daysCover === null ? null : Number(daysCover.toFixed(1)),
        reason
      });
    }

    const priority = { urgent: 0, warning: 1 };
    insights.sort((a, b) => priority[a.severity] - priority[b.severity] || (a.days_cover ?? 999) - (b.days_cover ?? 999));
    return json({
      insights,
      counts: {
        urgent: insights.filter(item => item.severity === "urgent").length,
        sales_spikes: insights.filter(item => item.type === "sales_spike").length,
        stock_risks: insights.filter(item => item.type === "stockout_risk" || item.type === "low_stock").length
      },
      period_days: 7
    }, 200, origin);
  }

  // AI Support: authenticated, read-only investigation of the current owner's business data.
  if (path === "/api/ai-support/chat" && method === "POST") {
    const data = await body(request);
    const question = String(data.question || "").trim().slice(0, 2000);
    const businessId = String(data.business_id || "");
    const branchId = data.branch_id ? String(data.branch_id) : "";
    if (!question) throw new Error("Please enter a question.");
    await requireBusiness(env, ctx.ownerId, businessId);
    if (branchId) await requireBranch(env, businessId, branchId);
    if (!env.AI || typeof env.AI.run !== "function") {
      return json({ error: "AI Support is not configured yet. You can create a Human Support ticket instead.", escalationSuggested: true, configurationRequired: true }, 503, origin);
    }
    const branchFilter = branchId ? " AND branch_id = ?" : "";
    const bindBusinessBranch = (sql) => branchId
      ? env.DB.prepare(sql).bind(businessId, branchId)
      : env.DB.prepare(sql).bind(businessId);
    const [products, productDetails, branches, salesAll, salesMonth, salesToday, expensesAll, expensesMonth, expensesToday, stock, recentSales, recentExpenses] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS count FROM products WHERE business_id = ? AND NOT EXISTS (SELECT 1 FROM archived_products ap WHERE ap.product_id = products.id)").bind(businessId).first(),
      env.DB.prepare("SELECT name, sku, price, cost FROM products WHERE business_id = ? AND NOT EXISTS (SELECT 1 FROM archived_products ap WHERE ap.product_id = products.id) ORDER BY name LIMIT 50").bind(businessId).all(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM branches WHERE business_id = ? AND is_active = 1").bind(businessId).first(),
      bindBusinessBranch("SELECT COUNT(*) AS count, COALESCE(SUM(total),0) AS total FROM sales WHERE business_id = ? AND status = 'completed'" + branchFilter).first(),
      bindBusinessBranch("SELECT COUNT(*) AS count, COALESCE(SUM(total),0) AS total FROM sales WHERE business_id = ? AND status = 'completed' AND date(created_at) >= date('now','start of month','localtime')" + branchFilter).first(),
      bindBusinessBranch("SELECT COUNT(*) AS count, COALESCE(SUM(total),0) AS total FROM sales WHERE business_id = ? AND status = 'completed' AND date(created_at) = date('now','localtime')" + branchFilter).first(),
      bindBusinessBranch("SELECT COUNT(*) AS count, COALESCE(SUM(e.amount),0) AS total FROM expenses e WHERE business_id = ? AND NOT EXISTS (SELECT 1 FROM expense_voids ev WHERE ev.expense_id = e.id)" + branchFilter).first(),
      bindBusinessBranch("SELECT COUNT(*) AS count, COALESCE(SUM(e.amount),0) AS total FROM expenses e WHERE business_id = ? AND date(expense_date) >= date('now','start of month','localtime') AND NOT EXISTS (SELECT 1 FROM expense_voids ev WHERE ev.expense_id = e.id)" + branchFilter).first(),
      bindBusinessBranch("SELECT COUNT(*) AS count, COALESCE(SUM(e.amount),0) AS total FROM expenses e WHERE business_id = ? AND date(expense_date) = date('now','localtime') AND NOT EXISTS (SELECT 1 FROM expense_voids ev WHERE ev.expense_id = e.id)" + branchFilter).first(),
      branchId
        ? env.DB.prepare("SELECT COUNT(*) AS product_count, COALESCE(SUM(quantity),0) AS units, SUM(CASE WHEN quantity <= 5 THEN 1 ELSE 0 END) AS low_stock FROM branch_stock WHERE branch_id = ?").bind(branchId).first()
        : env.DB.prepare("SELECT COUNT(*) AS product_count, COALESCE(SUM(quantity),0) AS units, SUM(CASE WHEN quantity <= 5 THEN 1 ELSE 0 END) AS low_stock FROM branch_stock WHERE branch_id IN (SELECT id FROM branches WHERE business_id = ? AND is_active = 1)").bind(businessId).first(),
      bindBusinessBranch("SELECT receipt_number, total, payment_method, created_at FROM sales WHERE business_id = ? AND status = 'completed'" + branchFilter + " ORDER BY created_at DESC LIMIT 20").all(),
      bindBusinessBranch("SELECT category, description, amount, expense_date FROM expenses e WHERE business_id = ? AND NOT EXISTS (SELECT 1 FROM expense_voids ev WHERE ev.expense_id = e.id)" + branchFilter + " ORDER BY expense_date DESC LIMIT 20").all()
    ]);
    const context = {
      scope: branchId ? "selected branch" : "all active branches",
      currentDate: new Date().toISOString().slice(0, 10),
      products: {
        total: Number(products?.count || 0),
        items: (productDetails.results || []).map(product => ({
          name: product.name,
          sku: product.sku,
          price: Number(product.price || 0),
          cost: Number(product.cost || 0)
        }))
      },
      activeBranches: Number(branches?.count || 0),
      sales: {
        allTime: { transactions: Number(salesAll?.count || 0), total: Number(salesAll?.total || 0) },
        monthToDate: { transactions: Number(salesMonth?.count || 0), total: Number(salesMonth?.total || 0) },
        today: { transactions: Number(salesToday?.count || 0), total: Number(salesToday?.total || 0) },
        recent: recentSales.results || []
      },
      expenses: {
        allTime: { records: Number(expensesAll?.count || 0), total: Number(expensesAll?.total || 0) },
        monthToDate: { records: Number(expensesMonth?.count || 0), total: Number(expensesMonth?.total || 0) },
        today: { records: Number(expensesToday?.count || 0), total: Number(expensesToday?.total || 0) },
        recent: recentExpenses.results || []
      },
      inventory: {
        productRows: Number(stock?.product_count || 0),
        totalUnits: Number(stock?.units || 0),
        lowStockRows: Number(stock?.low_stock || 0)
      },
      receiptLookup
    };
    // Exact receipt lookup is read-only and scoped to this authenticated business and selected branch.
    const receiptMatch = question.match(/\bMB-\d{14}-[A-F0-9]{6}\b/i);
    let receiptLookup = null;
    if (receiptMatch) {
      const receiptNumber = receiptMatch[0].toUpperCase();
      const receiptSql = "SELECT s.id, s.receipt_number, s.status, s.subtotal, s.discount, s.tax, s.total, s.payment_method, s.created_at, b.name AS branch_name, sv.reason AS void_reason FROM sales s JOIN branches b ON b.id = s.branch_id LEFT JOIN sale_voids sv ON sv.sale_id = s.id WHERE s.business_id = ? AND s.receipt_number = ?" + (branchId ? " AND s.branch_id = ?" : "") + " LIMIT 1";
      const receiptQuery = branchId
        ? env.DB.prepare(receiptSql).bind(businessId, receiptNumber, branchId)
        : env.DB.prepare(receiptSql).bind(businessId, receiptNumber);
      const sale = await receiptQuery.first();
      if (!sale) {
        receiptLookup = { requestedReceipt: receiptNumber, found: false, note: "No matching receipt exists in the authorized business and selected branch scope." };
      } else {
        const items = await env.DB.prepare("SELECT item_name, quantity, unit_price, line_total FROM sale_items WHERE sale_id = ? ORDER BY rowid").bind(sale.id).all();
        receiptLookup = {
          requestedReceipt: receiptNumber,
          found: true,
          sale: { receiptNumber: sale.receipt_number, status: sale.status, branch: sale.branch_name, date: sale.created_at, paymentMethod: sale.payment_method, subtotal: Number(sale.subtotal || 0), discount: Number(sale.discount || 0), tax: Number(sale.tax || 0), total: Number(sale.total || 0), voidReason: sale.void_reason || null },
          items: (items.results || []).map(item => ({ product: item.item_name, quantity: Number(item.quantity || 0), unitPrice: Number(item.unit_price || 0), lineTotal: Number(item.line_total || 0) }))
        };
      }
    }
    const issuePattern = /\b(error|bug|crash|crashing|not working|doesn't work|does not work|can't|cannot|unable to|failed|failure|keeps loading|stuck|blank screen|won't save|cannot save)\b/i;
    const escalationSuggested = issuePattern.test(question);

    // Permanent product knowledge: this describes the app, not the owner's private business data.
    const knowledgeBase = [
      "PRODUCT OVERVIEW: MicroBiz Manager is a small-business management workspace for managing products, branch inventory, sales, expenses, and business performance.",
      "DASHBOARD: Shows today's completed sales, today's recorded expenses, estimated profit (sales less expenses), product count, low-stock count, recent sales, and quick actions. Dashboard figures are based on saved records and the selected business/branch scope.",
      "PRODUCTS: Stores product name, SKU, selling price, and cost. Product records belong to a business. Adding or editing a product does not itself create stock.",
      "INVENTORY: Shows each product's on-hand quantity at the selected active branch. Stock adjustments record a movement and update branch stock. A sale also deducts sold quantities from branch stock. The current AI investigation is read-only and cannot adjust stock.",
      "SALES: A sale requires at least one product item, a valid active branch, sufficient available stock, and a valid quantity. Sale totals are subtotal minus discount plus tax. Recording a sale creates sale items and inventory movements and deducts stock. Sales summaries count records marked completed.",
      "RECEIPTS: When an exact MB receipt code is supplied, use the read-only receipt lookup inside the authenticated business and selected branch scope. If found, use the verified status, branch, date, payment method, totals, line items, and void reason. If not found, say no matching receipt was found in the authorized scope. Never guess or search other businesses.",
      "EXPENSES: Records business spending with category, description, amount, payment method, date, optional branch, and notes. Expense totals are sums of recorded amounts; they are not automatically proof of profit or cash balance.",
      "REPORTS: Use available saved sales, expenses, and inventory information to summarize performance. Estimated profit in the dashboard is a simple sales-minus-expenses estimate, not a full accounting statement, and does not automatically include cost of goods, taxes, liabilities, or every accounting adjustment.",
      "BRANCHES: A business can have multiple locations. Inventory is branch-specific. When a branch is selected, branch-scoped figures should be described as that branch only; when no branch is selected, the supplied context covers all active branches.",
      "HUMAN SUPPORT: The Support module creates a conversation with the MicroBiz Support team. AI Support should answer ordinary product and usage questions first. Recommend Human Support for genuine bugs, failed actions, security/account issues, or questions the supplied information cannot resolve.",
      "LIMITATIONS: Do not claim features not described in this knowledge base or verified business context. Do not invent data, causes, records, permissions, or completed actions. AI Support is read-only. If historical detail is not included in the supplied context, say so and ask a focused follow-up."
    ].join("\n");
    const systemPrompt = "You are MicroBiz Manager AI Support, the first line of help for the MicroBiz Manager application. Use the product knowledge base and verified business context supplied with each request. Answer ordinary how-to and business questions directly; do not push users to Human Support by default. Escalate only when the user reports an actual error, bug, crash, failed action, security/account issue, or when available information cannot resolve the request. Explain calculations with their numbers, period, and branch/business scope. Never invent records, totals, causes, or features. If data is missing, state what is missing. You are strictly read-only: never claim to create, edit, delete, adjust, or fix anything. Never expose internal IDs, tokens, or private customer details. For receipt investigations, rely only on the exact receipt lookup object; distinguish completed and voided receipts, calculate only from verified line items, and state when a receipt is not found. Do not infer inventory movement history from receipt data alone. Use concise, clear professional English.";
    const history = Array.isArray(data.history) ? data.history
      .filter(item => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string")
      .slice(-10)
      .map(item => ({ role: item.role, content: item.content.slice(0, 1500) })) : [];
    const userPrompt = "Current customer question: " + question + "\n\nVerified business context (JSON):\n" + JSON.stringify(context) + "\n\nProduct items are business-wide and include up to 50 registered products. Use their names, SKUs, prices, and costs to answer product-detail questions. If the requested product is not in the supplied items, say it was not included in the available product list.";
    let aiResult;
    try {
      aiResult = await env.AI.run("@cf/google/gemma-4-26b-a4b-it", {
        messages: [
          { role: "system", content: systemPrompt + "\n\nMICROBIZ MANAGER KNOWLEDGE BASE:\n" + knowledgeBase },
          ...history,
          { role: "user", content: userPrompt }
        ],
        max_tokens: 550,
        temperature: 0.2,
        chat_template_kwargs: { enable_thinking: false }
      });
    } catch (error) {
      console.error("AI Support inference failed:", error instanceof Error ? error.message : String(error));
      return json({ error: "AI Support is temporarily unable to generate a response. Please try again shortly.", escalationSuggested: false, diagnostic: "inference_failed" }, 503, origin);
    }
    const responseCandidates = [
      aiResult?.response,
      aiResult?.result?.response,
      aiResult?.choices?.[0]?.message?.content,
      aiResult?.result?.choices?.[0]?.message?.content,
      aiResult?.output_text
    ];
    const replyValue = responseCandidates.find(value =>
      (typeof value === "string" && value.trim()) ||
      (Array.isArray(value) && value.some(part => typeof part?.text === "string" && part.text.trim()))
    );
    const reply = typeof replyValue === "string"
      ? replyValue.trim()
      : Array.isArray(replyValue)
        ? replyValue.map(part => typeof part?.text === "string" ? part.text : "").join("").trim()
        : "";
    if (!reply) {
      console.error("AI Support returned no readable text. Result keys:", Object.keys(aiResult || {}).join(","), "choices:", Array.isArray(aiResult?.choices) ? aiResult.choices.length : 0);
      return json({ error: "AI Support received an empty response. Please try again shortly.", escalationSuggested: false, diagnostic: "empty_model_response" }, 502, origin);
    }
    const needsHumanReview = escalationSuggested || /contact human support|support team should investigate|technical issue|application error|suspected bug/i.test(reply);
    return json({ reply, escalationSuggested: needsHumanReview, contextScope: context.scope }, 200, origin);
  }

  // Support chat: access is enforced on the server using the configured Clerk user ID.
  const admin = !!env.ADMIN_CLERK_USER_ID && ctx.clerkId === env.ADMIN_CLERK_USER_ID;
  if (path === "/api/support/admin-check" && method === "GET") {
    return json({ is_admin: admin }, 200, origin);
  }
  if (path === "/api/support/conversations" && method === "GET") {
    const result = admin
      ? await env.DB.prepare(`SELECT c.*, u.email AS owner_email FROM support_conversations c JOIN users u ON u.id = c.owner_id ORDER BY c.last_message_at DESC LIMIT 200`).all()
      : await env.DB.prepare("SELECT * FROM support_conversations WHERE owner_id = ? ORDER BY last_message_at DESC LIMIT 100").bind(ctx.ownerId).all();
    return json({ conversations: result.results || [] }, 200, origin);
  }
  if (path === "/api/support/conversations" && method === "POST") {
    const data = await body(request);
    const subject = String(data.subject || "").trim().slice(0, 120);
    const message = String(data.message || "").trim().slice(0, 5000);
    const businessId = data.business_id ? String(data.business_id) : null;
    if (!subject || !message) throw new Error("A subject and message are required");
    if (businessId) await requireBusiness(env, ctx.ownerId, businessId);
    const conversationId = id();
    const messageId = id();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO support_conversations (id, owner_id, business_id, subject, status, last_message_at) VALUES (?, ?, ?, ?, 'open', CURRENT_TIMESTAMP)").bind(conversationId, ctx.ownerId, businessId, subject),
      env.DB.prepare("INSERT INTO support_messages (id, conversation_id, sender_id, sender_type, message) VALUES (?, ?, ?, 'owner', ?)").bind(messageId, conversationId, ctx.ownerId, message)
    ]);
    return json({ conversation: { id: conversationId, owner_id: ctx.ownerId, business_id: businessId, subject, status: "open" } }, 201, origin);
  }
  const supportMatch = path.match(/^\/api\/support\/conversations\/([^/]+)(?:\/(messages|status))?$/);
  if (supportMatch) {
    const conversationId = supportMatch[1];
    const subroute = supportMatch[2] || "";
    const conversation = await env.DB.prepare("SELECT * FROM support_conversations WHERE id = ?").bind(conversationId).first();
    if (!conversation) throw new Error("Support conversation not found");
    if (!admin && conversation.owner_id !== ctx.ownerId) throw new Error("Support conversation not found or access denied");
    if (subroute === "messages" && method === "GET") {
      const result = await env.DB.prepare("SELECT id, sender_type, message, created_at FROM support_messages WHERE conversation_id = ? ORDER BY created_at ASC").bind(conversationId).all();
      return json({ messages: result.results || [] }, 200, origin);
    }
    if (subroute === "messages" && method === "POST") {
      const data = await body(request);
      const message = String(data.message || "").trim().slice(0, 5000);
      if (!message) throw new Error("Message cannot be empty");
      const messageId = id();
      const senderType = admin ? "admin" : "owner";
      await env.DB.batch([
        env.DB.prepare("INSERT INTO support_messages (id, conversation_id, sender_id, sender_type, message) VALUES (?, ?, ?, ?, ?)").bind(messageId, conversationId, admin ? ctx.clerkId : ctx.ownerId, senderType, message),
        env.DB.prepare("UPDATE support_conversations SET last_message_at = CURRENT_TIMESTAMP, status = ? WHERE id = ?").bind(admin ? "pending" : "open", conversationId)
      ]);
      return json({ sent: true, message: { id: messageId, sender_type: senderType, message } }, 201, origin);
    }
    if (subroute === "status" && method === "PATCH") {
      if (!admin) throw new Error("Administrator access required");
      const data = await body(request);
      const status = String(data.status || "");
      if (!["open", "pending", "closed"].includes(status)) throw new Error("Invalid support status");
      await env.DB.prepare("UPDATE support_conversations SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(status, conversationId).run();
      return json({ updated: true }, 200, origin);
    }
    if (!subroute && method === "DELETE") {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM support_messages WHERE conversation_id = ?").bind(conversationId),
        env.DB.prepare("DELETE FROM support_conversations WHERE id = ?").bind(conversationId)
      ]);
      return json({ deleted: true }, 200, origin);
    }
  }

  return json({ error: "Endpoint not found" }, 404, origin);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      try {
        const result = await env.DB.prepare("SELECT COUNT(*) AS total FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").first();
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
