import { D } from '@findesk/finance-engine';
import { CATEGORY_KINDS, LEDGER_ACCOUNT_TYPES } from '@findesk/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_LEDGER_ACCOUNTS, SYSTEM_CODES } from '../src/ledger/defaults';
import {
  assertBalanced,
  categorisedLines,
  loanDisbursementLines,
  loanOpeningLines,
  loanPaymentLines,
  netByScope,
  openingBalanceLines,
  reversalLines,
  totals,
  transferLines,
  type DraftLine,
} from '../src/ledger/journal';
import { postEntry, reverseEntry, seedUserDefaults, setLockedThrough } from '../src/ledger/posting';

// Ledger account ids used in the pure tests
const BANK_P = { ledgerAccountId: 11, scope: 'PERSONAL' as const };
const BANK_B = { ledgerAccountId: 12, scope: 'BUSINESS' as const };
const CASH_P = { ledgerAccountId: 13, scope: 'PERSONAL' as const };
const CARD_P = { ledgerAccountId: 21, scope: 'PERSONAL' as const };
const HOME_LOAN = { ledgerAccountId: 22, scope: 'PERSONAL' as const };
const BIZ_LOAN = { ledgerAccountId: 23, scope: 'BUSINESS' as const };
const bridge = { personalLedgerId: 15, businessLedgerId: 32 };
const openingEquity = { personalLedgerId: 31, businessLedgerId: 311 };
const FUEL = 53;
const SALARY = 41;
const INTEREST = { ledgerAccountId: 581, categoryId: 9001 };
const CHARGES = { ledgerAccountId: 582, categoryId: 9002 };

/** Compact, readable view of lines: "Dr 53 500.00 BUSINESS" */
const view = (lines: DraftLine[]) =>
  lines.map((l) =>
    l.debit.gt(0)
      ? `Dr ${l.ledgerAccountId} ${l.debit.toFixed(2)} ${l.scope}`
      : `Cr ${l.ledgerAccountId} ${l.credit.toFixed(2)} ${l.scope}`,
  );

const expectScopesBalanced = (lines: DraftLine[]) => {
  const net = netByScope(lines);
  expect(net.PERSONAL.toFixed(2)).toBe('0.00');
  expect(net.BUSINESS.toFixed(2)).toBe('0.00');
};

describe('assertBalanced', () => {
  const line = (id: number, debit: string, credit: string): DraftLine => ({
    ledgerAccountId: id,
    debit: new D(debit),
    credit: new D(credit),
    scope: 'PERSONAL',
  });

  it('accepts a balanced entry', () => {
    expect(() => assertBalanced([line(1, '100.50', '0'), line(2, '0', '100.50')])).not.toThrow();
  });

  it('rejects unbalanced, one-line, two-sided, negative and sub-paisa entries', () => {
    expect(() => assertBalanced([line(1, '100', '0'), line(2, '0', '99.99')])).toThrow(
      /do not match/,
    );
    expect(() => assertBalanced([line(1, '0', '0')])).toThrow(/at least two/);
    expect(() => assertBalanced([line(1, '10', '10'), line(2, '0', '0')])).toThrow(
      /either a debit or a credit/,
    );
    expect(() => assertBalanced([line(1, '-10', '0'), line(2, '0', '-10')])).toThrow(/negative/);
    expect(() => assertBalanced([line(1, '10.005', '0'), line(2, '0', '10.005')])).toThrow(
      /2 decimal/,
    );
  });
});

