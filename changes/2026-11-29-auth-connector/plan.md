# 鉴权与连接器模板 · 实施计划

> 负责人：刘华鑫｜创建：2026-11-29｜状态：active（本地单元/集成/接口联调通过，真实联调待外部条件）

## 0. 前置

- [x] 合并 PRD v0.2 的 N1–N8 决策
- [x] 确认连接器/密钥 admin-only、`source_yaml` 保留原文
- [x] 安装 workspace 依赖（`npm install`）
- [x] 生成 Prisma Client
- [x] `TEST_DATABASE_URL` 可用（本地 `clubflowtest` 已迁移）

## 1. 数据层

- [x] `schema.prisma` 的 `Connector` 增加 `sourceYaml`
- [x] 新增迁移 `20261129120000_connector_source_yaml`
- [x] 更新既有测试的 connector 造数（补 `sourceYaml`）
- [x] 不在远程库执行迁移

## 2. HTTP 骨架

- [x] `src/config.ts`：环境变量加载与校验
- [x] `src/http/errors.ts`：错误类型、错误码、统一响应
- [x] `src/http/request-id.ts`：`X-Request-Id`（合并进 `app.ts`）
- [x] `src/app.ts`：Fastify 工厂、CORS、健康检查、错误处理
- [x] `src/server.ts`：启动入口（启动前 JWKS 可达检查）
- [x] `src/index.ts` 导出新模块

## 3. 鉴权

- [x] `roles.ts`：五档映射、permissions、Member 403
- [x] `jwt.ts`：JWKS/本地 JWKS 验签、claim 校验、service token
- [x] `plugin.ts`：默认拒绝 preHandler、角色守卫
- [x] `/auth/me` 路由
- [x] 单测：有效/伪造/过期/alg/HS256/usage/角色矩阵

## 4. Manifest

- [x] `packages/schema/src/connector.ts`：zod v1
- [x] 导出并构建 schema 包
- [x] `connectors/validator.ts`：解析、结构、语义、预检、行号
- [x] 单测：合法模板、path/白名单/secret/version/eventId 反例

## 5. 连接器服务与路由

- [x] `connectors/references`：复用引用扫描并暴露查询（`listConnectorVersionReferences`）
- [x] `connectors/service.ts`：validate/register/list/get/delete
- [x] `connectors/routes.ts`：admin-only 接口
- [x] 审计：register/delete
- [x] 单测：路由 401/403、参数校验
- [x] 集成测试跑通（本地真实 PostgreSQL）

## 6. 密钥

- [x] `secrets/crypto.ts`：AES-256-GCM + 轮换
- [x] `secrets/service.ts`：列表/写入/轮换/审计
- [x] `secrets/routes.ts`：admin-only
- [x] 单测：加解密、confirmName、无明文

## 7. 模板与文档

- [x] `templates/api.yaml`
- [x] `templates/qq.yaml`
- [x] `.env.example` 增补变量
- [x] 更新 `AGENTS.md` §3 仓库现状与 §8 命令
- [x] 本地测试准备：`docker-compose.test.yml`、`scripts/local-test.ps1`、`scripts/local-auth-fixture.mjs`、`docs/LOCAL-TESTING.md`
- [x] `test/results.md` 记录执行结果

## 8. 验证

- [x] 单元测试全绿（55 个）
- [x] 集成测试（本地真实 PostgreSQL，1 个）
- [x] 完整 server 套件（90 个）
- [x] `npm run build -w @clubflow/server`
- [x] 服务启动冒烟（health 200 / auth/me 401 / readyz 503）
- [x] 真实进程 JWT 链路（本地 JWKS 签发 token → /auth/me 200）
- [x] 本地 API 联调（28 项：鉴权/密钥/校验/注册/幂等/403/405/删除）
- [ ] 交付前检查清单（真实 token、域名、前端联调）
