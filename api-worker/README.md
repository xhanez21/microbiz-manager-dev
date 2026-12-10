# Development API deployment

This folder contains the source for the separate `microbiz-manager-dev-api` Cloudflare Worker. It is intentionally kept separate from the frontend Worker in the repository root.

## Before deploying

1. Open Cloudflare Dashboard → Workers & Pages → D1 → `microbiz-manager-dev-db` → Console.
2. Open `migrations/0002_core_operations.sql` from this branch in GitHub and copy the complete SQL into the D1 Console.
3. Run the migration once. It uses `CREATE TABLE IF NOT EXISTS` and does not drop existing tables.
4. Confirm these six tables appear: `sales`, `sale_items`, `expenses`, `inventory_movements`, `product_bundles`, and `bundle_items`.

## Deploy the API Worker

1. Open Workers & Pages → `microbiz-manager-dev-api` → Edit code.
2. Replace the Worker source with the complete contents of `api-worker/index.js` from this branch.
3. Keep the existing D1 binding named `DB` connected to `microbiz-manager-dev-db`.
4. Save and Deploy.
5. Test `https://microbiz-manager-dev-api.xhanez21.workers.dev/health`. It should report `status: connected` and the table count.

Do not change the Clerk keys or share any secret keys. The API source includes the development and existing production frontend origins for CORS, but only the development frontend should be used for testing this branch.

## Current API routes

- `GET /api/me`
- `GET, POST /api/businesses`
- `GET, POST /api/branches`
- `GET, POST /api/products`
- `PATCH /api/products/:id`
- `GET /api/inventory`
- `POST /api/inventory/adjust`
- `GET, POST /api/sales`
- `GET, POST /api/expenses`
- `GET /api/dashboard`

Every business-data route requires a Clerk Bearer token and verifies that the signed-in owner owns the requested business. This is a development implementation; complete security review and additional workflows are still required before commercial production use.
