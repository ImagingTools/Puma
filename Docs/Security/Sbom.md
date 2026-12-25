# Software Bill of Materials (SBOM)

Every build of Puma writes its SBOM with the exact versions of the components that are in it. CRA Annex I Part II (1)
(identify and document components), Annex VII (2)(b); risk R13 of the [risk analysis](RiskAnalysis.md). The format is
SPDX 2.3 (JSON), as accepted by BSI TR-03183-2.

## Two files

| File | Content | Maintained |
| --- | --- | --- |
| [`Docs/SBOM.json`](../SBOM.json) | Curated list: which components Puma needs, with supplier, license, description, CPE, minimum versions (ranges) and the dependencies between them | by hand, with every new or removed dependency |
| `<build>/Sbom/<config>/Puma.spdx.json` | SBOM of one build: the exact versions, purls and CPEs with the version, dependencies, build tools | generated, published with every release |

## How the versions are found

`Config/CMake/PumaSbom.cmake` (included by `Build/CMake/CMakeLists.txt`) collects them at configure time and writes
`<PUMADIR_BUILD>/Sbom/<config>_<TARGETNAME>/components.json` (the active configuration for multi-config generators):

| Component | Source |
| --- | --- |
| Qt | `Qt6_VERSION` of `find_package(Qt6)` |
| OpenSSL | `find_package(OpenSSL)` except in legacy Windows builds; use `-DPUMA_SBOM_OPENSSL_VERSION=` there (required in strict mode) |
| libpq | `find_package(PostgreSQL)`, or `-DPUMA_SBOM_LIBPQ_VERSION=` |
| SQLite | bundled with the Qt SQL driver, not visible to CMake: `-DPUMA_SBOM_SQLITE_VERSION=` |
| ImtCore, ACF | `git describe --tags --always --dirty` of `IMTCOREDIR` and `ACFDIR` |
| Puma | `git describe` of the Puma tree |
| CMake, Node.js | `CMAKE_VERSION`, `node --version` (build tools) |

The target `PumaSbom` (part of `ALL` when PowerShell is found) then runs `Build/Sbom/GenerateSbom.ps1`, which takes the
metadata from the curated list and writes `Puma.spdx.json`. The script runs with PowerShell 7 (`pwsh`, Windows and Linux)
and with Windows PowerShell 5.1; CMake uses the first of `pwsh` and `powershell` it finds (`-DPUMA_SBOM_POWERSHELL=`
selects another one). On Linux, install PowerShell 7 (`pwsh`), see
[Installing PowerShell on Linux](https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-linux). The configure log lists every version (`SBOM: ...`).

Check the OpenSSL version: Qt loads OpenSSL at run time, so the version that `find_package(OpenSSL)` finds on the
build machine must be the one that is deployed with Puma. If not, give it with `-DPUMA_SBOM_OPENSSL_VERSION=`.

## Release builds

```cmd
cmake -S Build/CMake -B out -G "Visual Studio 17 2022" -DPUMA_SBOM_STRICT=ON ^
      -DPUMA_SBOM_SQLITE_VERSION=<version of SQLite in the Qt build>
cmake --build out --config Release
```

With `PUMA_SBOM_STRICT=ON` the build fails if a runtime component of the curated list has no exact version, the Puma
product version is unavailable, or PowerShell is missing. ImtCore and ACF should be checked out at a release tag, so that
their version is a tag and not only a commit.

1. Publish `Puma.spdx.json` (renamed to `Puma-<version>.spdx.json`) with the release. It is part of `SHA256SUMS` and
   so covered by its signature ([ReleaseIntegrity.md](ReleaseIntegrity.md)).
2. Keep the SBOM of every supported release: vulnerabilities in components are checked against it
   ([VulnerabilityHandling.md](VulnerabilityHandling.md)).

The products of the RTVision family take the SBOM of Puma into their own SBOM.

Without CMake, the generator also runs on its own:

```sh
pwsh -NoProfile -File Build/Sbom/GenerateSbom.ps1 \
    -Component Qt=6.8.3,OpenSSL=3.0.15,libpq=15.5,SQLite=3.45.1,ImtCore=v1.4.2,ACF=v1.9.0 \
    -ProductVersion 1.0.1 -Strict -Output Puma-1.0.1.spdx.json
```

Optional validation: `pip install spdx-tools`, then `pyspdxtools -i Puma-1.0.1.spdx.json`.

## Tests

Pester 5, `pwsh -NoProfile -Command "Invoke-Pester Tests/Sbom"`: versions of the build, curated metadata, purl and CPE with the version,
dependencies, build tools, strict mode, unknown components, declared license references.
