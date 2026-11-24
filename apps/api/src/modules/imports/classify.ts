// Suggests how each statement line should be recorded. Pure function - no database.
// Order: 1) transfers between own accounts, 2) the user's saved rules, 3) built-in hints.
// Anything not recognised is left without a category for the user to pick on the review screen.
import type { PaymentMode, Scope } from '@findesk/shared';
import { normalizeDescription, paymentModeFrom } from './parse';

export interface RuleLike {
  id: number;
  matchField: string; // DESCRIPTION | COUNTERPARTY | REFERENCE
  matchType: string; // CONTAINS | STARTS_WITH | EQUALS | REGEX
  pattern: string;
  direction: string | null; // IN | OUT | null
  amountMin: string | null;
  amountMax: string | null;
  categoryId: number;
  scope: string;
  priority: number;
}

export interface CategoryLike {
  id: number;
  name: string;
  kind: string; // INCOME | EXPENSE
  scope: string; // PERSONAL | BUSINESS | BOTH
  isActive: boolean;
}

export interface AccountLike {
  id: number;
  kind: string; // BANK | CASH | CREDIT_CARD | WALLET
  scope: string;
  last4: string | null;
  isActive: boolean;
}

export interface LineLike {
  description: string;
  reference: string | null;
  direction: 'IN' | 'OUT';
  amount: string;
}

export interface Suggestion {
  kind: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  categoryId: number | null;
  scope: Scope;
  /** The other own account of a transfer (destination for OUT lines, source for IN lines). */
  otherAccountId: number | null;
  ruleId: number | null;
  paymentMode: PaymentMode | null;
  /** How the suggestion was made. FALLBACK = nothing matched, put in "Other …" for review. */
  source: SuggestionSource;
}

export type SuggestionSource = 'TRANSFER' | 'RULE' | 'HISTORY' | 'HINT' | 'FALLBACK';

/** What the user chose before for a payee (merchant key -> category), learned from past transactions. */
export type PayeeHistory = Map<string, { categoryId: number; scope: Scope }>;

const FALLBACK_NAMES: Record<'IN' | 'OUT', Record<Scope, string>> = {
  OUT: { PERSONAL: 'Other expenses', BUSINESS: 'Other business expenses' },
  IN: { PERSONAL: 'Other income', BUSINESS: 'Other business income' },
};

/** Built-in hints: narration pattern -> default category name (when that category exists). */
const OUT_HINTS: [RegExp, string][] = [
  [/SWIGGY|ZOMATO|DOMINOS|MCDONALD|KFC|PIZZA|EATCLUB|RESTAURANT|CAFE|STARBUCKS/, 'Food & dining'],
  [
    /BIGBASKET|BLINKIT|ZEPTO|DMART|D MART|INSTAMART|JIOMART|GROFERS|MORE RETAIL|RELIANCE FRESH|SPENCER|NATURES BASKET|KIRANA/,
    'Groceries',
  ],
  [
    /PETROL|FUEL|HPCL|BPCL|IOCL|INDIAN OIL|BHARAT PETROLEUM|HINDUSTAN PETROLEUM|SHELL|NAYARA/,
    'Fuel',
  ],
  [
    /ELECTRICITY|MSEDCL|MAHADISCOM|BESCOM|TNEB|TANGEDCO|BSES|TATA POWER|ADANI ELECTRICITY|TORRENT POWER|UPPCL|PSPCL|KSEB|CESC|WBSEDCL|APSPDCL|TSSPDCL|DHBVN|JVVNL|MPEB/,
    'Electricity',
  ],
  [
    /AIRTEL|JIO|VODAFONE|\bVI\b|BSNL|ACT FIBERNET|HATHWAY|TATA PLAY|BROADBAND|RECHARGE/,
    'Mobile & internet',
  ],
  [
    /NETFLIX|HOTSTAR|PRIME VIDEO|SPOTIFY|YOUTUBE|SONYLIV|ZEE5|BOOKMYSHOW|PVR|INOX/,
    'Entertainment & subscriptions',
  ],
  [/AMAZON|FLIPKART|MYNTRA|AJIO|MEESHO|NYKAA|TATACLIQ|CROMA|RELIANCE DIGITAL/, 'Shopping'],
  [
    /IRCTC|UBER|OLA|RAPIDO|MAKEMYTRIP|GOIBIBO|INDIGO|AIR INDIA|VISTARA|REDBUS|YATRA|CLEARTRIP|FASTAG/,
    'Travel',
  ],
  [/HOSPITAL|PHARMACY|APOLLO|MEDPLUS|NETMEDS|PHARMEASY|1MG|CLINIC|DIAGNOSTIC|LAB/, 'Medical'],
  [/\bLIC\b|INSURANCE|POLICYBAZAAR|PREMIUM/, 'Insurance'],
  [/SCHOOL|COLLEGE|UNIVERSITY|TUITION|FEES|BYJU|UNACADEMY/, 'Education'],
  [/\bRENT\b|NOBROKER|HOUSE RENT/, 'Rent'],
  [/GAS|IGL|MGL|INDANE|HP GAS|BHARATGAS|WATER/, 'Water & gas'],
  [
    /CHARGES|CHRG|CHGS|SMS ALERT|ANNUAL FEE|AMC|DEBIT CARD FEE|MIN BAL|GST ON|PENALTY/,
    'Bank & loan charges',
  ],
  [/ADVANCE TAX|SELF ASSESSMENT|ITNS|INCOME TAX|CBDT|TIN NSDL/, 'Income tax paid'],
];

