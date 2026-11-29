# 鉴权与连接器模板 · 技术设计

## 1. 方案概述

新增一个可注入依赖的 Fastify 应用（`src/app.ts`）与启动入口（`src/server.ts`）：

- `src/http/`：错误类型、统一错误体、requestId、CORS。
- `src/modules/auth/`：JWT/JWKS 验签、rank 映射、鉴权 preHandler、service token。
- `packages/schema/src/connector.ts`：manifest v1 zod 契约，前后端共用。
- `src/modules/connectors/`：YAML 解析、四步校验、注册/查询/删除服务、引用查询。
- `src/modules/secrets/`：AES-256-GCM 加解密与写入/轮换服务。

应用工厂只依赖接口（`TokenVerifier`、`ConnectorApi`、`SecretApi`），真实实现由 `server.ts` 注入；这样路由与鉴权可以用 `app.inject` 做单测，不需要数据库。

## 2. 数据模型

### 2.1 `connectors.source_yaml`

```prisma
model Connector {
  id         String
  version    Int
  kind       String
  manifest   Json
  sourceYaml String @map("source_yaml")
  createdBy  String? @map("created_by")
  createdAt  DateTime @default(now()) @map("created_at")
  @@id([id, version])
}
```

迁移 `20261129120000_connector_source_yaml`：

```sql
ALTER TABLE "connectors" ADD COLUMN "source_yaml" TEXT NOT NULL DEFAULT '';
ALTER TABLE "connectors" ALTER COLUMN "source_yaml" DROP DEFAULT;
```

当前表无业务数据，`DEFAULT ''` 只为兼容可能存在的行；有历史行时需要单独回填脚本（从 manifest 渲染，注释无法恢复）。迁移只提交，不在远程生产库执行。

### 2.2 不变量

- `manifest` 是执行权威；`source_yaml` 是编辑/回显权威。
- 注册时同一事务插入两者；`canonicalize(parse(source_yaml))` 必须等于 `manifest`。
- 注册后不可原地修改；无 UPDATE 路径。
- `source_yaml` 保留注释、键序、缩进、引号风格，仅统一换行为 LF。

## 3. 鉴权

### 3.1 验签

`createTokenVerifier({ jwksUrl | jwks, issuer, audience, clockToleranceSeconds })`：

- `jose.createRemoteJWKSet`（生产）或 `createLocalJWKSet`（测试）；
- `jwtVerify` 固定 `algorithms: ['RS256']`，校验 `iss` / `aud` / `exp` / `nbf`（`clockTolerance: 60s`）；
- 校验 `usage === 'access'`；
- 角色 claim 读长 URI；`Founder/President/Minister` → `admin`，`Department` → `member`，`Member` 及未知 → 403；
- `scope` 含 `flow.invoke` 的 client_credentials 令牌映射为 `role=service`，仅允许显式白名单路由。

### 3.2 路由守卫

Fastify `preHandler` 读取 `routeOptions.config`：

- `public: true` 跳过；
- 其余必须有 `Authorization: Bearer`，验签后挂 `request.auth`；
- `roles: ['admin']` 再做角色检查；
- 默认拒绝：未声明 public 的新路由自动要求登录。

`/auth/me` 返回 `sub/name/rank/role/permissions`；`member` 的 permissions 不含 connector/secret/audit。

## 4. Connector manifest v1

### 4.1 契约

`packages/schema/src/connector.ts` 导出 zod schema 与类型：

- 顶层：`apiVersion`、`id`、`version`、`title`、`description?`、`kind`、`egress_allow`、`auth?`、`actions?`、`triggers?`，全部 strict。
- `auth`：none / bearer / basic / header，secret 名必须匹配 `^[A-Z][A-Z0-9_]{2,63}$`。
- `action`：method/path/encoding/response/headers/input/output/timeout/retry/idempotent。
- `trigger`：method=POST、path、signature=hmac-sha256、window、secret?、input。

交叉约束（至少一个 action/trigger、有 actions 必有 auth 与 egress_allow）用 `superRefine`；依赖数据库的检查放在校验器。

### 4.2 四步校验

`validateConnectorYaml(input, deps)`：

