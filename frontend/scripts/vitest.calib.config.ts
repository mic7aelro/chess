import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Only for scripts/calibrateBots.calib.ts (npm test doesn't pick it up).
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  test: { include: ['scripts/**/*.calib.ts'], testTimeout: 6 * 60 * 60 * 1000 },
});
