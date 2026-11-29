# ClubFlow · 鉴权与连接器模板 · 模块产品需求文档（PRD）

| 项目 | 内容 |
|---|---|
| 文档名称 | 鉴权与连接器模板（Auth & Connector Template）模块 PRD |
| 所属产品 | ClubFlow 通用工作流引擎 |
| 文档版本 | v0.2（已实现，本地验证通过） |
| 日期 | 2026-11-29 |
| 状态 | 已实现（2026-11-29，本地验证通过；待真实联调） |
| 模块负责人 | 刘华鑫 |
| 评审人 | 李嘉俊（官网 / 前端）、陈智祥（数据库层） |
| 上游权威文档 | [PRD-通用工作流引擎](./PRD-通用工作流引擎.md) v0.13（2026-11-14） |
| 前置交付 | 项目创建（李嘉俊，11/14–11/16）、底层数据库层（陈智祥，2026-11-17 交付） |
| 后续模块 | 工作流解析、工作流任务状态机、前端制作、审核等多个连接器制作 |

**版本历史**

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.1 | 2026-11-29 | 首版。依据 2026-11 项目规划图、主 PRD v0.13、数据库层交接文档与现有 `schema.prisma`，定义鉴权与连接器模板两个模块的范围、契约与验收 |
| v0.2 | 2026-11-29 | 按确认结论更新：N3 保留 YAML 原文与注释（新增 `connectors.source_yaml` 列）；N5 连接器与密钥仅 admin 可访问；N1/N2/N4/N6/N7/N8 按本 PRD 默认执行；补入站签名规范；内网放行、service token、密钥二次确认与主 PRD 对齐 |

**摘要**

本文覆盖两个模块：① **鉴权**——引擎作为 resource server 验证官网 access token（RS256 + JWKS），按 rank 映射 `admin` / `member`，并在服务端强制读写边界；② **连接器模板**——用一份 YAML 定义 `actions`、`triggers` 与相关鉴权，注册为不可变版本，同时保存 `manifest`（执行权威）与 `source_yaml`（原文，保留注释），供后续解析与状态机按 `uses: {id}.{actionKey}@{version}` 引用。连接器与密钥仅 admin 可访问；本期不新增数据表（仅新增 `connectors.source_yaml` 一列），不做工作流解析、状态机、前端页面、AI MCP 与具体业务连接器。

**阅读约定**

1. 本文是主 PRD 的**模块级补充**，不替代主 PRD。两者冲突时以主 PRD 为准，并按附录 B 的清单提出修订，不在代码里绕开。
2. 本文对主 PRD **未定义或未写死**的部分做了细化（连接器 manifest v1、新增接口、错误码、请求映射规则等），逐条列在附录 B；合并回主 PRD 前，这些条目只在本文范围内有效。
3. 文中「必须 / 不得 / 只能」均为可验收的强制项，不是建议。
4. 需求编号：`FR-AUTH-*`（鉴权）、`FR-CONN-*`（连接器）、`FR-SEC-*`（密钥）。优先级：**P0** 本期必须｜**P1** 本期应做｜**P2** 后续。
5. 时间统一 RFC 3339 带 `+08:00`；数据库会话时区固定 UTC（见 `packages/server/src/infra/db.ts`）。

---

## 1. 背景与定位

### 1.1 项目当前进度

规划图把工程拆成两条线：上半部分是**工作流**（产品形态与流程），下半部分是**任务**（谁在什么时候交付什么）。截至本文撰写时：

| 阶段 | 内容 | 负责人 | 计划 | 实际状态 |
|---|---|---|---|---|
| 项目创建 | 仓库骨架、workspace、PRD、AI 技能模板 | 李嘉俊 | 11/14–11/16 | 已交付 |
| 底层数据库构建 | `schema.prisma`、SQL 迁移、分区、基础设施与连接器删除保护 | 陈智祥 | 11/16–11/22 | **已交付**（交接文档记录完成于 2026-11-17） |
| **鉴权** | 本文 §4 | 刘华鑫 | — | **本文定义，未开工** |
| **连接器模板** | 本文 §5 | 刘华鑫 | — | **本文定义，未开工** |
| 工作流解析 | 画布 / YAML → DSL 编译器 | 刘华鑫（排后） | — | 未开工，不在本文范围 |
| 工作流任务状态机 | 调度、执行、等待与恢复 | 刘华鑫（排后） | — | 未开工，不在本文范围 |
| 前端制作 | 画布、运行详情、连接器与密钥页面 | — | — | 未开工，不在本文范围 |
| 审核等多个连接器制作 | 具体业务连接器（审批、QQ、邮件等） | — | — | 未开工，本文只提供机制与模板 |

**仓库现状**（影响本文的假设）：

- 数据库层已提供 `connectors`（复合主键 `(id, version)`、`manifest` JSONB）、`secrets`（cipher / nonce / key_version）、`audit_logs`（月分区）、`idempotency_keys`、`node_waits` 等 11 张表，以及 `deleteConnectorVersion()` 引用保护、`writeAuditLog()`、`withTransaction()` 等能力。
- 鉴权模块尚无任何实现；`packages/server` 已安装 `fastify`、`@fastify/cors`、`jose`、`yaml`、`prom-client`，但没有 Fastify 启动入口与路由层。
- `connectors` 模块目前只有 `delete-connector-version.ts`，没有 manifest 规范、注册服务、查询接口与密钥服务。

### 1.2 为什么先做鉴权与连接器

1. **所有接口都依赖身份**：工作流、运行、连接器、密钥、审计的每个接口都要先回答「你是谁、你能不能做」。鉴权不做，其他模块只能写裸接口或临时假身份，后面必然重写。
2. **没有连接器，流程无法产生真实动作**：节点只能通过 `uses: {connectorId}.{actionKey}@{version}` 调用外部系统。连接器模板不做，工作流解析与状态机没有可执行的节点类型，验收只能停在「编译通过」。
3. **两者都是数据库层的直接下游**：表结构、删除保护、审计、密钥列已经就绪；本期只需给 `connectors` 补一列 `source_yaml`，不新增表。
4. **规划图把它们列为「根据各模块进行开发」的前两项**，且由同一人负责，接口与权限模型一次对齐，能减少后续返工。

### 1.3 在整体链路中的位置

```mermaid
flowchart LR
  SPA[官网 SPA<br/>/Centre/Flow] -->|Bearer access token| AUTH[鉴权<br/>JWKS 验签 + rank 映射]
  AUTH --> CAPI[连接器 API<br/>注册 / 查询 / 删除]
  AUTH --> WAPI[工作流 API<br/>后续模块]
  CAPI --> DB[(connectors<br/>secrets<br/>audit_logs)]
  WAPI --> DB
  ENGINE[解析 / 状态机<br/>后续模块] -->|按冻结版本读取 manifest| DB
  ENGINE -->|出站 HTTP + 密钥引用| EXT[外部系统<br/>QQ / 邮件 / 官网 API / Word]
  EXT -->|入站 HMAC 事件| ENGINE
```

鉴权是横切能力，连接器是「出站能力 + 入站声明 + 凭证」的登记中心；两者都不执行工作流，但决定了工作流能不能安全地跑起来。

### 1.4 与规划图、交接文档的对应关系

| 规划图 / 交接文档中的要求 | 本文落点 |
|---|---|
| 「独立微服务，前端仍使用原来的前端，只是后端会分出来一个」 | §3.1 部署形态：后端独立进程与子域，前端仍是官网 SPA，不拆微服务 |
| 「通过走社团官网的 JWT 认证接口来实现鉴权（`.well-known/access-token`）」 | §4.1–§4.5：引擎只验签、不签发；JWKS 端点与 claim 契约 |
| 「会挂该 API 在 flowapi 子域，即 URL 为 `flowapi.xauat.site`」 | §3.2 域名与基址；§3.5 跨域与反代 |
| 「引擎管理员（Founder / President / Minister）」 | §4.3 角色映射；§4.6 权限矩阵 |
| 「引擎成员（Department）」 | §4.3、§4.6：工作流 / 版本 / 运行只读；连接器与密钥无权限；唯一写操作是审批决定（由审批模块落地） |
| 「根据权限进入」 | §4.7：前端入口守卫 + 服务端默认拒绝；403 页 |
| 「创建连接器，分为 action、triggers 和相关鉴权」 | §5.1–§5.4：manifest 三层结构与校验 |
| 「通过 YAML 进行配置，并需要保存在数据库中」 | §5.3 YAML 规范；§5.6 存储契约（`manifest` JSONB + `source_yaml` 原文） |
| 「可以提供一个 AI 的 MCP……（后续动作，本期不做）」 | §2.3 非目标；FR-CONN-30 仅保留设计位 |
| 「工作流解析 / 状态机 / 前端制作 / 审核连接器」 | §2.3 非目标；仅定义接口边界（§5.7） |
| 数据库层交付：`connectors` 复合主键、`manifest` JSONB、删除保护、审计 | §5.6 存储契约；§5.5 生命周期；§5.11 审计 |

---

## 2. 目标与非目标

### 2.1 目标

1. **零二次登录**：官网已登录的用户打开 `/Centre/Flow`，引擎直接用官网 access token 完成鉴权；引擎不建账号、不建用户表、不签发 token。
2. **权限在服务端强制**：`admin`（Founder / President / Minister）可读写；`member`（Department）只在工作流 / 版本 / 运行范围内只读，连接器与密钥无权限；`Member`(10) 一律 403 且前端不显示入口。前端隐藏只是体验，不是授权。
3. **连接器即数据**：一个外部系统用一份 YAML 描述，包含 `actions`（出站）、`triggers`（入站）和相关鉴权；注册后成为不可变版本，保存在 `connectors` 表，运行时只读数据库，不读文件。
4. **凭证只写不读**：连接器的出站鉴权与入站验签只引用密钥名；密钥值 AES-256-GCM 加密存储，任何接口、日志、事件、审计、错误响应都不出现明文。
5. **先冻结契约，再写实现**：manifest v1、接口、错误码一次定清；后续只做向后兼容的新增，避免解析、状态机、前端各自理解一套 YAML。

### 2.2 成功指标

| 指标 | 目标 |
|---|---|
| 打开引擎后台需要的登录次数 | 0 次（沿用官网登录态） |
| 伪造 / 过期 / 换算法 / 错误 `usage` 的 token 被拒率 | 100%，且 401 与 403 可区分 |
| `Member`(10) 访问业务接口 | 100% 403，前台无入口 |
| `Department` 调连接器 / 密钥接口（含读） | 100% 403；工作流 / 运行读接口正常 |
| 从粘贴 YAML 到连接器可被画布引用 | ≤ 2 分钟（含校验、注册、下拉可见） |
| 连接器版本误删导致冻结流程失效 | 0 起 |
| 密钥明文出现在日志 / 响应 / 审计 / 事件 | 0 处 |
| 连接器校验错误可定位 | 100% 带字段路径；YAML 解析错误带行号 |
| 鉴权附加延迟（JWKS 已缓存） | P95 ≤ 5 ms |
| 同一连接器的两个版本并存 | 可同时被不同冻结版本引用，互不影响 |

### 2.3 非目标（本期明确不做）

| 不做 | 原因 / 归属 |
|---|---|
| 工作流解析、编译、三档校验 | 后续模块；本文只定义 `uses` 的解析约定 |
| 工作流任务状态机、调度、等待与恢复 | 后续模块 |
| 画布、运行详情、审批页等前端页面实现 | 「前端制作」任务；本文只给界面契约 |
| AI MCP / 连接器智能推荐 / 自然语言生成 YAML | 规划图明确为后续动作，本期不做 |
| 非 HTTP 连接器（脚本、容器、数据库直连） | 主 PRD §2.3：本期只有 HTTP |
| OAuth2 授权码、刷新令牌、第三方登录 | 引擎只做 resource server，不做授权服务器 |
| 自定义验签代码 / 连接器插件 | 安全边界：manifest 只做声明，验签由核心执行 |
| 密钥读取接口、密钥明文导出 | 只写不读（主 PRD 架构约束 5） |
| 自建用户表、账号体系、密码找回 | 复用官网（主 PRD §2.3） |
| Redis / 消息队列 | 主 PRD 用 `FOR UPDATE SKIP LOCKED`；`.env` 中的 Redis 仅为预留，不引入 |
| 多租户、计费、连接器市场 | 单社团单工作区 |
| 审批业务逻辑、审批人 / 审批 token / 审批页 | 独立审批服务（主 PRD §4.1.1），通过连接器接入 |
| 连接器可视化表单编辑器 | v1 以 YAML 为唯一编辑源；表单化列 P2，避免两套编辑模型 |
| 连接器「停用 / 下架」状态 | 本期无字段；用「删除未引用版本 + 注册新版本」替代，P2 再评估迁移 |

---

## 3. 系统形态与部署

### 3.1 形态：后端独立、前端沿用

规划图写的是「独立微服务，前端仍使用原来的前端，只是后端会分出来一个」。工程口径按主 PRD §4.2 落地：

