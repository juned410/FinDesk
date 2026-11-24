# FinDesk — Personal & Business Finance Platform with AI Assistant
Final plan v2 (2026-11-24). It merges the user's requirements document with the agreed recommendations.

## 1. Context
The user is salaried and also runs a **sole-proprietor electrical-contracting business** (it uses the personal PAN). The business is **not GST-registered yet** but will register later. The user wants one platform for:
- personal money: income, expenses, budgets, savings, net worth;
- loans: EMIs, prepayment, comparing repayment options;
- income tax: ITR preparation, AIS/26AS/Form 16;
- business: customers, projects, invoices, profit per project;
- GST, once registered;
- documents;
- an AI assistant that explains things and gives suggestions using real data.

The aim is to handle routine financial work safely and legally without depending on a CA. It is a real application, built phase by phase. A phase starts only when the previous one is stable.

### Decisions made
| Topic | Decision |
|---|---|
| Hosting | **Hosted online** (VPS + Docker), usable from the phone as a responsive PWA. Developed locally first, deployed at the end of Phase 1. |
| DB / ORM | **Microsoft SQL Server** (free Express edition) + **Prisma** |
| GST | Not registered → Phase 2 builds an invoice and data model that is **GST-ready**, plus a **registration-threshold tracker**. The GST return modules switch on from the registration date. |
| Income tax | 44AD presumptive vs full books is undecided. The app computes **both** and recommends one. |
| Phase order | 1 Foundation + Personal + Loans → 2 Business + GST-ready → 3 Income Tax → 4 AI Assistant → 5 Docs, Optimisation, Integrations |

## 2. Architecture principles
1. **One double-entry ledger is the single source of truth.** Every money movement posts balanced journal lines. Dashboards, profit and loss, net worth, GST and tax are all *reports* on the ledger. Users never see debits and credits: they enter "Expense ₹500, Fuel, Business", and a posting service creates the journal.
2. **Personal / Business / Split tag on every transaction, from day one.**
3. **Loan proceeds are liabilities, never income.** The ledger enforces this. Disbursement: debit Bank, credit Loan. EMI: debit Loan (principal) and debit Interest expense, credit Bank.
4. **Calculations are deterministic, tested code** in `packages/finance-engine` (EMI, amortisation, tax, GST). The AI never computes; it calls these as tools and explains the results.
5. **Tax rules live in versioned data files**, one per year, in `packages/tax-rules/` (for example `FY2025-26.json`, `TY2026-27.json`). Each carries a `verifiedOn` date and source links. The Income-tax Act 2025 applies from tax year 2026-27.
6. **No deletes of financial data.** Corrections are reversal entries. Filed or closed periods are locked. Every change is audit-logged.
7. **Money is stored as `DECIMAL(18,2)`**, handled as `Prisma.Decimal` / decimal.js in code, and sent as strings in JSON. Never float.

## 3. Tech stack
| Layer | Choice |
|---|---|
| Frontend | React 19 + TypeScript + Vite, React Router, TanStack Query, **Mantine** UI (no Tailwind), CSS Modules for custom styles, **Apache ECharts** for charts, React Hook Form + Zod |
| Backend | Node 22 + **Express** + TypeScript, Zod validation, Pino logging (with redaction) |
| DB | SQL Server 2022 Express (Docker), **Prisma** ORM and migrations |
| Shared | `packages/shared`: Zod schemas and DTO types used by both web and API |
| Files | `multer` uploads → encrypted at rest (AES-256-GCM) on a private volume; `exceljs`, `papaparse`, `pdfjs-dist` for parsing |
| Auth | Argon2id password hashing, **TOTP 2FA**, DB-backed sessions in an httpOnly + Secure + SameSite=strict cookie, CSRF token, rate limiting, Helmet |
| AI (Phase 4) | Provider-adapter layer (Anthropic / OpenAI / others). Keys live only on the backend, encrypted in the DB or in env. |
| Tests | Vitest (engine + services), Supertest (API), Playwright (end-to-end) |
| Deploy | Docker Compose on a VPS (≥4 GB RAM, since SQL Server needs 2 GB): Caddy (automatic HTTPS) → web (static) + api + mssql. Nightly encrypted DB backup copied off-server. |

