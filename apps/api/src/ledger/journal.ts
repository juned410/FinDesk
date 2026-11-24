// Pure journal builders: turn a user-level action ("Expense ₹500, Fuel, Business, paid from
// HDFC") into balanced double-entry lines. No database access here, so every rule is unit-tested.
//
// Sign conventions (standard double entry):
//   money coming IN to an account  -> debit that account's ledger
//   money going OUT of an account  -> credit that account's ledger
// This works for asset accounts (bank, cash) and liability accounts (credit card) alike:
// spending on a card credits the card, which increases what you owe.
import { D, type Dec, type MoneyInput } from '@findesk/finance-engine';
import type { Direction, Scope } from '@findesk/shared';
import { AppError } from '../lib/errors';

export interface DraftLine {
  ledgerAccountId: number;
  debit: Dec;
  credit: Dec;
  scope: Scope;
  categoryId?: number | null;
  memo?: string | null;
}

/** A ledger account together with the scope its lines should carry. */
export interface LedgerRef {
  ledgerAccountId: number;
  scope: Scope;
}

/**
 * Accounts used to keep Personal and Business balanced separately when one pays for the other:
 * the owner's personal "investment in business" asset and the business "owner's capital".
 */
export interface ScopeBridge {
  personalLedgerId: number;
  businessLedgerId: number;
}

export const ledgerError = (message: string, details?: unknown) =>
  new AppError(400, 'LEDGER_INVALID', message, details);

const ZERO = new D(0);

/** Parses a money amount, requiring at most 2 decimal places. Negative values are allowed. */
export function toMoney(value: MoneyInput, field = 'amount'): Dec {
  let d: Dec;
  try {
    d = new D(value);
  } catch {
    throw ledgerError(`${field} is not a valid amount`);
  }
  if (!d.isFinite()) throw ledgerError(`${field} is not a valid amount`);
  if (!d.toDecimalPlaces(2).eq(d)) throw ledgerError(`${field} can have at most 2 decimal places`);
  return d;
}

function positiveMoney(value: MoneyInput, field = 'amount'): Dec {
  const d = toMoney(value, field);
  if (d.lte(0)) throw ledgerError(`${field} must be greater than zero`);
  return d;
}

const dr = (ref: LedgerRef, amount: Dec, extra: Partial<DraftLine> = {}): DraftLine => ({
  ledgerAccountId: ref.ledgerAccountId,
  scope: ref.scope,
  debit: amount,
  credit: ZERO,
  ...extra,
});

const cr = (ref: LedgerRef, amount: Dec, extra: Partial<DraftLine> = {}): DraftLine => ({
  ledgerAccountId: ref.ledgerAccountId,
  scope: ref.scope,
  debit: ZERO,
  credit: amount,
  ...extra,
});

export function totals(lines: readonly DraftLine[]): { debit: Dec; credit: Dec } {
  return lines.reduce(
    (acc, l) => ({ debit: acc.debit.plus(l.debit), credit: acc.credit.plus(l.credit) }),
    { debit: ZERO, credit: ZERO },
  );
}

/** Net (debit − credit) per scope. A fully bridged entry has zero for every scope. */
export function netByScope(lines: readonly DraftLine[]): Record<Scope, Dec> {
  const net: Record<Scope, Dec> = { PERSONAL: ZERO, BUSINESS: ZERO };
  for (const l of lines) net[l.scope] = net[l.scope].plus(l.debit).minus(l.credit);
  return net;
}

/**
 * The ledger invariant. Throws unless the lines form a valid journal entry:
 * at least two lines, each line exactly one positive side with ≤ 2 decimals,
 * and total debits equal total credits.
 */
export function assertBalanced(lines: readonly DraftLine[]): void {
  if (lines.length < 2) throw ledgerError('A journal entry needs at least two lines');
  lines.forEach((l, i) => {
    const where = `line ${i + 1}`;
    if (!Number.isInteger(l.ledgerAccountId) || l.ledgerAccountId <= 0) {
      throw ledgerError(`${where}: ledger account is missing`);
    }
    toMoney(l.debit, `${where} debit`);
    toMoney(l.credit, `${where} credit`);
    if (l.debit.isNeg() || l.credit.isNeg())
      throw ledgerError(`${where}: amounts cannot be negative`);
    const sides = Number(l.debit.gt(0)) + Number(l.credit.gt(0));
    if (sides !== 1)
      throw ledgerError(`${where}: must have either a debit or a credit, not both or neither`);
  });
  const t = totals(lines);
  if (!t.debit.eq(t.credit)) {
    throw ledgerError('Debits and credits do not match', {
      debit: t.debit.toFixed(2),
      credit: t.credit.toFixed(2),
    });
  }
}

