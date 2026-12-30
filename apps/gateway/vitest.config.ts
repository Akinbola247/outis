import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { teardownTimeout: 1000, pool: 'forks' } });
