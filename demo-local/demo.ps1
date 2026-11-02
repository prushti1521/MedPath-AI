<#
 MedPath AI - CS Demo Day edition: safe local launcher.
 Uses ONLY the Docker container medpath-demo-db (127.0.0.1:55432, database medpath_demo).
 It never connects to the PostgreSQL service on port 5432 and never reads repository .env files.
 Credentials live in %USERPROFILE%\.medpath-demo\demo.env, outside the Git repository.

 Usage: .\demo-local\demo.ps1 <command>
   init       create the local-only env file (generated secrets, no production values)
   verify     check container identity, label, port binding and database identity
   migrate    verify, then apply the existing schema to medpath_demo (repeatable)
   test-db    verify, then run the real PostgreSQL/pgvector integration test
   api        verify, then start Express on 127.0.0.1:4100 with the demo database
   ai         verify, then start FastAPI on 127.0.0.1:8100
   frontend   start Vite on 127.0.0.1:5174 pointed at the demo API
   validate   with ai + api running: auth -> upload -> OCR -> embeddings -> pgvector -> ownership (no Gemini); add MEDPATH_DEMO_KEEP=1 to keep the data
#>
param([Parameter(Mandatory = $true, Position = 0)][ValidateSet('init', 'verify', 'migrate', 'test-db', 'api', 'ai', 'frontend', 'validate')][string]$Command)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$configDir = Join-Path $env:USERPROFILE '.medpath-demo'
$envFile = Join-Path $configDir 'demo.env'
$passwordFile = Join-Path $configDir 'db-password.txt'
$containerName = 'medpath-demo-db'
$nodeApi = Join-Path $repo 'backend-scaffold\backend\node-api'
$guardUrl = ([Uri](Join-Path $repo 'demo-local\demo-guard.mjs')).AbsoluteUri

foreach ($dir in 'C:\Program Files\Docker\Docker\resources\bin', 'C:\Program Files\Tesseract-OCR') {
    if ((Test-Path $dir) -and ($env:Path -notlike "*$dir*")) { $env:Path = "$dir;$env:Path" }
}

function New-Secret([int]$bytes) {
    $buffer = New-Object byte[] $bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buffer)
    ([Convert]::ToBase64String($buffer) -replace '[^A-Za-z0-9]', 'x')
}

function Read-DemoEnv {
    if (-not (Test-Path $envFile)) { throw "Demo env file not found. Run: .\demo-local\demo.ps1 init" }
    $values = @{}
    foreach ($line in Get-Content $envFile) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith('#') -or $trimmed.IndexOf('=') -lt 1) { continue }
        $index = $trimmed.IndexOf('=')
        $values[$trimmed.Substring(0, $index).Trim()] = $trimmed.Substring($index + 1).Trim()
    }
    $values
}

function Assert-DemoDatabaseUrl([string]$url) {
    if ($url -notmatch '^postgres(ql)?://medpath_demo:[^@/\s]+@127\.0\.0\.1:55432/medpath_demo$') {
        throw "Refusing to continue: DATABASE_URL must target medpath_demo on 127.0.0.1:55432 as user medpath_demo."
    }
}

function Assert-DemoContainer {
    $info = docker inspect $containerName 2>$null | ConvertFrom-Json
    if (-not $info) { throw "Container $containerName was not found." }
    $c = $info[0]
    $binding = $c.NetworkSettings.Ports.'5432/tcp'
    $checks = [ordered]@{
        'container running'                    = ($c.State.Running -eq $true)
        'label purpose=medpath-demo-disposable' = ($c.Config.Labels.purpose -eq 'medpath-demo-disposable')
        'image pgvector/pgvector:pg16'         = ($c.Config.Image -eq 'pgvector/pgvector:pg16')
        'published only on 127.0.0.1:55432'    = ($binding.Count -eq 1 -and $binding[0].HostIp -eq '127.0.0.1' -and $binding[0].HostPort -eq '55432')
        'POSTGRES_DB=medpath_demo'             = ($c.Config.Env -contains 'POSTGRES_DB=medpath_demo')
        'volume medpath_demo_pgdata'           = (@($c.Mounts | Where-Object { $_.Name -eq 'medpath_demo_pgdata' }).Count -eq 1)
    }
    $failed = @($checks.GetEnumerator() | Where-Object { -not $_.Value })
    foreach ($item in $checks.GetEnumerator()) { '{0,-42} {1}' -f $item.Key, $(if ($item.Value) { 'PASS' } else { 'FAIL' }) }
    if ($failed.Count) { throw "Container identity checks failed; refusing to continue." }
}

function Invoke-GuardedNode([string[]]$arguments) {
    & node --import $guardUrl @arguments
    if ($LASTEXITCODE -ne 0) { throw "node exited with code $LASTEXITCODE" }
}

