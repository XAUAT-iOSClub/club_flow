import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';

const enabled = Boolean(process.env.TEST_DATABASE_URL);

describe.skipIf(!enabled)('连接器注册/查询/删除（真实测试库）', () => {
  const suffix = randomBytes(4).toString('hex');
  const connectorId = `itc${Date.now().toString(36)}${suffix}`;
  const secretName = `IT_TOKEN_${suffix.toUpperCase()}`;
  const idempotencyKey = `it-key-${suffix}`;

  afterAll(async () => {
    const { prisma, disconnectDb } = await import('../../src/infra/db.js');
    const { hashValue } = await import('../../src/modules/idempotency.js');
    await prisma.connector.deleteMany({ where: { id: connectorId } });
    await prisma.secret.deleteMany({ where: { name: secretName } });
    await prisma.idempotencyKey.deleteMany({
      where: { scope: 'user:20240001', key: hashValue(idempotencyKey) },
    });
    await prisma.auditLog.deleteMany({ where: { targetId: { startsWith: `${connectorId}@` } } });
    await prisma.auditLog.deleteMany({ where: { targetId: secretName } });
    await disconnectDb();
  });

  it('注册后 manifest 与 source_yaml 同事务落库，详情返回原文，删除后消失', async () => {
    const { prisma } = await import('../../src/infra/db.js');
    const { createConnectorService } = await import('../../src/modules/connectors/service.js');

    await prisma.secret.create({
      data: {
        name: secretName,
        cipher: Buffer.alloc(32, 1),
        nonce: Buffer.alloc(12, 2),
        keyVersion: 1,
        createdBy: '20240001',
      },
    });

    const yaml = `# integration connector
apiVersion: clubflow/connector/v1
id: ${connectorId}
version: 1
title: 集成测试连接器
kind: http
egress_allow:
  - https://api.example.com:443
auth:
  kind: bearer
  secret: ${secretName}
actions:
  ping:
    method: GET
    path: /ping
    input:
      type: object
      properties: {}
    output:
      type: object
      properties: {}
`;

    const service = createConnectorService();
    const actor = { id: '20240001', name: '测试管理员' };
    const created = await service.register(yaml, actor, idempotencyKey);

    expect(created.id).toBe(connectorId);
    expect(created.version).toBe(1);
    expect(created.sourceYaml).toContain('# integration connector');

    const row = await prisma.connector.findUnique({
      where: { id_version: { id: connectorId, version: 1 } },
    });
    expect(row).not.toBeNull();
    expect(row?.sourceYaml).toBe(yaml);

    const detail = await service.get(connectorId);
    expect(detail.latest.sourceYaml).toContain('# integration connector');
    expect(detail.versions).toEqual([1]);

    // 同一 Idempotency-Key + 同一 body 返回首次响应，不产生第二行。
    const replay = await service.register(yaml, actor, idempotencyKey);
    expect(replay.version).toBe(1);
    expect(await prisma.connector.count({ where: { id: connectorId } })).toBe(1);

    const list = await service.list();
    expect(list.some((item) => item.id === connectorId)).toBe(true);
    expect(await service.references(connectorId, 1)).toEqual([]);

    await service.deleteVersion(connectorId, 1, actor);
    expect(
      await prisma.connector.findUnique({ where: { id_version: { id: connectorId, version: 1 } } }),
    ).toBeNull();
  });
});
