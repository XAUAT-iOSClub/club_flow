# 技术方案

在 jwtVerify 选项增加 requiredClaims: ['exp', 'nbf']，由 jose 统一执行声明存在性、NumericDate 类型及时间窗口校验，失败继续走既有统一 401。保持 RS256、JWKS、iss/aud、usage 与默认 60 秒容差不变，无数据迁移或接口字段变更。

测试使用内存生成的 RS256 密钥与本地 JWKS，并仅固定 Date，避免边界测试随墙钟波动。正常签名辅助函数默认同时写入 nbf/exp，负例只在回归测试中省略单项。service 与用户共用同一验证路径。

本地 fixture 已调用 setNotBefore / setExpirationTime，无需改动；文档说明合成 service 令牌也须含两项。回滚只需撤销本计划的代码、测试与说明，无数据库操作。所有运行限定独立临时副本，不访问外部接口。
