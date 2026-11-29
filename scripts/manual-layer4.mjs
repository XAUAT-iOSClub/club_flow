import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * 第 4 层手测：真实进程 + 本地 JWKS + 本地 PostgreSQL。
 * 前置：
 *   node scripts/local-auth-fixture.mjs
 *   node packages/server/dist/server.js
 *   npm run db:test:up && npm run db:test:migrate
 *
 * 运行：node scripts/manual-layer4.mjs
 */

const root = fileURLToPath(new URL('..', import.meta.url));
const httpBase = 'http://127.0.0.1:8081';
const apiBase = `${httpBase}/api/v1`;

const read = (path) => readFileSync(`${root}${path}`, 'utf8').trim();
const tokens = {
  admin: read('.local/tokens/admin.txt'),
  member: read('.local/tokens/member.txt'),
  member10: read('.local/tokens/member10.txt'),
  service: read('.local/tokens/service.txt'),
};
const apiYaml = readFileSync(`${root}/packages/server/templates/api.yaml`, 'utf8');

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`FAIL  ${name}${detail ? `  -- ${detail}` : ''}`);
  }
}

async function call(path, { method = 'GET', token, body, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (token) requestHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

function resetDb() {
  const sql = [
    "DELETE FROM connectors WHERE id = 'api';",
    "DELETE FROM secrets WHERE name = 'WEBAPI_TOKEN';",
    'DELETE FROM idempotency_keys;',
    "DELETE FROM audit_logs WHERE target_id LIKE 'api@%' OR target_id = 'WEBAPI_TOKEN';",
  ].join(' ');
  const result = spawnSync(
    'docker',
    ['exec', 'clubflow-test-pg', 'psql', '-U', 'clubflow', '-d', 'clubflow', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    { stdio: 'ignore' },
  );
  if (result.status !== 0) {
    console.warn('WARN  无法清理本地 clubflow 测试数据（Docker/DB 未运行？）');
  }
}

async function main() {
  resetDb();

  const health = await fetch(`${httpBase}/healthz`);
  check('healthz=200', health.status === 200, `status=${health.status}`);
  const ready = await fetch(`${httpBase}/readyz`);
  check('readyz=200 (DB connected)', ready.status === 200, `status=${ready.status}`);

  const anonymous = await call('/auth/me');
  check('no token -> 401 CF-4010', anonymous.status === 401 && anonymous.json?.error?.code === 'CF-4010');

  const adminMe = await call('/auth/me', { token: tokens.admin });
  check('admin /auth/me -> 200 role=admin', adminMe.status === 200 && adminMe.json?.role === 'admin');

  const memberMe = await call('/auth/me', { token: tokens.member });
  check('member /auth/me -> 200 role=member', memberMe.status === 200 && memberMe.json?.role === 'member');

  const member10Me = await call('/auth/me', { token: tokens.member10 });
  check('member10 /auth/me -> 403 CF-4030', member10Me.status === 403 && member10Me.json?.error?.code === 'CF-4030');

  const memberConnectors = await call('/connectors', { token: tokens.member });
  check('member /connectors -> 403', memberConnectors.status === 403);

  const memberSecrets = await call('/secrets', { token: tokens.member });
  check('member /secrets -> 403', memberSecrets.status === 403);

  const serviceConnectors = await call('/connectors', { token: tokens.service });
  check('service /connectors -> 403', serviceConnectors.status === 403);

  const missingSecret = await call('/connectors/validate', {
    method: 'POST',
    token: tokens.admin,
    body: { yaml: apiYaml },
  });
  check(
    'validate before secret -> CF-4103',
    missingSecret.status === 200 &&
      missingSecret.json?.valid === false &&
      missingSecret.json?.issues?.some((issue) => issue.code === 'CF-4103'),
    JSON.stringify(missingSecret.json?.issues?.[0] ?? {}),
  );

  const secretCreate = await call('/secrets', {
    method: 'POST',
    token: tokens.admin,
    headers: { 'Idempotency-Key': 'layer4-secret-1' },
    body: { name: 'WEBAPI_TOKEN', value: 'local-test-token' },
  });
  check(
    'create secret -> 201 keyVersion=1',
    secretCreate.status === 201 && secretCreate.json?.keyVersion === 1,
    `status=${secretCreate.status}`,
  );

  const secretList = await call('/secrets', { token: tokens.admin });
  check(
    'secret list has no value',
    secretList.status === 200 && !secretList.text.includes('local-test-token'),
  );

  const badRotate = await call('/secrets', {
    method: 'POST',
    token: tokens.admin,
    headers: { 'Idempotency-Key': 'layer4-secret-2' },
    body: { name: 'WEBAPI_TOKEN', value: 'rotated-token' },
  });
  check('rotate without confirmName -> 400', badRotate.status === 400, `status=${badRotate.status}`);

  const goodRotate = await call('/secrets', {
    method: 'POST',
    token: tokens.admin,
    headers: { 'Idempotency-Key': 'layer4-secret-3' },
    body: { name: 'WEBAPI_TOKEN', value: 'rotated-token', confirmName: 'WEBAPI_TOKEN' },
  });
  check(
    'rotate with confirmName -> keyVersion=2',
    goodRotate.status === 201 && goodRotate.json?.keyVersion === 2,
    `status=${goodRotate.status} body=${goodRotate.text}`,
  );

  const valid = await call('/connectors/validate', {
    method: 'POST',
    token: tokens.admin,
    body: { yaml: apiYaml },
  });
  check(
    'validate valid template -> valid=true',
    valid.status === 200 && valid.json?.valid === true && valid.json?.normalized?.id === 'api',
  );

  const invalidYaml = apiYaml.replace(/^apiVersion:.*\n/m, '');
  const invalid = await call('/connectors/validate', {
    method: 'POST',
    token: tokens.admin,
    body: { yaml: invalidYaml },
  });
  check(
    'missing apiVersion -> CF-4101',
    invalid.status === 200 &&
      invalid.json?.valid === false &&
      invalid.json?.issues?.some((issue) => issue.code === 'CF-4101'),
  );

  const noKey = await call('/connectors', {
    method: 'POST',
    token: tokens.admin,
    body: { yaml: apiYaml },
  });
  check('register without Idempotency-Key -> 400', noKey.status === 400);

  const register = await call('/connectors', {
    method: 'POST',
    token: tokens.admin,
    headers: { 'Idempotency-Key': 'layer4-connector-1' },
    body: { yaml: apiYaml },
  });
  check(
    'register api v1 -> 201',
    register.status === 201 && register.json?.id === 'api' && register.json?.version === 1,
    `status=${register.status} body=${register.text}`,
  );

  const list = await call('/connectors', { token: tokens.admin });
  check('list contains api', list.status === 200 && list.json?.items?.some((item) => item.id === 'api'));

  const detail = await call('/connectors/api', { token: tokens.admin });
  check(
    'detail has v1, no refs, source_yaml kept',
    detail.status === 200 &&
      Array.isArray(detail.json?.versions) &&
      detail.json.versions.length === 1 &&
      detail.json.referenceCount === 0 &&
      detail.json.yaml === apiYaml,
    `status=${detail.status}`,
  );

  const replay = await call('/connectors', {
    method: 'POST',
    token: tokens.admin,
    headers: { 'Idempotency-Key': 'layer4-connector-1' },
    body: { yaml: apiYaml },
  });
  check(
    'idempotent replay same body -> v1, no new version',
    replay.status === 201 && replay.json?.version === 1,
    `status=${replay.status}`,
  );

  const conflict = await call('/connectors', {
    method: 'POST',
    token: tokens.admin,
    headers: { 'Idempotency-Key': 'layer4-connector-1' },
    body: { yaml: `# changed body\n${apiYaml}` },
  });
  check(
    'same key different body -> 409 CF-4090',
    conflict.status === 409 && conflict.json?.error?.code === 'CF-4090',
    `status=${conflict.status}`,
  );

  const versionRule = await call('/connectors/validate', {
    method: 'POST',
    token: tokens.admin,
    body: { yaml: apiYaml },
  });
  check(
    'validate after v1 -> expectedVersion=2 + CF-4106',
    versionRule.status === 200 &&
      versionRule.json?.expectedVersion === 2 &&
      versionRule.json?.issues?.some((issue) => issue.code === 'CF-4106'),
  );

  const memberDetail = await call('/connectors/api', { token: tokens.member });
  check('member detail -> 403', memberDetail.status === 403);

  const put = await call('/connectors/api', { method: 'PUT', token: tokens.admin, body: {} });
  check('PUT connector -> 405', put.status === 405, `status=${put.status}`);

  const deleteSecret = await call('/secrets/WEBAPI_TOKEN', { method: 'DELETE', token: tokens.admin });
  check('DELETE secret -> 405', deleteSecret.status === 405);

  const remove = await call('/connectors/api/versions/1', { method: 'DELETE', token: tokens.admin });
  check('DELETE connector v1 -> 204', remove.status === 204, `status=${remove.status}`);

  const gone = await call('/connectors/api', { token: tokens.admin });
  check('detail after delete -> 404', gone.status === 404 && gone.json?.error?.code === 'CF-4104');

  resetDb();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
