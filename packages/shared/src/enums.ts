// Enum-like value sets shared by API (validation) and web (forms, labels).
// SQL Server via Prisma has no native enums, so these are the single source of truth.

export const SCOPES = ['PERSONAL', 'BUSINESS'] as const;
export type Scope = (typeof SCOPES)[number];

/** Transactions may also be split across personal and business. */
export const TXN_SCOPES = ['PERSONAL', 'BUSINESS', 'SPLIT'] as const;
export type TxnScope = (typeof TXN_SCOPES)[number];

export const CATEGORY_SCOPES = ['PERSONAL', 'BUSINESS', 'BOTH'] as const;
export type CategoryScope = (typeof CATEGORY_SCOPES)[number];

/** Dashboard view switch. */
export const VIEW_SCOPES = ['PERSONAL', 'BUSINESS', 'COMBINED'] as const;
export type ViewScope = (typeof VIEW_SCOPES)[number];

export const LEDGER_ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'] as const;
export type LedgerAccountType = (typeof LEDGER_ACCOUNT_TYPES)[number];

export const FINANCIAL_ACCOUNT_KINDS = ['BANK', 'CASH', 'CREDIT_CARD', 'WALLET'] as const;
export type FinancialAccountKind = (typeof FINANCIAL_ACCOUNT_KINDS)[number];

export const CATEGORY_KINDS = ['INCOME', 'EXPENSE'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

export const TXN_KINDS = [
  'INCOME',
  'EXPENSE',
  'TRANSFER',
  'LOAN_DISBURSEMENT',
  'LOAN_PAYMENT',
  'ADJUSTMENT',
] as const;
export type TxnKind = (typeof TXN_KINDS)[number];

/** Where a journal entry came from. Later phases add INVOICE, PURCHASE, GST, ... */
export const JOURNAL_SOURCES = ['MANUAL', 'TXN', 'IMPORT', 'LOAN', 'OPENING', 'REVERSAL'] as const;
export type JournalSource = (typeof JOURNAL_SOURCES)[number];

export const JOURNAL_STATUSES = ['POSTED', 'REVERSED'] as const;
export type JournalStatus = (typeof JOURNAL_STATUSES)[number];

export const DIRECTIONS = ['IN', 'OUT'] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** Payment mode matters for tax: 44AD (cash vs digital receipts) and cash-limit rules. */
export const PAYMENT_MODES = [
  'CASH',
  'UPI',
  'NEFT',
  'IMPS',
  'RTGS',
  'CARD',
  'CHEQUE',
  'AUTO_DEBIT',
  'OTHER',
] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const LOAN_TYPES = [
  'HOME',
  'PERSONAL',
  'VEHICLE',
  'EDUCATION',
  'BUSINESS',
  'GOLD',
  'CREDIT_CARD',
  'OTHER',
] as const;
export type LoanType = (typeof LOAN_TYPES)[number];

export const RATE_TYPES = ['FIXED', 'FLOATING'] as const;
export type RateType = (typeof RATE_TYPES)[number];

export const LOAN_PAYMENT_KINDS = ['EMI', 'PREPAYMENT', 'CHARGE', 'ADJUSTMENT'] as const;
export type LoanPaymentKind = (typeof LOAN_PAYMENT_KINDS)[number];

export const PREPAYMENT_MODES = ['REDUCE_TENURE', 'REDUCE_EMI'] as const;
export type PrepaymentMode = (typeof PREPAYMENT_MODES)[number];

export const RECURRING_KINDS = [
  'EMI',
  'SUBSCRIPTION',
  'RENT',
  'SIP',
  'INSURANCE',
  'UTILITY',
  'OTHER',
] as const;
export type RecurringKind = (typeof RECURRING_KINDS)[number];

export const FREQUENCIES = ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const GOAL_KINDS = ['EMERGENCY_FUND', 'PURCHASE', 'SAVINGS', 'DEBT_FREE', 'OTHER'] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

export const IMPORT_ROW_STATUSES = ['NEW', 'DUPLICATE', 'ERROR', 'IMPORTED', 'SKIPPED'] as const;
export type ImportRowStatus = (typeof IMPORT_ROW_STATUSES)[number];

export const LANGUAGES = ['en', 'hinglish'] as const;
export type Language = (typeof LANGUAGES)[number];
