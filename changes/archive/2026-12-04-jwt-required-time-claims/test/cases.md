# 用例

| ID | 范围 | 期望 | 对应条款 |
|---|---|---|---|
| T1 | 正常 RS256 时间窗、用户/service 合成夹具 | 原有身份映射成功 | 专项 §4.4、FR-AUTH-03 |
| T2 | 用户/service 分别缺 exp、nbf | 401 CF-4010 | 同上 |
| T3 | exp 已过容差、nbf 超前容差 | 401 CF-4010 | 同上 |
| T4 | exp/nbf 在默认 60 秒容差内及边界 | exp=-59 通过、-60 拒绝；nbf=+60 通过、+61 拒绝 | 同上 |
| T5 | 显式零容差 | exp=-1、nbf=+1 拒绝 | 保留现有配置行为 |
| T6 | 原有 issuer/audience/usage/算法/角色 | 原有回归通过 | 主 PRD FR-12.10 |
| T7 | 本地 fixture 与说明 | 合法令牌均包含两项声明 | 专项 §4.4 |

自动化位置：packages/server/tests/unit/auth/jwt.test.ts；执行状态见 results.md。
