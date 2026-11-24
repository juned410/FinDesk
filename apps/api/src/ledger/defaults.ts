// Default chart of accounts and categories created for every new owner.
//
// Users never see this chart directly: they pick a FinancialAccount (bank, cash, card) and a
// Category ("Fuel", "Salary"). Each FinancialAccount gets its own child ledger account under the
// matching group below, and each Category posts to the ledger account named by `ledgerCode`.
//
// Scope rules:
// - JournalLine.scope is authoritative for reports (Personal / Business / Combined).
// - LedgerAccount.scope is the account's "home" scope. Categories with scope BOTH (fuel, phone,
//   travel...) post to one ledger account, and each line carries its own scope.
// - When money of one scope pays for something of the other (personal bank pays a business
//   bill), the posting service adds bridge lines through PROPRIETOR_INVESTMENT (personal asset)
//   and OWNER_CAPITAL (business equity), so each scope balances on its own.
import type { CategoryKind, CategoryScope, LedgerAccountType, Scope } from '@findesk/shared';

export interface LedgerAccountDef {
  code: string;
  name: string;
  type: LedgerAccountType;
  scope: Scope;
  parentCode?: string;
}

/** Codes the posting service relies on. Do not renumber once data exists. */
export const SYSTEM_CODES = {
  BANK_GROUP: '1100',
  CASH_GROUP: '1200',
  WALLET_GROUP: '1300',
  PROPRIETOR_INVESTMENT: '1500',
  CREDIT_CARD_GROUP: '2100',
  LOAN_GROUP: '2200',
  OPENING_BALANCE_PERSONAL: '3100',
  OPENING_BALANCE_BUSINESS: '3110',
  OWNER_CAPITAL: '3200',
  LOAN_INTEREST: '5810',
  BANK_CHARGES: '5820',
  BALANCE_ADJUSTMENT: '5990',
} as const;

