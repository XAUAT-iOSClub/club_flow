import { Buffer } from 'node:buffer';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/http/errors.js';
import { createTokenVerifier } from '../../../src/modules/auth/jwt.js';
import { ROLE_CLAIM } from '../../../src/modules/auth/roles.js';

const { publicKey, privateKey } = await generateKeyPair('RS256');
const publicJwk = await exportJWK(publicKey);
publicJwk.kid = 'test-kid';
publicJwk.alg = 'RS256';
publicJwk.use = 'sig';

const verifier = createTokenVerifier({
  issuer: 'https://issuer.example',
  audience: 'clubflow',
  jwks: { keys: [publicJwk] },
});

const baseClaims = {
  usage: 'access',
  unique_name: '张三',
  [ROLE_CLAIM]: 'Minister',
};

async function sign(
  claims: Record<string, unknown> = baseClaims,
  options: { issuer?: string; audience?: string; expiresIn?: number | string } = {},
): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'test-kid' })
    .setIssuer(options.issuer ?? 'https://issuer.example')
    .setAudience(options.audience ?? 'clubflow')
    .setSubject('20240001')
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '5m')
    .sign(privateKey);
}

async function expectReject(promise: Promise<unknown>, statusCode: number): Promise<void> {
  let error: unknown;
  try {
    await promise;
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).statusCode).toBe(statusCode);
}

describe('JWT 验签', () => {
  it('接受有效 RS256 token 并映射 admin', async () => {
    const identity = await verifier(await sign());
    expect(identity.sub).toBe('20240001');
    expect(identity.name).toBe('张三');
    expect(identity.role).toBe('admin');
  });

  it('拒绝错误 issuer', async () => {
    await expectReject(verifier(await sign(baseClaims, { issuer: 'https://other' })), 401);
  });

  it('拒绝错误 audience', async () => {
    await expectReject(verifier(await sign(baseClaims, { audience: 'other' })), 401);
  });

  it('拒绝过期 token', async () => {
    const expired = await sign(baseClaims, { expiresIn: Math.floor(Date.now() / 1000) - 60 });
    await expectReject(verifier(expired), 401);
  });

  it('拒绝未来 nbf', async () => {
    const future = await new SignJWT(baseClaims)
      .setProtectedHeader({ alg: 'RS256', kid: 'test-kid' })
      .setIssuer('https://issuer.example')
      .setAudience('clubflow')
      .setSubject('20240001')
      .setIssuedAt()
      .setNotBefore(Math.floor(Date.now() / 1000) + 300)
      .setExpirationTime('10m')
      .sign(privateKey);
    await expectReject(verifier(future), 401);
  });

  it('拒绝 usage 不是 access 的 token', async () => {
    await expectReject(verifier(await sign({ ...baseClaims, usage: 'refresh' })), 401);
  });

  it('拒绝 alg=none', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        ...baseClaims,
        sub: '20240001',
        iss: 'https://issuer.example',
        aud: 'clubflow',
        exp: Math.floor(Date.now() / 1000) + 300,
      }),
    ).toString('base64url');
    await expectReject(verifier(`${header}.${payload}.`), 401);
  });

  it('拒绝 HS256（算法白名单）', async () => {
    const hsToken = await new SignJWT(baseClaims)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('https://issuer.example')
      .setAudience('clubflow')
      .setSubject('20240001')
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('secret'));
    await expectReject(verifier(hsToken), 401);
  });

  it('Member 签名有效但无准入权限 → 403', async () => {
    await expectReject(verifier(await sign({ ...baseClaims, [ROLE_CLAIM]: 'Member' })), 403);
  });

  it('service token（scope=flow.invoke）映射 service', async () => {
    const serviceToken = await sign({ usage: 'access', scope: 'flow.invoke' });
    const identity = await verifier(serviceToken);
    expect(identity.role).toBe('service');
    expect(identity.tokenType).toBe('service');
  });
});
