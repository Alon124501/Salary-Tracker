# Project guide (agent reference)

Deep reference behind `CLAUDE.md`. `CLAUDE.md` = rules + architecture summary; this file = identifiers, infra, data model, feature index. No secrets here — values live in Vercel env settings and the local, gitignored `backend/.env`.

## Identity

| Thing | Value |
|---|---|
| Prod app | https://salary-tracker-ruddy.vercel.app (API at `/api`) |
| GitHub | `Alon124501/Salary-Tracker`, default branch `master` |
| Vercel project | `salary-tracker` — project + team ids in local `.vercel/project.json` (gitignored; repo is public, so ids are kept out of git) |
| Supabase project | ref = subdomain of `SUPABASE_URL` in local `backend/.env` (gitignored) — the **only** database; local dev hits prod too |
| Brand | "Medical Pay" (Latin); company MPCHECK |

## Supabase

### Auth model
- Users sign up with **username**, not email. Supabase Auth stores a fake address `{username}@salary-tracker.local`.
- Supabase's built-in reset emails can't reach those addresses, so password reset is custom: `password_reset_tokens` table (64-char hex, 1h TTL), email sent via Gmail/Nodemailer (`routes/auth.js`), link to `/reset-password?token=…`.
- Backend verifies the Supabase access token in `middleware/auth.js` via `supabaseAuth.auth.getUser(token)`. `adminAuth` checks `profiles.is_admin`.
- **Two clients, always**: `supabase.js` (service role, data) and `supabaseAuth.js` (auth calls only). Signing in on a client poisons it — later queries run as that user and hit RLS. Same rule for throwaway test scripts.

### Tables (in use by backend)
Core: `profiles`, `entries`, `password_reset_tokens`, `user_monthly_approvals`, `monthly_report_approvals`.
Screening: `screening_companies`, `screening_branches`, `screening_test_catalog`, `screening_vouchers`.
Equipment / devices: `device_catalog`, `user_devices`, `device_units` (physical units by serial number, `assigned_user_id` null = warehouse), `device_shipments` + `device_shipment_units` (שינועים, unit snapshots), `app_settings` (key/value: `courier_whatsapp`, `warehouse_address`), `equipment_reports` (weekly recap, `week` = Wednesday-anchored `YYYY-MM-DD`), `equipment_catalog`, `equipment_orders`, `suppliers`, `supplier_orders`, `supplier_order_items`.
Portal / comms: `faq_items`, `app_credentials`, `contacts`, `tutorial_videos`, `notifications`, `notification_reads` (read + `dismissed_at`), `push_subscriptions`.
Work rules: `time_off_requests`, `cancellation_reasons`, `other_test_types`.
Screening days: `screening_surveys`, `screening_survey_days`, `screening_survey_responses`, `screening_survey_votes`, `screening_day_assignments` (service_role-only RLS; headcount admin-only). Multi-step writes go through service_role-only DB functions (`screening_vote_replace`, `screening_assignments_replace`, `screening_assignments_add`, `screening_day_update`, migration `20261203b`).
Unused/legacy: `admin_bonuses` (created 20260614, no backend reader). Backup snapshots: `entries_backup_20261030` (before cancellation-reasons migration), `screening_branches_backup_20261110` (pending drop). Dropped: `user_equipment`, `report_submissions`.

Early tables (profiles, entries, …) predate the migrations folder; `supabase/schema.sql` is stale. Source of truth = live DB + `supabase/migrations/*.sql`.

### Storage buckets
| Bucket | Access | Used by |
|---|---|---|
| `receipts` | private, signed URLs | entries food/parking/toll receipts, report zip, admin approve |
| `profession-documents` | private | profile documents (`admin.js`) |
| `notification-documents` | private | notification attachments / approval docs |
| `screening-vouchers` | private | per-company vouchers (gated by `requires_vouchers`) |
| `tutorial-videos` | private, **direct-to-storage** signed upload | `routes/tutorials.js` |
| `app-images` | public | Portal app logos |
| `screening-logos` | public | company logos |
| `degree-documents`, `reports` | private | listed in CLAUDE.md; no current `storage.from()` call in `backend/src` — verify before relying on them |
| `branch-brochures` | **deleted** 2026-11-10 | — |

### Migrations
- File name `YYYYMMDD[x]_description.sql`, applied in order, forward-only.
- New table template: create → `ENABLE ROW LEVEL SECURITY` → `authenticated` read policy → `service_role` all policy (see `20260703_device_recap.sql`).
- Apply via Supabase MCP `apply_migration`. If MCP auth fails, the fallback used before: paste SQL into the dashboard SQL editor, then do read-only checks with a node script using the service-role key.
- Apply the migration **before** pushing code that reads new columns. Risky migration → snapshot first (`CREATE TABLE <t>_backup_YYYYMMDD AS SELECT …`).

