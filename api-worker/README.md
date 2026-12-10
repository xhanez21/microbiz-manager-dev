# Development API deployment

This folder contains the source for the separate `microbiz-manager-dev-api` Cloudflare Worker. It is intentionally kept separate from the frontend Worker in the repository root.

## Before deploying

1. Open Cloudflare Dashboard → Workers & Pages → D1 → `microbiz-manager-dev-db` → Console.
2. If you have not already applied it, run `migrations/0003_support_chat.sql` once.
3. Open `migrations/0004_safe_cleanup_and_voids.sql` from this branch and copy the complete SQL into the D1 Console.
4. Run migration 0004 once. It uses `CREATE TABLE IF NOT EXISTS` and does not drop or reset existing business records.
5. Confirm `archived_products`, `business_owner_pins`, `sale_voids`, and `expense_voids` appear in the table list.

## Deploy the API Worker

1. Open Workers & Pages → `microbiz-manager-dev-api` → Edit code.
2. Replace the Worker source with the complete contents of `api-worker/index.js` from this branch.
3. Keep the existing D1 binding named `DB` connected to `microbiz-manager-dev-db`.
4. In Worker Settings → Variables and Secrets, add a **Text** variable named `ADMIN_CLERK_USER_ID` with the administrator Clerk User ID supplied for this development workspace. Do not add it to the frontend or share any Clerk secret keys.
5. Add a **Workers AI binding** named `AI` to this Worker (Settings → Bindings → Add → Workers AI). This lets the API call the model without putting an AI key in the browser.
6. Save and Deploy.
7. Test `https://microbiz-manager-dev-api.xhanez21.workers.dev/health`. It should report `status: connected` and the table count.

Do not change the Clerk keys or share any secret keys. The API source includes the development and existing production frontend origins for CORS, but only the development frontend should be used for testing this branch.

## Current API routes

- `GET /api/me`
- `GET, POST /api/businesses`
- `GET, POST /api/branches`
- `GET, POST /api/products`
- `PATCH /api/products/:id`
- `POST /api/products/:id/archive`
- `GET /api/security/owner-pin/status`
- `PUT /api/security/owner-pin` (sets or changes a hashed owner PIN)
- `POST /api/inventory/clear` (records a stock-clear movement; does not delete history)
- `POST /api/sales/:id/void` (requires owner PIN and restores sold stock once)
- `POST /api/expenses/:id/void` (preserves the expense record and excludes it from active totals)
- `GET /api/inventory`
- `POST /api/inventory/adjust`
- `GET, POST /api/sales`
- `GET, POST /api/expenses`
- `GET /api/dashboard`
- `POST /api/ai-support/chat` (read-only business investigation; requires the `AI` binding)
- `GET /api/support/admin-check`
- `GET, POST /api/support/conversations`
- `GET, POST /api/support/conversations/:id/messages`
- `PATCH /api/support/conversations/:id/status` (administrator only)

Every business-data route requires a Clerk Bearer token and verifies that the signed-in owner owns the requested business. This is a development implementation; complete security review and additional workflows are still required before commercial production use.
