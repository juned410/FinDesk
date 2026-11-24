// Ledger posting service: the only code that writes JournalEntry / JournalLine rows.
// Every function takes a transaction client so callers can post the journal and the business
// record that caused it (Txn, LoanPayment, ...) atomically.
import type { Prisma } from '@prisma/client';
import { D } from '@findesk/finance-engine';
import { isISODate, type ISODate, type JournalSource } from '@findesk/shared';
import { writeAudit } from '../lib/audit';
import { conflict, notFound } from '../lib/errors';
import { DEFAULT_CATEGORIES, DEFAULT_LEDGER_ACCOUNTS, SYSTEM_CODES } from './defaults';
import {
  assertBalanced,
  ledgerError,
  reversalLines,
  type DraftLine,
  type ScopeBridge,
} from './journal';

type Db = Prisma.TransactionClient;

export const LOCK_SETTING_KEY = 'ledger.lockedThrough';

/** A calendar date stored in a @db.Date column. */
export function dateFromISO(value: ISODate): Date {
  if (!isISODate(value)) throw ledgerError(`Invalid date "${value}" (expected YYYY-MM-DD)`);
  return new Date(`${value}T00:00:00.000Z`);
}

export function isoFromDate(value: Date): ISODate {
  return value.toISOString().slice(0, 10);
}

// ─────────────────────────────── Period lock ───────────────────────────────

/** Entries dated on or before this date cannot be posted or reversed (e.g. after filing). */
export async function getLockedThrough(db: Db, userId: number): Promise<ISODate | null> {
  const row = await db.appSetting.findUnique({
    where: { userId_key: { userId, key: LOCK_SETTING_KEY } },
  });
  return row && isISODate(row.value) ? row.value : null;
}

export async function setLockedThrough(
  db: Db,
  userId: number,
  date: ISODate | null,
): Promise<void> {
  const before = await getLockedThrough(db, userId);
  if (date === null) {
    await db.appSetting.deleteMany({ where: { userId, key: LOCK_SETTING_KEY } });
  } else {
    dateFromISO(date);
    await db.appSetting.upsert({
      where: { userId_key: { userId, key: LOCK_SETTING_KEY } },
      create: { userId, key: LOCK_SETTING_KEY, value: date },
      update: { value: date },
    });
  }
  await writeAudit(db, {
    userId,
    action: 'UPDATE',
    entity: 'PeriodLock',
    before: { lockedThrough: before },
    after: { lockedThrough: date },
  });
}

function assertOpenPeriod(entryDate: ISODate, lockedThrough: ISODate | null): void {
  // ISO dates compare correctly as strings.
  if (lockedThrough && entryDate <= lockedThrough) {
    throw conflict(`The books are locked up to ${lockedThrough}. Use a later date.`, {
      code: 'PERIOD_LOCKED',
      lockedThrough,
    });
  }
}

// ─────────────────────────────── Posting ───────────────────────────────

export interface PostEntryInput {
  userId: number;
  entryDate: ISODate;
  narration: string;
  source: JournalSource;
  sourceId?: string | null;
  lines: readonly DraftLine[];
  ip?: string | null;
}

/** Validates and writes one balanced journal entry. Returns the new entry id. */
export async function postEntry(db: Db, input: PostEntryInput): Promise<number> {
  assertBalanced(input.lines);
  const entryDate = dateFromISO(input.entryDate);
  assertOpenPeriod(input.entryDate, await getLockedThrough(db, input.userId));

  const narration = input.narration.trim();
  if (!narration) throw ledgerError('Narration is required');

  const ids = [...new Set(input.lines.map((l) => l.ledgerAccountId))];
  const accounts = await db.ledgerAccount.findMany({
    where: { id: { in: ids }, userId: input.userId },
    select: { id: true, isActive: true },
  });
  if (accounts.length !== ids.length) throw ledgerError('One or more ledger accounts do not exist');
  if (accounts.some((a) => !a.isActive))
    throw ledgerError('One or more ledger accounts are closed');

  const entry = await db.journalEntry.create({
    data: {
      userId: input.userId,
      entryDate,
      narration: narration.slice(0, 500),
      source: input.source,
      sourceId: input.sourceId ?? null,
      status: 'POSTED',
      lines: {
        create: input.lines.map((l) => ({
          ledgerAccountId: l.ledgerAccountId,
          debit: l.debit.toFixed(2),
          credit: l.credit.toFixed(2),
          scope: l.scope,
          categoryId: l.categoryId ?? null,
          memo: l.memo ?? null,
        })),
      },
    },
    select: { id: true },
  });

  await writeAudit(db, {
    userId: input.userId,
    action: 'CREATE',
    entity: 'JournalEntry',
    entityId: entry.id,
    after: { entryDate: input.entryDate, source: input.source, sourceId: input.sourceId ?? null },
    ip: input.ip,
  });
  return entry.id;
}

