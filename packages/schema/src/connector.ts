import { z } from 'zod';

/**
 * 连接器 manifest v1 契约（前后端共用）。
 *
 * 这里只做「结构」校验：类型、必填、命名、枚举、JSON Schema 子集。
 * 跨字段与依赖数据库的规则（超时范围、白名单、secret 是否存在、版本 max+1、
 * trigger path 全局唯一、eventId 必填）在 server 的 validator 里做，
 * 因为那里能拿到 YAML 行号与数据库状态。
 */

export const CONNECTOR_API_VERSION = 'clubflow/connector/v1';
export const CONNECTOR_ID_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;
export const ACTION_KEY_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;
export const SECRET_NAME_PATTERN = /^[A-Z][A-Z0-9_]{2,63}$/;
export const HEADER_NAME_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

const timeoutSchema = z.string().regex(/^(?:[1-9]\d*)(?:s|m)$/, 'timeout 必须是 30s / 2m 这类格式');
const windowSchema = z.string().regex(/^[1-9]\d*m$/, 'window 必须是 5m 这类格式');
const pathSchema = z.string().min(1).max(2048);

const noneAuthSchema = z.object({ kind: z.literal('none') }).strict();
const bearerAuthSchema = z
  .object({
    kind: z.literal('bearer'),
    secret: z.string().regex(SECRET_NAME_PATTERN),
  })
  .strict();
const basicAuthSchema = z
  .object({
    kind: z.literal('basic'),
    secret: z.string().regex(SECRET_NAME_PATTERN),
    username: z.string().min(1).max(128),
  })
  .strict();
const headerAuthSchema = z
  .object({
    kind: z.literal('header'),
    secret: z.string().regex(SECRET_NAME_PATTERN),
    header: z.string().regex(HEADER_NAME_PATTERN),
  })
  .strict();

export const connectorAuthSchema = z.discriminatedUnion('kind', [
  noneAuthSchema,
  bearerAuthSchema,
  basicAuthSchema,
  headerAuthSchema,
]);

export const connectorActionSchema = z
  .object({
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    path: pathSchema,
    encoding: z.enum(['json', 'form']).optional(),
    response: z.enum(['json', 'text']).optional(),
    headers: z.record(z.string().regex(HEADER_NAME_PATTERN), z.string().max(1024)).optional(),
    input: z.unknown().optional(),
    output: z.unknown().optional(),
    timeout: timeoutSchema.optional(),
    retry: z
      .object({
        max: z.number().int().min(0).max(5),
        backoff: z.enum(['fixed', 'exponential']),
        on: z.array(z.enum(['5xx', 'timeout'])).min(1).max(2),
      })
      .strict()
      .optional(),
    idempotent: z.boolean().optional(),
  })
  .strict();

export const connectorTriggerSchema = z
  .object({
    method: z.literal('POST'),
    path: z.string().min(1).max(512),
    signature: z.literal('hmac-sha256'),
    window: windowSchema.optional(),
    secret: z.string().regex(SECRET_NAME_PATTERN).optional(),
    input: z.unknown().optional(),
  })
  .strict();

export const connectorManifestSchema = z
  .object({
    apiVersion: z.literal(CONNECTOR_API_VERSION),
    id: z.string().regex(CONNECTOR_ID_PATTERN),
    version: z.number().int().min(1).max(1_000_000),
    title: z.string().min(1).max(80),
    description: z.string().max(500).optional(),
    kind: z.literal('http'),
    egress_allow: z.array(z.string().min(1).max(255)).max(20).optional(),
    auth: connectorAuthSchema.optional(),
    actions: z.record(z.string().regex(ACTION_KEY_PATTERN), connectorActionSchema).optional(),
    triggers: z.record(z.string().regex(ACTION_KEY_PATTERN), connectorTriggerSchema).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const actionKeys = Object.keys(value.actions ?? {});
    const triggerKeys = Object.keys(value.triggers ?? {});

    if (actionKeys.length === 0 && triggerKeys.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['actions'],
        message: '至少需要一个 action 或一个 trigger',
      });
    }
    if (actionKeys.length > 0 && value.auth === undefined) {
      ctx.addIssue({ code: 'custom', path: ['auth'], message: '有 actions 时必须声明 auth' });
    }
    if (actionKeys.length > 0 && (value.egress_allow?.length ?? 0) === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['egress_allow'],
        message: '有 actions 时 egress_allow 必须非空',
      });
    }
    if (triggerKeys.length > 0 && value.auth === undefined) {
      for (const key of triggerKeys) {
        const trigger = value.triggers?.[key];
        if (trigger && trigger.secret === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['triggers', key, 'secret'],
            message: '没有 auth 时，每个 trigger 必须显式声明 secret',
          });
        }
      }
    }
  });

