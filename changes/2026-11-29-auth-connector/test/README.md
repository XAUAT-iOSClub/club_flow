# 测试说明

## 范围

- **纯单元测试**（`vitest.unit.config.ts`）：不依赖数据库，覆盖 JWT/JWKS 验签、rank 映射、manifest 校验、路由鉴权、密钥加解密、幂等。
- **集成测试**（`vitest.integration.config.ts`）：需要 `TEST_DATABASE_URL`，覆盖真实 PostgreSQL 上的注册/查询/删除/幂等/审计。本地用 `npm run test:local` 自动准备数据库。
- **第 4 层手测**：`node scripts/manual-layer4.mjs`（需 fixture + 服务已启动），28 项断言，覆盖鉴权/密钥/连接器/幂等/405/删除。
- **手工/联调验收**：官网真实 token、五档账号、`flowapi.xauat.site`、前端页面；依赖外部条件，记录在 `results.md`。

## 环境

```bash
# 仓库根目录
npm install
npm run -w @clubflow/schema build
npm run -w @clubflow/server prisma:generate

# 单元测试（不需要数据库）
npm run -w @clubflow/server test:unit

# 集成测试（需要独立测试库；不要指向生产）
$env:TEST_DATABASE_URL="postgresql://.../clubflowtest?schema=public"
npm run -w @clubflow/server test:integration
```

## 约定

- 集成测试统一用唯一前缀造数，`afterAll` 清理 connector / secret / idempotency / audit。
- 单元测试不加载 `tests/setup.ts`，避免在无 `TEST_DATABASE_URL` 的环境直接抛错。
- 不把真实 token、密钥值、数据库连接串写进用例或日志。