const IN_HINTS: [RegExp, string][] = [
  [/SALARY|SAL CREDIT|SAL FOR|PAYROLL/, 'Salary'],
  [/BONUS|INCENTIVE/, 'Bonus & incentives'],
  [/INT\.?PD|INT PD|INTEREST|INT CREDIT|SB INT|INT\.CREDIT/, 'Interest'],
  [/DIVIDEND|\bDIV\b/, 'Dividend'],
  [/REFUND|REVERSAL|CASHBACK|CASH BACK|RFND/, 'Refund & cashback'],
];

const CASH_WITHDRAWAL = /\b(ATM|ATW|NWD|CASH WDL|CASH WITHDRAWAL|SELF WITHDRAWAL|CASH-ATM)\b/;
const CASH_DEPOSIT = /\b(CASH DEP|CASH DEPOSIT|BY CASH|CDM)\b/;
const CARD_PAYMENT_OUT =
  /CREDIT CARD|CC PAYMENT|CCPAYMENT|CARD PAYMENT|CARD BILL|CRED CLUB|CRED\b|BILLDESK.*CARD|AUTOPAY.*CARD/;
const CARD_PAYMENT_IN =
  /PAYMENT RECEIVED|THANK YOU|PAYMENT - THANK|BBPS PAYMENT|AUTOPAY|PAYMENT RECD|NEFT PAYMENT|IMPS PAYMENT|UPI PAYMENT/;

function ruleMatches(rule: RuleLike, line: LineLike, counterparty: string | null): boolean {
  if (rule.direction && rule.direction !== line.direction) return false;
  const amount = Number(line.amount);
  if (rule.amountMin !== null && amount < Number(rule.amountMin)) return false;
  if (rule.amountMax !== null && amount > Number(rule.amountMax)) return false;
  const field =
    rule.matchField === 'REFERENCE'
      ? (line.reference ?? '')
      : rule.matchField === 'COUNTERPARTY'
        ? (counterparty ?? '')
        : line.description;
  const text = normalizeDescription(field);
  const pattern = normalizeDescription(rule.pattern);
  if (!pattern) return false;
  switch (rule.matchType) {
    case 'EQUALS':
      return text === pattern;
    case 'STARTS_WITH':
      return text.startsWith(pattern);
    case 'REGEX':
      try {
        return rule.pattern.length <= 200 && new RegExp(rule.pattern, 'i').test(field);
      } catch {
        return false;
      }
    default:
      return text.includes(pattern);
  }
}

