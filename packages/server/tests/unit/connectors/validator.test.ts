import { describe, expect, it } from 'vitest';
import { canonicalizeConnectorManifest } from '@clubflow/schema';
import { API_TEMPLATE_YAML, QQ_TEMPLATE_YAML } from '../../../src/modules/connectors/templates.js';
import type { ConnectorValidationResult, ValidatorDeps } from '../../../src/modules/connectors/types.js';
import { validateConnectorYaml } from '../../../src/modules/connectors/validator.js';

const BASE_YAML = `# demo connector
apiVersion: clubflow/connector/v1
id: demo
version: 1
title: Demo
kind: http
egress_allow:
  - https://api.example.com:443
auth:
  kind: bearer
  secret: DEMO_TOKEN
actions:
  ping:
    method: GET
    path: /ping
    input:
      type: object
      properties: {}
    output:
      type: object
      properties: {}
    timeout: 30s
triggers:
  event:
    method: POST
    path: /hooks/demo/event
    signature: hmac-sha256
    window: 5m
    secret: DEMO_WEBHOOK
    input:
      type: object
      required: [eventId]
      properties:
        eventId:
          type: string
`;

function deps(overrides: Partial<ValidatorDeps> = {}): ValidatorDeps {
  return {
    secretExists: async () => true,
    triggerPathTaken: async () => false,
    getMaxVersion: async () => null,
    ...overrides,
  };
}

function codes(result: ConnectorValidationResult): string[] {
  return result.issues.map((issue) => issue.code);
}

describe('连接器 manifest 校验', () => {
  it('合法 YAML 通过，并保留 source_yaml 注释', async () => {
    const result = await validateConnectorYaml(BASE_YAML, deps());
    expect(result.valid).toBe(true);
    expect(result.manifest?.id).toBe('demo');
    expect(result.manifest?.actions?.ping).toMatchObject({
      encoding: 'json',
      response: 'json',
      timeout: '30s',
      idempotent: false,
    });
    expect(result.manifest?.actions?.ping?.retry).toMatchObject({ max: 0 });
    expect(result.manifest?.triggers?.event?.window).toBe('5m');
    expect(canonicalizeConnectorManifest(result.manifest!)).toEqual(result.manifest);
    expect(result.sourceYaml).toContain('# demo connector');
    expect(result.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
  });

  it('缺少 apiVersion → CF-4101', async () => {
    const yaml = BASE_YAML.replace('apiVersion: clubflow/connector/v1\n', '');
    const result = await validateConnectorYaml(yaml, deps());
    expect(result.valid).toBe(false);
    expect(codes(result)).toContain('CF-4101');
  });

  it('非法 id（大写/含点）→ CF-4101', async () => {
    const result = await validateConnectorYaml(BASE_YAML.replace('id: demo', 'id: Demo.Bad'), deps());
    expect(result.valid).toBe(false);
    expect(codes(result)).toContain('CF-4101');
  });

  it('绝对 URL path → CF-4102', async () => {
    const result = await validateConnectorYaml(
      BASE_YAML.replace('path: /ping', 'path: https://evil.example/ping'),
      deps(),
    );
    expect(result.valid).toBe(false);
    expect(codes(result)).toContain('CF-4102');
  });

  it('egress_allow 含 IP/回环 → CF-4102', async () => {
    const result = await validateConnectorYaml(
      BASE_YAML.replace('https://api.example.com:443', 'https://127.0.0.1:443'),
      deps(),
    );
    expect(result.valid).toBe(false);
    expect(codes(result)).toContain('CF-4102');
  });

  it('引用的 secret 不存在 → CF-4103', async () => {
    const result = await validateConnectorYaml(
      BASE_YAML,
      deps({
        secretExists: async (name) => name !== 'DEMO_TOKEN',
      }),
    );
    expect(result.valid).toBe(false);
    expect(codes(result)).toContain('CF-4103');
  });

  it('版本不是 max+1 → CF-4106', async () => {
    const result = await validateConnectorYaml(BASE_YAML, deps({ getMaxVersion: async () => 1 }));
    expect(result.valid).toBe(false);
    expect(codes(result)).toContain('CF-4106');
    expect(result.expectedVersion).toBe(2);
  });

  it('版本等于 max+1 时通过', async () => {
    const result = await validateConnectorYaml(
      BASE_YAML.replace('version: 1', 'version: 2'),
      deps({ getMaxVersion: async () => 1 }),
    );
    expect(result.valid).toBe(true);
    expect(result.expectedVersion).toBe(2);
  });

  it('trigger 缺少 eventId → CF-4102', async () => {
    const result = await validateConnectorYaml(
      BASE_YAML.replace('required: [eventId]', 'required: []'),
      deps(),
    );
    expect(result.valid).toBe(false);
    expect(codes(result)).toContain('CF-4102');
  });

  it('trigger path 已被占用 → CF-4102', async () => {
    const result = await validateConnectorYaml(
      BASE_YAML,
      deps({ triggerPathTaken: async () => true }),
    );
    expect(result.valid).toBe(false);
    expect(codes(result)).toContain('CF-4102');
  });

  it('非幂等 action 声明 retry 只给 warning，不阻断', async () => {
    const withRetry = BASE_YAML.replace(
      '    timeout: 30s\n',
      '    timeout: 30s\n    retry:\n      max: 1\n      backoff: fixed\n      on: [5xx]\n    idempotent: false\n',
    );
    const result = await validateConnectorYaml(withRetry, deps());
    expect(result.valid).toBe(true);
    expect(result.issues.some((issue) => issue.code === 'W003')).toBe(true);
  });

  it('YAML 重复键 → CF-4101', async () => {
    const duplicate = BASE_YAML.replace('title: Demo', 'title: Demo\ntitle: Again');
    const result = await validateConnectorYaml(duplicate, deps());
    expect(result.valid).toBe(false);
    expect(codes(result)).toContain('CF-4101');
  });

  it('多文档 YAML → CF-4101', async () => {
    const multi = `${BASE_YAML}\n---\napiVersion: clubflow/connector/v1\n`;
    const result = await validateConnectorYaml(multi, deps());
    expect(result.valid).toBe(false);
    expect(codes(result)).toContain('CF-4101');
  });

  it('官网 API 与 QQ 内置模板都能通过校验', async () => {
    for (const yaml of [API_TEMPLATE_YAML, QQ_TEMPLATE_YAML]) {
      const result = await validateConnectorYaml(yaml, deps());
      expect(result.valid).toBe(true);
      expect(result.manifest).not.toBeNull();
    }
  });
});
