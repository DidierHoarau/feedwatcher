# feedwatcher-proxy

Bundled reverse proxy for a single-host FeedWatcher deployment. It is a pinned
[Traefik](https://traefik.io/) v2.9.6 binary downloaded and started by
`start.sh`:

- entrypoints: `:9009` (web) and `:9008` (websecure)
- routes (`traefik-rules.yml`): `/api/` → FeedWatcher server on `localhost:8080`,
  everything else → the web app on `localhost:3000`

```
client ──► Traefik (:9009) ──┬─► feedwatcher-server (:8080)  /api/
                             └─► feedwatcher-web    (:3000)  /
```

## Client address and login rate limiting

Because Traefik proxies to `127.0.0.1:8080`, the server sees every request as
coming from loopback. The login route is rate limited to 10 attempts per minute
per client IP, so without cooperation all users would share a single bucket: ten
failed logins by anyone would block login for everybody until the window resets.

Tell the server to trust the immediate proxy by setting `TRUST_PROXY` on
`feedwatcher-server`:

```bash
TRUST_PROXY=true
# or, explicitly, the proxy address:
TRUST_PROXY=127.0.0.1/32,::1/128
```

With trust enabled, `req.ip` resolves to the client address added by Traefik, so
the 10/min bucket applies per real client. The value is read at startup and
validated — restart the server after changing it, and check the one-time
`Proxy trust: …` startup line to confirm the effective setting.

## Security notes

- `TRUST_PROXY=false` (the default) ignores `X-Forwarded-For`, so a client
  cannot spoof its address. This keeps the shared-loopback bucket described
  above; that is the current behaviour when the setting is unset.
- Only enable trust when the server port is not directly reachable by clients
  and the proxy sets `X-Forwarded-For` itself.
- `TRUST_PROXY=true` trusts only the immediate peer (the proxy); client-supplied
  extra hops further left in the header are ignored. For chains with more than
  one proxy, list the trusted upstream addresses/CIDRs explicitly instead.
