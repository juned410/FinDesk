import Decimal from 'decimal.js';
import { addMonths, type ISODate, type PrepaymentMode } from '@findesk/shared';
import { D, round2, type MoneyInput } from '../money';
import { calculateEmi, finalEmiTolerance, monthlyRate } from './emi';

export interface Prepayment {
  /** Applied after the EMI that falls on or after this date. */
  date: ISODate;
  amount: MoneyInput;
  /** REDUCE_TENURE keeps the EMI and finishes earlier (saves more interest). Default. */
  mode?: PrepaymentMode;
}

export interface RateChange {
  /** Takes effect from the first EMI on or after this date. */
  date: ISODate;
  annualRatePct: MoneyInput;
  /** KEEP_EMI (default, usual for floating loans): tenure adjusts. RECALC_EMI: EMI adjusts. */
  mode?: 'KEEP_EMI' | 'RECALC_EMI';
}

export interface ScheduleInput {
  /** Outstanding principal at the start of the schedule. */
  principal: MoneyInput;
  annualRatePct: MoneyInput;
  /** Remaining number of EMIs. */
  tenureMonths: number;
  firstEmiDate: ISODate;
  /** Use the EMI the bank actually charges; computed if omitted. */
  emi?: MoneyInput;
  prepayments?: Prepayment[];
  rateChanges?: RateChange[];
  /** Paid on top of the EMI every month (towards principal). */
  extraMonthlyPayment?: MoneyInput;
  /** Safety stop. Default 1200 months (100 years). */
  maxMonths?: number;
}

export interface ScheduleRow {
  n: number;
  date: ISODate;
  annualRatePct: string;
  openingBalance: string;
  /** Total regular payment this month (EMI + extra; the last one may be smaller). */
  payment: string;
  interest: string;
  principal: string;
  prepayment: string;
  closingBalance: string;
}

export interface ScheduleResult {
  rows: ScheduleRow[];
  initialEmi: string;
  months: number;
  totalInterest: string;
  totalPrincipal: string;
  totalPrepayment: string;
  totalPaid: string;
  payoffDate: ISODate;
}

/**
 * Builds a month-by-month amortization schedule on a reducing balance.
 *
 * Interest is computed monthly on the opening balance (rate / 12). Many Indian lenders
 * compute interest daily, so real figures can differ by a few rupees per month; the
 * loan module lets the user sync the actual outstanding from the bank statement.
 */
export function buildAmortizationSchedule(input: ScheduleInput): ScheduleResult {
  const maxMonths = input.maxMonths ?? 1200;
  if (!Number.isInteger(input.tenureMonths) || input.tenureMonths <= 0) {
    throw new RangeError('Tenure must be a positive whole number of months');
  }
  const principal = round2(input.principal);
  if (principal.lte(0)) throw new RangeError('Principal must be greater than zero');

  let annualRate = new D(input.annualRatePct);
  let emi = input.emi !== undefined ? round2(input.emi) : calculateEmi(principal, annualRate, input.tenureMonths);
  const initialEmi = emi;
  const extra = round2(input.extraMonthlyPayment ?? 0);
  const byDate = <T extends { date: string }>(a: T, b: T) => a.date.localeCompare(b.date);
  const prepayments = [...(input.prepayments ?? [])].sort(byDate);
  const rateChanges = [...(input.rateChanges ?? [])].sort(byDate);

  const rows: ScheduleRow[] = [];
  let balance = principal;
  let totalInterest = new D(0);
  let totalRegularPrincipal = new D(0);
  let totalPrepayment = new D(0);
  let rcIdx = 0;
  let ppIdx = 0;

  for (let i = 0; balance.gt(0); i++) {
    if (i >= maxMonths) {
      throw new RangeError(`Schedule exceeded ${maxMonths} months; check the EMI and interest rate`);
    }
    const date = addMonths(input.firstEmiDate, i);
    const remainingTenure = Math.max(input.tenureMonths - i, 1);

    let rateChanged = false;
    while (rcIdx < rateChanges.length && rateChanges[rcIdx]!.date <= date) {
      const rc = rateChanges[rcIdx++]!;
      annualRate = new D(rc.annualRatePct);
      rateChanged = true;
      if ((rc.mode ?? 'KEEP_EMI') === 'RECALC_EMI') {
        emi = calculateEmi(balance, annualRate, remainingTenure);
      }
    }

    const opening = balance;
    const interest = round2(opening.mul(monthlyRate(annualRate)));

    if (emi.plus(extra).lte(interest)) {
      if (!rateChanged) {
        throw new RangeError(
          `EMI ${emi.toFixed(2)} does not cover the monthly interest of ${interest.toFixed(2)}`,
        );
      }
      // A rate hike made the old EMI too small: lenders raise the EMI in this case.
      emi = calculateEmi(balance, annualRate, remainingTenure);
    }

    let payment = Decimal.min(emi.plus(extra), opening.plus(interest));
    if (opening.plus(interest).minus(payment).lte(finalEmiTolerance(emi))) {
      payment = opening.plus(interest); // final EMI absorbs the rounding residue
    }
    const principalPart = payment.minus(interest);
    balance = opening.minus(principalPart);

    let prepaid = new D(0);
    while (ppIdx < prepayments.length && prepayments[ppIdx]!.date <= date) {
      const pp = prepayments[ppIdx++]!;
      const amount = Decimal.min(round2(pp.amount), balance);
      if (amount.lte(0)) continue;
      balance = balance.minus(amount);
      prepaid = prepaid.plus(amount);
      if (balance.gt(0) && (pp.mode ?? 'REDUCE_TENURE') === 'REDUCE_EMI') {
        emi = calculateEmi(balance, annualRate, Math.max(input.tenureMonths - (i + 1), 1));
      }
    }

    totalInterest = totalInterest.plus(interest);
    totalRegularPrincipal = totalRegularPrincipal.plus(principalPart);
    totalPrepayment = totalPrepayment.plus(prepaid);

    rows.push({
      n: i + 1,
      date,
      annualRatePct: annualRate.toString(),
      openingBalance: opening.toFixed(2),
      payment: payment.toFixed(2),
      interest: interest.toFixed(2),
      principal: principalPart.toFixed(2),
      prepayment: prepaid.toFixed(2),
      closingBalance: balance.toFixed(2),
    });
  }

  const totalPrincipal = totalRegularPrincipal.plus(totalPrepayment);
  return {
    rows,
    initialEmi: initialEmi.toFixed(2),
    months: rows.length,
    totalInterest: totalInterest.toFixed(2),
    totalPrincipal: totalPrincipal.toFixed(2),
    totalPrepayment: totalPrepayment.toFixed(2),
    totalPaid: totalPrincipal.plus(totalInterest).toFixed(2),
    payoffDate: rows[rows.length - 1]!.date,
  };
}
