// User-facing transactions: income, expense, transfer, and split (part personal, part business).
// Every active transaction has exactly one posted journal entry behind it.
// Editing = reverse the old entry + post a new one. Reversing = reverse the entry, keep the record.
import type { Prisma, PrismaClient } from '@prisma/client';
import { D } from '@findesk/finance-engine';
import type { ISODate, PaymentMode, Scope, TxnScope } from '@findesk/shared';
import { writeAudit } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { isoDateInIndia } from '../../lib/schemas';
import {
  categorisedLines,
  transferLines,
  type CategorisedPart,
  type DraftLine,
} from '../../ledger/journal';
import {
  dateFromISO,
  isoFromDate,
  loadSystemRefs,
  postEntry,
  reverseEntry,
} from '../../ledger/posting';

type Db = Prisma.TransactionClient;

export type ManualTxnKind = 'INCOME' | 'EXPENSE' | 'TRANSFER';

export interface SplitInput {
  scope: Scope;
  categoryId: number;
  amount: string;
  memo: string | null;
}

export interface TxnInput {
  kind: ManualTxnKind;
  txnDate: ISODate;
  amount: string;
  financialAccountId: number;
  toFinancialAccountId: number | null;
  categoryId: number | null;
  scope: TxnScope;
  splits: SplitInput[];
  paymentMode: PaymentMode | null;
  counterparty: string | null;
  description: string | null;
  reference: string | null;
  notes: string | null;
}

export interface TxnFilter {
  from?: ISODate;
  to?: ISODate;
  accountId?: number;
  categoryId?: number;
  kind?: string;
  scope?: Scope;
  status?: 'ACTIVE' | 'REVERSED' | 'ALL';
  q?: string;
  page: number;
  pageSize: number;
}

const include = {
  financialAccount: { select: { id: true, name: true, kind: true } },
  toFinancialAccount: { select: { id: true, name: true, kind: true } },
  category: { select: { id: true, name: true } },
  splits: { include: { category: { select: { id: true, name: true } } }, orderBy: { id: 'asc' } },
} satisfies Prisma.TxnInclude;

type TxnRow = Prisma.TxnGetPayload<{ include: typeof include }>;

function view(t: TxnRow) {
  return {
    id: t.id,
    txnDate: isoFromDate(t.txnDate),
    kind: t.kind,
    direction: t.direction,
    amount: t.amount.toFixed(2),
    account: t.financialAccount,
    toAccount: t.toFinancialAccount,
    category: t.category,
    scope: t.scope,
    splits: t.splits.map((s) => ({
      id: s.id,
      scope: s.scope,
      category: s.category,
      amount: s.amount.toFixed(2),
      memo: s.memo,
    })),
    paymentMode: t.paymentMode,
    counterparty: t.counterparty,
    description: t.description,
    reference: t.reference,
    notes: t.notes,
    status: t.status,
    journalEntryId: t.journalEntryId,
    importBatchId: t.importBatchId,
    createdAt: t.createdAt.toISOString(),
  };
}

export type TxnView = ReturnType<typeof view>;

