# System Use Notification (IEC 62443-4-2 CR 1.12)

Puma shows a configurable notification on the sign-in page before anybody signs in. Requires ImtCore #1252.

## Settings (group "Sign-in")

| Setting | Default | Meaning |
| --- | --- | --- |
| System use notification | empty | The text of the notification; empty: none |
| Require acceptance of the notification | off | Users tick "I have read and accept the notice above" before they can sign in |

Only administrators change settings (authorized personnel, as CR 1.12 asks).

With the acceptance required, the server refuses `Authorization`, `UserToken` and the external sign-in without
`systemUseNotificationAccepted: true`. Scripts and API clients that sign in with a password must send it.

## Wiring

- `PumaSignInSettings` (element `SignIn` of `PumaSettings`): the text and the acceptance setting.
- `PumaServerBase` → `PumaHandlers` → `RootDataController` → `Authorization/AuthorizationController`:
  `SystemUseNotificationTextParam`, `SystemUseNotificationAcknowledgmentParam`; `GetSystemUseNotification` in its
  `CommandIds`.