describe('categorisedLines', () => {
  it('posts a personal expense: Dr expense / Cr bank', () => {
    const lines = categorisedLines({
      direction: 'OUT',
      money: BANK_P,
      parts: [{ ledgerAccountId: FUEL, categoryId: 1, scope: 'PERSONAL', amount: '500' }],
      bridge,
    });
    expect(view(lines)).toEqual(['Dr 53 500.00 PERSONAL', 'Cr 11 500.00 PERSONAL']);
    expect(lines[0]?.categoryId).toBe(1);
  });

  it('posts income: Dr bank / Cr income', () => {
    const lines = categorisedLines({
      direction: 'IN',
      money: BANK_P,
      parts: [{ ledgerAccountId: SALARY, categoryId: 2, scope: 'PERSONAL', amount: '85000' }],
      bridge,
    });
    expect(view(lines)).toEqual(['Cr 41 85000.00 PERSONAL', 'Dr 11 85000.00 PERSONAL']);
  });

  it('bridges a business expense paid from a personal account so each scope balances', () => {
    const lines = categorisedLines({
      direction: 'OUT',
      money: BANK_P,
      parts: [{ ledgerAccountId: FUEL, categoryId: 1, scope: 'BUSINESS', amount: '500' }],
      bridge,
    });
    expect(view(lines)).toEqual([
      'Dr 53 500.00 BUSINESS',
      'Cr 11 500.00 PERSONAL',
      'Dr 15 500.00 PERSONAL', // investment in business goes up
      'Cr 32 500.00 BUSINESS', // owner's capital goes up
    ]);
    expectScopesBalanced(lines);
  });

  it('bridges personal spending from the business account as drawings', () => {
    const lines = categorisedLines({
      direction: 'OUT',
      money: BANK_B,
      parts: [{ ledgerAccountId: 51, categoryId: 3, scope: 'PERSONAL', amount: '2000' }],
      bridge,
    });
    expect(view(lines)).toContain('Cr 15 2000.00 PERSONAL');
    expect(view(lines)).toContain('Dr 32 2000.00 BUSINESS');
    expectScopesBalanced(lines);
  });

  it('posts a split fuel bill partly personal, partly business', () => {
    const lines = categorisedLines({
      direction: 'OUT',
      money: CARD_P,
      parts: [
        { ledgerAccountId: FUEL, categoryId: 1, scope: 'PERSONAL', amount: '1200.40' },
        { ledgerAccountId: FUEL, categoryId: 1, scope: 'BUSINESS', amount: '800.10' },
      ],
      bridge,
    });
    const t = totals(lines);
    expect(t.debit.toFixed(2)).toBe(t.credit.toFixed(2));
    expect(view(lines)).toContain('Cr 21 2000.50 PERSONAL');
    expect(view(lines)).toContain('Dr 53 800.10 BUSINESS');
    expectScopesBalanced(lines);
  });

  it('rejects missing categories and bad amounts', () => {
    expect(() => categorisedLines({ direction: 'OUT', money: BANK_P, parts: [], bridge })).toThrow(
      /category/,
    );
    const bad = (amount: string) =>
      categorisedLines({
        direction: 'OUT',
        money: BANK_P,
        parts: [{ ledgerAccountId: FUEL, categoryId: 1, scope: 'PERSONAL', amount }],
        bridge,
      });
    expect(() => bad('0')).toThrow(/greater than zero/);
    expect(() => bad('-5')).toThrow(/greater than zero/);
    expect(() => bad('1.234')).toThrow(/2 decimal/);
    expect(() => bad('abc')).toThrow(/not a valid amount/);
  });
});

describe('transferLines', () => {
  it('moves money between own accounts', () => {
    const lines = transferLines({ from: BANK_P, to: CASH_P, amount: '5000', bridge });
    expect(view(lines)).toEqual(['Dr 13 5000.00 PERSONAL', 'Cr 11 5000.00 PERSONAL']);
  });

  it('paying a credit-card bill reduces the card liability', () => {
    const lines = transferLines({ from: BANK_P, to: CARD_P, amount: '12000', bridge });
    expect(view(lines)).toEqual(['Dr 21 12000.00 PERSONAL', 'Cr 11 12000.00 PERSONAL']);
  });

  it('bridges personal → business transfers as capital introduced', () => {
    const lines = transferLines({ from: BANK_P, to: BANK_B, amount: '25000', bridge });
    expectScopesBalanced(lines);
    expect(view(lines)).toContain('Cr 32 25000.00 BUSINESS');
  });

  it('rejects transfers to the same account', () => {
    expect(() => transferLines({ from: BANK_P, to: BANK_P, amount: '1', bridge })).toThrow(
      /different/,
    );
  });
});

describe('openingBalanceLines', () => {
  it('bank balance: Dr bank / Cr opening equity of the same scope', () => {
    expect(
      view(
        openingBalanceLines({ account: BANK_P, nature: 'ASSET', amount: '42000', openingEquity }),
      ),
    ).toEqual(['Dr 11 42000.00 PERSONAL', 'Cr 31 42000.00 PERSONAL']);
    expect(
      view(
        openingBalanceLines({ account: BANK_B, nature: 'ASSET', amount: '1000', openingEquity }),
      ),
    ).toEqual(['Dr 12 1000.00 BUSINESS', 'Cr 311 1000.00 BUSINESS']);
  });

  it('overdraft and credit-card dues are credit balances', () => {
    expect(
      view(
        openingBalanceLines({ account: BANK_P, nature: 'ASSET', amount: '-3000', openingEquity }),
      ),
    ).toEqual(['Cr 11 3000.00 PERSONAL', 'Dr 31 3000.00 PERSONAL']);
    expect(
      view(
        openingBalanceLines({
          account: CARD_P,
          nature: 'LIABILITY',
          amount: '8000',
          openingEquity,
        }),
      ),
    ).toEqual(['Cr 21 8000.00 PERSONAL', 'Dr 31 8000.00 PERSONAL']);
  });

  it('zero opening balance posts nothing', () => {
    expect(
      openingBalanceLines({ account: BANK_P, nature: 'ASSET', amount: '0', openingEquity }),
    ).toEqual([]);
  });
});