/**
 * Adds bridge lines so Personal and Business each balance on their own.
 * Example: personal bank pays a ₹500 business fuel bill →
 *   BUSINESS  Dr Fuel 500 / Cr Owner's capital 500     (owner put money into the business)
 *   PERSONAL  Dr Investment in business 500 / Cr Bank 500
 */
export function bridgeScopes(lines: readonly DraftLine[], bridge: ScopeBridge): DraftLine[] {
  const personalNet = netByScope(lines).PERSONAL;
  if (personalNet.isZero()) return [...lines];
  const amount = personalNet.abs();
  const personal: LedgerRef = { ledgerAccountId: bridge.personalLedgerId, scope: 'PERSONAL' };
  const business: LedgerRef = { ledgerAccountId: bridge.businessLedgerId, scope: 'BUSINESS' };
  const memo = 'Personal ↔ business transfer';
  // Personal side has net credit (money left personal) → debit the personal investment asset.
  return personalNet.isNeg()
    ? [...lines, dr(personal, amount, { memo }), cr(business, amount, { memo })]
    : [...lines, cr(personal, amount, { memo }), dr(business, amount, { memo })];
}

/** Drops zero lines and merges duplicates (same account, scope, category, side). */
function compact(lines: readonly DraftLine[]): DraftLine[] {
  const out: DraftLine[] = [];
  for (const l of lines) {
    if (l.debit.isZero() && l.credit.isZero()) continue;
    const same = out.find(
      (o) =>
        o.ledgerAccountId === l.ledgerAccountId &&
        o.scope === l.scope &&
        (o.categoryId ?? null) === (l.categoryId ?? null) &&
        (o.memo ?? null) === (l.memo ?? null) &&
        o.debit.isZero() === l.debit.isZero(),
    );
    if (same) {
      same.debit = same.debit.plus(l.debit);
      same.credit = same.credit.plus(l.credit);
    } else {
      out.push({ ...l });
    }
  }
  return out;
}

function finish(lines: DraftLine[], bridge: ScopeBridge): DraftLine[] {
  const result = compact(bridgeScopes(lines, bridge));
  assertBalanced(result);
  return result;
}

// ─────────────────────────────── Builders ───────────────────────────────

export interface CategorisedPart {
  /** Income or expense ledger account of the category */
  ledgerAccountId: number;
  categoryId: number;
  scope: Scope;
  amount: MoneyInput;
  memo?: string | null;
}

/**
 * Income, expense, refund, and split transactions.
 * OUT: Cr money account, Dr each category part.  IN: Dr money account, Cr each category part.
 */
export function categorisedLines(input: {
  direction: Direction;
  money: LedgerRef;
  parts: readonly CategorisedPart[];
  bridge: ScopeBridge;
}): DraftLine[] {
  if (input.parts.length === 0) throw ledgerError('Choose a category');
  const parts = input.parts.map((p, i) => ({
    ...p,
    amount: positiveMoney(p.amount, `part ${i + 1} amount`),
  }));
  const total = parts.reduce((s, p) => s.plus(p.amount), ZERO);
  const lines: DraftLine[] = [];
  for (const p of parts) {
    const ref = { ledgerAccountId: p.ledgerAccountId, scope: p.scope };
    const extra = { categoryId: p.categoryId, memo: p.memo ?? null };
    lines.push(input.direction === 'OUT' ? dr(ref, p.amount, extra) : cr(ref, p.amount, extra));
  }
  lines.push(input.direction === 'OUT' ? cr(input.money, total) : dr(input.money, total));
  return finish(lines, input.bridge);
}

/** Moving money between your own accounts (bank → cash, bank → credit card bill, ...). */
export function transferLines(input: {
  from: LedgerRef;
  to: LedgerRef;
  amount: MoneyInput;
  bridge: ScopeBridge;
}): DraftLine[] {
  if (input.from.ledgerAccountId === input.to.ledgerAccountId) {
    throw ledgerError('Choose two different accounts for a transfer');
  }
  const amount = positiveMoney(input.amount);
  return finish([dr(input.to, amount), cr(input.from, amount)], input.bridge);
}