1. **解析**：≤ 256 KB、单文档、无重复键、根为 mapping；解析失败 `CF-4101`。
2. **结构**：zod strict；失败 `CF-4101`。
3. **语义**：id/actionKey 命名、路径占位符、GET 入参仅标量、保留头、超时/重试范围、trigger `eventId` 必填；失败 `CF-4102`。
4. **预检**：secret 是否存在（`CF-4103`）、trigger path 是否全局唯一、版本是否 `max+1`（`CF-4106`）。

错误统一为 `{ severity, code, path, line?, message }`；行号通过 yaml AST 节点 `range[0]` 映射。

### 4.3 签名规范（只冻结，不在本计划执行）

`X-ClubFlow-Timestamp`（Unix 秒）+ `X-ClubFlow-Signature: sha256=<hex>`；签名串 `timestamp + "." + rawBody`；HMAC key 为 trigger secret 的 UTF-8 字节；`eventId` 在 body 顶层；窗口默认 5m。

## 5. 注册、查询与删除

### 5.1 注册

`registerConnector({ yaml, actor, db })`：

1. 在事务内读取当前最大版本，计算 `expectedVersion`；
2. 调校验器（依赖 secret / trigger path / max version）；
3. `connector.create` 写 `manifest` + `sourceYaml` + `createdBy`；
4. 同一事务 `writeAuditLog(action='connector.register')`；
5. 主键冲突映射 `CF-4106`。

### 5.2 查询

- `listConnectors()`：按 `id` 聚合最新版本，返回版本数、action/trigger 数。
- `getConnector(id)`：版本列表（降序）+ 最新 `manifest` / `sourceYaml`。
- `getConnectorVersion(id, version)`：单版本。
- `listReferences(id, version)`：复用删除保护中的 `uses` 扫描逻辑。

### 5.3 删除

复用 `deleteConnectorVersion()` 的 `FOR UPDATE` + 引用扫描；成功后在事务外写 `connector.delete_version` 审计。被引用时映射 `CF-4105` 并返回 references。

## 6. 密钥

- AES-256-GCM；主密钥 base64 32 字节；12 字节随机 nonce；AAD 绑定 `name|keyVersion`。
- `keyVersion` 从 1 开始；轮换时 +1；解密按行内 `keyVersion` 选择当前/上一代主密钥。
- 列表只返回 name/keyVersion/createdBy/updatedAt。
- 轮换必须带 `confirmName`；新建不需要。
- 无删除接口。

## 7. HTTP 契约

| 方法 | 路径 | 角色 |
|---|---|---|
| GET | `/api/v1/auth/me` | 任意已准入 |
| GET | `/api/v1/connectors` | admin |
| GET | `/api/v1/connectors/:id` | admin |
| GET | `/api/v1/connectors/:id/versions/:version` | admin |
| GET | `/api/v1/connectors/:id/versions/:version/references` | admin |
| POST | `/api/v1/connectors/validate` | admin |
| POST | `/api/v1/connectors` | admin |
| DELETE | `/api/v1/connectors/:id/versions/:version` | admin |
| GET | `/api/v1/connectors/templates` | admin |
| GET | `/api/v1/secrets` | admin |
| POST | `/api/v1/secrets` | admin |
| GET | `/healthz`、`/readyz` | public |

错误体：`{ error: { code, message, requestId, details? } }`；401/403 严格区分。

## 8. 安全

- 默认拒绝；公开路由白名单仅 health/ready/hooks（hooks 由触发模块实现）。
- token 不落日志；错误不回显 token。
- manifest strict；路径禁止协议/主机/`..`/CRLF/`{{ }}`；白名单拒绝 IP/回环/私网/通配。
- `source_yaml` 仅 admin 可读；注释禁止写密钥。
- 密钥明文只在加密/解密函数内出现。

## 9. 兼容、迁移与回滚

- 新增列对旧数据兼容（`DEFAULT ''`）；代码回滚只需移除新模块与迁移（列可保留）。
- 不修改主 PRD；附录 B 的合并项单独评审。
- 迁移先在 `clubflowtest` 演练；生产必须备份后执行。

## 10. 测试策略

- 单元测试不依赖数据库：`createTokenVerifier` 用本地 JWKS；manifest 校验用 fake deps；密钥用测试主密钥；路由用 `app.inject` + fake services。
- 集成测试依赖 `TEST_DATABASE_URL`：注册/查询/删除/引用保护/密钥落库。
- 单元测试使用独立 `vitest.unit.config.ts`，避免现有 `tests/setup.ts` 强制要求测试库。
- 覆盖率目标：本模块核心 ≥ 70%。
