import { describe, expect, it } from 'vitest';
import {
  addMonths,
  financialYearOf,
  formatINR,
  formatINRCompact,
  fyQuarterOf,
  isISODate,
  monthEnd,
  parseFinancialYearLabel,
} from '../src';

describe('dates', () => {
  it('validates ISO dates', () => {
    expect(isISODate('2026-02-28')).toBe(true);
    expect(isISODate('2026-02-29')).toBe(false);
    expect(isISODate('2028-02-29')).toBe(true);
    expect(isISODate('2026-13-01')).toBe(false);
    expect(isISODate('26-01-01')).toBe(false);
  });

  it('adds months with month-end clamping', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-01-31', 2)).toBe('2026-03-31');
    expect(addMonths('2026-11-05', 3)).toBe('2027-02-05');
    expect(addMonths('2026-03-15', -3)).toBe('2025-12-15');
  });

  it('finds month end', () => {
    expect(monthEnd('2028-02-10')).toBe('2028-02-29');
  });
});

describe('financial year', () => {
  it('maps dates to the Indian FY', () => {
    expect(financialYearOf('2026-03-31').label).toBe('2025-26');
    expect(financialYearOf('2026-04-01').label).toBe('2026-27');
    expect(financialYearOf('2026-11-24')).toEqual({
      label: '2026-27',
      startYear: 2026,
      start: '2026-04-01',
      end: '2027-03-31',
    });
  });

  it('parses labels and rejects bad ones', () => {
    expect(parseFinancialYearLabel('2099-00').end).toBe('2100-03-31');
    expect(() => parseFinancialYearLabel('2026-28')).toThrow();
  });

  it('computes FY quarters', () => {
    expect(fyQuarterOf('2026-04-01')).toBe(1);
    expect(fyQuarterOf('2026-09-30')).toBe(2);
    expect(fyQuarterOf('2026-12-31')).toBe(3);
    expect(fyQuarterOf('2027-03-01')).toBe(4);
  });
});

describe('INR formatting', () => {
  it('uses lakh/crore grouping', () => {
    expect(formatINR(1234567.5)).toBe('₹12,34,567.50');
    expect(formatINR('99.999', { decimals: 0 })).toBe('₹100');
  });

  it('formats compact amounts', () => {
    expect(formatINRCompact(1250000)).toBe('₹12.50 L');
    expect(formatINRCompact(-12000000)).toBe('-₹1.20 Cr');
    expect(formatINRCompact(45000)).toBe('₹45,000');
  });
});
