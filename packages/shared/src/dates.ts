// Calendar dates are handled as ISO strings (YYYY-MM-DD) to avoid timezone drift.
// Financial records are date-based, never time-based.

export type ISODate = string;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface DateParts {
  year: number;
  month: number; // 1-12
  day: number;
}

export function isISODate(value: string): boolean {
  const m = ISO_DATE_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

export function parseISODate(value: ISODate): DateParts {
  if (!isISODate(value)) throw new RangeError(`Invalid ISO date: "${value}"`);
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  return { year: y, month: m, day: d };
}

export function toISODate(year: number, month: number, day: number): ISODate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Adds calendar months, clamping to month end (e.g. 31 Jan + 1 month = 28/29 Feb).
 * Always compute from the original anchor date (addMonths(first, i)) to keep the day stable.
 */
export function addMonths(date: ISODate, months: number): ISODate {
  const { year, month, day } = parseISODate(date);
  const total = year * 12 + (month - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return toISODate(y, m, Math.min(day, daysInMonth(y, m)));
}

export function monthStart(date: ISODate): ISODate {
  const { year, month } = parseISODate(date);
  return toISODate(year, month, 1);
}

export function monthEnd(date: ISODate): ISODate {
  const { year, month } = parseISODate(date);
  return toISODate(year, month, daysInMonth(year, month));
}

/** Today's date in India (or another IANA zone) as YYYY-MM-DD. */
export function todayISO(timeZone = 'Asia/Kolkata'): ISODate {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