- **后端**：一个独立部署的 Node 22 + Fastify 5 服务（容器 `clubflow`，端口 8081），挂在 `flowapi.xauat.site` 子域，连独立 PostgreSQL 实例的 `clubflow` 库。
- **前端**：仍然是官网 Vue 3 SPA 的一个路由模块 `/Centre/Flow`，不新开站点、不新做登录页、不复制侧栏与主题。
- **口径**：这是「模块化单体 + 一个独立服务」，不是把官网拆成微服务。对使用者的可见结果与规划图一致：页面不变，接口换域，部署与故障域独立。

### 3.2 域名与路径

| 用途 | 地址 | 说明 |
|---|---|---|
| 前端页面 | `https://www.xauat.site/Centre/Flow` | 官网 SPA 路由；连接器、密钥页面挂在其下 |
| 引擎 API 基址 | `https://flowapi.xauat.site/api/v1` | 本文所有接口均以此为前缀 |
| 官网 access token JWKS | `https://www.xauat.site/.well-known/access-token/jwks` | 以部署环境变量 `JWT_JWKS_URL` 为准；见 §4.4 |
| 入站 webhook | `https://flowapi.xauat.site/api/v1/hooks/...` | 触发模块最终确定路径与 token 形态；本模块只校验声明的形状 |
| 健康检查 | `/healthz`、`/readyz` | 仅反代 / 内网可达 |
| 指标 | `/api/v1/metrics` | 仅内网可达，不经公网反代 |
| 数据库 | 独立 PostgreSQL 实例，库名 `clubflow` | 连接信息只放部署环境 `.env`，不入库、不入文档 |

> 域名口径待核实：`.env.example` 当前写的是 `www.xauat.site`，主 PRD 附录 E 记录 id_token 的 `iss` 为 `https://api.xauat.site`。access token 的 JWKS 到底在哪个主机，必须由部署环境确认；本文不写死，统一读 `JWT_JWKS_URL`。见 §12 说明。

### 3.3 部署拓扑

```mermaid
flowchart TB
  U[浏览器<br/>官网 SPA] -->|HTTPS| N[反向代理 / nginx]
  N -->|www.xauat.site /| SPA[官网 Vue 3 SPA]
  N -->|www.xauat.site /api| NET[官网 .NET WebAPI]
  N -->|flowapi.xauat.site /api/v1| FLOW[ClubFlow Node 服务]
  FLOW -->|JWKS 拉取 / 缓存 10 分钟| JWKS[官网<br/>/.well-known/access-token/jwks]
  FLOW --> DB[(PostgreSQL<br/>clubflow)]
  FLOW -->|出站 action + 密钥引用| EXT[QQ / 邮件 / 官网 API / Word]
  EXT -->|入站 trigger + HMAC| FLOW
  SPA -.->|Bearer JWT + CORS| FLOW
```

### 3.4 环境变量

| 变量 | 用途 | 本模块引入 |
|---|---|---|
| `DATABASE_URL` | 引擎库连接串 | 复用 |
| `TEST_DATABASE_URL` | 集成测试库（`clubflowtest`，与开发库分离） | 复用 |
| `JWT_ISSUER` | 期望的 `iss`，与官网部署环境一致 | 是 |
| `JWT_AUDIENCE` | 期望的 `aud` | 是 |
| `JWT_JWKS_URL` | 官网 access token JWKS 端点 | 是 |
| `JWT_CLOCK_TOLERANCE_SECONDS` | 时钟偏移容忍，默认 60 | 是 |
| `CORS_ORIGINS` | 允许的前端 Origin，逗号分隔 | 是 |
| `CLUBFLOW_MASTER_KEY` | 密钥加密主密钥（base64 32 字节） | 是 |
| `CLUBFLOW_MASTER_KEY_PREVIOUS` | 轮换期上一代主密钥（P1） | 是 |
| `PORT` | 服务端口，默认 8081 | 复用 |
| `LOG_LEVEL` | 日志级别 | 复用 |

规则：

- 缺失 `JWT_ISSUER` / `JWT_AUDIENCE` / `JWT_JWKS_URL` / `CLUBFLOW_MASTER_KEY` 时，服务**启动失败**并说明缺哪个变量，不允许用默认值静默启动。
- 主密钥只从环境变量读取，不写入代码、镜像、数据库或文档；`.env` 已被 `.gitignore` 忽略。
- 新增变量同步补进 `.env.example`（只写占位符与说明）。

### 3.5 跨域与网络

- 前端在 `www.xauat.site`，API 在 `flowapi.xauat.site`，属于跨域。CORS 白名单只放官网 Origin 与开发环境 `http://localhost:5173`，未列入的 Origin 预检直接拒绝。
- 允许请求头：`Authorization`、`Content-Type`、`If-Match`、`Idempotency-Key`、`Last-Event-ID`；暴露响应头：`X-Request-Id`；预检缓存 10 分钟。
- 凭证走 `Authorization: Bearer`，不使用 Cookie，因此 `allowCredentials=false`，不存在 CSRF 面。
- TLS 在 nginx 终止；`flowapi.xauat.site` 必须有有效证书。生产环境只开 HTTPS。
- `/metrics`、`/healthz`、`/readyz` 不经公网反代；`/readyz` 允许反代探活但只返回 200/503 与最小信息。

---

## 4. 鉴权（Auth）

### 4.1 身份通道

| 通道 | 适用对象 | 凭证 | 有效期 | 本模块是否实现 |
|---|---|---|---|---|
| 官网 JWT | 引擎管理员、引擎成员 | 官网签发的 access token（RS256） | 跟随官网（实测 20 分钟） | **是** |
| Webhook HMAC | 调用引擎的外部系统 | HMAC-SHA256 + 时间戳 | 5 分钟窗口 | 声明在连接器，校验由核心执行（§5.7） |
| 审批签名链接 | 无账号的外部审批人 | 审批服务签发的链接 | 由审批服务定义 | 否（独立审批服务） |
| 服务凭证 | 官网 .NET → 引擎 | OIDC `client_credentials` + `flow.invoke` scope | 1 小时 | P0（FR-AUTH-17） |

本模块只实现第一条；后三条中，HMAC 的**声明与校验契约**在连接器部分定义，审批链接完全不在本期范围。

### 4.2 官网 JWT 契约

引擎是 **resource server**：只验签、不签发、不刷新、不黑名单。已实测的 access token payload：

| claim | 实际键名 | 用途 | 本模块处理 |
|---|---|---|---|
| 用户 ID | `sub` | 学号；作为 `actor_id` | 必填；缺失即 401 |
| 姓名 | `unique_name` | 中文名；作为姓名快照 | 缺失时降级为空并记 warn |
| 角色 | `http://schemas.microsoft.com/ws/2008/06/identity/claims/role` | 五级身份之一 | 必填；未知值按最低权限 |
| 重复用户 ID | `http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier` | 学号 | 不使用 |
| 令牌场景 | `usage` | `access` | **必须等于 `access`**，否则 401 |
| 授权范围 | `scope` | 内部登录恒为 `full` | **不用于授权**，只记录 |
| 其他 | `jti`、`iat`、`client_id`、`nbf`、`exp`、`iss`、`aud` | 标准字段 | 校验 `iss` / `aud` / `exp` / `nbf` |

已实测、必须在实现里处理的三个现实（详见主 PRD §6.2 与附录 E）：

1. **access token 与 id_token 是两套密钥**：access token 由 `RsaKeyManager` 的 PEM 签发，`/SSO/jwks` 是给 id_token 用的 `rsa-key.xml`。引擎**只能**用 B1 新增的 `/.well-known/access-token/jwks`，不得复用 `/SSO/jwks`。
2. **实际有效期 20 分钟，OAuth 响应的 `expires_in` 是硬编码 7200 秒**。前端若按 `expires_in` 刷新会晚 110 分钟，因此**必须靠 401 触发刷新**；这是必需项。
3. `iss` / `aud` 由官网环境变量 `JWT_ISSUER` / `JWT_AUDIENCE` 决定，默认 `iOS Club of XAUAT`；`appsettings.json` 的 `Jwt` 段不参与运行时。

### 4.3 角色映射与准入

| 官网身份 | rank | 引擎角色 | 准入 | 能力 |
|---|---|---|---|---|
| `Founder` | 50 | `admin` | ✓ | 读写全量 |
| `President` | 40 | `admin` | ✓ | 读写全量 |
| `Minister` | 30 | `admin` | ✓ | 读写全量（与 Founder / President 等价） |
| `Department` | 20 | `member` | ✓ | 工作流 / 版本 / 运行只读；连接器 / 密钥无权限；唯一写操作是被指派时提交审批决定（审批模块落地） |
| `Member` | 10 | — | ✗ 403 | 无；前台不显示入口 |
| 缺失 / 未知 / 非字符串 | — | — | ✗ 403 | 按最低权限处理，并记一条 warn 日志（不含 token） |

规则：

- 阈值固定为 rank ≥ 20 准入、rank ≥ 30 为 `admin`；**不设例外名单**。要放开只能改 PRD 与测试，不能在配置里加白名单。
- `admin` 三档完全等价，不做 Founder 独有权限；避免出现「只有某档能发布」的隐式规则。
- 角色值域只有上述五级；出现 `Admin`、空串、数字等一律按未知处理（403），不做模糊匹配。
- 角色 claim 的键名是长 URI，不能按 `role` 短名读取；实现时必须按全名取值。

### 4.4 验签实现要求

官网的 `.well-known/access-token` 端点是 **JWKS 公钥集合**，不是 token introspection：引擎在本地验签，不随每个请求回调官网，避免官网成为鉴权链路的单点与延迟瓶颈。

1. 算法白名单：`algorithms: ['RS256']`。拒绝 `none`、`HS*`、以及 B2 灰度窗口结束后的 XML-DSig URI（`http://www.w3.org/2001/04/xmldsig-more#rsa-sha256`）。
2. `iss` / `aud` 与 `JWT_ISSUER` / `JWT_AUDIENCE` 精确匹配，大小写敏感。
3. 校验 `exp` 与 `nbf`，`clockTolerance: '60s'`；`nbf` 必校，缺失 `nbf` 视为无效。
4. 校验 `usage === 'access'`；非 access 一律 401。
5. JWKS 用 `jose` 的 `createRemoteJWKSet`，缓存 10 分钟；遇到未知 `kid` **强制刷新一次**（只一次），刷新失败沿用旧缓存。
6. JWKS 拉取超时 3 秒；启动时主动拉取一次。**拉取失败则启动失败并退出**（容器按 restart 策略重试），错误信息明确写出「JWKS 不可用」；启动成功后若 JWKS 不可用但有缓存，可继续验签。**任何情况下都不降级到 PEM**。
7. 只使用 access token 的 JWKS 端点；不复用 `/SSO/jwks`。
8. 每个请求都验签；只缓存公钥集合，不缓存「已验签的 token」。
9. 官网约 90 天轮换一次密钥；轮换后上一代公钥至少保留 20 分钟（覆盖在途 token）。引擎遇未知 `kid` 刷新即可跟随，不重启。
10. 验签失败不返回具体原因（不区分「签名错」与「过期」给调用方），只在服务端日志按原因计数；响应统一 `CF-4010`。

### 4.5 登录与 401 处理时序

```mermaid
sequenceDiagram
  participant U as 浏览器（官网 SPA）
  participant W as 官网 WebAPI
  participant F as ClubFlow（flowapi）
  participant J as access-token JWKS

  U->>W: 官网登录（既有流程）
  W-->>U: access token（RS256，约 20 分钟）
  U->>F: GET /api/v1/auth/me<br/>Authorization: Bearer <token>
  F->>J: 拉取 JWKS（缓存 10 分钟；未知 kid 强制刷新）
  J-->>F: 公钥集合（kid）
  F->>F: 验签 + iss/aud/exp/nbf/usage
  F->>F: rank → role
  F-->>U: 200 {sub, name, rank, role, permissions}
  U->>F: 业务请求（带同一 token）
  F-->>U: 401 CF-4010（token 过期）
  U->>W: 静默刷新（既有刷新接口）
  W-->>U: 新 access token
  U->>F: 重放原请求（只重放一次）
  F-->>U: 200
  Note over U,F: 刷新失败 → 跳官网登录页并带 redirect 回 /Centre/Flow
```

前端约定：

- 引擎**没有登录页**；未登录 / 刷新失败时跳官网登录页，并在回跳参数里带上 `/Centre/Flow` 的当前地址。
- 401 时静默刷新并**只重放一次**；重放仍 401 才跳登录。不得弹自建登录框，不得循环刷新。
- 403 不刷新、不重试，直接进入 403 页并提示「当前身份无权限」。

### 4.6 权限矩阵（本模块相关操作）

| 操作 | `admin`（rank ≥ 30） | `member`（Department = 20） |
|---|---|---|
| 查看连接器列表 / 详情 | ✓ | ✗ 403 |
| 查看版本历史（含被引用数量） | ✓ | ✗ 403 |
| 查看引用明细（工作流 / 版本 / 步骤清单） | ✓ | ✗ 403 |
| 校验 YAML（不落库） | ✓ | ✗ 403 |
| 注册 / 升级连接器 | ✓（轻确认 + 影响面） | ✗ 403 |
| 删除未被引用的版本 | ✓（轻确认 + 引用清单） | ✗ 403 |
| 查看密钥列表（名称与元信息） | ✓ | ✗ 403 |
| 写入 / 轮换密钥 | ✓（轮换强确认；新建普通确认） | ✗ 403 |
| 查看审计日志 | ✓ | ✗ 403 |
| 查看自己的身份与权限 | ✓ | ✓ |
| 提交被指派的审批决定 | ✓ | ✓（审批模块实现；本模块不提供该接口） |