export type ConnectorManifest = z.infer<typeof connectorManifestSchema>;
export type ConnectorAuth = z.infer<typeof connectorAuthSchema>;
export type ConnectorAction = z.infer<typeof connectorActionSchema>;
export type ConnectorTrigger = z.infer<typeof connectorTriggerSchema>;

const DEFAULT_RETRY = {
  max: 0,
  backoff: 'fixed',
  on: ['5xx', 'timeout'],
} as const;

/**
 * 规范化 manifest：补齐默认值、按 key 排序、数组保序。
 *
 * 这是「执行副本」的唯一形状；source_yaml 保留原文，不参与比较。
 * 注册前必须过一遍，保证同一份 YAML 总是得到同一份 manifest。
 */
export function canonicalizeConnectorManifest(manifest: ConnectorManifest): ConnectorManifest {
  const canonical: Record<string, unknown> = {
    apiVersion: manifest.apiVersion,
    id: manifest.id,
    version: manifest.version,
    title: manifest.title,
    ...(manifest.description === undefined ? {} : { description: manifest.description }),
    kind: manifest.kind,
    egress_allow: [...(manifest.egress_allow ?? [])],
    ...(manifest.auth === undefined ? {} : { auth: manifest.auth }),
    ...(manifest.actions === undefined
      ? {}
      : { actions: sortRecord(manifest.actions, canonicalAction) }),
    ...(manifest.triggers === undefined
      ? {}
      : { triggers: sortRecord(manifest.triggers, canonicalTrigger) }),
  };
  return sortKeys(canonical) as ConnectorManifest;
}

function canonicalAction(action: ConnectorAction): ConnectorAction {
  return {
    method: action.method,
    path: action.path,
    encoding: action.encoding ?? 'json',
    response: action.response ?? 'json',
    headers: action.headers ?? {},
    ...(action.input === undefined ? {} : { input: action.input }),
    ...(action.output === undefined ? {} : { output: action.output }),
    timeout: action.timeout ?? '60s',
    retry: action.retry ?? { ...DEFAULT_RETRY, on: [...DEFAULT_RETRY.on] },
    idempotent: action.idempotent ?? false,
  };
}

function canonicalTrigger(trigger: ConnectorTrigger): ConnectorTrigger {
  return {
    method: trigger.method,
    path: trigger.path,
    signature: trigger.signature,
    window: trigger.window ?? '5m',
    ...(trigger.secret === undefined ? {} : { secret: trigger.secret }),
    ...(trigger.input === undefined ? {} : { input: trigger.input }),
  };
}

function sortRecord<T>(
  record: Record<string, T>,
  map: (value: T) => T,
): Record<string, T> {
  return Object.keys(record)
    .sort()
    .reduce<Record<string, T>>((result, key) => {
      const value = record[key];
      if (value !== undefined) result[key] = sortKeys(map(value)) as T;
      return result;
    }, {});
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== 'object' || value === null) return value;
  return Object.keys(value)
    .sort()
    .reduce<Record<string, unknown>>((result, key) => {
      const child = (value as Record<string, unknown>)[key];
      if (child !== undefined) result[key] = sortKeys(child);
      return result;
    }, {});
}

const JSON_SCHEMA_TYPES = ['object', 'string', 'number', 'integer', 'boolean', 'array'] as const;
const JSON_SCHEMA_KEYS = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'default',
  'description',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
]);
const MAX_SCHEMA_DEPTH = 8;
const MAX_SCHEMA_PROPERTIES = 100;
const MAX_SCHEMA_BYTES = 64 * 1024;

