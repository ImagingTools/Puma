# SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
<#
.SYNOPSIS
    CI entry point for the Tenant API Postman suite: resets the puma_test
    database, starts PumaServerPgTest.exe, runs newman against it, and
    tears the server back down. Intended to be invoked as a single
    TeamCity build step (PowerShell runner).

.PARAMETER RepoRoot
    Root of the Puma checkout. Defaults to the PUMADIR environment
    variable (the convention already used across this repo/org for
    locating the checkout on any given machine); if PUMADIR isn't set,
    falls back to two levels above this script (Tests\TenantApiPostman\..\..).

.PARAMETER BuildConfig
    Name of the Bin\<BuildConfig> folder to look for PumaServerPgTest.exe
    in (e.g. "Release_Qt6_VC17_x64"). Ignored if
    -ServerExePath is passed explicitly.

.PARAMETER ServerExePath
    Full path to PumaServerPgTest.exe. Overrides -BuildConfig when set.
    Pass this explicitly on CI if the build output lives somewhere other
    than RepoRoot\Bin\<BuildConfig>.

.PARAMETER HttpPort
    Port the test server listens on (must match PumaServerPgTest.acc's
    HttpPort attribute, currently 17788).

.PARAMETER DbName / DbHost / DbPort / DbUser / DbPassword
    Postgres connection used to drop/recreate the test database before
    each run. The host, port, database and user also go into the
    "Database" group of the settings file of the test server for the run.
    The server takes its password from its secret store (secret
    database/password), as before: -DbPassword is the password of psql.

.PARAMETER PsqlPath
    Full path to psql.exe. If omitted, resolved from PATH, then from the
    default PostgreSQL install locations (highest version wins). Pass
    this explicitly if the CI agent has Postgres installed somewhere
    non-standard.

.PARAMETER SetupTokenPath
    The file holding the one-time setup token of the server (ImtCore
    Docs/Security/SetupToken.md). Needed only once the server requires a setup
    token to create the superuser; the bootstrap then sends it with
    CreateSuperuser. Defaults to the SETUP_TOKEN_PATH environment variable;
    empty, or a file the server has already removed, sends no token.

.PARAMETER JUnitReportPath
    Where newman writes the JUnit XML report. Point TeamCity's "XML Report
    Processing" (JUnit) build feature at this same path.

.PARAMETER SettingsPath / JwtLifetime / SessionLifetime
    The token expiry suites run last, on the server started again with short
    sessions: their lifetimes (in seconds) go into the "Sessions" group of the
    settings file of the test server, which is restored afterwards. The
    database of the run is set there too (see DbName), and the database
    backups of the server are turned off for the run.

.PARAMETER Sequential
    Run independent stages one after another for diagnosis.

