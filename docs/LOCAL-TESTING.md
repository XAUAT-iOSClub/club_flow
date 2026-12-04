# 本地测试指南（鉴权与连接器模板）

> 适用分支：`feat/auth-connector`｜最后更新：2026-11-29
>
> 目标：在本地跑通「构建 → 单元测试 → 迁移 → 集成测试 → 服务启动 → JWT/接口手测」。
> 不涉及生产库、真实官网账号和 `flowapi.xauat.site`。

## 0. 结论：需要本地测试什么

**必须本地做：**

1. `typecheck`、构建、64 个单元测试（鉴权矩阵、manifest 校验、密钥、幂等、路由）。
2. 在本地 PostgreSQL 上跑迁移，确认 `connectors.source_yaml` 能建出来。
3. 集成测试：注册连接器、`source_yaml` 同事务落库、幂等重放、引用查询、删除。
4. 启动真实进程，用本地签发的 JWT 手测 `/auth/me`、401/403、admin-only。
5. 手测连接器/密钥关键接口：校验、注册、列表、详情、删除、轮换、`PUT/DELETE 405`。

**本地测不了、必须留给联调/验收：**

- 官网真实 access token、B1/B2 JWKS 上线状态、五档真实账号。
- `flowapi.xauat.site` 的 DNS/TLS/nginx/CORS。
- 连接器/密钥前端页面（归「前端制作」）。
- 出站 HTTP 执行、SSRF/白名单、入站 trigger 路由与验签（归运行时/触发模块）。

## 1. 已经准备好的东西

| 文件 | 用途 |
|---|---|
| `.env` | 本地测试配置：本地 PostgreSQL、本地 JWKS、随机主密钥；已被 `.gitignore` 忽略 |
| `docker-compose.test.yml` | 本地 PostgreSQL 16，端口 `55432`，自动创建 `clubflow` 与 `clubflowtest` |
| `scripts/init-test-db.sql` | 容器首次启动时创建 `clubflowtest` |
| `scripts/local-test.ps1` | 一条命令跑构建/单测/迁移/集成测试 |
| `scripts/local-auth-fixture.mjs` | 生成 RS256 密钥、启动本地 JWKS、签发 admin/member/member10/service token |
| `.local/` | 本地 JWKS、token 的产物目录；已被 `.gitignore` 忽略 |
| `vitest.unit.config.ts` | 纯单元测试，不要求数据库 |
| `vitest.integration.config.ts` | 集成测试，要求 `TEST_DATABASE_URL` |

`.env` 的关键值（本地默认，可按需改）：

```text
DATABASE_URL=postgresql://clubflow:clubflow@127.0.0.1:55432/clubflow?schema=public
TEST_DATABASE_URL=postgresql://clubflow:clubflow@127.0.0.1:55432/clubflowtest?schema=public
JWT_JWKS_URL=http://127.0.0.1:18080/jwks
JWT_ISSUER=iOS Club of XAUAT
JWT_AUDIENCE=iOS Club of XAUAT
PORT=8081
```

> 不要把这个 `.env` 改成生产连接串；集成测试会写库，只能指向本地/独立测试库。

## 2. 一次性准备

1. **Node 22+**（当前 `node -v` 为 v24 也可以；仓库 `engines >=22`）。
2. **Docker Desktop**：打开并等 `docker info` 成功。
   - 目前这台机器上 Docker daemon 没有运行；先打开 Docker Desktop。
   - 如果不用 Docker，也可以本机装 PostgreSQL 16，建 `clubflow` / `clubflowtest` 两个库，并把 `.env` 的连接串改成你的。
3. 依赖已安装；如果换机器：

```powershell
cd C:\Users\74827\Desktop\club_flow
npm install --ignore-scripts
npm run build -w @clubflow/schema
```

## 3. 一条命令

```powershell
cd C:\Users\74827\Desktop\club_flow
npm run test:local
```

脚本会依次执行：

1. 构建 schema 包
2. `prisma generate`
3. `npm run typecheck`
4. 64 个单元测试
5. `npm run build`
6. 如果 Docker 可用：起本地 PG → 迁移 `clubflow` 与 `clubflowtest` → 集成测试
7. 如果 Docker 不可用：明确提示并跳过集成测试（不算失败）

只想跑不依赖数据库的部分：

```powershell
npm run test:local -- -SkipIntegration
```

## 4. 分步执行（推荐先手动走一遍）

```powershell
# 1. 起本地测试库
npm run db:test:up

# 2. 应用迁移（必须；否则表不存在）
npm run -w @clubflow/server prisma:migrate   # clubflow
npm run db:test:migrate                      # clubflowtest（集成测试用）

# 3. 集成测试
npm run -w @clubflow/server test:integration
```

