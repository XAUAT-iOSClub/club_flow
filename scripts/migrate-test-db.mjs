import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = `${root}.env`;
if (existsSync(envFile)) process.loadEnvFile(envFile);

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  console.error('缺少 TEST_DATABASE_URL（见 .env / docs/本地测试指南.md）');
  process.exit(1);
}

const serverDir = fileURLToPath(new URL('../packages/server', import.meta.url));
const result = spawnSync('npx prisma migrate deploy', {
  cwd: serverDir,
  env: { ...process.env, DATABASE_URL: testUrl },
  stdio: 'inherit',
  shell: true,
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