## 4. Folder structure (npm workspaces monorepo at `D:\finance-app`)
```
finance-app/
├─ apps/
│  ├─ web/                    React app
│  │  └─ src/
│  │     ├─ app/              router, providers, layout, auth guard
│  │     ├─ features/         auth, dashboard, accounts, transactions, imports,
│  │     │                    loans, budgets, reports, (business, gst, tax, ai, documents later)
│  │     │   └─ <feature>/    components/, hooks/, api.ts, pages/, *.module.css
│  │     ├─ components/       shared UI (MoneyInput, DataTable, StatCard, Charts)
│  │     ├─ lib/              apiClient, money formatting (₹ en-IN), dates (FY helpers)
│  │     └─ styles/           theme tokens, global css
│  └─ api/
│     ├─ prisma/              schema.prisma, migrations/, seed.ts (chart of accounts, categories)
│     └─ src/
│        ├─ config/           env loader (Zod-validated), central config
│        ├─ modules/<name>/   routes.ts, controller.ts, service.ts, repo.ts, schemas.ts
│        ├─ ledger/           posting service, balance checks, reversal
│        ├─ middleware/       auth, csrf, validate, errorHandler, audit, rateLimit
│        ├─ jobs/             recurring-payment generator, reminders, backups
│        └─ lib/              crypto, files, logger
├─ packages/
│  ├─ shared/                 zod schemas, enums, DTO types
│  ├─ finance-engine/         emi, amortization, prepayment, (tax, gst later) — pure, tested
│  └─ tax-rules/              versioned year rule files
├─ docker/                    compose.dev.yml, compose.prod.yml, Caddyfile
└─ docs/                      PLAN.md, ADRs, runbook
```

## 5. Database design (Phase 1 core; later phases add tables)
**Identity and security:** `User` (single owner for now, `userId` on all data so family members can be added later), `Session`, `TotpSecret`, `AuditLog` (who, what, before/after JSON, when), `AppSetting`.

**Ledger:**
- `LedgerAccount`: chart of accounts. Fields: code, name, type (ASSET / LIABILITY / INCOME / EXPENSE / EQUITY), scope (PERSONAL / BUSINESS), parentId, isSystem.
- `JournalEntry`: date, narration, source (MANUAL / IMPORT / EMI / INVOICE…), sourceId, status (POSTED / REVERSED), reversalOfId, lockedPeriod.
- `JournalLine`: entryId, accountId, debit DECIMAL(18,2), credit DECIMAL(18,2), scope, categoryId, projectId?. Rule: debits must equal credits for every entry.

**Money accounts:** `FinancialAccount` covers bank, cash, credit card and wallet. Fields: name, bank, last4 (masked), scope, openingBalance, openingDate, linked ledgerAccountId.

**Transactions (user-facing layer):** `Transaction` holds date, amount, direction, accountId, categoryId, scope (PERSONAL / BUSINESS / SPLIT), counterparty, notes, journalEntryId, importBatchId, dedupeHash. `TransactionSplit` records the parts of a split transaction.

**Categories and rules:** `Category` (hierarchical, typed income or expense, scope). `CategoryRule` (match on description, regex or amount → category + scope, priority).

**Imports:** `ImportBatch` (file, bank, status, row counts). `ImportProfile` (column mapping per bank format). `ImportRow` (raw row, parsed data, match/duplicate status).

**Planning:** `Budget` (month, category, amount). `RecurringPayment` (SIP, rent, subscription, frequency, next due). `Goal` (target amount, date, linked account).

**Loans:**
- `Loan`: lender, type, principal, rate, rateType (fixed or floating), tenureMonths, emi, startDate, processingFee, insuranceCost, foreclosureChargePct, ledgerAccountId, purpose (PERSONAL / BUSINESS / HOME / EDUCATION / VEHICLE; used later for tax treatment).
- `LoanRateChange`, `LoanPayment` (EMI or prepayment, with principal / interest split, linked to a journal entry), `LoanScenario` (saved what-if simulations).

