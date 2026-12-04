param(
  [switch]$SkipInstall,
  [switch]$SkipIntegration
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Test-Path '.env')) {
  throw 'Missing .env. See docs/LOCAL-TESTING.md to create a local test config.'
}

if (-not $SkipInstall -and -not (Test-Path 'node_modules')) {
  Write-Host '== Install dependencies =='
  npm install --ignore-scripts --no-audit --no-fund
}

Write-Host '== Build schema package =='
npm run build -w @clubflow/schema

Write-Host '== Generate Prisma Client =='
Push-Location packages/server
try { npx prisma generate } finally { Pop-Location }

Write-Host '== Typecheck =='
npm run typecheck

Write-Host '== Unit tests (no database required) =='
npm run -w @clubflow/server test:unit

Write-Host '== Build =='
npm run build

if ($SkipIntegration) {
  Write-Host 'Skipped integration tests (-SkipIntegration).'
  exit 0
}

Write-Host '== Check Docker =='
$dockerOk = $false
try {
  docker info *> $null
  $dockerOk = ($LASTEXITCODE -eq 0)
} catch {
  $dockerOk = $false
}
if (-not $dockerOk) {
  Write-Host 'Docker is not running. Skipping database integration tests.'
  Write-Host 'Start Docker Desktop, then rerun this script or run manually:'
  Write-Host '  docker compose -f docker-compose.test.yml up -d --wait'
  Write-Host '  npm run -w @clubflow/server prisma:migrate'
  Write-Host '  npm run db:test:migrate'
  Write-Host '  npm run -w @clubflow/server test:integration'
  exit 0
}

Write-Host '== Start local test database =='
docker compose -f docker-compose.test.yml up -d --wait

Write-Host '== Apply migrations (clubflow) =='
npm run -w @clubflow/server prisma:migrate

Write-Host '== Apply migrations (clubflowtest) =='
npm run db:test:migrate

Write-Host '== Integration tests (real PostgreSQL) =='
npm run -w @clubflow/server test:integration

Write-Host ''
Write-Host 'Local test environment is ready. Start the service:'
Write-Host '  node scripts/local-auth-fixture.mjs   # terminal 1'
Write-Host '  node packages/server/dist/server.js  # terminal 2, from repo root'
Write-Host 'Stop database: docker compose -f docker-compose.test.yml down'
