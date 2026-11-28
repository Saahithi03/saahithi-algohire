import { defineConfig } from 'vitest/config';

// Tests run on the host against the running `docker compose` stack (black-box over HTTP,
// plus direct DB/Redis access for assertions). They share one stack, so run files serially.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