describe('loan postings', () => {
  it('a loan disbursement is a liability, never income', () => {
    const lines = loanDisbursementLines({
      loan: HOME_LOAN,
      receivedIn: BANK_P,
      amount: '1000000',
      bridge,
    });
    expect(view(lines)).toEqual(['Dr 11 1000000.00 PERSONAL', 'Cr 22 1000000.00 PERSONAL']);
  });

  it('splits an EMI into principal and interest', () => {
    // ₹8,678.23 EMI on ₹10L @ 8.5%: first month interest ₹7,083.33, principal ₹1,594.90
    const lines = loanPaymentLines({
      loan: HOME_LOAN,
      paidFrom: BANK_P,
      principal: '1594.90',
      interest: '7083.33',
      interestAccount: INTEREST,
      chargesAccount: CHARGES,
      bridge,
    });
    expect(view(lines)).toEqual([
      'Dr 22 1594.90 PERSONAL',
      'Dr 581 7083.33 PERSONAL',
      'Cr 11 8678.23 PERSONAL',
    ]);
    expect(lines[1]?.categoryId).toBe(INTEREST.categoryId);
  });

  it('business loan interest stays a business expense when paid from a personal account', () => {
    const lines = loanPaymentLines({
      loan: BIZ_LOAN,
      paidFrom: BANK_P,
      principal: '4000',
      interest: '1000',
      charges: '59',
      interestAccount: INTEREST,
      chargesAccount: CHARGES,
      bridge,
    });
    expect(view(lines)).toContain('Dr 581 1000.00 BUSINESS');
    expect(view(lines)).toContain('Dr 582 59.00 BUSINESS');
    expect(view(lines)).toContain('Cr 11 5059.00 PERSONAL');
    expectScopesBalanced(lines);
  });

  it('rejects empty or negative payments', () => {
    const pay = (principal: string, interest: string) =>
      loanPaymentLines({
        loan: HOME_LOAN,
        paidFrom: BANK_P,
        principal,
        interest,
        interestAccount: INTEREST,
        chargesAccount: CHARGES,
        bridge,
      });
    expect(() => pay('0', '0')).toThrow(/greater than zero/);
    expect(() => pay('-1', '10')).toThrow(/negative/);
  });

  it('existing loan outstanding is opened against opening equity', () => {
    const lines = loanOpeningLines({ loan: HOME_LOAN, outstanding: '754321.10', openingEquity });
    expect(view(lines)).toEqual(['Cr 22 754321.10 PERSONAL', 'Dr 31 754321.10 PERSONAL']);
  });
});

describe('reversalLines', () => {
  it('mirrors every line and nets the original to zero', () => {
    const original = categorisedLines({
      direction: 'OUT',
      money: BANK_P,
      parts: [{ ledgerAccountId: FUEL, categoryId: 1, scope: 'BUSINESS', amount: '500' }],
      bridge,
    });
    const reversed = reversalLines(original);
    const byAccount = new Map<string, InstanceType<typeof D>>();
    for (const l of [...original, ...reversed]) {
      const key = `${l.ledgerAccountId}:${l.scope}`;
      byAccount.set(key, (byAccount.get(key) ?? new D(0)).plus(l.debit).minus(l.credit));
    }
    for (const v of byAccount.values()) expect(v.isZero()).toBe(true);
  });
});

