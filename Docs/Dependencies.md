# Puma Dependencies

This document provides a comprehensive overview of all third-party dependencies used in the Puma project, their purposes, licensing information, and security considerations.

## Overview

Puma relies on several external libraries and frameworks to provide its authentication and authorization functionality. Understanding these dependencies is crucial for:
- Security vulnerability management
- License compliance
- Building and deployment
- EU Cyber Resilience Act (CRA) compliance

## Core Runtime Dependencies

### Qt Framework (REQUIRED)

**Version**: 6.8 or later (Conan: `qt/[>=6.8]`; Qt 5 is not supported)  
**License**: LGPL-3.0 / GPL-2.0 / GPL-3.0 / Commercial  
**Purpose**: Cross-platform application framework  
**Website**: https://www.qt.io/

**Modules Used**:
- `Qt::Core` - Core non-graphical classes
- `Qt::Widgets` - Widget-based UI components
- `Qt::QuickWidgets` - Embedding QML in widgets
- `Qt::Gui` - GUI base classes
- `Qt::Xml` - XML parsing
- `Qt::Network` - Network programming
- `Qt::Svg` - SVG rendering
- `Qt::Sql` - Database integration (SQLite driver for PumaServerSl, PostgreSQL driver QPSQL for PumaServerPg)
- `Qt::WebSockets` - WebSocket protocol implementation
- `Qt::Qml` - QML engine
- `Qt::Concurrent` - Multi-threading support
- `Qt::Core5Compat` - Qt 5 compatibility APIs

**Security Considerations**:
- Keep Qt updated to receive security patches
- Monitor Qt security advisories: https://www.qt.io/product/security
- Qt WebSockets should always use secure connections (WSS) in production
- Qt SQL should use parameterized queries to prevent SQL injection

**CVE Monitoring**:
- Subscribe to Qt security mailing lists
- Check https://www.cvedetails.com/vendor/3836/Qt.html

---

### OpenSSL (REQUIRED)

**Version**: 3.0 or later (a release line still supported by the OpenSSL project)  
**License**: Apache-2.0  
**Purpose**: SSL/TLS encryption and cryptographic operations  
**Website**: https://www.openssl.org/

**Usage in Puma**:
- SSL/TLS connections for secure client-server communication
- Certificate validation and management
- Cryptographic operations for authentication

**Security Considerations**:
- **CRITICAL**: Use OpenSSL 3.0 or later. OpenSSL 1.1.1 reached end of life in September 2023 and is not supported
- Use an OpenSSL 3.x release line that still receives security fixes
- Monitor OpenSSL security advisories: https://www.openssl.org/news/vulnerabilities.html
- Configure strong cipher suites
- Disable weak protocols (SSLv3, TLS 1.0, TLS 1.1)
- Keep OpenSSL updated with latest security patches

**Known Historical Vulnerabilities**:
- Heartbleed (CVE-2014-0160) - Fixed in 1.0.1g
- POODLE (CVE-2014-3566) - SSLv3 vulnerability
- DROWN (CVE-2016-0800) - SSLv2 vulnerability

**CVE Monitoring**:
- https://www.openssl.org/news/vulnerabilities.html
- https://www.cvedetails.com/vendor/217/Openssl.html

---

### SQLite (REQUIRED)

**Version**: 3.x (included with Qt)  
**License**: Public Domain  
**Purpose**: SQL database engine for PumaServerSl  
**Website**: https://www.sqlite.org/

**Usage in Puma**:
- User account storage
- Authorization data persistence
- Configuration storage
- Session management

**Security Considerations**:
- Use appropriate file permissions for database files
- Consider encryption at rest for sensitive data
- Use parameterized queries (provided by Qt SQL)
- Regularly backup database files
- Monitor SQLite security advisories: https://www.sqlite.org/security.html

**CVE Monitoring**:
- https://www.sqlite.org/security.html
- https://www.cvedetails.com/vendor/9237/Sqlite.html

---

### PostgreSQL Client Library – libpq (REQUIRED for PumaServerPg)

**Version**: 15.5 (Conan: `libpq/15.5`)  
**License**: PostgreSQL License  
**Purpose**: Client library for connections to a PostgreSQL server  
**Website**: https://www.postgresql.org/

