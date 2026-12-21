import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { env: { NODE_ENV: 'test', DEMO_MODE: 'true', DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/enterprisex_test' }, fileParallelism: false, hookTimeout: 60000, testTimeout: 30000 } });
