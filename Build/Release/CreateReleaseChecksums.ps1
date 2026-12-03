<#
.SYNOPSIS
    Write the SHA-256 checksums of the release files and sign them.

.DESCRIPTION
    Writes SHA256SUMS (the format of sha256sum: "<hash>  <file>") for every file in the release directory.
    With -GpgKey the file is signed with a detached, ASCII-armored OpenPGP signature (SHA256SUMS.asc).
    The release refuses to go out without a signature unless -AllowUnsigned is given.

    Publish SHA256SUMS and SHA256SUMS.asc next to the files of the release.
    See Docs/Security/ReleaseIntegrity.md.

.EXAMPLE
    .\CreateReleaseChecksums.ps1 -ReleaseDir ..\..\Release\1.0.1 -GpgKey security@imagingtools.de
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$ReleaseDir,

    [string]$GpgKey,

    [switch]$AllowUnsigned
)

$ErrorActionPreference = 'Stop'

$dir = (Resolve-Path -LiteralPath $ReleaseDir).Path
$sumsPath = Join-Path $dir 'SHA256SUMS'
$signaturePath = "$sumsPath.asc"

$files = Get-ChildItem -LiteralPath $dir -File |
    Where-Object { $_.Name -ne 'SHA256SUMS' -and $_.Name -ne 'SHA256SUMS.asc' } |
    Sort-Object Name

if ($files.Count -eq 0) {
    throw "No files in $dir"
}

# Windows executables and installers must carry a valid Authenticode signature
foreach ($file in $files) {
    if ($file.Extension -in '.exe', '.msi', '.dll') {
        $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
        if ($signature.Status -ne 'Valid') {
            if ($AllowUnsigned) {
                Write-Warning "$($file.Name) has no valid Authenticode signature ($($signature.Status))"
            }
            else {
                throw "$($file.Name) has no valid Authenticode signature ($($signature.Status)). Build it with BuildInstaller.bat and signing configured (Docs/Security/CodeSigningCertificate.md)."
            }
        }
    }
}

$lines = foreach ($file in $files) {
    $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $($file.Name)"
}

# LF line endings and no BOM, so that sha256sum -c reads the file on Linux too
[System.IO.File]::WriteAllText($sumsPath, (($lines -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Written $sumsPath ($($files.Count) files)"

if ($GpgKey) {
    if (Test-Path -LiteralPath $signaturePath) {
        Remove-Item -LiteralPath $signaturePath
    }

    & gpg --batch --yes --local-user $GpgKey --armor --detach-sign --output $signaturePath $sumsPath
    if ($LASTEXITCODE -ne 0) {
        throw "gpg failed with exit code $LASTEXITCODE"
    }

    & gpg --batch --verify $signaturePath $sumsPath
    if ($LASTEXITCODE -ne 0) {
        throw "The new signature does not verify"
    }

    Write-Host "Written $signaturePath"
}
elseif (-not $AllowUnsigned) {
    throw "No -GpgKey given: SHA256SUMS is not signed. Use -AllowUnsigned for a test build only."
}
else {
    Write-Warning 'SHA256SUMS is not signed. Do not publish this as a release.'
}
