# Tests of Build/Sbom/GenerateSbom.ps1 (Pester 5). Run: Invoke-Pester Tests/Sbom

BeforeAll {
    $script:Generator = Join-Path $PSScriptRoot '../../Build/Sbom/GenerateSbom.ps1'
    . $script:Generator

    # What Config/CMake/PumaSbom.cmake writes for a complete build
    $script:AllComponents = @(
        @{ name = 'Qt'; version = '6.8.3' },
        @{ name = 'OpenSSL'; version = '3.0.15' },
        @{ name = 'libpq'; version = '15.5' },
        @{ name = 'SQLite'; version = '3.45.1' },
        @{ name = 'ImtCore'; version = 'v1.4.2' },
        @{ name = 'ACF'; version = 'v1.9.0' },
        @{ name = 'CMake'; version = '3.29.2' },
        @{ name = 'Node.js'; version = '20.11.1' }
    )

    function Invoke-Generator([object[]]$Items, [string[]]$Component = @(), [switch]$Strict) {
        $directory = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
        New-Item -ItemType Directory -Path $directory | Out-Null
        try {
            $componentsPath = Join-Path $directory 'components.json'
            $outputPath = Join-Path $directory 'Puma.spdx.json'
            Set-Content -LiteralPath $componentsPath -Value (ConvertTo-Json -InputObject @($Items) -Depth 5) -Encoding UTF8
            & $script:Generator -Components $componentsPath -ProductVersion '1.0.1' -Output $outputPath -Component $Component -Strict:$Strict 2>$null | Out-Null
            $code = $LASTEXITCODE
            $document = $null
            if (Test-Path -LiteralPath $outputPath) {
                $document = Get-Content -LiteralPath $outputPath -Raw | ConvertFrom-Json
            }
            return @{ Code = $code; Document = $document }
        } finally {
            Remove-Item -LiteralPath $directory -Recurse -Force
        }
    }

    function Without([string]$Name) {
        return , @($script:AllComponents | Where-Object { $_.name -ne $Name })
    }

    function Get-Package($Document, [string]$Name) {
        return $Document.packages | Where-Object { $_.name -eq $Name } | Select-Object -First 1
    }

    function Get-Related($Document, [string]$Relationship, [string]$ElementId) {
        return @($Document.relationships | Where-Object { $_.relationshipType -eq $Relationship -and $_.spdxElementId -eq $ElementId } |
            ForEach-Object { $_.relatedSpdxElement })
    }

    function Get-Locators($Document, [string]$Name) {
        return @((Get-Package $Document $Name).externalRefs | ForEach-Object { $_.referenceLocator })
    }
}

