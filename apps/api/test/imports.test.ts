import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { signedInContext, type TestContext } from './helpers/context';

const dbUrl = inject('testDatabaseUrl');

const STATEMENT_1 = `HDFC BANK Ltd.
Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
01/05/26,NEFT CR-HDFC0000001-ABC PRIVATE LIMITED-SALARY MAY 26,N1,01/05/26,,"85,000.00","1,35,000.00"
02/05/26,UPI-SWIGGY LIMITED-SWIGGY@YESBANK-YESB0000001-1111-PAYMENT,1111,02/05/26,450.00,,"1,34,550.00"
03/05/26,ATW-512345XXXXXX1234-S1ANMU01-MUMBAI,2222,03/05/26,"5,000.00",,"1,29,550.00"
04/05/26,UPI-SHARMA ELECTRICALS-SHARMA@OKSBI-SBIN0000001-3333-WIRES,3333,04/05/26,"3,200.00",,"1,26,350.00"
05/05/26,UPI-DMART-DMART@ICICI-ICIC0000001-4444-PAYMENT,4444,05/05/26,"1,234.56",,"1,25,115.44"
`;

// Overlaps statement 1 (two lines) and adds new ones.
const STATEMENT_2 = `Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
04/05/26,UPI-SHARMA ELECTRICALS-SHARMA@OKSBI-SBIN0000001-3333-WIRES,3333,04/05/26,"3,200.00",,"1,26,350.00"
05/05/26,UPI-DMART-DMART@ICICI-ICIC0000001-4444-PAYMENT,4444,05/05/26,"1,234.56",,"1,25,115.44"
10/05/26,UPI-SHARMA ELECTRICALS-SHARMA@OKSBI-SBIN0000001-5555-MCB,5555,10/05/26,"2,750.00",,"1,22,365.44"
12/05/26,UPI-CHAI POINT-CHAI@PAYTM-PYTM0000001-6666-PAYMENT,6666,12/05/26,80.00,,"1,22,285.44"
`;

