import type { FastifyInstance } from 'fastify';
import { AppError, badRequest, toErrorBody } from '../../http/errors.js';
import { requireIdentity } from '../auth/plugin.js';
import type { SecretApi } from './service.js';

interface WriteSecretBody {
  name?: unknown;
  value?: unknown;
  confirmName?: unknown;
}

interface NameParam {
  name: string;
}

export async function secretRoutes(app: FastifyInstance, service: SecretApi): Promise<void> {
  app.get('/api/v1/secrets', { config: { roles: ['admin'] } }, async () => ({
    items: await service.list(),
  }));

  app.post<{ Body: WriteSecretBody }>(
    '/api/v1/secrets',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const idempotencyKey = requireIdempotencyKey(request.headers['idempotency-key']);
      if (typeof request.body?.name !== 'string' || typeof request.body.value !== 'string') {
        throw badRequest('请求体必须包含字符串 name 与 value');
      }
      if (
        request.body.confirmName !== undefined &&
        typeof request.body.confirmName !== 'string'
      ) {
        throw badRequest('confirmName 必须是字符串');
      }

      const actor = requireIdentity(request.auth);
      const saved = await service.write({
        name: request.body.name,
        value: request.body.value,
        ...(request.body.confirmName === undefined ? {} : { confirmName: request.body.confirmName }),
        idempotencyKey,
        actor: { id: actor.sub, name: actor.name, ip: request.ip },
      });
      return reply.status(201).send(saved);
    },
  );

  // 密钥只写不读，也不提供删除：显式 405，避免被误当成「不存在」。
  app.delete<{ Params: NameParam }>(
    '/api/v1/secrets/:name',
    { config: { roles: ['admin'] } },
    async (request, reply) =>
      reply
        .status(405)
        .send(toErrorBody(new AppError(405, 'CF-4001', '密钥不提供删除接口'), request.id)),
  );
}

function requireIdempotencyKey(value: string | string[] | undefined): string {
  const key = Array.isArray(value) ? value[0] : value;
  if (!key || key.trim() === '') throw badRequest('写接口必须带 Idempotency-Key');
  return key;
}
