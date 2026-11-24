import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { classifyLine, type AccountLike, type CategoryLike } from '../src/modules/imports/classify';
import {
  counterpartyFrom,
  detectMapping,
  merchantKey,
  parseAmount,
  parseDate,
  parseRows,
  paymentModeFrom,
  readGrid,
} from '../src/modules/imports/parse';

const csv = (s: string) => Buffer.from(s.replace(/^\n/, ''), 'utf8');

// Layout like an HDFC "Delimited" export: bank title lines, a header, a row of asterisks,
// separate withdrawal/deposit columns, 2-digit years, and a summary footer.
const HDFC_LIKE = csv(`
HDFC BANK Ltd.,,,,,,
Statement of account,,,,,,
Account No :XXXXXXXX4321,,,,,,
Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
********,********,********,********,********,********,********
01/04/26,UPI-SWIGGY LIMITED-SWIGGY@YESBANK-YESB0000001-412345678901-PAYMENT,0000412345678901,01/04/26,450.00,,"49,550.00"
02/04/26,NEFT CR-HDFC0000001-ABC PRIVATE LIMITED-SALARY APR 26,NEFTN2604021234,02/04/26,,"85,000.00","1,34,550.00"
03/04/26,ATW-512345XXXXXX1234-S1ANMU01-MUMBAI,000000001234,03/04/26,"5,000.00",,"1,29,550.00"
05/04/26,POS 512345XXXXXX1234 HPCL PETROL PUMP,000000000099,05/04/26,"1,200.50",,"1,28,349.50"
06/04/26,UPI-SWIGGY LIMITED-SWIGGY@YESBANK-YESB0000001-412345678902-PAYMENT,0000412345678902,06/04/26,450.00,,"1,27,899.50"
,,,,,,
STATEMENT SUMMARY :-,,,,,,
Opening Balance,Dr Count,Cr Count,Debits,Credits,Closing Bal,
`);

describe('statement parsing', () => {
  it('finds the header below the bank title lines and maps the columns', () => {
    const grid = readGrid(HDFC_LIKE, 'statement.csv');
    const m = detectMapping(grid)!;
    expect(m).toMatchObject({
      headerRow: 4,
      dateColumn: 'Date',
      descriptionColumn: 'Narration',
      amountMode: 'DEBIT_CREDIT',
      debitColumn: 'Withdrawal Amt.',
      creditColumn: 'Deposit Amt.',
      balanceColumn: 'Closing Balance',
      referenceColumn: 'Chq./Ref.No.',
      dateFormat: 'DD/MM/YYYY',
    });
  });

  it('reads rows, skipping asterisks, blank lines and the summary', () => {
    const grid = readGrid(HDFC_LIKE, 'statement.csv');
    const rows = parseRows(grid, detectMapping(grid)!);
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => [r.txnDate, r.direction, r.amount])).toEqual([
      ['2026-04-01', 'OUT', '450.00'],
      ['2026-04-02', 'IN', '85000.00'],
      ['2026-04-03', 'OUT', '5000.00'],
      ['2026-04-05', 'OUT', '1200.50'],
      ['2026-04-06', 'OUT', '450.00'],
    ]);
    expect(rows[1]!.balance).toBe('134550.00');
    expect(rows.every((r) => r.error === null)).toBe(true);
  });

  it('reads an Amount + Dr/Cr layout with month-name dates (SBI-like), and joins wrapped narrations', () => {
    const grid = readGrid(
      csv(`
Txn Date,Value Date,Description,Ref No./Cheque No.,Amount,Dr/Cr,Balance
1 Apr 2026,1 Apr 2026,TO TRANSFER-UPI/DR/612345678901/RAMESH,,"2,500.00",DR,"10,000.00"
,,KUMAR/SBIN/ramesh@okaxis/rent,,,,
15-Apr-2026,15-Apr-2026,BY TRANSFER-INT.PD:01-01-2026 TO 31-03-2026,,123.45,CR,"10,123.45"
`),
      'sbi.csv',
    );
    const m = detectMapping(grid)!;
    expect(m.amountMode).toBe('AMOUNT_WITH_TYPE');
    expect(m.dateColumn).toBe('Txn Date');
    const rows = parseRows(grid, m);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ txnDate: '2026-04-01', direction: 'OUT', amount: '2500.00' });
    expect(rows[0]!.description).toContain('KUMAR/SBIN');
    expect(rows[1]).toMatchObject({ txnDate: '2026-04-15', direction: 'IN', amount: '123.45' });
  });

  it('reads a real Excel file with date cells and a signed amount column', () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['ICICI Bank - Detailed Statement'],
      [],
      ['S No.', 'Transaction Date', 'Transaction Remarks', 'Amount (INR)', 'Balance (INR)'],
      [1, new Date(2026, 3, 10), 'MMT/IMPS/612345/rent april/RAVI', -15000, 35000],
      [2, new Date(2026, 3, 11), 'CMS TRANSACTION REFUND', 249.99, 35249.99],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Statement');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const grid = readGrid(buffer, 'icici.xlsx');
    const m = detectMapping(grid)!;
    expect(m).toMatchObject({ headerRow: 3, amountMode: 'SIGNED', amountColumn: 'Amount (INR)' });
    const rows = parseRows(grid, m);
    expect(rows.map((r) => [r.txnDate, r.direction, r.amount])).toEqual([
      ['2026-04-10', 'OUT', '15000.00'],
      ['2026-04-11', 'IN', '249.99'],
    ]);
  });

  it('flags rows with unreadable dates or two amounts instead of guessing', () => {
    const grid = readGrid(
      csv(`
Date,Narration,Debit,Credit
31/02/2026,Bad date,100,
01/04/2026,Both sides,100,200
`),
      'x.csv',
    );
    const rows = parseRows(grid, detectMapping(grid)!);
    expect(rows[0]!.error).toMatch(/Could not read the date/);
    expect(rows[1]!.error).toMatch(/Both withdrawal and deposit/);
  });
});

