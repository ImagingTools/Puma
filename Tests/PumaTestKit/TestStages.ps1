# Use a monotonic timer. Keep the native exit code as the only pipeline output.
function Invoke-TestProcess([string]$Stage, [string]$Program, [string[]]$ProcessArguments) {
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        & $Program @ProcessArguments | Out-Host
        return $LASTEXITCODE
    }
    finally {
        Write-Host ("[timing] {0} {1:N3} s" -f $Stage, $timer.Elapsed.TotalSeconds)
    }
}

# A runner resetting a different PostgreSQL instance would leave the server on stale data.
function Assert-TestDatabasePort([string]$SettingsFile, [int]$ExpectedPort, [string[]]$Names) {
    if (-not (Test-Path -LiteralPath $SettingsFile -PathType Leaf)) { return }
    $xml = New-Object System.Xml.XmlDocument
    $xml.Load($SettingsFile)
    foreach ($entry in $xml.SelectNodes('//*[@DatabaseName and @Port]')) {
        if ($entry.DatabaseName -in $Names -and [int]$entry.Port -gt 0 -and [int]$entry.Port -ne $ExpectedPort) {
            throw "PostgreSQL port mismatch for $($entry.DatabaseName) in $SettingsFile. Server uses $($entry.Port), runner uses $ExpectedPort. Check -DbPort before resetting databases."
        }
    }
}

# A listening socket alone does not mean the GraphQL handlers are ready.
function Test-ApiReady([string]$Product, [int]$Port) {
    $body = '{"query":"query GetApplicationInfo { GetApplicationInfo { applicationId } }"}'
    try {
        $info = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/$Product/graphql" -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 2
        return (-not $info.errors -and $info.data.GetApplicationInfo.applicationId -eq $Product)
    }
    catch {
        return $false
    }
}

# Both products own the same Puma process, settings and database on this host.
function Enter-TestServerLock {
    $mutex = [Threading.Mutex]::new($false, 'Global\ImagingTools.PumaServerPgTest.CI')
    try {
        try { $acquired = $mutex.WaitOne(0) }
        catch [Threading.AbandonedMutexException] { $acquired = $true }
        if (-not $acquired) { throw 'Another Puma or ProLife suite owns this host. Use a separate CI agent machine.' }
        return $mutex
    }
    catch {
        $mutex.Dispose()
        throw
    }
}

# Drain both output streams concurrently. Join before resetting servers or changing settings.
function Invoke-TestPair([string]$Title, [string[]]$NodeArguments, [scriptblock]$Foreground, [switch]$Sequential) {
    if ($Sequential) {
        $first = Invoke-TestProcess $Title node $NodeArguments
        $second = & $Foreground
    }
    else {
        $timer = [Diagnostics.Stopwatch]::StartNew()
        $quoted = foreach ($arg in $NodeArguments) {
            if ($arg.Contains('"') -or $arg.EndsWith('\')) { throw 'Invalid Node argument' }
            '"' + $arg + '"'
        }
        $start = [Diagnostics.ProcessStartInfo]::new((Get-Command node.exe).Source, ($quoted -join ' '))
        $start.UseShellExecute = $false
        $start.CreateNoWindow = $true
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        $start.StandardOutputEncoding = [Text.Encoding]::UTF8
        $start.StandardErrorEncoding = [Text.Encoding]::UTF8
        $start.WorkingDirectory = (Get-Location).Path
        $child = [Diagnostics.Process]::Start($start)
        try {
            $stdout = $child.StandardOutput.ReadToEndAsync()
            $stderr = $child.StandardError.ReadToEndAsync()
            $second = & $Foreground
            if (-not $child.WaitForExit(300000)) { throw "$Title did not finish" }
            $first = $child.ExitCode
            Write-Host $stdout.GetAwaiter().GetResult()
            $diagnostics = $stderr.GetAwaiter().GetResult()
            if ($diagnostics) { Write-Host $diagnostics -ForegroundColor Red }
            Write-Host ("[timing] {0} pair {1:N3} s" -f $Title, $timer.Elapsed.TotalSeconds)
        }
        finally {
            if (-not $child.HasExited) { $child.Kill(); $child.WaitForExit() }
            $child.Dispose()
        }
    }
    if ($first -isnot [int] -or $second -isnot [int]) { throw "$Title missing exit code" }
    if ($first -ne 0) { return $first }
    return $second
}
