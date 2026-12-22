# SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
<#
.SYNOPSIS
    CI entry point for the Tenant API Postman suite against the SQLite
    backend: resets the puma_test.sqlite file, starts PumaServerSlTest.exe,
    runs newman against it, and tears the server back down. Analogous to
    Run-CiTests.ps1 (Postgres variant), intended to be invoked as a single
    TeamCity build step (PowerShell runner).

.PARAMETER RepoRoot
    Root of the Puma checkout. Defaults to the PUMADIR environment
    variable (the convention already used across this repo/org for
    locating the checkout on any given machine); if PUMADIR isn't set,
    falls back to two levels above this script (Tests\TenantApiPostman\..\..).

.PARAMETER BuildConfig
    Name of the Bin\<BuildConfig> folder to look for PumaServerSlTest.exe
    in (e.g. "Release_Qt6_VC17_x64"). Ignored if
    -ServerExePath is passed explicitly.

.PARAMETER ServerExePath
    Full path to PumaServerSlTest.exe. Overrides -BuildConfig when set.
    Pass this explicitly on CI if the build output lives somewhere other
    than RepoRoot\Bin\<BuildConfig>.

.PARAMETER HttpPort
    Port the test server listens on (must match PumaServerSlTest.acc's
    HttpPort attribute, currently 17789).

.PARAMETER SqliteDbPath
    Full path to the puma_test.sqlite file (must match PumaServerSlTest.acc's
    DbFile attribute, currently "Puma/Puma Server/puma_test.sqlite" resolved
    relative to the CommonAppData root, i.e. $env:PUBLIC\ImagingTools\...).
    Deleted (along with -wal/-shm sidecars) before each run so
    PumaServerSlTest.exe recreates it from scratch via its
    CompositeMigrationController, matching Run-CiTests.ps1's Postgres
    drop-and-let-the-exe-recreate-it behavior.

.PARAMETER SetupTokenPath
    The file holding the one-time setup token of the server (ImtCore
    Docs/Security/SetupToken.md). Needed only once the server requires a setup
    token to create the superuser; the bootstrap then sends it with
    CreateSuperuser. Defaults to the SETUP_TOKEN_PATH environment variable;
    empty, or a file the server has already removed, sends no token.

.PARAMETER JUnitReportPath
    Where newman writes the JUnit XML report. Point TeamCity's "XML Report
    Processing" (JUnit) build feature at this same path.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File Run-CiTests-Sqlite.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File Run-CiTests-Sqlite.ps1 `
        -BuildConfig "Release_Qt6_VC17_x64"
#>

