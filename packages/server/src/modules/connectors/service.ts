import type { ConnectorManifest } from '@clubflow/schema';
import type { Prisma } from '../../generated/prisma/client.js';
import { prisma, withTransaction, type Db } from '../../infra/db.js';
import { AppError, conflict, notFound, unprocessable, type ErrorCode } from '../../http/errors.js';
import { writeAuditLog } from '../audit/audit-log.js';
import { hashValue, withIdempotency } from '../idempotency.js';
import {
  ConnectorVersionInUseError,
  ConnectorVersionNotFoundError,
  deleteConnectorVersion,
  listConnectorVersionReferences,
} from './delete-connector-version.js';
import { API_TEMPLATE_YAML, QQ_TEMPLATE_YAML } from './templates.js';
import type {
  Actor,
  ConnectorDetail,
  ConnectorReference,
  ConnectorSummary,
  ConnectorValidationResult,
  ConnectorVersionView,
  TemplateInfo,
} from './types.js';
import { validateConnectorYaml } from './validator.js';

export interface ConnectorApi {
  validate(yaml: string): Promise<ConnectorValidationResult>;
  register(yaml: string, actor: Actor, idempotencyKey: string): Promise<ConnectorVersionView>;
  list(): Promise<ConnectorSummary[]>;
  get(id: string): Promise<ConnectorDetail>;
  getVersion(id: string, version: number): Promise<ConnectorVersionView>;
  references(id: string, version: number): Promise<ConnectorReference[]>;
  deleteVersion(id: string, version: number, actor: Actor): Promise<void>;
  templates(): Promise<TemplateInfo[]>;
}

export function createConnectorService(): ConnectorApi {
  return {
    validate: (yaml) => withTransaction((tx) => validateConnectorYaml(yaml, depsFor(tx))),
    register: (yaml, actor, idempotencyKey) => registerConnector(yaml, actor, idempotencyKey),
    list: listConnectors,
    get: getConnector,
    getVersion: getConnectorVersion,
    references: listReferences,
    deleteVersion: removeConnectorVersion,
    templates: async () => [
      {
        id: 'api',
        title: '社团官网业务接口',
        description: '读取策划案、创建活动、退回策划案；bearer + WEBAPI_TOKEN',
        yaml: API_TEMPLATE_YAML,
      },
      {
        id: 'qq',
        title: 'QQ 机器人（AstrBot）',
        description: '发送文本消息并接收 HMAC 事件；bearer + QQ_BOT_TOKEN',
        yaml: QQ_TEMPLATE_YAML,
      },
    ],
  };
}

async function registerConnector(
  yaml: string,
  actor: Actor,
  idempotencyKey: string,
): Promise<ConnectorVersionView> {
  try {
    return await withTransaction(async (tx) =>
      withIdempotency(
        tx,
        {
          scope: `user:${actor.id ?? 'anonymous'}`,
          key: hashValue(idempotencyKey),
          requestHash: hashValue(yaml),
        },
        async () => {
          const result = await validateConnectorYaml(yaml, depsFor(tx));
          if (!result.valid || result.manifest === null) {
            throw validationError(result);
          }
          if (result.manifest.version !== result.expectedVersion) {
            throw conflict('CF-4106', `版本号必须为 ${result.expectedVersion}`, {
              expectedVersion: result.expectedVersion,
            });
          }

          const created = await tx.connector.create({
            data: {
              id: result.manifest.id,
              version: result.manifest.version,
              kind: result.manifest.kind,
              manifest: result.manifest as unknown as object,
              sourceYaml: result.sourceYaml,
              createdBy: actor.id,
            },
          });

          await writeAuditLog(tx, {
            actorId: actor.id,
            actorName: actor.name,
            action: 'connector.register',
            targetType: 'connector',
            targetId: `${created.id}@${created.version}`,
            after: {
              id: created.id,
              version: created.version,
              title: result.manifest.title,
              actionKeys: Object.keys(result.manifest.actions ?? {}),
              triggerKeys: Object.keys(result.manifest.triggers ?? {}),
            },
            ip: actor.ip ?? null,
          });

          return toView(created);
        },
      ),
    );
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (isUniqueViolation(error)) {
      throw conflict('CF-4106', '连接器版本已存在', {});
    }
    throw error;
  }
}