describe('default chart of accounts', () => {
  const codes = DEFAULT_LEDGER_ACCOUNTS.map((a) => a.code);

  it('has unique codes, valid types, and parents listed before children', () => {
    expect(new Set(codes).size).toBe(codes.length);
    DEFAULT_LEDGER_ACCOUNTS.forEach((a, i) => {
      expect(LEDGER_ACCOUNT_TYPES).toContain(a.type);
      if (a.parentCode) {
        const parentIndex = codes.indexOf(a.parentCode);
        expect(parentIndex, `${a.code} parent`).toBeGreaterThanOrEqual(0);
        expect(parentIndex, `${a.code} parent order`).toBeLessThan(i);
        expect(DEFAULT_LEDGER_ACCOUNTS[parentIndex]?.type).toBe(a.type);
      }
    });
  });

  it('includes every system account', () => {
    for (const code of Object.values(SYSTEM_CODES)) expect(codes).toContain(code);
  });

  it('maps every category to an income/expense account of the matching type', () => {
    const names = new Set<string>();
    for (const c of DEFAULT_CATEGORIES) {
      expect(CATEGORY_KINDS).toContain(c.kind);
      const account = DEFAULT_LEDGER_ACCOUNTS.find((a) => a.code === c.ledgerCode);
      expect(account, c.name).toBeDefined();
      expect(account?.type).toBe(c.kind);
      const key = `${c.kind}:${c.name}`;
      expect(names.has(key), key).toBe(false);
      names.add(key);
    }
  });

  it('has a system category for each automatic posting', () => {
    for (const code of [
      SYSTEM_CODES.LOAN_INTEREST,
      SYSTEM_CODES.BANK_CHARGES,
      SYSTEM_CODES.BALANCE_ADJUSTMENT,
    ]) {
      expect(DEFAULT_CATEGORIES.some((c) => c.ledgerCode === code && c.isSystem)).toBe(true);
    }
  });
});

// ─────────────── Posting service against a small in-memory fake of the Prisma client ───────────────

interface Row {
  [k: string]: unknown;
}

function fakeDb() {
  let seq = 1;
  const t = {
    ledgerAccount: [] as Row[],
    category: [] as Row[],
    journalEntry: [] as Row[],
    journalLine: [] as Row[],
    appSetting: [] as Row[],
    auditLog: [] as Row[],
  };
  const matches = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && 'in' in (v as Row))
        return (v as { in: unknown[] }).in.includes(row[k]);
      return row[k] === v;
    });
  const pick = (row: Row, select?: Row) =>
    select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row;

  const db = {
    _t: t,
    ledgerAccount: {
      findMany: async ({ where, select }: { where: Row; select?: Row }) =>
        t.ledgerAccount.filter((r) => matches(r, where)).map((r) => pick(r, select)),
      create: async ({ data, select }: { data: Row; select?: Row }) => {
        const row = { id: seq++, isActive: true, ...data };
        t.ledgerAccount.push(row);
        return pick(row, select);
      },
    },
    category: {
      findMany: async ({ where, select }: { where: Row; select?: Row }) =>
        t.category.filter((r) => matches(r, where)).map((r) => pick(r, select)),
      create: async ({ data }: { data: Row }) => {
        const row = { id: seq++, parentId: null, ...data };
        t.category.push(row);
        return row;
      },
    },
    appSetting: {
      findUnique: async ({ where }: { where: { userId_key: Row } }) =>
        t.appSetting.find((r) => matches(r, where.userId_key)) ?? null,
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { userId_key: Row };
        create: Row;
        update: Row;
      }) => {
        const row = t.appSetting.find((r) => matches(r, where.userId_key));
        if (row) Object.assign(row, update);
        else t.appSetting.push({ ...create });
      },
      deleteMany: async ({ where }: { where: Row }) => {
        t.appSetting = t.appSetting.filter((r) => !matches(r, where));
      },
    },
    journalEntry: {
      create: async ({ data }: { data: Row & { lines: { create: Row[] } } }) => {
        const { lines, ...entry } = data;
        const row = { id: seq++, ...entry };
        t.journalEntry.push(row);
        for (const l of lines.create) t.journalLine.push({ id: seq++, entryId: row.id, ...l });
        return { id: row.id };
      },
      findFirst: async ({ where }: { where: Row }) => {
        const row = t.journalEntry.find((r) => matches(r, where));
        if (!row) return null;
        const lines = t.journalLine
          .filter((l) => l.entryId === row.id)
          .map((l) => ({
            ...l,
            debit: new D(l.debit as string),
            credit: new D(l.credit as string),
          }));
        return { ...row, lines };
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const rows = t.journalEntry.filter((r) => matches(r, where));
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      },
    },
    auditLog: {
      create: async ({ data }: { data: Row }) => {
        t.auditLog.push(data);
      },
    },
  };
  return db;
}

type FakeDb = ReturnType<typeof fakeDb>;
// The fake implements only what the posting service uses.
const asDb = (db: FakeDb) => db as unknown as Parameters<typeof postEntry>[0];

