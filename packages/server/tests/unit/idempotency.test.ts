import { describe, expect, it } from 'vitest';
import { IdempotencyStatus } from '../../src/generated/prisma/client.js';
import type { Db } from '../../src/infra/db.js';
import { AppError } from '../../src/http/errors.js';
import { withIdempotency } from '../../src/modules/idempotency.js';

interface Row {
  scope: string;
  key: string;
  requestHash: string;
  status: IdempotencyStatus;
  response: unknown;
  exp: Date;
}

function fakeDb(): { db: Db; rows: Map<string, Row> } {
  const rows = new Map<string, Row>();
  const idOf = (where: { scope_key: { scope: string; key: string } }): string =>
    `${where.scope_key.scope}:${where.scope_key.key}`;

  const db = {
    idempotencyKey: {
      findUnique: async ({ where }: { where: { scope_key: { scope: string; key: string } } }) =>
        rows.get(idOf(where)) ?? null,
      create: async ({ data }: { data: Row }) => {
        const id = `${data.scope}:${data.key}`;
        const row = { ...data };
        rows.set(id, row);
        return row;
      },
      update: async ({
        where,
        data,
      }: {
        where: { scope_key: { scope: string; key: string } };
        data: Partial<Row>;
      }) => {
        const id = idOf(where);
        const row = rows.get(id);
        if (!row) throw new Error('not found');
        Object.assign(row, data);
        return row;
      },
      delete: async ({ where }: { where: { scope_key: { scope: string; key: string } } }) => {
        rows.delete(idOf(where));
      },
    },
  } as unknown as Db;

  return { db, rows };
}

const input = { scope: 'user:1', key: 'key-hash', requestHash: 'body-hash' };

describe('写接口幂等', () => {
  it('同键同 body 返回首次响应，不重复执行', async () => {
    const { db } = fakeDb();
    let calls = 0;
    const first = await withIdempotency(db, input, async () => {
      calls += 1;
      return { id: 'demo', version: 1 };
    });
    const second = await withIdempotency(db, input, async () => {
      calls += 1;
      return { id: 'demo', version: 2 };
    });

    expect(first).toEqual({ id: 'demo', version: 1 });
    expect(second).toEqual({ id: 'demo', version: 1 });
    expect(calls).toBe(1);
  });

  it('同键不同 body → CF-4090', async () => {
    const { db } = fakeDb();
    await withIdempotency(db, input, async () => ({ ok: true }));

    let error: unknown;
    try {
      await withIdempotency(db, { ...input, requestHash: 'other' }, async () => ({ ok: true }));
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('CF-4090');
  });

  it('同键仍在处理中 → CF-4090', async () => {
    const { db, rows } = fakeDb();
    rows.set('user:1:key-hash', {
      ...input,
      status: IdempotencyStatus.IN_FLIGHT,
      response: null,
      exp: new Date(Date.now() + 1000),
    });

    let error: unknown;
    try {
      await withIdempotency(db, input, async () => ({ ok: true }));
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('CF-4090');
  });

  it('执行失败时删除占位，允许重试', async () => {
    const { db, rows } = fakeDb();
    await expect(
      withIdempotency(db, input, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(rows.size).toBe(0);
    const result = await withIdempotency(db, input, async () => ({ ok: true }));
    expect(result).toEqual({ ok: true });
  });
});
