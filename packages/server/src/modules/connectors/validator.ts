import { Buffer } from 'node:buffer';
import { isIP } from 'node:net';
import {
  canonicalizeConnectorManifest,
  connectorManifestSchema,
  extractPathPlaceholders,
  validateJsonSchemaSubset,
  type ConnectorAction,
  type ConnectorManifest,
  type ConnectorTrigger,
} from '@clubflow/schema';
import { isMap, parseAllDocuments, type Document } from 'yaml';
import type {
  ConnectorIssue,
  ConnectorIssueCode,
  ConnectorValidationResult,
  ValidatorDeps,
} from './types.js';

const MAX_YAML_BYTES = 256 * 1024;
const MAX_BODY_SCHEMA_BYTES = 64 * 1024;
const RESERVED_HEADERS = new Set([
  'authorization',
  'cookie',
  'host',
  'content-length',
  'x-idempotency-key',
]);
const SCALAR_TYPES = new Set(['string', 'number', 'integer', 'boolean']);

/**
 * 连接器 manifest 四步校验：
 * 1. 解析：大小、单文档、重复键、根为 mapping；
 * 2. 结构：zod strict；
 * 3. 语义：路径、占位符、GET 入参、超时/重试、trigger eventId；
 * 4. 预检：secret 是否存在、trigger path 是否被占用、版本是否 max+1。
 *
 * 返回结构化 issues，调用方只把 severity=error 当作失败；warning 不阻断注册。
 */
export async function validateConnectorYaml(
  sourceInput: string,
  deps: ValidatorDeps,
): Promise<ConnectorValidationResult> {
  const sourceYaml = normalizeYaml(sourceInput);
  const issues: ConnectorIssue[] = [];

  if (Buffer.byteLength(sourceYaml, 'utf8') > MAX_YAML_BYTES) {
    return failure([parseIssue('manifest 超过 256 KB', undefined, 'CF-4101')], 1, sourceYaml);
  }

  const documents = parseAllDocuments(sourceYaml, { uniqueKeys: true, prettyErrors: false });
  if (documents.length !== 1) {
    return failure(
      [
        parseIssue(
          documents.length === 0 ? 'YAML 文档为空' : '只允许单个 YAML 文档',
          undefined,
          'CF-4101',
        ),
      ],
      1,
      sourceYaml,
    );
  }
  const doc = documents[0] as Document;
  if (doc.errors.length > 0) {
    for (const error of doc.errors) {
      issues.push({
        severity: 'error',
        code: 'CF-4101',
        path: '',
        line: error.linePos?.[0]?.line,
        message: `YAML 解析失败：${error.message}`,
      });
    }
    return failure(issues, 1, sourceYaml);
  }
  if (doc.contents !== null && !isMap(doc.contents)) {
    return failure([parseIssue('YAML 根节点必须是对象', 1, 'CF-4101')], 1, sourceYaml);
  }

  let raw: unknown;
  try {
    raw = doc.toJS();
  } catch (error) {
    return failure(
      [parseIssue(`YAML 解析失败：${(error as Error).message}`, undefined, 'CF-4101')],
      1,
      sourceYaml,
    );
  }

  const expectedVersion = await expectedVersionFor(raw, deps);
  const parsed = connectorManifestSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path.map((part) => (typeof part === 'number' ? part : String(part)));
      issues.push({
        severity: 'error',
        code: 'CF-4101',
        path: formatPath(path),
        line: lineForPath(doc, sourceYaml, path),
        message: issue.message,
      });
    }
    return failure(issues, expectedVersion, sourceYaml);
  }

  const manifest = canonicalizeConnectorManifest(parsed.data);
  if (manifest.version !== expectedVersion) {
    issues.push({
      severity: 'error',
      code: 'CF-4106',
      path: 'version',
      line: lineForPath(doc, sourceYaml, ['version']),
      message: `版本号必须为 ${expectedVersion}（当前最大版本 ${expectedVersion - 1}）`,
    });
  }

  await validateSemantics(manifest, doc, sourceYaml, deps, issues);

  return {
    valid: !issues.some((issue) => issue.severity === 'error'),
    expectedVersion,
    issues,
    manifest,
    sourceYaml,
  };
}

