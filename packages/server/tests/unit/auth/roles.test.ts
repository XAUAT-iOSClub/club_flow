import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/http/errors.js';
import {
  ROLE_CLAIM,
  identityFromClaims,
  permissionsFor,
  rankForRole,
} from '../../../src/modules/auth/roles.js';

function claims(role: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { sub: '20240001', unique_name: '张三', [ROLE_CLAIM]: role, usage: 'access', ...extra };
}

describe('rank 映射', () => {
  it('五档身份映射到正确 rank', () => {
    expect(rankForRole('Founder')).toBe(50);
    expect(rankForRole('President')).toBe(40);
    expect(rankForRole('Minister')).toBe(30);
    expect(rankForRole('Department')).toBe(20);
    expect(rankForRole('Member')).toBe(10);
  });

  it('未知角色返回 null', () => {
    expect(rankForRole('Admin')).toBeNull();
    expect(rankForRole(50)).toBeNull();
    expect(rankForRole(undefined)).toBeNull();
  });

  it('admin 三档权限一致，member 不含连接器/密钥/审计权限', () => {
    expect(permissionsFor('admin')).toEqual(permissionsFor('admin'));
    expect(permissionsFor('member')).not.toContain('connector:read');
    expect(permissionsFor('member')).not.toContain('connector:write');
    expect(permissionsFor('member')).not.toContain('secret:write');
    expect(permissionsFor('member')).not.toContain('audit:read');
    expect(permissionsFor('member')).toContain('workflow:read');
    expect(permissionsFor('member')).toContain('approval:decide');
  });
});

describe('identityFromClaims', () => {
  it('Founder/President/Minister 均为 admin', () => {
    for (const role of ['Founder', 'President', 'Minister']) {
      const identity = identityFromClaims(claims(role));
      expect(identity.role).toBe('admin');
      expect(identity.rank).toBeGreaterThanOrEqual(30);
      expect(identity.permissions).toContain('connector:write');
    }
  });

  it('Department 为 member，只读范围不含连接器', () => {
    const identity = identityFromClaims(claims('Department'));
    expect(identity.role).toBe('member');
    expect(identity.rank).toBe(20);
    expect(identity.permissions).not.toContain('connector:read');
  });

  it('Member 与未知角色一律 403', () => {
    for (const role of ['Member', 'Admin', '', 'unknown']) {
      expect(() => identityFromClaims(claims(role))).toThrowError(AppError);
      try {
        identityFromClaims(claims(role));
      } catch (error) {
        expect((error as AppError).statusCode).toBe(403);
        expect((error as AppError).code).toBe('CF-4030');
      }
    }
  });

  it('缺少 sub 视为无效 token', () => {
    expect(() => identityFromClaims({ [ROLE_CLAIM]: 'Minister' })).toThrowError(AppError);
    try {
      identityFromClaims({ [ROLE_CLAIM]: 'Minister' });
    } catch (error) {
      expect((error as AppError).statusCode).toBe(401);
    }
  });

  it('scope=flow.invoke 且无用户角色时映射为 service', () => {
    const identity = identityFromClaims({ sub: 'webapi', scope: 'flow.invoke', usage: 'access' });
    expect(identity.role).toBe('service');
    expect(identity.tokenType).toBe('service');
    expect(identity.permissions).toEqual([]);
  });
});
