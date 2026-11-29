import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

const ROLE_CLAIM = 'http://schemas.microsoft.com/ws/2008/06/identity/claims/role';
const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = `${root}.env`;
if (existsSync(envFile)) process.loadEnvFile(envFile);

const issuer = process.env.JWT_ISSUER ?? 'iOS Club of XAUAT';
const audience = process.env.JWT_AUDIENCE ?? 'iOS Club of XAUAT';
const port = Number(process.env.LOCAL_JWKS_PORT ?? 18080);
const outDir = `${root}.local`;
const tokenDir = `${outDir}/tokens`;
mkdirSync(tokenDir, { recursive: true });

const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = await exportJWK(publicKey);
jwk.kid = 'local-test-kid';
jwk.alg = 'RS256';
jwk.use = 'sig';

writeFileSync(`${outDir}/jwks.json`, JSON.stringify({ keys: [jwk] }, null, 2), 'utf8');

async function sign(claims) {
  return new SignJWT({ usage: 'access', iss: issuer, aud: audience, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'local-test-kid' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setNotBefore('0s')
    .setExpirationTime('1h')
    .sign(privateKey);
}

const users = {
  admin: {
    sub: '20240001',
    unique_name: '本地管理员',
    [ROLE_CLAIM]: 'Minister',
  },
  member: {
    sub: '20240002',
    unique_name: '本地成员',
    [ROLE_CLAIM]: 'Department',
  },
  member10: {
    sub: '20240003',
    unique_name: '未准入成员',
    [ROLE_CLAIM]: 'Member',
  },
  service: {
    sub: 'local-service',
    unique_name: '本地服务账号',
    scope: 'flow.invoke',
  },
};

const written = [];
for (const [name, claims] of Object.entries(users)) {
  const token = await sign(claims);
  const file = `${tokenDir}/${name}.txt`;
  writeFileSync(file, token, 'utf8');
  written.push(file);
}

http
  .createServer((request, response) => {
    if (request.url === '/jwks') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    response.writeHead(404);
    response.end();
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`Local JWKS: http://127.0.0.1:${port}/jwks`);
    console.log(`issuer=${issuer} audience=${audience}`);
    console.log('tokens written:');
    for (const file of written) console.log(`  ${file}`);
    console.log('Press Ctrl+C to stop.');
  });