.PARAMETER Suite
    Full runs all checks. Standard runs all except short-session checks. Api runs the main collection and its companion checks.
    WebSocket and Sessions run their own checks after bootstrap.
    NotificationCenter runs the notification center checks after bootstrap.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File Run-CiTests.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File Run-CiTests.ps1 `
        -BuildConfig "Release_Qt6_VC17_x64" -DbPassword "%db.password%"
#>

[CmdletBinding()]
param(
    # Resolving the repo root purely from PowerShell's automatic script-path
    # variables ($PSScriptRoot / $PSCommandPath / $MyInvocation) is NOT
    # reliable across every CI runner - observed all three empty under
    # TeamCity's PowerShell step despite -File being passed explicitly.
    # TeamCity does reliably set the working directory to the checkout root
    # for build steps (confirmed from agent logs), so that's tried first,
    # self-validated against a file we know must exist at a fixed relative
    # location. PUMADIR (this org's own checkout-location convention) is
    # tried before that; the fragile automatic variables are the last resort,
    # kept for convenience when invoking the script directly during local dev.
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
    [int]$HttpPort = 17788,
    [string]$DbName = "puma_test",
    [string]$DbHost = "localhost",
    [int]$DbPort = 5432,
    [string]$DbUser = "postgres",
    [string]$DbPassword = "root",
    [string]$PsqlPath = "",
    [string]$CollectionPath = (Join-Path $ScriptDir "Tenant_System_Full.postman_collection.json"),
    [string]$EnvironmentPath = (Join-Path $ScriptDir "Tenant_System_Full.postman_environment.json"),
    [string]$JUnitReportPath = (Join-Path $ScriptDir "junit-report.xml"),
    [string]$JsonReportPath = (Join-Path $ScriptDir "run-report.json"),
    [string]$WsJUnitReportPath = (Join-Path $ScriptDir "junit-report-ws.xml"),
    [string]$WsNotificationsJUnitReportPath = (Join-Path $ScriptDir "junit-report-ws-notifications.xml"),
    [string]$NotificationCenterCollectionPath = (Join-Path $ScriptDir "Notification_Center.postman_collection.json"),
    [string]$NotificationCenterJUnitReportPath = (Join-Path $ScriptDir "junit-report-notification-center.xml"),
    [string]$NotificationCenterJsonReportPath = (Join-Path $ScriptDir "run-report-notification-center.json"),
    [string]$WsNotificationCenterJUnitReportPath = (Join-Path $ScriptDir "junit-report-ws-notification-center.xml"),
    [string]$ServerStdOutPath = (Join-Path $ScriptDir "server-stdout.log"),
    [string]$ServerStdErrPath = (Join-Path $ScriptDir "server-stderr.log"),
    [int]$WebSocketPort = 18788,
    [int]$StartupTimeoutSeconds = 60,
    [string]$SettingsPath = (Join-Path $env:PUBLIC "ImagingTools\Puma\Puma Server\PumaServerPgTestSettings.xml"),
    [int]$JwtLifetime = 20,
    [int]$SessionLifetime = 75,
    [string]$WsTokenExpiryJUnitReportPath = (Join-Path $ScriptDir "junit-report-ws-token-expiry.xml"),
    [string]$WsSessionSecurityJUnitReportPath = (Join-Path $ScriptDir "junit-report-ws-session-security.xml"),
    [string]$WsAccessChangeJUnitReportPath = (Join-Path $ScriptDir "junit-report-ws-access-change.xml"),
    [string]$ShortSessionServerStdOutPath = (Join-Path $ScriptDir "server-short-sessions-stdout.log"),
    [string]$ShortSessionServerStdErrPath = (Join-Path $ScriptDir "server-short-sessions-stderr.log"),
    [string]$WsGroupContractsJUnitReportPath = (Join-Path $ScriptDir "junit-report-ws-group-contracts.xml"),
    # The token file of the server, for a server that requires a setup token to create the superuser
    # (see .PARAMETER SetupTokenPath); defaults to the SETUP_TOKEN_PATH environment variable.
    [string]$SetupTokenPath = $env:SETUP_TOKEN_PATH,
    [switch]$Sequential,
    [ValidateSet('Full', 'Standard', 'Api', 'WebSocket', 'NotificationCenter', 'Sessions')]
    [string]$Suite = 'Full'
)

$ErrorActionPreference = "Stop"
$serverProcess = $null
$exitCode = 1
$settingsBackup = $null
$isSettingsChanged = $false

. (Join-Path $ScriptDir "ServerLogCheck.ps1")
. (Join-Path $ScriptDir "..\PumaTestKit\TestStages.ps1")
. (Join-Path $ScriptDir "SimSmtp.ps1")
$simSmtpProcess = $null
. (Join-Path $ScriptDir "ServerSettings.ps1")

if ([string]::IsNullOrWhiteSpace($ServerExePath)) {
    $ServerExePath = Join-Path $RepoRoot "Bin\$BuildConfig\PumaServerPgTest.exe"
}

function Write-Step($message) {
    Write-Host "`n=== $message ===" -ForegroundColor Cyan
}

