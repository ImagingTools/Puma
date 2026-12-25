# System Use Notification (IEC 62443-4-2 CR 1.12)

Puma shows a configurable notification on the sign-in page before anybody signs in. Requires ImtCore #1252.

## Settings (page "Security", group "Sign-in")

| Setting | Default | Meaning |
| --- | --- | --- |
| System use notification | empty | The text of the notification; empty: none |
| Require acceptance of the notification | off | Users tick "I have read and accept the notice above" before they can sign in |

Only administrators change settings (authorized personnel, as CR 1.12 asks).

With the acceptance required, the server refuses `Authorization` and `UserToken` (also the LDAP sign-in) and the
external sign-in without `systemUseNotificationAccepted: true`. Scripts and API clients that sign in with a password
must send it.

## Limitations

- Desktop clients that sign in through the client SDK (`AuthClientSdk`, `iauth::ILogin`) show no notification and
  send no acceptance: while the acceptance is required, their sign-in is refused. Require the acceptance only where
  the users sign in through the web sign-in page.
- The settings page edits the text in one line; on the sign-in page it is wrapped to the width of the page.
- The text is one text for all languages.

## Wiring

- `PumaSignInSettings` (element `SignIn` of `PumaSecuritySettings`, the page "Security"): the text and the acceptance setting.
- `PumaServerBase` → `PumaHandlers` → `RootDataController` → `Authorization/AuthorizationController`:
  `SystemUseNotificationTextParam`, `SystemUseNotificationAcknowledgmentParam`; `GetSystemUseNotification` in its
  `CommandIds`.
