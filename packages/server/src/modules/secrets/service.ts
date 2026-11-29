import { SECRET_NAME_PATTERN } from '@clubflow/schema';
import type { MasterKeys } from '../../config.js';
import { prisma, withTransaction } from '../../infra/db.js';
import { AppError, badRequest, unprocessable } from '../../http/errors.js';
import { writeAuditLog } from '../audit/audit-log.js';
import { hashValue, withIdempotency } from '../idempotency.js';
import { encryptSecret } from './crypto.js';
import type { Actor } from '../connectors/types.js';

export interface SecretView {
  name: string;
  keyVersion: number;
  createdBy: string | null;
  updatedAt: string;
}

export interface WriteSecretInput {
  name: string;
  value: string;
  confirmName?: string;
  idempotencyKey: string;
  actor: Actor;
}

export interface SecretApi {
  list(): Promise<SecretView[]>;
  write(input: WriteSecretInput): Promise<SecretView>;
}

export function createSecretService(masterKeys: MasterKeys): SecretApi {
  return {
    list: async () => {
      const rows = await prisma.secret.findMany({
        orderBy: { name: 'asc' },
        select: { name: true, keyVersion: true, createdBy: true, updatedAt: true },
      });
      return rows.map((row) => ({
        name: row.name,
        keyVersion: row.keyVersion,
        createdBy: row.createdBy,
        updatedAt: row.updatedAt.toISOString(),
      }));
    },

    write: async (input) => {
      try {
        return await withTransaction(async (tx) =>
          withIdempotency(
            tx,
            {
              scope: `user:${input.actor.id ?? 'anonymous'}`,
              key: hashValue(input.idempotencyKey),
              requestHash: hashValue(
                JSON.stringify({
                  name: input.name,
                  value: input.value,
                  confirmName: input.confirmName ?? null,
                }),
              ),
            },
            async () => {
              validateSecretInput(input);

              const existing = await tx.secret.findUnique({ where: { name: input.name } });
              const keyVersion = existing === null ? 1 : existing.keyVersion + 1;
              const encrypted = encryptSecret(masterKeys, input.name, input.value, keyVersion);

              if (existing !== null && input.confirmName !== input.name) {
                throw badRequest('轮换密钥必须输入与服务端一致的密钥名', {
                  field: 'confirmName',
                });
              }

              const saved =
                existing === null
                  ? await tx.secret.create({
                      data: {
                        name: input.name,
                        cipher: encrypted.cipher as unknown as Uint8Array<ArrayBuffer>,
                        nonce: encrypted.nonce as unknown as Uint8Array<ArrayBuffer>,
                        keyVersion: encrypted.keyVersion,
                        createdBy: input.actor.id,
                      },
                    })
                  : await tx.secret.update({
                      where: { name: input.name },
                      data: {
                        cipher: encrypted.cipher as unknown as Uint8Array<ArrayBuffer>,
                        nonce: encrypted.nonce as unknown as Uint8Array<ArrayBuffer>,
                        keyVersion: encrypted.keyVersion,
                        createdBy: input.actor.id,
                      },
                    });

              await writeAuditLog(tx, {
                actorId: input.actor.id,
                actorName: input.actor.name,
                action: existing === null ? 'secret.write' : 'secret.rotate',
                targetType: 'secret',
                targetId: input.name,
                ...(existing === null
                  ? { after: { name: input.name, keyVersion: saved.keyVersion } }
                  : {
                      before: { name: input.name, keyVersion: existing.keyVersion },
                      after: { name: input.name, keyVersion: saved.keyVersion },
                    }),
                ip: input.actor.ip ?? null,
              });

              return {
                name: saved.name,
                keyVersion: saved.keyVersion,
                createdBy: saved.createdBy,
                updatedAt: saved.updatedAt.toISOString(),
              };
            },
          ),
        );
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw error;
      }
    },
  };
}

function validateSecretInput(input: WriteSecretInput): void {
  if (!SECRET_NAME_PATTERN.test(input.name)) {
    throw unprocessable('CF-4001', '密钥名必须匹配 ^[A-Z][A-Z0-9_]{2,63}$');
  }
  const bytes = Buffer.byteLength(input.value, 'utf8');
  if (bytes < 1 || bytes > 64 * 1024) {
    throw unprocessable('CF-4001', '密钥值长度必须在 1 B–64 KB 之间');
  }
}