如果迁移失败：

- 确认 `.env` 的 `DATABASE_URL` 指向 `127.0.0.1:55432/clubflow`；
- 确认容器健康：`docker compose -f docker-compose.test.yml ps`；
- 需要清空重来：`npm run db:test:reset`（会删本地测试数据卷）。

## 5. 启动服务与本地 JWT

开两个终端。

**终端 1：本地 JWKS + 测试 token**

```powershell
cd C:\Users\74827\Desktop\club_flow
node scripts/local-auth-fixture.mjs
```

它会在 `.local/tokens/` 生成下列合成令牌；所有令牌（含 service）均写入 `nbf` 与 `exp`，两项缺失时引擎返回 401。默认时钟容差仍为 60 秒：

| 文件 | 身份 | rank | 预期 |
|---|---|---|---|
| `admin.txt` | Minister | 30 | 可读写 |
| `member.txt` | Department | 20 | 工作流/运行只读；连接器/密钥 403 |
| `member10.txt` | Member | 10 | 任意业务接口 403 |
| `service.txt` | service（`scope=flow.invoke`） | 0 | admin 接口 403 |

**终端 2：启动引擎**

```powershell
cd C:\Users\74827\Desktop\club_flow
node packages/server/dist/server.js
```

`server.ts` 会从仓库根 `.env` 读取配置；启动前会拉一次 `http://127.0.0.1:18080/jwks`，拉不到会直接退出。

## 6. 手测命令

```powershell
$base = "http://127.0.0.1:8081/api/v1"
$admin = Get-Content .local/tokens/admin.txt -Raw
$member = Get-Content .local/tokens/member.txt -Raw
$member10 = Get-Content .local/tokens/member10.txt -Raw
$service = Get-Content .local/tokens/service.txt -Raw
```

### 6.1 鉴权

```powershell
# 无 token → 401 CF-4010
curl.exe -i "$base/auth/me"

# admin → 200 rank=30 role=admin
curl.exe -i -H "Authorization: Bearer $admin" "$base/auth/me"

# member → 200 role=member
curl.exe -i -H "Authorization: Bearer $member" "$base/auth/me"

# member10 → 403 CF-4030
curl.exe -i -H "Authorization: Bearer $member10" "$base/auth/me"

# member 读连接器 → 403；admin → 200
curl.exe -i -H "Authorization: Bearer $member" "$base/connectors"
curl.exe -i -H "Authorization: Bearer $admin" "$base/connectors"

# service token 调 admin 接口 → 403
curl.exe -i -H "Authorization: Bearer $service" "$base/connectors"
```

### 6.2 写密钥（先建，再轮换）

```powershell
# 新建：不需要 confirmName
Invoke-RestMethod -Method Post -Uri "$base/secrets" `
  -Headers @{ Authorization = "Bearer $admin"; "Idempotency-Key" = "local-secret-1" } `
  -ContentType "application/json" `
  -Body '{"name":"WEBAPI_TOKEN","value":"local-test-token"}'

# 列表：只有名称/版本，没有值
Invoke-RestMethod -Method Get -Uri "$base/secrets" -Headers @{ Authorization = "Bearer $admin" }

# 轮换：必须 confirmName
Invoke-RestMethod -Method Post -Uri "$base/secrets" `
  -Headers @{ Authorization = "Bearer $admin"; "Idempotency-Key" = "local-secret-2" } `
  -ContentType "application/json" `
  -Body '{"name":"WEBAPI_TOKEN","value":"rotated-token","confirmName":"WEBAPI_TOKEN"}'

# 删除 → 405
curl.exe -i -X DELETE -H "Authorization: Bearer $admin" "$base/secrets/WEBAPI_TOKEN"
```

### 6.3 校验并注册官网 API 模板

```powershell
$yaml = [IO.File]::ReadAllText((Resolve-Path "packages/server/templates/api.yaml"))
$body = @{ yaml = $yaml } | ConvertTo-Json -Depth 5

# 校验（不落库）
Invoke-RestMethod -Method Post -Uri "$base/connectors/validate" `
  -Headers @{ Authorization = "Bearer $admin" } `
  -ContentType "application/json" -Body $body

# 注册（需要 WEBAPI_TOKEN 已存在）
Invoke-RestMethod -Method Post -Uri "$base/connectors" `
  -Headers @{ Authorization = "Bearer $admin"; "Idempotency-Key" = "local-connector-1" } `
  -ContentType "application/json" -Body $body

# 列表 / 详情（详情含 referenceCount、manifest、yaml 原文）
Invoke-RestMethod -Method Get -Uri "$base/connectors" -Headers @{ Authorization = "Bearer $admin" }
Invoke-RestMethod -Method Get -Uri "$base/connectors/api" -Headers @{ Authorization = "Bearer $admin" }
```

