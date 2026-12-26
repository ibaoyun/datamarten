# @datamarten/builtin

Built-in capabilities and the example seed workflow for the Editor MVP.

```ts
import { NodeTypeRegistry } from '@datamarten/core'
import { registerBuiltinNodes, seedExampleWorkflow } from '@datamarten/builtin'

const registry = new NodeTypeRegistry()
registerBuiltinNodes(registry)
await seedExampleWorkflow(service) // creates demo-task only when the store is empty
```

## Capabilities

| typeKey | Purpose |
|---|---|
| `browser.open` | Open a URL and return the page/HTML |
| `browser.get_content` | Extract text/items by selector |
| `data.table_write` | Write rows to a task data table |
| `script.run` | Run a constrained script |
| `workflow.run` | Run another workflow in the same task |

The seed workflow is `示例任务 / 抓取公告`:
`browser.open` → `browser.get_content` → `data.table_write`, with parameter
values and `$nodeId/path` references filled in. It is created through the
public `WorkflowService` API; no execution is performed.
