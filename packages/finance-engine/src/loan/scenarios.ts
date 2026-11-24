import Decimal from 'decimal.js';
import { D, round2, type MoneyInput } from '../money';
import {
  buildAmortizationSchedule,
  type Prepayment,
  type ScheduleInput,
  type ScheduleResult,
} from './schedule';

export interface ScenarioComparison {
  baseline: ScheduleResult;
  scenario: ScheduleResult;
  interestSaved: string;
  monthsSaved: number;
}

export function compareSchedules(baseline: ScheduleResult, scenario: ScheduleResult): ScenarioComparison {
  return {
    baseline,
    scenario,
    interestSaved: new D(baseline.totalInterest).minus(scenario.totalInterest).toFixed(2),
    monthsSaved: baseline.months - scenario.months,
  };
}

/** What if I prepay these amounts? */
export function simulatePrepayments(base: ScheduleInput, prepayments: Prepayment[]): ScenarioComparison {
  const baseline = buildAmortizationSchedule(base);
  const scenario = buildAmortizationSchedule({
    ...base,
    emi: base.emi ?? baseline.initialEmi,
    prepayments: [...(base.prepayments ?? []), ...prepayments],
  });
  return compareSchedules(baseline, scenario);
}

/** What if I pay this much extra every month? */
export function simulateExtraMonthly(base: ScheduleInput, extraMonthly: MoneyInput): ScenarioComparison {
  const baseline = buildAmortizationSchedule(base);
  const scenario = buildAmortizationSchedule({
    ...base,
    emi: base.emi ?? baseline.initialEmi,
    extraMonthlyPayment: new D(base.extraMonthlyPayment ?? 0).plus(extraMonthly),
  });
  return compareSchedules(baseline, scenario);
}

export interface BalanceTransferInput {
  outstanding: MoneyInput;
  currentAnnualRatePct: MoneyInput;
  remainingMonths: number;
  newAnnualRatePct: MoneyInput;
  /** Defaults to the remaining months (same tenure). */
  newTenureMonths?: number;
  /** Processing fee charged by the new lender (amount, incl. GST). */
  newLenderFees?: MoneyInput;
  /** Foreclosure charge of the current lender, % of outstanding. Usually 0 for floating-rate home loans. */
  foreclosureChargePct?: MoneyInput;
  /** Legal, valuation, stamp duty and similar costs. */
  otherCosts?: MoneyInput;
}

export interface BalanceTransferResult {
  currentEmi: string;
  currentTotalInterest: string;
  proposedEmi: string;
  proposedTotalInterest: string;
  foreclosureCharge: string;
  switchingCost: string;
  interestSaving: string;
  netSaving: string;
  /** Month in which cumulative interest saved first covers the switching cost; null if never. */
  breakEvenMonth: number | null;
  worthConsidering: boolean;
  notes: string[];
}

const PLACEHOLDER_START = '2000-01-01';

export function evaluateBalanceTransfer(input: BalanceTransferInput): BalanceTransferResult {
  const outstanding = round2(input.outstanding);
  const newTenure = input.newTenureMonths ?? input.remainingMonths;

  const current = buildAmortizationSchedule({
    principal: outstanding,
    annualRatePct: input.currentAnnualRatePct,
    tenureMonths: input.remainingMonths,
    firstEmiDate: PLACEHOLDER_START,
  });
  const proposed = buildAmortizationSchedule({
    principal: outstanding,
    annualRatePct: input.newAnnualRatePct,
    tenureMonths: newTenure,
    firstEmiDate: PLACEHOLDER_START,
  });

  const foreclosureCharge = round2(outstanding.mul(new D(input.foreclosureChargePct ?? 0)).div(100));
  const switchingCost = foreclosureCharge
    .plus(round2(input.newLenderFees ?? 0))
    .plus(round2(input.otherCosts ?? 0));
  const interestSaving = new D(current.totalInterest).minus(proposed.totalInterest);
  const netSaving = interestSaving.minus(switchingCost);

  let breakEvenMonth: number | null = null;
  let cumCurrent = new D(0);
  let cumProposed = new D(0);
  const horizon = Math.max(current.rows.length, proposed.rows.length);
  for (let k = 0; k < horizon; k++) {
    cumCurrent = cumCurrent.plus(current.rows[k]?.interest ?? 0);
    cumProposed = cumProposed.plus(proposed.rows[k]?.interest ?? 0);
    if (cumCurrent.minus(cumProposed).gte(switchingCost)) {
      breakEvenMonth = k + 1;
      break;
    }
  }

  const notes: string[] = [];
  if (newTenure > input.remainingMonths) {
    notes.push('The new tenure is longer: the EMI drops, but you pay interest for more months.');
  }
  if (Decimal.max(0, netSaving).isZero()) {
    notes.push('Switching costs are higher than the interest you would save.');
  } else if (breakEvenMonth !== null && breakEvenMonth > 36) {
    notes.push('Savings take more than 3 years to cover the switching cost; consider asking your current lender to reduce the rate first.');
  }
  notes.push('Ask your current lender for a rate reduction (conversion fee) before switching - it is often cheaper.');

  return {
    currentEmi: current.initialEmi,
    currentTotalInterest: current.totalInterest,
    proposedEmi: proposed.initialEmi,
    proposedTotalInterest: proposed.totalInterest,
    foreclosureCharge: foreclosureCharge.toFixed(2),
    switchingCost: switchingCost.toFixed(2),
    interestSaving: interestSaving.toFixed(2),
    netSaving: netSaving.toFixed(2),
    breakEvenMonth,
    worthConsidering: netSaving.gt(0),
    notes,
  };
}
