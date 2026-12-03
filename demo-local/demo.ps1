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
   start-all  safely start or reuse Postgres, FastAPI, Express, and Vite
   stop-all   safely stop only this demo's services and database container
   api        verify, then start Express on 127.0.0.1:4100 with the demo database
   api-gemini verify, stop only the verified Express API, then start it with local Gemini settings
   ai         verify, then start FastAPI on 127.0.0.1:8100
   frontend   start Vite on 127.0.0.1:5174 pointed at the demo API
   validate   with ai + api running: auth -> upload -> OCR -> embeddings -> pgvector -> ownership (no Gemini); add MEDPATH_DEMO_KEEP=1 to keep the data
#>
param([Parameter(Mandatory = $true, Position = 0)][ValidateSet('init', 'verify', 'migrate', 'test-db', 'start-all', 'stop-all', 'api', 'api-gemini', 'ai', 'frontend', 'validate')][string]$Command)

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

function Wait-DockerEngine {
    $version = & docker info --format '{{.ServerVersion}}' 2>$null
    if ($LASTEXITCODE -eq 0 -and $version) { return }

    $desktop = 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
    if (-not (Test-Path $desktop)) { throw "Docker Engine is unavailable and Docker Desktop was not found." }
    Write-Host "Docker Engine is unavailable; starting Docker Desktop..."
    Start-Process -FilePath $desktop | Out-Null
    $deadline = (Get-Date).AddMinutes(2)
    do {
        Start-Sleep -Seconds 3
        $version = & docker info --format '{{.ServerVersion}}' 2>$null
        if ($LASTEXITCODE -eq 0 -and $version) { return }
    } while ((Get-Date) -lt $deadline)
    throw "Docker Engine did not become ready within two minutes."
}

function Get-VerifiedDemoContainer {
    $raw = & docker inspect $containerName 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $raw) {
        throw "The existing $containerName container was not found. Refusing to create or replace the demo database."
    }
    $container = ($raw -join "`n" | ConvertFrom-Json)[0]
    # Runtime NetworkSettings.Ports is empty while the verified container is stopped.
    $binding = $container.HostConfig.PortBindings.'5432/tcp'
    $checks = [ordered]@{
        'label purpose=medpath-demo-disposable' = ($container.Config.Labels.purpose -eq 'medpath-demo-disposable')
        'image pgvector/pgvector:pg16'         = ($container.Config.Image -eq 'pgvector/pgvector:pg16')
        'published only on 127.0.0.1:55432'    = ($binding.Count -eq 1 -and $binding[0].HostIp -eq '127.0.0.1' -and $binding[0].HostPort -eq '55432')
        'POSTGRES_DB=medpath_demo'             = ($container.Config.Env -contains 'POSTGRES_DB=medpath_demo')
        'volume medpath_demo_pgdata'           = (@($container.Mounts | Where-Object { $_.Name -eq 'medpath_demo_pgdata' }).Count -eq 1)
    }
    $failed = @($checks.GetEnumerator() | Where-Object { -not $_.Value })
    if ($failed.Count) { throw "Container identity checks failed; refusing to start or stop this database." }
    $container
}

function Start-DemoDatabase {
    Wait-DockerEngine
    $container = Get-VerifiedDemoContainer
    if ($container.State.Running -ne $true) {
        Write-Host "Starting the existing isolated database container..."
        & docker start $containerName | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Could not start the existing isolated database container." }
    }
    Assert-DemoContainer
}

function Get-PortProcess([int]$port) {
    $listeners = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
    $processIds = @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)
    if ($processIds.Count -gt 1) { throw "Multiple processes are listening on port ${port}; refusing to manage them." }
    if ($processIds.Count -eq 0) { return $null }
    Get-CimInstance Win32_Process -Filter "ProcessId = $($processIds[0])"
}

