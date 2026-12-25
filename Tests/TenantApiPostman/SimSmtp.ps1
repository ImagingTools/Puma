# SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
<#
    The simulated SMTP server of ImtCore (Tests/NodeTestKit/sims/sim-smtp.mjs) for the API suites.

    The test servers mail to it (SimSmtpClient on 127.0.0.1:17796), and the suites read the codes of
    self-registrations from its control port (GET http://127.0.0.1:17797/sim/messages?to=<address>).
    Dot-sourced by the runners of Puma and of ProLife.
#>

function Resolve-ImtCoreRoot([string]$PumaRoot) {
    if (-not [string]::IsNullOrWhiteSpace($env:IMTCOREDIR)) {
        return $env:IMTCOREDIR
    }

    # The same fallback as PumaEnv.cmake: ImtCore next to Puma
    return (Join-Path $PumaRoot "..\ImtCore")
}

function Start-SimSmtp(
        [string]$ImtCoreRoot,
        [string]$LogPath,
        [int]$ControlPort = 17797,
        [int]$SmtpPort = 17796,
        [int]$StartupTimeoutSeconds = 30) {
    $simScript = Join-Path $ImtCoreRoot "Tests\NodeTestKit\sims\sim-smtp.mjs"
    if (-not (Test-Path $simScript)) {
        throw "Simulated SMTP server not found: $simScript (set IMTCOREDIR to the ImtCore checkout)"
    }

    # A sim left over from an aborted run would keep the ports and the messages of that run
    Get-NetTCPConnection -LocalPort $SmtpPort, $ControlPort -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object {
            $owner = Get-Process -Id $_ -ErrorAction SilentlyContinue
            if ($owner -and $owner.ProcessName -eq "node") {
                Write-Host "Killing the simulated SMTP server left over (PID $($owner.Id))"
                Stop-Process -Id $owner.Id -Force -ErrorAction SilentlyContinue
            }
        }

    Write-Host "Starting the simulated SMTP server: $simScript (SMTP $SmtpPort, control $ControlPort)"
    $process = Start-Process -FilePath "node" -PassThru -WindowStyle Hidden `
        -ArgumentList @("`"$simScript`"", "--port", $ControlPort, "--smtp-port", $SmtpPort) `
        -RedirectStandardOutput $LogPath `
        -RedirectStandardError "$LogPath.err"

    # The control port opens only once SMTP listens
    $deadline = (Get-Date).AddSeconds($StartupTimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if ($process.HasExited) {
            throw "The simulated SMTP server exited (exit code $($process.ExitCode)), see $LogPath.err"
        }
        try {
            Invoke-RestMethod -Uri "http://127.0.0.1:$ControlPort/sim/messages" -TimeoutSec 2 | Out-Null
            Write-Host "The simulated SMTP server is ready (PID $($process.Id))"
            return $process
        }
        catch {
            Start-Sleep -Milliseconds 250
        }
    }

    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    throw "The simulated SMTP server did not open port $ControlPort within $StartupTimeoutSeconds seconds"
}

function Stop-SimSmtp($process) {
    if ($process -and -not $process.HasExited) {
        Write-Host "Stopping the simulated SMTP server (PID $($process.Id))"
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    }
}
