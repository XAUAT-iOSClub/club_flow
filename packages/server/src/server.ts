import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 本地开发从仓库根 .env 读取；生产由部署平台注入环境变量。
 * 兼容两种运行目录：仓库根、packages/server。
 *
 * 必须在 import 数据库/应用模块之前执行：db.ts 在模块加载时就会读 DATABASE_URL。
 */
function loadLocalEnv(): void {
  for (const candidate of [
    resolve(process.cwd(), '.env'),
    resolve(process.cwd(), '../../.env'),
  ]) {
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return;
    }
  }
}

loadLocalEnv();

const { createApp } = await import('./app.js');
const { loadConfig } = await import('./config.js');
const { startPartitionMaintenance } = await import('./infra/cron.js');
const { disconnectDb, prisma } = await import('./infra/db.js');
const { createTokenVerifier } = await import('./modules/auth/jwt.js');
const { createConnectorService } = await import('./modules/connectors/service.js');
const { createSecretService } = await import('./modules/secrets/service.js');

/**
 * 启动前主动拉一次 JWKS：拿不到就失败退出，不降级到 PEM。
 * 运行期 JWKS 由 jose 的 remote key set 缓存 10 分钟，未知 kid 会强制刷新。
 */
async function assertJwksReachable(url: string, timeoutMs = 3000): Promise<void> {
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`JWKS 端点不可用：HTTP ${response.status}`);
  }
  const body = (await response.json()) as { keys?: unknown };
  if (!Array.isArray(body.keys) || body.keys.length === 0) {
    throw new Error('JWKS 端点没有返回公钥');
  }
}

const config = loadConfig();

try {
  await assertJwksReachable(config.jwksUrl);
} catch (error) {
  console.error(`启动失败：${(error as Error).message}`);
  process.exit(1);
}

const app = await createApp({
  config,
  verifyToken: createTokenVerifier({
    issuer: config.jwtIssuer,
    audience: config.jwtAudience,
    jwksUrl: config.jwksUrl,
    clockToleranceSeconds: config.clockToleranceSeconds,
  }),
  connectors: createConnectorService(),
  secrets: createSecretService(config.masterKeys),
  readiness: async () => {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  },
});

await app.listen({ port: config.port, host: '0.0.0.0' });
const stopMaintenance = startPartitionMaintenance();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void (async () => {
      await stopMaintenance();
      await app.close();
      await disconnectDb();
      process.exit(0);
    })();
  });
}