describe('field parsers', () => {
  it.each([
    ['1,23,456.78', '123456.78'],
    ['500.00 Dr', '-500.00'],
    ['500.00 Cr', '500.00'],
    ['(250.00)', '-250.00'],
    ['₹ 99', '99.00'],
    ['-0.5', '-0.50'],
    ['Rs. 1,000', '1000.00'],
    ['', null],
    ['abc', null],
  ])('parseAmount(%s) = %s', (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });

  it('parses Indian date styles day-first', () => {
    expect(parseDate('05/04/26', 'DD/MM/YYYY')).toBe('2026-04-05');
    expect(parseDate('05-04-2026', 'DD/MM/YYYY')).toBe('2026-04-05');
    expect(parseDate('05.04.2026', 'DD/MM/YYYY')).toBe('2026-04-05');
    expect(parseDate('05-Apr-2026', 'DD/MM/YYYY')).toBe('2026-04-05');
    expect(parseDate('5 April 2026', 'DD/MM/YYYY')).toBe('2026-04-05');
    expect(parseDate('2026-04-05', 'DD/MM/YYYY')).toBe('2026-04-05');
    expect(parseDate('04/05/2026', 'MM/DD/YYYY')).toBe('2026-04-05');
    expect(parseDate('31/02/2026', 'DD/MM/YYYY')).toBeNull();
  });

  it('detects payment modes and counterparties', () => {
    expect(paymentModeFrom('UPI-SWIGGY LIMITED-SWIGGY@YESBANK')).toBe('UPI');
    expect(paymentModeFrom('NEFT CR-HDFC0000001-ABC PVT LTD')).toBe('NEFT');
    expect(paymentModeFrom('ATW-512345XXXXXX1234-MUMBAI')).toBe('CASH');
    expect(paymentModeFrom('ACH D- TP ACH ICICI PRU')).toBe('AUTO_DEBIT');
    expect(counterpartyFrom('UPI/DR/412345678901/SWIGGY LIMITED/YESB/swiggy@yesbank/Payment')).toBe(
      'SWIGGY LIMITED',
    );
    expect(counterpartyFrom('NEFT CR-HDFC0000001-ABC PRIVATE LIMITED-SALARY APR')).toBe(
      'ABC PRIVATE LIMITED',
    );
    expect(merchantKey('UPI-SWIGGY LIMITED-SWIGGY@YESBANK-YESB0000001-412345678901-PAYMENT')).toBe(
      'SWIGGY LIMITED',
    );
    expect(merchantKey('POS 512345XXXXXX1234 HPCL PETROL PUMP')).toBe('HPCL PETROL PUMP');
  });
});

