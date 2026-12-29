$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\TestStages.ps1"

function Assert-Rejected([scriptblock]$Operation, [string]$Expected) {
    try { & $Operation }
    catch {
        if ($_.Exception.Message -like "*$Expected*") { return }
        throw
    }
    throw "Expected failure: $Expected"
}

foreach ($sequential in $true, $false) {
    foreach ($case in @(@(0,0,0), @(7,0,7), @(0,9,9), @(7,9,7))) {
        $result = Invoke-TestPair 'exit codes' @('-e', "process.exit($($case[0]))") -Foreground {
            return $case[1]
        } -Sequential:$sequential
        if ($result -ne $case[2]) { throw "Stage failure lost: $case" }
    }
}
Assert-Rejected { Invoke-TestPair 'missing' @('-e','process.exit(0)') { } } 'missing exit code'
Assert-Rejected { Invoke-TestPair 'cleanup' @('-e','setTimeout(()=>{},60000)') { throw 'foreground failed' } } 'foreground failed'

$matrix = Join-Path $PSScriptRoot 'CiMatrix.ps1'
$plan = & $matrix -Action Plan | ConvertFrom-Json
if ($plan.Count -ne 3) { throw 'Unexpected CI plan' }
$dir = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$null = [IO.Directory]::CreateDirectory($dir)
try {
    $verify = { & $matrix -Action Verify -Results $dir -RunId 'sample' }
    Assert-Rejected $verify 'ProLife-Standard.json'
    $file = Join-Path $dir 'ProLife-Standard.json'
    $result = @{ job='ProLife-Standard'; runId='previous'; success=$true; counts=@{} }
    $result | ConvertTo-Json | Set-Content $file
    Assert-Rejected $verify 'stale'
    $result.runId = 'sample'
    $result | ConvertTo-Json | Set-Content $file
    Assert-Rejected $verify 'missing coverage'
}
finally {
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    Remove-Item -LiteralPath $dir
}
Write-Host 'Test stage checks passed.'
