# MedPath AI — local Demo Day environment

Runs the Demo Day edition against a disposable Docker database. It never uses the production database, never reads repository `.env` files for the database, and keeps Gemini/Groq/Anthropic keys blank unless `MEDPATH_DEMO_ALLOW_GEMINI=1` is set deliberately.

Credentials live in `%USERPROFILE%\.medpath-demo\` (outside the repository): `demo.env`, `db-password.txt`, the synthetic account password files, and a Python venv (`venv\`) with the AI-service dependencies.

## Start the complete stack

```powershell
.\demo-local\demo.ps1 start-all
```

From the repository root, this command verifies the existing disposable database identity and volume, starts the existing database container if needed, then starts or reuses FastAPI, Express, and Vite in dependency order. It waits for their health checks, verifies the internal service token with an actual 384-dimensional embedding request, checks PostgreSQL connectivity and CORS, and prints the site URL. It never creates or replaces a database and refuses to stop unrelated processes occupying the required ports.

Open <http://127.0.0.1:5174/>. Use **Create account** to register a fictional demo user, or use the prepared presentation account. Its login details are stored outside the repository in `%USERPROFILE%\.medpath-demo\demo-day-account.txt` and should not be shared. All uploaded demo records should be fictional.

To shut down only the verified Demo Day services and stop (not delete) the isolated database container, preserving its Docker volume:

```powershell
.\demo-local\demo.ps1 stop-all
```

Other useful commands, from the repository root:

```powershell
.\demo-local\demo.ps1 verify     # container + database identity guards
.\demo-local\demo.ps1 migrate    # guarded, idempotent schema setup
.\demo-local\demo.ps1 test-db    # real pgvector integration test
.\demo-local\demo.ps1 validate   # full synthetic OCR/retrieval pipeline; no Gemini
```

`validate` registers/logs in two synthetic accounts, uploads the 30 fictional benchmark PDFs in waves of two, waits for OCR/chunking/embeddings, and checks 384-d vectors, pgvector ordering, lexical and hybrid retrieval, ownership, and fail-closed behaviour of `/documents/ask`. Uploaded reports and chunks are deleted by default; set `$env:MEDPATH_DEMO_KEEP = '1'` to retain them in the disposable demo database.

The Gemini key is deliberately blank by default. Store any approved key only in `%USERPROFILE%\.medpath-demo\demo.env`; never paste it into chat, a command-line argument, or a repository file. To enter an approved key without echoing it or putting it in PowerShell history, run this from PowerShell:

```powershell
$demoEnv = Join-Path $env:USERPROFILE '.medpath-demo\demo.env'
$secureKey = Read-Host 'Gemini API key' -AsSecureString
$keyPointer = [IntPtr]::Zero
try {
    $keyPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
    $plainKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPointer)
    $lines = @(Get-Content -Path $demoEnv | Where-Object { $_ -notmatch '^\s*GEMINI_API_KEY=' })
    $lines += "GEMINI_API_KEY=$plainKey"
    Set-Content -Path $demoEnv -Value $lines -Encoding ascii
    $acl = Get-Acl -Path $demoEnv
    $acl.SetAccessRuleProtection($true, $false)
    $identities = @(
        [Security.Principal.WindowsIdentity]::GetCurrent().Name,
        'NT AUTHORITY\SYSTEM',
        'BUILTIN\Administrators'
    )
    foreach ($identity in $identities) {
        $rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
            $identity,
            [System.Security.AccessControl.FileSystemRights]::FullControl,
            [System.Security.AccessControl.AccessControlType]::Allow
        )
        $acl.SetAccessRule($rule)
    }
    Set-Acl -Path $demoEnv -AclObject $acl
    Write-Host 'Gemini key stored outside the repository; its value was not displayed.'
}
finally {
    if ($keyPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPointer)
    }
    $secureKey.Dispose()
    Remove-Variable plainKey -ErrorAction SilentlyContinue
}
```

After confirming the key was stored, `.\demo-local\demo.ps1 api-gemini` verifies the isolated database, stops only the verified Express process, and restarts Express with Gemini enabled. The launcher passes Gemini settings only to Express; FastAPI explicitly receives an empty Gemini key, and Vite does not receive it.

The existing integration defaults to `gemini-3.8-flash` and falls back once to `gemini-3.5-flash-lite` for retryable provider errors. After the approved key is configured and `api-gemini` succeeds, the following performs the bounded four-scenario smoke test using the prepared reports without deleting them:

```powershell
$accountPath = Join-Path $env:USERPROFILE '.medpath-demo\demo-day-account.txt'
$account = @{}
foreach ($line in Get-Content -Path $accountPath) {
    $parts = $line -split '=', 2
    if ($parts.Count -eq 2) { $account[$parts[0].Trim()] = $parts[1].Trim() }
}
$loginBody = @{ email = $account['email']; password = $account['password'] } | ConvertTo-Json
$session = Invoke-RestMethod -Uri 'http://127.0.0.1:4100/auth/login' -Method Post `
    -ContentType 'application/json' -Body $loginBody
$env:MEDPATH_LIVE_SMOKE_API_URL = 'http://127.0.0.1:4100/'
$env:MEDPATH_LIVE_SMOKE_TOKEN = $session.token
$env:MEDPATH_LIVE_SMOKE_DISPOSABLE = '1'
$env:MEDPATH_LIVE_SMOKE_REUSE_DEMO = '1'
Push-Location '.\backend-scaffold\backend\node-api'
try { npm run benchmark:gemini-smoke }
finally {
    Pop-Location
    Remove-Item Env:\MEDPATH_LIVE_SMOKE_API_URL, Env:\MEDPATH_LIVE_SMOKE_TOKEN, `
        Env:\MEDPATH_LIVE_SMOKE_DISPOSABLE, Env:\MEDPATH_LIVE_SMOKE_REUSE_DEMO `
        -ErrorAction SilentlyContinue
    Remove-Variable account, loginBody, session -ErrorAction SilentlyContinue
}
```

This makes four question requests and checks answer status, source citations, verbatim quotations, and latency. It reuses the presentation account's reports and does not upload or delete them. Live API calls still require explicit user approval.

## Setup notes

- Tesseract (Windows): `winget install UB-Mannheim.TesseractOCR`; the launcher adds `C:\Program Files\Tesseract-OCR` to PATH for its own processes.
- AI venv: Python 3.13 cannot install the pinned `psycopg[binary]==3.2.1`, so the venv uses a newer psycopg and `httpx==0.27.2` (needed by the pinned `anthropic==0.34.2`). Production images should keep using the pinned Docker Python version.
- The first embedding request downloads `all-MiniLM-L6-v2` (about 90 MB).
- Express has a global limit of 300 requests per 15 minutes per IP; restart the API to reset it during repeated validation runs.
