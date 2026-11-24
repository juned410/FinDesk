import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/setup/test-db.ts'],
    // DB integration test files share one database, so run files one at a time.
    fileParallelism: false,
    // argon2 hashing is deliberately slow.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
