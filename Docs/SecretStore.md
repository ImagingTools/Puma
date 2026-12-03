# Secret Store in Puma

Puma keeps its secrets in the ImtCore secret store (ImtCore `Docs/Security/SecretStore.md`): encrypted in one
file, with a master key protected by the operating system. Requires ImtCore #1250.

## What is kept there

| Secret | Name | Before |
| --- | --- | --- |
| Database password | `database/password` | settings file (obfuscated) and the composition (`Pasword`) |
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
twice), imported on a new machine while there is no usable master key, and the master key is replaced (export a new
recovery file afterwards). The configurator uses the store of the service directly, like `SecretStoreTool`: run it
with an account that can use the master key.

The SMTP password is edited in a hidden field.

## Upgrade

- At the first start the database and SMTP passwords move from the settings into the store; the settings file is
  written without them at its next save. A database password that only exists in the composition (`root`) moves too:
  set the real one with `SecretStoreTool set database/password` and restart.
- The JWT key is generated new in the store: all users sign in once again. Delete `key.xml` afterwards.

## Wiring

- `PumaSecrets` (in `PumaSettings`, element `Secrets`): the store (`ImtCoreVoce/SecretStore`), its two files and the
  database password parameter.
- `PumaSettings/DatabaseAccessSettings.PasswordParam` → `Secrets/DatabasePassword`;
  `SmtpServerParams.SecretStore` → `Secrets/SecretStore`; `PumaServerBase/JwtSessionController.SecretStore` →
  `PumaSettings/SecretStore`.