export interface JsonSchemaIssue {
  path: string;
  message: string;
}

/**
 * 校验 input / output 的 JSON Schema 子集。返回空数组代表合法。
 * 这里不用完整 JSON Schema 实现，避免把 $ref / oneOf 等带进来。
 */
export function validateJsonSchemaSubset(
  schema: unknown,
  path = '',
  depth = 0,
): JsonSchemaIssue[] {
  if (depth > MAX_SCHEMA_DEPTH) {
    return [{ path, message: `schema 嵌套深度超过 ${MAX_SCHEMA_DEPTH}` }];
  }
  if (!isPlainObject(schema)) {
    return [{ path, message: 'schema 必须是对象' }];
  }
  if (depth === 0 && schema.type !== 'object') {
    return [{ path: `${path}type`, message: '根 schema 的 type 必须是 object' }];
  }

  const issues: JsonSchemaIssue[] = [];
  let propertyCount = 0;

  for (const key of Object.keys(schema)) {
    if (!JSON_SCHEMA_KEYS.has(key)) {
      issues.push({ path: joinPath(path, key), message: `不支持的 JSON Schema 关键字：${key}` });
    }
  }

  const type = schema.type;
  if (typeof type !== 'string' || !(JSON_SCHEMA_TYPES as readonly string[]).includes(type)) {
    issues.push({ path: joinPath(path, 'type'), message: 'type 不在允许的 JSON Schema 子集内' });
  }

  if (schema.properties !== undefined) {
    if (!isPlainObject(schema.properties)) {
      issues.push({ path: joinPath(path, 'properties'), message: 'properties 必须是对象' });
    } else {
      const entries = Object.entries(schema.properties);
      propertyCount += entries.length;
      if (propertyCount > MAX_SCHEMA_PROPERTIES) {
        issues.push({
          path: joinPath(path, 'properties'),
          message: `properties 数量超过 ${MAX_SCHEMA_PROPERTIES}`,
        });
      }
      for (const [name, child] of entries) {
        issues.push(...validateJsonSchemaSubset(child, joinPath(joinPath(path, 'properties'), name), depth + 1));
      }
    }
  }

  if (schema.items !== undefined) {
    issues.push(...validateJsonSchemaSubset(schema.items, joinPath(path, 'items'), depth + 1));
  }

  if (schema.required !== undefined) {
    if (!Array.isArray(schema.required) || schema.required.some((item) => typeof item !== 'string')) {
      issues.push({ path: joinPath(path, 'required'), message: 'required 必须是字符串数组' });
    }
  }

  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean') {
    issues.push({
      path: joinPath(path, 'additionalProperties'),
      message: 'additionalProperties 只允许布尔值',
    });
  }

  if (schema.enum !== undefined) {
    if (
      !Array.isArray(schema.enum) ||
      schema.enum.length === 0 ||
      schema.enum.some((item) => !['string', 'number', 'boolean'].includes(typeof item))
    ) {
      issues.push({ path: joinPath(path, 'enum'), message: 'enum 只允许非空的标量数组' });
    }
  }

  for (const key of ['minimum', 'maximum', 'minLength', 'maxLength'] as const) {
    const value = schema[key];
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
      issues.push({ path: joinPath(path, key), message: `${key} 必须是有限数字` });
    }
  }

  if (schema.pattern !== undefined && typeof schema.pattern !== 'string') {
    issues.push({ path: joinPath(path, 'pattern'), message: 'pattern 必须是字符串' });
  }

  try {
    if (JSON.stringify(schema).length > MAX_SCHEMA_BYTES) {
      issues.push({ path, message: `schema 超过 ${MAX_SCHEMA_BYTES} 字节` });
    }
  } catch {
    issues.push({ path, message: 'schema 不能包含循环引用' });
  }

  return issues;
}

/** 从 action path 中提取 `{name}` 占位符（去重、保序）。 */
export function extractPathPlaceholders(path: string): string[] {
  const names: string[] = [];
  const pattern = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
  for (const match of path.matchAll(pattern)) {
    const name = match[1];
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function joinPath(base: string, key: string): string {
  return base === '' ? key : `${base}.${key}`;
}
