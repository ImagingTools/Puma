# Secret Store in Puma

Puma keeps its secrets in the ImtCore secret store (ImtCore `Docs/Security/SecretStore.md`): encrypted in one
file, with a master key protected by the operating system. Requires ImtCore #1250.

## What is kept there

| Secret | Name | Before |
| --- | --- | --- |
| Database password | `database/password` | settings file (obfuscated); before ImtCore #1259 also the composition (`Pasword`) |
| SMTP password | `smtp/password` | settings file, plain text |
| JWT key | `jwt/key` | `key.xml`, plain text |

## Files

| File | Default | Content |
| --- | --- | --- |
| Store | `<company data>/Secrets/secrets.json` | encrypted secrets |
| Master key (Windows, Linux without systemd credential) | `<company data>/Keys/master.key` | Windows: DPAPI-encrypted; Linux: owner-only |

On macOS the master key is in the Keychain; on Linux with systemd use a credential (see the ImtCore document).

**Back up the store together with a recovery file of the master key** (`SecretStoreTool export-recovery`, or the
PumaServerConfigurator); the key file alone cannot be restored on other hardware (DPAPI, TPM).

## PumaServerConfigurator

The page "Security" shows the state of the store below its settings: whether it is usable, the master key, its
protection and the number of secrets. There a recovery file is exported (passphrase of at least 12 characters, given
twice), imported on a new machine while there is no master key, and the master key is replaced (export a new
recovery file afterwards). The configurator uses the store of the service directly, like `SecretStoreTool`: run it
with an account that can use the master key.

The SMTP password is edited in a hidden field.

## Upgrade

- At the first start the database and SMTP passwords move from the settings into the store; the settings file is
  written without them at its next save.
- Since ImtCore #1259 the attribute `Pasword` of `DatabaseAccessSettings` is ignored, and Puma no longer sets it
  (there is no default password `root` any more). An installation of `PumaServerPg` whose database password was only
  in the composition loses it with that ImtCore update: the server can no longer connect to PostgreSQL. **Before the
  update**, put the password into the store; setting it again does no harm if it is already there:

  ```
  SecretStoreTool set database/password
  ```

  If the server already fails to connect after the update, set the password the same way and restart.
- The JWT key is generated new in the store: all users sign in once again. Delete `key.xml` afterwards.

## Wiring

- `PumaSecrets` (in `PumaSettings`, element `Secrets`): the store (`ImtCoreVoce/SecretStore`), its two files and the
  database password parameter.
- `PumaSettings/DatabaseAccessSettings.PasswordParam` → `Secrets/DatabasePassword`;
  `SmtpServerParams.SecretStore` → `Secrets/SecretStore`; `PumaServerBase/JwtSessionController.SecretStore` →
  `PumaSettings/SecretStore`.

## Database password for tests

`pumatest` (`Partitura/PumaVoce.arp/PumaTestHandler.acc`) connects to the PostgreSQL database `pumatest` on
`localhost:5432` and no longer has a password in the composition. Give it the password outside the repository:

- `~/.pgpass` (Windows: `%APPDATA%\postgresql\pgpass.conf`), read by libpq. One line, on Linux and macOS with
  mode `0600`:

  ```
  localhost:5432:pumatest:<user>:<password>
  ```

  `<user>` is the PostgreSQL user of the test connection; without `UserName` in the composition libpq uses the name of
  the operating system user.
- `PGPASSWORD` in the environment of the test run, for CI only (it is visible to other processes of the same user).
- Servers started for the tests (`PumaServerPg`) take the password from the secret store as described above.
