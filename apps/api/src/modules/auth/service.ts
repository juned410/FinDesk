// Authentication: one-time owner setup, password login, mandatory TOTP 2FA, DB-backed sessions,
// lockout after repeated failures, password change, and session management.
//
// Session states:
//   TOTP_SETUP_REQUIRED  password OK, 2FA not set up yet -> may only set up 2FA
//   TOTP_REQUIRED        password OK, 2FA set up        -> may only enter a code
//   AUTHENTICATED        full access
// A session is upgraded to AUTHENTICATED by issuing a brand-new session (new token) and
// revoking the half-authenticated one, so a token seen before 2FA is useless afterwards.
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env';
import { writeAudit } from '../../lib/audit';
import {
  decryptSecret,
  encryptSecret,
  hmacBase64Url,
  randomToken,
  sha256Hex,
} from '../../lib/crypto';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors';
import { seedUserDefaults } from '../../ledger/posting';
import { getDummyHash, hashPassword, verifyPassword } from './password';
import { generateTotpSecret, otpauthUrl, verifyTotp } from './totp';

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MINUTES = 15;
/** A half-authenticated session (between password and 2FA code) lives this long. */
export const PENDING_SESSION_MINUTES = 10;

export type AuthState = 'TOTP_SETUP_REQUIRED' | 'TOTP_REQUIRED' | 'AUTHENTICATED';

export interface AuthUser {
  id: number;
  email: string;
  displayName: string;
  totpEnabled: boolean;
}

export interface AuthContext {
  /** SHA-256 of the session token (the DB key) */
  sessionId: string;
  state: AuthState;
  user: AuthUser;
  csrfToken: string;
  expiresAt: Date;
}

export interface ClientInfo {
  ip?: string | null;
  userAgent?: string | null;
}

/** Returned when a session is created: the raw token goes into the cookie, never into the DB. */
export interface IssuedSession {
  token: string;
  context: AuthContext;
}

const tooManyAttempts = (until: Date) =>
  new AppError(
    429,
    'ACCOUNT_LOCKED',
    `Too many failed attempts. Try again after ${until.toISOString()}.`,
    {
      lockedUntil: until.toISOString(),
    },
  );

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
const invalidCode = () =>
  new AppError(401, 'INVALID_CODE', 'That code is not valid. Check the time on your phone.');

const normalizeEmail = (email: string) => email.trim().toLowerCase();

export interface AuthServiceDeps {
  db: PrismaClient;
  config: Pick<Env, 'SESSION_SECRET' | 'DATA_ENCRYPTION_KEY' | 'SESSION_TTL_HOURS'>;
  now?: () => Date;
}

