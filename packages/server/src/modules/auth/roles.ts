import { forbidden, unauthorized } from '../../http/errors.js';

/** 官网 JWT 的角色 claim 使用 WS-Identity 长 URI，不能按短名 role 读取。 */
export const ROLE_CLAIM = 'http://schemas.microsoft.com/ws/2008/06/identity/claims/role';

export type EngineRole = 'admin' | 'member' | 'service';

export interface Identity {
  sub: string;
  name: string;
  rank: number;
  role: EngineRole;
  permissions: string[];
  tokenType: 'user' | 'service';
}

const ROLE_RANK: Record<string, number> = {
  Founder: 50,
  President: 40,
  Minister: 30,
  Department: 20,
  Member: 10,
};

const ADMIN_PERMISSIONS = [
  'workflow:read',
  'workflow:write',
  'run:read',
  'run:operate',
  'connector:read',
  'connector:write',
  'secret:write',
  'audit:read',
  'approval:decide',
];

const MEMBER_PERMISSIONS = ['workflow:read', 'run:read', 'approval:decide'];

export function permissionsFor(role: EngineRole): string[] {
  if (role === 'admin') return [...ADMIN_PERMISSIONS];
  if (role === 'member') return [...MEMBER_PERMISSIONS];
  return [];
}

export function rankForRole(roleClaim: unknown): number | null {
  if (typeof roleClaim !== 'string') return null;
  const rank = ROLE_RANK[roleClaim];
  return rank ?? null;
}

/**
 * 把已验证的 claim 转成引擎身份。
 *
 * - role claim 五级之一：Founder/President/Minister → admin；Department → member；
 *   Member(10) 与未知值一律 403（不设例外名单）；
 * - scope 含 flow.invoke 且没有有效用户角色：视为 service 身份；
 * - sub 缺失视为无效 token。
 */
export function identityFromClaims(payload: Record<string, unknown>): Identity {
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  if (!sub) throw unauthorized();

  const uniqueName = typeof payload.unique_name === 'string' ? payload.unique_name : '';
  const roleClaim = payload[ROLE_CLAIM];
  const rank = rankForRole(roleClaim);

  if (rank !== null) {
    if (rank < 20) throw forbidden('当前身份未获准进入引擎');
    const role: EngineRole = rank >= 30 ? 'admin' : 'member';
    return {
      sub,
      name: uniqueName || sub,
      rank,
      role,
      permissions: permissionsFor(role),
      tokenType: 'user',
    };
  }

  const scope = typeof payload.scope === 'string' ? payload.scope.split(/\s+/) : [];
  if (scope.includes('flow.invoke')) {
    return {
      sub,
      name: uniqueName || sub,
      rank: 0,
      role: 'service',
      permissions: [],
      tokenType: 'service',
    };
  }

  throw forbidden('当前身份未获准进入引擎');
}