describe('posting service', () => {
  async function setup() {
    const db = fakeDb();
    await seedUserDefaults(asDb(db), 1);
    const code = (c: string) => db._t.ledgerAccount.find((a) => a.code === c)!.id as number;
    const lines = (): DraftLine[] => [
      { ledgerAccountId: code('5300'), debit: new D('500'), credit: new D(0), scope: 'PERSONAL' },
      { ledgerAccountId: code('1200'), debit: new D(0), credit: new D('500'), scope: 'PERSONAL' },
    ];
    return { db, code, lines };
  }

  it('seeds defaults once and is idempotent', async () => {
    const { db } = await setup();
    expect(db._t.ledgerAccount).toHaveLength(DEFAULT_LEDGER_ACCOUNTS.length);
    expect(db._t.category).toHaveLength(DEFAULT_CATEGORIES.length);
    const again = await seedUserDefaults(asDb(db), 1);
    expect(again).toEqual({ accounts: 0, categories: 0 });
  });

  it('posts a balanced entry with lines and an audit record', async () => {
    const { db, lines } = await setup();
    const id = await postEntry(asDb(db), {
      userId: 1,
      entryDate: '2026-04-15',
      narration: 'Petrol',
      source: 'TXN',
      lines: lines(),
    });
    expect(db._t.journalLine.filter((l) => l.entryId === id)).toHaveLength(2);
    expect(db._t.journalLine[0]).toMatchObject({ debit: '500.00', credit: '0.00' });
    expect(db._t.auditLog.at(-1)).toMatchObject({ action: 'CREATE', entity: 'JournalEntry' });
  });

  it("rejects another user's ledger accounts", async () => {
    const { db, lines } = await setup();
    await expect(
      postEntry(asDb(db), {
        userId: 2,
        entryDate: '2026-04-15',
        narration: 'x',
        source: 'TXN',
        lines: lines(),
      }),
    ).rejects.toThrow(/do not exist/);
  });

  it('blocks posting into a locked period', async () => {
    const { db, lines } = await setup();
    await setLockedThrough(asDb(db), 1, '2026-03-31');
    await expect(
      postEntry(asDb(db), {
        userId: 1,
        entryDate: '2026-03-31',
        narration: 'x',
        source: 'TXN',
        lines: lines(),
      }),
    ).rejects.toThrow(/locked up to 2026-03-31/);
    await expect(
      postEntry(asDb(db), {
        userId: 1,
        entryDate: '2026-04-01',
        narration: 'x',
        source: 'TXN',
        lines: lines(),
      }),
    ).resolves.toBeTypeOf('number');
  });

  it('reverses an entry once, on its own date, and never deletes anything', async () => {
    const { db, lines } = await setup();
    const id = await postEntry(asDb(db), {
      userId: 1,
      entryDate: '2026-04-15',
      narration: 'Petrol',
      source: 'TXN',
      lines: lines(),
    });
    const revId = await reverseEntry(asDb(db), {
      userId: 1,
      entryId: id,
      reason: 'Wrong amount',
      today: '2026-05-02',
    });
    const original = db._t.journalEntry.find((e) => e.id === id)!;
    const reversal = db._t.journalEntry.find((e) => e.id === revId)!;
    expect(original.status).toBe('REVERSED');
    expect(reversal).toMatchObject({ source: 'REVERSAL', reversalOfId: id, status: 'POSTED' });
    expect((reversal.entryDate as Date).toISOString().slice(0, 10)).toBe('2026-04-15');
    expect(
      db._t.journalLine.filter((l) => l.entryId === revId).map((l) => [l.debit, l.credit]),
    ).toEqual([
      ['0.00', '500.00'],
      ['500.00', '0.00'],
    ]);
    await expect(
      reverseEntry(asDb(db), { userId: 1, entryId: id, reason: 'again', today: '2026-05-02' }),
    ).rejects.toThrow(/already been reversed/);
    await expect(
      reverseEntry(asDb(db), { userId: 1, entryId: revId, reason: 'undo', today: '2026-05-02' }),
    ).rejects.toThrow(/cannot itself be reversed/);
  });

  it('dates the reversal today when the original period is locked', async () => {
    const { db, lines } = await setup();
    const id = await postEntry(asDb(db), {
      userId: 1,
      entryDate: '2026-03-10',
      narration: 'Petrol',
      source: 'TXN',
      lines: lines(),
    });
    await setLockedThrough(asDb(db), 1, '2026-03-31');
    const revId = await reverseEntry(asDb(db), {
      userId: 1,
      entryId: id,
      reason: 'fix',
      today: '2026-05-02',
    });
    const reversal = db._t.journalEntry.find((e) => e.id === revId)!;
    expect((reversal.entryDate as Date).toISOString().slice(0, 10)).toBe('2026-05-02');
  });
});
