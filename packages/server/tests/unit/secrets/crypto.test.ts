import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import type { MasterKeys } from '../../../src/config.js';
import { decryptSecret, encryptSecret } from '../../../src/modules/secrets/crypto.js';

const keys: MasterKeys = {
  current: { version: 1, key: Buffer.alloc(32, 1) },
};

describe('密钥加解密', () => {
  it('AES-256-GCM 往返一致', () => {
    const encrypted = encryptSecret(keys, 'DEMO_TOKEN', 'super-secret', 1);
    expect(encrypted.cipher.toString('utf8')).not.toContain('super-secret');
    expect(decryptSecret(keys, {
      name: 'DEMO_TOKEN',
      cipher: encrypted.cipher,
      nonce: encrypted.nonce,
      keyVersion: encrypted.keyVersion,
    })).toBe('super-secret');
  });

  it('换错主密钥无法解密', () => {
    const encrypted = encryptSecret(keys, 'DEMO_TOKEN', 'super-secret', 1);
    expect(() =>
      decryptSecret(
        { current: { version: 1, key: Buffer.alloc(32, 2) } },
        {
          name: 'DEMO_TOKEN',
          cipher: encrypted.cipher,
          nonce: encrypted.nonce,
          keyVersion: encrypted.keyVersion,
        },
      ),
    ).toThrow();
  });

  it('篡改密文无法通过认证', () => {
    const encrypted = encryptSecret(keys, 'DEMO_TOKEN', 'super-secret', 1);
    const tampered = Buffer.from(encrypted.cipher);
    tampered[0] = (tampered[0] ?? 0) ^ 0xff;
    expect(() =>
      decryptSecret(keys, {
        name: 'DEMO_TOKEN',
        cipher: tampered,
        nonce: encrypted.nonce,
        keyVersion: encrypted.keyVersion,
      }),
    ).toThrow();
  });

  it('AAD 绑定名称，换名称无法解密', () => {
    const encrypted = encryptSecret(keys, 'DEMO_TOKEN', 'super-secret', 1);
    expect(() =>
      decryptSecret(keys, {
        name: 'OTHER_TOKEN',
        cipher: encrypted.cipher,
        nonce: encrypted.nonce,
        keyVersion: encrypted.keyVersion,
      }),
    ).toThrow();
  });

  it('轮换后 keyVersion 递增，仍用当前主密钥解密', () => {
    const encrypted = encryptSecret(keys, 'DEMO_TOKEN', 'rotated-secret', 2);
    expect(
      decryptSecret(keys, {
        name: 'DEMO_TOKEN',
        cipher: encrypted.cipher,
        nonce: encrypted.nonce,
        keyVersion: 2,
      }),
    ).toBe('rotated-secret');
  });
});