设计说明：

- `member` 无连接器与密钥读权限：主 PRD §6.5 只授予工作流 / 版本 / 运行只读，配置面默认拒绝，不设「只读连接器」的特例。
- `member` 的只读范围限工作流 / 版本 / 运行；连接器、密钥、审计等配置面全部 admin-only，路由统一挂 `admin` 守卫，而不是在 handler 里写 `if`。
- 二次确认分两档（主 PRD §6.5）：连接器注册 / 升级 / 删除为**轻确认**（二次点击 + 展示服务端实时影响面）；密钥**轮换**为**强确认**（必须输入与服务端一致的密钥名），密钥**新建**走普通确认。

### 4.7 根据权限进入

1. 进入 `/Centre/Flow` 先调 `GET /api/v1/auth/me`：
   - `admin`：显示「工作流 / 运行 / 连接器 / 密钥 / 审计」入口。
   - `member`：显示「工作流 / 运行 / 我的待办」；不显示连接器、密钥、审计入口，也不显示新建、发布、删除。
   - `Member`(10) 或未准入：不显示入口。
   `member` 的 `permissions` 只返回 `workflow:read` / `run:read` / `approval:decide`，不返回 `connector:*`、`secret:*`、`audit:read`。
2. 直接输入 URL 深链：前端路由守卫再次调 `/auth/me`；无权限显示 **403 页**（不是空白页、不是登录页），并提供「返回官网」。
3. 后端每个接口独立鉴权，默认拒绝：
   - 公开白名单仅：`/healthz`、`/readyz`、`/api/v1/metrics`（内网）、`/api/v1/hooks/*`（HMAC，由触发模块处理）。
   - 其余全部要求有效 JWT；写操作再要求 `admin`。
4. `member` 的工作流只读模式：顶部常驻「只读身份」提示，所有写按钮隐藏或禁用；连接器 / 密钥路由直接返回 403（没有只读页），不靠前端隐藏。

### 4.8 身份快照与隐私

- **不建用户表**，不做用户外键。审计与运行记录写 `actor_id = sub`、`actor_name = unique_name` 快照；改名或换届后历史记录不失真。
- 日志字段最多包含：`requestId`、`sub`、`role`、`route`、`method`、`status`、`latencyMs`；**不含** `Authorization`、Cookie、token 原文、token payload 全量。
- 错误响应不回显 token、不回显 `kid` 以外的签名信息、不返回堆栈。
- 审计写入复用 `writeAuditLog()`；本模块新增的 action 见 §5.11。

### 4.9 服务间身份

按主 PRD FR-12.15 实现：官网 .NET 调引擎时必须带 `scope=flow.invoke` 的 service token，不接受长期 API key。

- 识别 `client_credentials` 令牌（`sub` 为 client_id、`scope` 含 `flow.invoke`），映射为 `role=service`；
- 只允许调用明确列出的接口，默认拒绝；本模块交付中间件与单测，具体消费接口由后续模块按需加入白名单，加入前一律 403；
- 审计 `actor_id = client_id`，`actor_name` 用应用名快照。

本模块不新增 service 专用业务接口；消费方在后续模块接入时不需要改鉴权主干。

---

## 5. 连接器模板（Connector）

### 5.1 概念

| 术语 | 定义 |
|---|---|
| Connector | 一个外部系统的登记单元：`actions` 出站能力 + `triggers` 入站能力 + `auth` 凭证引用 + `egress_allow` 白名单 |
| Action | 一个具体的出站 HTTP 调用；全名 `{id}.{actionKey}`，节点用 `uses: {id}.{actionKey}@{version}` 引用 |
| Trigger | 一个入站事件声明：路径、签名算法、时间窗、入参 schema；验签与去重由核心执行 |
| Manifest | YAML 解析并规范化后的 JSON，存 `connectors.manifest`；是运行的唯一依据 |
| Source YAML | 注册时提交的原始 YAML，存 `connectors.source_yaml`；保留注释与键序，是编辑 / 回显依据 |
| Template | 预置的 YAML 骨架（官网 API / QQ / 邮件 / Word），不含实例数据与密钥值 |
| Version | 一次注册生成的不可变快照；升级 = 注册新版本，旧版本继续可被旧流程引用 |
| Secret | 加密凭证；manifest 只写名称，运行时按需解密，永不返回明文 |

**「连接器模板」的含义**：本模块交付的是「定义连接器的机制」——YAML 规范、校验器、注册与版本管理、模板库；**不是**替业务方写好审核 / QQ / 邮件等具体连接器。具体业务连接器由「审核等多个连接器制作」任务基于本文机制交付。

### 5.2 三层鉴权

连接器涉及三种完全不同的鉴权，不能混为一谈：

| 层 | 谁验证 | 依据 | 失败表现 |
|---|---|---|---|
| 管理面 | 引擎 | 官网 JWT + rank | 401 `CF-4010` / 403 `CF-4030` |
| 出站 | 外部系统 | `manifest.auth` + 引用的 secret | 外部 401/403 视为节点失败，不自动重试，错误体脱敏 |
| 入站 | 引擎核心 | `manifest.triggers.*.signature / window / secret` | 签名不符 401、路径不存在 404、超限 429 |

**运行期身份**：节点出站只用连接器的服务凭证（`manifest.auth` + secret），**不继承触发者的 access token**，也不把用户 token 透传给外部系统；触发者身份只写入 `runs.triggered_by` / `triggered_by_name` 与审计。

### 5.3 Manifest YAML 规范 v1

#### 5.3.1 顶层字段

```yaml
apiVersion: clubflow/connector/v1   # 必填，固定值
id: qq                              # 必填，连接器 ID，不含点
version: 1                          # 必填，正整数；首次为 1，之后必须为 max + 1
title: QQ 机器人（AstrBot）          # 必填，≤ 80 字符
description: 向群聊或私聊发消息       # 可选，≤ 500 字符
kind: http                          # 必填，本期仅 http
egress_allow:                       # 有 actions 时必填且非空；最多 20 条
  - https://astrbot.example.com:443
auth:                               # 有 actions 时必填
  kind: bearer                      # none / bearer / basic / header
  secret: QQ_BOT_TOKEN              # 密钥名；仅引用，不写值
actions:                            # 可空（仅入站的连接器）
  message.send:                     # actionKey；单版本内唯一
    ...
triggers:                           # 可空
  message.received:
    ...
```

| 字段 | 必填 | 类型 | 约束 |
|---|---|---|---|
| `apiVersion` | 是 | string | 只能是 `clubflow/connector/v1`；不支持其他值 |
| `id` | 是 | string | `^[a-z][a-z0-9-]{1,31}$`；不含点、不含大写；同一 id 的多个版本指向同一外部系统，不与其他连接器共用 |
| `version` | 是 | integer | ≥ 1；新注册必须等于当前最大版本 + 1 |
| `title` | 是 | string | 1–80 字符，允许中文 |
| `description` | 否 | string | ≤ 500 字符 |
| `kind` | 是 | string | 本期仅 `http` |
| `egress_allow` | 条件 | string[] | 有 `actions` 时必填非空；每项是 `host`（等价 `https://host:443`）、`https://host[:port]` 或 `http://host[:port]`；不支持裸 `host:port`；规范化后存 `scheme://host:port` |
| `auth` | 条件 | object | 有 `actions` 时必填；仅含 `triggers` 时可省略；`kind=none` 时不需要 `secret` |
| `actions` | 否 | map | key 为 actionKey；至少一个 action 或一个 trigger |
| `triggers` | 否 | map | key 为 triggerKey；与 actionKey 同一命名空间下不得重名 |

#### 5.3.2 `auth` 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `kind` | 是 | `none` / `bearer` / `basic` / `header` |
| `secret` | 条件 | `kind != none` 时必填；密钥名，必须已存在于 `secrets` 表 |
| `username` | 条件 | 仅 `basic`：用户名；与 `secret` 组合成 `Basic base64(username:secret)` |
| `header` | 条件 | 仅 `header`：自定义请求头名，如 `X-Api-Key`；不得是保留头 |

规则：

- `auth` 只能引用密钥名，**不得出现任何明文值**；YAML 里写 `token: abc` 会被 strict 模式判为未知字段并拒绝。
- 鉴权作用于该连接器的**所有 action**；v1 不支持按 action 覆盖鉴权（避免一份 manifest 里出现多套凭证）。
- 允许的请求头名不能是 `Authorization`、`Cookie`、`Host`、`Content-Length`、`X-Idempotency-Key`、`X-ClubFlow-*`。
- `none` 仅用于公开接口；注册时给出 warning `W004`（无鉴权），不阻断。
- 仅含 `triggers` 的连接器可以省略 `auth`，此时每个 trigger 必须显式声明 `secret`（不能继承）。

#### 5.3.3 `actions` 字段

| 字段 | 必填 | 类型 | 约束 |
|---|---|---|---|
| `method` | 是 | string | `GET` / `POST` / `PUT` / `PATCH` / `DELETE` |
| `path` | 是 | string | 以 `/` 开头；不得含协议、主机、`..`、CRLF、`{{ }}`；可含 `{inputName}` 占位符，占位符必须是已声明的必填标量入参 |
| `encoding` | 否 | string | `json`（默认）/ `form` |
| `headers` | 否 | map | 静态字符串；值 ≤ 1 KB；不得含 CRLF；不得是保留头 |
| `input` | 否 | object | JSON Schema 子集，根必须是 `type: object` |
| `output` | 否 | object | JSON Schema 子集，根必须是 `type: object` |
| `response` | 否 | string | `json`（默认）/ `text`；`text` 时出参固定为 `{ text: string }` |
| `timeout` | 否 | string | `1s`–`10m`，默认 `60s`；支持 `s` / `m` 单位 |
| `retry` | 否 | object | `{ max: 0–5, backoff: fixed\|exponential, on: [5xx, timeout] }`；默认 `max: 0` |
| `idempotent` | 否 | boolean | 默认 `false`；为 `false` 时禁止自动重试（即使写了 `retry`，也只给 warning） |

请求映射规则（v1 冻结）：

- `GET`：`input` 只能是标量字段（`string` / `number` / `integer` / `boolean`），作为查询参数；不发送 body。
- `POST` / `PUT` / `PATCH` / `DELETE`：`encoding: json` 时把 `input` 对象作为 JSON body；`encoding: form` 时按 `application/x-www-form-urlencoded` 展开，仅允许标量与标量数组。
- `path` 中的 `{name}` 用同名入参做 URL 编码后替换；被占位符消费的字段不再重复出现在查询参数或 body 中；替换后仍必须落在 `egress_allow` 声明的主机上。
- `headers` 与 `auth` 生成的请求头合并；同名时以 `auth` 为准并给出 warning `W005`。
- 不允许通过表达式或 `{{ }}` 动态改 URL、方法、主机；`path` 里只允许 `{name}` 占位。
- `response: text` 时出参固定为 `{ text: string }`，不得再声明 `output`；声明了 `output` 且 `response: json` 时才按 schema 校验出参。

#### 5.3.4 `triggers` 字段

| 字段 | 必填 | 类型 | 约束 |
|---|---|---|---|
| `method` | 是 | string | 本期固定 `POST` |
| `path` | 是 | string | 以 `/hooks/` 开头；全局唯一；形状与最终 token 形态由触发模块对齐（§12 N7） |
| `signature` | 是 | string | 本期仅 `hmac-sha256` |
| `window` | 否 | string | `1m`–`15m`，默认 `5m` |
| `secret` | 条件 | string | 验签密钥名；省略时继承 `auth.secret`；`auth.kind=none` 时必须显式声明 |
| `input` | 否 | object | JSON Schema 子集，根必须是 `type: object` |

规则：

- **manifest 只声明**签名算法、路径、窗口与密钥名；验签、时间窗、事件去重、限流全部由核心执行。manifest 中出现 `verify`、`script`、`code` 等字段一律拒绝（strict）。
- 触发器路径必须全局唯一；注册时查库校验，冲突返回 `CF-4102`。
- 触发器的事件去重与签名按 §5.3.5 执行；`node_waits` 的 `(connector_id, event_id)` 唯一约束是最终防线。

#### 5.3.5 入站签名与事件规范（v1 冻结）

触发器的验签由核心执行，v1 固定如下；外部系统（审批服务、QQ 等）必须按同一规范签名。

