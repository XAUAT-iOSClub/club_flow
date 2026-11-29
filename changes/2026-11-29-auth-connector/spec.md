# 鉴权与连接器模板 · 规格说明

| 项目 | 内容 |
|---|---|
| 计划目录 | `changes/2026-11-29-auth-connector/` |
| 状态 | active |
| 负责人 | 刘华鑫 |
| 创建日期 | 2026-11-29 |
| 关联 PRD | [PRD-鉴权与连接器模板](../../docs/PRD-鉴权与连接器模板.md) v0.2；主 PRD §4.1.1 / §5.4 / §6 / F7 / F12 |
| 关联验收项 | 模块 PRD §10，FR-AUTH / FR-CONN / FR-SEC |

## 1. 背景与问题

数据库层已交付 `connectors`（`(id, version)` 复合主键、`manifest` JSONB）、`secrets`（cipher / nonce / key_version）、`audit_logs`、`idempotency_keys`、`node_waits` 等表，以及 `deleteConnectorVersion()`、`writeAuditLog()`、`withTransaction()` 等基础设施。

鉴权与连接器模板尚未落地：仓库没有 Fastify 启动入口与路由层，没有 JWT/JWKS 验签、rank 映射、manifest 规范与校验器、注册/查询/删除服务、密钥加解密服务。因此工作流解析、状态机与前端都无法在真实接口上开工。

模块 PRD v0.2 已确认以下关键决策：

- manifest v1 按 PRD §5.3 / §5.4 执行，`apiVersion` 必填；
- 连接器版本不可变、新版本必须 `max+1`，暴露未引用版本的 DELETE；
- **保留 YAML 原文与注释**：`connectors` 新增 `source_yaml` 列；
- 连接器与密钥接口全部 admin-only，`member` 无读权限；
- 入站签名冻结为 `X-ClubFlow-Timestamp` + `X-ClubFlow-Signature`，HMAC-SHA256(`timestamp + "." + rawBody`)；
- 触发器最终 HTTP 入口由触发模块统一，本计划只校验 `path` 形状与全局唯一；
- 本期只交后端 API + 校验器 + 官网 API/QQ 两份模板。

## 2. 目标

1. 让引擎成为可启动的 Fastify 服务：配置、错误体、requestId、CORS、健康检查、默认拒绝。
2. 实现官网 access token 验签：RS256 + JWKS、`iss`/`aud`/`exp`/`nbf`/`usage=access`、rank 映射、`/auth/me`。
3. 实现连接器 manifest v1 的解析、结构校验、语义/安全校验、行号定位。
4. 实现连接器版本注册、查询、引用影响面、删除保护与审计。
5. 实现密钥 AES-256-GCM 写入、只写不读、轮换强确认与审计。
6. 提供官网 API、QQ 两份模板，保证能从 YAML 注册并被后续模块按 `uses` 解析。
7. 用单元测试覆盖鉴权矩阵、manifest 规则、密钥加解密；用集成测试覆盖真实 PostgreSQL 的注册/删除/引用保护。

## 3. 非目标

- 不实现工作流解析、状态机、调度、SSE、审批业务逻辑。
- 不实现连接器/密钥前端页面（归「前端制作」）。
- 不实现生产 QQ / 邮件 / 审批连接器（归后续「连接器制作」）。
- 不执行 `source_yaml` 迁移到远程生产库；只提交 schema 与迁移文件，测试库可用时演练。
- 不实现触发器入站路由与验签执行（归触发模块）；本计划只冻结 manifest 字段与签名规范。
- 不实现 AI MCP / catalog。
- 不补 admin 全局内网放行开关；按主 PRD FR-7.6 由管理员改部署级配置并审计。

## 4. 范围

| 类型 | 内容 |
|---|---|
| 涉及模块 | `packages/schema`（manifest zod）、`packages/server/src/modules/auth`、`connectors`、`secrets`、`src/http`、`src/app.ts`、`src/server.ts` |
| 数据模型变更 | `connectors.source_yaml text`（新增迁移，不执行） |
| 接口变更 | `/auth/me`、`/connectors` 系列、`/secrets`、健康检查 |
| 前端配合 | 契约冻结；页面不在本期 |
| 外部依赖 | 官网 JWKS（开发期可用本地测试密钥）、PostgreSQL 测试库 |

## 5. 验收标准

- [ ] `npm run typecheck` 通过（含 schema 包与 server 包）。
- [ ] 鉴权单元测试覆盖：有效 RS256、错签名、过期、`alg=none`、`HS256`、错 `iss`/`aud`、`usage≠access`、五档角色、Member 403。
- [ ] manifest 校验覆盖：合法模板、`apiVersion` 缺失、非法 id、路径注入、白名单 IP、缺失 secret、版本跳号、trigger 无 `eventId`。
- [ ] 连接器注册把 `manifest` 与 `source_yaml` 写进同一行，`canonicalize(parse(source_yaml))` 与 `manifest` 一致。
- [ ] 未引用版本可删；被冻结流程引用时 409 + references；删除写审计。
- [ ] `member` 调任意连接器/密钥接口 403；admin 可读写。
- [ ] 密钥写入后直接查库只有 bytea；接口不返回明文；轮换需要 `confirmName`。
- [ ] `source_yaml` 保留注释与键序；详情返回原文。
- [ ] 两份模板通过校验并可注册（有测试库时）。
- [ ] 集成测试记录在 `test/results.md`；未执行的项明确写原因。

## 6. 开放问题

无新增产品决策。实现依赖：官网 JWKS 上线、五档测试账号、`flowapi` 域名、测试库连接信息；这些只影响真实联调与验收，不阻塞本计划的单元测试。
