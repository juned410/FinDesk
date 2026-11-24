// Bank statement import: upload -> preview (parsed, de-duplicated, auto-classified) -> commit.
// The file itself is never stored: only a hash of it and the parsed rows are kept.
import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { PaymentMode, Scope } from '@findesk/shared';
import { writeAudit } from '../../lib/audit';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors';
import { dateFromISO, isoFromDate } from '../../ledger/posting';
import type { TransactionsService, TxnInput } from '../transactions/service';
import { classifyLine, type PayeeHistory, type RuleLike } from './classify';
import {
  counterpartyFrom,
  dedupeHash,
  detectMapping,
  merchantKey,
  parseRows,
  readGrid,
  type ColumnMapping,
  type DateFormat,
  type AmountMode,
} from './parse';

type Db = Prisma.TransactionClient;

export interface RowDecision {
  rowId: number;
  kind: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  categoryId: number | null;
  scope: Scope;
  otherAccountId: number | null;
  remember: boolean;
}

const chunk = <T>(arr: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(arr.length / size) }, (_, i) =>
    arr.slice(i * size, i * size + size),
  );

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
};

function profileToMapping(p: {
  headerRow: number;
  dateColumn: string;
  dateFormat: string;
  descriptionColumn: string;
  amountMode: string;
  debitColumn: string | null;
  creditColumn: string | null;
  amountColumn: string | null;
  typeColumn: string | null;
  balanceColumn: string | null;
  referenceColumn: string | null;
}): ColumnMapping {
  return {
    headerRow: p.headerRow,
    dateColumn: p.dateColumn,
    dateFormat: p.dateFormat as DateFormat,
    descriptionColumn: p.descriptionColumn,
    amountMode: p.amountMode as AmountMode,
    debitColumn: p.debitColumn,
    creditColumn: p.creditColumn,
    amountColumn: p.amountColumn,
    typeColumn: p.typeColumn,
    balanceColumn: p.balanceColumn,
    referenceColumn: p.referenceColumn,
  };
}

/** A saved mapping fits a file if every column it names is in the file's header row. */
function mappingFits(grid: string[][], m: ColumnMapping): boolean {
  const headers = grid[m.headerRow - 1];
  if (!headers) return false;
  const needed = [
    m.dateColumn,
    m.descriptionColumn,
    m.debitColumn,
    m.creditColumn,
    m.amountColumn,
    m.typeColumn,
  ].filter((c): c is string => Boolean(c));
  return needed.every((c) => headers.includes(c));
}

