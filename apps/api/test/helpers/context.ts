// A signed-in test session against the findesk_test database.
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { createLogger } from '../../src/lib/logger';
import { timeStep, totpCode } from '../../src/modules/auth/totp';
import { resetTestData } from '../setup/reset';

export async function signedInContext(dbUrl: string) {
  const config = loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: dbUrl,
    SESSION_SECRET: 'x'.repeat(48),
    DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  });
  const db = new PrismaClient({ datasourceUrl: dbUrl });
  await resetTestData(db);
  const clock = { now: Date.now() };
  const app = createApp({
    config,
    logger: createLogger('silent'),
    checkDb: async () => true,
    db,
    now: () => new Date(clock.now),
  });
  const agent = request.agent(app);

  const setup = await agent.post('/api/v1/auth/setup').send({
    email: 'owner@example.com',
    displayName: 'Owner',
    password: 'correct horse battery 9',
  });
  const totp = await agent
    .post('/api/v1/auth/2fa/setup')
    .set('X-CSRF-Token', setup.body.csrfToken)
    .send({});
  const enabled = await agent
    .post('/api/v1/auth/2fa/enable')
    .set('X-CSRF-Token', setup.body.csrfToken)
    .send({ code: totpCode(totp.body.secret, timeStep(clock.now)) });
  if (enabled.status !== 200)
    throw new Error(`Test sign-in failed: ${JSON.stringify(enabled.body)}`);
  const csrf: string = enabled.body.csrfToken;
  const user = await db.user.findUniqueOrThrow({ where: { email: 'owner@example.com' } });

  return {
    app,
    db,
    clock,
    userId: user.id,
    get: (path: string) => agent.get(`/api/v1${path}`),
    post: (path: string, body: object = {}) =>
      agent.post(`/api/v1${path}`).set('X-CSRF-Token', csrf).send(body),
    /** Multipart request (file uploads); add .field()/.attach() on the result. */
    postMultipart: (path: string) => agent.post(`/api/v1${path}`).set('X-CSRF-Token', csrf),
    put: (path: string, body: object) =>
      agent.put(`/api/v1${path}`).set('X-CSRF-Token', csrf).send(body),
    patch: (path: string, body: object) =>
      agent.patch(`/api/v1${path}`).set('X-CSRF-Token', csrf).send(body),
    /** Ledger invariant: every entry balances and the whole trial balance nets to zero. */
    async trialBalance() {
      const lines = await db.journalLine.findMany({ where: { entry: { userId: user.id } } });
      let debit = 0;
      let credit = 0;
      for (const l of lines) {
        debit += Math.round(Number(l.debit) * 100);
        credit += Math.round(Number(l.credit) * 100);
      }
      return { debit, credit };
    },
    close: () => db.$disconnect(),
  };
}

export type TestContext = Awaited<ReturnType<typeof signedInContext>>;
