# Print Hub Deployment Guide

## 1. Production Architecture

- **Frontend (`apps/web`)**: Next.js 15 behind HTTPS reverse proxy (Nginx / Caddy / Cloudflare).
- **Backend API (`apps/api`)**: NestJS 10 REST + Socket.IO WebSocket server behind HTTPS reverse proxy with sticky WebSocket upgrade headers (`Upgrade`, `Connection`).
- **Database**: Managed PostgreSQL 16+ with daily automated `pg_dump` backups and TLS (`sslmode=require`).
- **Private Encrypted Storage**: Mounted persistent volume (`PRIVATE_STORAGE_DIR`) outside any web-accessible directory. All uploaded documents and print-ready PDFs are encrypted at rest with AES-256-GCM (`FILE_ENCRYPTION_KEY`).

## 2. Secrets & Security Checklist

Before deploying to production:
1. Generate unique cryptographic keys:
   - `JWT_SECRET`: `openssl rand -hex 32`
   - `FILE_SIGNING_SECRET`: `openssl rand -hex 32`
   - `FILE_ENCRYPTION_KEY`: `openssl rand -hex 32` (exactly 64 hex chars for AES-256-GCM)
2. Set `NODE_ENV=production` and never execute `npm run db:seed` in production.
3. Enforce HTTPS (`APP_PUBLIC_URL=https://printhub.yourdomain.com`, `API_PUBLIC_URL=https://api.printhub.yourdomain.com`).
4. Enable ClamAV malware scanning by running `clamd` and setting:
   ```env
   MALWARE_SCANNER_DRIVER=clamav
   CLAMAV_HOST=127.0.0.1
   CLAMAV_PORT=3310
   ```

## 3. Docker Compose Deployment

```bash
cp .env.example .env
# Edit .env with strong production secrets and domain URLs
docker compose up -d --build
docker compose exec api npm run db:migrate
```

## 4. Database Automated Backups (Cron Example)

```bash
0 2 * * * pg_dump "$DATABASE_URL" | gzip > /var/backups/printhub-$(date +\%F).sql.gz
```

## 5. Windows Local Agent Rollout

1. On a Windows build machine with **.NET 8 SDK**:
   ```powershell
   cd agents/PrintHub.LocalAgent
   powershell -ExecutionPolicy Bypass -File .\installer\Build-Installer.ps1
   ```
2. Optionally place `SumatraPDF.exe` inside `agents/PrintHub.LocalAgent/dist/win-x64/tools/SumatraPDF.exe` for silent PDF spooling with duplex/colour/copies flags.
3. Compile `agents/PrintHub.LocalAgent/installer/PrintHubAgent.iss` with Inno Setup 6 to generate `PrintHubLocalAgentSetup.exe`.
4. Shopkeepers install on their Windows counter PC and pair using `Dashboard -> Printer Management -> Generate Pairing Code`.