| 项 | 规范 |
|---|---|
| 请求头 `X-ClubFlow-Timestamp` | Unix 秒（10 位十进制，UTC）；与服务器当前时间偏差超过 `window` 拒绝，未来时间同样拒绝 |
| 请求头 `X-ClubFlow-Signature` | `sha256=<hex>`，小写十六进制；HMAC-SHA256 输出 |
| 签名串 | `timestamp + "." + rawBody`：timestamp 为头值原字符串，`rawBody` 为请求体原始字节（UTF-8 JSON，不重新序列化、不裁剪空白） |
| 密钥 | trigger 的 `secret`（省略时继承 `auth.secret`）；按 UTF-8 字节直接作为 HMAC key，不做 base64 解码 |
| `eventId` | 请求体顶层字符串字段，1–128 字符，必填；核心先解析再按 `(connectorId, eventId)` 去重 |
| 去重 | 重复 `eventId` 不创建新 run，返回 200 `{ "duplicate": true }`；首次成功返回 202 |
| 失败 | 缺头 / 签名不符 / 时间窗超限 → 401 `CF-4010`；路径不存在 → 404；body 超 1 MB → 413 |
| 比较 | 签名使用常量时间比较；验签失败不返回具体原因 |

规则：

- 只接受未压缩请求体（`Content-Encoding: identity` 或缺失）；出现 gzip 等编码返回 415，避免「先解压还是先验签」的分歧。
- 反代不得改写请求体；签名针对客户端发出的原始字节。时间同步依赖 NTP，部署时确认服务器时间偏差 ≤ 30 秒。
- 每个 trigger 的 `input` schema 必须声明 `eventId`（`type: string`）并列入 `required`；注册时校验，缺失返回 `CF-4102`。
- 验签通过后才解析 JSON 与 `input` schema；`eventId` 缺失或类型错误按 400 处理，不计入去重。

#### 5.3.6 JSON Schema 子集

`input` / `output` 只支持以下关键字，避免引入完整 JSON Schema 实现：

- `type`（`object` / `string` / `number` / `integer` / `boolean` / `array`）
- `properties`、`required`、`additionalProperties`（只允许布尔）
- `items`、`enum`、`default`、`description`
- `minimum`、`maximum`、`minLength`、`maxLength`、`pattern`

限制：根类型必须是 `object`；嵌套深度 ≤ 8；单 schema 属性数 ≤ 100；单 schema 序列化后 ≤ 64 KB；不支持 `$ref`、`oneOf`、`anyOf`、`allOf`、`format`、`patternProperties`、`dependencies`。

#### 5.3.7 完整示例

```yaml
apiVersion: clubflow/connector/v1
id: qq
version: 1
title: QQ 机器人（AstrBot）
description: 向群聊或私聊发送文本消息
kind: http

egress_allow:
  - https://astrbot.example.com:443

auth:
  kind: bearer
  secret: QQ_BOT_TOKEN

actions:
  message.send:
    method: POST
    path: /api/v1/im/message
    encoding: json
    headers:
      Content-Type: application/json
    input:
      type: object
      additionalProperties: false
      required: [target, text]
      properties:
        target:
          type: string
          description: 群号或 QQ 号
        text:
          type: string
          maxLength: 2000
    output:
      type: object
      required: [messageId]
      properties:
        messageId:
          type: string
    timeout: 30s
    idempotent: false

triggers:
  message.received:
    method: POST
    path: /hooks/qq/message-received
    signature: hmac-sha256
    window: 5m
    secret: QQ_WEBHOOK_SECRET
    input:
      type: object
      required: [eventId, messageId, text]
      properties:
        eventId:
          type: string
        messageId:
          type: string
        text:
          type: string
```

### 5.4 校验规则

注册与校验共用同一套校验器，分四步执行；`/validate` 只读不写，注册时在事务内重新执行（不信任前端结果）。

| 步骤 | 检查内容 | 失败码 |
|---|---|---|
| 1. 解析 | UTF-8、单文档、≤ 256 KB、别名展开 ≤ 100、无重复键、根为 mapping | `CF-4101` |
| 2. 结构 | strict 未知字段、必填、类型、长度、枚举、JSON Schema 子集与深度限制 | `CF-4101` |
| 3. 语义 | `id` / actionKey / triggerKey 命名；至少一个 action 或 trigger；action 内键不重复；`version ≥ 1`；`apiVersion` 正确；title 不要求唯一 | `CF-4102` |
| 4. 安全与预检 | `path` 形状与占位符；保留头；`egress_allow` 形状（IP / 回环 / 通配 / 私有段拒绝）；`timeout` / `retry` 上限；trigger 签名与窗口；secret 是否存在；trigger 路径是否全局唯一；版本是否 max + 1 | `CF-4102` / `CF-4103` / `CF-4106` |

关键规则明细：

| 规则 | 说明 | 错误码 |
|---|---|---|
| `id` 规则 | 小写字母开头，允许数字与连字符，2–32 字符，不含点 | `CF-4102` |
| actionKey 规则 | 小写字母开头，允许数字、点、下划线、连字符，1–64 字符 | `CF-4102` |
| 全名唯一 | 同一版本内 `{id}.{actionKey}` 不得重复；不同版本可同名 | `CF-4102` |
| 版本连续 | 新注册 `version` 必须等于当前最大版本 + 1；同版本重复注册拒绝 | `CF-4106` |
| 路径安全 | `path` 不得是绝对 URL、不得含 `..`、`//`、CRLF、`{{ }}`；占位符必须已声明 | `CF-4102` |
| 白名单 | 禁止 `*`、IP 字面量、`localhost`、`127.0.0.0/8`、`10/8`、`172.16/12`、`192.168/16`、`169.254/16`、`::1`、云元数据地址；最多 20 条 | `CF-4102` |
| 超时 / 重试 | `timeout` 1s–10m；`retry.max` 0–5；`on` 只能是 `5xx` / `timeout` | `CF-4102` |
| 密钥存在 | `auth.secret` 与显式 `triggers.*.secret` 必须已在 `secrets` 表中 | `CF-4103` |
| 触发器 | `signature` 仅 `hmac-sha256`；`window` 1m–15m；`path` 以 `/hooks/` 开头且全局唯一；`input` 必须声明必填的 `eventId`（string） | `CF-4102` |
| 禁止代码 | 任何 `verify` / `script` / `code` / `handler` 字段都拒绝 | `CF-4101`（strict 未知字段） |
| 大小限制 | YAML ≤ 256 KB；schema ≤ 64 KB；headers ≤ 20 项、单值 ≤ 1 KB | `CF-4101` |

**Warning（不阻断注册）**：

| 编号 | 场景 | 提示 |
|---|---|---|
| `W001` | action 未声明 `output` | 下游无法校验出参，运行失败时更难定位 |
| `W002` | `egress_allow` 使用 `http://` | 凭证可能明文传输，建议改用 HTTPS |
| `W003` | 声明了 `retry` 但 `idempotent=false` | 自动重试不会生效，只能人工重试 |
| `W004` | `auth.kind=none` | 该连接器调用外部时没有任何鉴权 |
| `W005` | `headers` 与 `auth` 同名 | 实际以 `auth` 为准 |
| `W006` | `egress_allow` 存在重复条目 | 重复条目会被忽略，建议去重 |

> 按主 PRD FR-7.6：默认拒绝内网 / 回环 / 云元数据地址；确需放开时，只能由管理员修改部署级全局配置并写审计，设计者与 manifest 无权放行。

### 5.5 生命周期与版本

```mermaid
stateDiagram-v2
  [*] --> 草稿: 管理员粘贴 YAML
  草稿 --> 已校验: POST /connectors/validate（不落库）
  已校验 --> 冻结vN: POST /connectors（重新校验 + 预检）
  冻结vN --> 冻结下一版: 基于 vN 修改后注册（版本必须 max+1）
  冻结下一版 --> 被引用: 发布工作流冻结 uses
  冻结下一版 --> 已删除: DELETE（无引用）
  被引用 --> 被引用: 仍可注册 vN+1，vN 不可删
  冻结vN --> 已删除: DELETE（无引用）
  被引用 --> 已删除: 引用全部下线后 DELETE
```

规则：

1. **不可原地修改**：没有 `PUT /connectors/{id}`；同一 `(id, version)` 只能存在一次。要改就注册新版本。
2. **版本单调**：新版本号必须等于当前最大版本 + 1；跳号或回退一律 `CF-4106`。删除版本不会改写其他版本号；若删掉的是最大版本，其号可能在下次注册时被复用（此时已无引用）。若需要严格单调，需增加高水位字段，列入 P2。
3. **删除保护**：任一 `workflow_versions.dsl` 的步骤 `uses` 仍引用该 `(id, version)` 时，删除返回 409 + 引用清单；草稿引用不参与保护（与现有 `deleteConnectorVersion()` 一致）。
4. **发布锁协议**：工作流发布 / 回滚写 `workflow_versions` 时，必须在同一事务内对引用的 connector 行加 `FOR SHARE`，与删除的 `FOR UPDATE` 配合，避免「检查时无引用、删除后出现引用」。
5. **版本并存**：`api.activity.create@1` 与 `@2` 可同时存在，不同冻结流程各用各的；运行时只按冻结版本取 manifest。
6. **不做停用 / 下架**：v1 没有 `disabled` 字段；不想让人用就注册新版本并在标题 / 描述里标注，或删除未引用版本。P2 再评估。

### 5.6 存储契约

**不新增表；新增一列 `connectors.source_yaml`**（本次确认 N3）。其余复用数据库层已交付的 `connectors` / `secrets` / `audit_logs` / `idempotency_keys`。

| 数据 | 表 | 写入内容 |
|---|---|---|
| 连接器版本 | `connectors` | `id`、`version`、`kind='http'`、`manifest`（规范化 JSONB，执行权威）、`source_yaml`（提交的原始 YAML，编辑 / 回显权威，保留注释）、`created_by`（学号）、`created_at` |
| 密钥 | `secrets` | `name`、`cipher`、`nonce`、`key_version`、`created_by`、`created_at`、`updated_at` |
| 审计 | `audit_logs` | `actor_id`、`actor_name`、`action`、`target_type='connector'`、`target_id={id}@{version}`、`before` / `after`（不含密钥值）、`ip`、`ts` |
| 幂等 | `idempotency_keys` | `scope='user:<sub>'`、`key=sha256(Idempotency-Key)`、`request_hash`、`response`、`exp`（24 小时） |

**写入规则**：

1. 注册时在**同一事务**插入 `manifest` 与 `source_yaml`；两者必须来自同一次校验，禁止只写一个。
2. `source_yaml` 按提交内容保存（UTF-8、LF，保留注释、键序、缩进、引号风格）；仅统一换行，不做重排。
3. `manifest` 由同一次解析生成：补默认值、键排序、数组保序；不含注释 / 缩进 / 行号。`canonicalize(parse(source_yaml))` 必须等于 `manifest`，集成测试断言。
4. 注册后不可原地修改，无 UPDATE 路径。详情 / 编辑器返回 `source_yaml`，不重新渲染，历史注释与格式原样可读。
5. 新增 SQL 迁移：`connectors.source_yaml text`。当前表为空可直接 NOT NULL；若已有数据，先用 manifest 渲染回填再设非空（历史行只能恢复语义，注释无法恢复）。迁移由本模块提交，陈智祥评审。
6. 注释安全：`source_yaml` 仅 admin 可读；禁止在注释中写密钥值，注册页给出提示；发现泄漏按密钥泄漏流程处理。

**manifest 规范化规则**（只影响执行副本，不影响原文）：

1. 补齐默认值：`kind=http`、`timeout=60s`、`retry.max=0`、`idempotent=false`、`response=json`、`encoding=json`、`headers={}`、`egress_allow=[]`（无 actions 时）。
2. 键排序：`actions` / `triggers` 按 key 升序；对象键按字典序；数组保持原顺序。
3. 注释、锚点、缩进、行号、原始引号风格只保留在 `source_yaml`，不进入 `manifest`。
4. 服务层不提供 UPDATE 路径；集成测试必须验证「注册同版本失败」与「无 PUT 接口」。

**为什么同时存两份**：

- YAML 是给人编辑的：注释、键序、缩进有维护价值；JSONB 是给执行 / 校验的：类型稳定、运行时不需再解析 YAML。
- 唯一写入点是注册，且注册后不可变；`manifest` 永远由 `source_yaml` 在同一次请求中派生，不存在双写漂移。
- 只存 YAML：运行时每步解析、类型不稳；只存 JSONB：编辑器丢注释。两者都存，空间成本可忽略（单版本 ≤ 256 KB）。
- 因此「YAML 保存在数据库中」现在字面成立：原文在 `source_yaml`，执行语义在 `manifest`，两者一一对应。

### 5.7 与解析 / 运行时的接口边界

本模块只提供**定义与查询**；执行由后续模块负责。为避免各自实现一套，冻结以下边界：

