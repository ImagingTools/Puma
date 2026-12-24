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

The project uses CMake as the primary build system. The CMake root is `Build/CMake`.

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

Part of the settings is described by a schema instead of `.acc` files (prototype): LDAP, the session lifetimes, the
sign-in, password policy and request limit settings, the security audit (switch and file), the backup folder, the tracing
level, the mail server (SMTP: address, port, encryption SSL/TLS, STARTTLS or none, login, sender), the SSL configuration
(switch, certificate, CA certificate and key files with their formats, verify mode, protocol), the connection of the server
(host, HTTP and WebSocket ports) and the database (host, port, name, user, password), see
`Partitura/PumaVoce.arp/PumaSettings.schema.json`. Their values are kept in `PumaServerSettings.json` next to
`PumaServerSettings.xml` (taken over from it at the first start; a setting added to the schema later is taken over once
when it is missing in the JSON file), the passwords in the secret store. A path in the data folder is kept relative to
it. The security audit file must be in the data folder; the backup folder and the certificate and key files may be any
local path, not a network path. The password of the SSL key is kept in the secret store (`ssl/keyPassword`); SSL turned
on without a valid certificate and key stops the server from listening, the schema does not check the files. A changed
port of the server is taken at once (the server listens on the new one). The running server takes every setting of the
schema without a restart except the settings of the `Database` group and the password of the SSL key (`"restart": true`
in the schema): Agentino saves the others under the running server and restarts it for these. A changed database
connection would reach new connections at once, but the server creates its tables and runs its migrations only when it
starts, so a running server would work with a database it has not prepared. The test servers have their own ports and database name as defaults
of the schema (`SETTINGS_DEFAULTS` in their `CMakeLists.txt`) and keep their values next to their own settings files (`PumaServerSlTestSettings.json`, `PumaServerPgTestSettings.json`). Agentino reads and writes them without running PumaServerConfigurator. How such a schema is written
and connected: ImtCore `Docs/Settings/SettingsSchema.ru.md` (in Russian, ImtCore branch
`feature/settings-schema-prototype`).

## Version Management

Puma includes an automated Git-based version management system. See [Build/Git/README.md](Build/Git/README.md) for details on:
- Installing Git hooks
- Automatic version updates
- Manual version management

## Documentation

### SDK Documentation

- **AuthServerSdk** - [Docs/AuthServerSdk.md](Docs/AuthServerSdk.md) - Complete guide for embedding authorization server functionality
- **AuthClientSdk** - [Docs/AuthClientSdk.md](Docs/AuthClientSdk.md) - Complete guide for client authentication and user management

### Other Documentation

- **API Documentation** - Generate using Doxygen (see `Docs/Doxyfile`)
- **Git Scripts** - [Build/Git/README.md](Build/Git/README.md)
- **Settings described by a schema** - ImtCore `Docs/Settings/SettingsSchema.ru.md` (in Russian) - the schema `Partitura/PumaVoce.arp/PumaSettings.schema.json` and its use by the server, the configurator and Agentino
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
[LICENSE](LICENSE) (SPDX: `LicenseRef-Puma-Commercial`, as in [Docs/SBOM.json](Docs/SBOM.json)).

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
