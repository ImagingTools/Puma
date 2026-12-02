# Password Hashing in Puma

Puma stores user passwords as salted PBKDF2-HMAC-SHA256 hashes (ImagingTools/Puma#111). The implementation is the
`PasswordHasher` component of ImtCore; its format, verification and limits are described in ImtCore
`Docs/Security/PasswordHashing.md`.

## Wiring

| Composite | Component | Source |
| --- | --- | --- |
| `PumaVoce/Authorization` | `CredentialController` (sign-in) | `Partitura/PumaVoce.arp/Authorization.acc`, element `PasswordHasher` |
| `ImtUserAdministrationVoce/UsersPage` | `UserController`, `UserListController`, `CredentialController`, `PasswordPolicy` | wired in ImtCore |
| `ImtAuthVoce/UserCollectionDocumentService` | user editor | wired in ImtCore |

Old hashes are renewed through `imtauth::IPasswordHashStore`, which the user repository exports itself
(`UserSqlRepository`, `SQLiteUserRepository`). The `PasswordHashStore` reference of the `CredentialController` in
`Authorization` is exported as `UserCollection`, like in the ImtCore composites, so it gets the same repository and
nothing is wired separately.

The iteration count is exported as `PasswordHashIterations` (default 600 000). Leave it at the default unless the
sign-in time on the target hardware requires otherwise; it may not be lower than 100 000.

## Existing databases

No migration is needed. A user whose stored hash is still the MD5 hash of login and password signs in as before;
the server then replaces the hash with a salted one. The password history and the password change time are kept.
Users who never sign in keep the MD5 hash until an administrator sets a new password for them.

`pumatest/CTestBase` creates users with MD5 hashes on purpose, so the tests cover this path.

## Rollback

A server version from before this change cannot verify salted hashes. After a rollback, users who signed in on the new
version need a new password set by an administrator.
