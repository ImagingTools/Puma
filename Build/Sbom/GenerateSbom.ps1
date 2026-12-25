<#
.SYNOPSIS
    Generate the SBOM of a Puma build (SPDX 2.3, JSON).

.DESCRIPTION
    The exact versions come from the build: Config/CMake/PumaSbom.cmake writes them at configure time into
    components.json (Qt, OpenSSL, libpq, ImtCore, ACF, ... as CMake found them). Supplier, license, description, CPE
    and the dependencies between the components come from the curated list Docs/SBOM.json, matched by name.

      components.json: [{"name": "Qt", "version": "6.8.3"}, {"name": "CMake", "version": "3.29.2"}, ...]

    Runs with Windows PowerShell 5.1 and PowerShell 7 (pwsh) on Windows and Linux. See Docs/Security/Sbom.md.

.PARAMETER Components
    components.json written by Config/CMake/PumaSbom.cmake.

.PARAMETER Component
    Version of a component, NAME=VERSION; overrides components.json. Several values separated by commas, e.g.
    -Component SQLite=3.45.1,OpenSSL=3.0.15

.PARAMETER Curated
    Curated list (default: Docs/SBOM.json).

.PARAMETER ProductVersion
    Version of Puma, e.g. 1.0.1.

.PARAMETER Output
    SPDX JSON file to write.

.PARAMETER Strict
    Fail (exit code 1, nothing written) if a runtime component of the curated list has no exact version.
#>
param(
    [string]$Components,
    [string[]]$Component = @(),
    [string]$Curated = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'Docs/SBOM.json'),
    [string]$ProductVersion,
    [string]$Output,
    [switch]$Strict
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$SpdxVersion = 'SPDX-2.3'
$NamespaceBase = 'https://github.com/ImagingTools/Puma/sbom'
$ProductId = 'SPDXRef-Package-Puma'

# A version is exact if it has no range or wildcard parts
$RangePattern = '[\[\]\*<>~^]|\bor\b|\blater\b|\bhigher\b|\.x\b'

function Test-ExactVersion([object]$Version) {
    if ($null -eq $Version) { return $false }
    $text = [string]$Version
    if ($text.Length -eq 0) { return $false }
    if (@('unknown', 'noassertion') -contains $text.Trim().ToLowerInvariant()) { return $false }
    return -not ($text -match $RangePattern)
}

function Get-SpdxId([string]$Name) {
    return 'SPDXRef-Package-' + ($Name -replace '[^A-Za-z0-9.\-]', '-')
}

function Get-Field([object]$Object, [string]$Name, [object]$Default = $null) {
    if ($null -eq $Object) { return $Default }
    $property = $Object.PSObject.Properties[$Name]
    if ($null -eq $property -or $null -eq $property.Value) { return $Default }
    return $property.Value
}

function Get-SortedOrdinal([object]$Items) {
    $array = [string[]]@($Items | ForEach-Object { $_ })
    [Array]::Sort($array, [StringComparer]::Ordinal)
    return $array
}

# The curated list (an SPDX document such as Docs/SBOM.json)
function Read-Curated([object]$Document) {
    $curated = @{
        Document   = $Document
        Packages   = [ordered]@{}   # lower-case name -> package
        BuildTools = @{}
        DependsOn  = @{}            # lower-case name -> lower-case names
        Product    = $null
        ProductKey = 'puma'
    }
    $names = @{}
    foreach ($package in @(Get-Field $Document 'packages' @())) {
        $key = ([string]$package.name).ToLowerInvariant()
        $curated.Packages[$key] = $package
        $names[[string]$package.SPDXID] = $key
        if ($null -eq $curated.Product -and $package.SPDXID -eq $ProductId) {
            $curated.Product = $package
            $curated.ProductKey = $key
        }
    }
    foreach ($relationship in @(Get-Field $Document 'relationships' @())) {
        $source = $names[[string](Get-Field $relationship 'spdxElementId' '')]
        $target = $names[[string](Get-Field $relationship 'relatedSpdxElement' '')]
        $kind = Get-Field $relationship 'relationshipType'
        if ($kind -eq 'BUILD_TOOL_OF' -and $source) {
            $curated.BuildTools[$source] = $true
        } elseif ($kind -eq 'DEPENDS_ON' -and $source -and $target) {
            if (-not $curated.DependsOn.ContainsKey($source)) { $curated.DependsOn[$source] = @{} }
            $curated.DependsOn[$source][$target] = $true
        }
    }
    return $curated
}

function Get-RuntimeKeys($Curated) {
    return @($Curated.Packages.Keys | Where-Object { $_ -ne $Curated.ProductKey -and -not $Curated.BuildTools.ContainsKey($_) })
}

