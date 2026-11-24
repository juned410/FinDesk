// Bank statement parsing: file -> rows -> header detection -> column mapping -> parsed rows.
// Pure functions (no database), so every bank quirk can be unit-tested with sample data.
//
// Handles what Indian bank exports commonly contain:
// - CSV, XLSX, and "XLS" files (real BIFF .xls or HTML tables saved as .xls) - all via SheetJS
// - several title/address lines before the real header row, and summary lines after the data
// - separate Withdrawal/Deposit columns, a signed Amount column, or Amount + Dr/Cr column
// - dates like 01/04/26, 01-04-2026, 01-Apr-2026, 01 Apr 2026, 2026-04-01, or real Excel dates
// - amounts like "1,23,456.78", "500.00 Dr", "(250.00)", "₹ 99"
// - narrations that continue on the next row (no date, no amount)
import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import { isISODate, toISODate, type ISODate, type PaymentMode } from '@findesk/shared';

export type AmountMode = 'DEBIT_CREDIT' | 'SIGNED' | 'AMOUNT_WITH_TYPE';

/** YYYY-MM-DD (and real Excel dates) are always understood, whatever the chosen format. */
export const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'DD-MMM-YYYY'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

/** Which header (by its text) holds which field. Mirrors the ImportProfile table. */
export interface ColumnMapping {
  headerRow: number; // 1-based row number of the header in the sheet
  dateColumn: string;
  dateFormat: DateFormat;
  descriptionColumn: string;
  amountMode: AmountMode;
  debitColumn: string | null;
  creditColumn: string | null;
  amountColumn: string | null;
  typeColumn: string | null;
  balanceColumn: string | null;
  referenceColumn: string | null;
}

export interface ParsedRow {
  rowNumber: number; // 1-based row in the sheet
  raw: Record<string, string>;
  txnDate: ISODate | null;
  description: string;
  direction: 'IN' | 'OUT' | null;
  amount: string | null; // positive, 2 decimals
  balance: string | null;
  reference: string | null;
  error: string | null;
}

export const MAX_ROWS = 5000;

// ─────────────────────────────── Reading files ───────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');

function cellToString(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    // SheetJS builds dates in local time; read them back the same way to avoid an off-by-one day.
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2);
  return String(v).replace(/\s+/g, ' ').trim();
}

/** Reads the first sheet that has data into a grid of trimmed strings. */
export function readGrid(buffer: Buffer, fileName: string): string[][] {
  const isCsv = /\.(csv|txt)$/i.test(fileName);
  // For CSV, keep every value as text: SheetJS would otherwise guess dates the US way (MM/DD).
  const wb = isCsv
    ? XLSX.read(buffer.toString('utf8').replace(/^\uFEFF/, '') /* strip byte-order mark */, {
        type: 'string',
        raw: true,
      })
    : XLSX.read(buffer, { type: 'buffer', cellDates: true });
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: true,
      defval: '',
      blankrows: true,
    });
    // Blank rows are kept so row numbers match what the user sees in Excel.
    const grid = rows.map((r) => (r ?? []).map(cellToString));
    if (grid.some((r) => r.some((c) => c !== ''))) return grid.slice(0, MAX_ROWS + 50);
  }
  return [];
}

// ─────────────────────────────── Header & column detection ───────────────────────────────

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

const SYNONYMS = {
  date: [
    'txndate',
    'transactiondate',
    'trandate',
    'date',
    'postingdate',
    'transdate',
    'valuedate',
    'valuedt',
  ],
  description: [
    'narration',
    'description',
    'particulars',
    'transactionremarks',
    'remarks',
    'transactiondetails',
    'details',
    'transactiondescription',
  ],
  debit: [
    'withdrawalamt',
    'withdrawalamount',
    'withdrawalamountinr',
    'withdrawal',
    'withdrawals',
    'debit',
    'debitamount',
    'debits',
    'dr',
    'debitamt',
  ],
  credit: [
    'depositamt',
    'depositamount',
    'depositamountinr',
    'deposit',
    'deposits',
    'credit',
    'creditamount',
    'credits',
    'cr',
    'creditamt',
  ],
  amount: ['amount', 'transactionamount', 'amountinr', 'txnamount', 'amountrs'],
  type: ['drcr', 'crdr', 'type', 'debitcredit', 'transactiontype', 'dc'],
  balance: [
    'closingbalance',
    'balance',
    'balanceinr',
    'runningbalance',
    'availablebalance',
    'balanceamt',
  ],
  reference: [
    'chqrefno',
    'refnochequeno',
    'chequeno',
    'chequenumber',
    'chqno',
    'refno',
    'reference',
    'referenceno',
    'utr',
    'utrno',
    'transactionid',
    'chequerefno',
  ],
} as const;