export function createImportsService(db: PrismaClient, txns: TransactionsService) {
  async function getProfileFor(
    tx: Db,
    userId: number,
    mapping: ColumnMapping,
    name: string,
  ): Promise<number> {
    const data = { ...mapping };
    const existing = await tx.importProfile.findFirst({ where: { userId, ...data } });
    if (existing) return existing.id;
    const created = await tx.importProfile.create({
      data: { userId, name: name.slice(0, 100), ...data },
    });
    return created.id;
  }

  async function batchView(userId: number, id: number) {
    const batch = await db.importBatch.findFirst({
      where: { id, userId },
      include: {
        financialAccount: { select: { id: true, name: true, kind: true } },
        profile: true,
        rows: { orderBy: { rowNumber: 'asc' } },
      },
    });
    if (!batch) throw notFound('Import not found');
    const dupIds = batch.rows.map((r) => r.duplicateOfTxnId).filter((v): v is number => v !== null);
    const dups = dupIds.length
      ? await db.txn.findMany({
          where: { id: { in: dupIds }, userId },
          select: { id: true, txnDate: true, description: true, amount: true, kind: true },
        })
      : [];
    const sameFileBefore = await db.importBatch.count({
      where: {
        userId,
        financialAccountId: batch.financialAccountId,
        fileHash: batch.fileHash,
        status: 'COMMITTED',
        id: { not: batch.id },
      },
    });
    return {
      id: batch.id,
      status: batch.status,
      fileName: batch.fileName,
      account: batch.financialAccount,
      mapping: batch.profile ? profileToMapping(batch.profile) : null,
      counts: {
        rows: batch.rowCount,
        new: batch.newCount,
        duplicate: batch.duplicateCount,
        error: batch.errorCount,
        imported: batch.importedCount,
      },
      sameFileImportedBefore: sameFileBefore > 0,
      createdAt: batch.createdAt.toISOString(),
      committedAt: batch.committedAt?.toISOString() ?? null,
      rows: batch.rows.map((r) => {
        const dup = dups.find((d) => d.id === r.duplicateOfTxnId);
        return {
          id: r.id,
          rowNumber: r.rowNumber,
          txnDate: r.txnDate ? isoFromDate(r.txnDate) : null,
          description: r.description ?? '',
          direction: r.direction as 'IN' | 'OUT' | null,
          amount: r.amount?.toFixed(2) ?? null,
          balance: r.balance?.toFixed(2) ?? null,
          reference: r.reference,
          status: r.status,
          error: r.error,
          txnId: r.txnId,
          suggestion: {
            kind: r.suggestedKind,
            categoryId: r.suggestedCategoryId,
            scope: r.suggestedScope,
            otherAccountId: r.suggestedToAccountId,
            paymentMode: r.paymentMode,
            ruleId: r.ruleId,
            source: r.suggestionSource,
          },
          /** Payee key, so the review screen can apply one correction to the same payee's other lines */
          merchant: r.description ? merchantKey(r.description) : null,
          duplicateOf: dup
            ? {
                id: dup.id,
                txnDate: isoFromDate(dup.txnDate),
                description: dup.description,
                amount: dup.amount.toFixed(2),
                kind: dup.kind,
              }
            : null,
        };
      }),
    };
  }

  return {
    batchView,

    async list(userId: number) {
      const rows = await db.importBatch.findMany({
        where: { userId, status: { not: 'CANCELLED' } },
        include: { financialAccount: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      return rows.map((b) => ({
        id: b.id,
        status: b.status,
        fileName: b.fileName,
        account: b.financialAccount,
        rowCount: b.rowCount,
        importedCount: b.importedCount,
        duplicateCount: b.duplicateCount,
        errorCount: b.errorCount,
        createdAt: b.createdAt.toISOString(),
        committedAt: b.committedAt?.toISOString() ?? null,
      }));
    },

    /** Reads a statement and prepares a preview. Nothing is posted to the books yet. */
    async preview(
      userId: number,
      input: { accountId: number; fileName: string; buffer: Buffer; mapping?: ColumnMapping },
    ) {
      const account = await db.financialAccount.findFirst({
        where: { id: input.accountId, userId },
      });
      if (!account) throw badRequest('Choose the account this statement belongs to');
      if (!account.isActive) throw badRequest(`${account.name} is closed`);

      let grid: string[][];
      try {
        grid = readGrid(input.buffer, input.fileName);
      } catch {
        throw badRequest(
          'Could not read this file. Export the statement as CSV, XLS or XLSX and try again.',
        );
      }
      if (grid.length === 0) throw badRequest('The file is empty');

      // Mapping: the one sent by the user, else the last one used for this account, else detect.
      let mapping = input.mapping;
      if (!mapping) {
        const last = await db.importBatch.findFirst({
          where: {
            userId,
            financialAccountId: account.id,
            status: 'COMMITTED',
            profileId: { not: null },
          },
          orderBy: { committedAt: 'desc' },
          include: { profile: true },
        });
        const saved = last?.profile ? profileToMapping(last.profile) : null;
        mapping = saved && mappingFits(grid, saved) ? saved : (detectMapping(grid) ?? undefined);
      }
      if (!mapping) {
        throw new AppError(
          422,
          'MAPPING_REQUIRED',
          'Could not find the columns automatically. Please choose them.',
          {
            sampleRows: grid.slice(0, 25),
          },
        );
      }

      let parsed;
      try {
        parsed = parseRows(grid, mapping);
      } catch (err) {
        throw new AppError(
          422,
          'MAPPING_REQUIRED',
          err instanceof Error ? err.message : 'Check the column choices',
          {
            sampleRows: grid.slice(0, 25),
          },
        );
      }
      if (parsed.length === 0) throw badRequest('No transactions were found in this file');

      // Identity hashes, numbering identical lines within the file.
      const seen = new Map<string, number>();
      const withHash = parsed.map((r) => {
        if (r.error || !r.txnDate || !r.direction || !r.amount)
          return { row: r, hash: null as string | null };
        const base = [
          r.txnDate,
          r.direction,
          r.amount,
          r.description.toUpperCase(),
          r.reference ?? '',
        ].join('|');
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        return {
          row: r,
          hash: dedupeHash(
            account.id,
            {
              txnDate: r.txnDate,
              direction: r.direction,
              amount: r.amount,
              description: r.description,
              reference: r.reference,
            },
            n,
          ),
        };
      });

      const hashes = withHash.map((h) => h.hash).filter((h): h is string => h !== null);
      const already = new Set<string>();
      for (const part of chunk(hashes, 500)) {
        const found = await db.txn.findMany({
          where: {
            userId,
            financialAccountId: account.id,
            status: 'ACTIVE',
            dedupeHash: { in: part },
          },
          select: { dedupeHash: true },
        });
        found.forEach((f) => f.dedupeHash && already.add(f.dedupeHash));
      }

      // Possible duplicates of entries made by hand (or the other side of a transfer already imported).
      const dates = withHash
        .map((h) => h.row.txnDate)
        .filter((d): d is string => d !== null)
        .sort();
      const candidates = dates.length
        ? await db.txn.findMany({
            where: {
              userId,
              status: 'ACTIVE',
              OR: [{ financialAccountId: account.id }, { toFinancialAccountId: account.id }],
              txnDate: { gte: addDays(dates[0]!, -3), lte: addDays(dates[dates.length - 1]!, 3) },
            },
            select: {
              id: true,
              txnDate: true,
              amount: true,
              direction: true,
              financialAccountId: true,
              toFinancialAccountId: true,
              dedupeHash: true,
            },
          })
        : [];
      const usedCandidates = new Set<number>();

      const [rules, categories, accounts] = await Promise.all([
        db.categoryRule.findMany({ where: { userId, isActive: true } }),
        db.category.findMany({ where: { userId } }),
        db.financialAccount.findMany({ where: { userId } }),
      ]);
      const ruleLikes: RuleLike[] = rules.map((r) => ({
        ...r,
        amountMin: r.amountMin?.toString() ?? null,
        amountMax: r.amountMax?.toString() ?? null,
      }));

      // Learn from history: the category most recently used for each payee.
      const past = await db.txn.findMany({
        where: {
          userId,
          status: 'ACTIVE',
          kind: { in: ['INCOME', 'EXPENSE'] },
          categoryId: { not: null },
          scope: { in: ['PERSONAL', 'BUSINESS'] },
        },
        select: { description: true, counterparty: true, categoryId: true, scope: true },
        orderBy: [{ txnDate: 'desc' }, { id: 'desc' }],
        take: 3000,
      });
      const history: PayeeHistory = new Map();
      for (const t of past) {
        const text = t.description || t.counterparty;
        if (!text || !t.categoryId) continue;
        const key = merchantKey(text);
        if (key.length >= 3 && !history.has(key)) {
          history.set(key, { categoryId: t.categoryId, scope: t.scope as Scope });
        }
      }

      const fileHash = createHash('sha256').update(input.buffer).digest('hex');
      const batchId = await db.$transaction(
        async (tx) => {
          // Only one open preview per account.
          await tx.importBatch.updateMany({
            where: { userId, financialAccountId: account.id, status: 'PREVIEW' },
            data: { status: 'CANCELLED' },
          });
          const profileId = await getProfileFor(
            tx,
            userId,
            mapping,
            account.institution ?? account.name,
          );
          const rowsData = withHash.map(({ row, hash }) => {
            let status = row.error ? 'ERROR' : 'NEW';
            let duplicateOfTxnId: number | null = null;
            if (status === 'NEW' && hash && already.has(hash)) status = 'DUPLICATE';
            if (status === 'NEW' && row.txnDate && row.amount) {
              const rowDate = dateFromISO(row.txnDate).getTime();
              const match = candidates.find((c) => {
                if (usedCandidates.has(c.id) || c.dedupeHash === hash) return false;
                const relDir = c.financialAccountId === account.id ? c.direction : 'IN';
                return (
                  relDir === row.direction &&
                  c.amount.toFixed(2) === row.amount &&
                  Math.abs(c.txnDate.getTime() - rowDate) <= 3 * 86_400_000
                );
              });
              if (match) {
                usedCandidates.add(match.id);
                status = 'DUPLICATE';
                duplicateOfTxnId = match.id;
              }
            }
            const suggestion =
              row.direction && row.amount
                ? classifyLine(
                    {
                      description: row.description,
                      reference: row.reference,
                      direction: row.direction,
                      amount: row.amount,
                    },
                    {
                      account,
                      accounts,
                      rules: ruleLikes,
                      categories,
                      counterparty: counterpartyFrom(row.description),
                      merchant: merchantKey(row.description),
                      history,
                    },
                  )
                : null;
            return {
              rowNumber: row.rowNumber,
              rawJson: JSON.stringify(row.raw),
              txnDate: row.txnDate ? dateFromISO(row.txnDate) : null,
              description: row.description.slice(0, 500) || null,
              direction: row.direction,
              amount: row.amount,
              balance: row.balance,
              reference: row.reference?.slice(0, 100) ?? null,
              dedupeHash: hash,
              status,
              error: row.error?.slice(0, 500) ?? null,
              suggestedCategoryId: suggestion?.categoryId ?? null,
              suggestedScope: suggestion?.scope ?? null,
              suggestedKind: suggestion?.kind ?? null,
              suggestedToAccountId: suggestion?.otherAccountId ?? null,
              paymentMode: suggestion?.paymentMode ?? null,
              duplicateOfTxnId,
              ruleId: suggestion?.ruleId ?? null,
              suggestionSource: suggestion?.source ?? null,
            };
          });
          const count = (s: string) => rowsData.filter((r) => r.status === s).length;
          const batch = await tx.importBatch.create({
            data: {
              userId,
              financialAccountId: account.id,
              profileId,
              fileName: input.fileName.slice(0, 260),
              fileHash,
              status: 'PREVIEW',
              rowCount: rowsData.length,
              newCount: count('NEW'),
              duplicateCount: count('DUPLICATE'),
              errorCount: count('ERROR'),
            },
          });
          for (const part of chunk(rowsData, 200)) {
            await tx.importRow.createMany({ data: part.map((r) => ({ ...r, batchId: batch.id })) });
          }
          return batch.id;
        },
        { timeout: 120_000 },
      );
      // The first lines of the file, so the user can correct the column choices if needed.
      return { ...(await batchView(userId, batchId)), sampleRows: grid.slice(0, 25) };
    },

    /** Creates transactions for the chosen rows; everything else is marked skipped. */
    async commit(userId: number, batchId: number, decisions: RowDecision[], ip?: string | null) {
      await db.$transaction(
        async (tx) => {
          const claimed = await tx.importBatch.updateMany({
            where: { id: batchId, userId, status: 'PREVIEW' },
            data: { status: 'COMMITTED', committedAt: new Date() },
          });
          if (claimed.count !== 1) {
            const exists = await tx.importBatch.findFirst({ where: { id: batchId, userId } });
            if (!exists) throw notFound('Import not found');
            throw conflict('This import was already completed or cancelled');
          }
          const batch = await tx.importBatch.findUniqueOrThrow({ where: { id: batchId } });
          const rows = await tx.importRow.findMany({ where: { batchId } });
          const byId = new Map(rows.map((r) => [r.id, r]));
          const existingRules = await tx.categoryRule.findMany({
            where: { userId, isActive: true },
          });
          const ruleHits = new Map<number, number>();
          let imported = 0;

          for (const d of decisions) {
            const row = byId.get(d.rowId);
            if (!row) throw badRequest(`Row ${d.rowId} is not part of this import`);
            if (row.status === 'ERROR' || !row.txnDate || !row.amount || !row.direction) {
              throw badRequest(`Row ${row.rowNumber} has an error and cannot be imported`);
            }
            if (d.kind === 'INCOME' && row.direction !== 'IN') {
              throw badRequest(`Row ${row.rowNumber}: money going out cannot be income`);
            }
            if (d.kind === 'EXPENSE' && row.direction !== 'OUT') {
              throw badRequest(
                `Row ${row.rowNumber}: money coming in cannot be an expense (use "Refund & cashback" income)`,
              );
            }
            const description = (row.description ?? '').slice(0, 500);
            const isTransfer = d.kind === 'TRANSFER';
            if (isTransfer && !d.otherAccountId)
              throw badRequest(`Row ${row.rowNumber}: choose the other account of the transfer`);
            if (!isTransfer && !d.categoryId)
              throw badRequest(`Row ${row.rowNumber}: choose a category`);

            const input: TxnInput = {
              kind: d.kind,
              txnDate: isoFromDate(row.txnDate),
              amount: row.amount.toFixed(2),
              financialAccountId:
                isTransfer && row.direction === 'IN' ? d.otherAccountId! : batch.financialAccountId,
              toFinancialAccountId: isTransfer
                ? row.direction === 'IN'
                  ? batch.financialAccountId
                  : d.otherAccountId
                : null,
              categoryId: isTransfer ? null : d.categoryId,
              scope: isTransfer ? 'PERSONAL' : d.scope,
              splits: [],
              paymentMode: (row.paymentMode as PaymentMode | null) ?? null,
              counterparty: counterpartyFrom(description),
              description: description || null,
              reference: row.reference,
              notes: null,
            };
            let txnId: number;
            try {
              txnId = await txns.insertInTx(
                tx,
                userId,
                input,
                // Incoming transfers are stored on the other account; keep no hash there.
                {
                  importBatchId: batchId,
                  dedupeHash:
                    isTransfer && row.direction === 'IN'
                      ? undefined
                      : (row.dedupeHash ?? undefined),
                  source: 'IMPORT',
                },
                ip,
              );
            } catch (err) {
              if (err instanceof AppError) {
                throw new AppError(
                  err.status,
                  err.code,
                  `Row ${row.rowNumber}: ${err.message}`,
                  err.details,
                );
              }
              throw err;
            }
            await tx.importRow.update({
              where: { id: row.id },
              data: { status: 'IMPORTED', txnId },
            });
            imported++;

            if (row.ruleId && row.suggestedCategoryId === d.categoryId) {
              ruleHits.set(row.ruleId, (ruleHits.get(row.ruleId) ?? 0) + 1);
            }
            if (d.remember && !isTransfer && d.categoryId) {
              const pattern = merchantKey(description);
              const dup = existingRules.find(
                (r) =>
                  r.pattern === pattern &&
                  r.direction === row.direction &&
                  r.matchType === 'CONTAINS',
              );
              if (dup) {
                if (dup.categoryId !== d.categoryId || dup.scope !== d.scope) {
                  await tx.categoryRule.update({
                    where: { id: dup.id },
                    data: { categoryId: d.categoryId, scope: d.scope },
                  });
                  dup.categoryId = d.categoryId;
                  dup.scope = d.scope;
                }
              } else if (pattern.length >= 3) {
                const rule = await tx.categoryRule.create({
                  data: {
                    userId,
                    name: pattern,
                    matchField: 'DESCRIPTION',
                    matchType: 'CONTAINS',
                    pattern,
                    direction: row.direction,
                    categoryId: d.categoryId,
                    scope: d.scope,
                    priority: 100,
                  },
                });
                existingRules.push(rule);
              }
            }
          }

          for (const [ruleId, hits] of ruleHits) {
            await tx.categoryRule.update({
              where: { id: ruleId },
              data: { hitCount: { increment: hits } },
            });
          }
          const decided = new Set(decisions.map((d) => d.rowId));
          await tx.importRow.updateMany({
            where: { batchId, id: { notIn: [...decided] }, status: { in: ['NEW', 'DUPLICATE'] } },
            data: { status: 'SKIPPED' },
          });
          await tx.importBatch.update({
            where: { id: batchId },
            data: { importedCount: imported },
          });
          await writeAudit(tx, {
            userId,
            action: 'IMPORT',
            entity: 'ImportBatch',
            entityId: batchId,
            after: { imported, fileName: batch.fileName },
            ip,
          });
        },
        { timeout: 300_000, maxWait: 10_000 },
      );
      return batchView(userId, batchId);
    },

    async cancel(userId: number, batchId: number) {
      const res = await db.importBatch.updateMany({
        where: { id: batchId, userId, status: 'PREVIEW' },
        data: { status: 'CANCELLED' },
      });
      if (res.count !== 1) throw conflict('Only an unfinished import can be cancelled');
    },

    // ─────────── Category rules ("remember this") ───────────

    async listRules(userId: number) {
      const rules = await db.categoryRule.findMany({
        where: { userId },
        include: { category: { select: { id: true, name: true } } },
        orderBy: [{ isActive: 'desc' }, { hitCount: 'desc' }, { id: 'desc' }],
      });
      return rules.map((r) => ({
        id: r.id,
        pattern: r.pattern,
        matchType: r.matchType,
        direction: r.direction,
        category: r.category,
        scope: r.scope,
        hitCount: r.hitCount,
        isActive: r.isActive,
        createdAt: r.createdAt.toISOString(),
      }));
    },

    async setRuleActive(userId: number, id: number, isActive: boolean) {
      const res = await db.categoryRule.updateMany({ where: { id, userId }, data: { isActive } });
      if (res.count !== 1) throw notFound('Rule not found');
    },
  };
}

export type ImportsService = ReturnType<typeof createImportsService>;
