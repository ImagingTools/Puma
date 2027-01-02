# Password Policy in Puma

Puma applies the ImtCore password policy (`PasswordPolicy` of `ImtUserAdministrationVoce/UsersPage`) to every place
where a password is set or checked (ImagingTools/Puma#116). The rules and their implementation are described in ImtCore
`Docs/Security/PasswordPolicy.md`.

## Where it applies

One policy instance (`UsersPage/PasswordPolicy`) serves all of these:

| Path | Check |
| --- | --- |
| `CreateSuperuser` (first administrator at setup) | strength, frequently used passwords |
| `RegisterUser`, `UserAdd`, `ChangePassword` | strength, frequently used passwords, history, minimum age (`ChangePassword` by the user only) |
| User editor (`UserCollectionDocumentService`) | strength, frequently used passwords, history |
| Sign-in (`Authorization`) and token refresh (`GqlJwtSessionController`) | password expiry, required change |

The first administrator account has no default password. Clients ask for it when the server has no superuser
(`SuperuserPasswordPage`), and the server refuses a password that the policy does not accept. The client reads the rules
with `GetPasswordPolicy`.

## Defaults

| Rule | Default | Note |
| --- | --- | --- |
| Minimum length | 12 | NIST SP 800-63B allows 8 as the minimum; 12 or more is recommended. |
| Maximum length | 128 | Long passphrases are allowed. |
| Frequently used passwords | refused | Compiled-in list of about 16 700 entries (ImtCore `CommonPasswords.cpp`). Puma needs no network access for it. |
| Password equal to the login | refused | |
| Password history | 5 | The last 5 passwords and the current one cannot be reused. |
| Minimum age | 0 days | Off. |
| Maximum age | 0 days | Off. NIST SP 800-63B advises against forced periodic changes. |
| Special character | required | At least one character that is neither a letter nor a digit nor a space. NIST SP 800-63B advises against composition rules; switch it off if your guideline follows it. |
| Other character classes | not required | NIST SP 800-63B advises against composition rules. |
| Temporary passwords from administrators | on | A password an administrator sets for another user must be changed at the first sign-in. |
| Lifetime of a temporary password | 7 days | Afterwards an administrator has to set a new one. |

## Settings (PumaServerConfigurator)

The group **Password Policy** in the server settings holds these values. The server reads them on every check, so a change
takes effect without a restart:

| Setting | Default | Bounds |
| --- | --- | --- |
| Minimum password length | 12 | at least 8, at most the maximum length |
| Password history | 5 | 0–24, 0 = off |
| Minimum password age (days) | 0 | 0 = off |
| Maximum password age (days) | 0 | 0 = never |
| Require a special character | on | |
| Temporary passwords from administrators | on | |
| Lifetime of a temporary password (days) | 7 | 0–365, 0 = unlimited |

A value without a setting falls back to the composite: minimum length 12, history 5, ages off. The configurator accepts only whole numbers in the bounds above; the server bounds a value from elsewhere again.

Existing passwords stay valid when a rule becomes stricter. The rules apply to the next password a user sets. A shorter
maximum age, however, makes old passwords expire at the next sign-in.

## Update from an earlier version

- Passwords set before the update stay as they are and are not temporary.
- Users created earlier with `mustChangePassword` who have not signed in for more than 7 days need a new password from an
  administrator.
- Scripts and products that create a user with `UserAdd` (or the client SDK) and sign in as this user at once are sent to the
  password change. They change the password first with `ChangePassword`, or the administrator switches **Temporary passwords
  from administrators** off.
- A new password without a special character is refused, also from scripts.

## Wiring

| File | Change |
| --- | --- |
| `PumaPasswordPolicySettings.acc` | Whole-number parameters (`ImtCorePck/TextStoredNumericParam` with `NumericConstraints` of precision 0, stored under the `Text` tag as before) `MinPasswordLength`, `PasswordHistoryDepth`, `MinPasswordAge`, `MaxPasswordAge`, `TemporaryPasswordLifetime` and the switches `RequireSpecialChar`, `TemporaryAssignedPasswords` in the group "Password Policy" of the page "Security" (`PumaSecuritySettings`); their constraints are the bounds of the configurator |
| `PumaServerBase.acc` | Passes the settings to `PumaHandlers`. The user editor service gets `PumaHandlers/PasswordPolicy`. |
| `PumaHandlers.acc`, `RootDataController.acc` | Pass the settings on to `UsersPage`, set the minimum length 12 and the list of frequently used passwords, and export the policy |
| `Authorization.acc` | `AuthorizationController` and `GqlJwtSessionController` take the policy (`PasswordPolicy`) |

## Tests

The test servers (`PumaServerPgTest`, `PumaServerSlTest`) switch the special character and the temporary passwords off, so the
suites create users and sign in as before.

The Postman suite uses passwords that the policy accepts. A test that needs a weak password, for example
the `RegisterUser` check with the password `1`, expects the refusal.