type Field = keyof typeof SYNONYMS;

/** Finds the header for a field: exact synonym first (in preference order), then a prefix match. */
function findHeader(headers: string[], field: Field, taken: Set<string>): string | null {
  const normalized = headers.map((h) => ({ h, n: norm(h) })).filter((x) => x.n && !taken.has(x.h));
  for (const syn of SYNONYMS[field]) {
    const hit = normalized.find((x) => x.n === syn);
    if (hit) return hit.h;
  }
  for (const syn of SYNONYMS[field]) {
    if (syn.length < 4) continue; // "dr"/"cr" only as exact matches
    const hit = normalized.find((x) => x.n.startsWith(syn));
    if (hit) return hit.h;
  }
  return null;
}

/** The header row is the first row (within the top 40) that names a date, a description and an amount. */
export function detectHeaderRow(grid: string[][]): number | null {
  for (let i = 0; i < Math.min(grid.length, 40); i++) {
    const row = grid[i]!;
    const taken = new Set<string>();
    const has = (f: Field) => {
      const h = findHeader(row, f, taken);
      if (h) taken.add(h);
      return h !== null;
    };
    const date = has('date');
    const desc = has('description');
    const money = has('debit') || has('credit') || has('amount');
    if (date && desc && money) return i;
  }
  return null;
}

/** Proposes a column mapping from the header row. */
export function detectMapping(grid: string[][]): ColumnMapping | null {
  const idx = detectHeaderRow(grid);
  if (idx === null) return null;
  const headers = grid[idx]!;
  const taken = new Set<string>();
  const pick = (f: Field) => {
    const h = findHeader(headers, f, taken);
    if (h) taken.add(h);
    return h;
  };
  const dateColumn = pick('date')!;
  const descriptionColumn = pick('description')!;
  const debitColumn = pick('debit');
  const creditColumn = pick('credit');
  const amountColumn = debitColumn && creditColumn ? null : pick('amount');
  const typeColumn = amountColumn ? pick('type') : null;
  const balanceColumn = pick('balance');
  const referenceColumn = pick('reference');
  const amountMode: AmountMode =
    debitColumn && creditColumn ? 'DEBIT_CREDIT' : typeColumn ? 'AMOUNT_WITH_TYPE' : 'SIGNED';

  const colIndex = headers.indexOf(dateColumn);
  const samples = grid
    .slice(idx + 1, idx + 60)
    .map((r) => r[colIndex] ?? '')
    .filter(Boolean);

  return {
    headerRow: idx + 1,
    dateColumn,
    dateFormat: detectDateFormat(samples),
    descriptionColumn,
    amountMode,
    debitColumn: amountMode === 'DEBIT_CREDIT' ? debitColumn : null,
    creditColumn: amountMode === 'DEBIT_CREDIT' ? creditColumn : null,
    amountColumn:
      amountMode === 'DEBIT_CREDIT' ? null : (amountColumn ?? debitColumn ?? creditColumn),
    typeColumn,
    balanceColumn,
    referenceColumn,
  };
}

// ─────────────────────────────── Dates ───────────────────────────────

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const fullYear = (y: string) => {
  const n = Number(y);
  return y.length <= 2 ? 2000 + n : n;
};

function valid(y: number, m: number, d: number): ISODate | null {
  const iso = toISODate(y, m, d);
  return isISODate(iso) ? iso : null;
}

export function parseDate(value: string, format: DateFormat): ISODate | null {
  const v = value.trim();
  if (!v) return null;
  // Excel dates arrive already converted to YYYY-MM-DD; accept that in any format.
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));

  m = /^(\d{1,2})[\s\-/.]([A-Za-z]{3,9})[\s\-/.,]*(\d{2,4})/.exec(v);
  if (m) {
    const month = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1;
    return month ? valid(fullYear(m[3]!), month, Number(m[1])) : null;
  }

  m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\b/.exec(v);
  if (m) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), fullYear(m[3]!)];
    return format === 'MM/DD/YYYY' ? valid(y, a, b) : valid(y, b, a);
  }
  return null;
}

/** Indian banks use day-first dates; month-first is chosen only when a sample proves it. */
export function detectDateFormat(samples: string[]): DateFormat {
  let dayFirstImpossible = false;
  let sawNumeric = false;
  for (const s of samples) {
    const m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\b/.exec(s.trim());
    if (!m) continue;
    sawNumeric = true;
    if (Number(m[2]) > 12) dayFirstImpossible = true;
  }
  if (sawNumeric) return dayFirstImpossible ? 'MM/DD/YYYY' : 'DD/MM/YYYY';
  if (samples.some((s) => /^\d{1,2}[\s\-/.][A-Za-z]{3}/.test(s.trim()))) return 'DD-MMM-YYYY';
  return 'DD/MM/YYYY';
}