describe.skipIf(!dbUrl)('bank statement import (SQL Server)', () => {
  let t: TestContext;
  const acc: Record<string, number> = {};
  const cat: Record<string, number> = {};
  const balance = async (id: number | undefined) =>
    (await t.get(`/accounts/${id}`)).body.balance as string;

  const upload = (
    content: string,
    name = 'statement.csv',
    accountId = acc.hdfc,
    mapping?: object,
  ) => {
    const req = t
      .postMultipart('/imports/preview')
      .field('accountId', String(accountId))
      .attach('file', Buffer.from(content, 'utf8'), name);
    return mapping ? req.field('mapping', JSON.stringify(mapping)) : req;
  };

  type PreviewRow = {
    id: number;
    status: string;
    description: string;
    direction: string;
    amount: string;
    suggestion: {
      kind: string;
      categoryId: number | null;
      scope: string;
      otherAccountId: number | null;
      paymentMode: string | null;
    };
  };
  const decisionsFor = (
    rows: PreviewRow[],
    override: (r: PreviewRow) => Partial<Record<string, unknown>> = () => ({}),
  ) =>
    rows
      .filter((r) => r.status === 'NEW')
      .map((r) => ({
        rowId: r.id,
        kind: r.suggestion.kind,
        categoryId: r.suggestion.categoryId,
        scope: r.suggestion.scope,
        otherAccountId: r.suggestion.otherAccountId,
        remember: false,
        ...override(r),
      }));

  beforeAll(async () => {
    t = await signedInContext(dbUrl!);
    const mk = async (key: string, body: object) => {
      acc[key] = (await t.post('/accounts', { openingDate: '2026-04-01', ...body })).body.id;
    };
    await mk('hdfc', {
      kind: 'BANK',
      name: 'HDFC',
      institution: 'HDFC Bank',
      last4: '4321',
      scope: 'PERSONAL',
      openingBalance: '50000',
    });
    await mk('cash', { kind: 'CASH', name: 'Cash', scope: 'PERSONAL' });
    for (const c of (await t.get('/categories')).body.items as { id: number; name: string }[])
      cat[c.name] = c.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  let firstBatch: { id: number; rows: PreviewRow[] };

  it('previews a statement with detected columns and suggestions, without touching the books', async () => {
    const res = await upload(`${STATEMENT_1}`);
    expect(res.status).toBe(201);
    firstBatch = res.body;
    expect(res.body.status).toBe('PREVIEW');
    expect(res.body.mapping).toMatchObject({ amountMode: 'DEBIT_CREDIT', headerRow: 2 });
    expect(res.body.counts).toMatchObject({ rows: 5, new: 5, duplicate: 0, error: 0 });

    const byDesc = (s: string) => firstBatch.rows.find((r) => r.description.includes(s))!;
    expect(byDesc('SALARY').suggestion).toMatchObject({
      kind: 'INCOME',
      categoryId: cat.Salary,
      paymentMode: 'NEFT',
    });
    expect(byDesc('SWIGGY').suggestion).toMatchObject({
      kind: 'EXPENSE',
      categoryId: cat['Food & dining'],
      paymentMode: 'UPI',
    });
    expect(byDesc('DMART').suggestion.categoryId).toBe(cat.Groceries);
    expect(byDesc('ATW').suggestion).toMatchObject({ kind: 'TRANSFER', otherAccountId: acc.cash });
    // Unknown payee: still categorised automatically ("Other expenses"), flagged for review.
    expect(byDesc('SHARMA').suggestion).toMatchObject({
      categoryId: cat['Other expenses'],
      source: 'FALLBACK',
    });
    expect(byDesc('SWIGGY').suggestion).toMatchObject({ source: 'HINT' });

    expect(await t.db.txn.count()).toBe(0);
    expect(await balance(acc.hdfc)).toBe('50000.00');
  });

  it('still refuses a row sent without a category', async () => {
    const res = await t.post(`/imports/${firstBatch.id}/commit`, {
      rows: decisionsFor(firstBatch.rows, (r) =>
        r.description.includes('SHARMA') ? { categoryId: null } : {},
      ),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/choose a category/);
    // Nothing was half-imported.
    expect(await t.db.txn.count()).toBe(0);
    expect((await t.get(`/imports/${firstBatch.id}`)).body.status).toBe('PREVIEW');
  });

  it('commits: creates transactions through the ledger and remembers a business rule', async () => {
    const res = await t.post(`/imports/${firstBatch.id}/commit`, {
      rows: decisionsFor(firstBatch.rows, (r) =>
        r.description.includes('SHARMA')
          ? { categoryId: cat['Material purchase'], scope: 'BUSINESS', remember: true }
          : {},
      ),
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('COMMITTED');
    expect(res.body.counts.imported).toBe(5);

    // 50,000 + 85,000 − 450 − 5,000 − 3,200 − 1,234.56
    expect(await balance(acc.hdfc)).toBe('125115.44');
    expect(await balance(acc.cash)).toBe('5000.00');

    const sharma = await t.db.txn.findFirstOrThrow({
      where: { description: { contains: 'SHARMA' } },
    });
    expect(sharma).toMatchObject({
      scope: 'BUSINESS',
      paymentMode: 'UPI',
      counterparty: 'SHARMA ELECTRICALS',
    });
    expect(sharma.importBatchId).toBe(firstBatch.id);

    const rules = (await t.get('/category-rules')).body.items;
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      pattern: 'SHARMA ELECTRICALS',
      scope: 'BUSINESS',
      direction: 'OUT',
    });

    expect((await t.post(`/imports/${firstBatch.id}/commit`, { rows: [] })).status).toBe(409);
  });

  it('a second, overlapping statement skips lines already imported and applies the saved rule', async () => {
    const res = await upload(STATEMENT_2, 'may-part2.csv');
    expect(res.status).toBe(201);
    expect(res.body.counts).toMatchObject({ rows: 4, new: 2, duplicate: 2 });
    const rows = res.body.rows as PreviewRow[];
    const mcb = rows.find((r) => r.description.includes('MCB'))!;
    expect(mcb.suggestion).toMatchObject({
      categoryId: cat['Material purchase'],
      scope: 'BUSINESS',
    });

    const chai = rows.find((r) => r.description.includes('CHAI'))!;
    const commit = await t.post(`/imports/${res.body.id}/commit`, {
      rows: decisionsFor(rows, (r) => (r === chai ? { categoryId: cat['Food & dining'] } : {})),
    });
    expect(commit.body.counts.imported).toBe(2);
    expect(await t.db.txn.count({ where: { status: 'ACTIVE' } })).toBe(7);
    const rule = (await t.get('/category-rules')).body.items[0];
    expect(rule.hitCount).toBe(1);
  });

  it('re-uploading the same file finds everything already imported', async () => {
    const res = await upload(STATEMENT_1);
    expect(res.body.counts).toMatchObject({ new: 0, duplicate: 5 });
    expect(res.body.sameFileImportedBefore).toBe(true);
    await t.post(`/imports/${res.body.id}/cancel`);
  });

  it('flags a statement line that matches a transaction typed in by hand', async () => {
    await t.post('/transactions', {
      kind: 'EXPENSE',
      txnDate: '2026-05-19',
      amount: '999',
      financialAccountId: acc.hdfc,
      categoryId: cat.Shopping,
      scope: 'PERSONAL',
      description: 'Shoes',
    });
    const res = await upload(
      `Date,Narration,Withdrawal Amt.,Deposit Amt.\n20/05/26,POS 512345XXXXXX1234 BATA INDIA,999.00,\n`,
      'manual-match.csv',
    );
    expect(res.body.counts).toMatchObject({ new: 0, duplicate: 1 });
    expect(res.body.rows[0].duplicateOf).toMatchObject({ description: 'Shoes', amount: '999.00' });
    await t.post(`/imports/${res.body.id}/cancel`);
  });

  it('asks for columns when it cannot find them, and accepts a manual mapping', async () => {
    const odd = `When,What,Money\n21/05/26,Mystery shop,-150.00\n`;
    const res = await upload(odd, 'odd.csv');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('MAPPING_REQUIRED');
    expect(res.body.error.details.sampleRows[0]).toEqual(['When', 'What', 'Money']);

    const mapped = await upload(odd, 'odd.csv', acc.hdfc, {
      headerRow: 1,
      dateColumn: 'When',
      dateFormat: 'DD/MM/YYYY',
      descriptionColumn: 'What',
      amountMode: 'SIGNED',
      debitColumn: null,
      creditColumn: null,
      amountColumn: 'Money',
      typeColumn: null,
      balanceColumn: null,
      referenceColumn: null,
    });
    expect(mapped.status).toBe(201);
    expect(mapped.body.rows[0]).toMatchObject({
      direction: 'OUT',
      amount: '150.00',
      txnDate: '2026-05-21',
    });
  });

  it('rejects files that are not statements', async () => {
    const res = await t
      .postMultipart('/imports/preview')
      .field('accountId', String(acc.hdfc))
      .attach('file', Buffer.from('MZ fake exe'), 'virus.exe');
    expect(res.status).toBe(400);
  });

  it('learns a payee from a transaction typed in by hand', async () => {
    await t.post('/transactions', {
      kind: 'EXPENSE',
      txnDate: '2026-05-22',
      amount: '700',
      financialAccountId: acc.hdfc,
      categoryId: cat.Labour,
      scope: 'BUSINESS',
      description: 'UPI-RAJU ELECTRICIAN-RAJU@YBL-PAYMENT',
    });
    const res = await upload(
      'Date,Narration,Withdrawal Amt.,Deposit Amt.\n25/05/26,UPI-RAJU ELECTRICIAN-RAJU@YBL-YESB0000001-9999-WAGES,1500.00,\n',
      'raju.csv',
    );
    expect(res.body.rows[0].suggestion).toMatchObject({
      categoryId: cat.Labour,
      scope: 'BUSINESS',
      source: 'HISTORY',
    });
    await t.post(`/imports/${res.body.id}/cancel`);
  });

  it('the trial balance always nets to zero', async () => {
    const tb = await t.trialBalance();
    expect(tb.debit).toBe(tb.credit);
  });
});
