import type { FastifyInstance } from 'fastify';
import { forbidden, unauthorized } from '../../http/errors.js';
import type { EngineRole, Identity } from './roles.js';
import type { TokenVerifier } from './jwt.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: Identity;
  }

  interface FastifyContextConfig {
    /** 显式声明公开路由；未声明的路由默认要求登录。 */
    public?: boolean;
    /** 允许的角色；不写表示任意已准入身份。 */
    roles?: EngineRole[];
  }
}

export interface AuthPluginOptions {
  verifyToken: TokenVerifier;
}

/**
 * 默认拒绝的鉴权钩子。
 *
 * 公开路由必须显式写 `config: { public: true }`（health/ready/hooks）；
 * 其余路由没有 Authorization 一律 401；声明 roles 的再做 403 判断。
 */
export async function authPlugin(app: FastifyInstance, options: AuthPluginOptions): Promise<void> {
  app.decorateRequest('auth', undefined);

  app.addHook('preHandler', async (request) => {
    const config = request.routeOptions.config as { public?: boolean; roles?: EngineRole[] };
    if (config.public === true) return;

    const header = request.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) throw unauthorized();

    const token = header.slice('Bearer '.length).trim();
    if (!token) throw unauthorized();

    const identity = await options.verifyToken(token);
    request.auth = identity;

    if (config.roles && config.roles.length > 0 && !config.roles.includes(identity.role)) {
      throw forbidden();
    }
  });
}

export function requireIdentity(identity: Identity | undefined): Identity {
  if (!identity) throw unauthorized();
  return identity;
}