export const DEFAULT_LEDGER_ACCOUNTS: readonly LedgerAccountDef[] = [
  // Assets
  { code: '1000', name: 'Assets', type: 'ASSET', scope: 'PERSONAL' },
  { code: '1100', name: 'Bank accounts', type: 'ASSET', scope: 'PERSONAL', parentCode: '1000' },
  { code: '1200', name: 'Cash in hand', type: 'ASSET', scope: 'PERSONAL', parentCode: '1000' },
  { code: '1300', name: 'Wallets', type: 'ASSET', scope: 'PERSONAL', parentCode: '1000' },
  {
    code: '1400',
    name: 'Receivables (customers)',
    type: 'ASSET',
    scope: 'BUSINESS',
    parentCode: '1000',
  },
  {
    code: '1500',
    name: 'Investment in proprietorship business',
    type: 'ASSET',
    scope: 'PERSONAL',
    parentCode: '1000',
  },
  // Liabilities
  { code: '2000', name: 'Liabilities', type: 'LIABILITY', scope: 'PERSONAL' },
  { code: '2100', name: 'Credit cards', type: 'LIABILITY', scope: 'PERSONAL', parentCode: '2000' },
  { code: '2200', name: 'Loans', type: 'LIABILITY', scope: 'PERSONAL', parentCode: '2000' },
  {
    code: '2300',
    name: 'Payables (vendors)',
    type: 'LIABILITY',
    scope: 'BUSINESS',
    parentCode: '2000',
  },
  // Equity
  { code: '3000', name: 'Equity', type: 'EQUITY', scope: 'PERSONAL' },
  {
    code: '3100',
    name: 'Opening balance (personal)',
    type: 'EQUITY',
    scope: 'PERSONAL',
    parentCode: '3000',
  },
  {
    code: '3110',
    name: 'Opening balance (business)',
    type: 'EQUITY',
    scope: 'BUSINESS',
    parentCode: '3000',
  },
  { code: '3200', name: "Owner's capital", type: 'EQUITY', scope: 'BUSINESS', parentCode: '3000' },
  // Income
  { code: '4000', name: 'Personal income', type: 'INCOME', scope: 'PERSONAL' },
  { code: '4100', name: 'Salary', type: 'INCOME', scope: 'PERSONAL', parentCode: '4000' },
  {
    code: '4110',
    name: 'Bonus & incentives',
    type: 'INCOME',
    scope: 'PERSONAL',
    parentCode: '4000',
  },
  { code: '4200', name: 'Interest income', type: 'INCOME', scope: 'PERSONAL', parentCode: '4000' },
  { code: '4210', name: 'Dividend income', type: 'INCOME', scope: 'PERSONAL', parentCode: '4000' },
  { code: '4300', name: 'Rent received', type: 'INCOME', scope: 'PERSONAL', parentCode: '4000' },
  { code: '4400', name: 'Gifts received', type: 'INCOME', scope: 'PERSONAL', parentCode: '4000' },
  {
    code: '4450',
    name: 'Refunds & cashback',
    type: 'INCOME',
    scope: 'PERSONAL',
    parentCode: '4000',
  },
  { code: '4900', name: 'Other income', type: 'INCOME', scope: 'PERSONAL', parentCode: '4000' },
  { code: '4500', name: 'Business income', type: 'INCOME', scope: 'BUSINESS' },
  { code: '4510', name: 'Contract work', type: 'INCOME', scope: 'BUSINESS', parentCode: '4500' },
  { code: '4520', name: 'Service & repair', type: 'INCOME', scope: 'BUSINESS', parentCode: '4500' },
  {
    code: '4590',
    name: 'Other business income',
    type: 'INCOME',
    scope: 'BUSINESS',
    parentCode: '4500',
  },
  // Personal expenses
  { code: '5000', name: 'Personal expenses', type: 'EXPENSE', scope: 'PERSONAL' },
  { code: '5100', name: 'Groceries', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  { code: '5110', name: 'Food & dining', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  { code: '5200', name: 'Rent', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  { code: '5210', name: 'Electricity', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  { code: '5220', name: 'Water & gas', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  {
    code: '5230',
    name: 'Mobile & internet',
    type: 'EXPENSE',
    scope: 'PERSONAL',
    parentCode: '5000',
  },
  {
    code: '5240',
    name: 'Household & maintenance',
    type: 'EXPENSE',
    scope: 'PERSONAL',
    parentCode: '5000',
  },
  { code: '5300', name: 'Fuel', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  {
    code: '5310',
    name: 'Vehicle maintenance',
    type: 'EXPENSE',
    scope: 'PERSONAL',
    parentCode: '5000',
  },
  { code: '5320', name: 'Travel', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  { code: '5400', name: 'Medical', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  {
    code: '5410',
    name: 'Insurance premiums',
    type: 'EXPENSE',
    scope: 'PERSONAL',
    parentCode: '5000',
  },
  { code: '5420', name: 'Education', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  { code: '5500', name: 'Shopping', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  {
    code: '5510',
    name: 'Entertainment & subscriptions',
    type: 'EXPENSE',
    scope: 'PERSONAL',
    parentCode: '5000',
  },
  { code: '5520', name: 'Personal care', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  {
    code: '5600',
    name: 'Gifts & donations',
    type: 'EXPENSE',
    scope: 'PERSONAL',
    parentCode: '5000',
  },
  { code: '5700', name: 'Income tax paid', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  { code: '5810', name: 'Loan interest', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  {
    code: '5820',
    name: 'Bank & loan charges',
    type: 'EXPENSE',
    scope: 'PERSONAL',
    parentCode: '5000',
  },
  { code: '5900', name: 'Other expenses', type: 'EXPENSE', scope: 'PERSONAL', parentCode: '5000' },
  {
    code: '5990',
    name: 'Balance adjustments',
    type: 'EXPENSE',
    scope: 'PERSONAL',
    parentCode: '5000',
  },
  // Business expenses
  { code: '6000', name: 'Business expenses', type: 'EXPENSE', scope: 'BUSINESS' },
  {
    code: '6100',
    name: 'Material purchase',
    type: 'EXPENSE',
    scope: 'BUSINESS',
    parentCode: '6000',
  },
  { code: '6200', name: 'Labour', type: 'EXPENSE', scope: 'BUSINESS', parentCode: '6000' },
  { code: '6210', name: 'Subcontractors', type: 'EXPENSE', scope: 'BUSINESS', parentCode: '6000' },
  {
    code: '6300',
    name: 'Tools & equipment',
    type: 'EXPENSE',
    scope: 'BUSINESS',
    parentCode: '6000',
  },
  {
    code: '6400',
    name: 'Transport & freight',
    type: 'EXPENSE',
    scope: 'BUSINESS',
    parentCode: '6000',
  },
  { code: '6500', name: 'Site expenses', type: 'EXPENSE', scope: 'BUSINESS', parentCode: '6000' },
  { code: '6600', name: 'Office expenses', type: 'EXPENSE', scope: 'BUSINESS', parentCode: '6000' },
  {
    code: '6700',
    name: 'Professional fees',
    type: 'EXPENSE',
    scope: 'BUSINESS',
    parentCode: '6000',
  },
  {
    code: '6800',
    name: 'Licences & registrations',
    type: 'EXPENSE',
    scope: 'BUSINESS',
    parentCode: '6000',
  },
  {
    code: '6900',
    name: 'Other business expenses',
    type: 'EXPENSE',
    scope: 'BUSINESS',
    parentCode: '6000',
  },
];

export interface CategoryDef {
  name: string;
  kind: CategoryKind;
  scope: CategoryScope;
  ledgerCode: string;
  /** System categories are used by automatic postings (EMI interest, charges) and cannot be removed. */
  isSystem?: boolean;
}

export const DEFAULT_CATEGORIES: readonly CategoryDef[] = [
  // Personal income
  { name: 'Salary', kind: 'INCOME', scope: 'PERSONAL', ledgerCode: '4100' },
  { name: 'Bonus & incentives', kind: 'INCOME', scope: 'PERSONAL', ledgerCode: '4110' },
  { name: 'Interest', kind: 'INCOME', scope: 'PERSONAL', ledgerCode: '4200' },
  { name: 'Dividend', kind: 'INCOME', scope: 'PERSONAL', ledgerCode: '4210' },
  { name: 'Rent received', kind: 'INCOME', scope: 'PERSONAL', ledgerCode: '4300' },
  { name: 'Gift received', kind: 'INCOME', scope: 'PERSONAL', ledgerCode: '4400' },
  { name: 'Refund & cashback', kind: 'INCOME', scope: 'BOTH', ledgerCode: '4450' },
  { name: 'Other income', kind: 'INCOME', scope: 'PERSONAL', ledgerCode: '4900' },
  // Business income
  { name: 'Contract work', kind: 'INCOME', scope: 'BUSINESS', ledgerCode: '4510' },
  { name: 'Service & repair', kind: 'INCOME', scope: 'BUSINESS', ledgerCode: '4520' },
  { name: 'Other business income', kind: 'INCOME', scope: 'BUSINESS', ledgerCode: '4590' },
  // Personal expenses
  { name: 'Groceries', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5100' },
  { name: 'Food & dining', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5110' },
  { name: 'Rent', kind: 'EXPENSE', scope: 'BOTH', ledgerCode: '5200' },
  { name: 'Electricity', kind: 'EXPENSE', scope: 'BOTH', ledgerCode: '5210' },
  { name: 'Water & gas', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5220' },
  { name: 'Mobile & internet', kind: 'EXPENSE', scope: 'BOTH', ledgerCode: '5230' },
  { name: 'Household & maintenance', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5240' },
  { name: 'Fuel', kind: 'EXPENSE', scope: 'BOTH', ledgerCode: '5300' },
  { name: 'Vehicle maintenance', kind: 'EXPENSE', scope: 'BOTH', ledgerCode: '5310' },
  { name: 'Travel', kind: 'EXPENSE', scope: 'BOTH', ledgerCode: '5320' },
  { name: 'Medical', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5400' },
  { name: 'Insurance', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5410' },
  { name: 'Education', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5420' },
  { name: 'Shopping', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5500' },
  { name: 'Entertainment & subscriptions', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5510' },
  { name: 'Personal care', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5520' },
  { name: 'Gifts & donations', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5600' },
  { name: 'Income tax paid', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5700' },
  { name: 'Loan interest', kind: 'EXPENSE', scope: 'BOTH', ledgerCode: '5810', isSystem: true },
  {
    name: 'Bank & loan charges',
    kind: 'EXPENSE',
    scope: 'BOTH',
    ledgerCode: '5820',
    isSystem: true,
  },
  { name: 'Other expenses', kind: 'EXPENSE', scope: 'PERSONAL', ledgerCode: '5900' },
  {
    name: 'Balance adjustment',
    kind: 'EXPENSE',
    scope: 'BOTH',
    ledgerCode: '5990',
    isSystem: true,
  },
  // Business expenses
  { name: 'Material purchase', kind: 'EXPENSE', scope: 'BUSINESS', ledgerCode: '6100' },
  { name: 'Labour', kind: 'EXPENSE', scope: 'BUSINESS', ledgerCode: '6200' },
  { name: 'Subcontractors', kind: 'EXPENSE', scope: 'BUSINESS', ledgerCode: '6210' },
  { name: 'Tools & equipment', kind: 'EXPENSE', scope: 'BUSINESS', ledgerCode: '6300' },
  { name: 'Transport & freight', kind: 'EXPENSE', scope: 'BUSINESS', ledgerCode: '6400' },
  { name: 'Site expenses', kind: 'EXPENSE', scope: 'BUSINESS', ledgerCode: '6500' },
  { name: 'Office expenses', kind: 'EXPENSE', scope: 'BUSINESS', ledgerCode: '6600' },
  { name: 'Professional fees', kind: 'EXPENSE', scope: 'BUSINESS', ledgerCode: '6700' },
  { name: 'Licences & registrations', kind: 'EXPENSE', scope: 'BUSINESS', ledgerCode: '6800' },
  { name: 'Other business expenses', kind: 'EXPENSE', scope: 'BUSINESS', ledgerCode: '6900' },
];