function Confirm-DemoDatabase {
    $values = Read-DemoEnv
    Assert-DemoDatabaseUrl $values['DATABASE_URL']
    Write-Host "DATABASE_URL target                        PASS (127.0.0.1:55432/medpath_demo; credentials not displayed)"
    Assert-DemoContainer
    Push-Location $repo
    try {
        $output = & node --import $guardUrl (Join-Path $repo 'demo-local\migrate-demo.mjs') --check-only
        if ($LASTEXITCODE -ne 0) { throw "Database identity check failed." }
    } finally { Pop-Location }
    $identity = ($output | Select-Object -First 1 | ConvertFrom-Json).identity
    $inContainer = (docker exec $containerName psql -U medpath_demo -d medpath_demo -tAc "SELECT system_identifier FROM pg_control_system()").Trim()
    if ($identity.database -ne 'medpath_demo' -or $identity.system_identifier -ne $inContainer) {
        throw "The server on 127.0.0.1:55432 is not the $containerName container; refusing to continue."
    }
    Write-Host ("{0,-42} PASS (database={1}, PostgreSQL {2}, system id matches container)" -f 'connection identity', $identity.database, $identity.server_version)
}

switch ($Command) {
    'init' {
        if (-not (Test-Path $passwordFile)) { throw "Missing $passwordFile. Create the isolated container first." }
        New-Item -ItemType Directory -Force $configDir | Out-Null
        if (Test-Path $envFile) { Write-Host "Demo env file already exists (left unchanged): $envFile"; break }
        $password = (Get-Content $passwordFile -Raw).Trim()
        @(
            '# Local-only MedPath CS Demo Day settings. Do not commit or share.',
            "DATABASE_URL=postgres://medpath_demo:$password@127.0.0.1:55432/medpath_demo",
            "JWT_SECRET=$(New-Secret 48)",
            "AI_SERVICE_TOKEN=$(New-Secret 32)",
            'AI_SERVICE_URL=http://127.0.0.1:8100',
            'CORS_ORIGIN=http://127.0.0.1:5174,http://localhost:5174',
            'PORT=4100', 'NODE_ENV=development', 'LOG_QUERIES=false',
            'GEMINI_API_KEY=', 'GEMINI_MODEL='
        ) | Set-Content -Path $envFile -Encoding ascii
        Write-Host "Created $envFile (outside the repository; values not displayed)."
    }
    'verify' { Confirm-DemoDatabase }
    'migrate' {
        Confirm-DemoDatabase
        Push-Location $repo
        try { Invoke-GuardedNode @((Join-Path $repo 'demo-local\migrate-demo.mjs')) } finally { Pop-Location }
    }
    'test-db' {
        Confirm-DemoDatabase
        $values = Read-DemoEnv
        $env:BENCHMARK_DATABASE_URL = $values['DATABASE_URL']
        $env:MEDPATH_BENCHMARK_DISPOSABLE = '1'
        $env:MEDPATH_REQUIRE_PGVECTOR = '1'
        Push-Location $nodeApi
        try { npm run test:benchmark-db; if ($LASTEXITCODE -ne 0) { throw "Database integration test failed." } } finally { Pop-Location }
    }
    'api' {
        Confirm-DemoDatabase
        Push-Location $nodeApi
        try { Invoke-GuardedNode @('src/index.js') } finally { Pop-Location }
    }
    'ai' {
        Confirm-DemoDatabase
        $values = Read-DemoEnv
        # Pre-define variables so the AI service's load_dotenv() cannot pull values from a repository .env.
        $env:DATABASE_URL = $values['DATABASE_URL']
        $env:AI_SERVICE_TOKEN = $values['AI_SERVICE_TOKEN']
        $env:ANTHROPIC_API_KEY = ''
        $env:GEMINI_API_KEY = ''
        $env:GROQ_API_KEY = ''
        $env:Path = "C:\Program Files\Tesseract-OCR;$env:Path"
        $venvPython = Join-Path $env:USERPROFILE '.medpath-demo\venv\Scripts\python.exe'
        $py = if (Test-Path $venvPython) { $venvPython } else { 'python' }
        Push-Location (Join-Path $repo 'backend-scaffold\backend\ai-service')
        try { & $py -m uvicorn main:app --host 127.0.0.1 --port 8100 } finally { Pop-Location }
    }
    'validate' {
        Confirm-DemoDatabase
        $env:Path = "C:\Program Files\Tesseract-OCR;$env:Path"
        $venvPython = Join-Path $env:USERPROFILE '.medpath-demo\venv\Scripts\python.exe'
        if (Test-Path $venvPython) { $env:MEDPATH_DEMO_PYTHON = $venvPython }
        $extra = if ($env:MEDPATH_DEMO_KEEP -eq '1') { @('--keep') } else { @() }
        Invoke-GuardedNode (@((Join-Path $PSScriptRoot 'validate-step2.mjs')) + $extra)
    }
    'frontend' {
        $env:VITE_API_BASE = 'http://127.0.0.1:4100'
        Push-Location (Join-Path $repo 'frontend')
        try { npx vite --host 127.0.0.1 --port 5174 --strictPort } finally { Pop-Location }
    }
}