| 能力 | 归属 | 契约 |
|---|---|---|
| 读取版本 | 连接器模块 | `getConnectorVersion(id, version)`；不存在抛 `ConnectorVersionNotFoundError`（映射 `CF-4104`） |
| 读取原文 | 连接器模块 | `getConnectorSource(id, version)` 仅 admin；返回 `source_yaml`，只用于编辑 / 导出，不参与执行 |
| 解析 `uses` | 连接器模块 | `resolveAction(uses: string)` → `{ connectorId, actionKey, version, action }`；格式非法抛语义错误（映射 `CF-4002`） |
| 构造请求 | 连接器模块（纯函数） | `buildRequest(manifest, actionKey, withValues, runContext)` → `{ method, url, headers, body }`；不做网络 IO |
| 出网白名单 / SSRF | 运行时 | 使用 `manifest.egress_allow`；解析后 IP 直连、拒绝内网、重定向逐跳复检；拒绝时 `CF-4220` |
| 幂等键 | 运行时 | 注入 `X-Idempotency-Key: {runId}:{nodeId}:{attempt}`；连接器与 manifest 不得覆盖 |
| 密钥解密 | 密钥服务 | 只在发请求 / 验签前一刻解密；不缓存明文；失败不打印密文 |
| 触发器验签 | 运行时 / 核心 | 按 §5.3.5 的签名规范、`window`、`secret` 校验；manifest 不提供代码 |
| 发布锁 | 工作流模块 | 发布事务内对引用 connector 行 `FOR SHARE`；与删除保护配合 |
| 版本冻结 | 工作流模块 | DSL 只写 `uses`；发布时校验目标版本存在且 action 存在 |

### 5.8 密钥（Secret）管理

| 项目 | 要求 |
|---|---|
| 加密 | AES-256-GCM；主密钥 `CLUBFLOW_MASTER_KEY`（base64 32 字节）；每次写入随机 12 字节 nonce；`key_version` 记录代次 |
| 只写不读 | 不提供读取明文的接口；列表只返回 `name` / `keyVersion` / `createdBy` / `updatedAt`；轮换用同名 `POST` 覆盖 |
| 命名 | `^[A-Z][A-Z0-9_]{2,63}$`；全库唯一；创建后不改名（改名等于新密钥） |
| 值大小 | 1 B–64 KB；允许 PEM / JSON 等任意文本 |
| 引用 | 只允许出现在 `manifest.auth.secret` 与 `triggers.*.secret`；禁止出现在 `with`、表达式、日志、事件、审计、响应体 |
| 注释安全 | `source_yaml` 仅 admin 可读；禁止在 YAML 注释中写密钥值；注册页提示，发现泄漏按密钥泄漏流程处理 |
| 二次确认 | 轮换必须带 `confirmName`，与服务端密钥名完全一致，否则 400（主 PRD §6.5 强确认）；新建只需普通确认（展示名称与用途），不要求输入名称 |
| 轮换 | 新密文用新 `key_version`；旧密文用 `CLUBFLOW_MASTER_KEY_PREVIOUS` 解密；重加密任务可重跑、幂等（P1） |
| 删除 | **不提供删除接口**；避免删掉密钥导致连接器全面 401。确需清理走运维 SQL 并审计（P2） |
| 审计 | 记录 `secret.write` / `secret.rotate`，before/after 只含 `name` 与 `keyVersion`，绝不记录值 |

### 5.9 内置模板（P1）

模板是 YAML 骨架 + 填写说明，不含密钥值。首版维护四份：官网 API 与 QQ 在 P1 交付，Word 与邮件 / 审批服务在 P2 补齐；随代码仓库以 YAML 文件形式维护（具体目录在实现计划中定）。

| 模板 | `id` 示例 | 鉴权 | actions | triggers | 优先级 |
|---|---|---|---|---|---|
| 社团官网业务接口 | `api` | bearer（`WEBAPI_TOKEN`） | `plan.detail`、`activity.create`、`plan.reject` | 可选 | P1 |
| QQ 机器人（AstrBot） | `qq` | bearer（`QQ_BOT_TOKEN`） | `message.send` | `message.received`（HMAC） | P1 |
| Word 插值服务 | `word` | bearer / none | `document.interpolate` | 无 | P2 |
| 邮件 / 审批服务 | `mail` / `approval` | bearer（`APPROVAL_TOKEN`） | `task.create`、`task.cancel`、`task.query` | `task.completed`（HMAC） | P2，依赖审批服务契约 |

模板只覆盖「能跑通一条真实流程」所需的最小 action；审核等具体连接器由后续任务补齐。

### 5.10 管理界面契约

页面由「前端制作」任务实现，本模块只冻结交互与数据契约；连接器与密钥页面仅 admin 可进，非 admin 深链直接 403。

| 区域 | 要求 |
|---|---|
| 连接器列表 | 仅 admin；展示 `id` / `title` / 最新版本 / action 数 / trigger 数 / 最近更新 / 被引用流程数；支持搜索与按「有 trigger / 无 trigger」筛选；空态给出「从模板开始」 |
| 连接器详情 | 左侧版本列表（最新在前），右侧展示 `source_yaml` 原文（保留注释 / 键序）；可切换历史版本；显示「基于此版本注册新版本」；引用数量与明细均仅 admin 可见（`GET .../references`） |
| YAML 编辑器 | CodeMirror 6 + YAML 语法；加载 `source_yaml`；行号；「校验」按钮 + 输入防抖 500 ms 自动校验；错误按行高亮；顶部常驻「可注册 / 有错误」状态 |
| 校验结果 | 逐条列出：级别、字段路径、行号、文案；点击定位到行；warning 与 error 分区展示；最多展示 50 条，超出提示「还有 N 条」 |
| 注册确认 | 轻确认弹窗：展示版本号（旧 → 新）、action / trigger 增减、被引用流程数；二次点击才提交；提交后跳详情 |
| 删除版本 | 轻确认弹窗：展示引用清单（工作流 / 版本 / 步骤）；有引用时禁用删除按钮并解释原因 |
| 密钥页 | 仅 admin；列表只显示名称、`key_version`、更新人、更新时间；新建普通确认，轮换要求手动输入名称；输入框 `type=password`，提交后清空，不回显 |
| 权限页 | 非 admin 访问连接器 / 密钥路由 → 403 页；工作流页面才存在只读模式，连接器不提供「只读浏览」 |
| 错误页 | 401 → 静默刷新（见 §4.5）；403 → 无权限页；404 → 不存在；503 → 依赖不可用并给重试按钮 |

### 5.11 审计

| action | 触发 | before → after |
|---|---|---|
| `connector.register` | 注册新版本 | 无 → `{ id, version, actionKeys, triggerKeys, title }` |
| `connector.delete_version` | 删除未引用版本 | `{ id, version, references }` → 无 |
| `secret.write` | 新建密钥 | 无 → `{ name, keyVersion }` |
| `secret.rotate` | 轮换密钥 | `{ name, keyVersion }` → `{ name, keyVersion + 1 }` |
| `auth.denied`（P2） | 403（可选采样） | 无 → `{ route, requiredRole, actualRole }` |

要求：写操作**成功与失败都留痕**（失败至少记 `actor_id`、动作、目标、错误码）；`before` / `after` 不得包含密钥值、token、请求头凭证。

---

## 6. 功能需求

### 6.1 鉴权

| ID | 需求 | 优先级 | 验收 |
|---|---|---|---|
| FR-AUTH-01 | 引擎只做 resource server：只验官网 access token，不签发、不刷新、不建用户表、不做 token 黑名单 | P0 | 仓库无登录 / 发 token 接口；无用户表；`/auth/me` 只读 token claim |
| FR-AUTH-02 | 验签算法白名单 `RS256`；拒绝 `none`、`HS*`、非白名单算法 | P0 | 四类伪造 token 全部 401 `CF-4010` |
| FR-AUTH-03 | 校验 `iss` / `aud` / `exp` / `nbf`（容忍 60 秒），`nbf` 必校 | P0 | 错 issuer、错 audience、过期、未来 `nbf` 各一个用例 |
| FR-AUTH-04 | 校验 `usage === 'access'`；非 access 一律 401 | P0 | 把 `usage` 改成 `refresh` 的 token 401 |
| FR-AUTH-05 | JWKS 缓存 10 分钟；未知 `kid` 强制刷新一次；刷新失败沿用缓存 | P0 | 轮换后旧 token 仍可验；未知 kid 触发一次刷新（日志计数） |
| FR-AUTH-06 | 启动时 JWKS 不可用则 fail-fast：`/readyz` 503 且不接流量，不降级 PEM | P0 | 断开 JWKS 后重启，进程不进入 ready；错误信息说明原因 |
| FR-AUTH-07 | 只使用 `/.well-known/access-token/jwks`，不复用 `/SSO/jwks` | P0 | 代码与配置中不存在 `/SSO/jwks` 作为验签来源 |
| FR-AUTH-08 | 角色从长 URI claim 读取，映射五级；未知 / 缺失按最低权限 | P0 | 五级各一个用例；未知角色 403 |
| FR-AUTH-09 | 准入 rank ≥ 20；`admin` = rank ≥ 30；`member` = 20；`Member`(10) 403 | P0 | 五档账号各测一次；阈值固定无白名单 |
| FR-AUTH-10 | 权限分层：admin 读写；member 只在工作流 / 版本 / 运行只读；连接器、密钥、审计 admin-only | P0 | member 调连接器 / 密钥 / 审计接口 403；工作流 / 运行读接口 200 |
| FR-AUTH-11 | 默认拒绝：除公开白名单外全部要求 JWT | P0 | 新增路由未显式声明 public 时自动 401 |
| FR-AUTH-12 | 401 / 403 严格区分；401 带 `WWW-Authenticate: Bearer`；403 不泄漏资源存在性 | P0 | 无 token 401；低权限 403；错误体不含堆栈 |
| FR-AUTH-13 | `GET /api/v1/auth/me` 返回 `sub` / `name` / `rank` / `role` / `permissions` | P0 | 前端路由守卫只依赖该接口；字段齐全 |
| FR-AUTH-14 | CORS 白名单、允许头、暴露 `X-Request-Id`、预检缓存 10 分钟、不用 Cookie | P0 | 白名单 Origin 通过；非白名单预检被拒 |
| FR-AUTH-15 | 前端 401 静默刷新并重放一次；失败跳官网登录并带 redirect | P0 | 过期 token 不弹登录框；刷新失败回跳正确 |
| FR-AUTH-16 | 姓名快照：审计 / 运行记 `actor_id` + `actor_name`；不建用户表 | P0 | 改名后历史记录仍显示旧名 |
| FR-AUTH-17 | 服务间身份：校验 `scope=flow.invoke` 的 service token，映射 `role=service`；默认拒绝，白名单接口才放行；不接受长期 API key | P0 | 无 token / 无 scope 403；中间件单测；后续模块接入不改鉴权主干 |
| FR-AUTH-18 | 写接口按 `sub` / IP 限流，超限 429 `CF-4290` | P1 | 1 分钟超限返回 429；不影响读接口 |
| FR-AUTH-19 | 日志脱敏：Authorization、Cookie、token、签名 query 不落日志 | P0 | 日志全文搜索 token 字符串 0 命中 |
| FR-AUTH-20 | 启动自检：缺 `JWT_*` / `CLUBFLOW_MASTER_KEY` 直接失败并指明变量 | P1 | 删变量启动，进程退出且错误可读 |

### 6.2 连接器

