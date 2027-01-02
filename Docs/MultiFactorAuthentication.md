# Two-Factor Authentication and Request Limits in Puma

Puma uses the ImtCore second factor (TOTP) and request rate limiting
(ImtCore `Docs/Security/MultiFactorAuthentication.md` and `Docs/Security/RequestRateLimiting.md`).
This page describes the Puma settings and wiring. Requires ImtCore with the `MfaManager`
composite (ImtCore PR #1238) and the Puma secret store (Puma PR #122, `Docs/SecretStore.md`).

## Settings (group "Security")

| Setting | Default | Meaning |
| --- | --- | --- |
| Two-factor authentication for administrators | off | Administrators and `su` need a code of an authenticator app. Without a second factor they set one up at the next sign-in. |
| Two-factor authentication for all users | off | Every user needs a code. |
| Limit requests per client | off | Per client address and minute: 600 requests, 10 sign-in and similar requests; more get HTTP 429. See "Request limit" below before switching it on. |
| Trusted proxies | empty | Addresses of reverse proxies, separated by commas. |
| Exempt clients | empty | Addresses whose requests are not limited, separated by commas. |

The settings are on the page "Security" of the PumaServerConfigurator: the second factor in the group "Sign-in",
the limit, the proxies and the exempt clients in the group "Request Limit". They are the composite
`PumaSecuritySettings` (element `Security` of `PumaSettings`).

With the defaults an update changes nothing for the users: nobody is asked for a code until a user sets up a second
factor or an administrator switches a requirement on. Before switching the requirement for administrators on, back up
the key (see "Key") and make sure every integration that signs in with the password of an administrator can send a code.

The test servers (`PumaServerSlTest`, `PumaServerPgTest`) switch the administrator requirement off, so the API and
WebSocket suites sign in as before.

## Key

The TOTP secrets are encrypted with the key `mfa/key` of the secret store (`PumaSettings/SecretStore`), which is
protected by the master key of the operating system. The server creates the key at the first setup of a second factor
and never replaces it.

**Back up the secret store with a recovery file together with the database** (`SecretStoreTool export-recovery`,
see `Docs/SecretStore.md`). Without the key no stored second factor works, and an administrator must reset the second
factor of every user.

## First sign-in of an administrator

1. Sign in with login and password.
2. The setup dialog shows a key and an `otpauth://` link: add them to an authenticator app
   (Microsoft Authenticator, Google Authenticator, FreeOTP, ...).
3. Enter the code of the app. The dialog shows 10 recovery codes once: keep them safe.
4. Enter a new code of the app to finish the sign-in.

A lost phone: sign in with a recovery code, or ask an administrator to reset the second factor
(user administration, "Two-factor authentication: Reset"). The reset needs the permission
`/Administration/Users/Edit/Change` (`Authorization/ResetUserMfaPermission`) and a session; a personal access
token cannot reset.

The desktop login of ImtCore and `AuthClientSdk` ask for the code too: the SDK has
`CAuthorizationController::LoginWithSecondFactor()`, which answers `LoginStatus::SecondFactorRequired` after a right
password. `Login()` stays as it was and fails for an account with a second factor.

## Password change

A user with a second factor who changes the password outside of a session, for example an expired one at the sign-in, enters a
code of the app there too. The administrator's reset and the recovery by e-mail need no code; the next sign-in does.

## Request limit

Before switching "Limit requests per client" on:

- Behind a reverse proxy every request comes from the proxy address, and all clients share one limit. Enter the proxy
  addresses in "Trusted proxies", so the client address is taken from `X-Forwarded-For`.
- A product server (ProLife, Lisa, ...) forwards the requests of all its users from one address. Enter the addresses of
  the product servers in "Exempt clients", and limit the users on the product server itself.

A changed list applies to the next request; an entry that is no address is skipped.

## Wiring

- `PumaServerBase/MfaManager` (`ImtAuthVoce/MfaManager`, table `MfaCredentials`, created automatically)
  is passed through `PumaHandlers` and `RootDataController` to `Authorization/AuthorizationController`.
- `Authorization/AuthorizationController.CommandIds` lists `GetMfaStatus`, `BeginMfaEnrollment`,
  `CompleteMfaEnrollment`, `RegenerateMfaRecoveryCodes`, `DisableMfa` and `ResetUserMfa`.
- `Authorization/AuthorizationController.CommandPermissions` gives `ResetUserMfa` the permission
  `/Administration/Users/Edit/Change`, checked by `CheckPermissionOr`.
- `RootDataController` also gives the `MfaManager` to `UsersPage` (`UserController`), for the password change.
- `MfaManager.SecretStore` is `PumaSettings/SecretStore`.
- `HttpServerFramework` and `WebSocketServerFramework` take the request limit switch, the trusted proxies
  (`TrustedProxiesParam`) and the exempt clients (`RequestRateLimitExemptClientsParam`) from the settings.

## Known limitations

- Sign-in through an external identity provider, personal access tokens and server tokens do not ask for a code.
- The setup dialog shows no QR code.
- The request limit is kept in memory per server instance.
