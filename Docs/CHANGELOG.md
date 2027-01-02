# Changelog

All notable changes to Puma are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versions follow [Semantic Versioning](https://semver.org/).

Every security-relevant change is listed under **Security**, with its GitHub Security Advisory and CVE ID once
published. Security fixes are shipped in patch releases (x.y.Z) that contain security fixes only, where technically
feasible, free of charge and separate from feature releases. The supported versions and the support period are in
[SECURITY.md](../SECURITY.md#supported-versions).

## [Unreleased]

### Security

- A password can no longer be guessed through `ChangePassword`: a wrong old password counts for the account lockout and is in
  the security audit, a locked account is refused.
- A password change with the old password asks a user with a second factor for its code, unless he is signed in.
- Passwords set by an administrator for another user are temporary: they must be changed at the first sign-in, within 7 days.
  **Upgrade:** scripts and products that create a user and sign in as this user at once change the password first, or the
  setting is switched off. See [PasswordPolicy.md](PasswordPolicy.md).
- New passwords need a special character (setting, on by default).
- Letters to the security officer about locked accounts, unusually frequent sign-ins and stolen refresh tokens; off until an
  address is entered. See [SecurityAudit.md](SecurityAudit.md).
- Passwords are stored as salted PBKDF2-HMAC-SHA256 hashes instead of unsalted MD5; old hashes are renewed at the next
  sign-in without a password change (#111, #118). See [PasswordHashing.md](PasswordHashing.md).
- One account lockout controller for the whole server, shared with the user editor (#92).
- Session lifetimes are configurable; tokens expire and react to changes of access rights (#83).
- Channels of the collections stay closed unless declared open; servers of products subscribe as users and hold only
  the permissions declared for them; server tokens can be turned off (#75).
- The HTTP endpoint for restoring the database was removed (#61).
- Strict tenant isolation of roles, groups, grants and references, covered by API test suites (#62, #63, #65, #67, #69).
- The compositions `PumaSettings` and `PumaTestHandler` no longer set the database password `root` (attribute
  `Pasword`, ignored since ImtCore #1259). **Upgrade:** an installation of `PumaServerPg` whose password was only in the
  composition must put it into the secret store (`SecretStoreTool set database/password`) before the ImtCore update;
  tests take it from `~/.pgpass`. See [SecretStore.md](SecretStore.md).

### Added

- Puma is a sign-in provider for the applications: they sign in on a page of Puma in the browser, which stays signed in
  for all of them (single sign-on). Off until the new setting "Sign-in page in the browser" holds the public address of
  the page. Requires ImtCore with `AccountLoginController`. See [BrowserSignIn.md](BrowserSignIn.md).
- The sign-in page is in the language of the application the user comes from and shows the name of the product instead of
  its ID. Requires ImtCore with `ClientProductCatalog` in `ConnectedProductCatalog`.
- SMTP settings: `Encryption` to choose between TLS from the start (default) and STARTTLS, and `Sender` for servers
  without sign-in. Existing settings keep the previous behavior. Requires ImtCore with `SmtpEncryptionParam` and
  `SmtpSenderParam`. Puma now waits up to 5 seconds for each reply of the mail server instead of 1.
- `AuthClientSdk`: `IsSetupTokenRequired()`, `GetSetupStatus(errorMessage)` and
  `CreateSuperuser(password, setupToken, errorMessage)` for servers that require a one-time setup token to create the
  superuser (ImtCore #1340); `GetSetupStatus()` also reports why the status could not be determined, e.g. when the
  server could not issue its token. The login window of the SDK asks for the token by itself. The new methods are declared at the end of `CAuthorizationController`, so the existing virtual
  methods keep their place.
- Every build writes its SBOM (SPDX 2.3) with the exact versions of all components, ImtCore and ACF included;
  the CMake build collects them, release builds (`PUMA_SBOM_STRICT=ON`) fail if a version is missing. See
  [Security/Sbom.md](Security/Sbom.md).
- Cybersecurity risk analysis with the threat coverage matrix of prEN 40000-10 ([Security/RiskAnalysis.md](Security/RiskAnalysis.md)).
- This changelog and the vulnerability handling process ([Security/VulnerabilityHandling.md](Security/VulnerabilityHandling.md)) (#97).

### Changed

- Minimum versions aligned across documentation, SBOM and Conan recipe: Qt 6.8, OpenSSL 3.0 (1.1.1 is no longer
  supported), C++17; PostgreSQL client library (libpq), ACF and Node.js added to [Dependencies.md](Dependencies.md) and
  [SBOM.json](SBOM.json); license given uniformly as `LicenseRef-Puma-Commercial` (#117).

### Removed

- Messages and orders between organizations and the GraphQL commands no product used (ImtCore #1419). **Upgrade:** migration 9
  of `PumaServerPg` drops the tables `ContractMessages` and `ContractOrderRequests` with their rows, and the stored
  notifications of these messages. SQLite databases keep the unused tables.

## [1.0.0] - 2026-01-21

First release. Changes before this changelog was introduced are in the
[Git history](https://github.com/ImagingTools/Puma/commits/main).

[Unreleased]: https://github.com/ImagingTools/Puma/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/ImagingTools/Puma/releases/tag/v1.0.0
