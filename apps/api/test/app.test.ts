import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/lib/logger';

const config = loadEnv({
  NODE_ENV: 'test',
  DATABASE_URL: 'sqlserver://localhost:1433;database=test',
  SESSION_SECRET: 'x'.repeat(48),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
});
const logger = createLogger('silent');

// These tests never reach the database: no session cookie means no session lookup.
const db = {} as PrismaClient;
const appWith = (dbUp: boolean) => createApp({ config, logger, checkDb: async () => dbUp, db });

describe('health', () => {
  it('reports ok when the database is up', async () => {
    const res = await request(appWith(true)).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'up' });
  });

  it('reports degraded (503) when the database is down', async () => {
    const res = await request(appWith(false)).get('/api/v1/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'degraded', database: 'down' });
  });
});

describe('error handling', () => {
  it('returns a JSON 404 for unknown routes outside the API', async () => {
    const res = await request(appWith(true)).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('does not reveal which API routes exist to anonymous users', async () => {
    const res = await request(appWith(true)).get('/api/v1/nope');
    expect(res.status).toBe(401);
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await request(appWith(true))
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(appWith(true)).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('config', () => {
  it('rejects a weak setup with a readable message', () => {
    expect(() =>
      loadEnv({ DATABASE_URL: '', SESSION_SECRET: 'short', DATA_ENCRYPTION_KEY: 'abc' }),
    ).toThrow(/DATABASE_URL[\s\S]*SESSION_SECRET[\s\S]*DATA_ENCRYPTION_KEY/);
  });
});
