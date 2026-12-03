# Software Bill of Materials (SBOM)

Every build of Puma writes its SBOM with the exact versions of the components that are in it. CRA Annex I Part II (1)
(identify and document components), Annex VII (2)(b); risk R13 of the [risk analysis](RiskAnalysis.md). The format is
SPDX 2.3 (JSON), as accepted by BSI TR-03183-2.

## Two files

| File | Content | Maintained |
| --- | --- | --- |
| [`Docs/SBOM.json`](../SBOM.json) | Curated list: which components Puma needs, with supplier, license, description, CPE and minimum versions (ranges) | by hand, with every new or removed dependency |
| `<build>/Sbom/Puma.spdx.json` | SBOM of one build: exact versions, Conan purls, CPEs with the version, direct and transitive dependencies, build tools | generated, published with every release |

The generator takes the versions from the build and the metadata from the curated list, matched by name. A component
that Conan does not deliver (OpenSSL or SQLite of a system Qt, Qt itself with `qt_package=system`) is given with its
exact version.

## Generation

`conan install` / `conan build` write the SBOM in `generate()` (`conanfile.py`, `_write_sbom`):

| Variable | Effect |
| --- | --- |
| `PUMA_SBOM_COMPONENTS` | Components outside the Conan graph, `NAME=VERSION` separated by `;`, e.g. `OpenSSL=3.0.15;SQLite=3.45.1` |
| `PUMA_SBOM_STRICT=1` | Release builds: the build fails if a runtime component of the curated list is missing or has no exact version |

A development build without these variables writes the SBOM and prints a warning for every missing version.

The generator can also run on its own, e.g. in CI from the dependency graph:

```sh
conan graph info . --format=json > graph.json
python Build/Sbom/GenerateSbom.py --graph graph.json --product-version 1.0.1 \
    --component SQLite=3.45.1 --strict --output Puma-1.0.1.spdx.json
```

Optional validation: `pip install spdx-tools`, then `pyspdxtools -i Puma-1.0.1.spdx.json`.

## Release

1. Build with `PUMA_SBOM_STRICT=1` and `PUMA_SBOM_COMPONENTS` for what the build takes from outside Conan.
2. Publish `Puma-<version>.spdx.json` with the release. It is part of `SHA256SUMS` and so covered by its signature
   ([ReleaseIntegrity.md](ReleaseIntegrity.md)).
3. Keep the SBOM of every supported release: vulnerabilities in components are checked against it
   ([VulnerabilityHandling.md](VulnerabilityHandling.md)).

The products of the RTVision family take the SBOM of Puma into their own SBOM.

## Tests

`python -m unittest discover -s Tests/Sbom`: versions from the graph, curated metadata, purl and CPE, transitive and
build dependencies, strict mode, declared license references.
