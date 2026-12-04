import { defineConfig } from 'vitest/config';

/**
 * 连接器/密钥集成测试：需要 TEST_DATABASE_URL，没有时用例 skip。
 * 与 vitest.config.ts 分开，避免 tests/setup.ts 在无数据库环境直接抛错。
 */
export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./tests/integration/setup.ts'],
    include: ['tests/integration/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
