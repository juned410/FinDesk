import type { PrismaClient } from '@prisma/client';

/**
 * Deletes all rows from the test database so a test file starts clean.
 * Refuses to run unless connected to a database whose name ends in `_test`.
 */
export async function resetTestData(db: PrismaClient): Promise<void> {
  const [row] = await db.$queryRaw<{ name: string }[]>`SELECT DB_NAME() AS name`;
  if (!row || !/_test$/i.test(row.name)) {
    throw new Error(`Refusing to clear data: connected to "${row?.name}", not a *_test database`);
  }
  // Break self-references first, then delete children before parents.
  await db.$transaction([
    db.journalEntry.updateMany({ data: { reversalOfId: null } }),
    db.category.updateMany({ data: { parentId: null } }),
    db.ledgerAccount.updateMany({ data: { parentId: null } }),
    db.importRow.deleteMany(),
    db.loanPayment.deleteMany(),
    db.loanScenario.deleteMany(),
    db.loanRateChange.deleteMany(),
    db.recurringPayment.deleteMany(),
    db.txnSplit.deleteMany(),
    db.txn.deleteMany(),
    db.importBatch.deleteMany(),
    db.importProfile.deleteMany(),
    db.journalLine.deleteMany(),
    db.journalEntry.deleteMany(),
    db.loan.deleteMany(),
    db.budget.deleteMany(),
    db.goal.deleteMany(),
    db.categoryRule.deleteMany(),
    db.category.deleteMany(),
    db.financialAccount.deleteMany(),
    db.ledgerAccount.deleteMany(),
    db.appSetting.deleteMany(),
    db.session.deleteMany(),
    db.auditLog.deleteMany(),
    db.user.deleteMany(),
  ]);
}