**Reserved for later phases (not built yet):** Customer, Vendor, Project, Quotation, PurchaseOrder, SalesInvoice(+Lines), Purchase(+Lines), Receipt, GstRegistration, GstReturn, TaxYear, IncomeRecord, Deduction, TaxCredit, Form16, AisEntry, Investment, InsurancePolicy, Document, DocumentLink, ChatConversation (saved chats only), AiUsage.

## 6. API conventions
- REST under `/api/v1`. Errors use JSON `{ error: { code, message, details } }`. Validation uses Zod on every request. Lists are paginated with `?page&pageSize&sort&filter`.
- Phase 1 endpoints:
  - `auth/*` (login, logout, 2FA setup and verify, change password, sessions);
  - `accounts`, `categories`, `category-rules`, `transactions` (CRUD + reverse);
  - `imports` (upload → preview → map → commit);
  - `loans` (CRUD, `/schedule`, `/payments`, `/simulate`, `/compare`);
  - `budgets`, `recurring`, `goals`;
  - `dashboard/summary?scope&from&to`, `reports/monthly`, `reports/yearly`, `reports/export.xlsx`;
  - `audit-log`.

## 7. Phases

### Phase 1 — Foundation, Personal Finance, Loans (target: daily-usable)
1. Scaffold the monorepo, ESLint/Prettier, Zod env config, and the Docker dev SQL Server.
2. Prisma schema, first migration, and a seed: default Indian chart of accounts and categories such as Salary, EMI, Groceries, Fuel, Electricity, Material purchase, Labour.
3. Auth: one-time owner setup, login, TOTP 2FA, sessions, logout-all, lockout after failed attempts.
4. Ledger posting service with tests (balanced entries, reversals, period lock).
5. Financial accounts with opening balances.
6. Transactions: add, edit, reverse, transfer between own accounts, Personal/Business/Split, search and filters.
7. **Bank import:** CSV/Excel with per-bank column mapping profiles, preview, **duplicate detection**, **auto-categorisation rules** ("remember this"), and a review screen. PDF statements are best-effort in Phase 5.
8. **Loans:**
   - amortisation schedule and EMI posting with the principal/interest split;
   - a prepayment simulator (reduce EMI vs reduce tenure) and a higher-EMI simulator;
   - balance-transfer comparison, including fees;
   - a total-interest view and a "sync actual outstanding from the bank statement" adjustment.
9. Budgets, recurring payments with reminders, and goals.
10. Dashboard with a Personal / Business / Combined switch: income, expenses, savings and savings rate, cash-flow chart, expense breakdown, balances, outstanding loans, upcoming EMIs, net worth.
11. Monthly and yearly reports with Excel export. Audit log viewer.
12. **Deploy** to a VPS: Caddy HTTPS, nightly encrypted backups, and a **tested restore**.