### Pending cleanup (one migration, run when user confirms)
Drop `screening_branches.performed_test_ids`, `screening_branches.registration_url`, `screening_companies.brochure_url`, and table `screening_branches_backup_20261110`. Nothing reads/writes them. The `COMMENT ON COLUMN` line of `20261110c` may still need running.

## Vercel

- `vercel.json`: build = `npm install` in backend + frontend, then `npm run build --prefix frontend`; output `frontend/dist`; all `/api/(.*)` → `api/index.js` (re-exports `backend/src/app.js`); `maxDuration: 300`.
- Crons (UTC), all require `Authorization: Bearer $CRON_SECRET` (`routes/cron.js`):
  - `/api/cron/monthly-receipts` — `0 2 1 * *` (1st of month)
  - `/api/cron/process-notifications` — `0 8 * * *` (daily; activates scheduled notifications + push)
  - (equipment agent cron removed in v1.12.0 — stock check and supplier reply check are manual admin buttons: `POST /api/equipment/supplier-orders/check-now` / `check-replies`)
- Deploy = push to `master`. Local commit does nothing. Release tags `vX.Y.Z` per `docs/RELEASE.md`. Rollback = Vercel "promote" an earlier deployment.
- Request/response body limit ~4.5MB (platform). A 413 on proxy upload is usually this, not multer → use direct-to-storage signed upload.
- Env vars UI (changed ~2026-09): Project → Settings → **Environments** → **Production** row → Environment Variables. New/changed vars only apply to **new** deployments — redeploy (`git commit --allow-empty` + push).
- Debug prod 500s: Vercel runtime logs first (MCP `get_runtime_errors` / `get_runtime_logs`).
- `render.yaml` exists but is not the live target.

## Environment variables (names only)

