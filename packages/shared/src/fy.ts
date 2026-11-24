// Indian financial year (April - March) helpers.
// Note: from 1 April 2026 the Income-tax Act 2025 calls this period a "tax year";
// the date range is the same, so these helpers serve both terms.

import { parseISODate, type ISODate } from './dates';

export interface FinancialYear {
  /** e.g. "2026-27" */
  label: string;
  startYear: number;
  start: ISODate;
  end: ISODate;
}

export function financialYear(startYear: number): FinancialYear {
  return {
    label: `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`,
    startYear,
    start: `${startYear}-04-01`,
    end: `${startYear + 1}-03-31`,
  };
}

export function financialYearOf(date: ISODate): FinancialYear {
  const { year, month } = parseISODate(date);
  return financialYear(month >= 4 ? year : year - 1);
}

export function parseFinancialYearLabel(label: string): FinancialYear {
  const m = /^(\d{4})-(\d{2})$/.exec(label);
  if (!m) throw new RangeError(`Invalid financial year label: "${label}" (expected e.g. 2026-27)`);
  const startYear = Number(m[1]);
  if (Number(m[2]) !== (startYear + 1) % 100) {
    throw new RangeError(`Invalid financial year label: "${label}" (years must be consecutive)`);
  }
  return financialYear(startYear);
}

/** Quarter within the financial year: Q1 = Apr-Jun ... Q4 = Jan-Mar. */
export function fyQuarterOf(date: ISODate): 1 | 2 | 3 | 4 {
  const { month } = parseISODate(date);
  if (month >= 4 && month <= 6) return 1;
  if (month >= 7 && month <= 9) return 2;
  if (month >= 10 && month <= 12) return 3;
  return 4;
}
