# Transport Security (TLS) in Puma

Puma encrypts its connections with TLS 1.2 or later and, without TLS, accepts connections from the local host only.
The implementation is in ImtCore (ImtCore `Docs/Security/TransportSecurity.md`, ImtCore #1273). Puma risks R8 and R11
of the risk analysis; CRA Annex I Part I (2)(b) and (2)(e).

## Behaviour

| SSL in the server settings | PumaServerPg / PumaServerSl listen on | Note |
| --- | --- | --- |
| on, certificate and key readable | all interfaces, HTTPS and WSS | TLS 1.2 or later |
| on, certificate or key missing | nothing | The server does not start without the encryption it was asked for. |
| off | `127.0.0.1` only, HTTP and WS | A warning in the log. For a reverse proxy on the same host that terminates TLS. |

A protocol setting of TLS 1.0 or 1.1 is raised to TLS 1.2 or later; the settings page marks those options as insecure.

The test servers (`PumaServerSlTest`, `PumaServerPgTest`) still accept unencrypted connections from the network, so the
API and WebSocket suites run as before.

## Upgrade

An installation that runs **without SSL** and is reached **from other hosts** (desktop clients, product servers,
a reverse proxy on another host) is no longer reachable after the update. Before the update, do one of these:

1. **Recommended:** switch SSL on in PumaServerConfigurator (group *SSL Configuration*) with a certificate and its key.
   Clients connect with `https://` and `wss://`.
2. Put a reverse proxy on the same host that terminates TLS and forwards to `http://127.0.0.1:<port>`. List it in
   `TrustedProxies` (see [MultiFactorAuthentication.md](MultiFactorAuthentication.md#request-limit)).
3. Only if neither is possible and the network is otherwise protected: set `AllowUnencryptedRemoteConnections` to
   `true` in the executable composition (`PumaServerPg.acc` or `PumaServerSl.acc`, element `PumaServerBase`). The data,
   passwords and tokens included, then cross the network as plain text.

Use `127.0.0.1` rather than `localhost` in scripts on the same host: `localhost` can resolve to `::1`, on which the
server does not listen.

## Wiring

| File | Change |
| --- | --- |
| `PumaServerBase.acc` | `HttpServerFramework` and `WebSocketServerFramework`: `AllowUnencryptedRemoteConnections` = `false`, exported under the same name |
| `PumaServerSlTest.acc`, `PumaServerPgTest.acc` | `PumaServerBase.AllowUnencryptedRemoteConnections` = `true` |
| `Tests/Docker` | Uses `127.0.0.1` instead of `localhost` |
