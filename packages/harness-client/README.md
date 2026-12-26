# @datamarten/harness-client

Thin Harness client plugin for DataMarten (WP0.3 spike).

- Registers a `sidebar.panellist` entry labelled **DataMarten**.
- Registers the matching `main` keyed panel, which embeds the Flutter Web editor.

The panel resolves its target from localStorage (development) or URL parameters:

| localStorage | URL fallback | Meaning |
|---|---|---|
| `datamarten.editor` | `datamartenEditor` / `datamartenUrl` | Flutter Web editor URL |
| `datamarten.api` | `datamartenApi` | Runtime API URL |
| `datamarten.token` | `datamartenToken` | Runtime bearer token |

Harness token login redirects and drops query parameters, so localStorage is the
reliable explicit-config channel. When editor/api/token are not all configured,
the panel fetches the loopback bootstrap
(`http://127.0.0.1:8767/bootstrap` by default, or `datamartenBootstrap`) and
uses the random editor URL, API URL and launch token the adapter publishes only
to local Harness/desktop Origins. There is no fixed-token fallback.

The plugin intentionally contains no business UI.

Build:

```bash
pnpm exec tsc -b packages/harness-client/tsconfig.json
pnpm --filter @datamarten/harness-client bundle
```

Test:

```bash
pnpm vitest run packages/harness-client/tests/panel.client.spec.tsx
```
