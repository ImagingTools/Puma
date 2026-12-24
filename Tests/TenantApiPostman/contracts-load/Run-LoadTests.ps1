# SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
<#
.SYNOPSIS
    The load suite of the contracts (ImtCore Docs/Organizations/PeopleContractsPlan.ru.md, 7.5): seeds a database of
    its own, measures the target times on it and checks the plans of the queries.

.DESCRIPTION
    PumaServerPgTest.exe runs on the database DbName (puma_load by default) of the local PostgreSQL; its settings file
    gets the database, long sessions and no backups for the run and is restored afterwards (the settings of the schema
    with it, see ServerSettings.ps1). A new database is seeded by seed.js (about 10 minutes); an existing seeded one is
    measured again, -Reseed drops it first. Then:
      1. run.js measures the times on a restarted server (warm requests, the median against the target);
      2. auto_explain is switched on for the database only, the server is restarted, run.js --explain reads every
         query once and fails on a plan that scans a big table. auto_explain is switched off afterwards.
    The reports are contracts-load-report.json and contracts-load-explain.json, the JUnit files junit-report-contracts-load*.xml.
    The log of PostgreSQL must be readable here: its directory is read from the server.

.EXAMPLE
    .\Run-LoadTests.ps1 -BuildConfig Debug_Qt6_VC17_x64
#>
param(
    [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path,
    [string]$BuildConfig = "Release_Qt6_VC17_x64",
    [int]$HttpPort = 17788,
    [string]$DbName = "puma_load",
    [string]$DbHost = "localhost",
    [int]$DbPort = 5432,
    [string]$DbUser = "postgres",
    [string]$DbPassword = "root",
    [string]$PsqlPath = "",
    [string]$SettingsPath = (Join-Path $env:PUBLIC "ImagingTools\Puma\Puma Server\PumaServerPgTestSettings.xml"),
    [switch]$Reseed,
    [switch]$SkipExplain,
    # Only the measurements whose names contain this text (case ignored), e.g. while one of them is being fixed
    [string]$Only = "",
    [switch]$SkipMeasure,
    # Instead of the seed and the measurements: creator.js on a database without users
    [switch]$Creator,
    [string[]]$CreatorArguments = @(),
    [int]$StartupTimeoutSeconds = 120
)

$ErrorActionPreference = "Stop"
$suiteDir = $PSScriptRoot
$testsDir = Split-Path -Parent $suiteDir
. (Join-Path $testsDir "ServerSettings.ps1")

$serverExe = Join-Path $RepoRoot "Bin\$BuildConfig\PumaServerPgTest.exe"
$httpUrl = "http://localhost:$HttpPort/Puma/graphql"
$serverProcess = $null

if ([string]::IsNullOrWhiteSpace($PsqlPath)) {
    $PsqlPath = (Get-ChildItem "$env:ProgramFiles\PostgreSQL\*\bin\psql.exe" -ErrorAction SilentlyContinue |
        Sort-Object { [int]([regex]::Match($_.Directory.Parent.Name, '\d+').Value) } -Descending | Select-Object -First 1).FullName
}

# No double quotes in $Statement: PowerShell 5.1 drops them from the arguments of a native command
function Invoke-Psql([string]$Statement, [string]$Database = "postgres") {
    $env:PGPASSWORD = $DbPassword
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $output = & $PsqlPath -h $DbHost -p $DbPort -U $DbUser -d $Database -v ON_ERROR_STOP=1 -At -c $Statement 2>&1
        if ($LASTEXITCODE -ne 0) { throw "psql failed: $Statement`n$output" }
        return $output
    }
    finally {
        $ErrorActionPreference = $previous
        Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
    }
}

function Stop-Server {
    Get-Process -Name "PumaServerPgTest" -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.Id -Force }
    Start-Sleep -Seconds 2
}

function Start-Server([string]$Tag) {
    $workDir = Split-Path -Parent $serverExe
    # To files: the Debug CRT writing to a hidden console stalls the server under load
    $script:serverProcess = Start-Process -FilePath $serverExe -WorkingDirectory $workDir -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $testsDir "server-load-$Tag-stdout.log") -RedirectStandardError (Join-Path $testsDir "server-load-$Tag-stderr.log")
    $deadline = (Get-Date).AddSeconds($StartupTimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if ($script:serverProcess.HasExited) { throw "PumaServerPgTest.exe exited (code $($script:serverProcess.ExitCode))" }
        if (Test-NetConnection -ComputerName "localhost" -Port $HttpPort -WarningAction SilentlyContinue -InformationLevel Quiet) { return }
        Start-Sleep -Milliseconds 500
    }
    throw "The server did not open port $HttpPort in $StartupTimeoutSeconds s"
}

