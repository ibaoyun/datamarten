# @datamarten/legacy-import

Import dataC `.tsk` tasks and SQLite datasets into DataMarten, then compare the
imported tables against the legacy source.

```bash
pnpm --filter @datamarten/legacy-import cli -- import <task.tsk> --data-dir ~/.datamarten/tasks
pnpm --filter @datamarten/legacy-import cli -- compare <task.tsk> --data-dir ~/.datamarten/tasks
```

- Task id/name and workflow names are preserved.
- `tables[]` schemas are mapped to `@datamarten/dataset` fields and records are
  read from `<id>.db` tables `t_<tableId>` (`local_json`, falling back to
  `cloud_json`).
- Legacy workflow graphs (`jsonContent`) are **reported, not converted** yet;
  the imported task gets empty workflows with the same names.
- `compare` checks row counts, schemas, field PK flags, and the first differing
  row.

Use `--json` for machine-readable reports and `--overwrite` to replace an
existing task id.