/**
 * Opening balance of a money account, against the opening-balance equity of the same scope.
 * `amount` is the balance as the bank shows it: for an ASSET (bank, cash, wallet) positive means
 * money you have (negative = overdraft); for a LIABILITY (credit card) positive means you owe.
 */
export function openingBalanceLines(input: {
  account: LedgerRef;
  nature: 'ASSET' | 'LIABILITY';
  amount: MoneyInput;
  openingEquity: { personalLedgerId: number; businessLedgerId: number };
}): DraftLine[] {
  const amount = toMoney(input.amount);
  if (amount.isZero()) return [];
  const equity: LedgerRef = {
    ledgerAccountId:
      input.account.scope === 'PERSONAL'
        ? input.openingEquity.personalLedgerId
        : input.openingEquity.businessLedgerId,
    scope: input.account.scope,
  };
  const abs = amount.abs();
  // Debit-natured when it's an asset with a positive balance or a liability with a negative one.
  const debitAccount = (input.nature === 'ASSET') === amount.isPos();
  const lines = debitAccount
    ? [dr(input.account, abs), cr(equity, abs)]
    : [cr(input.account, abs), dr(equity, abs)];
  assertBalanced(lines);
  return lines;
}

/** Loan received into a bank account. A loan is a liability, never income. */
export function loanDisbursementLines(input: {
  loan: LedgerRef;
  receivedIn: LedgerRef;
  amount: MoneyInput;
  bridge: ScopeBridge;
}): DraftLine[] {
  const amount = positiveMoney(input.amount);
  return finish([dr(input.receivedIn, amount), cr(input.loan, amount)], input.bridge);
}

/**
 * EMI, prepayment or charge paid on a loan.
 * Dr Loan (principal) + Dr Loan interest + Dr Charges / Cr paying account (total).
 * The interest and charge lines carry the loan's scope, so a business loan's interest is a
 * business expense even when the EMI is debited from a personal account.
 */
export function loanPaymentLines(input: {
  loan: LedgerRef;
  paidFrom: LedgerRef;
  principal: MoneyInput;
  interest: MoneyInput;
  charges?: MoneyInput;
  interestAccount: { ledgerAccountId: number; categoryId: number };
  chargesAccount: { ledgerAccountId: number; categoryId: number };
  bridge: ScopeBridge;
}): DraftLine[] {
  const principal = toMoney(input.principal, 'principal');
  const interest = toMoney(input.interest, 'interest');
  const charges = toMoney(input.charges ?? 0, 'charges');
  if (principal.isNeg() || interest.isNeg() || charges.isNeg()) {
    throw ledgerError('Principal, interest and charges cannot be negative');
  }
  const total = principal.plus(interest).plus(charges);
  if (total.lte(0)) throw ledgerError('Payment amount must be greater than zero');
  const scope = input.loan.scope;
  const lines: DraftLine[] = [
    dr(input.loan, principal, { memo: 'Principal' }),
    dr({ ledgerAccountId: input.interestAccount.ledgerAccountId, scope }, interest, {
      categoryId: input.interestAccount.categoryId,
      memo: 'Interest',
    }),
    dr({ ledgerAccountId: input.chargesAccount.ledgerAccountId, scope }, charges, {
      categoryId: input.chargesAccount.categoryId,
      memo: 'Charges',
    }),
    cr(input.paidFrom, total),
  ];
  return finish(lines, input.bridge);
}

/** Opening outstanding of a loan that started before FinDesk tracked it. */
export function loanOpeningLines(input: {
  loan: LedgerRef;
  outstanding: MoneyInput;
  openingEquity: { personalLedgerId: number; businessLedgerId: number };
}): DraftLine[] {
  const amount = toMoney(input.outstanding, 'outstanding');
  if (amount.isNeg()) throw ledgerError('Outstanding cannot be negative');
  return openingBalanceLines({
    account: input.loan,
    nature: 'LIABILITY',
    amount,
    openingEquity: input.openingEquity,
  });
}

/** The mirror image of an entry: every debit becomes a credit and vice versa. */
export function reversalLines(lines: readonly DraftLine[]): DraftLine[] {
  const reversed = lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
  assertBalanced(reversed);
  return reversed;
}
