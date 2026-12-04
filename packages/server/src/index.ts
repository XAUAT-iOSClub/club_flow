// 引擎入口。Fastify 启动逻辑在 server.ts；这里导出可复用的应用与模块。
// 其他模块（auth / compiler / runtime / waits / connectors / workflows）从这里取公共接口，
// 不要直接 import src/generated/prisma 下的文件。
export { createApp, type AppDeps } from './app.js';
export { loadConfig, createTestConfig, type AppConfig, type MasterKeys } from './config.js';
export { AppError, toErrorBody, type ErrorCode, type ErrorResponseBody } from './http/errors.js';
export { createPrismaClient, disconnectDb, prisma, withTransaction } from './infra/db.js';
export type { Db } from './infra/db.js';
export * from './infra/cron.js';
export * from './infra/json.js';
export * from './infra/partitions.js';
export * from './modules/audit/audit-log.js';
export { createTokenVerifier, type TokenVerifier } from './modules/auth/jwt.js';
export {
  ROLE_CLAIM,
  identityFromClaims,
  permissionsFor,
  rankForRole,
  type EngineRole,
  type Identity,
} from './modules/auth/roles.js';
export { authPlugin, requireIdentity } from './modules/auth/plugin.js';
export * from './modules/connectors/delete-connector-version.js';
export { createConnectorService, type ConnectorApi } from './modules/connectors/service.js';
export { validateConnectorYaml } from './modules/connectors/validator.js';
export type {
  Actor,
  ConnectorDetail,
  ConnectorIssue,
  ConnectorReference,
  ConnectorSummary,
  ConnectorValidationResult,
  ConnectorVersionView,
  TemplateInfo,
  ValidatorDeps,
} from './modules/connectors/types.js';
export { decryptSecret, encryptSecret } from './modules/secrets/crypto.js';
export { createSecretService, type SecretApi, type SecretView, type WriteSecretInput } from './modules/secrets/service.js';
export * from './modules/runtime/run-events.js';

// 模型类型与枚举：保证上层模块的入参/出参类型与 schema 一致
export type {
  AuditLog,
  Connector,
  IdempotencyKey,
  NodeRun,
  NodeWait,
  Prisma,
  Run,
  RunEvent,
  Secret,
  Trigger,
  Workflow,
  WorkflowVersion,
} from './generated/prisma/client.js';
export {
  IdempotencyStatus,
  NodeRunStatus,
  NodeWaitStatus,
  RunEventLevel,
  RunMode,
  RunStatus,
  TriggerType,
} from './generated/prisma/client.js';