| ID | 需求 | 优先级 | 验收 |
|---|---|---|---|
| FR-CONN-01 | 管理员以 YAML 为唯一编辑源创建连接器；系统解析、校验、注册为新版本 | P0 | 合法模板 YAML 注册成功；无 YAML 之外的建连方式 |
| FR-CONN-02 | 顶层字段 `apiVersion` / `id` / `version` / `title` / `kind` / `egress_allow` / `auth` / `actions` / `triggers` 按 §5.3 校验 | P0 | 缺字段 / 多字段 / 类型错各一个用例 |
| FR-CONN-03 | `actions` 支持 method / path / encoding / headers / input / output / response / timeout / retry / idempotent | P0 | 每个字段至少一条正例与反例 |
| FR-CONN-04 | `triggers` 支持 method / path / signature / window / secret / input | P0 | 合法 trigger 注册成功；`sha1`、30m 窗口被拒 |
| FR-CONN-05 | `auth` 支持 none / bearer / basic / header；值只能引用密钥名 | P0 | 明文值、未知字段、未声明 secret 均被拒 |
| FR-CONN-06 | 四步校验（解析 / 结构 / 语义 / 安全预检）逐条返回字段路径与行号 | P0 | 每条错误可定位；解析错误带行号 |
| FR-CONN-07 | `/validate` 不落库；`/register` 在事务内重新校验，不信任前端结果 | P0 | 调 validate 前后 `connectors` 行数不变；绕过 validate 直接注册仍被校验 |
| FR-CONN-08 | 版本不可变：同 `(id, version)` 不可覆盖；无更新接口；新版本必须 max + 1 | P0 | 重复注册 409 `CF-4106`；`PUT` 返回 405；跳号 409 |
| FR-CONN-09 | 命名规则：`id` 不含点；actionKey 可含点；`{id}.{actionKey}` 单版本内唯一 | P0 | 非法 id、重复 actionKey 各一个用例 |
| FR-CONN-10 | 注册成功后写 `connectors`：`kind='http'`、规范化 `manifest`、原始 `source_yaml`、`created_by`、`created_at`；两者同一事务写入 | P0 | 库中可直接查到；`canonicalize(parse(source_yaml))` 与 manifest 相等 |
| FR-CONN-11 | 查询：列表默认最新版本，可展开历史；详情返回 `manifest` 与原样 `source_yaml`（保留注释 / 键序） | P0 | 返回的 YAML 与提交内容一致（除 LF 归一）；列表分页正确 |
| FR-CONN-12 | 删除保护：被冻结流程引用时 409 + 引用清单；未引用可删；删除写审计 | P0 | 当前 / 历史冻结引用都阻止；草稿引用不阻止 |
| FR-CONN-13 | 影响面：注册 / 升级 / 删除前返回实时引用数与流程清单 | P0 | 数字由服务端计算，前端缓存无效 |
| FR-CONN-14 | 版本锁定：DSL 用 `uses` 锁版本；运行时只读冻结版本，不受后续升级影响 | P0 | 两个版本并存；旧流程仍用旧版本 |
| FR-CONN-15 | 出网白名单：有 actions 时必填；默认拒绝 IP、回环、内网、云元数据、通配；最多 20 条；内网放行仅按 FR-7.6 的管理员全局配置并审计 | P0 | 六类非法白名单均 `CF-4102`；manifest 无法自行放行内网 |
| FR-CONN-16 | `path` 安全：以 `/` 开头；禁止协议 / 主机 / `..` / CRLF / `{{ }}`；占位符必须已声明 | P0 | 绝对 URL、`..`、`{{ }}` 各一个用例 |
| FR-CONN-17 | 请求映射：GET 用 query，其余用 body；json / form 两种编码；headers 静态且禁保留头 | P0 | 抓包验证四种组合；保留头被拒 |
| FR-CONN-18 | 响应：json / text；按 output schema 校验，不符失败（`CF-5042`）；上限 5 MB | P0 | 缺字段失败并指出字段；超 5 MB 失败 |
| FR-CONN-19 | 超时 1s–10m；retry 0–5；仅 5xx / 超时且 `idempotent=true` 才自动重试 | P0 | 非幂等 5xx 不重试；幂等 5xx 按配置重试 |
| FR-CONN-20 | 出站带 `X-Idempotency-Key: {runId}:{nodeId}:{attempt}`；同 attempt 重试不变，人工重试换新 attempt | P0 | 抓包可见；重试与人工重试行为正确 |
| FR-CONN-21 | 入站 trigger：按 §5.3.5 校验 `X-ClubFlow-Timestamp`、`X-ClubFlow-Signature`（HMAC-SHA256，签名串 `timestamp + "." + rawBody`）、时间窗与 `eventId` 去重；manifest 只声明 | P0 | 签名错 / 缺头 401；窗口外 401；重复 eventId 不二次推进 |
| FR-CONN-22 | 解析安全：≤ 256 KB、单文档、别名 ≤ 100、无重复键、strict、禁止代码字段 | P0 | 别名炸弹、超大文件、多文档均被拒 |
| FR-CONN-23 | 权限：连接器与密钥接口全部 admin-only（含读、校验、注册、删除）；member 一律 403 | P0 | member 调任意连接器 / 密钥接口 403 |
| FR-CONN-24 | 轻确认：注册 / 升级 / 删除展示影响面并二次点击；写审计 | P0 | 确认弹窗含引用数；审计各一条 |
| FR-CONN-25 | 内置模板（P1 交付）：官网 API、QQ 两份 YAML，可通过校验并被注册为示例 | P1 | 两份模板都能通过校验并完成一次注册 |
| FR-CONN-26 | 列表指标：按 action 展示最近 7 天成功率、平均耗时、最近调用 | P1 | 数据来自 `node_runs`；无数据时显示「暂无」 |
| FR-CONN-27 | 历史派生：以任一历史版本为底稿修改后注册（版本仍 max + 1） | P1 | 派生后旧版本不受影响 |
| FR-CONN-28 | 保存原始 YAML（含注释）并在详情 / 编辑器原样回显 | P0 | 注册后 `source_yaml` 与提交内容一致（仅 LF 归一）；注释与键序保留 |
| FR-CONN-29 | 连接器停用 / 下架状态，停用后不可被新流程引用 | P2 | 需迁移与列表筛选；本期不做 |
| FR-CONN-30 | 只读 catalog / AI MCP：列出当前支持的连接器与字段说明，辅助 YAML 制作 | P2 | 本期不做，仅保留只读 catalog 的设计位 |
| FR-CONN-31 | 扩展模板：Word 插值服务、邮件 / 审批服务 | P2 | 依赖外部服务契约；本期不做 |

### 6.3 密钥

| ID | 需求 | 优先级 | 验收 |
|---|---|---|---|
| FR-SEC-01 | AES-256-GCM 加密；12 字节随机 nonce；记录 `key_version`；主密钥只从环境变量读取 | P0 | 直接查库只有 bytea；无主密钥时启动失败 |
| FR-SEC-02 | 只写不读：无明文读取接口；列表仅返回名称、版本、更新人、时间 | P0 | `GET /secrets` 响应无 cipher / 明文 |
| FR-SEC-03 | manifest 只引用密钥名；注册时校验存在 | P0 | 不存在的密钥名返回 `CF-4103` |
| FR-SEC-04 | 脱敏：日志、事件、审计、错误体、响应体不出现明文 | P0 | 五处逐项搜索明文 0 命中 |
| FR-SEC-05 | 轮换强确认：必须带 `confirmName` 且与服务端名称一致；新建密钥走普通确认 | P0 | 轮换缺失 / 填错 400；新建不要求 `confirmName` |
| FR-SEC-06 | 轮换双版本解密：上一代主密钥可解旧密文；重加密任务可重跑 | P1 | 轮换后旧密文仍可读；重加密后全部新版本 |
| FR-SEC-07 | 审计：`secret.write` / `secret.rotate`，只记名称与版本 | P0 | 审计中无值；可按动作检索 |
| FR-SEC-08 | 不提供删除接口 | P0 | `DELETE /secrets/{name}` 返回 405 |

---

## 7. 接口设计

### 7.1 通用约定

- 基址：`https://flowapi.xauat.site/api/v1`。
- 鉴权：`Authorization: Bearer <access token>`；错误体统一为
  ```json
  {
    "error": {
      "code": "CF-4102",
      "message": "连接器 manifest 语义校验失败",
      "requestId": "req_01JC...",
      "details": {}
    }
  }
  ```
- 写接口（`POST /connectors`、`POST /secrets`）必须带 `Idempotency-Key`（UUID）；作用域 `user:<sub>`；同键同 body 返回首次快照，同键不同 body 返回 409。
- 分页：`page`（默认 1）、`pageSize`（默认 20，最大 100）；响应 `{ items, page, pageSize, total }`。
- 时间：RFC 3339 带 `+08:00`。
- 响应不含密钥值、token、内部签名。

### 7.2 接口清单

| 方法 | 路径 | 鉴权 | 说明 | 与主 PRD 关系 |
|---|---|---|---|---|
| GET | `/auth/me` | JWT | 当前身份、rank、角色、权限 | **新增** |
| GET | `/connectors` | admin | 列表；默认每个 id 的最新版本 | 主 PRD §9.1 已有，细化 |
| GET | `/connectors/{id}` | admin | 详情 + 版本列表 + `source_yaml` | 主 PRD §9.1 已有，细化 |
| GET | `/connectors/{id}/versions/{version}` | admin | 单版本 manifest / `source_yaml` | **新增** |
| GET | `/connectors/{id}/versions/{version}/references` | admin | 引用影响面（工作流 / 版本 / 步骤） | **新增** |
| POST | `/connectors/validate` | admin | 只校验不落库；返回 issues 与 expectedVersion | **新增** |
| POST | `/connectors` | admin + 轻确认 | 注册新版本（幂等） | 主 PRD §9.1 已有，细化 |
| DELETE | `/connectors/{id}/versions/{version}` | admin + 轻确认 | 删除未引用版本 | **新增**（服务已存在） |
| GET | `/connectors/templates` | admin | 内置模板列表与说明 | **新增**（P1） |
| GET | `/secrets` | admin | 名称与元信息 | 主 PRD §9.1 已有 |
| POST | `/secrets` | admin（新建普通确认 / 轮换强确认） | 写入 / 轮换（幂等） | 主 PRD §9.1 已有 |
| GET | `/audit-logs` | admin | 审计检索（本模块只写，查询归 F12） | 主 PRD 未列，P1 |
| GET | `/healthz` | 公开 | 存活探针 | 运维 |
| GET | `/readyz` | 公开 | 就绪探针（DB + JWKS） | 运维 |
| GET | `/metrics` | 内网 | Prometheus | 主 PRD §9.1 |

> `/connectors/*`、`/secrets/*` 全部 admin-only，包括 GET；`member` 调任意一个都返回 403 `CF-4030`。

### 7.3 关键示例

**`GET /auth/me` → 200**

```json
{
  "sub": "20240001",
  "name": "张三",
  "rank": 30,
  "role": "admin",
  "permissions": [
    "workflow:read",
    "workflow:write",
    "run:read",
    "connector:read",
    "connector:write",
    "secret:write",
    "audit:read"
  ]
}
```

**`GET /connectors/qq` → 200（admin 视角；只显示密钥名，不显示值）**

```json
{
  "id": "qq",
  "latestVersion": 2,
  "versions": [2, 1],
  "referenceCount": 3,
  "manifest": {
    "apiVersion": "clubflow/connector/v1",
    "id": "qq",
    "version": 2,
    "title": "QQ 机器人（AstrBot）",
    "kind": "http",
    "auth": { "kind": "bearer", "secret": "QQ_BOT_TOKEN" },
    "actions": {
      "message.send": { "method": "POST", "path": "/api/v1/im/message" }
    }
  },
  "yaml": "# 发送文本消息\napiVersion: clubflow/connector/v1\nid: qq\n..."
}
```

> 连接器接口仅 admin 可访问；`auth.secret` 只返回密钥名，任何身份都看不到值；`yaml` 返回 `source_yaml` 原文，注释与键序保留。

**`POST /connectors/validate` 请求**

```json
{ "yaml": "apiVersion: clubflow/connector/v1\nid: api\n..." }
```

**校验失败 → 200（`valid: false`）**

```json
{
  "valid": false,
  "expectedVersion": 2,
  "issues": [
    {
      "severity": "error",
      "code": "CF-4102",
      "path": "actions.activity.create.path",
      "line": 24,
      "message": "path 必须以 / 开头，且不得包含协议或主机名"
    },
    {
      "severity": "warning",
      "code": "W001",
      "path": "actions.plan.detail.output",
      "line": 41,
      "message": "未声明 output schema，下游无法校验出参"
    }
  ],
  "normalized": null
}
```

**注册成功 → 201**

```json
{
  "id": "api",
  "version": 2,
  "kind": "http",
  "actionKeys": ["activity.create", "plan.detail"],
  "triggerKeys": [],
  "createdBy": "20240001",
  "createdAt": "2026-11-30T10:00:00+08:00",
  "impact": { "workflows": 2, "workflowVersions": 3 }
}
```

**删除被引用版本 → 409**

```json
{
  "error": {
    "code": "CF-4105",
    "message": "连接器版本仍被冻结工作流引用，无法删除",
    "requestId": "req_01JC...",
    "details": {
      "connectorId": "api",
      "version": 1,
      "references": [
        {
          "workflowId": "wf_01JC...",
          "workflowVersion": 7,
          "stepId": "fetch_plan",
          "actionKey": "plan.detail",
          "uses": "api.plan.detail@1"
        }
      ]
    }
  }
}
```

**`GET /secrets` → 200**

```json
{
  "items": [
    {
      "name": "QQ_BOT_TOKEN",
      "keyVersion": 2,
      "createdBy": "20240001",
      "updatedAt": "2026-11-30T10:00:00+08:00"
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1
}
```

### 7.4 错误码

| 码 | HTTP | 含义 | 来源 |
|---|---|---|---|
| `CF-4001` | 422 | 请求体结构校验失败（非 manifest） | 主 PRD §9.2 |
| `CF-4010` | 401 | 未登录或 token 无效 | 主 PRD §9.2 |
| `CF-4030` | 403 | 权限不足 | 主 PRD §9.2 |
| `CF-4090` | 409 | 冲突（幂等键不同 body / 并发写） | 主 PRD §9.2 |
| `CF-4220` | 422 | 出网地址被策略拒绝（编译预检；运行时表现为节点失败） | 主 PRD §9.2 |
| `CF-4290` | 429 | 限流 | 主 PRD §9.2 |
| `CF-5042` | 502 | 出参不符合 schema（运行时） | 主 PRD §9.2 |
| `CF-4101` | 422（超大 413） | 连接器 manifest 解析 / 结构校验失败 | **本文新增** |
| `CF-4102` | 422 | 连接器 manifest 语义 / 安全校验失败 | **本文新增** |
| `CF-4103` | 422 | manifest 引用的密钥不存在 | **本文新增** |
| `CF-4104` | 404 | 连接器或版本不存在 | **本文新增** |
| `CF-4105` | 409 | 连接器版本被冻结流程引用，禁止删除 | **本文新增** |
| `CF-4106` | 409 | 连接器版本号冲突（已存在 / 非 max+1） | **本文新增** |
| `CF-5000` | 500 | 未预期的服务内部错误（不对外承诺细节） | **本文新增（内部）** |
| `CF-5030` | 503 | 依赖不可用（数据库 / JWKS） | **本文新增** |

