<#
.SYNOPSIS
    One command from a cold machine to the sign-in page, ready to demo.

.DESCRIPTION
    Running the demo by hand takes six steps in the right order, and missing one shows up in
    front of the audience: yesterday's board, or an assistant whose first answer takes a minute
    while the model loads. This does them in order and stops at the sign-in page:

      1. Docker Desktop   started if it isn't running, then waited for (MySQL, Redis and Kafka
                          run in it)
      2. Ollama           started if it isn't answering, then waited for (the chat model and
                          the embedder run on the host GPU)
      3. The stack        `dotnet run` on the AppHost in its own window, so its logs stay visible
                          and closing that window stops everything. Reused if it's already up.
      4. Today's data     the demo is built around the day it was seeded, so it's re-seeded for
                          today, then the knowledge index is waited for
      5. A warm model     one short question, so the model is loaded before anyone is watching
      6. The browser      http://localhost:3000

    The reset goes through the web app's origin (/api is rewritten to the API), the same way the
    Playwright setup does it, so nothing here needs to know which port the API landed on.

.PARAMETER NoReset
    Keep the current data instead of re-seeding (for example, to pick up a rehearsal where it
    left off). It's still re-seeded if the stack was just started on a new day's empty volume.

.PARAMETER NoBrowser
    Don't open the browser at the end.

.EXAMPLE
    .\scripts\demo.ps1
#>
[CmdletBinding()]
param(
    [switch] $NoReset,
    [switch] $NoBrowser
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$web = 'http://localhost:3000'
$ollamaUrl = 'http://localhost:11434'

function Write-Step([string] $message) { Write-Host "`n> $message" -ForegroundColor Cyan }
function Write-Done([string] $message) { Write-Host "  $message" -ForegroundColor Green }

# Polls until the check returns true, printing a dot every few seconds so a long wait doesn't
# look like a hang. Throws with the given hint when time runs out.
function Wait-Until([scriptblock] $check, [int] $seconds, [string] $hint) {
    $deadline = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $deadline) {
        try { if (& $check) { Write-Host ''; return } } catch { }
        Write-Host '.' -NoNewline
        Start-Sleep -Seconds 3
    }
    Write-Host ''
    throw "Timed out after $seconds seconds. $hint"
}

function Test-Url([string] $url) {
    try {
        $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 5
        return $response.StatusCode -lt 500
    }
    catch { return $false }
}

function Test-Docker {
    # `docker info` fails (non-zero exit) until the engine is up, even when the CLI exists.
    docker info --format '{{.ServerVersion}}' *> $null
    return $LASTEXITCODE -eq 0
}

# Memory first. The stack plus the model wants several GB of RAM, and a machine that's short
# fails late and confusingly (a container killed, a model that won't load). Say so up front.
$freeGb = [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1MB, 1)
if ($freeGb -lt 3) {
    Write-Warning ("Only $freeGb GB of memory is free. Close what you don't need for the demo " +
                   '(the Android emulator, games and launchers, spare browser tabs) for a smoother run.')
}

# 1. Docker Desktop ---------------------------------------------------------------------------
Write-Step 'Docker'
if (Test-Docker) {
    Write-Done 'Already running.'
}
else {
    $dockerDesktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (-not (Test-Path $dockerDesktop)) { throw "Docker Desktop isn't installed at $dockerDesktop." }
    Start-Process $dockerDesktop
    Write-Host '  Starting Docker Desktop' -NoNewline
    Wait-Until { Test-Docker } 180 'Open Docker Desktop and check it finishes starting.'
    Write-Done 'Docker is up.'
}

# 2. Ollama -----------------------------------------------------------------------------------
Write-Step 'Ollama'
if (Test-Url "$ollamaUrl/api/version") {
    Write-Done 'Already running.'
}
else {
    # The tray app starts the server and keeps it running after this window closes.
    $ollamaApp = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama app.exe'
    if (Test-Path $ollamaApp) { Start-Process $ollamaApp }
    else { Start-Process ollama -ArgumentList 'serve' -WindowStyle Hidden }
    Write-Host '  Starting Ollama' -NoNewline
    Wait-Until { Test-Url "$ollamaUrl/api/version" } 60 'Start Ollama from the Start menu and run this again.'
    Write-Done 'Ollama is up.'
}