async function listConnectors(): Promise<ConnectorSummary[]> {
  const rows = await prisma.connector.findMany({
    orderBy: [{ id: 'asc' }, { version: 'desc' }],
  });

  const latest = new Map<string, (typeof rows)[number]>();
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!latest.has(row.id)) latest.set(row.id, row);
    counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  }

  return [...latest.values()].map((row) => {
    const manifest = row.manifest as unknown as ConnectorManifest;
    return {
      id: row.id,
      title: manifest.title,
      latestVersion: row.version,
      versionCount: counts.get(row.id) ?? 1,
      actionKeys: Object.keys(manifest.actions ?? {}),
      triggerKeys: Object.keys(manifest.triggers ?? {}),
      updatedAt: row.createdAt.toISOString(),
    };
  });
}

async function getConnector(id: string): Promise<ConnectorDetail> {
  const rows = await prisma.connector.findMany({
    where: { id },
    orderBy: { version: 'desc' },
  });
  const latest = rows[0];
  if (latest === undefined) throw notFound(`连接器不存在：${id}`);
  const manifest = latest.manifest as unknown as ConnectorManifest;
  const references = await listConnectorVersionReferences(id, latest.version);

  return {
    id,
    title: manifest.title,
    versions: rows.map((row) => row.version),
    referenceCount: references.length,
    latest: toView(latest),
  };
}

async function getConnectorVersion(id: string, version: number): Promise<ConnectorVersionView> {
  const row = await prisma.connector.findUnique({ where: { id_version: { id, version } } });
  if (row === null) throw notFound(`连接器版本不存在：${id}@${version}`);
  return toView(row);
}

async function listReferences(id: string, version: number): Promise<ConnectorReference[]> {
  try {
    return await listConnectorVersionReferences(id, version);
  } catch (error) {
    if (error instanceof ConnectorVersionNotFoundError) {
      throw notFound(`连接器版本不存在：${id}@${version}`);
    }
    throw error;
  }
}

async function removeConnectorVersion(id: string, version: number, actor: Actor): Promise<void> {
  let references: ConnectorReference[] = [];
  try {
    references = await listConnectorVersionReferences(id, version);
    await deleteConnectorVersion(id, version);
  } catch (error) {
    if (error instanceof ConnectorVersionNotFoundError) {
      throw notFound(`连接器版本不存在：${id}@${version}`);
    }
    if (error instanceof ConnectorVersionInUseError) {
      throw conflict('CF-4105', '连接器版本仍被冻结工作流引用，无法删除', {
        connectorId: id,
        version,
        references: error.references,
      });
    }
    throw error;
  }

  await prisma.$transaction((tx) =>
    writeAuditLog(tx, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'connector.delete_version',
      targetType: 'connector',
      targetId: `${id}@${version}`,
      before: { id, version, references } as unknown as Prisma.InputJsonValue,
      ip: actor.ip ?? null,
    }),
  );
}

function depsFor(db: Db) {
  return {
    secretExists: async (name: string): Promise<boolean> => {
      const row = await db.secret.findUnique({ where: { name }, select: { name: true } });
      return row !== null;
    },
    triggerPathTaken: async (path: string, connectorId: string): Promise<boolean> => {
      const rows = await db.connector.findMany({
        where: { id: { not: connectorId } },
        select: { manifest: true },
      });
      return rows.some((row) => {
        const manifest = row.manifest as unknown as ConnectorManifest;
        return Object.values(manifest.triggers ?? {}).some((trigger) => trigger.path === path);
      });
    },
    getMaxVersion: async (connectorId: string): Promise<number | null> => {
      const row = await db.connector.findFirst({
        where: { id: connectorId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      return row?.version ?? null;
    },
  };
}

function toView(row: {
  id: string;
  version: number;
  kind: string;
  manifest: unknown;
  sourceYaml: string;
  createdBy: string | null;
  createdAt: Date;
}): ConnectorVersionView {
  const manifest = row.manifest as ConnectorManifest;
  return {
    id: row.id,
    version: row.version,
    kind: row.kind,
    manifest,
    sourceYaml: row.sourceYaml,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    actionKeys: Object.keys(manifest.actions ?? {}),
    triggerKeys: Object.keys(manifest.triggers ?? {}),
  };
}

function validationError(result: ConnectorValidationResult): AppError {
  const first = result.issues.find((issue) => issue.severity === 'error');
  const code: ErrorCode =
    first?.code === 'CF-4101' || first?.code === 'CF-4103' || first?.code === 'CF-4106'
      ? (first.code as ErrorCode)
      : 'CF-4102';
  return unprocessable(code, '连接器 manifest 校验失败', {
    issues: result.issues,
    expectedVersion: result.expectedVersion,
  });
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}
