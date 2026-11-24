import { describe, expect, it } from 'vitest';
import {
  buildAmortizationSchedule,
  calculateEmi,
  evaluateBalanceTransfer,
  simulateExtraMonthly,
  simulatePrepayments,
  tenureForEmi,
} from '../src';

const num = (s: string) => Number(s);

describe('calculateEmi', () => {
  it('matches standard EMI values', () => {
    // ₹10,00,000 at 8.5% for 20 years -> ₹8,678.23 (bank EMI calculators show ₹8,678)
    expect(calculateEmi(1_000_000, 8.5, 240).toFixed(2)).toBe('8678.23');
    // ₹5,00,000 at 10% for 5 years -> ₹10,623.52
    expect(calculateEmi(500_000, 10, 60).toFixed(2)).toBe('10623.52');
    expect(calculateEmi(500_000, 10, 60, { roundTo: 'rupee' }).toFixed(0)).toBe('10624');
  });

  it('handles zero interest', () => {
    expect(calculateEmi(120_000, 0, 12).toFixed(2)).toBe('10000.00');
  });

  it('rejects invalid input', () => {
    expect(() => calculateEmi(0, 10, 12)).toThrow();
    expect(() => calculateEmi(1000, -1, 12)).toThrow();
    expect(() => calculateEmi(1000, 10, 0)).toThrow();
    expect(() => calculateEmi(1000, 10, 1.5)).toThrow();
  });
});

describe('tenureForEmi', () => {
  it('inverts the EMI formula', () => {
    expect(tenureForEmi(500_000, 10, '10623.52')).toBe(60);
    expect(tenureForEmi(1_000_000, 8.5, '8678.23')).toBe(240);
  });

  it('refuses an EMI that does not cover interest', () => {
    expect(() => tenureForEmi(1_000_000, 12, 10_000)).toThrow(/never be repaid/);
  });
});

describe('buildAmortizationSchedule', () => {
  const base = { principal: 500_000, annualRatePct: 10, tenureMonths: 60, firstEmiDate: '2026-01-31' };

  it('repays exactly the principal over the tenure', () => {
    const s = buildAmortizationSchedule(base);
    expect(s.months).toBe(60);
    expect(s.totalPrincipal).toBe('500000.00');
    expect(s.rows.at(-1)!.closingBalance).toBe('0.00');
    // total interest ≈ 60 × 10623.52 − 5,00,000 = 1,37,411.20 (last EMI adjusts by paise)
    expect(num(s.totalInterest)).toBeCloseTo(137_411.2, 0);
    expect(s.payoffDate).toBe('2030-12-31');
  });

  it('ends a 20-year loan in exactly 240 EMIs (no tiny extra payment)', () => {
    const s = buildAmortizationSchedule({
      principal: 1_000_000,
      annualRatePct: 8.5,
      tenureMonths: 240,
      firstEmiDate: '2026-01-05',
    });
    expect(s.months).toBe(240);
    expect(s.totalPrincipal).toBe('1000000.00');
    const last = num(s.rows.at(-1)!.payment);
    expect(Math.abs(last - 8678.23)).toBeLessThan(87); // within 1% of the EMI
  });

  it('keeps month-end EMI dates stable', () => {
    const s = buildAmortizationSchedule(base);
    expect(s.rows.slice(0, 3).map((r) => r.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });

  it('splits the first EMI into interest and principal', () => {
    const r1 = buildAmortizationSchedule(base).rows[0]!;
    expect(r1.interest).toBe('4166.67'); // 5,00,000 × 10% / 12
    expect(r1.principal).toBe('6456.85'); // 10623.52 − 4166.67
  });

  it('extends tenure when a floating rate rises and EMI is kept', () => {
    const s = buildAmortizationSchedule({
      ...base,
      rateChanges: [{ date: '2027-01-01', annualRatePct: 11 }],
    });
    expect(s.months).toBeGreaterThan(60);
    expect(s.totalPrincipal).toBe('500000.00');
  });

  it('raises EMI instead when told to recalculate', () => {
    const s = buildAmortizationSchedule({
      ...base,
      rateChanges: [{ date: '2027-01-01', annualRatePct: 11, mode: 'RECALC_EMI' }],
    });
    expect(s.months).toBe(60);
    expect(num(s.rows[20]!.payment)).toBeGreaterThan(10_623.52);
  });
});

describe('prepayment and extra-payment scenarios', () => {
  const home = { principal: 1_000_000, annualRatePct: 8.5, tenureMonths: 240, firstEmiDate: '2026-01-05' };

  it('reduce-tenure prepayment saves interest and months', () => {
    const c = simulatePrepayments(home, [{ date: '2026-12-05', amount: 100_000 }]);
    expect(c.monthsSaved).toBeGreaterThan(30);
    expect(num(c.interestSaved)).toBeGreaterThan(150_000);
    expect(c.scenario.totalPrincipal).toBe('1000000.00');
  });

  it('reduce-EMI prepayment keeps the tenure but lowers the EMI', () => {
    const c = simulatePrepayments(home, [{ date: '2026-12-05', amount: 100_000, mode: 'REDUCE_EMI' }]);
    expect(c.scenario.months).toBe(240);
    expect(num(c.scenario.rows[20]!.payment)).toBeLessThan(8678.23);
    expect(num(c.interestSaved)).toBeGreaterThan(0);
  });

  it('reduce-tenure saves more interest than reduce-EMI', () => {
    const tenure = simulatePrepayments(home, [{ date: '2026-12-05', amount: 100_000 }]);
    const emi = simulatePrepayments(home, [{ date: '2026-12-05', amount: 100_000, mode: 'REDUCE_EMI' }]);
    expect(num(tenure.interestSaved)).toBeGreaterThan(num(emi.interestSaved));
  });

  it('extra monthly payment shortens the loan', () => {
    const c = simulateExtraMonthly(home, 2000);
    expect(c.monthsSaved).toBeGreaterThan(50);
    expect(num(c.interestSaved)).toBeGreaterThan(0);
  });
});

describe('evaluateBalanceTransfer', () => {
  it('shows a saving when the new rate is meaningfully lower', () => {
    const r = evaluateBalanceTransfer({
      outstanding: 3_000_000,
      currentAnnualRatePct: 9.5,
      remainingMonths: 180,
      newAnnualRatePct: 8.5,
      newLenderFees: 10_000,
    });
    expect(r.worthConsidering).toBe(true);
    expect(num(r.netSaving)).toBeGreaterThan(200_000);
    expect(r.breakEvenMonth).not.toBeNull();
    expect(r.breakEvenMonth!).toBeLessThan(6);
  });

  it('flags a switch to a higher rate as not worth it', () => {
    const r = evaluateBalanceTransfer({
      outstanding: 3_000_000,
      currentAnnualRatePct: 8.5,
      remainingMonths: 180,
      newAnnualRatePct: 9,
      newLenderFees: 10_000,
    });
    expect(r.worthConsidering).toBe(false);
    expect(r.breakEvenMonth).toBeNull();
  });

  it('includes foreclosure charges in switching cost', () => {
    const r = evaluateBalanceTransfer({
      outstanding: 1_000_000,
      currentAnnualRatePct: 14,
      remainingMonths: 36,
      newAnnualRatePct: 12,
      foreclosureChargePct: 4,
      newLenderFees: 5_000,
    });
    expect(r.foreclosureCharge).toBe('40000.00');
    expect(r.switchingCost).toBe('45000.00');
  });
});
