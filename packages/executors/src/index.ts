import type { LlmRuntime } from '@datamarten/contracts'
import type { NodeExecutor } from '@datamarten/core'
import type { TableStore } from '@datamarten/dataset'
import type { BrowserSessionManager } from './browser/browser_session_manager.ts'
import { CurlRunExecutor } from './curl_executor.ts'
import {
  CommentExecutor,
  ExtensionComponentExecutor,
} from './comment_component_executor.ts'
import {
  Base64Executor,
  FileDeleteExecutor,
  FilePathExecutor,
  FileReadWriteExecutor,
  FilesExecutor,
  FolderCreateExecutor,
  GbkExecutor,
  HtmlCleanExecutor,
  PathExistsExecutor,
  UrlEncodeExecutor,
  UrlParseExecutor,
} from './file_utils_executor.ts'
import {
  DateTimeBoundaryExecutor,
  DateTimeFormatExecutor,
  DateTimeOperationExecutor,
  FirstNotNullExecutor,
} from './datetime_executor.ts'
import {
  DataOperationExecutor,
  JsonParseExecutor,
  JsonStringifyExecutor,
  TextConstructExecutor,
  StringReplaceExecutor,
  TextRegexExecutor,
  TypeConvertExecutor,
} from './data_text_executor.ts'
import {
  ArrayInfoExecutor,
  DataConstructExecutor,
  ObjectDestructExecutor,
  ObjectMakeExecutor,
  ObjectMergeExecutor,
  SystemValueExecutor,
  TaskVarExecutor,
} from './data_transform_executor.ts'
import { FfmpegExecutor } from './ffmpeg_executor.ts'
import { MarkitdownConvertExecutor } from './markitdown_executor.ts'
import {
  PlaywrightActionExecutor,
  type PlaywrightAction,
} from './playwright_executor.ts'
import { ExcelReadExecutor, ExcelWriteExecutor } from './excel_executor.ts'
import { FlowIfExecutor } from './flow_if_executor.ts'
import {
  FlowCounterExecutor,
  FlowCounterResetExecutor,
  FlowExceptionExecutor,
  FlowOutputExecutor,
  FlowReturnExecutor,
  FlowStartExecutor,
  FlowWaitExecutor,
} from './flow_control_executor.ts'
import { HttpRequestExecutor } from './http_executor.ts'
import { LlmCompleteExecutor } from './llm_executor.ts'
import { ScriptRunExecutor } from './script_executor.ts'
import {
  ApiPluginExecutor,
  JwtExecutor,
  SignatureExecutor,
} from './security_api_executor.ts'
import {
  WebApiMethodExecutor,
  type WebApiDefinitionSource,
} from './webapi_executor.ts'
import { McpToolExecutor, type McpToolSource } from './mcp_executor.ts'
export * from './webapi_executor.ts'
export * from './mcp_executor.ts'
import { TableDefineExecutor } from './table_define_executor.ts'
import {
  TableAdminExecutor,
  TablePdfExportExecutor,
} from './table_admin_executor.ts'
import {
  TableQueryExecutor,
  TableReadExecutor,
} from './table_query_executor.ts'
import { TableWriteExecutor } from './table_write_executor.ts'

export * from './browser/browser_resolver.ts'
export * from './component_executor.ts'
export * from './component_manager.ts'
export * from './component_store.ts'
export * from './browser/browser_session_manager.ts'
export * from './cli_process.ts'
export * from './comment_component_executor.ts'
export * from './curl_executor.ts'
export * from './data_transform_executor.ts'
export * from './data_text_executor.ts'
export * from './datetime_executor.ts'
export * from './file_utils_executor.ts'
export * from './fs_utils.ts'
export * from './ffmpeg_executor.ts'
export * from './ffmpeg_output.ts'
export * from './markitdown_executor.ts'
export * from './playwright_executor.ts'
export * from './page_title.ts'
export * from './excel_executor.ts'
export * from './flow_control_executor.ts'
export * from './http_executor.ts'
export * from './llm_executor.ts'
export * from './script_executor.ts'
export * from './security_api_executor.ts'
export * from './table_define_executor.ts'
export * from './table_admin_executor.ts'
export * from './table_query_executor.ts'
export * from './table_write_executor.ts'

/** Registry of executors keyed by capability type key. */
export class NodeExecutorRegistry {
  private readonly executors = new Map<string, NodeExecutor>()

  register(typeKey: string, executor: NodeExecutor): void {
    if (this.executors.has(typeKey)) {
      throw new Error(`executor "${typeKey}" is already registered`)
    }
    this.executors.set(typeKey, executor)
  }

