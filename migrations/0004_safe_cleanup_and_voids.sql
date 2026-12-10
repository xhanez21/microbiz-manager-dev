-- MicroBiz Manager development migration 0004: safe record cleanup and sale voiding.
-- Apply once to microbiz-manager-dev-db. No existing business records are deleted.

CREATE TABLE IF NOT EXISTS archived_products (
  product_id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  archived_by TEXT NOT NULL,
  reason TEXT,
  archived_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (business_id) REFERENCES businesses(id)
);

CREATE TABLE IF NOT EXISTS inventory_clear_audit (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  cleared_by TEXT NOT NULL,
  quantity_before REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS business_owner_pins (
  business_id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (business_id) REFERENCES businesses(id)
);

CREATE TABLE IF NOT EXISTS sale_voids (
  sale_id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  voided_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (sale_id) REFERENCES sales(id),
  FOREIGN KEY (business_id) REFERENCES businesses(id)
);

CREATE TABLE IF NOT EXISTS expense_voids (
  expense_id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  voided_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (expense_id) REFERENCES expenses(id),
  FOREIGN KEY (business_id) REFERENCES businesses(id)
);