### 6.4 幂等与 405

```powershell
# 同一个 Idempotency-Key + 同一 body：返回首次结果，不新增版本
# 同 key 改 body：409 CF-4090
# PUT 连接器：405
curl.exe -i -X PUT -H "Authorization: Bearer $admin" "$base/connectors/api"
```

### 6.5 健康检查

```powershell
curl.exe -i http://127.0.0.1:8081/healthz   # 200
curl.exe -i http://127.0.0.1:8081/readyz    # DB 正常 200；DB 没起 503
```

### 6.6 一键跑完第 4 层

fixture 与服务都启动后：

```powershell
node scripts/manual-layer4.mjs
```

输出应为 `28 passed, 0 failed`。脚本会覆盖鉴权矩阵、密钥、manifest 校验、注册、幂等、`PUT/DELETE 405`、删除与清理，并在结束后清空本地 `clubflow` 里的测试数据。

## 7. 本地测试矩阵

| 类别 | 必测 |
|---|---|
| 鉴权 | 无 token 401；admin 200；member 200 但连接器/密钥 403；member10 403；service 403；缺失 exp/nbf、过期/未来窗口、60 秒容差边界、错误 issuer/audience/`alg=none`/HS256 见单测 |
| 连接器校验 | 合法模板通过；缺 `apiVersion`、非法 id、绝对 URL path、IP 白名单、缺失 secret、版本跳号、trigger 缺 `eventId` 均失败 |
| 连接器注册 | 版本 1；再次注册必须版本 2；详情返回 `yaml` 原文（注释保留）；`PUT` 405 |
| 幂等 | 同 key 同 body 重放不新增；同 key 不同 body 409 |
| 删除保护 | 有冻结工作流引用时 409 + references；无引用可删（集成用例） |
| 密钥 | 写入后查库只有 bytea；列表无值；轮换要 `confirmName`；删除 405 |
| 数据 | `connectors.source_yaml` 列存在；`manifest` 是规范化 JSON |
| 构建 | `npm run typecheck`、`npm run build`、64 单测全绿 |

## 8. 常见问题

| 现象 | 处理 |
|---|---|
| 启动报「缺少环境变量」 | 从仓库根执行，确认 `.env` 在仓库根；或 `cd packages/server` 也能向上找到 |
| `/readyz` 503 | 本地 PG 没起或迁移没跑：`npm run db:test:up` + `prisma:migrate` |
| `/auth/me` 401 | fixture 没起、`JWT_JWKS_URL` 不对、issuer/audience 不一致，或 token 超过 1 小时；重启 fixture 生成新 token |
| 校验接口返回 413「请求体过大」 | 用 `Get-Content -Raw` 读 YAML 时，Windows PowerShell 5.1 会把它包装成带扩展属性的对象，`ConvertTo-Json` 生成几 MB 的 body；改用 `[IO.File]::ReadAllText(...)` |
| member 读连接器 403 | 预期行为（N5：连接器/密钥 admin-only） |
| `P2021` / 表不存在 | 没执行迁移 |
| Docker 连不上 | 打开 Docker Desktop，等 `docker info` 成功；或改用本机 PostgreSQL |
| 端口冲突 | 55432（PG）、8081（服务）、18080（JWKS）可改 `.env` / `LOCAL_JWKS_PORT` |

## 9. 清理与安全

```powershell
# 停服务：Ctrl+C
# 停数据库
npm run db:test:down
# 清空数据库卷，重新开始
npm run db:test:reset
```

- `.env`、`.local/` 都已加入 `.gitignore`，不要提交。
- 本地 token 只对本地 JWKS 有效，1 小时过期；不要拿去调真实环境。
- 本地 `WEBAPI_TOKEN` 只是测试值，不要写真实业务凭证。

## 10. 当前状态与已知缺口

- 本机 Docker Desktop 已启动，本地 PG 容器已运行；`clubflow` 与 `clubflowtest` 都已应用迁移，集成测试 **1 passed**。
- 如果 Docker Hub 拉不到 PostgreSQL 镜像，可在 `.env` 里设置 `POSTGRES_IMAGE` 指向可用镜像源（当前已设置为 `docker.m.daocloud.io/library/postgres:16-alpine`），这属于本机网络配置，不影响应用。
- 官网 B1/B2 与真实账号未接入；真实 token 验收要等部署。
- 前端页面、出站 HTTP、trigger 验签不在本模块范围。
