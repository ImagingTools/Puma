# Sign-in in the Browser (Single Sign-On)

Applications can sign in on a page of Puma in the browser instead of asking for the password themselves. The browser
stays signed in, so the next application only asks "You are signed in as ..., continue?". Puma is the provider itself; no
external identity provider is needed. The protocol, the protection of the page and its limits are described in ImtCore
`Docs/Security/ExternalLogin.md`, "The server as its own provider". Requires ImtCore with `AccountLoginController`.

## Setting (page "Security", group "Sign-in")

| Setting | Default | Meaning |
| --- | --- | --- |
| Sign-in page in the browser | empty | Public address of the page, e.g. `https://auth.example.com/Puma/SignIn`. Empty: the applications offer no sign-in in the browser. |

- The path is always `/Puma/SignIn`; the host is the one the users' browsers reach, i.e. the address of a reverse proxy in
  front of Puma.
- **HTTPS is required**, because the page takes passwords. Plain HTTP is accepted only for `localhost` and the loopback
  addresses, e.g. `http://localhost:7788/Puma/SignIn` on a developer machine. Any other address leaves the feature off.
- A change applies at once, without a restart.

## How long a sign-in lasts

- The browser stays signed in for at most 8 hours and until its window is closed (a browser that restores its last
  session may keep the cookie longer, but not beyond the 8 hours).
- It ends earlier with the session on the server: sign-out in an application that was signed in this way, a new password,
  a disabled user, an administrator ending the sessions, the idle time of the group "Sessions".
- Every application has a session of its own. The sign-out in one of them does not end the others.

## What the page shows

- **Language**: that of the application the user comes from, else the one the browser prefers. German, Russian and
  Swedish are translated, everything else is English.
- **Name of the application**: the name of the product on the page "Products", so an administrator can change it there.
  A product that is not connected is shown with its ID. Products get the name when their server is authorized; the
  entry of a product connected earlier keeps the name it has.

## What applies as before

Password policy, account lockout, LDAP, the second factor, the system use notification, the request limit and the
security audit: the page signs in with the same command as the applications. The code of the second factor is asked for
once, on the page.

## Limitations

- An expired password and the setup of a second factor are handled in the application, not on the page.
- The user must confirm a sign-in only if they started it: whoever sends a link of a sign-in they began themselves would
  get the session. The page says so and names the application.

## Wiring

- `PumaSignInSettings` (`SignInPageUrl`) → `PumaSecuritySettings` → `PumaSettings` (`SignInPageUrlParam`).
- `PumaServerBase`: `ExternalLoginController` (`ImtAuthVoce`) with `AccountSignInUrlParam`, `JwtSessionController` and
  `MfaManager`; its tables `ExternalIdentities` and `ExternalLoginRecords` are created by themselves.
- `PumaHandlers` → `RootDataController` → `Authorization/AuthorizationController`: `ExternalLoginController`.
- `PumaHandlers`: the page `AccountSignIn` (`Puma/SignIn`) in `ExternalHttpRequestHandlers`; its texts come from the
  translations of ImtCore (`TranslationManager`), the names of the applications from `ConnectedProductCatalog`
  (`ClientProductCatalog`).
- The attribute `SignInPageUrl` of `PumaServerBase` is the default of the setting; only the test servers set it.