  /** Register or replace an executor (used by dynamic component refresh). */
  replace(typeKey: string, executor: NodeExecutor): void {
    this.executors.set(typeKey, executor)
  }

  get(typeKey: string): NodeExecutor | undefined {
    return this.executors.get(typeKey)
  }

  resolve(node: { typeKey: string }): NodeExecutor | undefined {
    return this.executors.get(node.typeKey)
  }

  has(typeKey: string): boolean {
    return this.executors.has(typeKey)
  }

  unregister(typeKey: string): boolean {
    return this.executors.delete(typeKey)
  }

  clear(): void {
    this.executors.clear()
  }
}

/** Options for the built-in executor registry. */
export interface BuiltinExecutorOptions {
  /** Enables `data.table_write`; required for dataset persistence. */
  dataDir?: string
  /** Resolve the partition directory owning one task's database file. */
  resolveTaskDir?: (taskId: string) => string | Promise<string>
  /** Enables `llm.complete`. */
  llmRuntime?: LlmRuntime
  /** Enables `browser.playwright.*` action nodes. */
  browserSessionManager?: BrowserSessionManager
  /** Enables `api.method` nodes. */
  webApiSource?: WebApiDefinitionSource
  /** Enables `mcp.call` nodes. */
  mcpSource?: McpToolSource
  /** Test seam for a custom dataset store. */
  tableStoreFactory?: (path: string) => TableStore
}

