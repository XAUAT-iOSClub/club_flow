import type { FastifyInstance } from 'fastify';
import { AppError, badRequest, toErrorBody } from '../../http/errors.js';
import { requireIdentity } from '../auth/plugin.js';
import type { ConnectorApi } from './service.js';

interface IdParam {
  id: string;
}

interface VersionParam extends IdParam {
  version: string;
}

interface ListQuery {
  page?: string;
  pageSize?: string;
}

export async function connectorRoutes(app: FastifyInstance, service: ConnectorApi): Promise<void> {
  app.get('/api/v1/connectors', { config: { roles: ['admin'] } }, async (request) => {
    const query = request.query as ListQuery;
    const page = parsePositiveInt(query.page, 1, 'page');
    const pageSize = parsePositiveInt(query.pageSize, 20, 'pageSize');
    if (pageSize > 100) throw badRequest('pageSize 最大 100');

    const items = await service.list();
    const start = (page - 1) * pageSize;
    return {
      items: items.slice(start, start + pageSize),
      page,
      pageSize,
      total: items.length,
    };
  });

  app.get<{ Params: IdParam }>(
    '/api/v1/connectors/:id',
    { config: { roles: ['admin'] } },
    async (request) => {
      const detail = await service.get(request.params.id);
      return {
        id: detail.id,
        title: detail.title,
        versions: detail.versions,
        latestVersion: detail.latest.version,
        referenceCount: detail.referenceCount,
        manifest: detail.latest.manifest,
        yaml: detail.latest.sourceYaml,
        createdBy: detail.latest.createdBy,
        createdAt: detail.latest.createdAt,
      };
    },
  );

  app.get<{ Params: VersionParam }>(
    '/api/v1/connectors/:id/versions/:version',
    { config: { roles: ['admin'] } },
    async (request) => {
      const version = parsePositiveInt(request.params.version, 1, 'version');
      return service.getVersion(request.params.id, version);
    },
  );

  // 连接器版本不可原地修改：显式返回 405，而不是让 Fastify 落到 404。
  app.put<{ Params: IdParam }>(
    '/api/v1/connectors/:id',
    { config: { roles: ['admin'] } },
    async (request, reply) =>
      reply
        .status(405)
        .send(toErrorBody(new AppError(405, 'CF-4001', '连接器版本不可原地修改'), request.id)),
  );

  app.get<{ Params: VersionParam }>(
    '/api/v1/connectors/:id/versions/:version/references',
    { config: { roles: ['admin'] } },
    async (request) => {
      const version = parsePositiveInt(request.params.version, 1, 'version');
      return { references: await service.references(request.params.id, version) };
    },
  );

  app.post<{ Body: { yaml?: unknown } }>(
    '/api/v1/connectors/validate',
    { config: { roles: ['admin'] } },
    async (request) => {
      const yaml = readYaml(request.body);
      const result = await service.validate(yaml);
      return {
        valid: result.valid,
        expectedVersion: result.expectedVersion,
        issues: result.issues,
        normalized: result.manifest,
      };
    },
  );

  app.post<{ Body: { yaml?: unknown; note?: unknown } }>(
    '/api/v1/connectors',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const idempotencyKey = requireIdempotencyKey(request.headers['idempotency-key']);
      const yaml = readYaml(request.body);
      const actor = requireIdentity(request.auth);
      const created = await service.register(yaml, {
        id: actor.sub,
        name: actor.name,
        ip: request.ip,
      }, idempotencyKey);
      return reply.status(201).send(created);
    },
  );

  app.delete<{ Params: VersionParam }>(
    '/api/v1/connectors/:id/versions/:version',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const version = parsePositiveInt(request.params.version, 1, 'version');
      const actor = requireIdentity(request.auth);
      await service.deleteVersion(request.params.id, version, {
        id: actor.sub,
        name: actor.name,
        ip: request.ip,
      });
      return reply.status(204).send();
    },
  );

  app.get('/api/v1/connectors/templates', { config: { roles: ['admin'] } }, async () => ({
    items: await service.templates(),
  }));
}

function readYaml(body: { yaml?: unknown } | undefined): string {
  if (typeof body?.yaml !== 'string' || body.yaml.trim() === '') {
    throw badRequest('请求体必须包含非空字符串 yaml');
  }
  return body.yaml;
}

function parsePositiveInt(value: string | undefined, fallback: number, field: string): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw badRequest(`${field} 必须是正整数`);
  return parsed;
}

function requireIdempotencyKey(value: string | string[] | undefined): string {
  const key = Array.isArray(value) ? value[0] : value;
  if (!key || key.trim() === '') throw badRequest('写接口必须带 Idempotency-Key');
  return key;
}
