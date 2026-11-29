import { defineConfig } from 'vitest/config';

/**
 * 纯单元测试：不加载 tests/setup.ts，因此不要求 TEST_DATABASE_URL。
 * 集成测试仍用 vitest.config.ts（需要真实 PostgreSQL）。
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