**Usage in Puma**:
- PumaServerPg stores users, roles, groups and sessions in a PostgreSQL database
- Used by the Qt PostgreSQL driver (QPSQL); on Linux the Conan libpq is linked to PumaServerPg so that the driver
  does not load the system libpq (see `Impl/PumaServerPg/CMake/CMakeLists.txt`)
- Not needed by PumaServerSl

**Security Considerations**:
- Use TLS-encrypted connections and a least-privileged database role
- Keep libpq and the PostgreSQL server on supported minor releases
  (PostgreSQL 15 receives fixes until November 2027, see https://www.postgresql.org/support/versioning/)

**CVE Monitoring**:
- https://www.postgresql.org/support/security/

---

### ACF and ACF Solutions (REQUIRED)

**Version**: 1.x (Conan: `acf/[~1]`, `acfsln/[~1]`)  
**License**: LGPL-2.1-or-later  
**Purpose**: Component framework underlying ImtCore and Puma (including the Arxc compiler used at build time)  
**Source**: ImagingTools

---

### ImtCore Framework (REQUIRED)

**Version**: 1.x (Conan: `imtcore/[~1]`)  
**License**: Proprietary (ImagingTools)  
**Purpose**: Component-based application framework  
**Source**: ImagingTools

**Components Used**:
- `ImtCoreVoce` - Core component framework
- `ImtAuthVoce` - Authentication components
- `ImtServerGqlPck` - GraphQL server implementation
- `ImtUserAdministrationVoce` - User administration
- Additional support packages (17+ components)

**Purpose in Puma**:
- Component architecture and lifecycle management
- Authentication infrastructure
- GraphQL API server
- User management functionality
- HTTP server capabilities

**Security Considerations**:
- Follow ImagingTools security guidelines
- Keep ImtCore components updated
- Monitor for security advisories from ImagingTools

---

## Build-Time Dependencies

### CMake (REQUIRED for building)

**Version**: 3.26 or higher  
**License**: BSD-3-Clause  
**Purpose**: Build system generator  
**Website**: https://cmake.org/

**Usage**:
- Primary build system for Puma
- Dependency management
- Cross-platform build configuration

**Note**: Build-time only, not included in runtime distribution

---

### C++ Compiler (REQUIRED for building)

**Supported Compilers**:
- **Windows**: Visual C++ 2019 or later
- **Linux**: GCC or Clang with C++17 support

**Standard**: C++17 (set in `conanfile.py`)

---

### Node.js (REQUIRED for building the web console)

**Version**: 16 or later (Conan: `nodejs/[>=16]`)  
**License**: MIT  
**Purpose**: Builds the web console (`WEB_COMPILE`)  
**Note**: Build-time only, not included in runtime distribution

---

## Optional Dependencies

### QMake (OPTIONAL)

**Version**: Included with Qt  
**License**: Same as Qt  
**Purpose**: Alternative build system  

**Note**: QMake build system is supported as an alternative to CMake. See `Build/QMake/` directory.

---

## Dependency Management

### Updating Dependencies

To update dependencies:

1. **Qt**: Download and install from https://www.qt.io/download
2. **OpenSSL**: Update system OpenSSL packages or download from https://www.openssl.org/
3. **SQLite**: Typically updated with Qt; can be updated separately if needed
4. **PostgreSQL/libpq**: Update the version in `conanfile.py` (or the system `libpq` package)
5. **ImtCore / ACF**: Follow ImagingTools update procedures

### Version Compatibility

| Puma Version | Qt Version | OpenSSL Version | libpq Version | CMake Version | C++ Standard | ImtCore / ACF |
|--------------|------------|-----------------|---------------|---------------|--------------|---------------|
| 1.x          | 6.8+       | 3.0+            | 15.5          | 3.26+         | C++17        | 1.x           |

### Checking Installed Versions

```bash
# Qt version
qmake --version

# OpenSSL version
openssl version

# libpq version
pg_config --version

# CMake version
cmake --version
```

---

## Security Vulnerability Monitoring

### Recommended Practices

1. **Subscribe to Security Advisories**:
   - Qt: https://www.qt.io/product/security
   - OpenSSL: https://www.openssl.org/news/vulnerabilities.html
   - SQLite: https://www.sqlite.org/security.html
   - PostgreSQL: https://www.postgresql.org/support/security/

2. **Use Automated Scanning**:
   - Dependabot (GitHub)
   - Snyk (https://snyk.io/)
   - OWASP Dependency-Check (https://owasp.org/www-project-dependency-check/)

3. **Regular Updates**:
   - Check for updates monthly
   - Apply security patches immediately
   - Test updates in non-production environment first

4. **Monitor CVE Databases**:
   - National Vulnerability Database (NVD): https://nvd.nist.gov/
   - CVE Details: https://www.cvedetails.com/

### Known Vulnerability Resources

- **Qt CVEs**: https://www.cvedetails.com/vendor/3836/Qt.html
- **OpenSSL CVEs**: https://www.cvedetails.com/vendor/217/Openssl.html
- **SQLite CVEs**: https://www.cvedetails.com/vendor/9237/Sqlite.html
- **PostgreSQL CVEs**: https://www.postgresql.org/support/security/

---

## License Compliance

### Open Source Licenses Used

| Dependency | License | Type | Commercial Use | Modifications |
|------------|---------|------|----------------|---------------|
| Qt         | LGPL-3.0 / GPL / Commercial | Copyleft / Commercial | ✓ (with compliance) | ✓ |
| OpenSSL    | Apache-2.0 | Permissive | ✓ | ✓ |
| SQLite     | Public Domain | Public Domain | ✓ | ✓ |
| libpq      | PostgreSQL | Permissive | ✓ | ✓ |
| ACF / ACF Solutions | LGPL-2.1-or-later | Copyleft | ✓ (with compliance) | ✓ |
| CMake      | BSD-3-Clause | Permissive | ✓ | ✓ (build only) |
| Node.js    | MIT | Permissive | ✓ | ✓ (build only) |
| ImtCore    | Proprietary (ImagingTools) | Proprietary | Per ImagingTools license | Per ImagingTools license |

Puma itself is proprietary software of ImagingTools GmbH under the Enterprise License Agreement in
[LICENSE](../LICENSE) (SPDX: `LicenseRef-Puma-Commercial`).

### License Compliance Notes

**Qt LGPL Compliance**:
- If using LGPL Qt, you must allow users to replace Qt libraries
- Alternatively, use commercial Qt license for proprietary applications
- See: https://www.qt.io/licensing/

**OpenSSL**:
- Apache 2.0 license (3.x) is permissive and allows commercial use
- Attribution required in documentation

**ACF (LGPL-2.1-or-later)**:
- As with LGPL Qt, users must be able to replace the ACF libraries

**SQLite**:
- Public domain - no license restrictions
- No attribution required but appreciated

---

## Supply Chain Security

### Dependency Verification

When building Puma:

1. **Download from Official Sources**:
   - Qt: https://www.qt.io/download
   - OpenSSL: https://www.openssl.org/source/
   - CMake: https://cmake.org/download/

2. **Verify Checksums**:
   - Always verify SHA256 checksums of downloaded packages
   - Use GPG signatures when available

3. **Use Package Managers** (when possible):
   - Linux: Use system package managers (apt, yum, etc.)
   - Windows: Use vcpkg or official installers
   - Ensure package manager repositories are trusted

### Build Reproducibility

To ensure reproducible builds:
- Document exact versions of all dependencies
- Use version pinning in build scripts
- Test builds in clean environments
- Consider using containerization (Docker) for consistent build environments

---

## EU CRA Compliance

This dependencies documentation supports EU Cyber Resilience Act compliance by:

1. **Complete Inventory**: All dependencies are documented
2. **Licensing Information**: All licenses are identified
3. **Security Monitoring**: Vulnerability tracking resources provided
4. **Update Procedures**: Clear update and patching guidance
5. **SBOM Integration**: Mirrors information in [SBOM.json](SBOM.json)

For more information on Puma's EU CRA compliance, see:
- [SECURITY.md](../SECURITY.md) - Security policy and vulnerability reporting
- [SBOM.json](SBOM.json) - Software Bill of Materials in SPDX format

---

## Contact

For questions about dependencies or security:
- Email: security@imagingtools.de
- GitHub Issues: https://github.com/ImagingTools/Puma/issues

---

## Updates to This Document

This document should be updated whenever:
- New dependencies are added
- Dependency versions change
- Security vulnerabilities are discovered
- License information changes

Last Updated: 2026-12-02
