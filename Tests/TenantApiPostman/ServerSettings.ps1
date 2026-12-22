# SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
<#
.SYNOPSIS
    Dot-sourced by the CI runners: puts groups of settings into the settings
    file of a test server for one run and restores the file afterwards.

.DESCRIPTION
    A server reads its settings file at start; a group missing from the file
    keeps its defaults. Set-ServerSettings replaces the named groups only, so
    the database and the ports in the file stay as they are.

    $Groups maps a group id to its parameters, each a map of the attributes the
    settings file holds for it:

        @{ Sessions = @{ AccessTokenLifetime = @{ Text = "20" } } }

    The settings described by the schema (Partitura/PumaVoce.arp/PumaSettings.schema.json,
    e.g. the sessions) are kept in the file of the same name with the extension .json
    next to it; without that file the server takes them from this file at its start.
    Set-ServerSettings therefore removes it, and Restore-ServerSettings puts it back.
#>

# The settings file of the schema next to the ACF settings file
function Get-SchemaSettingsPath([string]$Path) {
    return [System.IO.Path]::ChangeExtension($Path, ".json")
}

function Set-ServerSettings([string]$Path, [hashtable]$Groups) {
    # The original bytes of both files, $null for a file that did not exist
    $backup = [pscustomobject]@{ Xml = $null; Json = $null }
    $document = New-Object System.Xml.XmlDocument
    if (Test-Path $Path) {
        $backup.Xml = [System.IO.File]::ReadAllBytes($Path)
        $document.Load($Path)
    }
    else {
        $document.LoadXml('<?xml version="1.0" encoding="UTF-8"?><Acf><AcfHeader><VersionInfos><Version Id="0" Number="6435" Description="ACF"/></VersionInfos></AcfHeader><Parameters/></Acf>')
    }

    $parameters = $document.SelectSingleNode('/Acf/Parameters')
    if ($null -eq $parameters) {
        $parameters = $document.DocumentElement.AppendChild($document.CreateElement('Parameters'))
    }

    foreach ($groupId in $Groups.Keys) {
        $existing = $parameters.SelectSingleNode("Parameter[@Id='$groupId']")
        if ($null -ne $existing) {
            [void]$parameters.RemoveChild($existing)
        }

        $group = $document.CreateElement('Parameter')
        $group.SetAttribute('Id', $groupId)
        $groupParameters = $group.AppendChild($document.CreateElement('Parameters'))
        foreach ($parameterId in $Groups[$groupId].Keys) {
            $parameter = $document.CreateElement('Parameter')
            $parameter.SetAttribute('Id', $parameterId)
            $attributes = $Groups[$groupId][$parameterId]
            foreach ($name in $attributes.Keys) {
                $parameter.SetAttribute($name, [string]$attributes[$name])
            }
            [void]$groupParameters.AppendChild($parameter)
        }
        [void]$parameters.AppendChild($group)
    }

    $directory = Split-Path -Parent $Path
    if (-not (Test-Path $directory)) {
        New-Item -ItemType Directory -Force $directory | Out-Null
    }
    $document.Save($Path)
    Write-Host "Settings $($Groups.Keys -join ', ') written to $Path"

    # The values of the schema are taken from the ACF settings file again
    $schemaSettingsPath = Get-SchemaSettingsPath $Path
    if (Test-Path $schemaSettingsPath) {
        $backup.Json = [System.IO.File]::ReadAllBytes($schemaSettingsPath)
        Remove-Item -Path $schemaSettingsPath -Force
        Write-Host "Removed $schemaSettingsPath, the server takes the settings from $Path"
    }

    return $backup
}

function Restore-File([string]$Path, $Bytes) {
    if ($null -eq $Bytes) {
        Remove-Item -Path $Path -Force -ErrorAction SilentlyContinue
    }
    else {
        [System.IO.File]::WriteAllBytes($Path, $Bytes)
    }
}

function Restore-ServerSettings([string]$Path, $Backup) {
    $xmlBytes = $null
    $jsonBytes = $null
    if ($null -ne $Backup) {
        $xmlBytes = $Backup.Xml
        $jsonBytes = $Backup.Json
    }
    Restore-File $Path $xmlBytes
    Restore-File (Get-SchemaSettingsPath $Path) $jsonBytes
    Write-Host "Settings restored: $Path"
}

# Lifetimes of the short sessions the token expiry suites run with
function Get-ShortSessionSettings([int]$JwtLifetime, [int]$SessionLifetime) {
    return @{
        Sessions = @{
            AccessTokenLifetime = @{ Text = "$JwtLifetime" }
            SessionLifetime = @{ Text = "$SessionLifetime" }
        }
    }
}
