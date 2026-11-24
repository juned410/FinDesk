// Financial accounts: bank, cash, credit card and wallet.
// Each account owns one child ledger account (e.g. "1100-003 HDFC Savings" under Bank accounts).
// Its balance is never stored: it is always the sum of that ledger account's journal lines.
import type { Prisma, PrismaClient } from '@prisma/client';
import { D } from '@findesk/finance-engine';
import type { FinancialAccountKind, ISODate, Scope } from '@findesk/shared';
import { writeAudit } from '../../lib/audit';
import { conflict, notFound } from '../../lib/errors';
import { isoDateInIndia } from '../../lib/schemas';
import { openingBalanceLines } from '../../ledger/journal';
import {
  isoFromDate,
  loadSystemRefs,
  postEntry,
  reverseEntry,
  type SystemRefs,
} from '../../ledger/posting';

type Db = Prisma.TransactionClient;

export interface AccountInput {
  kind: FinancialAccountKind;
  name: string;
  institution: string | null;
  last4: string | null;
  ifsc: string | null;
  scope: Scope;
  openingBalance: string;
  openingDate: ISODate;
  notes: string | null;
}

export type AccountUpdate = Partial<Omit<AccountInput, 'kind' | 'scope'>>;

/** Credit cards are liabilities (balance = amount owed); everything else is an asset. */
export const natureOf = (kind: string): 'ASSET' | 'LIABILITY' =>
  kind === 'CREDIT_CARD' ? 'LIABILITY' : 'ASSET';

function groupFor(kind: FinancialAccountKind, refs: SystemRefs): number {
  switch (kind) {
    case 'BANK':
      return refs.groups.bank;
    case 'CASH':
      return refs.groups.cash;
    case 'WALLET':
      return refs.groups.wallet;
    case 'CREDIT_CARD':
      return refs.groups.creditCard;
  }
}

/** Natural balances (assets: debit − credit; liabilities: credit − debit) for ledger accounts. */
export async function ledgerBalances(
  db: Db,
  ledgerAccountIds: number[],
  asOf?: ISODate,
): Promise<Map<number, { debit: InstanceType<typeof D>; credit: InstanceType<typeof D> }>> {
  if (ledgerAccountIds.length === 0) return new Map();
  const rows = await db.journalLine.groupBy({
    by: ['ledgerAccountId'],
    where: {
      ledgerAccountId: { in: ledgerAccountIds },
      ...(asOf ? { entry: { entryDate: { lte: new Date(`${asOf}T00:00:00.000Z`) } } } : {}),
    },
    _sum: { debit: true, credit: true },
  });
  // Reversed entries keep their lines and have mirror-image reversal lines, so summing every
  // line gives the right figure without filtering on status.
  return new Map(
    rows.map((r) => [
      r.ledgerAccountId,
      {
        debit: new D(r._sum.debit?.toString() ?? '0'),
        credit: new D(r._sum.credit?.toString() ?? '0'),
      },
    ]),
  );
}

type AccountRow = Prisma.FinancialAccountGetPayload<object>;

function view(a: AccountRow, balances: Awaited<ReturnType<typeof ledgerBalances>>) {
  const sums = balances.get(a.ledgerAccountId);
  const debit = sums?.debit ?? new D(0);
  const credit = sums?.credit ?? new D(0);
  const nature = natureOf(a.kind);
  const balance = nature === 'ASSET' ? debit.minus(credit) : credit.minus(debit);
  return {
    id: a.id,
    kind: a.kind,
    nature,
    name: a.name,
    institution: a.institution,
    last4: a.last4,
    ifsc: a.ifsc,
    scope: a.scope,
    currency: a.currency,
    openingBalance: a.openingBalance.toFixed(2),
    openingDate: isoFromDate(a.openingDate),
    balance: balance.toFixed(2),
    isActive: a.isActive,
    notes: a.notes,
    createdAt: a.createdAt.toISOString(),
  };
}

export type AccountView = ReturnType<typeof view>;