describe('classification', () => {
  const categories: CategoryLike[] = [
    { id: 1, name: 'Food & dining', kind: 'EXPENSE', scope: 'PERSONAL', isActive: true },
    { id: 2, name: 'Salary', kind: 'INCOME', scope: 'PERSONAL', isActive: true },
    { id: 3, name: 'Fuel', kind: 'EXPENSE', scope: 'BOTH', isActive: true },
    { id: 4, name: 'Material purchase', kind: 'EXPENSE', scope: 'BUSINESS', isActive: true },
  ];
  const bank: AccountLike = {
    id: 10,
    kind: 'BANK',
    scope: 'PERSONAL',
    last4: '4321',
    isActive: true,
  };
  const cash: AccountLike = {
    id: 11,
    kind: 'CASH',
    scope: 'PERSONAL',
    last4: null,
    isActive: true,
  };
  const card: AccountLike = {
    id: 12,
    kind: 'CREDIT_CARD',
    scope: 'PERSONAL',
    last4: '9876',
    isActive: true,
  };
  const ctx = (rules = [] as Parameters<typeof classifyLine>[1]['rules']) => ({
    account: bank,
    accounts: [bank, cash, card],
    rules,
    categories,
    counterparty: null,
  });
  const out = (description: string, amount = '100.00') => ({
    description,
    reference: null,
    direction: 'OUT' as const,
    amount,
  });

  it('uses built-in hints for common merchants and salary', () => {
    expect(classifyLine(out('UPI-SWIGGY LIMITED-PAYMENT'), ctx())).toMatchObject({
      kind: 'EXPENSE',
      categoryId: 1,
    });
    expect(classifyLine(out('POS HPCL PETROL PUMP'), ctx())).toMatchObject({
      categoryId: 3,
      paymentMode: 'CARD',
    });
    expect(
      classifyLine(
        {
          description: 'NEFT CR-ABC PVT LTD-SALARY APR',
          reference: null,
          direction: 'IN',
          amount: '85000',
        },
        ctx(),
      ),
    ).toMatchObject({ kind: 'INCOME', categoryId: 2 });
  });

  it('detects ATM withdrawals and card bill payments as transfers', () => {
    expect(classifyLine(out('ATW-512345XXXXXX1234-MUMBAI', '5000'), ctx())).toMatchObject({
      kind: 'TRANSFER',
      otherAccountId: cash.id,
      paymentMode: 'CASH',
    });
    expect(
      classifyLine(out('IB BILLPAY DR-HDFCCC-XXXXXXXXXXXX9876', '12000'), ctx()),
    ).toMatchObject({
      kind: 'TRANSFER',
      otherAccountId: card.id,
    });
  });

  it('a saved rule beats the built-in hints, and respects direction', () => {
    const rule = {
      id: 7,
      matchField: 'DESCRIPTION',
      matchType: 'CONTAINS',
      pattern: 'SHARMA ELECTRICALS',
      direction: 'OUT',
      amountMin: null,
      amountMax: null,
      categoryId: 4,
      scope: 'BUSINESS',
      priority: 100,
    };
    expect(classifyLine(out('UPI-SHARMA ELECTRICALS-PAYMENT'), ctx([rule]))).toMatchObject({
      categoryId: 4,
      scope: 'BUSINESS',
      ruleId: 7,
    });
    const incoming = { ...out('UPI-SHARMA ELECTRICALS-REFUND'), direction: 'IN' as const };
    expect(classifyLine(incoming, ctx([rule])).ruleId).toBeNull();
  });

  it('puts unknown lines in "Other expenses", marked as a fallback', () => {
    const cats = [
      ...categories,
      { id: 9, name: 'Other expenses', kind: 'EXPENSE', scope: 'PERSONAL', isActive: true },
    ];
    expect(
      classifyLine(out('UPI-SOME RANDOM PERSON-PAYMENT'), { ...ctx(), categories: cats }),
    ).toMatchObject({ kind: 'EXPENSE', categoryId: 9, source: 'FALLBACK' });
  });

  it('learns from what was chosen for the same payee before', () => {
    const history = new Map([['RAMESH KUMAR', { categoryId: 4, scope: 'BUSINESS' as const }]]);
    expect(
      classifyLine(out('UPI-RAMESH KUMAR-PAYMENT'), {
        ...ctx(),
        merchant: 'RAMESH KUMAR',
        history,
      }),
    ).toMatchObject({ categoryId: 4, scope: 'BUSINESS', source: 'HISTORY' });
  });

  it('what you chose before beats the built-in hints', () => {
    const history = new Map([['SWIGGY LIMITED', { categoryId: 3, scope: 'PERSONAL' as const }]]);
    expect(
      classifyLine(out('UPI-SWIGGY LIMITED-PAYMENT'), {
        ...ctx(),
        merchant: 'SWIGGY LIMITED',
        history,
      }).source,
    ).toBe('HISTORY'); // history beats the built-in hint
  });
});