/** Registry with the built-in HTTP, script and dataset executors. */
export function createBuiltinExecutorRegistry(
  options: BuiltinExecutorOptions = {},
): NodeExecutorRegistry {
  const registry = new NodeExecutorRegistry()
  registry.register('http.request', new HttpRequestExecutor())
  registry.register('curl.run', new CurlRunExecutor())
  registry.register('markitdown.convert', new MarkitdownConvertExecutor())
  registry.register('script.run', new ScriptRunExecutor())
  registry.register('io.file_path', new FilePathExecutor())
  registry.register('io.files', new FilesExecutor())
  registry.register('io.file_read_write', new FileReadWriteExecutor())
  registry.register('io.folder_create', new FolderCreateExecutor())
  registry.register('io.file_delete', new FileDeleteExecutor())
  registry.register('io.path_exists', new PathExistsExecutor())
  registry.register('encode.base64', new Base64Executor())
  registry.register('url.encode', new UrlEncodeExecutor())
  registry.register('url.parse', new UrlParseExecutor())
  registry.register('encode.gbk', new GbkExecutor())
  registry.register('html.clean', new HtmlCleanExecutor())
  registry.register('security.signature', new SignatureExecutor())
  registry.register('security.jwt', new JwtExecutor())
  registry.register('api.plugin', new ApiPluginExecutor())
  if (options.webApiSource !== undefined) {
    registry.register(
      'api.method',
      new WebApiMethodExecutor(options.webApiSource),
    )
  }
  if (options.mcpSource !== undefined) {
    registry.register('mcp.call', new McpToolExecutor(options.mcpSource))
  }
  registry.register('flow.comment', new CommentExecutor())
  registry.register('component.extension', new ExtensionComponentExecutor())
  registry.register('flow.if', new FlowIfExecutor())
  registry.register('flow.start', new FlowStartExecutor())
  registry.register('flow.wait', new FlowWaitExecutor())
  registry.register('flow.output', new FlowOutputExecutor())
  registry.register('flow.return', new FlowReturnExecutor())
  registry.register('flow.exception', new FlowExceptionExecutor())
  registry.register('flow.counter', new FlowCounterExecutor())
  registry.register('flow.counter_reset', new FlowCounterResetExecutor())
  registry.register('data.object_make', new ObjectMakeExecutor())
  registry.register('data.object_merge', new ObjectMergeExecutor())
  registry.register('data.object_destruct', new ObjectDestructExecutor())
  registry.register('data.construct', new DataConstructExecutor())
  registry.register('data.array_info', new ArrayInfoExecutor())
  registry.register('time.now', new SystemValueExecutor('time.now'))
  registry.register(
    'time.timestamp',
    new SystemValueExecutor('time.timestamp'),
  )
  registry.register('id.uuid', new SystemValueExecutor('id.uuid'))
  registry.register(
    'context.task_id',
    new SystemValueExecutor('context.task_id'),
  )
  registry.register(
    'context.run_id',
    new SystemValueExecutor('context.run_id'),
  )
  registry.register(
    'context.workflow_id',
    new SystemValueExecutor('context.workflow_id'),
  )
  registry.register('data.var', new TaskVarExecutor())
  registry.register('data.operation', new DataOperationExecutor())
  registry.register('text.construct', new TextConstructExecutor())
  registry.register('string.replace', new StringReplaceExecutor())
  registry.register('text.regex', new TextRegexExecutor())
  registry.register('data.json_parse', new JsonParseExecutor())
  registry.register('data.json_stringify', new JsonStringifyExecutor())
  registry.register('data.type_convert', new TypeConvertExecutor())
  registry.register('datetime.format', new DateTimeFormatExecutor())
  registry.register('datetime.boundary', new DateTimeBoundaryExecutor())
  registry.register('datetime.operation', new DateTimeOperationExecutor())
  registry.register('data.first_not_null', new FirstNotNullExecutor())
  registry.register('office.excel_read', new ExcelReadExecutor())
  registry.register('office.excel_write', new ExcelWriteExecutor())
  if (options.browserSessionManager !== undefined) {
    for (const action of [
      'open',
      'goto',
      'go_back',
      'go_forward',
      'reload',
      'close',
      'config_print',
      'click',
      'dblclick',
      'fill',
      'focus',
      'type',
      'select',
      'check',
      'uncheck',
      'hover',
      'drag',
      'upload',
      'resize',
      'wait',
      'session',
      'storage',
      'storage_data',
      'attach',
      'cookie',
      'network',
      'route',
      'snapshot',
      'screenshot',
      'pdf',
      'tracing',
      'dialog',
      'tabs',
      'close_tab',
      'keyboard',
      'mouse',
      'get_element_html',
      'get_attribute',
      'get_page_info',
      'testing',
      'eval',
      'request',
    ] as const satisfies readonly PlaywrightAction[]) {
      registry.register(
        `browser.playwright.${action}`,
        new PlaywrightActionExecutor(action, {
          manager: options.browserSessionManager,
        }),
      )
    }
  }
  for (const operation of [
    'transcode',
    'trim',
    'extract_audio',
    'gif',
    'download',
    'run_raw',
  ] as const) {
    registry.register(
      `ffmpeg.${operation}`,
      new FfmpegExecutor(operation),
    )
  }
  if (options.llmRuntime !== undefined) {
    registry.register('llm.complete', new LlmCompleteExecutor(options.llmRuntime))
  }
  if (options.dataDir != null) {
    const resolver =
      options.resolveTaskDir !== undefined
        ? { resolveTaskDir: options.resolveTaskDir }
        : {}
    registry.register(
      'data.table_info',
      new TableAdminExecutor({
        dataDir: options.dataDir,
        operation: 'info',
        ...resolver,
      }),
    )
    registry.register(
      'data.table_delete',
      new TableAdminExecutor({
        dataDir: options.dataDir,
        operation: 'delete',
        ...resolver,
      }),
    )
    registry.register(
      'data.table_clear',
      new TableAdminExecutor({
        dataDir: options.dataDir,
        operation: 'clear',
        ...resolver,
      }),
    )
    registry.register(
      'data.table_define',
      new TableDefineExecutor({
        dataDir: options.dataDir,
        ...resolver,
        ...(options.tableStoreFactory !== undefined
          ? { storeFactory: options.tableStoreFactory }
          : {}),
      }),
    )
    registry.register(
      'data.table_query',
      new TableQueryExecutor({
        dataDir: options.dataDir,
        ...resolver,
        ...(options.tableStoreFactory !== undefined
          ? { storeFactory: options.tableStoreFactory }
          : {}),
      }),
    )
    registry.register(
      'data.table_read',
      new TableReadExecutor({
        dataDir: options.dataDir,
        ...resolver,
        ...(options.tableStoreFactory !== undefined
          ? { storeFactory: options.tableStoreFactory }
          : {}),
      }),
    )
    registry.register(
      'data.table_cursor_reset',
      new TableAdminExecutor({
        dataDir: options.dataDir,
        operation: 'reset-cursor',
        ...resolver,
      }),
    )
    registry.register(
      'data.table_write',
      new TableWriteExecutor({
        dataDir: options.dataDir,
        ...resolver,
        ...(options.tableStoreFactory !== undefined
          ? { storeFactory: options.tableStoreFactory }
          : {}),
      }),
    )
    registry.register(
      'office.table_pdf_export',
      new TablePdfExportExecutor({
        dataDir: options.dataDir,
        ...resolver,
        ...(options.tableStoreFactory !== undefined
          ? { storeFactory: options.tableStoreFactory }
          : {}),
      }),
    )
  }
  return registry
}