[CmdletBinding()]
param(
    # Same resolution strategy as Run-CiTests.ps1 - see the comment there for
    # why $PSScriptRoot/$PSCommandPath/$MyInvocation aren't reliable alone
    # under TeamCity's PowerShell step.
    [string]$RepoRoot = $(
        $collectionRelPath = "Tests\TenantApiPostman\Tenant_System_Full.postman_collection.json"
        if ($env:PUMADIR -and (Test-Path (Join-Path $env:PUMADIR $collectionRelPath))) {
            $env:PUMADIR
        }
        elseif (Test-Path (Join-Path (Get-Location).Path $collectionRelPath)) {
            (Get-Location).Path
        }
        else {
            $sd = if ($PSScriptRoot) { $PSScriptRoot }
                  elseif ($PSCommandPath) { Split-Path -Parent $PSCommandPath }
                  elseif ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path }
                  else { $null }
            if ($sd) {
                (Resolve-Path (Join-Path $sd "..\..")).Path
            }
            else {
                throw "Unable to determine the repo checkout root (PUMADIR unset/stale, working directory isn't the checkout root, and this script's own path could not be determined). Pass -RepoRoot explicitly."
            }
        }
    ),
    [string]$ScriptDir = (Join-Path $RepoRoot "Tests\TenantApiPostman"),
    [string]$BuildConfig = "Release_Qt6_VC17_x64",
    [string]$ServerExePath = "",
    [int]$HttpPort = 17789,
    [string]$SqliteDbPath = (Join-Path $env:PUBLIC "ImagingTools\Puma\Puma Server\puma_test.sqlite"),
    [string]$CollectionPath = (Join-Path $ScriptDir "Tenant_System_Full.postman_collection.json"),
    [string]$EnvironmentPath = (Join-Path $ScriptDir "Tenant_System_Full.postman_environment.json"),
    [string]$JUnitReportPath = (Join-Path $ScriptDir "junit-report-sqlite.xml"),
    [string]$JsonReportPath = (Join-Path $ScriptDir "run-report-sqlite.json"),
    [string]$NotificationCenterCollectionPath = (Join-Path $ScriptDir "Notification_Center.postman_collection.json"),
    [string]$NotificationCenterJUnitReportPath = (Join-Path $ScriptDir "junit-report-notification-center-sqlite.xml"),
    [string]$NotificationCenterJsonReportPath = (Join-Path $ScriptDir "run-report-notification-center-sqlite.json"),
    [string]$ServerStdOutPath = (Join-Path $ScriptDir "server-sqlite-stdout.log"),
    [string]$ServerStdErrPath = (Join-Path $ScriptDir "server-sqlite-stderr.log"),
    [int]$StartupTimeoutSeconds = 60,
    [string]$SettingsPath = (Join-Path $env:PUBLIC "ImagingTools\Puma\Puma Server\PumaServerSlTestSettings.xml"),
    # The token file of the server, for a server that requires a setup token to create the superuser
    # (see .PARAMETER SetupTokenPath); defaults to the SETUP_TOKEN_PATH environment variable.
    [string]$SetupTokenPath = $env:SETUP_TOKEN_PATH
)

$ErrorActionPreference = "Stop"
$serverProcess = $null
$exitCode = 1

. (Join-Path $ScriptDir "ServerLogCheck.ps1")
. (Join-Path $ScriptDir "SimSmtp.ps1")
. (Join-Path $ScriptDir "ServerSettings.ps1")
$settingsBackup = $null
$isSettingsChanged = $false
$simSmtpProcess = $null

if ([string]::IsNullOrWhiteSpace($ServerExePath)) {
    $ServerExePath = Join-Path $RepoRoot "Bin\$BuildConfig\PumaServerSlTest.exe"
}

function Write-Step($message) {
    Write-Host "`n=== $message ===" -ForegroundColor Cyan
}