export interface ReverseEntryInput {
  userId: number;
  entryId: number;
  reason: string;
  /** Today's date; used when the original entry's period is locked. */
  today: ISODate;
  ip?: string | null;
}

/**
 * Cancels a posted entry by posting its mirror image. Nothing is deleted.
 * The reversal is dated like the original, unless that period is locked - then it is dated today.
 */
export async function reverseEntry(db: Db, input: ReverseEntryInput): Promise<number> {
  const original = await db.journalEntry.findFirst({
    where: { id: input.entryId, userId: input.userId },
    include: { lines: true },
  });
  if (!original) throw notFound('Journal entry not found');
  if (original.status !== 'POSTED') throw conflict('This entry has already been reversed');
  if (original.source === 'REVERSAL') throw conflict('A reversal cannot itself be reversed');

  const lockedThrough = await getLockedThrough(db, input.userId);
  const originalDate = isoFromDate(original.entryDate);
  const reversalDate = lockedThrough && originalDate <= lockedThrough ? input.today : originalDate;
  assertOpenPeriod(reversalDate, lockedThrough);

  const lines = reversalLines(
    original.lines.map((l) => ({
      ledgerAccountId: l.ledgerAccountId,
      debit: new D(l.debit.toString()),
      credit: new D(l.credit.toString()),
      scope: l.scope as DraftLine['scope'],
      categoryId: l.categoryId,
      memo: l.memo,
    })),
  );

  // Claim the original first, guarded on status, so two concurrent reversals cannot both win.
  const claimed = await db.journalEntry.updateMany({
    where: { id: original.id, status: 'POSTED' },
    data: { status: 'REVERSED' },
  });
  if (claimed.count !== 1) throw conflict('This entry has already been reversed');

  const reason = input.reason.trim() || 'Reversed';
  const reversal = await db.journalEntry.create({
    data: {
      userId: input.userId,
      entryDate: dateFromISO(reversalDate),
      narration: `Reversal of #${original.id}: ${reason}`.slice(0, 500),
      source: 'REVERSAL',
      sourceId: String(original.id),
      status: 'POSTED',
      reversalOfId: original.id,
      lines: {
        create: lines.map((l) => ({
          ledgerAccountId: l.ledgerAccountId,
          debit: l.debit.toFixed(2),
          credit: l.credit.toFixed(2),
          scope: l.scope,
          categoryId: l.categoryId ?? null,
          memo: l.memo ?? null,
        })),
      },
    },
    select: { id: true },
  });

  await writeAudit(db, {
    userId: input.userId,
    action: 'REVERSE',
    entity: 'JournalEntry',
    entityId: original.id,
    before: { status: 'POSTED' },
    after: { status: 'REVERSED', reversalEntryId: reversal.id, reason },
    ip: input.ip,
  });
  return reversal.id;
}

// ─────────────────────────────── Defaults & system accounts ───────────────────────────────

/**
 * Creates the default chart of accounts and categories for a user. Safe to run again:
 * existing codes and categories are left untouched, missing ones are added.
 */
