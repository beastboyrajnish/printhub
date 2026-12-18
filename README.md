# Print Hub — QR-Based SaaS Printing Management Platform

Print Hub connects walk-in customers with local printing shops via shop-specific QR codes. Customers upload documents or Aadhaar cards without creating an account, see transparent shop-configured pricing (₹0 customer platform fee), pay via shop UPI QR or cash, and collect printed documents in person. Shopkeepers manage orders, manual payment verification, printing controls, printers, and ₹199/month subscriptions (15-day free trial) from a Windows-desktop-first dashboard paired with a C#/.NET Windows Local Agent.

## Repository Structure

```text
printhub/
├── apps/
│   ├── api/                  # NestJS REST + Socket.IO API + PostgreSQL migrations & seed
│   └── web/                  # Next.js (App Router) + TypeScript + Tailwind CSS
├── agents/
│   └── PrintHub.LocalAgent/  # C# .NET 8 Windows Desktop & Print Spooler Agent + Inno Setup
├── packages/
│   └── shared/               # Shared TypeScript types, Quick Print metadata, pricing engine
├── docs/
│   ├── DEPLOYMENT.md         # Production deployment, HTTPS, backups, ClamAV & Windows Agent
│   └── TESTING_REPORT.md     # Executed test results and hardware verification boundaries
├── docker-compose.yml
└── .env.example
```

## Prerequisites

- **Node.js** 20+ (verified on v26.15.0)
- **PostgreSQL** 16+
- **.NET 8 SDK** (on Windows 10/11 to build/run `PrintHub.LocalAgent`)

## Local Development Setup

1. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Update `DATABASE_URL`, `JWT_SECRET`, `FILE_SIGNING_SECRET`, and `FILE_ENCRYPTION_KEY` (64 hex characters) as needed.

2. **Install dependencies and build shared package**:
   ```bash
   npm install
   npm run build:shared
   ```

3. **Create PostgreSQL database and run migrations**:
   ```bash
   createdb printhub -O postgres
   npm run db:migrate
   ```

4. **Seed development pilot data (dev only — never run in production)**:
   ```bash
   npm run db:seed
   ```
   Seeded pilot credentials (development only):
   - **Platform Admin** (`/admin/login`): `admin@printhub.local` / `Admin@12345`
   - **Shopkeeper 1** (`/login`): `owner1@printhub.local` / `Shop@12345` (Shop QR: `/shop/campus-copy-center`)
   - **Staff 1** (`/login`): `staff1@printhub.local` / `Staff@12345`
   - **Shopkeeper 2** (`/login`): `owner2@printhub.local` / `Shop@12345` (Shop QR: `/shop/sharma-xerox-hub`)
   - **Shopkeeper 3** (`/login`): `owner3@printhub.local` / `Shop@12345` (Shop QR: `/shop/metro-student-prints`)

5. **Run Backend API & Frontend Web App**:
   ```bash
   # Terminal 1 (API on http://localhost:4000)
   npm run dev:api

   # Terminal 2 (Web on http://localhost:3000)
   npm run dev:web
   ```

## Key URLs

- Public Landing & Pilot Shops: `http://localhost:3000/`
- Customer QR Page: `http://localhost:3000/shop/campus-copy-center`
- Shopkeeper Registration (15-day free trial): `http://localhost:3000/register`
- Shopkeeper / Staff Login & Dashboard: `http://localhost:3000/login` -> `http://localhost:3000/dashboard`
- Platform Admin Login & Dashboard: `http://localhost:3000/admin/login` -> `http://localhost:3000/admin`

## Running Tests

```bash
npm run build:shared && npm run build:api && npm run build:web
npm run test:api
```

## Windows Local Agent vs Manual Fallback

- **With Windows Local Agent**: Build `agents/PrintHub.LocalAgent` on Windows 10/11 (`installer/Build-Installer.ps1`), run the Setup Wizard, and pair using a code from `Dashboard -> Printer Management`.
- **Without Windows Local Agent**: Shopkeepers can still accept verified orders, open `Order Details -> Download Print PDF` (short-lived signed URL), print using any local printer dialog, and click **Mark Printed** (which immediately deletes customer files).
