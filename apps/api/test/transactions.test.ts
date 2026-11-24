import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { signedInContext, type TestContext } from './helpers/context';

const dbUrl = inject('testDatabaseUrl');

describe.skipIf(!dbUrl)('transactions & categories (SQL Server)', () => {
  let t: TestContext;
  const acc: Record<string, number> = {};
  const cat: Record<string, number> = {};
  const balance = async (id: number | undefined) =>
    (await t.get(`/accounts/${id}`)).body.balance as string;

  beforeAll(async () => {
    t = await signedInContext(dbUrl!);
    const mk = async (key: string, body: object) => {
      const res = await t.post('/accounts', { openingDate: '2026-04-01', ...body });
      acc[key] = res.body.id;
    };
    await mk('hdfc', { kind: 'BANK', name: 'HDFC', scope: 'PERSONAL', openingBalance: '50000' });
    await mk('cash', { kind: 'CASH', name: 'Cash', scope: 'PERSONAL', openingBalance: '2000' });
    await mk('card', { kind: 'CREDIT_CARD', name: 'Card', scope: 'PERSONAL' });
    await mk('biz', {
      kind: 'BANK',
      name: 'Business current',
      scope: 'BUSINESS',
      openingBalance: '10000',
    });
    const cats = (await t.get('/categories')).body.items as { id: number; name: string }[];
    for (const c of cats) cat[c.name] = c.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  it('lists the default categories', () => {
    for (const name of [
      'Salary',
      'Fuel',
      'Groceries',
      'Material purchase',
      'Labour',
      'Contract work',
    ]) {
      expect(cat[name], name).toBeTypeOf('number');
    }
  });

  it('records salary income into the bank', async () => {
    const res = await t.post('/transactions', {
      kind: 'INCOME',
      txnDate: '2026-04-30',
      amount: '85000',
      financialAccountId: acc.hdfc,
      categoryId: cat.Salary,
      scope: 'PERSONAL',
      counterparty: 'Employer Pvt Ltd',
      paymentMode: 'NEFT',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      kind: 'INCOME',
      direction: 'IN',
      amount: '85000.00',
      status: 'ACTIVE',
    });
    expect(res.body.description).toBe('');
    expect(await balance(acc.hdfc)).toBe('135000.00');
  });

  it('records an expense on the credit card (card dues go up)', async () => {
    const res = await t.post('/transactions', {
      kind: 'EXPENSE',
      txnDate: '2026-05-02',
      amount: '1250.75',
      financialAccountId: acc.card,
      categoryId: cat.Groceries,
      scope: 'PERSONAL',
      description: 'BigBasket order',
    });
    expect(res.status).toBe(201);
    expect(await balance(acc.card)).toBe('1250.75');
  });

  it('pays a business bill from the personal account with scope bridging', async () => {
    const res = await t.post('/transactions', {
      kind: 'EXPENSE',
      txnDate: '2026-05-03',
      amount: '3200',
      financialAccountId: acc.hdfc,
      categoryId: cat['Material purchase'],
      scope: 'BUSINESS',
      counterparty: 'Sharma Electricals',
    });
    expect(res.status).toBe(201);
    const lines = await t.db.journalLine.findMany({ where: { entryId: res.body.journalEntryId } });
    const net = (scope: string) =>
      lines
        .filter((l) => l.scope === scope)
        .reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0);
    expect(net('PERSONAL')).toBe(0);
    expect(net('BUSINESS')).toBe(0);
    expect(await balance(acc.hdfc)).toBe('131800.00');
  });

  it('splits a fuel bill between personal and business', async () => {
    const res = await t.post('/transactions', {
      kind: 'EXPENSE',
      txnDate: '2026-05-04',
      amount: '2000',
      financialAccountId: acc.card,
      scope: 'SPLIT',
      splits: [
        { scope: 'PERSONAL', categoryId: cat.Fuel, amount: '800' },
        { scope: 'BUSINESS', categoryId: cat.Fuel, amount: '1200', memo: 'Site visits' },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.splits).toHaveLength(2);
    expect(res.body.category).toBeNull();
  });

  it('rejects splits that do not add up, wrong category kinds, and wrong category scopes', async () => {
    const base = { kind: 'EXPENSE', txnDate: '2026-05-05', financialAccountId: acc.hdfc };
    const bad = await t.post('/transactions', {
      ...base,
      amount: '1000',
      scope: 'SPLIT',
      splits: [
        { scope: 'PERSONAL', categoryId: cat.Fuel, amount: '300' },
        { scope: 'BUSINESS', categoryId: cat.Fuel, amount: '600' },
      ],
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/add up to 900.00/);

    const wrongKind = await t.post('/transactions', {
      ...base,
      amount: '10',
      categoryId: cat.Salary,
      scope: 'PERSONAL',
    });
    expect(wrongKind.status).toBe(400);
    expect(wrongKind.body.error.message).toMatch(/income category/);

    const wrongScope = await t.post('/transactions', {
      ...base,
      amount: '10',
      categoryId: cat.Labour,
      scope: 'PERSONAL',
    });
    expect(wrongScope.status).toBe(400);
    expect(wrongScope.body.error.message).toMatch(/business category/);

    const noCategory = await t.post('/transactions', { ...base, amount: '10', scope: 'PERSONAL' });
    expect(noCategory.status).toBe(400);
  });

  it('transfers between own accounts, including paying the card bill', async () => {
    const atm = await t.post('/transactions', {
      kind: 'TRANSFER',
      txnDate: '2026-05-06',
      amount: '5000',
      financialAccountId: acc.hdfc,
      toFinancialAccountId: acc.cash,
    });
    expect(atm.status).toBe(201);
    expect(await balance(acc.cash)).toBe('7000.00');

    const cardBill = await t.post('/transactions', {
      kind: 'TRANSFER',
      txnDate: '2026-05-07',
      amount: '1250.75',
      financialAccountId: acc.hdfc,
      toFinancialAccountId: acc.card,
    });
    expect(cardBill.status).toBe(201);
    expect(await balance(acc.card)).toBe('2000.00'); // only the split fuel bill remains
    expect(await balance(acc.hdfc)).toBe('125549.25');

    const same = await t.post('/transactions', {
      kind: 'TRANSFER',
      txnDate: '2026-05-07',
      amount: '1',
      financialAccountId: acc.hdfc,
      toFinancialAccountId: acc.hdfc,
    });
    expect(same.status).toBe(400);
  });

  it('edits a transaction by reversing the old entry and posting a new one', async () => {
    const created = await t.post('/transactions', {
      kind: 'EXPENSE',
      txnDate: '2026-05-08',
      amount: '500',
      financialAccountId: acc.cash,
      categoryId: cat['Food & dining'],
      scope: 'PERSONAL',
    });
    const oldEntry = created.body.journalEntryId;
    const edited = await t.put(`/transactions/${created.body.id}`, {
      kind: 'EXPENSE',
      txnDate: '2026-05-08',
      amount: '450',
      financialAccountId: acc.cash,
      categoryId: cat['Food & dining'],
      scope: 'PERSONAL',
      description: 'Dinner',
    });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ amount: '450.00', description: 'Dinner' });
    expect(edited.body.journalEntryId).not.toBe(oldEntry);
    const old = await t.db.journalEntry.findUniqueOrThrow({ where: { id: oldEntry } });
    expect(old.status).toBe('REVERSED');
    expect(await balance(acc.cash)).toBe('6550.00');

    const changeKind = await t.put(`/transactions/${created.body.id}`, {
      kind: 'INCOME',
      txnDate: '2026-05-08',
      amount: '450',
      financialAccountId: acc.cash,
      categoryId: cat.Salary,
      scope: 'PERSONAL',
    });
    expect(changeKind.status).toBe(400);
  });

  it('reverses a transaction, keeps the record, and restores the balance', async () => {
    const created = await t.post('/transactions', {
      kind: 'EXPENSE',
      txnDate: '2026-05-09',
      amount: '999',
      financialAccountId: acc.cash,
      categoryId: cat.Shopping,
      scope: 'PERSONAL',
    });
    expect(await balance(acc.cash)).toBe('5551.00');
    const rev = await t.post(`/transactions/${created.body.id}/reverse`, {
      reason: 'Entered twice',
    });
    expect(rev.status).toBe(200);
    expect(rev.body.status).toBe('REVERSED');
    expect(await balance(acc.cash)).toBe('6550.00');
    expect((await t.post(`/transactions/${created.body.id}/reverse`)).status).toBe(409);
    expect((await t.put(`/transactions/${created.body.id}`, { kind: 'EXPENSE' })).status).toBe(400);
  });

  it('searches and filters, with totals', async () => {
    const all = await t.get('/transactions');
    expect(all.body.total).toBe(7); // 8 created, 1 reversed (hidden by default)
    expect(all.body.items[0].txnDate >= all.body.items.at(-1).txnDate).toBe(true);
    expect(all.body.summary).toMatchObject({ income: '85000.00' });

    const fuel = await t.get(`/transactions?categoryId=${cat.Fuel}`);
    expect(fuel.body.total).toBe(1);

    const business = await t.get('/transactions?scope=BUSINESS');
    expect(business.body.items.map((i: { scope: string }) => i.scope).sort()).toEqual([
      'BUSINESS',
      'SPLIT',
    ]);

    const search = await t.get('/transactions?q=Sharma');
    expect(search.body.total).toBe(1);

    const range = await t.get('/transactions?from=2026-05-06&to=2026-05-07');
    expect(range.body.total).toBe(2);

    const cash = await t.get(`/transactions?accountId=${acc.cash}`);
    expect(cash.body.total).toBe(2); // ATM transfer in + dinner

    const reversed = await t.get('/transactions?status=REVERSED');
    expect(reversed.body.total).toBe(1);

    const paged = await t.get('/transactions?pageSize=3&page=2');
    expect(paged.body.items).toHaveLength(3);
  });

  it('creates, renames and archives a custom category', async () => {
    const created = await t.post('/categories', {
      name: 'Safety gear',
      kind: 'EXPENSE',
      scope: 'BUSINESS',
    });
    expect(created.status).toBe(201);
    const ledger = await t.db.category.findUniqueOrThrow({
      where: { id: created.body.id },
      include: { ledgerAccount: true },
    });
    expect(ledger.ledgerAccount.code).toMatch(/^6000-\d{3}$/);

    expect(
      (await t.post('/categories', { name: 'Safety gear', kind: 'EXPENSE', scope: 'BUSINESS' }))
        .status,
    ).toBe(409);
    expect(
      (await t.patch(`/categories/${created.body.id}`, { name: 'Safety equipment' })).body.name,
    ).toBe('Safety equipment');
    expect(
      (await t.patch(`/categories/${created.body.id}`, { isActive: false })).body.isActive,
    ).toBe(false);
    expect((await t.patch(`/categories/${cat['Loan interest']}`, { isActive: false })).status).toBe(
      400,
    );

    const used = await t.post('/transactions', {
      kind: 'EXPENSE',
      txnDate: '2026-05-10',
      amount: '10',
      financialAccountId: acc.biz,
      categoryId: created.body.id,
      scope: 'BUSINESS',
    });
    expect(used.status).toBe(400);
    expect(used.body.error.message).toMatch(/archived/);
  });

  it('blocks transactions in a locked period', async () => {
    await t.db.appSetting.create({
      data: { userId: t.userId, key: 'ledger.lockedThrough', value: '2026-04-30' },
    });
    const res = await t.post('/transactions', {
      kind: 'EXPENSE',
      txnDate: '2026-04-15',
      amount: '10',
      financialAccountId: acc.cash,
      categoryId: cat.Groceries,
      scope: 'PERSONAL',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/locked/);
    await t.db.appSetting.deleteMany({ where: { userId: t.userId, key: 'ledger.lockedThrough' } });
  });

  it('the trial balance always nets to zero', async () => {
    const tb = await t.trialBalance();
    expect(tb.debit).toBe(tb.credit);
  });
});
