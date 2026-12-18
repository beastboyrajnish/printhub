# Print Hub Testing Report

## 1. Environment & Build Verification

- **Database Migration**: Executed `npm run db:migrate` (`001_initial_schema.sql`) against PostgreSQL 16.16 — all 19 normalized tables, foreign keys, check constraints, and indexes created cleanly.
- **Development Seed**: Executed `npm run db:seed` — created platform admin, 3 college-area pilot shops, shopkeepers, staff, shop-specific pricing configs, 15-day trial subscriptions, and clearly labeled simulated dev printers (`is_simulated = true`).
- **TypeScript & Production Builds**:
  - `npm run build:shared` — passed (0 errors).
  - `npm run build:api` — passed (`nest build`, 0 errors).
  - `npm run build:web` — passed (`next build`, 9/9 routes compiled, 0 TypeScript or ESLint errors).

## 2. Automated Integration & Security Tests (`npm run test:api`)

Executed via Jest + Supertest against live NestJS `AppModule` and PostgreSQL 16.16 (`2 test suites, 6 tests, all passing`):

### Suite 1: `apps/api/test/workflows.spec.ts`
1. **Customer QR Lookup & File Validation**:
   - Verified `GET /shops/public/campus-copy-center` works without customer login and returns shop branding, QR data URL, and shop-configured rates.
   - Verified `POST /documents/inspect` rejects spoofed PDF magic bytes (`400`) and reads valid PDF page counts (`201`).
2. **Mandatory Aadhaar Front/Back A4 Preset, UPI Verification Gate & Immediate File Deletion**:
   - Verified `POST /documents/aadhaar-preview` produces an A4 sheet preview PNG with proportional layout and masking.
   - Verified `POST /orders/shop/campus-copy-center` with `templateType: 'aadhaar'` and `aadhaarMasked: true` calculates exact price (`₹30`, `platformFee: 0`), encrypts files, and returns a guest `trackingToken`.
   - Verified `POST /payments/track/:token/report-upi` sets `paymentStatus: 'reported'` (never auto-verifies!).
   - Verified `POST /orders/:id/accept` rejects unverified prepaid UPI orders (`400`).
   - Verified manual shopkeeper verification (`POST /payments/:id/verify`), subsequent acceptance (`queued`), short-lived signed PDF download (`%PDF`), and immediate file shredding on `POST /orders/:id/mark-printed` (subsequent download returns `404`, and `GET /orders/track/:token` reports `allFilesDeleted: true`).
3. **Shop Registration (15-Day Trial), Manual Refund & RBAC / Shop Isolation**:
   - Verified `POST /auth/register-shop` provisions a 15-day `trial` on the `₹199/mo` plan.
   - Verified staff cannot access `/subscriptions/me` (`403`) and shopkeepers cannot access `/admin/overview` (`403`).
   - Verified Shop 2 cannot access Shop 1's order (`404`).
   - Verified rejecting a reported UPI order sets `status: 'refund_pending'` with explicit manual refund instructions.
4. **Local Agent Pairing, Printer Sync, Pause/Resume & Idempotency**:
   - Verified pairing code generation -> device pairing -> USB printer sync (`is_simulated = false`).
   - Verified `POST /printers/controls` (`paused`) blocks `POST /agent/jobs/claim`, and `running` resumes claiming without duplicating jobs.
   - Verified `failed` job reporting, safe re-queue (`POST /printers/queue/:jobId/retry`), and idempotent duplicate protection on repeated `completed` reports (`idempotentDuplicate: true`).

### Suite 2: `apps/api/test/pricing-and-admin.spec.ts`
1. **Deterministic Pricing Engine**: Verified duplex discount, extra copy discount, bulk tier discount, and `platformFee === 0`.
2. **Auto-Accept Guard, Unavailable Printer Holding, Complaints, Subscription Renewal & Admin Suspension**:
   - Verified `acceptance_mode = 'auto'` holds unverified UPI orders until manual verification, then auto-queues.
   - Verified incompatible printer requirements (`Legal` + `color` when no matching online printer exists) hold the job in queue with `printer_id = null`.
   - Verified customer complaint submission -> Admin resolution, `₹199` subscription renewal recording, and Admin shop suspension blocking public QR access (`403`) until re-activated (`200`).

## 3. Live HTTP Server Smoke Check

Started compiled API (`node apps/api/dist/main.js`) and Next.js production server (`npm run start --workspace=apps/web`) and verified HTTP 200 responses for:
- `GET http://localhost:4000/health` (`{"status":"ok","service":"printhub-api"}`)
- `GET http://localhost:3000/`
- `GET http://localhost:3000/shop/campus-copy-center`
- `GET http://localhost:3000/login`
- `GET http://localhost:3000/admin/login`

## 4. Scope Note: Windows Hardware & ClamAV

- **Windows Local Agent (`agents/PrintHub.LocalAgent`)**: Implemented in full C# / .NET 8 (`System.Drawing.Printing`, `System.Printing`, WinForms Setup Wizard, persistent `LocalQueueStore`, Inno Setup script). Because the development environment is macOS ARM64 without .NET SDK or physical Windows Print Spooler hardware, the C# binaries and physical USB/LAN/Wi-Fi printer spooling were not compiled or executed on Windows hardware here; the API-side device pairing, printer sync, job claim, pause/resume, and idempotency contracts were verified end-to-end against PostgreSQL.
- **ClamAV Malware Daemon**: `MalwareScannerService` runs magic-byte and PDF structural checks by default (`MALWARE_SCANNER_DRIVER=noop`) and switches to `clamd` TCP `INSTREAM` scanning when `MALWARE_SCANNER_DRIVER=clamav` is enabled in production.