function New-SbomPackage([string]$Name, [object]$Version, $Curated) {
    $source = $Curated.Packages[$Name.ToLowerInvariant()]
    $packageName = [string](Get-Field $source 'name' $Name)
    $package = [ordered]@{
        SPDXID           = Get-SpdxId $packageName
        name             = $packageName
        versionInfo      = $(if ($Version) { [string]$Version } else { 'NOASSERTION' })
        supplier         = Get-Field $source 'supplier' 'NOASSERTION'
        downloadLocation = Get-Field $source 'downloadLocation' 'NOASSERTION'
        filesAnalyzed    = $false
        licenseConcluded = Get-Field $source 'licenseConcluded' 'NOASSERTION'
        licenseDeclared  = Get-Field $source 'licenseDeclared' 'NOASSERTION'
        copyrightText    = Get-Field $source 'copyrightText' 'NOASSERTION'
    }

    $references = New-Object System.Collections.Generic.List[object]
    $hasPurl = $false
    foreach ($reference in @(Get-Field $source 'externalRefs' @())) {
        $locator = [string]$reference.referenceLocator
        $type = Get-Field $reference 'referenceType'
        if ($type -eq 'purl') {
            $hasPurl = $true
            $locator = $locator.Split('@')[0] + $(if ($Version) { "@$Version" } else { '' })
        } elseif ($type -eq 'cpe23Type' -and $Version) {
            $parts = $locator.Split(':')
            if ($parts.Length -gt 5) {
                $parts[5] = [string]$Version
                $locator = $parts -join ':'
            }
        }
        $copy = [ordered]@{}
        foreach ($property in $reference.PSObject.Properties) { $copy[$property.Name] = $property.Value }
        $copy['referenceLocator'] = $locator
        $references.Add($copy)
    }
    if (-not $hasPurl) {
        $key = $packageName.ToLowerInvariant() -creplace '[^a-z0-9.\-]', ''
        $references.Insert(0, [ordered]@{
            referenceCategory = 'PACKAGE-MANAGER'
            referenceType     = 'purl'
            referenceLocator  = "pkg:generic/$key" + $(if ($Version) { "@$Version" } else { '' })
        })
    }
    $package['externalRefs'] = $references

    foreach ($field in 'description', 'comment') {
        $value = Get-Field $source $field
        if ($value) { $package[$field] = $value }
    }

    return $package
}

# Make the SPDX document from the versions (lower-case name -> version) and the curated list.
# Returns @{ Document = <document or $null>; Problems = <list> }.
function New-SbomDocument([string]$ProductVersion, [hashtable]$Versions, $Curated, [bool]$Strict) {
    $problems = New-Object System.Collections.Generic.List[string]

    foreach ($key in Get-RuntimeKeys $Curated) {
        $version = $Versions[$key]
        $name = $Curated.Packages[$key].name
        if (-not $version) {
            $problems.Add("${name}: no version found by the build (give -Component $name=<version>)")
        } elseif (-not (Test-ExactVersion $version)) {
            $problems.Add("${name}: version '$version' is not exact")
        }
    }

    if ($Strict -and $problems.Count -gt 0) {
        return @{ Document = $null; Problems = $problems }
    }

    $product = New-SbomPackage ([string](Get-Field $Curated.Product 'name' 'Puma')) $ProductVersion $Curated
    $product['SPDXID'] = $ProductId
    $product['primaryPackagePurpose'] = 'APPLICATION'
    $packages = New-Object System.Collections.Generic.List[object]
    $packages.Add($product)

    # Every component of the curated list, plus the ones the build added that the list does not know
    $keys = New-Object System.Collections.Generic.List[string]
    foreach ($key in $Curated.Packages.Keys) {
        if ($key -ne $Curated.ProductKey) { $keys.Add($key) }
    }
    $unknown = @($Versions.Keys | Where-Object { -not $Curated.Packages.Contains($_) -and $_ -ne $Curated.ProductKey })
    if ($unknown.Count -gt 0) {
        foreach ($key in Get-SortedOrdinal $unknown) { $keys.Add($key) }
    }

    $ids = @{}
    foreach ($key in $keys) {
        $name = [string](Get-Field $Curated.Packages[$key] 'name' $key)
        $package = New-SbomPackage $name $Versions[$key] $Curated
        $ids[$key] = $package['SPDXID']
        $packages.Add($package)
    }

    $relationships = New-Object System.Collections.Generic.List[object]
    $relationships.Add([ordered]@{ spdxElementId = 'SPDXRef-DOCUMENT'; relationshipType = 'DESCRIBES'; relatedSpdxElement = $ProductId })
    foreach ($key in $keys) {
        if ($Curated.BuildTools.ContainsKey($key)) {
            $relationships.Add([ordered]@{ spdxElementId = $ids[$key]; relationshipType = 'BUILD_TOOL_OF'; relatedSpdxElement = $ProductId })
        }
    }
    if ($Curated.DependsOn.Count -gt 0) {
        foreach ($source in Get-SortedOrdinal @($Curated.DependsOn.Keys)) {
            $sourceId = $(if ($source -eq $Curated.ProductKey) { $ProductId } else { $ids[$source] })
            foreach ($target in Get-SortedOrdinal @($Curated.DependsOn[$source].Keys)) {
                if ($sourceId -and $ids.ContainsKey($target)) {
                    $relationships.Add([ordered]@{ spdxElementId = $sourceId; relationshipType = 'DEPENDS_ON'; relatedSpdxElement = $ids[$target] })
                }
            }
        }
    }
    # A component the curated list does not know: a direct dependency, to be described in Docs/SBOM.json
    foreach ($key in $keys) {
        if (-not $Curated.Packages.Contains($key)) {
            $relationships.Add([ordered]@{ spdxElementId = $ProductId; relationshipType = 'DEPENDS_ON'; relatedSpdxElement = $ids[$key] })
        }
    }

    # Every LicenseRef- in a license expression must be declared, or the document is not valid SPDX
    $licenses = New-Object System.Collections.Generic.List[object]
    $declared = @{}
    foreach ($info in @(Get-Field $Curated.Document 'hasExtractedLicensingInfos' @())) {
        $licenses.Add($info)
        $declared[[string]$info.licenseId] = $true
    }
    foreach ($package in $packages) {
        foreach ($field in 'licenseConcluded', 'licenseDeclared') {
            foreach ($match in [regex]::Matches([string]$package[$field], 'LicenseRef-[A-Za-z0-9.\-]+')) {
                $reference = $match.Value
                if (-not $declared.ContainsKey($reference)) {
                    $declared[$reference] = $true
                    $licenses.Add([ordered]@{
                        licenseId     = $reference
                        name          = $reference
                        extractedText = "License of the package $($package['name']), see its distribution."
                    })
                }
            }
        }
    }

    $created = [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture)
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $packages -Depth 20 -Compress))
        $fingerprint = (-join ($sha.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') })).Substring(0, 16)
    } finally {
        $sha.Dispose()
    }

    $document = [ordered]@{
        spdxVersion       = $SpdxVersion
        dataLicense       = 'CC0-1.0'
        SPDXID            = 'SPDXRef-DOCUMENT'
        name              = "Puma $ProductVersion"
        documentNamespace = "$NamespaceBase/$ProductVersion-$fingerprint-$([guid]::NewGuid())"
        creationInfo      = [ordered]@{
            created  = $created
            creators = @('Organization: ImagingTools GmbH', 'Tool: Puma-GenerateSbom')
        }
        packages          = $packages
        relationships     = $relationships
    }
    if ($licenses.Count -gt 0) {
        $document['hasExtractedLicensingInfos'] = $licenses
    }

    return @{ Document = $document; Problems = $problems }
}

