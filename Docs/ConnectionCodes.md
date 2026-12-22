# Connection Codes

An organization has a connection code by default: another organization adds it to its address book or to a contract by
the code, and a user connects to it by the code. An installation whose organizations are set up by one of them, with
their contracts, needs no codes.

## Setting (page "Security", group "Organizations")

| Setting | Default | Meaning |
| --- | --- | --- |
| Connection codes | on | Off: no organization has a code, no code given before is accepted, and the clients show nothing about codes |

The setting applies to every product of the server. The codes and the connections made before stay in the database:
switched on again, the organizations have their old codes. Connections through the directory of the organizations and
through contracts do not depend on it.

## Wiring

- `PumaSecuritySettings` (element `Security` of `PumaSettings`): `ConnectionCodesEnabled` in the group `Organizations`.
- `PumaServerBase` → `TenantController` → `TenantConnectionManager/TenantConnectionRequestManager`:
  `ConnectionCodesEnabledParam`.
- The clients ask with `GetConnectionCodeSettings`.