Describe 'GenerateSbom' {
    It 'writes the exact versions of the build' {
        $result = Invoke-Generator $AllComponents
        $result.Code | Should -Be 0
        (Get-Package $result.Document 'Puma').versionInfo | Should -Be '1.0.1'
        (Get-Package $result.Document 'Qt').versionInfo | Should -Be '6.8.3'
        (Get-Package $result.Document 'ImtCore').versionInfo | Should -Be 'v1.4.2'
        (Get-Package $result.Document 'SQLite').versionInfo | Should -Be '3.45.1'
    }

    It 'takes the metadata from the curated list' {
        $openssl = Get-Package (Invoke-Generator $AllComponents).Document 'OpenSSL'
        $openssl.supplier | Should -Be 'Organization: OpenSSL Software Foundation'
        $openssl.licenseDeclared | Should -Not -Be 'NOASSERTION'
    }

    It 'keeps the curated product description' {
        $puma = Get-Package (Invoke-Generator $AllComponents).Document 'Puma'
        $puma.description | Should -Not -BeNullOrEmpty
        $puma.primaryPackagePurpose | Should -Be 'APPLICATION'
    }

    It 'puts the version into purl and CPE' {
        $document = (Invoke-Generator $AllComponents).Document
        Get-Locators $document 'OpenSSL' | Should -Contain 'pkg:generic/openssl@3.0.15'
        Get-Locators $document 'OpenSSL' | Should -Contain 'cpe:2.3:a:openssl:openssl:3.0.15:*:*:*:*:*:*:*'
        Get-Locators $document 'libpq' | Should -Contain 'cpe:2.3:a:postgresql:postgresql:15.5:*:*:*:*:*:*:*'
    }

    It 'takes the dependencies from the curated list' {
        $document = (Invoke-Generator $AllComponents).Document
        $direct = Get-Related $document 'DEPENDS_ON' 'SPDXRef-Package-Puma'
        $direct | Should -Contain (Get-Package $document 'ImtCore').SPDXID
        $direct | Should -Contain (Get-Package $document 'Qt').SPDXID
        Get-Related $document 'DEPENDS_ON' (Get-Package $document 'ImtCore').SPDXID | Should -Contain (Get-Package $document 'ACF').SPDXID
    }

    It 'does not make build tools runtime dependencies' {
        $document = (Invoke-Generator $AllComponents).Document
        foreach ($name in 'CMake', 'Node.js') {
            $elementId = (Get-Package $document $name).SPDXID
            Get-Related $document 'DEPENDS_ON' 'SPDXRef-Package-Puma' | Should -Not -Contain $elementId
            Get-Related $document 'BUILD_TOOL_OF' $elementId | Should -Contain 'SPDXRef-Package-Puma'
        }
    }

    It 'accepts a missing build tool version in strict mode' {
        (Invoke-Generator (Without 'Node.js') -Strict).Code | Should -Be 0
    }

    It 'fails in strict mode on a missing runtime component' {
        $result = Invoke-Generator (Without 'SQLite') -Strict
        $result.Code | Should -Be 1
        $result.Document | Should -BeNullOrEmpty
    }

    It 'fails in strict mode on a version range' {
        $items = (Without 'Qt') + @(@{ name = 'Qt'; version = '6.8 or later' })
        (Invoke-Generator $items -Strict).Code | Should -Be 1
    }

    It 'fails in strict mode on the sentinel version <_>' -ForEach @('unknown', 'NOASSERTION') {
        $result = Invoke-Generator (Without 'SQLite') -Component "SQLite=$_" -Strict
        $result.Code | Should -Be 1
        $result.Document | Should -BeNullOrEmpty
    }

    It 'writes NOASSERTION for a missing version without strict mode' {
        $result = Invoke-Generator (Without 'SQLite')
        $result.Code | Should -Be 0
        (Get-Package $result.Document 'SQLite').versionInfo | Should -Be 'NOASSERTION'
    }

    It 'sets and overrides versions with -Component' {
        $result = Invoke-Generator (Without 'SQLite') -Component 'SQLite=3.46.0', 'OpenSSL=3.0.16' -Strict
        $result.Code | Should -Be 0
        (Get-Package $result.Document 'SQLite').versionInfo | Should -Be '3.46.0'
        (Get-Package $result.Document 'OpenSSL').versionInfo | Should -Be '3.0.16'
    }

    It 'accepts comma-separated -Component values' {
        $result = Invoke-Generator (Without 'SQLite') -Component 'SQLite=3.46.0,OpenSSL=3.0.16' -Strict
        $result.Code | Should -Be 0
        (Get-Package $result.Document 'SQLite').versionInfo | Should -Be '3.46.0'
        (Get-Package $result.Document 'OpenSSL').versionInfo | Should -Be '3.0.16'
    }

    It 'lists a component the curated list does not know' {
        $document = (Invoke-Generator ($AllComponents + @(@{ name = 'zlib'; version = '1.3.1' }))).Document
        (Get-Package $document 'zlib').versionInfo | Should -Be '1.3.1'
        Get-Related $document 'DEPENDS_ON' 'SPDXRef-Package-Puma' | Should -Contain (Get-Package $document 'zlib').SPDXID
    }

    It 'declares every LicenseRef' {
        $document = (Invoke-Generator $AllComponents).Document
        $declared = @($document.hasExtractedLicensingInfos | ForEach-Object { $_.licenseId })
        $used = @($document.packages | ForEach-Object { $_.licenseConcluded; $_.licenseDeclared } |
            ForEach-Object { $_ -replace '[()]', ' ' -split '\s+' } | Where-Object { $_ -like 'LicenseRef-*' } | Sort-Object -Unique)
        $used.Count | Should -BeGreaterThan 0
        foreach ($reference in $used) {
            $declared | Should -Contain $reference
        }
    }

    It 'treats <_> as an exact version' -ForEach @('6.8.3', '15.5', 'v1.4.2', 'eedf5d8', '1.0.0-rc1') {
        Test-ExactVersion $_ | Should -BeTrue
    }

    It 'treats "<_>" as not exact' -ForEach @('6.8 or later', '1.x', '[>=6.8]', '3.26 or higher', 'unknown', 'NOASSERTION', ' noassertion ', '', '~1') {
        Test-ExactVersion $_ | Should -BeFalse
    }

    It 'treats $null as not exact' {
        Test-ExactVersion $null | Should -BeFalse
    }
}
