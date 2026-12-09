# Cybersecurity Risk Analysis of Puma

Risk analysis of Puma as required by CRA Art. 13(2) and Annex VII (2)(c), structured as the threat coverage matrix of
prEN 40000-10 (risks R1–R18). It is evidence for the technical documentation of the products that contain Puma.

| | |
| --- | --- |
| Version | 1 (December 2026), Puma `main` after 1.0.0 |
| Status | Draft for review |
| Owner | Security officer (see [VulnerabilityHandling.md](VulnerabilityHandling.md#roles)) |
| Review | At least annually, with every major and minor release, after every security incident and when prEN 40000-10 is published as EN |

## 1. Classification and benchmark

Puma is delivered as an executable component for products needed authentication, not as a product on its own.
It is therefore not an important product of class I by itself (CRA Art. 7(1)); the products that contain it carry the
CRA obligations. Puma is nevertheless measured against **prEN 40000-10**, the harmonised standard planned for identity
management and privileged access management products, at the security profile **Substantial**:

- Puma handles sign-in, roles and permissions of all products and tenants and is reachable over the network. *Basic*
  would be hard to justify in the risk analysis of the products.
- *High* (AVA_VAN.3 and a cryptographic code review) is not required by this analysis.

The analysis is based on the public scope and structure of the draft (enquiry 2026). It is checked clause by clause
against the final text when that is available.

## 2. Product and boundaries

| Part | Role | Interfaces |
| --- | --- | --- |
| PumaServerPg, PumaServerSl | Authorization server (PostgreSQL / SQLite) | HTTP GraphQL, WebSocket, OAuth 2.1 endpoints, external sign-in callback |
| AuthServerSdk | Embeds the server in a product | C++ API |
| AuthClientSdk, PumaClient, `pumaqml` | Sign-in and administration clients | Puma GraphQL / WebSocket API |
| PumaServerConfigurator | Settings of the server on the same host | Settings file, secret store, database |

External systems: database server (PostgreSQL), LDAP directory, external identity providers (OpenID Connect, Google,
Apple, Facebook), SMTP server, product servers with server tokens, OAuth clients (e.g. MCP clients).

Trust boundaries:

1. Network between clients or product servers and Puma.
2. Network between Puma and the database, LDAP, identity providers and SMTP.
3. Host of Puma: settings file, secret store, master key, audit log, SQLite file.
4. Administrators of Puma versus users versus tenants.

Assumptions about the environment (stated in the user documentation):

- The host and its operating system are maintained and patched by the operator; only administrators can log on to it.
- The operator provides a TLS certificate, or a reverse proxy on the same host that terminates TLS.
- The database server is operated with TLS and a least-privileged role (see [SECURITY.md](../../SECURITY.md#database-security)).
- Backups of the database and the secret store are made and protected by the operator.

## 3. Assets

| Asset (prEN 40000-10) | In Puma |
| --- | --- |
| Identity proofs, attributes | User accounts, tenant memberships, groups, LDAP attributes, links to external accounts |
| Credentials and authenticators | Password hashes, TOTP secrets, recovery codes, personal access tokens, server tokens, OAuth client registrations |
| Assertions and tokens | JWT access and refresh tokens, OAuth access and refresh tokens, external sign-in state |
| Policy artifacts, decisions | Roles, permissions, grants, password policy, MFA requirements, request limits |
| Session state and bindings | Sessions, WebSocket subscriptions, tenant context |
| Audit logs | `SecurityAudit.log`, application log, document history |
| Cryptographic keys | JWT key, `mfa/key`, master key of the secret store, TLS private key |
| Secure channels | HTTPS, WSS, TLS to the database and LDAP |
| Software and configuration | Binaries, compositions (`.acc`), settings file |
| Sensitive data stores | Database, secret store, SQLite file |

## 4. Threat coverage matrix

Status: **covered** = controls in place for the profile Substantial; **partial** = controls in place, open item
listed; **n/a** = not applicable. Evidence names the document that describes the control and its tests.

| Risk | Status | Main threats for Puma | Controls | Evidence | Open items |
| --- | --- | --- | --- | --- | --- |
| R1 Counterfeit or altered identity artifacts | partial | Forged JWT, forged or guessed tokens | JWT signed with a key from the secret store; tokens are issued and checked by the server only; a new JWT key signs all users out | [SecretStore.md](../SecretStore.md), ImtCore `ServerTokens.md`, `Include/pumatest/CPersonalAccessTokenTest.cpp` | Confirm that personal access tokens and server tokens are stored as hashes only |
| R2 Stolen or revoked credential misuse | covered | Replay of a stolen token, use after revocation | Access token 3600 s, configurable session lifetime, tokens follow changes of access rights (#83); personal access tokens and server tokens can be revoked; password history 5 | [CHANGELOG.md](../CHANGELOG.md) (#83), [PasswordPolicy.md](../PasswordPolicy.md) | – |
| R3 Account takeover | partial | Password guessing and spraying, credential stuffing, weak passwords | New and migrated passwords use PBKDF2-HMAC-SHA256 600 000 iterations; legacy unsalted MD5 hashes remain until sign-in or administrator reset; minimum length 12, about 16 700 common passwords refused; lockout after 5 failures in 300 s for 900 s; TOTP second factor with recovery codes; request limit per client | [PasswordHashing.md](../PasswordHashing.md), [PasswordPolicy.md](../PasswordPolicy.md), [MultiFactorAuthentication.md](../MultiFactorAuthentication.md) | Second factor for administrators and request limit are off by default; lockout counters are kept in memory (lost on restart); decide on migration or explicit acceptance of legacy MD5 hashes for inactive users |
| R4 Authentication downgrade or misuse | partial | Bypass of the second factor, protocol downgrade | `Login()` fails for accounts with a second factor; TLS hardening (minimum 1.2, no plaintext remote access) is pending PR [#130](https://github.com/ImagingTools/Puma/pull/130), not a current control | [MultiFactorAuthentication.md](../MultiFactorAuthentication.md) | External sign-in, personal access tokens and server tokens do not ask for a second factor: document as accepted or close |
| R5 Assertion subversion | covered | Manipulated ID token or callback, stolen authorization code | External sign-in: single-use `state`, `nonce`, PKCE S256, checks of `iss`, `aud`, `exp`; OAuth server: PKCE, single-use codes | ImtCore `ExternalLogin.md`, `OAuth.md` | – |
| R6 Attribute or entitlement drift | partial | Rights that stay after a change of role or group, stale LDAP groups | Roles, groups and grants per tenant; LDAP group synchronisation with filter; tokens follow changes of rights (#83); rights changes in the user editor are audited | [LdapGroupFilter.md](../LdapGroupFilter.md), [SecurityAudit.md](../SecurityAudit.md) | Rights changes through `UserAdd`/`UserUpdate` and the role editor are only in the document history, not in the security audit |
| R7 Unauthorised transactions | covered | Access to another tenant, commands without permission | Permission per command (`CommandPermissions`); strict tenant isolation with API suites (#62–#69); channels closed unless declared, product servers subscribe as users (#75); server tokens off by default | `Tests/TenantApiPostman`, [CHANGELOG.md](../CHANGELOG.md) | – |
| R8 Confidentiality breach | partial | Eavesdropping, disclosure of secrets from files or logs | TLS hardening (minimum 1.2, no plaintext remote access) is pending PR [#130](https://github.com/ImagingTools/Puma/pull/130), not a current control; secrets in the encrypted secret store; passwords, tokens and hashes never logged; restore endpoint removed (#61) | [SecretStore.md](../SecretStore.md), [SecurityAudit.md](../SecurityAudit.md) | Puma does not encrypt data at rest in SQLite or PostgreSQL; operators must protect these stores and backups (see assumptions) |
| R9 Data integrity compromise | covered | SQL injection, manipulated requests | SQL with bind values, SQL text redacted in logs; GraphQL input checked against the schema | ImtCore `SQL_INJECTION_AUDIT.md`, `DatabaseConnection.md` | – |
| R10 Cryptography or key management failure | partial | Weak algorithms, lost or exposed keys | OpenSSL 3.0+; AES-256-GCM envelope encryption with an OS master key (DPAPI, Keychain, systemd credential); TOTP secrets encrypted with `mfa/key`; recovery file for the master key | [SecretStore.md](../SecretStore.md), ImtCore `SecretStore.md` | No rotation of `mfa/key` and the JWT key; passphrase of the TLS private key is in the settings, not in the secret store |
| R11 Rogue device or service impersonation | partial | Fake Puma server, fake product server | Server certificate (TLS); server tokens per client product, issued by the receiver; failed SSL setup stops the server | ImtCore `ServerTokens.md` | Check that `AuthClientSdk` and product servers verify the server certificate by default (peer verify mode) |
| R12 Administrative misuse and configuration error | partial | Misuse of administrator rights, insecure settings | Permissions for administration; optional second factor for administrators; audit of administrator actions in the user editor and of settings changes (`ConfigurationChanged`); system use notification; secure defaults (no default password, server tokens off) | [SecurityAudit.md](../SecurityAudit.md), [SystemUseNotification.md](../SystemUseNotification.md) | Changes made in PumaServerConfigurator while the server is stopped are not audited |
| R13 Update and supply-chain compromise | partial | Manipulated release, vulnerable dependency | Dependency list and SBOM; vulnerability handling with CVE and advisories; CodeQL | [Dependencies.md](../Dependencies.md), [SBOM.json](../SBOM.json), [VulnerabilityHandling.md](VulnerabilityHandling.md) | Releases are not signed (priority 1); SBOM is written by hand with version ranges (priority 1) |
| R14 Logging and auditability gaps | partial | Attacks that leave no trace | Security audit file (sign-in, lockout, tokens, passwords, rights, settings changes), JSON lines in UTC, rotated, owner-only | [SecurityAudit.md](../SecurityAudit.md) | Client address is not recorded; settings changes made while the server is stopped are not recorded |
| R15 Service disruption | partial | Request floods, slow clients, resource exhaustion | Request limit per client; request and keep-alive timeouts; thread limit; write watermark; account lockout per account | [MultiFactorAuthentication.md](../MultiFactorAuthentication.md#request-limit), [ImtCore RequestRateLimiting.md](https://github.com/ImagingTools/ImtCore/blob/380355ec0395f1bb43864262167b08df4752b7a7/Docs/Security/RequestRateLimiting.md) | Request limit is off by default and kept per server instance |
| R16 Biometric presentation attack | n/a | – | Puma processes no biometric data | – | – |
| R17 Remote biometric data injection | n/a | – | Puma processes no biometric data | – | – |
| R18 Policy lifecycle integrity | partial | Unnoticed weakening of the password or MFA policy | Policy settings only by administrators, read on every check; stricter rules apply to the next password | [PasswordPolicy.md](../PasswordPolicy.md) | Policy changes through the configurator while the server is stopped are not audited (same as R12) |

## 5. Essential requirements (CRA Annex I) at a glance

| Requirement | Where |
| --- | --- |
| Part I (2)(a) no known exploitable vulnerabilities | [VulnerabilityHandling.md](VulnerabilityHandling.md), CodeQL, dependency monitoring |
| (2)(b) secure by default | Section 4, R3, R4, R12; TLS hardening pending PR [#130](https://github.com/ImagingTools/Puma/pull/130) |
| (2)(c) security updates | [SECURITY.md](../../SECURITY.md#supported-versions) |
| (2)(d) protection from unauthorised access | R1–R7 |
| (2)(e), (2)(f) confidentiality and integrity | R8, R9, R10 |
| (2)(g) data minimisation | Only identity data needed for sign-in and authorization; no biometric data |
| (2)(h), (2)(i) availability, impact on other devices | R15 |
| (2)(j) limited attack surface | Restore endpoint removed (#61), channels closed unless declared (#75), server tokens off by default |
| (2)(k) mitigation of incidents | Lockout, token revocation, MFA reset by administrators |
| (2)(l) recording and monitoring | R14, [SecurityAudit.md](../SecurityAudit.md) |
| (2)(m) deletion of data | User deletion in the administration; product user documentation is an open Priority 1 item (Section 6) |
| Part II vulnerability handling | [VulnerabilityHandling.md](VulnerabilityHandling.md), [SBOM.json](../SBOM.json) |

## 6. Open items

Priority 1 (needed by the products for their own conformity):

1. Releases signed and checksums published (R13).
2. SBOM generated by the build with exact versions, ImtCore and ACF included (R13).
3. Document user deletion and its effects in product user documentation; owner: Security officer, coordinating with product documentation owners (Annex I (2)(m)).

Priority 2 (profile Substantial):

1. Second factor for administrators on by default, or required at the first setup (R3, R12).
2. Request limit on by default; lockout counters kept beyond a restart (R3, R15).
3. Security audit: client address, settings changes while the server is stopped, rights changes outside the user editor (R6, R12, R14, R18).
4. Independent vulnerability analysis (penetration test) at the level of AVA_VAN.2.
5. Decide on the second factor for external sign-in, personal access tokens and server tokens (R4).
6. Rotation of `mfa/key` and the JWT key; TLS key passphrase in the secret store (R10).
7. Verify hashed storage of personal access tokens and server tokens (R1) and certificate verification in the clients (R11).

Each open item gets an issue under #95; this table is updated when an item is closed.