// ─────────────────────────────── Amounts ───────────────────────────────

/** Parses an amount cell. Returns a signed 2-decimal string, or null if empty / not a number. */
export function parseAmount(value: string): string | null {
  let v = value.trim();
  if (!v || v === '-' || v === '--') return null;
  let negative = false;
  if (/^\(.*\)$/.test(v)) {
    negative = true;
    v = v.slice(1, -1);
  }
  const suffix = /\b(dr|cr)\.?$/i.exec(v);
  if (suffix) {
    if (suffix[1]!.toLowerCase() === 'dr') negative = true;
    v = v.slice(0, suffix.index);
  }
  v = v.replace(/[₹,\s]|rs\.?|inr/gi, '');
  if (v.startsWith('-')) {
    negative = !negative;
    v = v.slice(1);
  } else if (v.startsWith('+')) {
    v = v.slice(1);
  }
  if (!/^\d+(\.\d+)?$/.test(v)) return null;
  const [int, frac = ''] = v.split('.');
  const fixed = `${BigInt(int!).toString()}.${(frac + '00').slice(0, 2)}`;
  // Round half-up on the 3rd decimal (banks normally give 2, this only guards odd exports).
  const third = Number(frac[2] ?? '0');
  const cents = BigInt(fixed.replace('.', '')) + (third >= 5 ? 1n : 0n);
  const s = cents.toString().padStart(3, '0');
  const out = `${s.slice(0, -2)}.${s.slice(-2)}`;
  return negative && cents !== 0n ? `-${out}` : out;
}

// ─────────────────────────────── Rows ───────────────────────────────

export function parseRows(grid: string[][], mapping: ColumnMapping): ParsedRow[] {
  const headerIdx = mapping.headerRow - 1;
  const headers = grid[headerIdx] ?? [];
  const col = (name: string | null) => (name ? headers.indexOf(name) : -1);
  const c = {
    date: col(mapping.dateColumn),
    desc: col(mapping.descriptionColumn),
    debit: col(mapping.debitColumn),
    credit: col(mapping.creditColumn),
    amount: col(mapping.amountColumn),
    type: col(mapping.typeColumn),
    balance: col(mapping.balanceColumn),
    reference: col(mapping.referenceColumn),
  };
  if (c.date < 0 || c.desc < 0)
    throw new Error('The date or description column was not found in the file');

  const at = (row: string[], i: number) => (i >= 0 ? (row[i] ?? '').trim() : '');
  const out: ParsedRow[] = [];

  for (let i = headerIdx + 1; i < grid.length && out.length < MAX_ROWS; i++) {
    const row = grid[i]!;
    const dateText = at(row, c.date);
    const desc = at(row, c.desc);
    const debit = parseAmount(at(row, c.debit));
    const credit = parseAmount(at(row, c.credit));
    const amountCell = parseAmount(at(row, c.amount));
    const hasMoney = debit !== null || credit !== null || amountCell !== null;

    // Continuation line of the previous narration.
    if (!dateText && !hasMoney && desc && out.length > 0) {
      const prev = out[out.length - 1]!;
      prev.description = `${prev.description} ${desc}`.trim();
      continue;
    }
    // Separator lines (*****), blank lines, and summary text without amounts.
    if (!hasMoney && !parseDate(dateText, mapping.dateFormat)) continue;

    const raw: Record<string, string> = {};
    headers.forEach((h, j) => {
      if (h) raw[h] = row[j] ?? '';
    });

    const parsed: ParsedRow = {
      rowNumber: i + 1,
      raw,
      txnDate: parseDate(dateText, mapping.dateFormat),
      description: desc,
      direction: null,
      amount: null,
      balance: parseAmount(at(row, c.balance)),
      reference: at(row, c.reference) || null,
      error: null,
    };

    let signed: string | null = null;
    if (mapping.amountMode === 'DEBIT_CREDIT') {
      const d = debit && Number(debit) !== 0 ? debit : null;
      const cr = credit && Number(credit) !== 0 ? credit : null;
      if (d && cr) parsed.error = 'Both withdrawal and deposit have a value';
      else if (d) signed = d.startsWith('-') ? d.slice(1) : `-${d}`;
      else if (cr) signed = cr;
    } else if (mapping.amountMode === 'AMOUNT_WITH_TYPE') {
      const t = at(row, c.type).toLowerCase();
      if (amountCell) {
        const abs = amountCell.replace('-', '');
        if (/^(dr|d|debit|withdrawal)/.test(t)) signed = `-${abs}`;
        else if (/^(cr|c|credit|deposit)/.test(t)) signed = abs;
        else parsed.error = `Unknown Dr/Cr value "${at(row, c.type)}"`;
      }
    } else {
      signed = amountCell;
    }

    if (!parsed.error) {
      if (!parsed.txnDate)
        parsed.error = dateText ? `Could not read the date "${dateText}"` : 'Date is missing';
      else if (signed === null || Number(signed) === 0) parsed.error = 'Amount is missing';
    }
    if (signed !== null && Number(signed) !== 0) {
      parsed.direction = signed.startsWith('-') ? 'OUT' : 'IN';
      parsed.amount = signed.replace('-', '');
    }
    out.push(parsed);
  }
  return out;
}

