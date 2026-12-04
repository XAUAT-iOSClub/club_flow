import { createHash } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client.js';
import { IdempotencyStatus } from '../generated/prisma/client.js';
import type { Db } from '../infra/db.js';
import { conflict } from '../http/errors.js';

const TTL_MS = 24 * 60 * 60 * 1000;

export interface IdempotencyInput {
  scope: string;
  key: string;
  requestHash: string;
}

export function hashValue(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * 写接口幂等：作用域 = 操作者，键 = sha256(Idempotency-Key)，24 小时。
 * 同键同 body 返回首次响应；同键不同 body 或请求仍在处理中返回 409。
 *
 * fn 抛错时会删除本次新建的 IN_FLIGHT 记录，避免失败请求占住幂等键。
 */
export async function withIdempotency<T extends object>(
  db: Db,
  input: IdempotencyInput,
  fn: () => Promise<T>,
): Promise<T> {
  const where = { scope_key: { scope: input.scope, key: input.key } };
  const existing = await db.idempotencyKey.findUnique({ where });

  if (existing !== null && existing.exp.getTime() > Date.now()) {
    return replayOrConflict<T>(existing, input.requestHash);
  }
  if (existing !== null) {
    // 过期记录不再复用；删除后按首次请求处理。
    await db.idempotencyKey.delete({ where });
  }

  try {
    await db.idempotencyKey.create({
      data: {
        scope: input.scope,
        key: input.key,
        requestHash: input.requestHash,
        status: IdempotencyStatus.IN_FLIGHT,
        exp: new Date(Date.now() + TTL_MS),
      },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const raced = await db.idempotencyKey.findUnique({ where });
    if (raced === null) throw error;
    return replayOrConflict<T>(raced, input.requestHash);
  }

  try {
    const result = await fn();
    await db.idempotencyKey.update({
      where,
      data: {
        status: IdempotencyStatus.COMPLETED,
        response: result as unknown as Prisma.InputJsonValue,
      },
    });
    return result;
  } catch (error) {
    await db.idempotencyKey.delete({ where }).catch(() => undefined);
    throw error;
  }
}

function replayOrConflict<T extends object>(
  row: {
    requestHash: string;
    status: IdempotencyStatus;
    response: Prisma.JsonValue | null;
  },
  requestHash: string,
): T {
  if (row.requestHash !== requestHash) {
    throw conflict('CF-4090', '同一 Idempotency-Key 的请求体不一致');
  }
  if (row.status === IdempotencyStatus.COMPLETED && row.response !== null) {
    return row.response as T;
  }
  throw conflict('CF-4090', '同一 Idempotency-Key 的请求仍在处理中');
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}