function Resolve-PsqlPath {
    if (-not [string]::IsNullOrWhiteSpace($PsqlPath)) {
        if (-not (Test-Path $PsqlPath)) { throw "psql not found at explicit path: $PsqlPath" }
        return $PsqlPath
    }

    $onPath = Get-Command psql.exe -ErrorAction SilentlyContinue
    if ($onPath) { return $onPath.Source }

    $candidates = Get-ChildItem "$env:ProgramFiles\PostgreSQL\*\bin\psql.exe" -ErrorAction SilentlyContinue |
        Sort-Object { [int]([regex]::Match($_.Directory.Parent.Name, '\d+').Value) } -Descending
    if ($candidates) { return $candidates[0].FullName }

    throw "Could not locate psql.exe. Pass -PsqlPath explicitly or add PostgreSQL\bin to PATH on this agent."
}

function Stop-TestServer {
    Write-Step "Stopping any running PumaServerPgTest.exe"
    Get-Process -Name "PumaServerPgTest" -ErrorAction SilentlyContinue | ForEach-Object {
        Write-Host "Killing PID $($_.Id)"
        $process = $_
        Stop-Process -InputObject $process -Force -ErrorAction SilentlyContinue
        if (-not $process.WaitForExit(10000)) { throw "Server PID $($process.Id) did not stop" }
    }
}

function Reset-TestDatabase {
    # Only drops the database if present. PumaServerPgTest.exe creates it
    # (and runs migrations 0-5 via its CompositeMigrationController) on
    # startup when it doesn't already exist, so there's nothing else to do
    # here - a stray leftover DB is the only thing that would make a run
    # start from non-empty state.
    Write-Step "Resetting database '$DbName'"
    $psql = Resolve-PsqlPath
    Write-Host "Using psql: $psql"
    $env:PGPASSWORD = $DbPassword
    # psql writes routine NOTICEs (e.g. "database does not exist, skipping")
    # to stderr. Under $ErrorActionPreference = "Stop" (set globally in this
    # script), PowerShell 5.1 turns *any* stderr line from a native command
    # into a terminating NativeCommandError regardless of the process's own
    # exit code - so this must run under "Continue" and be judged solely by
    # $LASTEXITCODE.
    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $psql -h $DbHost -p $DbPort -U $DbUser -d postgres -v ON_ERROR_STOP=1 -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$DbName' AND pid <> pg_backend_pid();" 2>&1 | Write-Host
        & $psql -h $DbHost -p $DbPort -U $DbUser -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $DbName;" 2>&1 | Write-Host
        if ($LASTEXITCODE -ne 0) { throw "Failed to drop database '$DbName' (exit $LASTEXITCODE)" }
    }
    finally {
        $ErrorActionPreference = $previousEap
        Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
    }
}

# Puma opens the HTTP listener before the initial migration transaction commits.
# Avoid sending GraphQL requests into the server while its schema is being created.
function Test-PumaSchema([string]$Psql) {
    $previousPassword = $env:PGPASSWORD
    $previousPolicy = $ErrorActionPreference
    try {
        $env:PGPASSWORD = $DbPassword
        $ErrorActionPreference = 'Continue'
        $query = "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('Users','Roles','UserGroups')"
        $count = & $Psql -X -w -h $DbHost -p $DbPort -U $DbUser -d $DbName -At -c $query 2>$null
        return ($LASTEXITCODE -eq 0 -and $count -eq '3')
    }
    finally {
        $ErrorActionPreference = $previousPolicy
        $env:PGPASSWORD = $previousPassword
    }
}