async function validateSemantics(
  manifest: ConnectorManifest,
  doc: Document,
  sourceYaml: string,
  deps: ValidatorDeps,
  issues: ConnectorIssue[],
): Promise<void> {
  const actions = Object.entries(manifest.actions ?? {});
  const triggers = Object.entries(manifest.triggers ?? {});
  const egress = manifest.egress_allow ?? [];
  const authHeaderName = manifest.auth?.kind === 'header' ? manifest.auth.header : null;

  const parsedEgress = new Set<string>();
  egress.forEach((entry, index) => {
    const parsed = parseEgressEntry(entry);
    if (parsed === null) {
      issues.push(
        semanticIssue(
          `egress_allow[${index}] 非法：只允许 host 或 https://host[:port] / http://host[:port]，禁止 IP、回环、内网与通配`,
          ['egress_allow', index],
          doc,
          sourceYaml,
        ),
      );
      return;
    }
    const key = `${parsed.scheme}://${parsed.host}:${parsed.port}`;
    if (parsedEgress.has(key)) {
      issues.push(
        warning('W006', `重复的 egress_allow 条目：${key}`, ['egress_allow', index], doc, sourceYaml),
      );
    }
    parsedEgress.add(key);
    if (parsed.scheme === 'http') {
      issues.push(
        warning('W002', '该出网地址使用 http，凭证可能明文传输', ['egress_allow', index], doc, sourceYaml),
      );
    }
  });

  if (manifest.auth?.kind === 'none') {
    issues.push(warning('W004', 'auth.kind=none：该连接器调用外部时没有鉴权', ['auth'], doc, sourceYaml));
  }
  if (manifest.auth && manifest.auth.kind !== 'none') {
    await checkSecret(manifest.auth.secret, ['auth', 'secret'], deps, doc, sourceYaml, issues);
  }
  if (manifest.auth?.kind === 'header') {
    const headerName = manifest.auth.header.toLowerCase();
    if (RESERVED_HEADERS.has(headerName) || headerName.startsWith('x-clubflow-')) {
      issues.push(
        semanticIssue(
          `auth.header 不得使用保留请求头 ${manifest.auth.header}`,
          ['auth', 'header'],
          doc,
          sourceYaml,
        ),
      );
    }
  }
  if (manifest.auth?.kind === 'basic' && manifest.auth.username.includes(':')) {
    issues.push(
      semanticIssue('basic.auth.username 不得包含冒号', ['auth', 'username'], doc, sourceYaml),
    );
  }

  for (const [key, action] of actions) {
    validateAction(key, action, manifest, doc, sourceYaml, issues);
    if (action.output === undefined) {
      issues.push(
        warning('W001', 'action 未声明 output schema，下游无法校验出参', ['actions', key], doc, sourceYaml),
      );
    }
    if (action.retry !== undefined && action.retry.max > 0 && action.idempotent !== true) {
      issues.push(
        warning(
          'W003',
          '声明了 retry 但 idempotent=false，自动重试不会生效',
          ['actions', key, 'retry'],
          doc,
          sourceYaml,
        ),
      );
    }
    if (
      authHeaderName !== null &&
      action.headers !== undefined &&
      Object.keys(action.headers).some((name) => name.toLowerCase() === authHeaderName.toLowerCase())
    ) {
      issues.push(
        warning(
          'W005',
          `headers 与 auth.header 同名（${authHeaderName}），实际以 auth 为准`,
          ['actions', key, 'headers'],
          doc,
          sourceYaml,
        ),
      );
    }
  }

  const triggerPaths = new Set<string>();
  for (const [key, trigger] of triggers) {
    await validateTrigger(key, trigger, manifest, triggerPaths, doc, sourceYaml, deps, issues);
  }
}