### Phase 2 — Business + GST-ready
- Business profile (Shop Act, Udyam, bank accounts), customers, vendors, projects, quotations → invoices.
- Invoices are issued without GST while unregistered. Invoice lines carry SAC/HSN and tax fields from the start, so nothing needs migrating later.
- Purchases (materials), labour and travel expenses per project; receipts and payments; receivables and payables with ageing.
- **Profit per project:** contract value, material, labour, other costs, received, outstanding, net profit and margin.
- **194C TDS** deducted by clients tracked per invoice, to reconcile later with 26AS.
- **Cash-limit alerts:** cash payment over ₹10,000 to one person in a day (40A(3)); cash receipt of ₹2 lakh or more (269ST).
- **GST threshold tracker:** rolling aggregate turnover for the financial year against the services limit (generally ₹20 L; the value comes from the rules file and should be verified for the user's state). Alerts at 70%, 90% and 100%, plus a registration checklist.
- **On registration (Phase 2b):** GSTIN and effective date; tax invoices with CGST/SGST/IGST chosen by place of supply; ITC on purchases; GSTR-1 data and JSON export; GSTR-3B computation; GSTR-2B reconciliation; payment tracking and reminders; GST-TDS on government contracts.

### Phase 3 — Income Tax
- A tax-year workspace: salary (Form 16 import), other income, AIS/TIS/26AS import and mismatch report, and deductions.
- Business income computed both as 44AD presumptive (6% of digital receipts + 8% of cash receipts, with turnover limits) and from the books.
- New vs old regime comparison, including the rule that business income limits how often you can switch regimes.
- Tax computation: slabs, 87A rebate, surcharge, cess, 234A/B/C interest, TDS and advance tax.
- An ITR form recommendation and a schedule-wise summary matching the portal screens.
- Advance tax planner and filing checklist.
- Rules for 44AA (books of account) and 44AB (tax audit), with alerts.
- "Is filing required?" logic that does not rely only on zero tax.
- Loan-related deductions by purpose and regime (home loan 24(b) / 80C, education loan 80E).

### Phase 4 — AI Financial Assistant
- Provider adapter (`AiProvider` interface) with configuration for model, limits and token-usage tracking per conversation and month.
- **Tool calling** into the finance engine and read-only data queries; the AI never writes data without confirmation.
- Web search with **official sources prioritised** (incometax.gov.in, gst.gov.in, rbi.org.in, bank sites) and citations.
- Every answer is labelled: Official source / Your data / Calculation / Recommendation / Assumption.
- **Data minimisation:** only the data a question needs is sent, PAN and account numbers are masked, and a per-feature data-sharing toggle is shown in Settings.
- **Temporary chat by default:**
  - messages are kept only in browser memory and an API request context;
  - nothing goes to the DB, and chat bodies are excluded from logs;
  - closing the chat discards it.
- **Save Chat** is an explicit action: the chat is written to `ChatConversation`/`ChatMessage`, where it can be renamed, searched, reopened or deleted.
- The provider's own retention policy is shown in Settings.
- English / Hinglish preference; a "not a CA" disclaimer; uncertainty stated openly.

### Phase 5 — Documents, Optimisation, Integrations
- Document vault: category, financial year, links to transactions, loans, projects or tax years; preview; AI summary and extraction with user verification.
- Investments and insurance (FD, PPF, EPF, NPS, MF, policies) for net worth and deductions.
- An optimisation module based on the user's actual data:
  - expense cuts and savings target;
  - prepayment capacity and which loan to pay down first (avalanche ordering);
  - emergency-fund plan.
- PDF statement parsing, PWA install and offline capture of expenses and bill photos.
- Research legitimate integrations (Account Aggregator via a licensed provider), only with consent.

## 8. Security (hosted)
- HTTPS only (Caddy), HSTS, Helmet CSP, CORS locked to the app domain.
- Argon2id, TOTP 2FA required, login rate limiting and lockout, session expiry, logout-all.
- Zod on every input; Prisma (no raw SQL string building); file type and size checks; uploads encrypted and served only through authenticated endpoints.
- Secrets only in server env or encrypted DB fields; never sent to the browser.
- Logs redact amounts, PAN, account numbers and chat text.
- Soft-delete plus confirmation for destructive actions; full data export and deletion controlled by the user.
- Nightly encrypted `BACKUP DATABASE` copied off-server, with a monthly restore drill.

## 9. Verification (each phase)
- Vitest unit tests for `finance-engine`, checked against known values: a bank's published EMI calculator, the income-tax department's tax calculator, and hand-worked GST examples.
- API integration tests (Supertest) against a test SQL Server in Docker.
- Playwright flow for Phase 1: log in with 2FA → add account → import a sample bank CSV → categorise → add a loan → post an EMI → dashboard totals and loan outstanding match the expected numbers.
- Ledger invariant test: the trial balance always nets to zero.
- A phase is done only when the user can run it (`npm run dev`, documented in `docs/runbook.md`) and has checked it with their own sample data.