export function createAuthService({ db, config, now = () => new Date() }: AuthServiceDeps) {
  const csrfFor = (sessionId: string) => hmacBase64Url(config.SESSION_SECRET, `csrf:${sessionId}`);

  const toUser = (u: {
    id: number;
    email: string;
    displayName: string;
    totpEnabled: boolean;
  }): AuthUser => ({
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    totpEnabled: u.totpEnabled,
  });

  async function issueSession(
    user: AuthUser,
    verified: boolean,
    client: ClientInfo,
  ): Promise<IssuedSession> {
    const token = randomToken(32);
    const sessionId = sha256Hex(token);
    const t = now();
    const ttlMs = verified
      ? config.SESSION_TTL_HOURS * 3_600_000
      : PENDING_SESSION_MINUTES * 60_000;
    const expiresAt = new Date(t.getTime() + ttlMs);
    await db.session.create({
      data: {
        id: sessionId,
        userId: user.id,
        twoFactorVerified: verified,
        ip: client.ip?.slice(0, 45) ?? null,
        userAgent: client.userAgent?.slice(0, 400) ?? null,
        createdAt: t,
        lastSeenAt: t,
        expiresAt,
      },
    });
    const state: AuthState = verified
      ? 'AUTHENTICATED'
      : user.totpEnabled
        ? 'TOTP_REQUIRED'
        : 'TOTP_SETUP_REQUIRED';
    return { token, context: { sessionId, state, user, csrfToken: csrfFor(sessionId), expiresAt } };
  }

  async function registerFailure(
    userId: number,
    failedLoginCount: number,
    ip: string | null | undefined,
  ) {
    const count = failedLoginCount + 1;
    const lock = count >= MAX_FAILED_ATTEMPTS;
    const lockedUntil = lock ? new Date(now().getTime() + LOCKOUT_MINUTES * 60_000) : null;
    await db.user.update({
      where: { id: userId },
      data: lock ? { failedLoginCount: 0, lockedUntil } : { failedLoginCount: count },
    });
    await writeAudit(db, {
      userId,
      action: lock ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
      entity: 'User',
      entityId: userId,
      ip,
    });
    return lockedUntil;
  }

  function assertNotLocked(user: { lockedUntil: Date | null }) {
    if (user.lockedUntil && user.lockedUntil > now()) throw tooManyAttempts(user.lockedUntil);
  }

  /** Upgrades a pending session to a fresh, fully authenticated one. */
  async function promote(
    ctx: AuthContext,
    user: AuthUser,
    client: ClientInfo,
  ): Promise<IssuedSession> {
    await db.session.update({ where: { id: ctx.sessionId }, data: { revokedAt: now() } });
    return issueSession(user, true, client);
  }

  return {
    csrfFor,

    async isSetupRequired(): Promise<boolean> {
      return (await db.user.count()) === 0;
    },

    /** One-time owner account creation. Only works while there are no users. */
    async setupOwner(
      input: { email: string; displayName: string; password: string },
      client: ClientInfo,
    ): Promise<IssuedSession> {
      const passwordHash = await hashPassword(input.password);
      const user = await db.$transaction(
        async (tx) => {
          if ((await tx.user.count()) > 0)
            throw conflict('FinDesk is already set up. Please sign in.');
          const created = await tx.user.create({
            data: {
              email: normalizeEmail(input.email),
              displayName: input.displayName.trim(),
              passwordHash,
            },
          });
          await seedUserDefaults(tx, created.id);
          await writeAudit(tx, {
            userId: created.id,
            action: 'SETUP',
            entity: 'User',
            entityId: created.id,
            after: { email: created.email, displayName: created.displayName },
            ip: client.ip,
          });
          return created;
        },
        { isolationLevel: 'Serializable', timeout: 30_000 },
      );
      return issueSession(toUser(user), false, client);
    },

    async login(
      input: { email: string; password: string },
      client: ClientInfo,
    ): Promise<IssuedSession> {
      const user = await db.user.findUnique({ where: { email: normalizeEmail(input.email) } });
      if (!user) {
        await verifyPassword(await getDummyHash(), input.password);
        await writeAudit(db, {
          userId: null,
          action: 'LOGIN_FAILED',
          entity: 'User',
          ip: client.ip,
        });
        throw invalidCredentials();
      }
      assertNotLocked(user);
      if (!(await verifyPassword(user.passwordHash, input.password))) {
        const lockedUntil = await registerFailure(user.id, user.failedLoginCount, client.ip);
        if (lockedUntil) throw tooManyAttempts(lockedUntil);
        throw invalidCredentials();
      }
      // The failure counter is reset only after the 2FA code, so guessing codes still counts.
      await writeAudit(db, {
        userId: user.id,
        action: 'LOGIN_PASSWORD_OK',
        entity: 'User',
        entityId: user.id,
        ip: client.ip,
      });
      return issueSession(toUser(user), false, client);
    },

    /** Second step of login: the 6-digit code from the authenticator app. */
    async verifyTotpLogin(
      ctx: AuthContext,
      code: string,
      client: ClientInfo,
    ): Promise<IssuedSession> {
      if (ctx.state !== 'TOTP_REQUIRED') throw badRequest('No 2FA code is needed for this session');
      const user = await db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
      assertNotLocked(user);
      if (!user.totpSecretEnc) throw badRequest('2FA is not set up');
      const secret = decryptSecret(user.totpSecretEnc, config.DATA_ENCRYPTION_KEY);
      const step = verifyTotp(secret, code, now().getTime(), user.totpLastUsedStep);
      if (step === null) {
        const lockedUntil = await registerFailure(user.id, user.failedLoginCount, client.ip);
        if (lockedUntil) {
          await db.session.update({ where: { id: ctx.sessionId }, data: { revokedAt: now() } });
          throw tooManyAttempts(lockedUntil);
        }
        throw invalidCode();
      }
      // Guarded update: if two requests race with the same code, only one wins.
      const claimed = await db.user.updateMany({
        where: {
          id: user.id,
          OR: [{ totpLastUsedStep: null }, { totpLastUsedStep: { lt: step } }],
        },
        data: { totpLastUsedStep: step, failedLoginCount: 0, lockedUntil: null },
      });
      if (claimed.count !== 1) throw invalidCode();
      await writeAudit(db, {
        userId: user.id,
        action: 'LOGIN',
        entity: 'User',
        entityId: user.id,
        ip: client.ip,
      });
      return promote(ctx, toUser(user), client);
    },

    /** Starts 2FA setup: creates a secret (stored encrypted, not active until confirmed). */
    async beginTotpSetup(ctx: AuthContext): Promise<{ secret: string; otpauthUrl: string }> {
      if (ctx.state !== 'TOTP_SETUP_REQUIRED') throw conflict('2FA is already set up');
      const secret = generateTotpSecret();
      await db.user.update({
        where: { id: ctx.user.id },
        data: {
          totpSecretEnc: encryptSecret(secret, config.DATA_ENCRYPTION_KEY),
          totpLastUsedStep: null,
        },
      });
      return { secret, otpauthUrl: otpauthUrl(secret, ctx.user.email) };
    },

    /** Confirms 2FA setup with a code from the app; activates 2FA and fully signs in. */
    async enableTotp(ctx: AuthContext, code: string, client: ClientInfo): Promise<IssuedSession> {
      if (ctx.state !== 'TOTP_SETUP_REQUIRED') throw conflict('2FA is already set up');
      const user = await db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
      assertNotLocked(user);
      if (!user.totpSecretEnc) throw badRequest('Start 2FA setup first');
      const secret = decryptSecret(user.totpSecretEnc, config.DATA_ENCRYPTION_KEY);
      const step = verifyTotp(secret, code, now().getTime(), null);
      if (step === null) {
        const lockedUntil = await registerFailure(user.id, user.failedLoginCount, client.ip);
        if (lockedUntil) throw tooManyAttempts(lockedUntil);
        throw invalidCode();
      }
      const updated = await db.user.update({
        where: { id: user.id },
        data: { totpEnabled: true, totpLastUsedStep: step, failedLoginCount: 0, lockedUntil: null },
      });
      await writeAudit(db, {
        userId: user.id,
        action: 'TOTP_ENABLED',
        entity: 'User',
        entityId: user.id,
        ip: client.ip,
      });
      return promote(ctx, toUser(updated), client);
    },

    /** Resolves a raw cookie token to an auth context, or null if missing/expired/revoked. */
    async resolveSession(token: string | undefined): Promise<AuthContext | null> {
      if (!token || token.length > 200) return null;
      const sessionId = sha256Hex(token);
      const session = await db.session.findUnique({
        where: { id: sessionId },
        include: { user: true },
      });
      const t = now();
      if (!session || session.revokedAt || session.expiresAt <= t) return null;
      // Touch lastSeenAt at most once a minute to avoid a write on every request.
      if (t.getTime() - session.lastSeenAt.getTime() > 60_000) {
        await db.session.update({ where: { id: sessionId }, data: { lastSeenAt: t } });
      }
      const user = toUser(session.user);
      const state: AuthState = session.twoFactorVerified
        ? 'AUTHENTICATED'
        : user.totpEnabled
          ? 'TOTP_REQUIRED'
          : 'TOTP_SETUP_REQUIRED';
      return {
        sessionId,
        state,
        user,
        csrfToken: csrfFor(sessionId),
        expiresAt: session.expiresAt,
      };
    },

    async logout(ctx: AuthContext, client: ClientInfo): Promise<void> {
      await db.session.update({ where: { id: ctx.sessionId }, data: { revokedAt: now() } });
      await writeAudit(db, {
        userId: ctx.user.id,
        action: 'LOGOUT',
        entity: 'Session',
        ip: client.ip,
      });
    },

    /** Signs out every device, including this one. */
    async logoutAll(ctx: AuthContext, client: ClientInfo): Promise<number> {
      const res = await db.session.updateMany({
        where: { userId: ctx.user.id, revokedAt: null },
        data: { revokedAt: now() },
      });
      await writeAudit(db, {
        userId: ctx.user.id,
        action: 'LOGOUT_ALL',
        entity: 'Session',
        after: { count: res.count },
        ip: client.ip,
      });
      return res.count;
    },

    async listSessions(ctx: AuthContext) {
      const rows = await db.session.findMany({
        where: { userId: ctx.user.id, revokedAt: null, expiresAt: { gt: now() } },
        orderBy: { lastSeenAt: 'desc' },
      });
      return rows.map((s) => ({
        id: s.id,
        current: s.id === ctx.sessionId,
        verified: s.twoFactorVerified,
        ip: s.ip,
        userAgent: s.userAgent,
        createdAt: s.createdAt.toISOString(),
        lastSeenAt: s.lastSeenAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
      }));
    },

    async revokeSession(ctx: AuthContext, sessionId: string, client: ClientInfo): Promise<void> {
      const res = await db.session.updateMany({
        where: { id: sessionId, userId: ctx.user.id, revokedAt: null },
        data: { revokedAt: now() },
      });
      if (res.count !== 1) throw notFound('Session not found');
      await writeAudit(db, {
        userId: ctx.user.id,
        action: 'SESSION_REVOKED',
        entity: 'Session',
        ip: client.ip,
      });
    },

    /** Changes the password (needs the current password and a fresh 2FA code); signs out other devices. */
    async changePassword(
      ctx: AuthContext,
      input: { currentPassword: string; newPassword: string; code: string },
      client: ClientInfo,
    ): Promise<void> {
      const user = await db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
      assertNotLocked(user);
      if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
        const lockedUntil = await registerFailure(user.id, user.failedLoginCount, client.ip);
        if (lockedUntil) throw tooManyAttempts(lockedUntil);
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
      }
      if (!user.totpSecretEnc) throw badRequest('2FA is not set up');
      const secret = decryptSecret(user.totpSecretEnc, config.DATA_ENCRYPTION_KEY);
      const step = verifyTotp(secret, input.code, now().getTime(), user.totpLastUsedStep);
      if (step === null) {
        const lockedUntil = await registerFailure(user.id, user.failedLoginCount, client.ip);
        if (lockedUntil) throw tooManyAttempts(lockedUntil);
        throw invalidCode();
      }
      if (input.currentPassword === input.newPassword)
        throw badRequest('Choose a password you have not used here');
      await db.$transaction([
        db.user.update({
          where: { id: user.id },
          data: {
            passwordHash: await hashPassword(input.newPassword),
            totpLastUsedStep: step,
            failedLoginCount: 0,
          },
        }),
        db.session.updateMany({
          where: { userId: user.id, revokedAt: null, id: { not: ctx.sessionId } },
          data: { revokedAt: now() },
        }),
      ]);
      await writeAudit(db, {
        userId: user.id,
        action: 'PASSWORD_CHANGED',
        entity: 'User',
        entityId: user.id,
        ip: client.ip,
      });
    },

    /** Recovery when the phone is lost: run from the server shell (see `npm run auth:reset-2fa`). */
    async resetTotp(email: string): Promise<void> {
      const user = await db.user.findUnique({ where: { email: normalizeEmail(email) } });
      if (!user) throw notFound(`No user with email ${email}`);
      await db.$transaction([
        db.user.update({
          where: { id: user.id },
          data: {
            totpEnabled: false,
            totpSecretEnc: null,
            totpLastUsedStep: null,
            failedLoginCount: 0,
            lockedUntil: null,
          },
        }),
        db.session.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now() },
        }),
      ]);
      await writeAudit(db, {
        userId: user.id,
        action: 'TOTP_RESET',
        entity: 'User',
        entityId: user.id,
      });
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