function Invoke-Node([string]$Script, [string[]]$Arguments) {
    if ($Only) { $Arguments += @("--only", $Only) }
    # stderr of a native command is no failure in PowerShell 5.1 only under Continue: the exit code decides
    $ErrorActionPreference = "Continue"
    & node (Join-Path $suiteDir $Script) --http $httpUrl --db-host $DbHost --db-port $DbPort --db-user $DbUser --db-password $DbPassword --db-name $DbName --psql $PsqlPath @Arguments | Out-Host
    return $LASTEXITCODE
}

$settingsBackup = $null
$exitCode = 1
try {
    # The suites share the modules of the folder of the tests (ws-lib needs ws)
    if (-not (Test-Path (Join-Path $testsDir "node_modules\ws"))) {
        Push-Location $testsDir
        $ErrorActionPreference = "Continue"
        try { & npm install --no-audit --no-fund 2>&1 | Out-Host } finally { Pop-Location; $ErrorActionPreference = "Stop" }
        if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
    }

    Stop-Server
    $settingsBackup = Set-ServerSettings $SettingsPath @{
        Database = @{ DatabaseAccessSettings = @{ Host = $DbHost; Port = "$DbPort"; DatabaseName = $DbName; UserName = $DbUser; Password = $DbPassword; DatabasePath = ""; DatabaseConnectionFlags = "noSecurity" } }
        Sessions = @{ AccessTokenLifetime = @{ Text = "3600" }; SessionLifetime = @{ Text = "86400" } }
        # A server backs its database up when it starts (BackupOnStart) if the backups have an interval, whatever their
        # start time: no interval, not a copy of 100 000 users at each start of the suite. The start time stays: without
        # it the settings file cannot be loaded ("No attribute 'StartTime' found")
        Backup = @{ SchedulerParams = @{ Interval = "0"; StartTime = "01-01-2100 04:00" }; BackupFolder = @{ Path = (Join-Path $env:TEMP "contracts-load-backup") } }
    }

    $exists = (Invoke-Psql "SELECT 1 FROM pg_database WHERE datname = '$DbName'") -eq "1"
    if ($Reseed -and $exists) {
        Invoke-Psql "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$DbName' AND pid <> pg_backend_pid();" | Out-Null
        Invoke-Psql "DROP DATABASE $DbName;" | Out-Null
        $exists = $false
    }
    if ($Creator) {
        Write-Host "=== Contracts with the users of the creator on $DbName" -ForegroundColor Cyan
        Start-Server "creator"
        $creatorCode = Invoke-Node "creator.js" $CreatorArguments
        $SkipMeasure = $true
        $SkipExplain = $true
    }

    $seeded = $exists -and ((Invoke-Psql "SELECT to_regclass(quote_ident('LoadFixture')) IS NOT NULL" $DbName) -eq "t")
    Invoke-Psql "DO `$`$BEGIN IF EXISTS (SELECT 1 FROM pg_database WHERE datname = '$DbName') THEN EXECUTE 'ALTER DATABASE $DbName RESET ALL'; END IF; END`$`$;" | Out-Null

    if (-not $seeded -and -not $Creator) {
        Write-Host "=== Seeding $DbName" -ForegroundColor Cyan
        Start-Server "seed"
        $exitCode = Invoke-Node "seed.js" @()
        if ($exitCode -ne 0) { throw "The seed failed" }
        Stop-Server
    }

    $exitCode = 0
    if ($Creator) { $exitCode = $creatorCode }
    if (-not $SkipMeasure) {
        Write-Host "=== Measuring" -ForegroundColor Cyan
        Start-Server "measure"
        $exitCode = Invoke-Node "run.js" @()
        Stop-Server
    }

    if (-not $SkipExplain) {
        Write-Host "=== Plans" -ForegroundColor Cyan
        $dataDir = Invoke-Psql "SHOW data_directory"
        $logDir = Invoke-Psql "SHOW log_directory"
        if (-not [System.IO.Path]::IsPathRooted($logDir)) { $logDir = Join-Path $dataDir $logDir }
        Invoke-Psql "ALTER DATABASE $DbName SET session_preload_libraries = 'auto_explain';" | Out-Null
        Invoke-Psql "ALTER DATABASE $DbName SET auto_explain.log_min_duration = 0;" | Out-Null
        Invoke-Psql "ALTER DATABASE $DbName SET auto_explain.log_format = 'json';" | Out-Null
        Start-Server "explain"
        $explainCode = Invoke-Node "run.js" @("--explain", "--pg-log-dir", $logDir)
        if ($exitCode -eq 0) { $exitCode = $explainCode }
    }
}
finally {
    Stop-Server
    Invoke-Psql "DO `$`$BEGIN IF EXISTS (SELECT 1 FROM pg_database WHERE datname = '$DbName') THEN EXECUTE 'ALTER DATABASE $DbName RESET ALL'; END IF; END`$`$;" | Out-Null
    if ($null -ne $settingsBackup) { Restore-ServerSettings $SettingsPath $settingsBackup }
}

exit $exitCode
