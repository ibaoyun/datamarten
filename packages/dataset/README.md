# @datamarten/dataset

SQLite dataset storage for one task database (`node:sqlite`).

```ts
import { TableStore } from '@datamarten/dataset'

const store = new TableStore('C:/Users/me/.datamarten/tasks/task-1.db')
store.ensureTable('公告', [
  { name: 'url', valueType: 'string', isPrimaryKey: true },
  { name: 'title', valueType: 'string' },
])
store.writeRecords('公告', [{ url: 'https://a', title: 'A' }])
const rows = store.readRecords('公告')
store.close()
```

- Records are JSON objects stored in `t_<hex(tableId)>` tables; schema
  metadata lives in `__datamarten_tables`.
- Table ids are hex-encoded in SQL identifiers, so Unicode names are safe.
- `writeRecords` dedupes/updates by `keyFields` or the schema primary keys;
  without keys it appends.
- Reads are ordered by stable rowid; optional `limit`/`offset`.
- WAL mode and a busy timeout are enabled.
