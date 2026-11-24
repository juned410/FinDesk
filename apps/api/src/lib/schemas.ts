import { isISODate, SCOPES } from '@findesk/shared';
import { z } from 'zod';

/** Money travels as a string ("1234.50") so no precision is lost in JSON. */
export const moneyString = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(/,/g, ''))
  .refine((v) => /^-?\d{1,16}(\.\d{1,2})?$/.test(v), 'Enter an amount with up to 2 decimal places');

export const positiveMoney = moneyString.refine(
  (v) => Number(v) > 0,
  'Amount must be more than zero',
);

export const isoDate = z.string().refine(isISODate, 'Use a valid date (YYYY-MM-DD)');

export const scopeSchema = z.enum(SCOPES);

export const idParam = z.object({ id: z.coerce.number().int().positive() });

/** Optional text field: trims, and turns "" into null. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

/** Calendar date in India for a given instant (financial dates follow IST). */
export function isoDateInIndia(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}