function Test-DemoServiceProcess([string]$service, $process) {
    if (-not $process) { return $false }
    $command = ([string]$process.CommandLine).Replace('/', '\')
    $command = $command.ToLowerInvariant()
    $root = $repo.ToLowerInvariant().Replace('/', '\')
    switch ($service) {
        'api' { return ($command.Contains($root) -and $command.Contains('demo-guard.mjs') -and $command.Contains('src\index.js')) }
        'frontend' { return ($command.Contains($root) -and $command.Contains('vite.js') -and $command.Contains('--port 5174')) }
        'ai' {
            $python = (Join-Path $env:USERPROFILE '.medpath-demo\venv\Scripts\python.exe').ToLowerInvariant()
            return ($command.Contains($python) -and $command.Contains('uvicorn main:app') -and $command.Contains('--port 8100'))
        }
    }
    return $false
}

function Wait-ServiceHealth([string]$service, [string]$url, [int]$timeoutSeconds = 120) {
    $deadline = (Get-Date).AddSeconds($timeoutSeconds)
    $lastError = 'service did not respond'
    do {
        try {
            $response = Invoke-RestMethod -Uri $url -TimeoutSec 5
            if ($service -eq 'api' -and $response.status -eq 'ok' -and $response.db -eq 'connected') { return }
            if ($service -eq 'ai' -and $response.status -eq 'ok') { return }
            if ($service -eq 'frontend') { return }
            $lastError = 'health endpoint returned an unexpected response'
        } catch { $lastError = $_.Exception.Message }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    throw "$service did not become healthy at $url within $timeoutSeconds seconds ($lastError)."
}

function Start-OrVerifyDemoService([string]$service, [int]$port, [string]$healthUrl) {
    $process = Get-PortProcess $port
    if ($process) {
        if (-not (Test-DemoServiceProcess $service $process)) {
            throw "Port ${port} is occupied by an unrelated process; it was not stopped."
        }
        Write-Host "$service already running on 127.0.0.1:${port}; reusing it."
    } else {
        $scriptPath = Join-Path $PSScriptRoot 'demo.ps1'
        $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$scriptPath`" $service"
        Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -WorkingDirectory $repo | Out-Null
        Write-Host "Starting $service on 127.0.0.1:${port}..."
    }
    Wait-ServiceHealth $service $healthUrl
    $process = Get-PortProcess $port
    if (-not (Test-DemoServiceProcess $service $process)) {
        throw "$service responded on port ${port}, but its process could not be verified as this Demo Day service."
    }
    Write-Host "$service health check PASS"
}

function Test-DemoAIIntegration {
    $values = Read-DemoEnv
    $response = Invoke-RestMethod -Uri 'http://127.0.0.1:8100/documents/embed' -Method Post `
        -Headers @{ 'X-Internal-Token' = $values['AI_SERVICE_TOKEN'] } `
        -ContentType 'application/json' -Body '{"texts":["Fictional Demo Day readiness check."]}' -TimeoutSec 120
    if ($response.dimension -ne 384 -or $response.embeddings.Count -ne 1 -or $response.embeddings[0].Count -ne 384) {
        throw "FastAPI internal authentication or 384-dimensional embedding validation failed."
    }
    Write-Host "FastAPI internal token and real 384-dimensional embedding PASS"
}

function Test-DemoCors {
    $response = Invoke-WebRequest -Uri 'http://127.0.0.1:4100/auth/login' -Method Options -UseBasicParsing `
        -Headers @{
            Origin = 'http://127.0.0.1:5174'
            'Access-Control-Request-Method' = 'POST'
            'Access-Control-Request-Headers' = 'content-type'
        } -TimeoutSec 10
    if ($response.Headers['Access-Control-Allow-Origin'] -ne 'http://127.0.0.1:5174') {
        throw "Express CORS does not allow the Demo Day frontend origin."
    }
    Write-Host "Express CORS for http://127.0.0.1:5174 PASS"
}

function Stop-DemoService([string]$service, [int]$port) {
    $process = Get-PortProcess $port
    if (-not $process) {
        Write-Host "$service is not running on port ${port}."
        return
    }
    if (-not (Test-DemoServiceProcess $service $process)) {
        Write-Warning "Port ${port} belongs to an unrelated process; leaving it untouched."
        return
    }
    Stop-Process -Id $process.ProcessId
    Write-Host "Stopped $service (PID $($process.ProcessId))."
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
    'start-all' {
        Start-DemoDatabase
        Confirm-DemoDatabase
        Start-OrVerifyDemoService 'ai' 8100 'http://127.0.0.1:8100/health'
        Test-DemoAIIntegration
        Start-OrVerifyDemoService 'api' 4100 'http://127.0.0.1:4100/db-health'
        Test-DemoCors
        Start-OrVerifyDemoService 'frontend' 5174 'http://127.0.0.1:5174/'
        Write-Host "`nDemo Day app ready: http://127.0.0.1:5174/"
        Write-Host "API: http://127.0.0.1:4100/health | AI: http://127.0.0.1:8100/health | PostgreSQL: 127.0.0.1:55432"
    }
    'stop-all' {
        Stop-DemoService 'frontend' 5174
        Stop-DemoService 'api' 4100
        Stop-DemoService 'ai' 8100
        Wait-DockerEngine
        $container = Get-VerifiedDemoContainer
        if ($container.State.Running -eq $true) {
            & docker stop $containerName | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "Could not stop the verified demo database container." }
            Write-Host "Stopped $containerName; its Docker volume was preserved."
        } else {
            Write-Host "$containerName is already stopped; its Docker volume was preserved."
        }
    }
    'api' {
        Confirm-DemoDatabase
        Push-Location $nodeApi
        try { Invoke-GuardedNode @('src/index.js') } finally { Pop-Location }
    }
    'api-gemini' {
        Confirm-DemoDatabase
        $values = Read-DemoEnv
        if (-not $values['GEMINI_API_KEY']) { throw "GEMINI_API_KEY is not configured in $envFile." }
        $previousGeminiFlag = $env:MEDPATH_DEMO_ALLOW_GEMINI
        $env:MEDPATH_DEMO_ALLOW_GEMINI = '1'
        try {
            Stop-DemoService 'api' 4100
            Start-OrVerifyDemoService 'api' 4100 'http://127.0.0.1:4100/db-health'
            Test-DemoCors
        } finally {
            if ($null -eq $previousGeminiFlag) { Remove-Item Env:\MEDPATH_DEMO_ALLOW_GEMINI -ErrorAction SilentlyContinue }
            else { $env:MEDPATH_DEMO_ALLOW_GEMINI = $previousGeminiFlag }
        }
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
