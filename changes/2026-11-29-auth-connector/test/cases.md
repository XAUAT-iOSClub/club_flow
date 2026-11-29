# 用例清单

## 鉴权

| 用例 | 覆盖 |
|---|---|
| 有效 RS256 token → admin | JWT 验签、iss/aud、role 映射 |
| 错 issuer / 错 audience | claim 校验 |
| 过期 token | exp |
| `usage=refresh` | usage 必须为 access |
| `alg=none` | 算法白名单 |
| `HS256` | 算法白名单 |
| Founder/President/Minister 均 admin | 三档等价 |
| Department → member，权限不含 connector/secret/audit | 只读边界 |
| Member/未知角色 → 403 | 准入阈值 |
| 缺 sub → 401 | 无效 token |
| scope=flow.invoke → service | 服务身份 |
| 无 token 访问 `/auth/me` → 401 + requestId | 默认拒绝、错误体 |
| member 读连接器/密钥 → 403 | N5 决策 |
| CORS 预检不要求 token | 跨域 |
| `PUT /connectors/{id}` → 405 | 版本不可原地修改 |
| `DELETE /secrets/{name}` → 405 | 密钥不提供删除 |

## manifest

| 用例 | 覆盖 |
|---|---|
| 合法 YAML + 注释保留 | 解析、结构、source_yaml |
| 缺 `apiVersion` | CF-4101 |
| 非法 id | CF-4101 |
| 绝对 URL path | CF-4102 |
| egress 含 IP/回环 | CF-4102 |
| secret 不存在 | CF-4103 |
| 版本非 max+1 | CF-4106 |
| 版本等于 max+1 | 正例 |
| trigger 缺 eventId | CF-4102 |
| trigger path 被占用 | CF-4102 |
| 非幂等 action 声明 retry | warning W003，不阻断 |
| YAML 重复键 | CF-4101 |
| 官网 API / QQ 模板 | 模板可校验 |

## 密钥与幂等

| 用例 | 覆盖 |
|---|---|
| AES-GCM 往返 | 加解密 |
| 错主密钥 / 篡改密文 / 换名称 | 认证失败 |
| 轮换 keyVersion 递增仍可解 | 轮换 |
| 同键同 body 返回首次响应 | 幂等 |
| 同键不同 body / 处理中 → 409 | 幂等冲突 |
| 执行失败删除占位，可重试 | 幂等回滚 |

## 集成（需 TEST_DATABASE_URL）

| 用例 | 覆盖 |
|---|---|
| 注册后 manifest + source_yaml 同事务落库 | 数据契约 |
| 详情返回 source_yaml 注释 | N3 |
| 同键同 body 重放不新增行 | 幂等 |
| 引用列表为空 | references |
| 删除未引用版本 | 删除保护 |
| 审计/幂等行清理 | 测试隔离 |
