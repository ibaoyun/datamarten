# DataMarten for Harness Desktop

This pack installs the DataMarten Host adapter, workflow-authoring skill, client
sidebar entry, and the Flutter Web editor into an existing Harness Desktop
profile.

## Install

```bash
node install.mjs
# or
node install.mjs --profile desktop --dsh-home C:/Users/me/.dsh
```

The installer:

1. copies `@datamarten/adapter-harness`, `@datamarten/skills`, and
   `@datamarten/harness-client` into `<profile>/node_modules/@datamarten/`;
2. copies the Flutter Web build to `<profile>/datamarten/web/`;
3. appends DataMarten rows to `<profile>/cordis.patch.yml` if absent, including
   `editor.webRoot` so the adapter starts the local API (8768) and editor
   static server (8770).

Restart Harness Desktop; DataMarten appears in the sidebar and the main panel
loads the editor served by the adapter.

## Platform behavior

- Inside Harness Desktop, file pickers and directory pickers use native Electron
  dialogs and return real local paths; file cards also offer "open containing
  folder". The editor detects the Harness parent bridge via its iframe message
  protocol.
- In a browser (B/S mode), the same editor falls back to browser file selection
  and temporary uploads; directory picker buttons stay hidden.
- Workflow execution and Harness Agent interaction remain in the local Harness
  Node Host in both modes.

## Build the pack

From the repository root:

```bash
pnpm run build
pnpm run flutter:build
pnpm run package:datamarten-desktop
```

The Flutter Web build must exist at `flutter/build/web` (or pass `--web-root`).

## Limits

- This is a profile plugin pack, not a signed `.exe`/`.dmg`; installer signing,
  auto-update, and bundled Electron resources remain in the Harness release
  pipeline (WP7.2/7.8 follow-up).
- Editor API/static ports default to random loopback ports, the bearer token is
  random per launch, and the client discovers them through the 8767 bootstrap
  endpoint. Explicit ports/token remain configurable for managed deployments.