export function createAccountsService(db: PrismaClient, now: () => Date = () => new Date()) {
  async function getRow(userId: number, id: number): Promise<AccountRow> {
    const row = await db.financialAccount.findFirst({ where: { id, userId } });
    if (!row) throw notFound('Account not found');
    return row;
  }

  async function postOpening(
    tx: Db,
    userId: number,
    account: AccountRow,
    refs: SystemRefs,
    ip?: string | null,
  ) {
    const lines = openingBalanceLines({
      account: { ledgerAccountId: account.ledgerAccountId, scope: account.scope as Scope },
      nature: natureOf(account.kind),
      amount: account.openingBalance.toString(),
      openingEquity: refs.openingEquity,
    });
    if (lines.length === 0) return;
    await postEntry(tx, {
      userId,
      entryDate: isoFromDate(account.openingDate),
      narration: `Opening balance - ${account.name}`,
      source: 'OPENING',
      sourceId: `FA:${account.id}`,
      lines,
      ip,
    });
  }

  return {
    async list(userId: number, opts: { includeClosed?: boolean } = {}): Promise<AccountView[]> {
      const rows = await db.financialAccount.findMany({
        where: { userId, ...(opts.includeClosed ? {} : { isActive: true }) },
        orderBy: [{ isActive: 'desc' }, { kind: 'asc' }, { name: 'asc' }],
      });
      const balances = await ledgerBalances(
        db,
        rows.map((r) => r.ledgerAccountId),
      );
      return rows.map((r) => view(r, balances));
    },

    async get(userId: number, id: number): Promise<AccountView> {
      const row = await getRow(userId, id);
      return view(row, await ledgerBalances(db, [row.ledgerAccountId]));
    },

    async create(userId: number, input: AccountInput, ip?: string | null): Promise<AccountView> {
      const id = await db.$transaction(
        async (tx) => {
          const refs = await loadSystemRefs(tx, userId);
          const parentId = groupFor(input.kind, refs);
          const parent = await tx.ledgerAccount.findUniqueOrThrow({ where: { id: parentId } });
          const siblings = await tx.ledgerAccount.count({ where: { userId, parentId } });
          const ledger = await tx.ledgerAccount.create({
            data: {
              userId,
              code: `${parent.code}-${String(siblings + 1).padStart(3, '0')}`,
              name: input.name,
              type: parent.type,
              scope: input.scope,
              parentId,
            },
          });
          const account = await tx.financialAccount.create({
            data: {
              userId,
              kind: input.kind,
              name: input.name,
              institution: input.institution,
              last4: input.last4,
              ifsc: input.ifsc,
              scope: input.scope,
              openingBalance: input.openingBalance,
              openingDate: new Date(`${input.openingDate}T00:00:00.000Z`),
              notes: input.notes,
              ledgerAccountId: ledger.id,
            },
          });
          await postOpening(tx, userId, account, refs, ip);
          await writeAudit(tx, {
            userId,
            action: 'CREATE',
            entity: 'FinancialAccount',
            entityId: account.id,
            after: account,
            ip,
          });
          return account.id;
        },
        { timeout: 20_000 },
      );
      return this.get(userId, id);
    },

    /**
     * Updates details. Changing the opening balance or date reverses the old opening entry and
     * posts a new one, so the history stays complete.
     */
    async update(
      userId: number,
      id: number,
      input: AccountUpdate,
      ip?: string | null,
    ): Promise<AccountView> {
      await db.$transaction(
        async (tx) => {
          const before = await tx.financialAccount.findFirst({ where: { id, userId } });
          if (!before) throw notFound('Account not found');
          const openingChanged =
            (input.openingBalance !== undefined &&
              !new D(input.openingBalance).eq(before.openingBalance.toString())) ||
            (input.openingDate !== undefined &&
              input.openingDate !== isoFromDate(before.openingDate));

          const after = await tx.financialAccount.update({
            where: { id },
            data: {
              name: input.name,
              institution: input.institution,
              last4: input.last4,
              ifsc: input.ifsc,
              notes: input.notes,
              openingBalance: input.openingBalance,
              openingDate: input.openingDate
                ? new Date(`${input.openingDate}T00:00:00.000Z`)
                : undefined,
            },
          });
          if (input.name && input.name !== before.name) {
            await tx.ledgerAccount.update({
              where: { id: before.ledgerAccountId },
              data: { name: input.name },
            });
          }
          if (openingChanged) {
            const old = await tx.journalEntry.findFirst({
              where: { userId, source: 'OPENING', sourceId: `FA:${id}`, status: 'POSTED' },
            });
            if (old) {
              await reverseEntry(tx, {
                userId,
                entryId: old.id,
                reason: 'Opening balance changed',
                today: isoDateInIndia(now()),
                ip,
              });
            }
            await postOpening(tx, userId, after, await loadSystemRefs(tx, userId), ip);
          }
          await writeAudit(tx, {
            userId,
            action: 'UPDATE',
            entity: 'FinancialAccount',
            entityId: id,
            before,
            after,
            ip,
          });
        },
        { timeout: 20_000 },
      );
      return this.get(userId, id);
    },

    /** Closing hides an account from pickers. Only allowed when its balance is zero. */
    async setActive(
      userId: number,
      id: number,
      active: boolean,
      ip?: string | null,
    ): Promise<AccountView> {
      const current = await this.get(userId, id);
      if (!active && !new D(current.balance).isZero()) {
        throw conflict(
          `Bring the balance to zero before closing (current balance ${current.balance}).`,
        );
      }
      const row = await getRow(userId, id);
      await db.$transaction([
        db.financialAccount.update({ where: { id }, data: { isActive: active } }),
        db.ledgerAccount.update({ where: { id: row.ledgerAccountId }, data: { isActive: active } }),
      ]);
      await writeAudit(db, {
        userId,
        action: active ? 'REOPEN' : 'CLOSE',
        entity: 'FinancialAccount',
        entityId: id,
        ip,
      });
      return this.get(userId, id);
    },
  };
}

export type AccountsService = ReturnType<typeof createAccountsService>;
