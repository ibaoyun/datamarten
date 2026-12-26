# @datamarten/executors

Node-side `NodeExecutor` implementations for the kernel engine.

```ts
import { createBuiltinExecutorRegistry } from '@datamarten/executors'

const executors = createBuiltinExecutorRegistry()
const result = await runWorkflow(workflow, {
  taskId,
  resolveExecutor: node => executors.resolve(node),
})
```

## Built-in executors

| typeKey | Behaviour |
|---|---|
| `http.request` | Fetch URL; supports `query`, string `body`, and `json` convenience body. Returns status/ok/contentType/headers/body/json. Non-2xx is returned; network errors/timeouts/cancellation throw. Default timeout 30s. |
| `script.run` | Runs an ES module with Node in a temp directory. Node permission model (fs read/write limited to the temp dir), 128MB default heap limit, args as `DATAMARTEN_ARGS` JSON and stdin, 1MB output cap. Returns `ok/stdout/stderr/exitCode/durationMs/json`. Timeout/cancellation/overflow throw. Default timeout 30s. |
| `data.table_define` | Creates/updates a table schema and primary keys in `<dataDir>/<taskId>.db` without writing rows. Registered only when `createBuiltinExecutorRegistry({ dataDir })` is used. |
| `data.table_write` | Writes rows into `<dataDir>/<taskId>.db` via `@datamarten/dataset`; dedupes by `keyFields`/primary keys. Registered only when `createBuiltinExecutorRegistry({ dataDir })` is used. |
| `data.table_query` | Reads task records, applies equality filters, limit/offset, and returns `{rows,count}`. Registered only with `dataDir`. |
| `ffmpeg.transcode` / `trim` / `extract_audio` / `gif` / `download` / `run_raw` | Separate media verbs; argument arrays (no shell), timeout/cancel, stderr cap, `ok/exitCode/outputFile/durationMs`. |
| `llm.complete` | Direct model completion via `LlmRuntime`; prompt/system/provider/model/temperature/maxTokens/outputSchema/timeout/retries, returns text/structured/model/usage. Registered only with `llmRuntime`. |
| `office.excel_read` / `office.excel_write` | ExcelJS-based xlsx read/write; header-row records or matrix, sheet names, auto headers. |
| `pdf.extract_text` | pdfjs-dist text extraction with page ranges (`1-3,5`); returns pageCount/pages/text. |
| `agent.run` | Forwards prompt/preset/tools/outputSchema/provider/model/timeout to an `AgentRuntime` and projects text/structured/sessionId/usage. Registered only when `createBuiltinExecutorRegistry({ agentRuntime })` is used (WP3.4). |
| `browser.open` / `get_content` / `click` / `fill` / `screenshot` / `wait` | Delegates to a `BrowserExecutor` port. Registered only with `createBuiltinExecutorRegistry({ browserExecutor })`; the standalone runtime supplies `AgentBrowserExecutor` (WP6.1/6.2). |

Executors observe the engine's `AbortSignal`. They are not sandboxed yet;
the sandbox/resource work is a later hardening WP.
