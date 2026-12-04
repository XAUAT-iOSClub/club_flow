# 执行记录

日期：2026-12-04。基线：1b9cc3a3553cebbadc1705cfcf4c052a16f158cc。
验证使用独立副本。Node v26.3.0，Vitest v5.1.0；依赖从本地缓存离线安装。

| 检查 | 结果 |
|---|---|
| `npm run -w @clubflow/server test:unit -- tests/unit/auth/jwt.test.ts` | 通过，19/19（T1–T6）；schema 构建通过 |
| 首次 `npm run -w @clubflow/server test:unit` | 5 文件 / 60 用例通过；幂等套件因缺少本地生成的 Prisma Client 无法加载 |
| 首次 `npm run typecheck` | 因缺少生成的 Prisma Client 及其派生类型报错，待生成后重跑 |
| `npm run -w @clubflow/server prisma:generate` | 通过，Prisma Client 7.10.1 本地生成；未连接数据库 |
| 重跑 `npm run -w @clubflow/server test:unit` | 通过，6 文件 / 64 用例（含 JWT 19 用例），exit 0 |
| 重跑 `npm run typecheck` | 通过，schema 构建与 tsc --noEmit，exit 0 |
| `npm run build` | 通过，两个 workspace 构建，exit 0 |
| `git diff --check` | 通过 |
| 本地签发夹具（T7） | 静态核对：已有 setNotBefore('0s') 和 setExpirationTime('1h')，无需改动 |

只运行修复后的代码；未启动服务、连接数据库、生成持久令牌或访问外部接口。不重复 npm ci。

首次失败由缺少本地生成物导致，生成 Client 后完整检查通过。Node v26.3.0 与仓库 .nvmrc 的 Node 22 不同，尚未在 Node 22 复核。数据库集成测试不涉及本次 JWT 校验改动，未执行。