> 新增错误码需在实现前合并回主 PRD §9.2（AGENTS.md §9：不临时发明字符串）。附录 B 已列出合并项。

---

## 8. 非功能需求

| ID | 类别 | 要求 |
|---|---|---|
| NFR-01 | 性能 | JWKS 已缓存时，鉴权附加 P95 ≤ 5 ms；`/connectors/validate` 对 256 KB YAML P95 ≤ 300 ms；注册 P95 ≤ 500 ms；连接器列表 P95 ≤ 200 ms（500 个版本内） |
| NFR-02 | 可用性 | 数据库不可用时接口 503 `CF-5030`，不返回半截数据；JWKS 不可用且有缓存时可继续验签；无缓存时进程不就绪 |
| NFR-03 | 安全 | 算法白名单；token 不落日志；默认拒绝；403 不泄漏资源存在性；所有写接口服务端鉴权 |
| NFR-04 | 安全 | manifest 解析限制：256 KB、别名 ≤ 100、嵌套 ≤ 32、未知字段拒绝；不执行任何脚本或模板表达式 |
| NFR-05 | 安全 | 出网白名单 + 内网拒绝 + 解析后 IP 直连 + 重定向逐跳复检（运行时执行，本模块提供数据） |
| NFR-06 | 数据 | 不新增表；新增 `connectors.source_yaml` 列；`connectors` 行不可 UPDATE；删除必须过引用保护；审计与事件按主 PRD 分区保留 |
| NFR-07 | 可观测 | 结构化日志带 `requestId`；指标至少包含 `auth_failures_total{reason}`、`jwks_refresh_total`、`connector_validate_failures_total{code}`、`secret_operations_total` |
| NFR-08 | 兼容 | API 全 JSON；前端需适配微信内置浏览器（375 px 起），但本模块不产出页面 |
| NFR-09 | 可维护 | 核心逻辑单测覆盖率 ≥ 70%；集成测试跑真实 `clubflowtest`，不 mock 数据库；change plan 四件套齐全 |
| NFR-10 | 部署 | 容器内存上限 512 MB；单实例；TLS 在 nginx 终止；`/metrics` 仅内网 |

---

## 9. 里程碑与依赖

### 9.1 建议排期

以下为**人日估算**，起算点为数据库层交付（2026-11-17）之后；具体日期待负责人确认。

| 阶段 | 内容 | 预估 | 依赖 | 交付物 |
|---|---|---|---|---|
| M-A1 | 鉴权骨架：Fastify 入口、错误体、requestId、JWKS 验签、rank 映射、service token 中间件、`/auth/me`、CORS、默认拒绝 | 2 d | JWKS 可访问（或测试密钥） | 中间件 + 单测 |
| M-A2 | 鉴权验收：伪造 token 矩阵、五档角色、401/403、刷新联调 | 1 d | M-A1、官网前端 | 安全用例 + 联调记录 |
| M-C1 | manifest v1：zod schema、四步校验、错误定位、warning | 2 d | M-A1 | 校验器 + 单测 |
| M-C2 | `source_yaml` 迁移 + 注册 / 版本 / 查询 / 删除 / 影响面 / 审计 / 幂等 | 2.5 d | M-C1、数据库层 | 迁移 + API + 集成测试 |
| M-C3 | 密钥服务：加密、只写不读、轮换强确认、轮换 | 1 d | M-C2 | 服务 + 单测 |
| M-C4 | 内置模板（官网 API、QQ）+ 前端联调（列表、编辑器、错误定位、权限拒绝） | 2 d | M-C2 / M-C3、前端 | 模板 + 页面联调 |
| M-D1 | 文档、合并附录 B、change plan 归档 | 0.5 d | 全部 | 评审记录 |

合计约 **11 人日**。建议 2026-11-30 起，两个自然周内完成联调，留 1 周缓冲做验收与修正；具体截止日期由负责人确认。

### 9.2 外部依赖

| 依赖 | 提供方 | 当前状态 | 阻塞点 |
|---|---|---|---|
| 官网 access token JWKS（B1）与标准 `RS256`（B2） | 官网 .NET | 主 PRD 记录「已实现，待部署」 | 未部署则无法用真实 token 联调 |
| `flowapi.xauat.site` 的 DNS、TLS、nginx server block | 运维 | 待配置 | 无域名 / 证书则 CORS 与前端联调不可做 |
| 数据库实例与 `clubflow` / `clubflowtest` 库 | 陈智祥 | 已交付 | 需确认生产 / 测试库隔离，并提供最小权限账号；`source_yaml` 迁移需其评审（见 §5.6） |
| 官网前端模块 `/Centre/Flow` 与 token 获取 / 刷新 | 李嘉俊 / 前端 | 待对接 | 前端若拿不到 token，鉴权只能 curl 验收 |
| 内置模板对应的外部服务（官网 API、AstrBot） | 社团自有 | 可用 | 模板 P1 验证需要至少一个真实接口 |
| 审计查询页 | 前端 / F12 | 未开始 | 本模块只写审计，不做查询页 |

### 9.3 交付物

- `packages/server` 的鉴权中间件、连接器 manifest 校验器、注册 / 查询 / 删除服务、密钥服务、对应单测与集成测试。
- 新增 SQL 迁移：`connectors.source_yaml`（含空表 / 回填两种路径），由陈智祥评审。
- `packages/schema` 中的 connector manifest zod schema（前后端共用；具体放置位置在实现计划中定）。
- 内置模板 YAML（至少官网 API 与 QQ 两份）与填写说明。
- `.env.example` 增补变量说明；`AGENTS.md` §3 仓库现状同步。
- `changes/2026-11-29-auth-connector/` 下的 `spec.md`、`design.md`、`plan.md`、`test/`（按 AGENTS.md §7）。
- 附录 B 的合并项提交主 PRD 评审。

---

## 10. 验收标准

验收环境：`https://flowapi.xauat.site`（或本地 `http://localhost:8081` + 测试密钥）、真实 `clubflowtest` 库、官网测试账号（五档各一个）。每条都要有 curl 或测试用例证据。

### 10.1 鉴权

- [ ] 官网已登录用户打开 `/Centre/Flow`，不出现第二次登录框；`/auth/me` 返回正确 `sub` / `name` / `rank` / `role`
- [ ] 不带 `Authorization` 访问任一业务接口 → 401 + `WWW-Authenticate: Bearer`，响应无堆栈
- [ ] 错误签名 token → 401 `CF-4010`
- [ ] 过期 token → 401 `CF-4010`
- [ ] `alg=none` → 401
- [ ] `HS256`（用公钥当 HMAC 密钥）→ 401
- [ ] `usage=refresh` 的 token → 401
- [ ] 错 `iss` / 错 `aud` / 未来 `nbf` → 各 401
- [ ] 官网真实 token（`RS256`）→ 200；`/auth/me` 角色正确
- [ ] Founder / President / Minister 三档都能注册连接器、写密钥（admin 等价）
- [ ] Department 调连接器 / 密钥任意接口（含 GET）→ 403 `CF-4030`；工作流 / 运行读接口正常
- [ ] `Member`(10) 调任意业务接口 → 403；前端不显示入口；深链显示 403 页
- [ ] 未知角色值 → 403（按最低权限）
- [ ] service token：无 token / 无 `flow.invoke` scope 调受保护接口 → 403；中间件有单测，后续模块接入不改鉴权主干
- [ ] CORS：白名单 Origin 预检 204 且含允许头；非白名单 Origin 预检被拒
- [ ] token 过期后前端静默刷新并重放一次成功；刷新失败跳官网登录且回跳 `/Centre/Flow`
- [ ] 断开 JWKS 且无缓存时重启：进程启动失败并退出，日志明确写出「JWKS 不可用」；若容器处于重启重试，`/readyz` 必须 503；任何情况下不降级 PEM
- [ ] JWKS 轮换后新 `kid` 自动刷新，无需重启；上一代 `kid` 在轮换窗口内可用
- [ ] 日志中搜索 token 原文 / `Authorization` 值 → 0 命中

### 10.2 连接器

- [ ] 官网 API 模板 YAML 注册成功，返回 `version=1`，列表可见，画布 action 下拉可选
- [ ] 同一 YAML 再注册 → 409 `CF-4106`；`PUT /connectors/{id}` → 405
- [ ] 当前 max=1 时提交 `version=3` → 409；提交 `version=2` → 成功
- [ ] `id` 含点 / 大写 / 超长 → 422 `CF-4102`
- [ ] YAML 重复键 → 422 `CF-4101`（解析层）
- [ ] action `path` 为绝对 URL / 含 `..` / 含 `{{ }}` → 422 `CF-4102`
- [ ] `egress_allow` 含 `127.0.0.1`、`169.254.169.254`、`*.example.com`、IP 字面量 → 422 `CF-4102`
- [ ] `auth.secret` 不存在 → 422 `CF-4103`
- [ ] `auth` 内联明文（`token: abc`）→ 422（strict 未知字段）
- [ ] `timeout: 11m`、`retry.max: 6`、`trigger.signature: sha1`、`window: 30m` → 422
- [ ] 注册后 `GET` 详情返回的 `yaml` 与提交内容一致（注释 / 键序保留，仅 LF 归一）；重新 validate 通过；`manifest` 与 YAML 语义一致
- [ ] `connectors.source_yaml` 列存在；注册后非空，且与提交内容一致
- [ ] 合法 HMAC 请求（`X-ClubFlow-Timestamp` + `sha256=` 签名）→ 202 并创建 run；签名错 / 缺头 → 401；6 分钟前时间戳 → 401；重复 `eventId` → 200 `{duplicate:true}` 且不新建 run
- [ ] 被冻结流程引用的版本删除 → 409 `CF-4105`，references 精确到工作流 / 版本 / 步骤
- [ ] 未被引用的版本删除 → 204；其他版本不受影响
- [ ] 同一连接器 v1 / v2 并存，不同冻结流程分别引用，互不影响
- [ ] `member` 调 `GET /connectors`、`GET /connectors/{id}`、`GET /secrets` → 403；admin 详情只返回密钥名、不返回值
- [ ] 注册 / 删除各产生一条 `audit_logs`，`before` / `after` 不含密钥值
- [ ] 调 `/validate` 前后 `connectors` 行数不变
- [ ] 256 KB YAML 校验 P95 ≤ 300 ms；超过 256 KB 返回 413
- [ ] YAML 别名炸弹、多文档、深层嵌套 → 被拒且服务不崩溃

### 10.3 密钥

- [ ] 写入后直接查库只看到 `cipher` / `nonce` / `key_version`，无明文
- [ ] `GET /secrets` 只返回名称、版本、更新人、时间
- [ ] 新建密钥不需要 `confirmName`；轮换未填 `confirmName` → 400；填错 → 400；填对 → `key_version` 加 1
- [ ] 轮换后旧密文仍可解密（上一代主密钥）；重加密后全部为新版本
- [ ] 日志 / 审计 / 事件 / 错误响应中搜索明文 → 0 命中
- [ ] `DELETE /secrets/{name}` → 405
- [ ] 密钥名不符合 `^[A-Z][A-Z0-9_]{2,63}$` → 422

### 10.4 部署与跨域

- [ ] `https://flowapi.xauat.site/api/v1/auth/me` 经 nginx + TLS 可达
- [ ] 官网页面跨域调用写接口成功；SSE 预检（如有）通过
- [ ] `/readyz` 在 DB 与 JWKS 正常时 200，任一异常 503
- [ ] `/metrics` 仅内网可达；公网访问被拒
- [ ] 响应头含 `X-Request-Id`；错误体中的 `requestId` 与日志一致

### 10.5 质量与文档

- [ ] 单测覆盖：rank 映射、JWT 校验矩阵、manifest 全部规则、`source_yaml` 与 `manifest` 一致性、密钥加解密
- [ ] 集成测试跑真实 `clubflowtest`，不 mock 数据库；命名与清理不影响其他测试
- [ ] `source_yaml` 迁移在空表与有数据两种场景各跑一次（有数据场景验证回填）
- [ ] 引擎核心（本模块）覆盖率 ≥ 70%
- [ ] `.env.example` 已补变量；`AGENTS.md` §3 已更新
- [ ] `changes/2026-11-29-auth-connector/` 四件套齐全，`test/results.md` 有执行记录
- [ ] 附录 B 合并项已提交主 PRD 评审，评审结论记录在 change plan

---

## 11. 风险

