# Puma - Cross-Platform Authentication and Authorization Framework

Puma is a sophisticated, production-grade authentication and authorization server framework built on Qt and ImtCore. It provides a centralized authorization system with SSL/TLS support, client SDKs, and a modular plugin architecture designed for enterprise applications.

## Overview

Puma enables applications to implement robust authentication and authorization mechanisms through a centralized server architecture. It offers both server and client components, making it easy to integrate secure user authentication into your applications.

## Key Features

- **Centralized Authorization Server** - Multi-client authentication and authorization management
- **SSL/TLS Security** - Built-in support for secure connections with certificate management
- **Cross-Platform Support** - Compatible with Windows and Linux systems
- **Client SDKs** - Ready-to-use SDKs for integrating authentication into applications
- **WebSocket Communication** - Real-time server-client communication protocol
- **QML UI Framework** - Modern declarative UI components for login and administration
- **Modular Plugin Architecture** - Extensible settings management through plugins
- **Component-Based Design** - Built on ImtCore framework with Partitura configuration system
- **Database Integration** - SQLite/SQL database support for user and authorization data
- **Automated Version Management** - Git-based version tracking system

## Architecture

### Core Components

#### Server Components
- **PumaServerPg** - Authorization server application using PostgreSQL
- **PumaServerSl** - Authorization server application using SQLite
- **AuthServerSdk** - SDK for embedding authorization server functionality in external applications
- **PumaServerConfigurator** - GUI tool for managing and configuring the authorization server
- **PumaSettingsPlugin** - Plugin system for extensible server settings management

#### Client Components
- **PumaClient** - Client application for interacting with the authorization server
- **AuthClientSdk** - SDK for client applications to authenticate with the server

#### Libraries
- **pumaqml** - QML/Qt Quick components library providing UI widgets (LoginWidget, AdministrationWidget)
- **pumatest** - Testing framework with utilities for controllers and authentication flows
- **puma** - Core library with version management and shared functionality

## Technologies Used

- **Qt 6.8+** - Cross-platform application framework (Widgets, QML, WebSockets, SQL, Network)
- **ImtCore** - Component-based application framework
- **Partitura** - Declarative component architecture configuration (`.acc` files)
- **CMake** - Primary build system
- **C++** - Core programming language
- **OpenSSL 3.x** - SSL/TLS security implementation
- **SQLite / PostgreSQL** - Database backends (PumaServerSl / PumaServerPg, the latter through libpq)
- **WebSockets** - Real-time communication protocol

## Building the Project

### Prerequisites

- Qt 6.8 or later
- CMake 3.26 or higher
- C++17 compiler (Visual C++ 2019 or later for Windows, GCC/Clang for Linux)
- OpenSSL 3.0 or later
- PostgreSQL client library (libpq) for PumaServerPg
- ImtCore and ACF frameworks

All versions are listed in [Docs/Dependencies.md](Docs/Dependencies.md).

### Build Instructions

The project uses CMake as the primary build system. The CMake root is `Build/CMake`; the Conan recipe
(`conanfile.py`) builds from the same directory and resolves the dependencies.

#### Windows
```cmd
cmake -S Build/CMake -B out -G "Visual Studio 17 2022"
cmake --build out --config Release
```

#### Linux
```bash
cmake -S Build/CMake -B out -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build out
```

### Installation

Installation scripts are provided in the `Install/` directory. After building, run the appropriate installation script for your platform.

## Configuration

Configuration files are managed through the Partitura system (`.acc` files) located in the `Partitura/` directory. The main configuration package is `Partitura/PumaVoce.arp/` which contains various `.acc` configuration files for different components.

Server configuration can be managed through:
- **PumaServerConfigurator** GUI tool
- Direct editing of configuration files in `Config/` directory
- Settings plugins for advanced customization

## Version Management

Puma includes an automated Git-based version management system. See [Build/Git/README.md](Build/Git/README.md) for details on:
- Installing Git hooks
- Automatic version updates
- Manual version management

## Documentation

### SDK Documentation

- **Deutsches Benutzerhandbuch** - [Markdown](Docs/Benutzerhandbuch/Benutzerhandbuch_DE.md) · [PDF](Docs/Benutzerhandbuch/Benutzerhandbuch_DE.pdf) - Serverbetrieb, Use Cases, SDK, LDAP und PAT
- **Chinese User Manual** - [Markdown](Docs/Benutzerhandbuch/Benutzerhandbuch_ZH.md) · [PDF](Docs/Benutzerhandbuch/Benutzerhandbuch_ZH.pdf) - Simplified Chinese translation
- **English User Manual** - [Markdown](Docs/Benutzerhandbuch/Benutzerhandbuch_EN.md) · [PDF](Docs/Benutzerhandbuch/Benutzerhandbuch_EN.pdf) - English translation
- **Romanian User Manual** - [Markdown](Docs/Benutzerhandbuch/Benutzerhandbuch_RO.md) · [PDF](Docs/Benutzerhandbuch/Benutzerhandbuch_RO.pdf) - Romanian translation
- **Russian User Manual** - [Markdown](Docs/Benutzerhandbuch/Benutzerhandbuch_RU.md) · [PDF](Docs/Benutzerhandbuch/Benutzerhandbuch_RU.pdf) - Russian translation
- **Swedish User Manual** - [Markdown](Docs/Benutzerhandbuch/Benutzerhandbuch_SV.md) · [PDF](Docs/Benutzerhandbuch/Benutzerhandbuch_SV.pdf) - Swedish translation
- **Deutsche Kompaktpräsentation** - [Docs/Benutzerhandbuch/Puma_Kompakt_DE.pptx](Docs/Benutzerhandbuch/Puma_Kompakt_DE.pptx) - Visualisierte Zusammenfassung des Benutzerhandbuchs

