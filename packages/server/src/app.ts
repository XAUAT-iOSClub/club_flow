import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppConfig } from './config.js';
import { AppError, toErrorBody, unavailable } from './http/errors.js';
import { authPlugin, requireIdentity } from './modules/auth/plugin.js';
import type { TokenVerifier } from './modules/auth/jwt.js';
import { connectorRoutes } from './modules/connectors/routes.js';
import type { ConnectorApi } from './modules/connectors/service.js';
import { secretRoutes } from './modules/secrets/routes.js';
import type { SecretApi } from './modules/secrets/service.js';

export interface AppDeps {
  config: AppConfig;
  verifyToken: TokenVerifier;
  connectors: ConnectorApi;
  secrets: SecretApi;
  /** DB / JWKS 就绪检查；测试不传时视为就绪。 */
  readiness?: () => Promise<boolean>;
}

export async function createApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      deps.config.logLevel === 'silent'
        ? false
        : {
            level: deps.config.logLevel,
            redact: ['req.headers.authorization', 'req.headers.cookie'],
          },
    genReqId: () => `req_${randomUUID()}`,
    bodyLimit: 1024 * 1024,
  });

  await app.register(cors, {
    origin: deps.config.corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'If-Match',
      'Idempotency-Key',
      'Last-Event-ID',
    ],
    exposedHeaders: ['X-Request-Id'],
    credentials: false,
    maxAge: 600,
  });

  // 直接调用而不是 register：鉴权钩子必须挂在根实例上，
  // 否则后续注册的路由不在同一个封装上下文里，钩子不会生效。
  await authPlugin(app, { verifyToken: deps.verifyToken });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Request-Id', request.id);
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send(toErrorBody(error, request.id));
    }
    if ((error as { code?: string }).code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.status(413).send(
        toErrorBody(
          new AppError(413, 'CF-4101', '请求体过大'),
          request.id,
        ),
      );
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.status(500).send(
      toErrorBody(
        new AppError(500, 'CF-5000', '服务内部错误'),
        request.id,
      ),
    );
  });

  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send(toErrorBody(new AppError(404, 'CF-4104', '资源不存在'), request.id)),
  );

  app.get('/healthz', { config: { public: true } }, async () => ({ status: 'ok' }));

  app.get('/readyz', { config: { public: true } }, async () => {
    let ready = true;
    try {
      ready = deps.readiness === undefined ? true : await deps.readiness();
    } catch {
      ready = false;
    }
    if (!ready) throw unavailable();
    return { status: 'ok' };
  });

  app.get('/api/v1/auth/me', async (request) => {
    const identity = requireIdentity(request.auth);
    return {
      sub: identity.sub,
      name: identity.name,
      rank: identity.rank,
      role: identity.role,
      permissions: identity.permissions,
    };
  });

  await connectorRoutes(app, deps.connectors);
  await secretRoutes(app, deps.secrets);

  return app;
}
