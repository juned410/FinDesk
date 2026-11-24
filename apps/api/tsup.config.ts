import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  clean: true,
  // Bundle our TypeScript workspace packages; keep real npm deps external.
  noExternal: [/^@findesk\//],
});
