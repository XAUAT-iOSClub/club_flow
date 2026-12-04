# 执行记录

日期：2026-11-29
环境：Windows / Node v24.19.0（仓库 `engines.node >=22`）/ npm 12.2.0
数据库：本地 Docker PostgreSQL 16（`127.0.0.1:55432`）；已创建 `clubflow` 与 `clubflowtest`

## 1. 类型检查

```text
npm run typecheck
# schema build + tsc --noEmit，exit code 0
```

## 2. 单元测试（不依赖数据库）

```text
cd packages/server
npx vitest run --config vitest.unit.config.ts

 ✓ tests/unit/idempotency.test.ts (4 tests)
 ✓ tests/unit/connectors/validator.test.ts (14 tests)
 ✓ tests/unit/app/routes.test.ts (14 tests)
 ✓ tests/unit/auth/jwt.test.ts (10 tests)
 ✓ tests/unit/auth/roles.test.ts (8 tests)
 ✓ tests/unit/secrets/crypto.test.ts (5 tests)

Test Files  6 passed (6)
     Tests  55 passed (55)
```

覆盖：JWT/JWKS 验签（alg=none、HS256、过期、未来 nbf、错 iss/aud、usage）、五档角色与 Member 403、service token、默认拒绝与 admin-only、CORS 预检、manifest 四步校验（含两份模板）、AES-256-GCM、幂等重放/冲突/失败回滚、PUT/DELETE 405。

## 3. 集成测试（真实 PostgreSQL，已执行）

```text
npm run -w @clubflow/server test:integration

 ✓ tests/integration/connectors-service.test.ts (1 test) 304ms
   ✓ 注册后 manifest 与 source_yaml 同事务落库，详情返回原文，删除后消失

 Test Files  1 passed (1)
      Tests  1 passed (1)
```

数据库已应用 10 个迁移，含 `20261129120000_connector_source_yaml`；`clubflow` 与 `clubflowtest` 都已迁移。

## 4. 完整 server 套件（含原有 infra 用例）

```text
npm test -w @clubflow/server

 ✓ tests/unit/app/routes.test.ts (14)
 ✓ tests/infra/cron-scan.test.ts (8)
 ✓ tests/connectors/delete-connector-version.test.ts (6)
 ✓ tests/infra/db.test.ts (5)
 ✓ tests/infra/partitions.test.ts (6)
 ✓ tests/integration/connectors-service.test.ts (1)
 ✓ tests/unit/connectors/validator.test.ts (14)
 ✓ tests/unit/auth/jwt.test.ts (10)
 ✓ tests/unit/auth/roles.test.ts (8)
 ✓ tests/unit/secrets/crypto.test.ts (5)
 ✓ tests/unit/idempotency.test.ts (4)
 ✓ tests/infra/schema.test.ts (3)
 ✓ tests/infra/cron.test.ts (3)
 ✓ tests/infra/index.test.ts (1)
 ✓ tests/infra/json.test.ts (2)

 Test Files  15 passed (15)
      Tests  90 passed (90)
```

## 5. 构建

```text
npm run build
# schema 先构建，再 server build
# prisma generate 成功
# ESM dist/index.js / dist/server.js / chunk 构建成功
```

## 6. 服务启动与 JWT 链路

本地 JWKS 由 `scripts/local-auth-fixture.mjs` 提供，token 由本地 RS256 私钥签发。

```text
GET /healthz                          → 200
GET /api/v1/auth/me（无 token）        → 401 CF-4010
GET /api/v1/auth/me（Minister token）  → 200 rank=30 role=admin
GET /readyz（DB 不可达时）             → 503 CF-5030
GET /readyz（本地 DB 正常）            → 200
```

说明：JWKS 拉取 → 验签 → claim 校验 → rank 映射 → 路由，在真实进程里跑通。

## 7. 第 4 层手测（本地 DB + 本地 token）

脚本：`node scripts/manual-layer4.mjs`（需 fixture 与服务已启动）

```text
28 passed, 0 failed
```

连续执行两次均为 `28 passed, 0 failed`（脚本开始/结束会清理 `clubflow` 本地测试数据，可重复跑）。

覆盖：

- health/ready 200；无 token 401 `CF-4010`
- admin/member `/auth/me` 200；member10 403 `CF-4030`
- member 读 `/connectors`、`/secrets` 403；service 调 `/connectors` 403
- 未建 secret 时 validate → `CF-4103`
- 密钥创建 201 `keyVersion=1`；列表无明文；无 `confirmName` 轮换 400；带 `confirmName` 轮换 `keyVersion=2`
- 合法模板 validate `valid=true`；缺 `apiVersion` → `CF-4101`
- 注册缺 `Idempotency-Key` → 400
- 注册 api v1 → 201；列表/详情正常；`source_yaml` 与提交原文完全相等
- 同 key 同 body 重放 → v1，不新增版本；同 key 不同 body → 409 `CF-4090`
- 已注册 v1 后再 validate → `expectedVersion=2` + `CF-4106`
- member 看详情 403；`PUT` 405；`DELETE` 密钥 405
- 删除 api v1 → 204；再查详情 404 `CF-4104`

## 8. 未验证（外部依赖）

- **生产/共享库迁移未执行**：只在本地 `clubflow` / `clubflowtest` 执行；生产必须备份后另行执行。
- **真实官网 JWKS/token 未验证**：B1/B2 是否已上线未知；当前只用本地 JWKS。
- **`flowapi.xauat.site` 未验证**：DNS/TLS/nginx 未配置。
- **五档真实账号未验证**：Member/Department 的真实登录与 403 需账号。
- **前端联调未做**：连接器/密钥页面归「前端制作」。
- **入站 trigger / 出站 HTTP 未实现**：签名规范已冻结，路由、验签、SSRF/白名单归运行时/触发模块。

## 9. 已知缺口

- `CF-5000` 是内部 500 错误码，未合并回主 PRD §9.2。
- `source_yaml` 的「历史数据回填」未实现（当前本地库为空表，直接加列）。
- 生产部署前需要把 Docker 测试库替换为独立实例，并补真实 JWKS/域名/账号。
