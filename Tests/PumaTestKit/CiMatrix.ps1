<#
.SYNOPSIS
    Emit the CI job matrix, run one job on a dedicated host or verify all job results.
.DESCRIPTION
    Schedule each Plan entry on a separate Windows machine with matching checkouts,
    test builds and private local PostgreSQL. Pass a unique build ID as RunId.
    Collect the five result JSON files in one directory and require Verify to pass.
    Publish JUnit XML from each job separately. Full remains the single-host equivalent.
.EXAMPLE
    .\CiMatrix.ps1 -Action Plan
.EXAMPLE
    .\CiMatrix.ps1 -Action Run -Job Puma-Standard -RunId $env:BUILD_ID -Results D:\ci\results
.EXAMPLE
    .\CiMatrix.ps1 -Action Verify -RunId $env:BUILD_ID -Results D:\ci\results
#>
param(
    [ValidateSet('Plan', 'Run', 'Verify')][string]$Action = 'Plan',
    [string]$Job,
    [string]$RunId,
    [string]$Results,
    [string]$PumaRoot = (Resolve-Path "$PSScriptRoot\..\..").Path,
    [string]$ProLifeRoot = (Join-Path (Split-Path $PumaRoot) 'ProLife'),
    [string]$BuildConfig = 'Release_Qt6_VC17_x64',
    [int]$DbPort = 5432
)
$ErrorActionPreference = 'Stop'
# Newman reports request counts at the root and can coalesce repeated assertions in XML.
# check-newman.cjs validates every request and assertion in the full JSON before this step.
$matrix = [ordered]@{
    'Puma-Standard' = @{
        main = 1729; 'contract-product-isolation' = 27; 'contracts-scale' = 11
        ws = 37; 'ws-notifications' = 26; 'notification-center' = 212
        'ws-notification-center' = 10; 'ws-group-contracts' = 16; 'ws-access-change' = 6
    }
    'Puma-Sessions' = @{ bootstrap = 2; 'ws-token-expiry' = 16; 'ws-session-security' = 7 }
    'ProLife-Standard' = @{ main = 1217; ws = 56; 'notification-center' = 69; 'ws-access-change' = 12 }
    'ProLife-SessionsToken' = @{ bootstrap = 2; 'ws-token-expiry-token' = 13; 'ws-session-security-token' = 13 }
    'ProLife-SessionsNoToken' = @{ bootstrap = 2; 'ws-token-expiry-notoken' = 12; 'ws-session-security-notoken' = 13 }
}

if ($Action -eq 'Plan') { $matrix.Keys | ConvertTo-Json; return }
if (-not $Results -or -not $RunId) { throw 'Results and a unique RunId are required' }

function Assert-JobResult($Name, $Result) {
    if ($Result.runId -cne $RunId -or $Result.job -cne $Name -or $Result.success -isnot [bool] -or !$Result.success) {
        throw "Failed or stale result for $Name"
    }
    foreach ($key in $matrix[$Name].Keys) {
        $count = $Result.counts.$key
        if (($count -isnot [int] -and $count -isnot [long]) -or $count -lt $matrix[$Name][$key]) {
            throw "$Name missing coverage for $key"
        }
    }
}

if ($Action -eq 'Verify') {
    foreach ($name in $matrix.Keys) {
        $file = Join-Path $Results "$name.json"
        Assert-JobResult $name (Get-Content -LiteralPath $file -Raw | ConvertFrom-Json)
    }
    Write-Host 'All five CI jobs passed.'
    return
}

if (!$Job -or !$matrix.Contains($Job)) { throw 'Select a job from Plan' }
$product, $suite = $Job.Split('-')
$root = if ($product -eq 'Puma') { $PumaRoot } else { $ProLifeRoot }
$dir = if ($product -eq 'Puma') { "$root\Tests\TenantApiPostman" } else { "$root\Tests\ProLifeApiPostman" }
$null = [IO.Directory]::CreateDirectory($Results)
$file = Join-Path $Results "$Job.json"
$result = @{ job = $Job; runId = $RunId; success = $false; counts = @{} }
$result | ConvertTo-Json | Set-Content -LiteralPath $file -Encoding UTF8
# The workers reset local databases. A server pointing elsewhere would invalidate isolation.
$settings = @{ 'Puma\Puma Server\PumaServerPgTestSettings.xml' = 'puma_test' }
if ($product -eq 'ProLife') {
    $settings['ProLife\ProLife Server\ProLifeServerTestSettings.xml'] = 'prolife_test'
}
foreach ($relative in $settings.Keys) {
    $xml = [xml](Get-Content -LiteralPath "$env:PUBLIC\ImagingTools\$relative" -Raw)
    $entries = $xml.SelectNodes('//*[@DatabaseName]')
    if ($settings[$relative] -notin @($entries | ForEach-Object { $_.DatabaseName })) {
        throw "Missing test database in $relative"
    }
    foreach ($entry in $entries) {
        if ($entry.Host -notin @('localhost','127.0.0.1') -or [int]$entry.Port -ne $DbPort -or
                $entry.DatabaseName -notin $settings.Values) {
            throw "Expected private local test databases on port $DbPort in $relative"
        }
    }
}
if (Get-Process PumaServerPgTest,ProLifeServerTest -ErrorAction SilentlyContinue) {
    throw 'Test servers are already running on this agent'
}
$started = [DateTime]::UtcNow
$runnerArgs = @('-RepoRoot', $root, '-BuildConfig', $BuildConfig, '-DbHost', '127.0.0.1', '-DbPort', $DbPort, '-Suite', $suite)
if ($product -eq 'ProLife') { $runnerArgs += @('-PumaRepoRoot', $PumaRoot) }
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$dir\Run-CiTests.ps1" @runnerArgs
if ($LASTEXITCODE -ne 0) { throw "$Job failed with exit code $LASTEXITCODE" }
foreach ($key in $matrix[$Job].Keys) {
    $suffix = if ($key -eq 'main') { '' } else { "-$key" }
    $report = Get-Item -LiteralPath "$dir\junit-report$suffix.xml"
    if ($report.LastWriteTimeUtc -lt $started) { throw "Stale JUnit report for $Job $key" }
    $xml = [xml](Get-Content -LiteralPath $report.FullName -Raw -Encoding UTF8)
    if ($xml.SelectSingleNode('//failure|//error|//skipped|//*[@failures>0 or @errors>0 or @skipped>0]')) {
        throw "Failed or skipped tests in $Job $key"
    }
    $cases = $xml.SelectNodes('/testsuites/testsuite/testcase').Count
    if (!$cases) { throw "Empty JUnit report for $Job $key" }
    $result.counts[$key] = if ($key -in @('main', 'bootstrap', 'notification-center')) {
        [int]$xml.testsuites.tests
    } else { $cases }
}
$result.success = $true
Assert-JobResult $Job $result
$result | ConvertTo-Json | Set-Content -LiteralPath $file -Encoding UTF8
