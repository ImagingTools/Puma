# Security Audit in Puma

Puma records security relevant events in an audit file of its own (ImagingTools/Puma#114, CRA Annex I Part I (2)(l)).
The component is the ImtCore `SecurityAuditLog`. Its events, format and masking of secrets are described in ImtCore
`Docs/Security/SecurityAudit.md`.

## What is recorded

| Event | Example |
| --- | --- |
| Sign-in, refused sign-in, sign-out | wrong password, account locked or disabled, expired password |
| Account lockout and unlock | |
| Personal access tokens | issued (ID, name, scopes), revoked, deleted |
| Passwords | changed by the user, reset by an administrator or account recovery, set in the user editor |
| Users and rights | user created (registration, superuser at setup, user editor); administrator flag, account state, groups, roles, permissions changed in the user editor |
| Settings of the server | a section changed by the superuser in the Settings window (actor, section, changed parameters); a change of the settings file, e.g. by PumaServerConfigurator while the server runs (changed groups) |

Passwords, tokens and hashes are never written.

## Settings (PumaServerConfigurator, page "Security", group "Security Audit")

| Setting | Default | Description |
| --- | --- | --- |
| Security audit enabled | on | Opt-out. Switch off only if another audit is in place. |
| Security audit file | `<company data>/Logs/SecurityAudit.log` | JSON lines, one event per line, UTC |

The file:
- is rotated at 10 MiB, and 10 rotated files are kept (`SecurityAudit.log.1` … `.10`);
- is created readable and writable only by the account that runs the server. On Windows, protect the `Logs` folder with
  an ACL for the service account and the administrators.

Each event also goes to the application log, as before, with the source `SecurityAudit`. Forwarding to syslog
(`UseSyslog`, Unix) is available in the component. Puma leaves it off.

## Letters to the security officer (page "Security", group "Security Alerts")

| Setting | Default | Description |
| --- | --- | --- |
| Security officer e-mail | empty | Addresses separated by commas; empty: no letters. Uses the mail server of the page "SMTP" |
| Report frequent sign-ins from | 10 | Successful sign-ins of one account within 10 minutes; 0 = off |

A letter is sent when an account is locked after wrong passwords or codes, when an account signs in unusually often and when a
stolen refresh token is used. After a letter, further alerts are collected for 10 minutes and sent together. An account that a
product or script uses to sign in for every request exceeds the number: raise it, or let the client keep its session or use a
personal access token. See ImtCore `Docs/Security/SecurityAudit.md`, "Security alerts".

## Wiring

| File | Change |
| --- | --- |
| `PumaSecuritySettings.acc` | `SecurityAuditEnabled`, `SecurityAuditFile` in the group `SecurityAudit` ("Security Audit") of the page "Security" |
| `PumaSecurityAlertSettings.acc` | The group "Security Alerts" |
| `PumaServerBase.acc` | Element `SecurityAlertNotifier` (`ImtAuthVoce`), given to `SecurityAuditLog`; the servers list it in `ComponentsToInitialize` |
| `PumaServerBase.acc` | Element `SecurityAuditLog`, given to `AccountLockoutController`, `PersonalAccessTokenController`, `UserCollectionDocumentService` and `PumaHandlers` |
| `PumaHandlers.acc`, `RootDataController.acc`, `Authorization.acc` | Pass it on to the sign-in (`AuthorizationController`) and to `UsersPage` (`UserController`) |
| `PumaServerBase.acc` | Element `ServerSettingsAdministration` (ImtCore `ImtGraphQlVoce`): the settings changed in the Settings window and `SettingsAudit` of the settings, see ImtCore `Docs/Administration/ServerSettings.md` |

## Not yet recorded

- the client address;
- rights changes through `UserAdd`/`UserUpdate` and in the role editor (they are in the document history).
