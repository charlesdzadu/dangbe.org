import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include:
      process.env.DANGBE_PG_TEST === '1' ? ['tests/pilot.postgres.test.ts'] : ['src/**/*.test.ts'],
  },
});