// ─────────────────────────────── Narration helpers ───────────────────────────────

export const normalizeDescription = (d: string) => d.toUpperCase().replace(/\s+/g, ' ').trim();

/**
 * Identity of a statement line, used to skip lines already imported. Identical lines in one file
 * (two equal UPI payments on the same day) get an occurrence number so both are kept.
 */
export function dedupeHash(
  accountId: number,
  row: {
    txnDate: string;
    direction: string;
    amount: string;
    description: string;
    reference: string | null;
  },
  occurrence: number,
): string {
  const key = [
    accountId,
    row.txnDate,
    row.direction,
    row.amount,
    normalizeDescription(row.description),
    (row.reference ?? '').trim().toUpperCase(),
    occurrence,
  ].join('|');
  return createHash('sha256').update(key).digest('hex');
}

/** Payment mode from the narration; matters for 44AD (cash vs digital) and cash-limit rules. */
export function paymentModeFrom(description: string): PaymentMode | null {
  const d = description.toUpperCase();
  if (/\bUPI\b|UPI\//.test(d)) return 'UPI';
  if (/\bNEFT\b/.test(d)) return 'NEFT';
  if (/\bIMPS\b/.test(d)) return 'IMPS';
  if (/\bRTGS\b/.test(d)) return 'RTGS';
  if (/\b(NACH|ACH|ECS|SI|AUTOPAY|AUTO DEBIT|MANDATE)\b/.test(d)) return 'AUTO_DEBIT';
  if (/\b(ATM|ATW|NWD|CASH WDL|CASH WITHDRAWAL|CASH DEP|CASH DEPOSIT|BY CASH)\b/.test(d))
    return 'CASH';
  if (/\b(POS|ECOM|CARD)\b/.test(d)) return 'CARD';
  if (/\b(CHQ|CHEQUE|CLG|CLEARING)\b/.test(d)) return 'CHEQUE';
  return null;
}

/**
 * Best-effort payee/payer from the narration, e.g.
 *   "UPI/DR/412345678901/SWIGGY LIMITED/YESB/swiggy@yesbank/Payment" -> "SWIGGY LIMITED"
 *   "NEFT CR-HDFC0000001-ABC PRIVATE LIMITED-SALARY APR"            -> "ABC PRIVATE LIMITED"
 */
export function counterpartyFrom(description: string): string | null {
  const d = description.trim();
  const parts = d
    .split(/[/-]/)
    .map((p) => p.trim())
    .filter(Boolean);
  const looksLikeName = (p: string) =>
    /[A-Za-z]{3,}/.test(p) &&
    !/^(UPI|DR|CR|NEFT|IMPS|RTGS|P2A|P2M|PAYMENT|TRANSFER|NA|IN|OUT|TO|FROM|BY|MOB|REF)$/i.test(
      p,
    ) &&
    !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(p) && // IFSC
    !/@/.test(p) && // VPA
    !/^[A-Z]{4}$/i.test(p); // bank short codes (YESB, HDFC, ICIC)
  if (/^(UPI|NEFT|IMPS|RTGS)\b/i.test(d)) {
    const name = parts.slice(1).find(looksLikeName);
    return name ? name.slice(0, 150) : null;
  }
  return null;
}

/** A stable merchant key for "remember this" rules: the counterparty, or the narration's words. */
export function merchantKey(description: string): string {
  const cp = counterpartyFrom(description);
  if (cp) return normalizeDescription(cp).slice(0, 60);
  const words = normalizeDescription(description)
    .replace(/[^A-Z ]/g, ' ')
    .split(' ')
    .filter(
      (w) =>
        w.length >= 3 &&
        !/^X+$/.test(w) && // masked card/account digits
        !['UPI', 'NEFT', 'IMPS', 'RTGS', 'POS', 'ECOM', 'TXN', 'REF', 'PVT', 'LTD'].includes(w),
    );
  return words.slice(0, 3).join(' ').slice(0, 60) || normalizeDescription(description).slice(0, 60);
}
