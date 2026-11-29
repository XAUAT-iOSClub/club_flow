import { Buffer } from 'node:buffer';

export interface MasterKey {
  version: number;
  key: Buffer;
}

export interface MasterKeys {
  current: MasterKey;
  previous?: MasterKey;
}

export interface AppConfig {
  nodeEnv: string;
  port: number;
  logLevel: string;
  corsOrigins: string[];
  jwtIssuer: string;
  jwtAudience: string;
  jwksUrl: string;
  clockToleranceSeconds: number;
  masterKeys: MasterKeys;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`缺少环境变量 ${name}`);
  return value;
}

function decodeMasterKey(value: string, name: string): Buffer {
  let key: Buffer;
  try {
    key = Buffer.from(value, 'base64');
  } catch {
    throw new Error(`${name} 必须是 base64 编码的 32 字节密钥`);
  }
  if (key.length !== 32) {
    throw new Error(`${name} 必须是 base64 编码的 32 字节密钥，当前 ${key.length} 字节`);
  }
  return key;
}

function parseVersion(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error('CLUBFLOW_MASTER_KEY_VERSION 必须是正整数');
  }
  return parsed;
}

/**
 * 读取并校验运行配置。缺失关键变量直接失败，不允许用默认值静默启动。
 * 测试可以传入自定义 env，或用 createTestConfig 构造。
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const currentVersion = parseVersion(env.CLUBFLOW_MASTER_KEY_VERSION, 1);
  const port = Number(env.PORT ?? 8081);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT 必须是 1–65535 的整数');
  }
  const clockToleranceSeconds = Number(env.JWT_CLOCK_TOLERANCE_SECONDS ?? 60);
  if (!Number.isFinite(clockToleranceSeconds) || clockToleranceSeconds < 0 || clockToleranceSeconds > 600) {
    throw new Error('JWT_CLOCK_TOLERANCE_SECONDS 必须在 0–600 之间');
  }
  const current: MasterKey = {
    version: currentVersion,
    key: decodeMasterKey(required(env, 'CLUBFLOW_MASTER_KEY'), 'CLUBFLOW_MASTER_KEY'),
  };
  const previousRaw = env.CLUBFLOW_MASTER_KEY_PREVIOUS?.trim();

  return {
    nodeEnv: env.NODE_ENV ?? 'development',
    port,
    logLevel: env.LOG_LEVEL ?? 'info',
    corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:5173')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    jwtIssuer: required(env, 'JWT_ISSUER'),
    jwtAudience: required(env, 'JWT_AUDIENCE'),
    jwksUrl: required(env, 'JWT_JWKS_URL'),
    clockToleranceSeconds,
    masterKeys: {
      current,
      previous: previousRaw
        ? {
            version: currentVersion - 1,
            key: decodeMasterKey(previousRaw, 'CLUBFLOW_MASTER_KEY_PREVIOUS'),
          }
        : undefined,
    },
  };
}

/** 单元测试/本地示例用的配置；真实主密钥只从环境变量读取。 */
export function createTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: 'test',
    port: 0,
    logLevel: 'silent',
    corsOrigins: ['http://localhost:5173'],
    jwtIssuer: 'iOS Club of XAUAT',
    jwtAudience: 'iOS Club of XAUAT',
    jwksUrl: 'http://127.0.0.1:9/jwks',
    clockToleranceSeconds: 60,
    masterKeys: {
      current: { version: 1, key: Buffer.alloc(32, 7) },
    },
    ...overrides,
  };
}
