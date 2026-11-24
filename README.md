# FinDesk

Personal and business finance management: accounts, transactions, bank imports, loans, and later income tax, GST and an AI assistant. The full plan is in [docs/PLAN.md](docs/PLAN.md).

## Layout

| Path | What it is |
|---|---|
| `apps/web` | React 19 + TypeScript + Vite + Mantine UI |
| `apps/api` | Express 5 + TypeScript REST API, Prisma ORM, SQL Server |
| `packages/shared` | Enums, Indian financial-year and date helpers, ₹ formatting (used by web and API) |
| `packages/finance-engine` | Pure, tested calculations: EMI, amortisation, prepayment, balance transfer |
| `docker/` | Docker Compose for SQL Server (development) |

## One-time setup (Windows)

1. **Node.js 22 or 24 LTS (recommended).** Node 20 has reached end of life. Install with `winget install OpenJS.NodeJS.LTS`.
2. **Project dependencies and secrets** (normal PowerShell):
   ```powershell
   cd E:\FinDesk
   npm run setup:env            # creates .env with random secrets (never commit it)
   npm install
   ```
3. **Local SQL Server 2022 Express.** Open an *Administrator* PowerShell and run:
   ```powershell
   powershell -ExecutionPolicy Bypass -File E:\FinDesk\scripts\setup-sqlexpress.ps1
   ```
   The script installs SQL Server Express if it is missing, turns on TCP port 1433 and SQL logins,
   and creates the `findesk` login using the password from `.env`. It is safe to run again.
4. **Create the tables** (normal PowerShell):
   ```powershell
   npm run db:migrate           # name the first migration: init
   ```

## Daily use

```powershell
npm run dev        # API on http://127.0.0.1:4000, web on http://localhost:5173
```

SQL Server runs as a Windows service and starts automatically with the PC.

## Signing in

On first run the app opens a one-time **Create account** screen for the owner. Next it shows a QR code: scan it with an authenticator app (Google Authenticator or Microsoft Authenticator). Every sign-in needs your password and the 6-digit code from that app.

- 5 wrong passwords or codes lock sign-in for 15 minutes.
- **Lost your phone?** On the PC that runs FinDesk:
  ```powershell
  npm run auth:reset-2fa -w @findesk/api -- you@example.com
  ```
  This turns 2FA off and signs out every device. The next sign-in shows a new QR code.

## Viewing the database in DBeaver

New connection → **SQL Server**:

| Field | Value |
|---|---|
| Host | `localhost` |
| Port | `1433` |
| Database | `findesk` |
| Authentication | SQL Server Authentication |
| Username | `findesk` |
| Password | the `DB_APP_PASSWORD` value in `.env` |
| Driver properties | `encrypt=true`, `trustServerCertificate=true` |

Use DBeaver to look, not to change. Edit data through the app so that ledger entries stay balanced and the audit log stays complete.

## Docker (optional)

`docker/compose.dev.yml` runs SQL Server in Docker instead (`npm run db:up`). It is not needed on this PC. The same setup will be used on the hosting server later.

## Checks

```powershell
npm test           # unit + API tests
npm run typecheck
npm run lint
```

## Notes

- Money is stored as `DECIMAL(18,2)` and calculated with decimal.js. Never use floating-point numbers for money.
- Financial records are never hard-deleted. Corrections are made as reversal entries.
- Tax figures from this app are an aid. Verify them against official sources before filing.