function Start-TestServer([string]$StdOutPath = $ServerStdOutPath, [string]$StdErrPath = $ServerStdErrPath) {
    Write-Step "Starting PumaServerPgTest.exe"
    if (-not (Test-Path $ServerExePath)) {
        throw "Server executable not found: $ServerExePath"
    }
    $workDir = Split-Path -Parent $ServerExePath

    # Redirected to files rather than left on a hidden console: the Debug CRT
    # writes console output one character at a time, so under this suite's load
    # the main thread ends up permanently inside NtWriteFile, log messages queue
    # up in memory (observed: 8.8 GB) and the server stops answering - which
    # looks exactly like a hang. The files are also the only server-side log we
    # get when a request fails.
    $script:serverProcess = Start-Process -FilePath $ServerExePath -WorkingDirectory $workDir -PassThru `
        -WindowStyle Hidden `
        -RedirectStandardOutput $StdOutPath `
        -RedirectStandardError $StdErrPath
    Write-Host "Started PID $($script:serverProcess.Id)"
    Write-Host "Server stdout: $StdOutPath"

    $deadline = (Get-Date).AddSeconds($StartupTimeoutSeconds)
    $ready = $false
    $schemaReady = $false
    $psql = Resolve-PsqlPath
    while ((Get-Date) -lt $deadline) {
        if ($script:serverProcess.HasExited) {
            throw "PumaServerPgTest.exe exited prematurely (exit code $($script:serverProcess.ExitCode))"
        }
        if (-not $schemaReady) {
            $schemaReady = Test-PumaSchema $psql
            if (-not $schemaReady) { Start-Sleep -Milliseconds 200; continue }
        }
        $probe = Test-ApiReady Puma $HttpPort
        if ($probe) { $ready = $true; break }
        Start-Sleep -Milliseconds 200
    }
    if (-not $ready) {
        if (-not $schemaReady) { throw "Puma schema was not ready within $StartupTimeoutSeconds seconds" }
        throw "Server did not answer GetApplicationInfo on port $HttpPort within $StartupTimeoutSeconds seconds"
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
        [string]$Title = "newman suite",
        [string]$Folder = "") {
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
    if ($Folder) { $newmanArgs += @("--folder", $Folder) }
    $code = Invoke-TestProcess $Title $newmanCmd $newmanArgs
    if ($code -ne 0) { return $code }
    $coverage = Join-Path $RepoRoot "Tests\PumaTestKit\check-newman.cjs"
    return Invoke-TestProcess "Newman coverage" node @($coverage, $JsonReport, $Folder)
}

function Invoke-WsSuite([string]$ScriptName, [string]$Title, [string]$ReportPath, [string[]]$ExtraArguments = @()) {
    # Newman does not execute Postman WebSocket requests, so subscription
    # coverage lives in node runners speaking the same protocol, each writing
    # its own JUnit report (see ws\ws-lib.js).
    $wsScript = Join-Path $ScriptDir "ws\$ScriptName"
    if (-not (Test-Path $wsScript)) {
        # A missing suite is lost coverage, not a pass.
        throw "WebSocket suite not found at $wsScript"
    }

    Write-Step "Running $Title"

    $httpUrl = "http://localhost:$HttpPort/Puma/graphql"
    $wsUrl = "ws://localhost:$WebSocketPort"

    $nodeArguments = @($wsScript, "--http", $httpUrl, "--ws", $wsUrl, "--env", $EnvironmentPath, "--junit", $ReportPath)
    return Invoke-TestProcess $Title node ($nodeArguments + $ExtraArguments)
}

$repoRootSource = if ($PSBoundParameters.ContainsKey('RepoRoot')) { 'explicit -RepoRoot' }
    elseif ($env:PUMADIR -eq $RepoRoot) { 'PUMADIR env var' }
    elseif ((Get-Location).Path -eq $RepoRoot) { 'working directory' }
    else { 'script-relative fallback' }

$runTimer = [System.Diagnostics.Stopwatch]::StartNew()
Write-Step "Resolved paths"
Write-Host "Suite: $Suite"
Write-Host "RepoRoot:       $RepoRoot  (source: $repoRootSource)"
Write-Host "ScriptDir:      $ScriptDir"
Write-Host "ServerExePath:  $ServerExePath"
Write-Host "CollectionPath: $CollectionPath"
Write-Host "EnvironmentPath: $EnvironmentPath"

$serverLock = Enter-TestServerLock
try {
    Stop-TestServer
    # Do not inherit short lifetimes left by a previous interrupted expiry run.
    $settingsGroups = Get-ShortSessionSettings 3600 86400
    # A server backs its database up when it starts (BackupOnStart) if the backups have an interval: no interval, no
    # copy at each start of the server, and no failed copy of the database the server has not created yet (the
    # database is dropped before the run). The start time stays: without it the settings file cannot be loaded
    # ("No attribute 'StartTime' found"). The restart with short sessions replaces only the group Sessions.
    $settingsGroups["Backup"] = @{ SchedulerParams = @{ Interval = "0"; StartTime = "01-01-2100 04:00" }; BackupFolder = @{ Path = (Join-Path $env:TEMP "puma-ci-backup") } }
    # The server works on the database the run resets. No password: a password of the file would go into an empty
    # secret store of the server (secret database/password); the server keeps the one of its store.
    $settingsGroups["Database"] = @{ DatabaseAccessSettings = @{ Host = $DbHost; Port = "$DbPort"; DatabaseName = $DbName; UserName = $DbUser; Password = ""; DatabasePath = ""; DatabaseConnectionFlags = "noSecurity" } }
    $settingsBackup = Set-ServerSettings $SettingsPath $settingsGroups
    $isSettingsChanged = $true
    Reset-TestDatabase
    # The test server mails the codes of self-registrations to it, the suites read them there
    $simSmtpProcess = Start-SimSmtp (Resolve-ImtCoreRoot $RepoRoot) (Join-Path $ScriptDir "sim-smtp.log")
    Start-TestServer
    Write-Host ("[timing] setup {0:N3} s" -f $runTimer.Elapsed.TotalSeconds)
    if ($Suite -in @('WebSocket', 'Sessions', 'NotificationCenter')) {
        $exitCode = Invoke-NewmanSuite -Folder '00 System bootstrap' -Title "bootstrap" `
            -JUnitReport (Join-Path $ScriptDir "junit-report-bootstrap.xml") -JsonReport (Join-Path $ScriptDir "run-report-bootstrap.json")
    } else {
        $exitCode = Invoke-NewmanSuite
    }

    if ($Suite -in @('Full', 'Standard', 'Api')) {
        $contractExitCode = Invoke-WsSuite "..\contracts-product-isolation\run.js" "Contract product isolation suite" (Join-Path $ScriptDir "junit-report-contract-product-isolation.xml")
        if ($exitCode -eq 0) { $exitCode = $contractExitCode }

        $contractExitCode = Invoke-WsSuite "..\contracts-scale\run.js" "Contract list scale suite" (Join-Path $ScriptDir "junit-report-contracts-scale.xml")
        if ($exitCode -eq 0) { $exitCode = $contractExitCode }
    }

    if ($Suite -in @('Full', 'Standard', 'WebSocket')) {
        # Runs against the same live server, after newman has seeded users/tenants.
        # Its bootstrap mirrors the one of newman, so it is given the token file as well
        $wsSetupTokenArguments = if ($SetupTokenPath) { @("--setup-token-file", $SetupTokenPath) } else { @() }
        $wsExitCode = Invoke-WsSuite "ws-subscriptions.js" "WebSocket subscription suite" $WsJUnitReportPath $wsSetupTokenArguments
        if ($exitCode -eq 0) { $exitCode = $wsExitCode }
        # Separate users, tenants, sockets and reports. Both suites check for unexpected deliveries.
        $routing = @((Join-Path $ScriptDir "ws\ws-notifications.js"), "--http", "http://localhost:$HttpPort/Puma/graphql",
            "--ws", "ws://localhost:$WebSocketPort", "--env", $EnvironmentPath, "--junit", $WsNotificationsJUnitReportPath)
        $wsExitCode = Invoke-TestPair "WebSocket notification routing" $routing -Sequential:$Sequential -Foreground {
            Invoke-WsSuite "ws-group-contracts.js" "Group contract WebSocket isolation suite" $WsGroupContractsJUnitReportPath
        }
        if ($exitCode -eq 0) { $exitCode = $wsExitCode }
    }

    if ($Suite -in @('Full', 'Standard', 'NotificationCenter')) {
        # The notification center creates its own users and organizations, it needs nothing of the suites before it
        $centerExitCode = Invoke-NewmanSuite $NotificationCenterCollectionPath $NotificationCenterJUnitReportPath $NotificationCenterJsonReportPath "notification center suite"
        if ($exitCode -eq 0) { $exitCode = $centerExitCode }
        $wsExitCode = Invoke-WsSuite "ws-notification-center.js" "WebSocket notification center suite" $WsNotificationCenterJUnitReportPath
        if ($exitCode -eq 0) { $exitCode = $wsExitCode }
    }

    if ($Suite -in @('Full', 'Standard', 'WebSocket')) {
        # Changed permissions apply at once, told to the session too; with the usual lifetimes, a token expiring mid-case would hide it
        $wsExitCode = Invoke-WsSuite "ws-access-change.js" "Access change suite" $WsAccessChangeJUnitReportPath
        if ($exitCode -eq 0) { $exitCode = $wsExitCode }
    }

    if ($Suite -in @('Full', 'Sessions')) {
        # Short sessions, read by the server at its start: the token of a subscriber expires within the suite
        Stop-TestServer
        $null = Set-ServerSettings $SettingsPath (Get-ShortSessionSettings $JwtLifetime $SessionLifetime)
        Start-TestServer $ShortSessionServerStdOutPath $ShortSessionServerStdErrPath
        $lifetimeArguments = @("--jwt-lifetime", "$JwtLifetime", "--session-lifetime", "$SessionLifetime")
        $wsExitCode = Invoke-WsSuite "ws-token-expiry.js" "WebSocket token expiry suite" $WsTokenExpiryJUnitReportPath $lifetimeArguments
        if ($exitCode -eq 0) { $exitCode = $wsExitCode }
        $wsExitCode = Invoke-WsSuite "ws-session-security.js" "Session security suite" $WsSessionSecurityJUnitReportPath
        if ($exitCode -eq 0) { $exitCode = $wsExitCode }
    }
}
finally {
    if ($serverProcess -and -not $serverProcess.HasExited) {
        Write-Step "Stopping PumaServerPgTest.exe (PID $($serverProcess.Id))"
        Stop-Process -Id $serverProcess.Id -Force -ErrorAction SilentlyContinue
    }
    Stop-SimSmtp $simSmtpProcess
    if ($isSettingsChanged) {
        Start-Sleep -Seconds 1
        Restore-ServerSettings $SettingsPath $settingsBackup
    }
    $serverLock.ReleaseMutex()
    $serverLock.Dispose()
}

$serverLogs = @($ServerStdOutPath, $ServerStdErrPath)
if ($Suite -in @('Full', 'Sessions')) { $serverLogs += @($ShortSessionServerStdOutPath, $ShortSessionServerStdErrPath) }
if (-not (Test-ServerLogs $serverLogs) -and $exitCode -eq 0) { $exitCode = 1 }

if ($exitCode -eq 0) {
    Write-Host "`n$Suite tests passed." -ForegroundColor Green
} else {
    Write-Host "`n$Suite test run failed (exit code $exitCode)." -ForegroundColor Red
}

Write-Host ("[timing] {0} total {1:N3} s" -f $Suite, $runTimer.Elapsed.TotalSeconds)
exit $exitCode