export async function seedUserDefaults(
  db: Db,
  userId: number,
): Promise<{ accounts: number; categories: number }> {
  const existing = await db.ledgerAccount.findMany({
    where: { userId },
    select: { id: true, code: true },
  });
  const idByCode = new Map(existing.map((a) => [a.code, a.id]));
  let accounts = 0;

  // Parents are listed before children in DEFAULT_LEDGER_ACCOUNTS.
  for (const def of DEFAULT_LEDGER_ACCOUNTS) {
    if (idByCode.has(def.code)) continue;
    const parentId = def.parentCode ? idByCode.get(def.parentCode) : undefined;
    if (def.parentCode && parentId === undefined)
      throw new Error(`Seed order: ${def.code} before its parent`);
    const created = await db.ledgerAccount.create({
      data: {
        userId,
        code: def.code,
        name: def.name,
        type: def.type,
        scope: def.scope,
        parentId: parentId ?? null,
        isSystem: true,
      },
      select: { id: true },
    });
    idByCode.set(def.code, created.id);
    accounts++;
  }

  const existingCats = await db.category.findMany({
    where: { userId, parentId: null },
    select: { name: true, kind: true },
  });
  const catKeys = new Set(existingCats.map((c) => `${c.kind}:${c.name}`));
  let categories = 0;
  for (const def of DEFAULT_CATEGORIES) {
    if (catKeys.has(`${def.kind}:${def.name}`)) continue;
    const ledgerAccountId = idByCode.get(def.ledgerCode);
    if (ledgerAccountId === undefined)
      throw new Error(`Category ${def.name}: unknown ledger code ${def.ledgerCode}`);
    await db.category.create({
      data: {
        userId,
        name: def.name,
        kind: def.kind,
        scope: def.scope,
        ledgerAccountId,
        isSystem: def.isSystem ?? false,
      },
    });
    categories++;
  }
  return { accounts, categories };
}

export interface SystemRefs {
  bridge: ScopeBridge;
  openingEquity: { personalLedgerId: number; businessLedgerId: number };
  groups: { bank: number; cash: number; wallet: number; creditCard: number; loan: number };
  loanInterest: { ledgerAccountId: number; categoryId: number };
  charges: { ledgerAccountId: number; categoryId: number };
  adjustment: { ledgerAccountId: number; categoryId: number };
}

/** Looks up the system ledger accounts and categories that automatic postings use. */
export async function loadSystemRefs(db: Db, userId: number): Promise<SystemRefs> {
  const codes = Object.values(SYSTEM_CODES);
  const rows = await db.ledgerAccount.findMany({
    where: { userId, code: { in: codes } },
    select: { id: true, code: true },
  });
  const byCode = new Map(rows.map((r) => [r.code, r.id]));
  const id = (code: string): number => {
    const v = byCode.get(code);
    if (v === undefined)
      throw new Error(`System ledger account ${code} is missing; run seedUserDefaults`);
    return v;
  };

  const systemCats = await db.category.findMany({
    where: {
      userId,
      isSystem: true,
      ledgerAccountId: {
        in: [
          id(SYSTEM_CODES.LOAN_INTEREST),
          id(SYSTEM_CODES.BANK_CHARGES),
          id(SYSTEM_CODES.BALANCE_ADJUSTMENT),
        ],
      },
    },
    select: { id: true, ledgerAccountId: true },
  });
  const categoryFor = (code: string) => {
    const ledgerAccountId = id(code);
    const cat = systemCats.find((c) => c.ledgerAccountId === ledgerAccountId);
    if (!cat)
      throw new Error(`System category for ledger ${code} is missing; run seedUserDefaults`);
    return { ledgerAccountId, categoryId: cat.id };
  };

  return {
    bridge: {
      personalLedgerId: id(SYSTEM_CODES.PROPRIETOR_INVESTMENT),
      businessLedgerId: id(SYSTEM_CODES.OWNER_CAPITAL),
    },
    openingEquity: {
      personalLedgerId: id(SYSTEM_CODES.OPENING_BALANCE_PERSONAL),
      businessLedgerId: id(SYSTEM_CODES.OPENING_BALANCE_BUSINESS),
    },
    groups: {
      bank: id(SYSTEM_CODES.BANK_GROUP),
      cash: id(SYSTEM_CODES.CASH_GROUP),
      wallet: id(SYSTEM_CODES.WALLET_GROUP),
      creditCard: id(SYSTEM_CODES.CREDIT_CARD_GROUP),
      loan: id(SYSTEM_CODES.LOAN_GROUP),
    },
    loanInterest: categoryFor(SYSTEM_CODES.LOAN_INTEREST),
    charges: categoryFor(SYSTEM_CODES.BANK_CHARGES),
    adjustment: categoryFor(SYSTEM_CODES.BALANCE_ADJUSTMENT),
  };
}