### Administration UI Documentation

Pure user interface reference for the user, role and group administration screens (UI components provided by ImtCore).

- **Deutsch** - [Markdown](Docs/Administrationsoberflaeche/Administrationsoberflaeche_DE.md) · [PDF](Docs/Administrationsoberflaeche/Administrationsoberflaeche_DE.pdf)
- **Chinese** - [Markdown](Docs/Administrationsoberflaeche/Administrationsoberflaeche_ZH.md) · [PDF](Docs/Administrationsoberflaeche/Administrationsoberflaeche_ZH.pdf)
- **English** - [Markdown](Docs/Administrationsoberflaeche/Administrationsoberflaeche_EN.md) · [PDF](Docs/Administrationsoberflaeche/Administrationsoberflaeche_EN.pdf)
- **Romanian** - [Markdown](Docs/Administrationsoberflaeche/Administrationsoberflaeche_RO.md) · [PDF](Docs/Administrationsoberflaeche/Administrationsoberflaeche_RO.pdf)
- **Russian** - [Markdown](Docs/Administrationsoberflaeche/Administrationsoberflaeche_RU.md) · [PDF](Docs/Administrationsoberflaeche/Administrationsoberflaeche_RU.pdf)
- **Swedish** - [Markdown](Docs/Administrationsoberflaeche/Administrationsoberflaeche_SV.md) · [PDF](Docs/Administrationsoberflaeche/Administrationsoberflaeche_SV.pdf)

### SDK Reference
- **AuthServerSdk** - [Docs/AuthServerSdk.md](Docs/AuthServerSdk.md) - Complete guide for embedding authorization server functionality
- **AuthClientSdk** - [Docs/AuthClientSdk.md](Docs/AuthClientSdk.md) - Complete guide for client authentication and user management

### Other Documentation

- **API Documentation** - Generate using Doxygen (see `Docs/Doxyfile`)
- **Git Scripts** - [Build/Git/README.md](Build/Git/README.md)
- **Source Code** - Headers in `Include/`, implementations in `Impl/`

### Generating API Documentation

```bash
cd Docs
doxygen Doxyfile
```

Note: The Doxyfile may need to be updated to reflect the current project name.

## Project Structure

```
Puma/
├── Build/              # Build system files and Git scripts
├── Config/             # Configuration files
├── Docs/               # Documentation and Doxygen configuration
├── Impl/               # Implementation files
│   ├── AuthClientSdk/  # Client authentication SDK
│   ├── AuthServerSdk/  # Server authentication SDK
│   ├── Plugins/        # Plugin implementations
│   ├── PumaClient/     # Client application
│   ├── PumaServerPg/   # Server application (PostgreSQL)
│   ├── PumaServerSl/   # Server application (SQLite)
│   └── PumaServerConfigurator/ # Configuration tool
├── Include/            # Header files
│   ├── puma/           # Core library headers
│   ├── pumaqml/        # QML components
│   └── pumatest/       # Testing framework
├── Install/            # Installation scripts
└── Partitura/          # Partitura configuration files
```

## Testing

The project includes a comprehensive testing framework (`pumatest`) with test cases for:
- Authorization controllers
- User management
- Authentication flows
- Client SDK functionality

## License

Puma is proprietary software of ImagingTools GmbH, licensed under the Enterprise License Agreement in
[LICENSE](LICENSE) (SPDX: `LicenseRef-Puma-Commercial`, as in `conanfile.py` and [Docs/SBOM.json](Docs/SBOM.json)).

For information about third-party dependencies and their licenses, see [Docs/Dependencies.md](Docs/Dependencies.md).

## Security

Security is a top priority for Puma. For information about:
- Reporting security vulnerabilities
- Security best practices
- Supported versions
- Security advisories

Please see our [Security Policy](SECURITY.md).

**Support period:** each major version receives free security updates for five years from its first release; Puma 1.x
until January 2031. Security fixes are listed in the [CHANGELOG](Docs/CHANGELOG.md).

## Compliance

Puma is designed to comply with the EU Cyber Resilience Act (CRA) and includes:
- **Software Bill of Materials (SBOM)**: [Docs/SBOM.json](Docs/SBOM.json) - Complete inventory of dependencies
- **Dependencies Documentation**: [Docs/Dependencies.md](Docs/Dependencies.md) - Detailed dependency information
- **Security Policy**: [SECURITY.md](SECURITY.md) - Vulnerability disclosure, support period and security practices
- **Vulnerability Handling**: [Docs/Security/VulnerabilityHandling.md](Docs/Security/VulnerabilityHandling.md) - Process for vulnerabilities and reports under Art. 14 CRA
- **Changelog**: [Docs/CHANGELOG.md](Docs/CHANGELOG.md) - Changes per release, security fixes marked

## Contributing

Contributions are welcome! Please read our [Contributing Guidelines](CONTRIBUTING.md) before submitting changes.

Key points for contributors:
- Follow existing code style and conventions
- Include tests for new features
- Update documentation as needed
- Follow security guidelines for authentication/authorization code
- Builds must succeed on all supported platforms

For security-related contributions, please review [SECURITY.md](SECURITY.md) first.

## Support

For issues, questions, or contributions, please use the GitHub issue tracker for this repository.
