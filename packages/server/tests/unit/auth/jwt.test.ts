import { Buffer } from 'node:buffer';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  options: {
    issuer?: string;
    audience?: string;
    expiresIn?: number | string | null;
    notBefore?: number | string | null;
  } = {},
): Promise<string> {
  const jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'test-kid' })
    .setIssuer(options.issuer ?? 'https://issuer.example')
    .setAudience(options.audience ?? 'clubflow')
    .setSubject('20240001')
    .setIssuedAt();
  if (options.notBefore !== null) jwt.setNotBefore(options.notBefore ?? '0s');
  if (options.expiresIn !== null) jwt.setExpirationTime(options.expiresIn ?? '5m');
  return jwt.sign(privateKey);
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
  if (statusCode === 401) expect((error as AppError).code).toBe('CF-4010');
}

describe('JWT 验签', () => {
  beforeEach(() => {
    // 只固定 Date；签名与验签仍使用真实异步加密。
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const nowSeconds = () => Math.floor(Date.now() / 1000);

  describe.each([
    { label: '用户', claims: baseClaims },
    { label: '合成 service', claims: { usage: 'access', scope: 'flow.invoke' } },
  ])('$label 时间声明必填', ({ claims }) => {
    it('缺失 exp 返回统一 401', async () => {
      await expectReject(verifier(await sign(claims, { expiresIn: null })), 401);
    });

    it('缺失 nbf 返回统一 401', async () => {
      await expectReject(verifier(await sign(claims, { notBefore: null })), 401);
    });
  });

  it.each([
    { label: 'exp 在容差内', expiresOffset: -59, nbfOffset: -300 },
    { label: 'nbf 恰好在容差边界', expiresOffset: 300, nbfOffset: 60 },
  ])('接受 $label 的时间窗', async ({ expiresOffset, nbfOffset }) => {
    await expect(verifier(await sign(baseClaims, {
      expiresIn: nowSeconds() + expiresOffset,
      notBefore: nowSeconds() + nbfOffset,
    }))).resolves.toMatchObject({ role: 'admin' });
  });

  it('nbf 超出默认 60 秒容差一秒时拒绝', async () => {
    await expectReject(verifier(await sign(baseClaims, { notBefore: nowSeconds() + 61 })), 401);
  });

  it.each([
    { label: 'exp 已过期', expiresOffset: -1, nbfOffset: -300 },
    { label: 'nbf 尚未生效', expiresOffset: 300, nbfOffset: 1 },
  ])('显式零容差时拒绝 $label', async ({ expiresOffset, nbfOffset }) => {
    const strictVerifier = createTokenVerifier({
      issuer: 'https://issuer.example',
      audience: 'clubflow',
      jwks: { keys: [publicJwk] },
      clockToleranceSeconds: 0,
    });
    await expectReject(strictVerifier(await sign(baseClaims, {
      expiresIn: nowSeconds() + expiresOffset,
      notBefore: nowSeconds() + nbfOffset,
    })), 401);
  });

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
        nbf: Math.floor(Date.now() / 1000),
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
      .setNotBefore('0s')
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
