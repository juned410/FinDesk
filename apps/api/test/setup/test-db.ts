// Vitest global setup: prepares a separate database `findesk_test` on the same SQL Server
// as development, so integration tests never touch the real `findesk` database.
// `db push` only creates/updates tables (it never drops data); each test file clears its own
// rows with resetTestData() from ./reset.ts.
// If SQL Server is not reachable, DB tests are skipped (with a notice) instead of failing.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    testDatabaseUrl: string | null;
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, '../..');

export function testDatabaseUrl(): string | null {
  const url = process.env.TEST_DATABASE_URL ?? deriveFromDev();
  if (!url) return null;
  // Safety net: never reset anything that is not clearly a test database.
  if (!/database=[^;]*_test(;|$)/i.test(url))
    throw new Error('TEST_DATABASE_URL must point to a *_test database');
  return url;
}

function deriveFromDev(): string | null {
  const parsed = dotenv.config({
    path: path.resolve(apiDir, '../../.env'),
    processEnv: {},
    quiet: true,
  }).parsed;
  const dev = parsed?.DATABASE_URL;
  if (!dev || !/database=findesk(;|$)/i.test(dev)) return null;
  return dev.replace(/database=findesk(;|$)/i, 'database=findesk_test$1');
}

export default function setup(project: TestProject) {
  let url: string | null = null;
  try {
    url = testDatabaseUrl();
    if (url) {
      const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js');
      execFileSync(process.execPath, [prismaCli, 'db', 'push', '--skip-generate'], {
        cwd: apiDir,
        env: { ...process.env, DATABASE_URL: url },
        stdio: 'pipe',
        timeout: 120_000,
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
    console.warn(`\n[test-db] Database tests will be skipped: ${msg}\n`);
    url = null;
  }
  project.provide('testDatabaseUrl', url);
}
