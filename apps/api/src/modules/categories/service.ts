// Categories (Fuel, Salary, Material purchase...). Each posts to its own income/expense ledger
// account, created under the matching group: personal income 4000, business income 4500,
// personal expenses 5000, business expenses 6000. "BOTH" categories live under the personal group.
import type { PrismaClient } from '@prisma/client';
import type { CategoryKind, CategoryScope } from '@findesk/shared';
import { writeAudit } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/errors';

const GROUP_CODE: Record<CategoryKind, Record<'PERSONAL' | 'BUSINESS', string>> = {
  INCOME: { PERSONAL: '4000', BUSINESS: '4500' },
  EXPENSE: { PERSONAL: '5000', BUSINESS: '6000' },
};

export interface CategoryView {
  id: number;
  name: string;
  kind: CategoryKind;
  scope: CategoryScope;
  isSystem: boolean;
  isActive: boolean;
}

export function createCategoriesService(db: PrismaClient) {
  const toView = (c: {
    id: number;
    name: string;
    kind: string;
    scope: string;
    isSystem: boolean;
    isActive: boolean;
  }): CategoryView => ({
    id: c.id,
    name: c.name,
    kind: c.kind as CategoryKind,
    scope: c.scope as CategoryScope,
    isSystem: c.isSystem,
    isActive: c.isActive,
  });

  return {
    async list(userId: number, opts: { includeArchived?: boolean } = {}): Promise<CategoryView[]> {
      const rows = await db.category.findMany({
        where: { userId, ...(opts.includeArchived ? {} : { isActive: true }) },
        orderBy: [{ kind: 'asc' }, { name: 'asc' }],
      });
      return rows.map(toView);
    },

    async create(
      userId: number,
      input: { name: string; kind: CategoryKind; scope: CategoryScope },
      ip?: string | null,
    ): Promise<CategoryView> {
      const exists = await db.category.findFirst({
        where: { userId, kind: input.kind, parentId: null, name: input.name },
      });
      if (exists)
        throw conflict(
          `A ${input.kind.toLowerCase()} category named "${input.name}" already exists`,
        );

      const created = await db.$transaction(async (tx) => {
        const homeScope = input.scope === 'BUSINESS' ? 'BUSINESS' : 'PERSONAL';
        const parent = await tx.ledgerAccount.findFirst({
          where: { userId, code: GROUP_CODE[input.kind][homeScope] },
        });
        if (!parent) throw new Error('Default chart of accounts is missing');
        const siblings = await tx.ledgerAccount.count({
          where: { userId, parentId: parent.id, code: { startsWith: `${parent.code}-` } },
        });
        const ledger = await tx.ledgerAccount.create({
          data: {
            userId,
            code: `${parent.code}-${String(siblings + 1).padStart(3, '0')}`,
            name: input.name,
            type: input.kind,
            scope: homeScope,
            parentId: parent.id,
          },
        });
        const category = await tx.category.create({
          data: {
            userId,
            name: input.name,
            kind: input.kind,
            scope: input.scope,
            ledgerAccountId: ledger.id,
          },
        });
        await writeAudit(tx, {
          userId,
          action: 'CREATE',
          entity: 'Category',
          entityId: category.id,
          after: category,
          ip,
        });
        return category;
      });
      return toView(created);
    },

    /** Rename or archive. System categories (used by automatic postings) cannot be archived. */
    async update(
      userId: number,
      id: number,
      input: { name?: string; isActive?: boolean },
      ip?: string | null,
    ): Promise<CategoryView> {
      const before = await db.category.findFirst({ where: { id, userId } });
      if (!before) throw notFound('Category not found');
      if (input.isActive === false && before.isSystem)
        throw badRequest('This category is used by FinDesk itself and cannot be archived');
      if (input.name && input.name !== before.name) {
        const clash = await db.category.findFirst({
          where: { userId, kind: before.kind, parentId: null, name: input.name, id: { not: id } },
        });
        if (clash) throw conflict(`A category named "${input.name}" already exists`);
      }
      const after = await db.$transaction(async (tx) => {
        const updated = await tx.category.update({
          where: { id },
          data: { name: input.name, isActive: input.isActive },
        });
        if (input.name)
          await tx.ledgerAccount.update({
            where: { id: before.ledgerAccountId },
            data: { name: input.name },
          });
        await writeAudit(tx, {
          userId,
          action: 'UPDATE',
          entity: 'Category',
          entityId: id,
          before,
          after: updated,
          ip,
        });
        return updated;
      });
      return toView(after);
    },
  };
}

export type CategoriesService = ReturnType<typeof createCategoriesService>;
