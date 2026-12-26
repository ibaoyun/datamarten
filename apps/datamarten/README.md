# @datamarten/runtime

DataMarten standalone runtime: boots the kernel, local HTTP API, and CLI without
Harness.

## Server

```bash
pnpm --filter @datamarten/runtime start
# or with a fixed port/token:
DATAMARTEN_PORT=8766 DATAMARTEN_TOKEN=dev-token pnpm --filter @datamarten/runtime start
```

`GET /health` and `GET /v1/hello` require `Authorization: Bearer <token>`; the
startup output prints the URL and token. The server binds `127.0.0.1` and uses
an ephemeral port by default.

Storage uses one unified root (`~/.datamarten` by default, or
`DATAMARTEN_ROOT` / `--root-dir`):

- `tasks/`: task documents, tables, runs, partitions, WebAPI/MCP configs and authoring state
  - default partition: files directly under `tasks/`
  - named partition: `tasks/<partitionName>/` containing that partition's task files, tables, `runs/` and `task-run-states/`
- `components/`: custom component scripts
- `pwprofiles/`: Playwright browser profiles

`--data-dir` / `DATAMARTEN_DATA_DIR` can override only the task data directory;
sibling directories are then derived from its root.

The `/v1` API includes tasks, workflows, catalog, validate/apply, run/runs, and
run pause/resume/cancel. See `@datamarten/adapter-standalone` for the route
table.

## CLI

```bash
pnpm --filter @datamarten/runtime cli -- task list
pnpm --filter @datamarten/runtime cli -- task show <task>
pnpm --filter @datamarten/runtime cli -- run <task> [workflow]
pnpm --filter @datamarten/runtime cli -- runs [task]
pnpm --filter @datamarten/runtime cli -- catalog
pnpm --filter @datamarten/runtime cli -- serve --port 8766
pnpm --filter @datamarten/runtime cli -- shell --no-open
```

- `<task>` / `<workflow>` accept an id or name.
- `run` executes directly against the data directory; no server is required.
- Add `--json` for machine-readable output.
- `--resume rerunCurrent|runNext|jumpToNode` resumes once if the run pauses.
- Exit codes: `0` completed, `2` paused, `1` failed/stopped or CLI error.
- `--root-dir <dir>` sets the unified root; `--data-dir <dir>` overrides only the task data directory (and `DATAMARTEN_DATA_DIR` is its env equivalent).
- `shell` starts the runtime API plus a loopback static server for the Flutter
  Web editor and prints/opens the editor URL. Use `--web-root` if the build is
  not under `flutter/build/web`, `--web-port` for a fixed editor port, and
  `--no-open` in headless environments.

See `docs/plan.md` at the repository root.