| Var | Required | Purpose |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | yes | both Supabase clients |
| `FRONTEND_URL` | yes | CORS origin + links in emails (reset, recap) |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | yes | Nodemailer: reset emails, report approvals, monthly receipts, device emails, supplier fallback |
| `CRON_SECRET` | yes | bearer auth on `/api/cron/*` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | optional | Web Push; unset → push no-ops |
| `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `SUPPLIER_SENDER_EMAIL` | optional | supplier emails via Microsoft Graph from the company M365 mailbox (Entra app registration; client secret expires ~2028-10; access scoped to one mailbox via Exchange RBAC). Unset → Gmail with Reply-To |
| `ANTHROPIC_API_KEY` | optional | AI reorder quantity + supplier reply classification; unset → rule qty |
| `PORT` | local only | `backend/src/index.js` |

`JWT_SECRET` / `DB_PATH` are legacy (old README-era app, `db.js`) — not read by live code.

## Feature index

- **Entries**: one per user per day (upsert). Test counts (insurance/screening/mixed/partial + "אחר" breakdown), km, office hours, food/parking/toll expenses with receipt photos/PDFs. Counting rules in `lib/payCalc.js`. No pay engine — counts only.
- **Pay settings (unused by code)**: `profiles.payment_type` (`per_test`/`per_hour`/`global`), `global_salary`, `insurance_rate`/`screening_rate`/`mixed_screening_rate`/`partial_rate`, `mileage_rate`, `hourly_rate`, `km_bonus_*`; returned by `GET /api/auth/me`.
- **Food gate**: `foodUnlocked` (`lib/payCalc.js`): tests + cancellations ≥ 4, or `office_hours ≥ 7`. Used by `foodAudit`, `enforceFoodGate` and the food-receipt upload route (`routes/entries.js`).
- **Cancellations**: `entries.cancellation_reasons` = `[{reason_id, count}]`, reasons in admin-managed `cancellation_reasons`; the built-in `is_other` "אחר" row is locked and requires `cancellation_other_note`. Legacy rows with a bare count and no breakdown show as "לא צוין" in reports. Not tests.
- **אחר test types**: admin-managed `other_test_types` (Medix first); `entries.other_test_breakdown` = `[{type_id, count}]`. Counted (`totalTestsFor`, food unlock, dashboard, recap), unpaid, one Excel column per active-or-used type.
- **Toll**: `toll_expense` + receipts, paid like parking; admin warned on missing receipts.
- **Reports**: per-employee Excel (`lib/reportSheet.js`, shared by employee export + admin). Hebrew filename → `encodeURIComponent` in Content-Disposition. Admin approve → email with Excel + 7-day signed receipt links (not attachments), row in `user_monthly_approvals`.
- **Monthly recap (סיכום חודשי)**: admin-only tab, `lib/monthSummary.js`, WhatsApp deep link. Public link/PIN was tried and dropped — keep behind login.
- **Weekly equipment recap**: employees blocked app-wide until they submit this week's device checklist; `lib/equipmentWeek.js` `currentWeek()` is the only week calc. Portal "מכשירים" tab manual update counts as recap and sends "עדכון ציוד ידני" email.
- **Device units (מספר סידורי)**: admin-only inventory in `device_units` (routes `/api/devices/units`). Independent of `user_devices` (the employee's own yes/no claim): no auto-sync, admin grid flags mismatches (amber ring) and units missing a serial (red dot). Units can be in the warehouse, moved between employees, or marked "אין מספר סידורי" (`no_serial`). Deleting an employee returns their units to the warehouse.
- **Device shipments (שינועים)**: admin ציוד → שינועים (`components/DeviceShipmentsAdmin.jsx`, routes `/api/shipments`). Admin picks units from one employee or the warehouse → one employee, a needed-by time and a method: Yair (app writes the message, opens `wa.me/<courier_whatsapp>`) or Gett (no API: copy addresses, open Gett Business). Receiver confirms on the home page ("קיבלתי" / "לא קיבלתי"); only then `lib/shipments.js` `applyReceived` moves the units and syncs `user_devices` (receiver gets the types; the source loses a type only if it has no units of it left). "לא קיבלתי" → status `not_received` + push to the admin contact; admin can cancel or mark received. Units in an open shipment are locked (no reassign/delete, 409).
- **Equipment ordering**: employees order from `equipment_catalog`; fulfilling sets `status='completed'` (kept as AI history — don't revert to delete). Admin can lower delivered qty; employee note supported.
- **Supplier reorder agent** (manual only since v1.12.0: admin buttons "בדוק מלאי עכשיו" / "בדוק תשובות"): stock ≤ threshold → one draft per supplier, AI suggests box qty (`lib/reorder.js`), admin must click send (email or WhatsApp). Replies matched by `#<order_number>` and classified (`lib/supplierReplies.js`). Received → `increment_catalog_stock`.
- **Manual supplier order** ("הזמנה חדשה" in הזמנות ספק): admin picks a supplier, ticks its linked catalog items (`supplier_id`) with box qty (default `reorder_qty_boxes` or 1). `PUT /api/equipment/supplier-orders/manual` (`setManualDraft` in `lib/reorder.js`) syncs that supplier's single draft (same `supplier_key` as the stock check) to the selection: replaces qty, removes unticked lines of that supplier's products, empty selection cancels the draft. Then the normal send dialog opens. No AI, no notification.
- **Notifications**: admin broadcast, scheduled activation, document-approval flow, per-user dismiss, Web Push to all subscriptions (iOS needs Add-to-Home-Screen).
- **Time off / sick days**: `time_off_requests`; note dual FK to `profiles` → embeds must name the FK explicitly.
- **Portal**: Apps (credentials), FAQ, contacts, equipment, tutorial videos, devices.
- **Screening locations**: companies → branches; Waze link from branch address; vouchers tab only if `requires_vouchers`. "בדיקות שמבצעים בסניף" (`screening_companies.performed_test_ids`, ids from `screening_test_catalog`) and `landing_url` (optional, `isSafeUrl`, shown on every branch as "דף נחיתה" + copy) live on the **company**, edited in the company form, no per-branch overrides. Brochures (חוברות) were removed entirely in 20261110c (local file backup kept). Deprecated columns: see Pending cleanup.
- **ימי סקר (screening-day surveys)**: admin builds a survey of days (each its own branch, headcount hidden from employees), lifecycle draft→open→closed→published; employees multi-vote or "none"; auto-fill via `lib/screeningAutofill.js` (voted + required devices + no approved time off + no same-date double, fewest days first); push only when admin ticks notify; employees see days/test count/coworkers/device check. Planning only, no link to entries/pay. Routes `routes/screeningSurveys.js`, helpers `lib/screeningSurveys.js`.

## Testing without a dev DB
- `npm test` runs the node:test files in `backend/test/` (pure lib logic; also run by `npm run check`).
- Prefer reading code and `npm run check` (backend module load + frontend build; also the pre-push hook).
- API test: throwaway script against local backend, `TEST-` accounts, two service-role clients, delete everything in `finally`.
- `e2e-test.mjs` hits prod **and pushes real notifications to all employees** — only with explicit user OK.