function Stop-TestServer {
    Write-Step "Stopping any running PumaServerSlTest.exe"
    Get-Process -Name "PumaServerSlTest" -ErrorAction SilentlyContinue | ForEach-Object {
        Write-Host "Killing PID $($_.Id)"
        Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 2
}

function Reset-TestDatabase {
    # Only deletes the sqlite file (+ -wal/-shm sidecars) if present.
    # PumaServerSlTest.exe creates it (and runs migrations 0-5 via its
    # CompositeMigrationController) on startup when it doesn't already
    # exist, so there's nothing else to do here - a stray leftover file
    # from a previous run is the only thing that would make a run start
    # from non-empty state.
    Write-Step "Resetting SQLite database '$SqliteDbPath'"
    foreach ($suffix in "", "-wal", "-shm") {
        $path = "$SqliteDbPath$suffix"
        if (Test-Path $path) {
            Write-Host "Removing $path"
            Remove-Item -Path $path -Force -ErrorAction SilentlyContinue
        }
    }
}

function Start-TestServer {
    Write-Step "Starting PumaServerSlTest.exe"
    if (-not (Test-Path $ServerExePath)) {
        throw "Server executable not found: $ServerExePath"
    }
    $workDir = Split-Path -Parent $ServerExePath
    # Redirected to files for the same reasons as in Run-CiTests.ps1: a hidden Debug
    # console stalls the server under load, and the log is checked after the run
    $script:serverProcess = Start-Process -FilePath $ServerExePath -WorkingDirectory $workDir -PassThru `
        -WindowStyle Hidden `
        -RedirectStandardOutput $ServerStdOutPath `
        -RedirectStandardError $ServerStdErrPath
    Write-Host "Started PID $($script:serverProcess.Id)"
    Write-Host "Server stdout: $ServerStdOutPath"

    $deadline = (Get-Date).AddSeconds($StartupTimeoutSeconds)
    $ready = $false
    while ((Get-Date) -lt $deadline) {
        if ($script:serverProcess.HasExited) {
            throw "PumaServerSlTest.exe exited prematurely (exit code $($script:serverProcess.ExitCode))"
        }
        $probe = Test-NetConnection -ComputerName "localhost" -Port $HttpPort -WarningAction SilentlyContinue -InformationLevel Quiet
        if ($probe) { $ready = $true; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $ready) {
        throw "Server did not open port $HttpPort within $StartupTimeoutSeconds seconds"
    }
    Write-Host "Server is accepting connections on port $HttpPort"
}

function Get-SetupToken {
    # The setup token of the server, read from the file it wrote (ImtCore Docs/Security/SetupToken.md).
    # Only a server that requires one needs it, and only until the superuser exists: then the server
    # removes the file (or never wrote it), and no token is sent. Never printed.
    if ([string]::IsNullOrWhiteSpace($SetupTokenPath)) {
        return ""
    }
    if (-not (Test-Path -LiteralPath $SetupTokenPath -PathType Leaf)) {
        Write-Host "No setup token file at $SetupTokenPath - no token sent (the server has none once the superuser exists)"
        return ""
    }
    $line = Get-Content -LiteralPath $SetupTokenPath -TotalCount 1
    $token = if ($line) { "$line".Trim() } else { "" }
    # Checked, because the token goes into the GraphQL text as it is
    if ($token -cnotmatch '^imt_stp_[A-Za-z0-9_-]{32}$') {
        throw "The setup token file does not hold a setup token: $SetupTokenPath"
    }
    return $token
}

function Install-NewmanIfNeeded {
    # newman is pinned as a local devDependency in this folder's package.json
    # rather than assumed to be installed globally on the agent - a fresh or
    # pooled/reprovisioned TeamCity agent otherwise has no way to run it.
    $newmanCmd = Join-Path $ScriptDir "node_modules\.bin\newman.cmd"
    if (Test-Path $newmanCmd) {
        return $newmanCmd
    }

    Write-Step "Installing newman (npm install in $ScriptDir)"
    Push-Location $ScriptDir
    try {
        & npm install --no-audit --no-fund | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit $LASTEXITCODE)" }
    }
    finally {
        Pop-Location
    }

    if (-not (Test-Path $newmanCmd)) {
        throw "npm install completed but newman binary still not found at: $newmanCmd"
    }
    return $newmanCmd
}

function Invoke-NewmanSuite(
        [string]$Collection = $CollectionPath,
        [string]$JUnitReport = $JUnitReportPath,
        [string]$JsonReport = $JsonReportPath,
        [string]$Title = "newman suite") {
    $newmanCmd = Install-NewmanIfNeeded

    Write-Step "Running $Title"
    $baseUrl = "http://localhost:$HttpPort/Puma/graphql"
    $newmanArgs = @(
        "run", $Collection,
        "-e", $EnvironmentPath,
        "--env-var", "base_url=$baseUrl",
        "--reporters", "cli,junit,json",
        "--reporter-junit-export", $JUnitReport,
        "--reporter-json-export", $JsonReport
    )
    # Only given to a server that requires a setup token (the bootstrap puts it into CreateSuperuser)
    $setupToken = Get-SetupToken
    if ($setupToken) { $newmanArgs += @("--env-var", "setup_token=$setupToken") }
    & $newmanCmd @newmanArgs | Out-Host
    return $LASTEXITCODE
}

$repoRootSource = if ($PSBoundParameters.ContainsKey('RepoRoot')) { 'explicit -RepoRoot' }
    elseif ($env:PUMADIR -eq $RepoRoot) { 'PUMADIR env var' }
    elseif ((Get-Location).Path -eq $RepoRoot) { 'working directory' }
    else { 'script-relative fallback' }

Write-Step "Resolved paths"
Write-Host "RepoRoot:       $RepoRoot  (source: $repoRootSource)"
Write-Host "ScriptDir:      $ScriptDir"
Write-Host "ServerExePath:  $ServerExePath"
Write-Host "SqliteDbPath:   $SqliteDbPath"
Write-Host "CollectionPath: $CollectionPath"
Write-Host "EnvironmentPath: $EnvironmentPath"

try {
    Stop-TestServer
    $settingsBackup = Set-ServerSettings $SettingsPath (Get-ShortSessionSettings 3600 86400)
    $isSettingsChanged = $true
    Reset-TestDatabase
    # The test server mails the codes of self-registrations to it, the suites read them there
    $simSmtpProcess = Start-SimSmtp (Resolve-ImtCoreRoot $RepoRoot) (Join-Path $ScriptDir "sim-smtp-sqlite.log")
    Start-TestServer
    $exitCode = Invoke-NewmanSuite

    $contractSuite = Join-Path $ScriptDir "contracts-product-isolation\run.js"
    if (-not (Test-Path $contractSuite)) { throw "Contract product isolation suite not found: $contractSuite" }
    & node $contractSuite --http "http://localhost:$HttpPort/Puma/graphql" --ws "ws://localhost:$($HttpPort + 1000)" --env $EnvironmentPath --junit (Join-Path $ScriptDir "junit-report-contract-product-isolation-sqlite.xml")
    if ($exitCode -eq 0) { $exitCode = $LASTEXITCODE }

    $contractScaleSuite = Join-Path $ScriptDir "contracts-scale\run.js"
    if (-not (Test-Path $contractScaleSuite)) { throw "Contract list scale suite not found: $contractScaleSuite" }
    & node $contractScaleSuite --http "http://localhost:$HttpPort/Puma/graphql" --ws "ws://localhost:$($HttpPort + 1000)" --env $EnvironmentPath --junit (Join-Path $ScriptDir "junit-report-contracts-scale-sqlite.xml")
    if ($exitCode -eq 0) { $exitCode = $LASTEXITCODE }

    $groupWsSuite = Join-Path $ScriptDir "ws\ws-group-contracts.js"
    if (-not (Test-Path $groupWsSuite)) { throw "Group contract WebSocket isolation suite not found: $groupWsSuite" }
    & node $groupWsSuite --http "http://localhost:$HttpPort/Puma/graphql" --ws "ws://localhost:$($HttpPort + 1000)" --env $EnvironmentPath --junit (Join-Path $ScriptDir "junit-report-ws-group-contracts-sqlite.xml")
    if ($exitCode -eq 0) { $exitCode = $LASTEXITCODE }

    # The notification center on SQLite: the same collection, its own users and organizations
    $centerExitCode = Invoke-NewmanSuite $NotificationCenterCollectionPath $NotificationCenterJUnitReportPath $NotificationCenterJsonReportPath "notification center suite"
    if ($exitCode -eq 0) { $exitCode = $centerExitCode }
}
finally {
    if ($serverProcess -and -not $serverProcess.HasExited) {
        Write-Step "Stopping PumaServerSlTest.exe (PID $($serverProcess.Id))"
        Stop-Process -Id $serverProcess.Id -Force -ErrorAction SilentlyContinue
    }
    Stop-SimSmtp $simSmtpProcess
    if ($isSettingsChanged) {
        Restore-ServerSettings $SettingsPath $settingsBackup
    }
}

if (-not (Test-ServerLogs @($ServerStdOutPath, $ServerStdErrPath)) -and $exitCode -eq 0) { $exitCode = 1 }

if ($exitCode -eq 0) {
    Write-Host "`nAll tests passed." -ForegroundColor Green
} else {
    Write-Host "`nTest run failed (newman exit code $exitCode)." -ForegroundColor Red
}

exit $exitCode