export function classifyLine(
  line: LineLike,
  ctx: {
    account: AccountLike;
    accounts: AccountLike[];
    rules: RuleLike[];
    categories: CategoryLike[];
    counterparty: string | null;
    /** Merchant key of this line (see parse.merchantKey) and what the user chose for it before */
    merchant?: string;
    history?: PayeeHistory;
  },
): Suggestion {
  const d = normalizeDescription(line.description);
  const accountScope = (ctx.account.scope === 'BUSINESS' ? 'BUSINESS' : 'PERSONAL') as Scope;
  const paymentMode = paymentModeFrom(line.description);
  const base: Suggestion = {
    kind: line.direction === 'IN' ? 'INCOME' : 'EXPENSE',
    categoryId: null,
    scope: accountScope,
    otherAccountId: null,
    ruleId: null,
    paymentMode,
    source: 'FALLBACK',
  };
  const transfer = (otherAccountId: number, extra: Partial<Suggestion> = {}): Suggestion => ({
    ...base,
    kind: 'TRANSFER',
    otherAccountId,
    source: 'TRANSFER',
    ...extra,
  });
  const others = ctx.accounts.filter((a) => a.isActive && a.id !== ctx.account.id);
  const preferSameScope = (list: AccountLike[]) =>
    list.find((a) => a.scope === ctx.account.scope) ?? list[0] ?? null;

  // 1) Transfers between own accounts.
  if (ctx.account.kind !== 'CREDIT_CARD') {
    if (line.direction === 'OUT' && CASH_WITHDRAWAL.test(d)) {
      const cash = preferSameScope(others.filter((a) => a.kind === 'CASH'));
      if (cash) return transfer(cash.id, { paymentMode: 'CASH' });
    }
    if (line.direction === 'IN' && CASH_DEPOSIT.test(d)) {
      const cash = preferSameScope(others.filter((a) => a.kind === 'CASH'));
      if (cash) return transfer(cash.id, { paymentMode: 'CASH' });
    }
    if (line.direction === 'OUT') {
      const cards = others.filter((a) => a.kind === 'CREDIT_CARD');
      const byLast4 = cards.find((c) => c.last4 && new RegExp(`(X|\\*|\\b)${c.last4}\\b`).test(d));
      if (byLast4) return transfer(byLast4.id);
      if (CARD_PAYMENT_OUT.test(d) && cards.length === 1) {
        return transfer(cards[0]!.id);
      }
    }
    // Money moved between two of your own bank accounts, identified by the other account's last 4 digits.
    const banks = others.filter((a) => (a.kind === 'BANK' || a.kind === 'WALLET') && a.last4);
    const ownBank = banks.find((b) => new RegExp(`(X|\\*|\\b)${b.last4}\\b`).test(d));
    if (ownBank) return transfer(ownBank.id);
  } else if (line.direction === 'IN' && CARD_PAYMENT_IN.test(d)) {
    // A payment received on a card statement: the card bill paid from a bank account.
    const bank = preferSameScope(others.filter((a) => a.kind === 'BANK'));
    if (bank) return transfer(bank.id);
  }

  const usable = (id: number, scope: Scope) => {
    const cat = ctx.categories.find((c) => c.id === id);
    return Boolean(
      cat &&
      cat.isActive &&
      cat.kind === (line.direction === 'IN' ? 'INCOME' : 'EXPENSE') &&
      (cat.scope === 'BOTH' || cat.scope === scope),
    );
  };

  // 2) The user's own rules ("remember this"), lowest priority number first.
  const rules = [...ctx.rules].sort((a, b) => a.priority - b.priority || b.id - a.id);
  for (const rule of rules) {
    const scope = (rule.scope === 'BUSINESS' ? 'BUSINESS' : 'PERSONAL') as Scope;
    if (ruleMatches(rule, line, ctx.counterparty) && usable(rule.categoryId, scope)) {
      return { ...base, categoryId: rule.categoryId, scope, ruleId: rule.id, source: 'RULE' };
    }
  }

  // 3) What you chose for this payee before (in an earlier import or a manual entry).
  const past = ctx.merchant ? ctx.history?.get(ctx.merchant) : undefined;
  if (past && usable(past.categoryId, past.scope)) {
    return { ...base, categoryId: past.categoryId, scope: past.scope, source: 'HISTORY' };
  }

  // 4) Built-in hints.
  for (const [re, name] of line.direction === 'IN' ? IN_HINTS : OUT_HINTS) {
    if (!re.test(d)) continue;
    const cat = ctx.categories.find(
      (c) => c.name === name && c.isActive && (c.scope === 'BOTH' || c.scope === accountScope),
    );
    if (cat) return { ...base, categoryId: cat.id, source: 'HINT' };
  }

  // 5) Nothing matched: "Other expenses" / "Other income" (business versions for business
  //    accounts), so every line can be imported without stopping; it stays visible for review.
  const fallback =
    ctx.categories.find(
      (c) => c.name === FALLBACK_NAMES[line.direction][accountScope] && usable(c.id, accountScope),
    ) ?? ctx.categories.find((c) => usable(c.id, accountScope));
  return { ...base, categoryId: fallback?.id ?? null, source: 'FALLBACK' };
}