# 3. The stack --------------------------------------------------------------------------------
Write-Step 'Truckroll'
$started = $false
if (Test-Url "$web/api/status") {
    Write-Done "Already running at $web."
}
else {
    if (-not (Test-Path (Join-Path $repo 'web\node_modules'))) {
        Write-Host '  First run: installing the web app''s packages.'
        Push-Location (Join-Path $repo 'web')
        try { npm install --no-audit --no-fund | Out-Null } finally { Pop-Location }
    }

    # Its own window: the Aspire logs stay readable, and closing the window stops the stack.
    $command = "Set-Location '$repo'; `$Host.UI.RawUI.WindowTitle = 'Truckroll stack (close to stop)'; " +
               'dotnet run --project src/Truckroll.AppHost --launch-profile http'
    Start-Process powershell -ArgumentList '-NoExit', '-NoProfile', '-Command', $command
    $started = $true

    # First start pulls images and seeds the database, so this can take a few minutes.
    Write-Host '  Starting MySQL, Redis, Kafka, the API and the web app' -NoNewline
    Wait-Until { Test-Url "$web/api/status" } 420 'Check the "Truckroll stack" window for the error.'
    Write-Done "Up at $web."
}

# 4. Today's data -----------------------------------------------------------------------------
Write-Step 'Demo data'
if ($NoReset -and -not $started) {
    Write-Done 'Kept as it is (-NoReset).'
}
else {
    $reset = Invoke-RestMethod -Method Post -Uri "$web/api/dev/reset-demo" -TimeoutSec 120
    Write-Done "Re-seeded for $($reset.seededFor)."
}

Write-Host '  Building the knowledge index' -NoNewline
Wait-Until { (Invoke-RestMethod -Uri "$web/api/dev/index" -TimeoutSec 10).ready } 300 `
    'Use "Rebuild knowledge index" on the api resource in the Aspire dashboard, and check Ollama has nomic-embed-text pulled.'
Write-Done 'Index ready.'

# 5. A warm model -----------------------------------------------------------------------------
Write-Step 'Warming the model'
try {
    $check = Invoke-RestMethod -Uri "$web/api/dev/ai-check" -TimeoutSec 300
    Write-Done "$($check.chat.model) answered in $([math]::Round($check.chat.milliseconds / 1000, 1)) s."
}
catch {
    # The API's 503 only says "unreachable". Ask Ollama directly for the real reason: on a laptop
    # it's nearly always memory, because the 7B model needs about 4.5 GB of GPU memory in one piece.
    $reason = $_.Exception.Message
    try {
        $body = @{ model = 'qwen2.5:7b'; prompt = 'hi'; stream = $false; options = @{ num_predict = 1 } } | ConvertTo-Json
        Invoke-RestMethod -Method Post -Uri "$ollamaUrl/api/generate" -Body $body -ContentType 'application/json' -TimeoutSec 300 | Out-Null
    }
    catch { if ($_.ErrorDetails.Message) { $reason = $_.ErrorDetails.Message } }

    # Everything except "Ask Truckroll" and the calls inbox still works without the model.
    Write-Warning "The model didn't load: $reason"
    if ($reason -match 'out of memory|cudaMalloc') {
        Write-Warning ('Not enough GPU or system memory for the model. Close the Android emulator, games and ' +
                       'launchers, and spare browser tabs, then run this again. The board and dispatch work meanwhile.')
    }
}

# 6. The browser ------------------------------------------------------------------------------
Write-Host "`nReady. Sign in as Alex (dispatcher, Guelph); every demo password is truckroll-demo." -ForegroundColor Green
Write-Host 'To stop: close the "Truckroll stack" window.'
if (-not $NoBrowser) { Start-Process $web }
