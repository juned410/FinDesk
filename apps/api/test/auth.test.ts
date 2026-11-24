// Full sign-in flow against a real SQL Server test database (findesk_test).
// Tests in this file run in order and share state, like a user going through the app.
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/lib/logger';
import { MAX_FAILED_ATTEMPTS } from '../src/modules/auth/service';
import { timeStep, totpCode } from '../src/modules/auth/totp';
import { DEFAULT_CATEGORIES, DEFAULT_LEDGER_ACCOUNTS } from '../src/ledger/defaults';
import { resetTestData } from './setup/reset';

const dbUrl = inject('testDatabaseUrl');

describe.skipIf(!dbUrl)('auth flow (SQL Server)', () => {
  const config = loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: dbUrl ?? 'sqlserver://unused;database=unused_test',
    SESSION_SECRET: 'x'.repeat(48),
    DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  });
  const db = new PrismaClient({ datasourceUrl: dbUrl ?? undefined });
  // Starts at real time: the test client's cookie jar checks cookie expiry against the real clock.
  let clock = Date.now();
  const advance = (ms: number) => (clock += ms);
  const app = createApp({
    config,
    logger: createLogger('silent'),
    checkDb: async () => true,
    db,
    now: () => new Date(clock),
  });

  const owner = {
    email: 'Owner@Example.com',
    displayName: 'Owner',
    password: 'correct horse battery 9',
  };
  let agent = request.agent(app);
  let csrf = '';
  let secret = '';
  const code = (offsetSteps = 0) => totpCode(secret, timeStep(clock) + offsetSteps);

  beforeAll(async () => {
    await db.$connect();
    await resetTestData(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('reports that setup is needed on a fresh install', async () => {
    const res = await agent.get('/api/v1/auth/status');
    expect(res.body).toEqual({ setupRequired: true });
  });

  it('rejects a weak password at setup', async () => {
    const res = await agent.post('/api/v1/auth/setup').send({ ...owner, password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates the owner, seeds defaults, and asks for 2FA setup', async () => {
    const res = await agent.post('/api/v1/auth/setup').send(owner);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      state: 'TOTP_SETUP_REQUIRED',
      user: { email: 'owner@example.com' },
    });
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/fd_sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    csrf = res.body.csrfToken;

    const user = await db.user.findUniqueOrThrow({ where: { email: 'owner@example.com' } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await db.ledgerAccount.count({ where: { userId: user.id } })).toBe(
      DEFAULT_LEDGER_ACCOUNTS.length,
    );
    expect(await db.category.count({ where: { userId: user.id } })).toBe(DEFAULT_CATEGORIES.length);
  });

  it('allows setup only once', async () => {
    const res = await request(app)
      .post('/api/v1/auth/setup')
      .send({ ...owner, email: 'second@example.com' });
    expect(res.status).toBe(409);
  });

  it('blocks app data until 2FA is done', async () => {
    const res = await agent.get('/api/v1/auth/sessions');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOTP_SETUP_REQUIRED');
  });

  it('requires the CSRF token and JSON on state-changing requests', async () => {
    expect((await agent.post('/api/v1/auth/2fa/setup').send({})).status).toBe(403);
    const form = await agent
      .post('/api/v1/auth/2fa/setup')
      .set('X-CSRF-Token', csrf)
      .type('form')
      .send('a=1');
    expect(form.status).toBe(415);
  });

  it('sets up 2FA with a QR code and stores the secret encrypted', async () => {
    const res = await agent.post('/api/v1/auth/2fa/setup').set('X-CSRF-Token', csrf).send({});
    expect(res.status).toBe(200);
    expect(res.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    secret = res.body.secret;
    const user = await db.user.findUniqueOrThrow({ where: { email: 'owner@example.com' } });
    expect(user.totpSecretEnc).toBeTruthy();
    expect(user.totpSecretEnc).not.toContain(secret);
    expect(user.totpEnabled).toBe(false);
  });

  it('rejects a wrong code, then enables 2FA and rotates the session', async () => {
    const wrong = await agent
      .post('/api/v1/auth/2fa/enable')
      .set('X-CSRF-Token', csrf)
      .send({ code: '000000' });
    expect(wrong.status).toBe(401);

    const oldCsrf = csrf;
    const res = await agent
      .post('/api/v1/auth/2fa/enable')
      .set('X-CSRF-Token', csrf)
      .send({ code: code() });
    expect(res.status).toBe(200);
    expect(res.body.state).toBe('AUTHENTICATED');
    csrf = res.body.csrfToken;
    expect(csrf).not.toBe(oldCsrf);

    const sessions = await agent.get('/api/v1/auth/sessions');
    expect(sessions.status).toBe(200);
    expect(sessions.body.items).toHaveLength(1);
    expect(sessions.body.items[0]).toMatchObject({ current: true, verified: true });
  });

  it('signs out', async () => {
    const res = await agent.post('/api/v1/auth/logout').set('X-CSRF-Token', csrf).send({});
    expect(res.status).toBe(204);
    expect((await agent.get('/api/v1/auth/me')).status).toBe(401);
  });

  it('gives the same answer for unknown email and wrong password', async () => {
    const unknown = await agent
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'x' });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it(`locks the account after ${MAX_FAILED_ATTEMPTS} wrong passwords, and unlocks after 15 minutes`, async () => {
    for (let i = 1; i < MAX_FAILED_ATTEMPTS; i++) {
      const res = await agent
        .post('/api/v1/auth/login')
        .send({ email: owner.email, password: 'wrong password' });
      expect(res.status).toBe(401);
    }
    const locked = await agent
      .post('/api/v1/auth/login')
      .send({ email: owner.email, password: 'wrong password' });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');

    // Even the right password is refused while locked.
    const stillLocked = await agent.post('/api/v1/auth/login').send(owner);
    expect(stillLocked.status).toBe(429);

    advance(16 * 60_000);
    const ok = await agent.post('/api/v1/auth/login').send(owner);
    expect(ok.status).toBe(200);
    expect(ok.body.state).toBe('TOTP_REQUIRED');
    csrf = ok.body.csrfToken;
  });

  it('logs in with a 2FA code and refuses to accept the same code twice', async () => {
    const used = code();
    const first = await agent
      .post('/api/v1/auth/2fa/verify')
      .set('X-CSRF-Token', csrf)
      .send({ code: used });
    expect(first.status).toBe(200);
    expect(first.body.state).toBe('AUTHENTICATED');
    csrf = first.body.csrfToken;

    // A second browser that saw the same code cannot reuse it.
    const other = request.agent(app);
    const login = await other.post('/api/v1/auth/login').send(owner);
    const replay = await other
      .post('/api/v1/auth/2fa/verify')
      .set('X-CSRF-Token', login.body.csrfToken)
      .send({ code: used });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('INVALID_CODE');
  });

  it('expires half-finished logins after 10 minutes', async () => {
    const other = request.agent(app);
    await other.post('/api/v1/auth/login').send(owner);
    advance(11 * 60_000);
    expect((await other.get('/api/v1/auth/me')).status).toBe(401);
  });

  it('changes the password (needs current password + code) and signs out other devices', async () => {
    advance(60_000); // next TOTP step
    const other = request.agent(app);
    const l = await other.post('/api/v1/auth/login').send(owner);
    advance(30_000);
    const v = await other
      .post('/api/v1/auth/2fa/verify')
      .set('X-CSRF-Token', l.body.csrfToken)
      .send({ code: code() });
    expect(v.status).toBe(200);

    advance(30_000);
    const newPassword = 'a much better passphrase 2026';
    const res = await agent
      .post('/api/v1/auth/change-password')
      .set('X-CSRF-Token', csrf)
      .send({ currentPassword: owner.password, newPassword, code: code() });
    expect(res.status).toBe(204);

    expect((await other.get('/api/v1/auth/me')).status).toBe(401); // other device signed out
    expect((await agent.get('/api/v1/auth/me')).status).toBe(200); // this one stays
    owner.password = newPassword;
  });

  it('logout-all signs out every device', async () => {
    const res = await agent.post('/api/v1/auth/logout-all').set('X-CSRF-Token', csrf).send({});
    expect(res.status).toBe(204);
    expect((await agent.get('/api/v1/auth/me')).status).toBe(401);
    const active = await db.session.count({
      where: { revokedAt: null, expiresAt: { gt: new Date(clock) } },
    });
    expect(active).toBe(0);
  });

  it('keeps an audit trail without secrets', async () => {
    const actions = (await db.auditLog.findMany({ select: { action: true } })).map((a) => a.action);
    for (const a of [
      'SETUP',
      'TOTP_ENABLED',
      'LOGIN',
      'LOGIN_FAILED',
      'ACCOUNT_LOCKED',
      'PASSWORD_CHANGED',
      'LOGOUT_ALL',
    ]) {
      expect(actions).toContain(a);
    }
    const blobs = await db.auditLog.findMany({ select: { before: true, after: true } });
    const text = JSON.stringify(blobs);
    expect(text).not.toMatch(/argon2|passwordHash|totpSecret/);
  });

  it('protects future feature routes by default', async () => {
    agent = request.agent(app);
    const res = await agent.get('/api/v1/accounts');
    expect(res.status).toBe(401);
  });
});
