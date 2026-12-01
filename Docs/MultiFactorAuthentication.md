# Two-Factor Authentication and Request Limits in Puma

Puma uses the ImtCore second factor (TOTP) and request rate limiting
(ImtCore `Docs/Security/MultiFactorAuthentication.md` and `Docs/Security/RequestRateLimiting.md`).
This page describes the Puma settings and wiring. Requires ImtCore with the `MfaManager`
composite (ImtCore PR #1238).

## Settings (group "Security")

| Setting | Default | Meaning |
| --- | --- | --- |
| Two-factor authentication for administrators | on | Administrators and `su` need a code of an authenticator app. Without a second factor they set one up at the next sign-in. |
| Two-factor authentication for all users | off | Every user needs a code. |
| Limit requests per client | on | Per client address and minute: 600 requests, 10 sign-in and similar requests; more get HTTP 429. |

The test servers (`PumaServerSlTest`, `PumaServerPgTest`) switch the administrator requirement and the
request limit off, so the API and WebSocket suites sign in as before.

## Key file

The TOTP secrets are encrypted with a key in `<company data>/Keys/server.key` (`MfaKeyFile`).
The server creates it on first use, readable by the server account only.

**Back up the key file together with the database.** Without it no stored second factor works,
and an administrator must reset the second factor of every user.

## First sign-in of an administrator

1. Sign in with login and password.
2. The setup dialog shows a key and an `otpauth://` link: add them to an authenticator app
   (Microsoft Authenticator, Google Authenticator, FreeOTP, ...).
3. Enter the code of the app. The dialog shows 10 recovery codes once: keep them safe.
4. Enter a new code of the app to finish the sign-in.

A lost phone: sign in with a recovery code, or ask an administrator to reset the second factor
(user administration, "Two-factor authentication: Reset").

## Reverse proxy

Behind a reverse proxy every request comes from the proxy address, and all clients share one limit.
List the proxy addresses in the `TrustedProxies` attribute of `HttpServerFramework` and
`WebSocketServerFramework` (`PumaServerBase`), so the client address is taken from `X-Forwarded-For`.

## Wiring

- `PumaServerBase/MfaManager` (`ImtAuthVoce/MfaManager`, table `MfaCredentials`, created automatically)
  is passed through `PumaHandlers` and `RootDataController` to `Authorization/AuthorizationController`.
- `Authorization/AuthorizationController.CommandIds` lists `GetMfaStatus`, `BeginMfaEnrollment`,
  `CompleteMfaEnrollment`, `RegenerateMfaRecoveryCodes`, `DisableMfa` and `ResetUserMfa`.
- `HttpServerFramework` and `WebSocketServerFramework` take the request limit switch from the settings.

## Known limitations

- Sign-in through an external identity provider, personal access tokens and server tokens do not ask for a code.
- The setup dialog shows no QR code.
- The request limit is kept in memory per server instance.
