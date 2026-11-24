import Decimal from 'decimal.js';
import { D, round2, type MoneyInput } from '../money';

/** Monthly interest rate as a fraction, from an annual percentage (8.5 -> 0.0070833...). */
export function monthlyRate(annualRatePct: MoneyInput): Decimal {
  return new D(annualRatePct).div(1200);
}

export interface EmiOptions {
  /** Banks usually quote EMI to the rupee; schedules work in paise. Default: paise. */
  roundTo?: 'paise' | 'rupee';
}

/**
 * Standard reducing-balance EMI:  EMI = P * r * (1+r)^n / ((1+r)^n - 1)
 * where r is the monthly rate and n the number of months.
 */
export function calculateEmi(
  principal: MoneyInput,
  annualRatePct: MoneyInput,
  tenureMonths: number,
  opts: EmiOptions = {},
): Decimal {
  const p = new D(principal);
  const rate = new D(annualRatePct);
  if (p.lte(0)) throw new RangeError('Principal must be greater than zero');
  if (rate.lt(0)) throw new RangeError('Interest rate cannot be negative');
  if (!Number.isInteger(tenureMonths) || tenureMonths <= 0) {
    throw new RangeError('Tenure must be a positive whole number of months');
  }

  const r = monthlyRate(rate);
  let emi: Decimal;
  if (r.isZero()) {
    emi = p.div(tenureMonths);
  } else {
    const factor = r.plus(1).pow(tenureMonths);
    emi = p.mul(r).mul(factor).div(factor.minus(1));
  }
  return opts.roundTo === 'rupee' ? emi.toDecimalPlaces(0, Decimal.ROUND_HALF_UP) : round2(emi);
}

/**
 * Number of months needed to repay `principal` with a given EMI.
 * n = -ln(1 - P*r/EMI) / ln(1+r)
 */
export function tenureForEmi(
  principal: MoneyInput,
  annualRatePct: MoneyInput,
  emi: MoneyInput,
): number {
  const p = new D(principal);
  const e = new D(emi);
  if (p.lte(0) || e.lte(0)) throw new RangeError('Principal and EMI must be greater than zero');
  const r = monthlyRate(annualRatePct);
  if (r.isZero()) return p.div(e).ceil().toNumber();
  const interestOnly = p.mul(r);
  if (e.lte(interestOnly)) {
    throw new RangeError(
      `EMI ${e.toFixed(2)} does not cover the monthly interest of ${round2(interestOnly).toFixed(2)}; the loan would never be repaid`,
    );
  }
  const n = new D(1).minus(interestOnly.div(e)).ln().neg().div(r.plus(1).ln());
  const whole = n.floor().toNumber();
  // An EMI rounded to paise leaves a small residual after `whole` payments (a few rupees on a
  // 20-year loan). Lenders settle it in the final EMI, so it does not count as an extra month.
  if (whole > 0 && balanceAfter(p, r, e, whole).lte(finalEmiTolerance(e))) return whole;
  return n.ceil().toNumber();
}

/**
 * How much a final EMI may exceed the regular EMI to absorb rounding residue instead of
 * creating an extra tiny payment: 1% of the EMI, at least ₹1.
 */
export function finalEmiTolerance(emi: MoneyInput): Decimal {
  return Decimal.max(1, new D(emi).mul('0.01'));
}

/** Outstanding principal after k EMIs: B = P(1+r)^k − E((1+r)^k − 1)/r */
function balanceAfter(p: Decimal, r: Decimal, emi: Decimal, k: number): Decimal {
  const g = r.plus(1).pow(k);
  return p.mul(g).minus(emi.mul(g.minus(1)).div(r));
}
