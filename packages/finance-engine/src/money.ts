import Decimal from 'decimal.js';

/** Decimal constructor configured for money maths: high precision, half-up rounding. */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = Decimal;
export type MoneyInput = Decimal.Value;

/** Round to paise (2 decimal places), half-up. */
export function round2(value: MoneyInput): Decimal {
  return new D(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Money as a fixed 2-decimal string - the format used in API responses. */
export function money(value: MoneyInput): string {
  return round2(value).toFixed(2);
}
