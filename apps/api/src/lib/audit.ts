import type { Prisma } from '@prisma/client';

/** Fields never written to the audit log. */
const SENSITIVE_KEYS = new Set(['passwordHash', 'password', 'totpSecretEnc', 'token', 'totp']);

function snapshot(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value, (key, v: unknown) => {
    if (SENSITIVE_KEYS.has(key)) return undefined;
    if (typeof v === 'bigint') return v.toString();
    // Prisma.Decimal and decimal.js both serialise via toJSON -> string, which is what we want.
    return v;
  });
}

export interface AuditInput {
  userId: number | null;
  action: string;
  entity: string;
  entityId?: string | number | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

/** Appends an audit record. Call inside the same transaction as the change it describes. */
export async function writeAudit(db: Prisma.TransactionClient, input: AuditInput): Promise<void> {
  await db.auditLog.create({
    data: {
      userId: input.userId,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId == null ? null : String(input.entityId),
      before: snapshot(input.before),
      after: snapshot(input.after),
      ip: input.ip ?? null,
    },
  });
}
