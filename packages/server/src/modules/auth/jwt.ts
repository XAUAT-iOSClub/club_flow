import {
  createLocalJWKSet,
  createRemoteJWKSet,
  jwtVerify,
  type JSONWebKeySet,
  type JWTVerifyGetKey,
  type JWTPayload,
} from 'jose';
import { unauthorized } from '../../http/errors.js';
import { identityFromClaims, type Identity } from './roles.js';

export type TokenVerifier = (token: string) => Promise<Identity>;

export interface TokenVerifierOptions {
  issuer: string;
  audience: string;
  /** 生产：JWKS 端点；与 jwks 二选一。 */
  jwksUrl?: string;
  /** 测试：本地 JWKS，避免起 HTTP 服务。 */
  jwks?: JSONWebKeySet;
  clockToleranceSeconds?: number;
}

export function createTokenVerifier(options: TokenVerifierOptions): TokenVerifier {
  if (options.jwks === undefined && options.jwksUrl === undefined) {
    throw new Error('createTokenVerifier 需要 jwks 或 jwksUrl');
  }

  const keySet: JWTVerifyGetKey =
    options.jwks !== undefined
      ? createLocalJWKSet(options.jwks)
      : createRemoteJWKSet(new URL(options.jwksUrl as string), {
          cacheMaxAge: 10 * 60 * 1000,
          cooldownDuration: 30 * 1000,
          timeoutDuration: 3 * 1000,
        });

  return async (token: string): Promise<Identity> => {
    let payload: JWTPayload;
    try {
      const result = await jwtVerify(token, keySet, {
        algorithms: ['RS256'],
        issuer: options.issuer,
        audience: options.audience,
        requiredClaims: ['exp', 'nbf'],
        clockTolerance: options.clockToleranceSeconds ?? 60,
      });
      payload = result.payload;
    } catch {
      // 不向调用方区分「签名错 / 过期 / 算法不支持」，统一 401。
      throw unauthorized();
    }

    if (payload.usage !== 'access') {
      throw unauthorized('token 场景不是 access');
    }

    return identityFromClaims(payload as Record<string, unknown>);
  };
}