function validateAction(
  key: string,
  action: ConnectorAction,
  manifest: ConnectorManifest,
  doc: Document,
  sourceYaml: string,
  issues: ConnectorIssue[],
): void {
  const base = ['actions', key] as const;

  if (!action.path.startsWith('/')) {
    issues.push(semanticIssue('path 必须以 / 开头', [...base, 'path'], doc, sourceYaml));
  }
  if (
    /^[a-z][a-z0-9+.-]*:\/\//i.test(action.path) ||
    action.path.includes('..') ||
    action.path.includes('//') ||
    /[\r\n]/.test(action.path) ||
    action.path.includes('{{')
  ) {
    issues.push(
      semanticIssue(
        'path 不得包含协议、主机、..、//、换行或 {{ }}',
        [...base, 'path'],
        doc,
        sourceYaml,
      ),
    );
  }

  const input = action.input;
  const properties = schemaProperties(input);
  const required = schemaRequired(input);
  for (const placeholder of extractPathPlaceholders(action.path)) {
    if (!required.includes(placeholder)) {
      issues.push(
        semanticIssue(
          `path 占位符 {${placeholder}} 必须在 input.required 中声明`,
          [...base, 'path'],
          doc,
          sourceYaml,
        ),
      );
      continue;
    }
    const property = properties[placeholder];
    if (property === undefined || typeof property.type !== 'string' || !SCALAR_TYPES.has(property.type)) {
      issues.push(
        semanticIssue(
          `path 占位符 {${placeholder}} 必须是已声明的标量入参`,
          [...base, 'path'],
          doc,
          sourceYaml,
        ),
      );
    }
  }
  const openBraces = (action.path.match(/\{/g) ?? []).length;
  const placeholders = extractPathPlaceholders(action.path).length;
  if (openBraces !== placeholders) {
    issues.push(semanticIssue('path 中存在未闭合或非法的 {} 占位符', [...base, 'path'], doc, sourceYaml));
  }

  if (action.method === 'GET' && input !== undefined) {
    for (const [name, property] of Object.entries(properties)) {
      if (typeof property.type !== 'string' || !SCALAR_TYPES.has(property.type)) {
        issues.push(
          semanticIssue(
            `GET 的 input 只允许标量字段，${name} 不是标量`,
            [...base, 'input', 'properties', name],
            doc,
            sourceYaml,
          ),
        );
      }
    }
  }

  for (const headerName of Object.keys(action.headers ?? {})) {
    const lower = headerName.toLowerCase();
    if (RESERVED_HEADERS.has(lower) || lower.startsWith('x-clubflow-')) {
      issues.push(
        semanticIssue(`禁止覆盖保留请求头 ${headerName}`, [...base, 'headers', headerName], doc, sourceYaml),
      );
    }
    const value = action.headers?.[headerName] ?? '';
    if (/[\r\n]/.test(value)) {
      issues.push(
        semanticIssue(`请求头 ${headerName} 的值不得包含换行`, [...base, 'headers', headerName], doc, sourceYaml),
      );
    }
  }

  if (action.timeout !== undefined) {
    const seconds = parseDurationSeconds(action.timeout);
    if (seconds === null || seconds < 1 || seconds > 600) {
      issues.push(
        semanticIssue('timeout 必须在 1s–10m 之间', [...base, 'timeout'], doc, sourceYaml),
      );
    }
  }

  if (action.response === 'text' && action.output !== undefined) {
    issues.push(
      semanticIssue(
        'response=text 时出参固定为 { text: string }，不得再声明 output',
        [...base, 'output'],
        doc,
        sourceYaml,
      ),
    );
  }

  for (const field of ['input', 'output'] as const) {
    const schema = action[field];
    if (schema === undefined) continue;
    const schemaIssues = validateJsonSchemaSubset(schema, field);
    for (const issue of schemaIssues) {
      issues.push(
        semanticIssue(
          issue.message,
          [...base, field],
          doc,
          sourceYaml,
        ),
      );
    }
    try {
      if (JSON.stringify(schema).length > MAX_BODY_SCHEMA_BYTES) {
        issues.push(
          semanticIssue(`${field} schema 超过 64 KB`, [...base, field], doc, sourceYaml),
        );
      }
    } catch {
      issues.push(semanticIssue(`${field} schema 不能包含循环引用`, [...base, field], doc, sourceYaml));
    }
  }

  // 显式引用但未声明的占位符也能在这里被发现；manifest 不参与执行。
  void manifest;
}

async function validateTrigger(
  key: string,
  trigger: ConnectorTrigger,
  manifest: ConnectorManifest,
  seenPaths: Set<string>,
  doc: Document,
  sourceYaml: string,
  deps: ValidatorDeps,
  issues: ConnectorIssue[],
): Promise<void> {
  const base = ['triggers', key] as const;

  if (!/^\/hooks\/[a-z0-9][a-z0-9/_-]{1,127}$/.test(trigger.path)) {
    issues.push(
      semanticIssue(
        'trigger.path 必须以 /hooks/ 开头，只允许小写字母、数字、/、_、-',
        [...base, 'path'],
        doc,
        sourceYaml,
      ),
    );
  }
  if (seenPaths.has(trigger.path)) {
    issues.push(semanticIssue('同一 manifest 内 trigger.path 重复', [...base, 'path'], doc, sourceYaml));
  }
  seenPaths.add(trigger.path);
  if (await deps.triggerPathTaken(trigger.path, manifest.id)) {
    issues.push(
      semanticIssue('trigger.path 已被其他连接器占用', [...base, 'path'], doc, sourceYaml),
    );
  }

  const secret = trigger.secret ?? (manifest.auth && manifest.auth.kind !== 'none' ? manifest.auth.secret : undefined);
  if (secret === undefined) {
    issues.push(
      semanticIssue(
        'trigger 必须显式声明 secret（没有可继承的 auth.secret）',
        [...base, 'secret'],
        doc,
        sourceYaml,
      ),
    );
  } else if (trigger.secret !== undefined) {
    await checkSecret(trigger.secret, [...base, 'secret'], deps, doc, sourceYaml, issues);
  }

  if (trigger.window !== undefined) {
    const minutes = parseDurationMinutes(trigger.window);
    if (minutes === null || minutes < 1 || minutes > 15) {
      issues.push(
        semanticIssue('trigger.window 必须在 1m–15m 之间', [...base, 'window'], doc, sourceYaml),
      );
    }
  }

  if (!hasRequiredEventId(trigger.input)) {
    issues.push(
      semanticIssue(
        'trigger.input 必须声明必填的 eventId（type: string）',
        [...base, 'input'],
        doc,
        sourceYaml,
      ),
    );
  }
}

async function checkSecret(
  name: string,
  path: (string | number)[],
  deps: ValidatorDeps,
  doc: Document,
  sourceYaml: string,
  issues: ConnectorIssue[],
): Promise<void> {
  if (!(await deps.secretExists(name))) {
    issues.push({
      severity: 'error',
      code: 'CF-4103',
      path: formatPath(path),
      line: lineForPath(doc, sourceYaml, path),
      message: `引用的密钥不存在：${name}`,
    });
  }
}

async function expectedVersionFor(raw: unknown, deps: ValidatorDeps): Promise<number> {
  if (!isPlainObject(raw) || typeof raw.id !== 'string') return 1;
  const max = await deps.getMaxVersion(raw.id);
  return (max ?? 0) + 1;
}

function failure(issues: ConnectorIssue[], expectedVersion: number, sourceYaml: string): ConnectorValidationResult {
  return {
    valid: false,
    expectedVersion,
    issues,
    manifest: null,
    sourceYaml,
  };
}

function parseIssue(message: string, line: number | undefined, code: ConnectorIssueCode): ConnectorIssue {
  return { severity: 'error', code, path: '', line, message };
}

function semanticIssue(
  message: string,
  path: (string | number)[],
  doc: Document,
  sourceYaml: string,
): ConnectorIssue {
  return {
    severity: 'error',
    code: 'CF-4102',
    path: formatPath(path),
    line: lineForPath(doc, sourceYaml, path),
    message,
  };
}

function warning(
  code: string,
  message: string,
  path: (string | number)[],
  doc: Document,
  sourceYaml: string,
): ConnectorIssue {
  return {
    severity: 'warning',
    code,
    path: formatPath(path),
    line: lineForPath(doc, sourceYaml, path),
    message,
  };
}

function lineForPath(doc: Document, sourceYaml: string, path: readonly (string | number)[]): number | undefined {
  if (path.length === 0) return undefined;
  try {
    const node = doc.getIn(path, true) as { range?: [number, number, number] } | undefined;
    const offset = node?.range?.[0];
    if (offset === undefined) return undefined;
    return sourceYaml.slice(0, offset).split('\n').length;
  } catch {
    return undefined;
  }
}

function formatPath(path: readonly (string | number)[]): string {
  let result = '';
  for (const part of path) {
    if (typeof part === 'number') result += `[${part}]`;
    else result += result === '' ? part : `.${part}`;
  }
  return result;
}

function normalizeYaml(value: string): string {
  return value.replace(/\r\n?/g, '\n');
}

function parseDurationSeconds(value: string): number | null {
  const match = /^([1-9]\d*)(s|m)$/.exec(value);
  if (!match) return null;
  const amount = Number(match[1]);
  return match[2] === 'm' ? amount * 60 : amount;
}

function parseDurationMinutes(value: string): number | null {
  const match = /^([1-9]\d*)m$/.exec(value);
  if (!match) return null;
  return Number(match[1]);
}

interface ParsedEgress {
  scheme: 'http' | 'https';
  host: string;
  port: number;
}

function parseEgressEntry(value: string): ParsedEgress | null {
  const text = value.trim();
  let scheme: 'http' | 'https' = 'https';
  let hostPort = text;

  if (/^https?:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    scheme = url.protocol === 'http:' ? 'http' : 'https';
    hostPort = url.host;
  } else if (text.includes(':') || text.includes('/') || text.includes('@')) {
    // 不接受裸 host:port、路径或 userinfo；端口必须带 scheme。
    return null;
  }

  const host = hostPort.toLowerCase();
  if (host === '' || host.includes('*') || host.includes('/') || host.includes('@')) return null;
  if (isIP(host) !== 0) return null;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return null;
  if (!host.includes('.')) return null;

  return { scheme, host, port: scheme === 'http' ? 80 : 443 };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function schemaProperties(schema: unknown): Record<string, Record<string, unknown>> {
  if (!isPlainObject(schema) || !isPlainObject(schema.properties)) return {};
  return schema.properties as Record<string, Record<string, unknown>>;
}

function schemaRequired(schema: unknown): string[] {
  if (!isPlainObject(schema) || !Array.isArray(schema.required)) return [];
  return schema.required.filter((item): item is string => typeof item === 'string');
}

function hasRequiredEventId(schema: unknown): boolean {
  if (!isPlainObject(schema) || schema.type !== 'object') return false;
  if (!schemaRequired(schema).includes('eventId')) return false;
  const eventId = schemaProperties(schema).eventId;
  return eventId !== undefined && eventId.type === 'string';
}