| 编号 | 风险 | 影响 | 应对 |
|---|---|---|---|
| R-01 | 官网 B1 / B2 未部署 | 无法用真实 token 联调，鉴权只能测伪造 token | 先推动部署；联调用官网测试环境；启动 fail-fast 明确报错；不降级 PEM |
| R-02 | `flowapi.xauat.site` 域名 / 证书 / nginx 未就绪 | CORS、前端联调、验收阻塞 | 提前配置 server block 与证书；本地用 `localhost:5173` 白名单 |
| R-03 | manifest 契约反复 | 校验器、解析、前端三处返工 | v1 一次冻结；后续只做向后兼容新增；变更先改本文附录 B 再改代码 |
| R-04 | 主密钥丢失或轮换出错 | 所有密钥不可解密，连接器全面 401 | 主密钥进部署平台 secret / 密码管理器；保留 `key_version`；上线前演练轮换与恢复 |
| R-05 | 过度设计模板系统 | 延期，挤压解析与状态机 | v1 不做模板市场、不做表单编辑器、不做 MCP；只做官网 API / QQ 两份 YAML 骨架 |
| R-06 | `member` 越权 | 连接器 / 密钥被越权读取或修改 | 连接器与密钥全部 admin-only；服务端矩阵测试；默认拒绝；前端隐藏只作体验 |
| R-07 | YAML 解析被用作 DoS | 服务内存 / CPU 被打满 | 大小、别名、深度限制；strict；超限 413/422；不执行表达式 |
| R-08 | 删除保护与发布并发 | 冻结流程引用失效 | 删除 `FOR UPDATE` + 发布 `FOR SHARE`；并发测试两个事务 |
| R-09 | 密钥出现在错误信息 / 审计 | 凭证泄漏 | 统一错误映射，`details` 只放字段路径；审计只记名称与版本；脱敏用例逐项验收 |
| R-10 | 触发器路径冲突 | 事件串流，流程被误触发 | 注册时全局唯一校验；冲突 `CF-4102`；路径规划见 §12 N7 |
| R-11 | 角色 claim 读取错误（短名 vs URI） | 全员 403 或越权 | 固定全 URI 键名；五档账号联调；未知按最低权限 |
| R-12 | `source_yaml` 迁移与回填 | 迁移失败或历史版本缺原文 | 当前表为空可直接加列；有数据先用 manifest 渲染回填再设非空；迁移先在 `clubflowtest` 演练 |

---

## 12. 决策记录与待合并项

> 主 PRD 已定义的项（JWKS 路径与 B1/B2、五档角色与准入、CORS、401 刷新、AES-256-GCM、内网放行、service token、密钥强确认范围、独立 PostgreSQL 实例）不在此重复。以下为 2026-11-29 的确认结论。

| 编号 | 事项 | 决策 | 后续动作 |
|---|---|---|---|
| N1 | manifest v1 的完整字段与校验规则 | 按 §5.3 / §5.4 执行；`apiVersion` 必填；主 PRD 附录 A.5 的旧示例需同步 | 合并回附录 A.5 |
| N2 | 版本与删除 | 新版本必须 `max+1`；暴露 DELETE 未引用版本；接受删除最大版本后的版本号复用 | 若后续要求严格单调，另立计划加高水位字段 |
| N3 | YAML 原文与注释 | **保留**：新增 `connectors.source_yaml` 列；`manifest` 仍是执行权威，两者同一事务写入 | 本模块提交迁移，陈智祥评审 |
| N4 | 新增接口与错误码 | 按 §7.2 / §7.4 实现 | 合并回主 PRD §9.1 / §9.2 |
| N5 | `member` 读连接器 | **无权限**：连接器与密钥接口全部 admin-only（含 GET）；主 PRD 未授予即默认拒绝 | 合并进主 PRD §6.5 / FR-12.1 |
| N6 | 入站签名规范 | 按 §5.3.5 冻结：`X-ClubFlow-Timestamp` + `X-ClubFlow-Signature`，HMAC-SHA256(`timestamp + "." + rawBody`) | 外部服务按此实现；合并回 §6.4 / F7 |
| N7 | 触发器路径与 token | 最终 HTTP 入口由触发模块统一；本模块只校验 `path` 形状与全局唯一 | 触发模块定稿后回写主 PRD §9.1 / A.5 |
| N8 | 本期交付边界 | 只交后端 API + 校验器 + 官网 API / QQ 两份模板；页面归「前端制作」，生产连接器归后续任务 | 排期与验收按此执行 |

**待合并回主 PRD 的清单**：

- 附录 A.5：manifest v1 字段、请求映射、JSON Schema 子集、strict / 大小限制（B-03、B-04、B-05）。
- §9.1：`GET /auth/me`、`POST /connectors/validate`、`GET /connectors/{id}/versions/{version}`、`GET .../references`、`GET /connectors/templates`、`DELETE .../versions/{version}`（B-01）。
- §9.2：`CF-4101`–`CF-4106`、`CF-5030`（B-02）。
- §5.4：`connectors` 增加 `source_yaml` 列（B-06）。
- §6.5 / FR-12.1：明确 `member` 无连接器 / 密钥读权限（B-11）。
- §6.4 / F7：入站签名头名与签名串（B-08）。
- §9.1 / A.5：触发器路径与 `/hooks/{token}` 的统一（N7）。
- §13：本文 §10 的鉴权、连接器、密钥验收用例（B-09）。

**两处主 PRD 内文差异（按主 PRD 处理，不列为开放问题）**：

- 主 PRD 附录 E 的示例角色值 `Admin` 与 §3.1「五级、无 Admin」冲突：以 §3.1 为准，`Admin` 按未知角色 403；联调若真实 token 出现 `Admin`，按主 PRD 修订流程处理，不在代码加白名单。
- `.env.example` 的 JWKS 主机与附录 E 的 `api.xauat.site` 不一致：地址统一读 `JWT_JWKS_URL`，不写死在代码；部署时以实际端点为准。

实现期间若出现新的契约问题，记录到 `changes/<计划目录>/spec.md` 的「开放问题」，不直接改主 PRD。

---

## 附录 A：manifest 完整示例

### A.1 官网业务接口（出站 + 幂等 + 查询参数）

```yaml
apiVersion: clubflow/connector/v1
id: api
version: 1
title: 社团官网业务接口
description: 读取策划案、创建活动、退回策划案
kind: http

egress_allow:
  - https://www.xauat.site:443

auth:
  kind: bearer
  secret: WEBAPI_TOKEN

actions:
  plan.detail:
    method: GET
    path: /api/v1/plans/{planId}
    input:
      type: object
      additionalProperties: false
      required: [planId]
      properties:
        planId:
          type: string
    output:
      type: object
      required: [planId, name, heldAt, venue, budget]
      properties:
        planId:
          type: string
        name:
          type: string
        heldAt:
          type: string
        venue:
          type: string
        budget:
          type: number
    timeout: 30s
    retry:
      max: 2
      backoff: exponential
      on: [5xx, timeout]
    idempotent: true

  activity.create:
    method: POST
    path: /api/v1/activities
    encoding: json
    headers:
      Content-Type: application/json
    input:
      type: object
      additionalProperties: false
      required: [planId]
      properties:
        planId:
          type: string
        openRegister:
          type: boolean
          default: true
    output:
      type: object
      required: [activityId]
      properties:
        activityId:
          type: string
    timeout: 30s
    retry:
      max: 2
      backoff: exponential
      on: [5xx, timeout]
    idempotent: true

  plan.reject:
    method: POST
    path: /api/v1/plans/{planId}/reject
    encoding: json
    input:
      type: object
      required: [planId, comment]
      properties:
        planId:
          type: string
        comment:
          type: string
          maxLength: 500
    timeout: 30s
    idempotent: false
```

### A.2 邮件 / 审批服务（出站 action + 入站 HMAC trigger）

```yaml
apiVersion: clubflow/connector/v1
id: approval
version: 1
title: 审批服务
description: 创建审批任务、查询结果，并接收完成回调
kind: http

egress_allow:
  - https://approval.example.com:443

auth:
  kind: bearer
  secret: APPROVAL_TOKEN

actions:
  task.create:
    method: POST
    path: /api/v1/tasks
    encoding: json
    input:
      type: object
      required: [title, assignee]
      properties:
        title:
          type: string
        assignee:
          type: string
        summary:
          type: object
    output:
      type: object
      required: [taskId]
      properties:
        taskId:
          type: string
    timeout: 30s
    retry:
      max: 2
      backoff: exponential
      on: [5xx, timeout]
    idempotent: true

  task.cancel:
    method: POST
    path: /api/v1/tasks/{taskId}/cancel
    input:
      type: object
      required: [taskId]
      properties:
        taskId:
          type: string
    timeout: 30s
    idempotent: true

triggers:
  task.completed:
    method: POST
    path: /hooks/approval/task-completed
    signature: hmac-sha256
    window: 5m
    secret: APPROVAL_WEBHOOK_SECRET
    input:
      type: object
      required: [eventId, taskId, status]
      properties:
        eventId:
          type: string
        taskId:
          type: string
        status:
          type: string
          enum: [approved, rejected, expired, canceled]
```

---

## 附录 B：对主 PRD 的补充与差异（待合并清单）

> 按 AGENTS.md §12：发现文档与实现不一致时先记录，再决定改哪边。以下条目在本模块实现前需合并回主 PRD；未合并前，本文在模块范围内有效。

| # | 主 PRD 位置 | 本文补充 / 差异 | 处理建议 |
|---|---|---|---|
| B-01 | §9.1 接口清单 | 新增 `GET /auth/me`、`GET /connectors/{id}/versions/{version}`、`GET /connectors/{id}/versions/{version}/references`、`POST /connectors/validate`、`DELETE /connectors/{id}/versions/{version}`、`GET /connectors/templates`；连接器与密钥接口全部 admin-only | 合并进 §9.1；标注鉴权与角色 |
| B-02 | §9.2 错误码 | 新增 `CF-4101`–`CF-4106`、`CF-5000`、`CF-5030` | 合并进 §9.2 表 |
| B-03 | 附录 A.5 manifest 示例 | 增加 `apiVersion`、`description`、`encoding`、`response`、`auth.username`、`auth.header`、`triggers.*.secret`、`input`/`output` 的 JSON Schema 子集说明 | 合并；示例补 `apiVersion` |
| B-04 | 附录 A.5 | 请求映射规则（GET 用 query、其余用 body；form 仅标量）未定义 | 合并为「v1 请求映射」小节 |
| B-05 | 附录 A.5 | `path` 占位符 `{name}`、保留头清单、禁止 `{{ }}` 未定义 | 合并为「路径与请求头安全」小节 |
| B-06 | §5.4 `connectors` 表 | 主 PRD 只列 `id` / `version` / `kind` / `manifest`；schema 已有 `created_by` / `created_at`；本文新增 `source_yaml`（保留 YAML 原文与注释） | 补列，保持文档与 schema 一致；迁移由本模块提交 |
| B-07 | §6.2 域名口径 | 主 PRD 用 `flowapi.<域名>`，规划图与本文用 `flowapi.xauat.site`；JWKS 主机口径不一致（见 §12 说明） | 待部署确认后统一写死或明确「以环境变量为准」 |
| B-08 | §6.4 触发器密钥 / 签名 | 主 PRD 未定义入站验签密钥与签名头；本文增加 `triggers.*.secret`（默认继承 `auth.secret`）与 §5.3.5 的 `X-ClubFlow-Timestamp` / `X-ClubFlow-Signature`、`timestamp + "." + rawBody` 签名串 | 合并进 §6.4 / F7 |
| B-09 | §13 验收 | 本文 §10 的鉴权 / 连接器 / 密钥用例为主 PRD 验收的模块级细化 | 合并或引用 |
| B-10 | §3.1 角色表 | 本文补充「未知角色按最低权限」「admin 三档等价」两条显式规则 | 合并进 §3.1 / FR-12.1 |
| B-11 | §6.5 权限矩阵 | 主 PRD 未写 member 能否读连接器 / 密钥；本文明确**无权限**，全部 admin-only（含 GET） | 合并进 §6.5 / FR-12.1 |

---

## 附录 C：术语表

| 术语 | 含义 |
|---|---|
| resource server | 只验签、不签发 token 的服务；本文指引擎对官网 JWT 的处理方式 |
| JWKS | JSON Web Key Set；官网 access token 公钥集合，引擎按 `kid` 选钥验签 |
| rank | 官网身份等级：Founder 50 / President 40 / Minister 30 / Department 20 / Member 10 |
| admin / member | 引擎角色：rank ≥ 30 为 admin（读写全量）；rank = 20 为 member（工作流 / 运行只读，连接器与密钥无权限） |
| Connector | 一个外部系统的登记单元：actions + triggers + auth + egress_allow |
| Action | 出站 HTTP 能力；全名 `{id}.{actionKey}`，用 `uses: ...@version` 引用 |
| Trigger | 入站事件声明；验签、时间窗、去重由核心执行 |
| Manifest | YAML 规范化后的 JSON，存 `connectors.manifest`，是执行唯一依据 |
| Source YAML | 注册时提交的原始 YAML，存 `connectors.source_yaml`，保留注释与键序，是编辑 / 回显依据 |
| 冻结版本 | 注册后不可变的连接器版本；工作流发布时锁定 |
| Secret | AES-256-GCM 加密的凭证；只写不读，manifest 只引用名称 |
| 轻确认 / 强确认 | 二次点击 + 影响面 / 必须输入名称才能提交（主 PRD §6.5） |
| fail-fast | 依赖不可用时启动即失败，不降级到不安全的替代方案 |

---

**起草说明**：本文只定义鉴权与连接器模板的范围、契约与验收，不包含实现细节与代码结构。实现前必须按 AGENTS.md §7 建立 `changes/2026-11-29-auth-connector/` 计划，并把附录 B 的合并项提交主 PRD 评审；评审通过前，主 PRD 仍是唯一权威文档。
