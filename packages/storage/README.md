# @datamarten/storage

Node-only text file store for persisted DataMarten documents.

```ts
import { createFileStore } from '@datamarten/storage'

const store = createFileStore()
await store.write(path, text)
const text = await store.read(path)   // undefined when missing
await store.delete(path)
```

- Writes create parent directories automatically.
- A document is written to a temporary sibling and published with an atomic
  rename; failed writes leave the previous document intact.
- `read` returns `undefined` for `ENOENT`; other errors propagate.
- `delete` returns whether a file was removed.

`FileTaskDocumentStore` implements the kernel's `TaskDocumentStore`:

```ts
import { FileTaskDocumentStore } from '@datamarten/storage'

const store = new FileTaskDocumentStore('C:/Users/me/.datamarten/tasks')
await store.write('task-1', document)
const ids = await store.list()
```

Each task is one `<taskId>.json` file. Unsafe ids (`../`, slashes) are rejected.

`FileRunRecordStore` stores run records as `<runId>.json` under a root
directory (typically `<dataDir>/runs`):

```ts
import { FileRunRecordStore } from '@datamarten/storage'
const runs = new FileRunRecordStore('C:/Users/me/.datamarten/tasks/runs')
```
