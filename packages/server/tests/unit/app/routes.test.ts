import { afterAll, describe, expect, it } from 'vitest';
import type { ConnectorManifest } from '@clubflow/schema';
import { createApp } from '../../../src/app.js';
import { createTestConfig } from '../../../src/config.js';
import { unauthorized } from '../../../src/http/errors.js';
import type { Identity } from '../../../src/modules/auth/roles.js';
import type { ConnectorApi } from '../../../src/modules/connectors/service.js';
import type { SecretApi } from '../../../src/modules/secrets/service.js';

const admin: Identity = {
  sub: '20240001',
  name: '管理员',
  rank: 30,
  role: 'admin',
  permissions: ['connector:read', 'connector:write', 'secret:write'],
  tokenType: 'user',
};

const member: Identity = {
  sub: '20240002',
  name: '部门成员',
  rank: 20,
  role: 'member',
  permissions: ['workflow:read', 'run:read', 'approval:decide'],
  tokenType: 'user',
};

const manifest: ConnectorManifest = {
  apiVersion: 'clubflow/connector/v1',
  id: 'demo',
  version: 1,
  title: 'Demo',
  kind: 'http',
  egress_allow: ['https://api.example.com:443'],
  auth: { kind: 'bearer', secret: 'DEMO_TOKEN' },
  actions: {
    ping: { method: 'GET', path: '/ping' },
  },
};

const connectorView = {
  id: 'demo',
  version: 1,
  kind: 'http',
  manifest,
  sourceYaml: '# demo\napiVersion: clubflow/connector/v1\n',
  createdBy: '20240001',
  createdAt: '2026-11-29T10:00:00.000Z',
  actionKeys: ['ping'],
  triggerKeys: [],
};

const connectors: ConnectorApi = {
  validate: async (yaml) => ({
    valid: true,
    expectedVersion: 1,
    issues: [],
    manifest,
    sourceYaml: yaml,
  }),
  register: async () => connectorView,
  list: async () => [
    {
      id: 'demo',
      title: 'Demo',
      latestVersion: 1,
      versionCount: 1,
      actionKeys: ['ping'],
      triggerKeys: [],
      updatedAt: '2026-11-29T10:00:00.000Z',
    },
  ],
  get: async () => ({
    id: 'demo',
    title: 'Demo',
    versions: [1],
    referenceCount: 0,
    latest: connectorView,
  }),
  getVersion: async () => connectorView,
  references: async () => [],
  deleteVersion: async () => {},
  templates: async () => [],
};

const secrets: SecretApi = {
  list: async () => [],
  write: async (input) => ({
    name: input.name,
    keyVersion: 1,
    createdBy: input.actor.id,
    updatedAt: '2026-11-29T10:00:00.000Z',
  }),
};

const app = await createApp({
  config: createTestConfig(),
  verifyToken: async (token) => {
    if (token === 'admin') return admin;
    if (token === 'member') return member;
    throw unauthorized();
  },
  connectors,
  secrets,
});

afterAll(async () => {
  await app.close();
});

describe('HTTP 路由与权限', () => {
  it('健康检查公开', async () => {
    const response = await app.inject({ method: 'GET', url: '/healthz' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('未带 token 访问 /auth/me → 401，且响应带 requestId', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      error: { code: 'CF-4010', requestId: expect.stringMatching(/^req_/) },
    });
  });

  it('admin 访问 /auth/me 返回身份与权限', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: 'Bearer admin' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ sub: '20240001', role: 'admin' });
  });

  it('member 读连接器 → 403', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/connectors',
      headers: { authorization: 'Bearer member' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: 'CF-4030' } });
  });

  it('admin 读连接器列表 → 200 并带 X-Request-Id', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/connectors',
      headers: { authorization: 'Bearer admin' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['x-request-id']).toMatch(/^req_/);
    expect(response.json()).toMatchObject({ page: 1, pageSize: 20, total: 1 });
  });

  it('注册连接器缺少 Idempotency-Key → 400', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/connectors',
      headers: { authorization: 'Bearer admin' },
      payload: { yaml: 'apiVersion: clubflow/connector/v1' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('admin 校验 YAML → 返回 normalized 与 expectedVersion', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/connectors/validate',
      headers: { authorization: 'Bearer admin' },
      payload: { yaml: 'apiVersion: clubflow/connector/v1' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      valid: true,
      expectedVersion: 1,
      normalized: { id: 'demo' },
    });
  });

  it('连接器版本不可原地修改（PUT → 405）', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/connectors/demo',
      headers: { authorization: 'Bearer admin' },
      payload: { yaml: 'apiVersion: clubflow/connector/v1' },
    });
    expect(response.statusCode).toBe(405);
    expect(response.json()).toMatchObject({ error: { code: 'CF-4001' } });
  });

  it('admin 注册连接器 → 201', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/connectors',
      headers: {
        authorization: 'Bearer admin',
        'idempotency-key': 'test-key-1',
      },
      payload: { yaml: 'apiVersion: clubflow/connector/v1' },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ id: 'demo', version: 1 });
  });

  it('member 读密钥 → 403；admin 写密钥要求 Idempotency-Key', async () => {
    const forbiddenResponse = await app.inject({
      method: 'GET',
      url: '/api/v1/secrets',
      headers: { authorization: 'Bearer member' },
    });
    expect(forbiddenResponse.statusCode).toBe(403);

    const missingKey = await app.inject({
      method: 'POST',
      url: '/api/v1/secrets',
      headers: { authorization: 'Bearer admin' },
      payload: { name: 'DEMO_TOKEN', value: 'secret' },
    });
    expect(missingKey.statusCode).toBe(400);

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/secrets',
      headers: { authorization: 'Bearer admin', 'idempotency-key': 'secret-key-1' },
      payload: { name: 'DEMO_TOKEN', value: 'secret' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ name: 'DEMO_TOKEN', keyVersion: 1 });
  });

  it('密钥不提供删除接口（DELETE → 405）', async () => {
    const response = await app.inject({
      method: 'DELETE',
      url: '/api/v1/secrets/DEMO_TOKEN',
      headers: { authorization: 'Bearer admin' },
    });
    expect(response.statusCode).toBe(405);
    expect(response.json()).toMatchObject({ error: { code: 'CF-4001' } });
  });

  it('CORS 预检不要求 token', async () => {
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/connectors',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('未知路由（已登录）返回统一 404 错误体', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/not-found',
      headers: { authorization: 'Bearer admin' },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      error: { code: 'CF-4104', requestId: expect.stringMatching(/^req_/) },
    });
  });

  it('templates 静态路由优先于 :id', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/connectors/templates',
      headers: { authorization: 'Bearer admin' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ items: [] });
  });
});
