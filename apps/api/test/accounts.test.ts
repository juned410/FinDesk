import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { signedInContext, type TestContext } from './helpers/context';

const dbUrl = inject('testDatabaseUrl');

describe.skipIf(!dbUrl)('financial accounts (SQL Server)', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await signedInContext(dbUrl!);
  });
  afterAll(async () => {
    await t?.close();
  });

  let hdfcId = 0;

  it('creates a bank account and posts its opening balance to the ledger', async () => {
    const res = await t.post('/accounts', {
      kind: 'BANK',
      name: 'HDFC Savings',
      institution: 'HDFC Bank',
      last4: '4321',
      ifsc: 'hdfc0001234',
      scope: 'PERSONAL',
      openingBalance: '42,500.50',
      openingDate: '2026-04-01',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      kind: 'BANK',
      nature: 'ASSET',
      ifsc: 'HDFC0001234',
      openingBalance: '42500.50',
      balance: '42500.50',
    });
    hdfcId = res.body.id;

    const entry = await t.db.journalEntry.findFirstOrThrow({
      where: { source: 'OPENING', sourceId: `FA:${hdfcId}` },
    });
    const lines = await t.db.journalLine.findMany({
      where: { entryId: entry.id },
      include: { ledgerAccount: true },
    });
    expect(
      lines.map((l) => [l.ledgerAccount.code, l.debit.toFixed(2), l.credit.toFixed(2)]),
    ).toEqual([
      ['1100-001', '42500.50', '0.00'],
      ['3100', '0.00', '42500.50'],
    ]);
  });

  it('shows a credit card balance as the amount owed', async () => {
    const res = await t.post('/accounts', {
      kind: 'CREDIT_CARD',
      name: 'ICICI Amazon Pay card',
      scope: 'PERSONAL',
      openingBalance: '8000',
      openingDate: '2026-04-01',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ nature: 'LIABILITY', balance: '8000.00' });
  });

  it('keeps business opening balances in business equity', async () => {
    const res = await t.post('/accounts', {
      kind: 'CASH',
      name: 'Site cash',
      scope: 'BUSINESS',
      openingBalance: '1500',
      openingDate: '2026-04-01',
    });
    const entry = await t.db.journalEntry.findFirstOrThrow({
      where: { sourceId: `FA:${res.body.id}` },
    });
    const lines = await t.db.journalLine.findMany({
      where: { entryId: entry.id },
      include: { ledgerAccount: true },
    });
    expect(lines.every((l) => l.scope === 'BUSINESS')).toBe(true);
    expect(lines.map((l) => l.ledgerAccount.code)).toContain('3110');
  });

  it('a zero opening balance posts no journal entry', async () => {
    const res = await t.post('/accounts', {
      kind: 'WALLET',
      name: 'Paytm',
      scope: 'PERSONAL',
      openingDate: '2026-04-01',
    });
    expect(res.body.balance).toBe('0.00');
    expect(await t.db.journalEntry.count({ where: { sourceId: `FA:${res.body.id}` } })).toBe(0);
  });

  it('validates input', async () => {
    const res = await t.post('/accounts', {
      kind: 'BANK',
      name: '',
      scope: 'PERSONAL',
      last4: '12345',
      openingBalance: '10.123',
      openingDate: '2026-02-30',
    });
    expect(res.status).toBe(400);
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(
      expect.arrayContaining(['name', 'last4', 'openingBalance', 'openingDate']),
    );
  });

  it('lists accounts with balances', async () => {
    const res = await t.get('/accounts');
    expect(res.status).toBe(200);
    expect(res.body.items.map((a: { name: string }) => a.name)).toEqual(
      expect.arrayContaining(['HDFC Savings', 'ICICI Amazon Pay card', 'Site cash', 'Paytm']),
    );
  });

  it('correcting the opening balance reverses the old entry and posts a new one', async () => {
    const res = await t.patch(`/accounts/${hdfcId}`, {
      openingBalance: '40000',
      name: 'HDFC Salary account',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ balance: '40000.00', name: 'HDFC Salary account' });
    const entries = await t.db.journalEntry.findMany({
      where: { OR: [{ sourceId: `FA:${hdfcId}` }, { source: 'REVERSAL' }] },
      orderBy: { id: 'asc' },
    });
    expect(entries.map((e) => [e.source, e.status])).toEqual([
      ['OPENING', 'REVERSED'],
      ['REVERSAL', 'POSTED'],
      ['OPENING', 'POSTED'],
    ]);
    const ledger = await t.db.ledgerAccount.findFirstOrThrow({
      where: { code: '1100-001', userId: t.userId },
    });
    expect(ledger.name).toBe('HDFC Salary account');
  });

  it('refuses to close an account that still has money, allows it at zero', async () => {
    const blocked = await t.post(`/accounts/${hdfcId}/close`);
    expect(blocked.status).toBe(409);

    const wallet = (await t.get('/accounts')).body.items.find(
      (a: { name: string }) => a.name === 'Paytm',
    );
    const closed = await t.post(`/accounts/${wallet.id}/close`);
    expect(closed.status).toBe(200);
    expect(closed.body.isActive).toBe(false);
    expect(
      (await t.get('/accounts')).body.items.some((a: { id: number }) => a.id === wallet.id),
    ).toBe(false);
    expect(
      (await t.get('/accounts?includeClosed=true')).body.items.some(
        (a: { id: number }) => a.id === wallet.id,
      ),
    ).toBe(true);
    expect((await t.post(`/accounts/${wallet.id}/reopen`)).body.isActive).toBe(true);
  });

  it('returns 404 for accounts that do not exist', async () => {
    expect((await t.get('/accounts/999999')).status).toBe(404);
  });

  it('the trial balance always nets to zero', async () => {
    const tb = await t.trialBalance();
    expect(tb.debit).toBe(tb.credit);
  });
});