export function createTransactionsService(db: PrismaClient, now: () => Date = () => new Date()) {
  const today = () => isoDateInIndia(now());

  /** Validates references and builds the journal lines for a transaction. */
  async function buildLines(tx: Db, userId: number, input: TxnInput): Promise<DraftLine[]> {
    const refs = await loadSystemRefs(tx, userId);
    const accountIds = [input.financialAccountId, input.toFinancialAccountId].filter(
      (v): v is number => v !== null,
    );
    const accounts = await tx.financialAccount.findMany({
      where: { userId, id: { in: accountIds } },
    });
    const account = accounts.find((a) => a.id === input.financialAccountId);
    if (!account) throw badRequest('Choose an account');
    if (!account.isActive) throw badRequest(`${account.name} is closed`);
    const money = { ledgerAccountId: account.ledgerAccountId, scope: account.scope as Scope };

    if (input.kind === 'TRANSFER') {
      const to = accounts.find((a) => a.id === input.toFinancialAccountId);
      if (!to) throw badRequest('Choose the account the money goes to');
      if (!to.isActive) throw badRequest(`${to.name} is closed`);
      return transferLines({
        from: money,
        to: { ledgerAccountId: to.ledgerAccountId, scope: to.scope as Scope },
        amount: input.amount,
        bridge: refs.bridge,
      });
    }

    const parts: { categoryId: number; scope: Scope; amount: string; memo: string | null }[] =
      input.scope === 'SPLIT'
        ? input.splits
        : [
            {
              categoryId: input.categoryId ?? 0,
              scope: input.scope,
              amount: input.amount,
              memo: null,
            },
          ];

    if (input.scope === 'SPLIT') {
      if (parts.length < 2) throw badRequest('A split needs at least two parts');
      const total = parts.reduce((s, p) => s.plus(p.amount), new D(0));
      if (!total.eq(input.amount)) {
        throw badRequest(
          `Split parts add up to ${total.toFixed(2)}, not ${new D(input.amount).toFixed(2)}`,
        );
      }
    }

    const categoryIds = [...new Set(parts.map((p) => p.categoryId))];
    const categories = await tx.category.findMany({ where: { userId, id: { in: categoryIds } } });
    const wantKind = input.kind === 'INCOME' ? 'INCOME' : 'EXPENSE';
    const resolved: CategorisedPart[] = parts.map((p) => {
      const cat = categories.find((c) => c.id === p.categoryId);
      if (!cat) throw badRequest('Choose a category');
      if (!cat.isActive) throw badRequest(`Category "${cat.name}" is archived`);
      if (cat.kind !== wantKind)
        throw badRequest(`"${cat.name}" is an ${cat.kind.toLowerCase()} category`);
      if (cat.scope !== 'BOTH' && cat.scope !== p.scope) {
        throw badRequest(`"${cat.name}" is a ${cat.scope.toLowerCase()} category`);
      }
      return {
        ledgerAccountId: cat.ledgerAccountId,
        categoryId: cat.id,
        scope: p.scope,
        amount: p.amount,
        memo: p.memo,
      };
    });

    return categorisedLines({
      direction: input.kind === 'INCOME' ? 'IN' : 'OUT',
      money,
      parts: resolved,
      bridge: refs.bridge,
    });
  }

  function rowData(input: TxnInput) {
    return {
      txnDate: dateFromISO(input.txnDate),
      kind: input.kind,
      direction: input.kind === 'INCOME' ? 'IN' : 'OUT',
      amount: input.amount,
      financialAccountId: input.financialAccountId,
      toFinancialAccountId: input.kind === 'TRANSFER' ? input.toFinancialAccountId : null,
      categoryId: input.kind === 'TRANSFER' || input.scope === 'SPLIT' ? null : input.categoryId,
      scope: input.kind === 'TRANSFER' ? 'PERSONAL' : input.scope,
      paymentMode: input.paymentMode,
      counterparty: input.counterparty,
      description: input.description ?? '',
      reference: input.reference,
      notes: input.notes,
    };
  }

  /** A short narration for the journal ("Fuel - Indian Oil"). */
  async function narrationFor(tx: Db, userId: number, input: TxnInput): Promise<string> {
    if (input.description) return input.description;
    if (input.kind === 'TRANSFER') return 'Transfer between own accounts';
    const firstCat = input.scope === 'SPLIT' ? input.splits[0]?.categoryId : input.categoryId;
    const cat = firstCat ? await tx.category.findFirst({ where: { id: firstCat, userId } }) : null;
    return [cat?.name ?? input.kind, input.counterparty].filter(Boolean).join(' - ');
  }

  async function getRow(userId: number, id: number): Promise<TxnRow> {
    const row = await db.txn.findFirst({ where: { id, userId }, include });
    if (!row) throw notFound('Transaction not found');
    return row;
  }

  function whereFor(userId: number, f: Omit<TxnFilter, 'page' | 'pageSize'>): Prisma.TxnWhereInput {
    const and: Prisma.TxnWhereInput[] = [{ userId }];
    if (f.status !== 'ALL') and.push({ status: f.status ?? 'ACTIVE' });
    if (f.from) and.push({ txnDate: { gte: dateFromISO(f.from) } });
    if (f.to) and.push({ txnDate: { lte: dateFromISO(f.to) } });
    if (f.accountId)
      and.push({
        OR: [{ financialAccountId: f.accountId }, { toFinancialAccountId: f.accountId }],
      });
    if (f.categoryId)
      and.push({
        OR: [{ categoryId: f.categoryId }, { splits: { some: { categoryId: f.categoryId } } }],
      });
    if (f.kind) and.push({ kind: f.kind });
    if (f.scope)
      and.push({
        OR: [{ scope: f.scope }, { scope: 'SPLIT', splits: { some: { scope: f.scope } } }],
      });
    if (f.q) {
      const q = f.q.trim();
      and.push({
        OR: [
          { description: { contains: q } },
          { counterparty: { contains: q } },
          { reference: { contains: q } },
          { notes: { contains: q } },
        ],
      });
    }
    return { AND: and };
  }

  return {
    async list(userId: number, f: TxnFilter) {
      const where = whereFor(userId, f);
      const [rows, total, sums] = await Promise.all([
        db.txn.findMany({
          where,
          include,
          orderBy: [{ txnDate: 'desc' }, { id: 'desc' }],
          skip: (f.page - 1) * f.pageSize,
          take: f.pageSize,
        }),
        db.txn.count({ where }),
        db.txn.groupBy({
          by: ['kind'],
          where: { AND: [where, { status: 'ACTIVE' }] },
          _sum: { amount: true },
        }),
      ]);
      const sumOf = (kind: string) =>
        sums.find((s) => s.kind === kind)?._sum.amount?.toFixed(2) ?? '0.00';
      return {
        items: rows.map(view),
        total,
        page: f.page,
        pageSize: f.pageSize,
        summary: {
          income: sumOf('INCOME'),
          expense: sumOf('EXPENSE'),
          transfer: sumOf('TRANSFER'),
        },
      };
    },

    async get(userId: number, id: number): Promise<TxnView> {
      return view(await getRow(userId, id));
    },

    /**
     * Creates a transaction inside the caller's DB transaction (used by bank imports).
     * Same validation and ledger posting as a manual entry.
     */
    async insertInTx(
      tx: Db,
      userId: number,
      input: TxnInput,
      extras: { importBatchId?: number; dedupeHash?: string; source?: 'TXN' | 'IMPORT' } = {},
      ip?: string | null,
    ): Promise<number> {
      const lines = await buildLines(tx, userId, input);
      const txn = await tx.txn.create({
        data: {
          userId,
          ...rowData(input),
          importBatchId: extras.importBatchId ?? null,
          dedupeHash: extras.dedupeHash ?? null,
        },
      });
      if (input.kind !== 'TRANSFER' && input.scope === 'SPLIT') {
        await tx.txnSplit.createMany({
          data: input.splits.map((s) => ({
            txnId: txn.id,
            scope: s.scope,
            categoryId: s.categoryId,
            amount: s.amount,
            memo: s.memo,
          })),
        });
      }
      const entryId = await postEntry(tx, {
        userId,
        entryDate: input.txnDate,
        narration: await narrationFor(tx, userId, input),
        source: extras.source ?? 'TXN',
        sourceId: String(txn.id),
        lines,
        ip,
      });
      await tx.txn.update({ where: { id: txn.id }, data: { journalEntryId: entryId } });
      return txn.id;
    },

    async create(userId: number, input: TxnInput, ip?: string | null): Promise<TxnView> {
      const id = await db.$transaction(
        async (tx) => {
          const txnId = await this.insertInTx(tx, userId, input, {}, ip);
          await writeAudit(tx, {
            userId,
            action: 'CREATE',
            entity: 'Txn',
            entityId: txnId,
            after: { ...input },
            ip,
          });
          return txnId;
        },
        { timeout: 20_000 },
      );
      return this.get(userId, id);
    },

    async update(
      userId: number,
      id: number,
      input: TxnInput,
      ip?: string | null,
    ): Promise<TxnView> {
      await db.$transaction(
        async (tx) => {
          const before = await tx.txn.findFirst({
            where: { id, userId },
            include: { splits: true },
          });
          if (!before) throw notFound('Transaction not found');
          if (before.status !== 'ACTIVE') throw conflict('A reversed transaction cannot be edited');
          // Also stops editing loan/adjustment transactions here: their kinds are never INCOME/EXPENSE/TRANSFER.
          if (before.kind !== input.kind)
            throw badRequest(
              'The type of a transaction cannot be changed. Reverse it and add a new one.',
            );

          const lines = await buildLines(tx, userId, input);
          if (before.journalEntryId) {
            await reverseEntry(tx, {
              userId,
              entryId: before.journalEntryId,
              reason: `Edited transaction #${id}`,
              today: today(),
              ip,
            });
          }
          await tx.txnSplit.deleteMany({ where: { txnId: id } });
          if (input.kind !== 'TRANSFER' && input.scope === 'SPLIT') {
            await tx.txnSplit.createMany({
              data: input.splits.map((s) => ({
                txnId: id,
                scope: s.scope,
                categoryId: s.categoryId,
                amount: s.amount,
                memo: s.memo,
              })),
            });
          }
          const entryId = await postEntry(tx, {
            userId,
            entryDate: input.txnDate,
            narration: await narrationFor(tx, userId, input),
            source: 'TXN',
            sourceId: String(id),
            lines,
            ip,
          });
          await tx.txn.update({
            where: { id },
            data: { ...rowData(input), journalEntryId: entryId },
          });
          await writeAudit(tx, {
            userId,
            action: 'UPDATE',
            entity: 'Txn',
            entityId: id,
            before,
            after: { ...input },
            ip,
          });
        },
        { timeout: 20_000 },
      );
      return this.get(userId, id);
    },

    /** Cancels a transaction. The record stays (marked REVERSED) and the ledger gets a mirror entry. */
    async reverse(
      userId: number,
      id: number,
      reason: string,
      ip?: string | null,
    ): Promise<TxnView> {
      await db.$transaction(
        async (tx) => {
          const row = await tx.txn.findFirst({ where: { id, userId } });
          if (!row) throw notFound('Transaction not found');
          if (row.status !== 'ACTIVE') throw conflict('This transaction is already reversed');
          if (row.journalEntryId) {
            await reverseEntry(tx, {
              userId,
              entryId: row.journalEntryId,
              reason: reason || `Transaction #${id} reversed`,
              today: today(),
              ip,
            });
          }
          const claimed = await tx.txn.updateMany({
            where: { id, status: 'ACTIVE' },
            data: { status: 'REVERSED' },
          });
          if (claimed.count !== 1) throw conflict('This transaction is already reversed');
          await writeAudit(tx, {
            userId,
            action: 'REVERSE',
            entity: 'Txn',
            entityId: id,
            after: { reason },
            ip,
          });
        },
        { timeout: 20_000 },
      );
      return this.get(userId, id);
    },
  };
}

export type TransactionsService = ReturnType<typeof createTransactionsService>;
