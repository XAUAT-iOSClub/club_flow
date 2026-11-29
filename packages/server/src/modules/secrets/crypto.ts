import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { MasterKeys } from '../../config.js';

const ALGORITHM = 'aes-256-gcm';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface EncryptedSecret {
  cipher: Buffer;
  nonce: Buffer;
  keyVersion: number;
}

export interface EncryptedRow {
  name: string;
  cipher: Buffer;
  nonce: Buffer;
  keyVersion: number;
}

/**
 * AES-256-GCM 加密。cipher 字段存「密文 + 16 字节认证标签」，
 * AAD 绑定 name|keyVersion，避免把密文搬到别的密钥名/版本下复用。
 */
export function encryptSecret(
  keys: MasterKeys,
  name: string,
  value: string,
  keyVersion: number,
): EncryptedSecret {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, keys.current.key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(`${name}|${keyVersion}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    cipher: Buffer.concat([encrypted, tag]),
    nonce,
    keyVersion,
  };
}

/**
 * 解密。轮换后 keyVersion 会递增，但主密钥可能没换，所以按「当前 → 上一代」
 * 依次尝试；AAD 始终使用行内 keyVersion。
 */
export function decryptSecret(keys: MasterKeys, row: EncryptedRow): string {
  const attempts = [keys.current, keys.previous].filter(
    (item): item is NonNullable<typeof item> => item !== undefined,
  );
  for (const masterKey of attempts) {
    try {
      return decryptWithKey(masterKey.key, row);
    } catch {
      // 继续尝试上一代主密钥
    }
  }
  throw new Error(`无法解密密钥 ${row.name}（key_version=${row.keyVersion}）`);
}

function decryptWithKey(key: Buffer, row: EncryptedRow): string {
  if (row.cipher.length <= TAG_BYTES) throw new Error('密文长度非法');
  const encrypted = row.cipher.subarray(0, row.cipher.length - TAG_BYTES);
  const tag = row.cipher.subarray(row.cipher.length - TAG_BYTES);
  const decipher = createDecipheriv(ALGORITHM, key, row.nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(`${row.name}|${row.keyVersion}`, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}