function Read-JsonFile([string]$Path) {
    return [IO.File]::ReadAllText((Resolve-Path -LiteralPath $Path).ProviderPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
}

# Dot-sourced (e.g. by the tests): only define the functions
if ($MyInvocation.InvocationName -eq '.') {
    return
}

if (-not $ProductVersion) { [Console]::Error.WriteLine('ERROR: -ProductVersion is required'); exit 2 }
if (-not $Output) { [Console]::Error.WriteLine('ERROR: -Output is required'); exit 2 }

$curatedList = Read-Curated (Read-JsonFile $Curated)

$versions = @{}
if ($Components) {
    foreach ($item in (Read-JsonFile $Components)) {
        $version = Get-Field $item 'version'
        if ($version) {
            $versions[([string]$item.name).ToLowerInvariant()] = [string]$version
        }
    }
}
foreach ($value in @($Component | ForEach-Object { $_ -split ',' } | Where-Object { $_ })) {
    $separator = $value.IndexOf('=')
    if ($separator -lt 0) {
        [Console]::Error.WriteLine("ERROR: -Component: expected NAME=VERSION, got '$value'")
        exit 2
    }
    $versions[$value.Substring(0, $separator).Trim().ToLowerInvariant()] = $value.Substring($separator + 1).Trim()
}

$result = New-SbomDocument $ProductVersion $versions $curatedList $Strict.IsPresent

foreach ($problem in $result.Problems) {
    [Console]::Error.WriteLine($(if ($Strict) { 'ERROR: ' } else { 'WARNING: ' }) + $problem)
}

if ($null -eq $result.Document) {
    exit 1
}

$outputPath = [IO.Path]::GetFullPath($(if ([IO.Path]::IsPathRooted($Output)) { $Output } else { Join-Path (Get-Location).ProviderPath $Output }))
$outputDirectory = Split-Path -Parent $outputPath
if ($outputDirectory -and -not (Test-Path -LiteralPath $outputDirectory)) {
    New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
}
$json = (ConvertTo-Json -InputObject $result.Document -Depth 20) -replace "`r`n", "`n"
[IO.File]::WriteAllText($outputPath, $json + "`n", (New-Object Text.UTF8Encoding $false))

Write-Output "Written $Output ($($result.Document['packages'].Count) packages)"
exit 0
