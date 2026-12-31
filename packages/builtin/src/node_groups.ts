import type { NodeType } from '@datamarten/core'

/**
 * Fine-grained second-level groups inside each top-level category.
 *
 * Top-level `category` remains stable for existing UI/API consumers. The
 * `subcategory` id lets AI/catalog clients load only the part of a large group
 * they need instead of receiving every capability in that category.
 */
export const NODE_SUBCATEGORY_BY_TYPE_KEY: Readonly<Record<string, string>> = {
  // Playwright / browser
  'browser.playwright.open': 'session',
  'browser.playwright.close': 'session',
  'browser.playwright.attach': 'session',
  'browser.playwright.session': 'session',
  'browser.playwright.config_print': 'session',
  'browser.playwright.resize': 'session',
  'browser.playwright.goto': 'navigation',
  'browser.playwright.go_back': 'navigation',
  'browser.playwright.go_forward': 'navigation',
  'browser.playwright.reload': 'navigation',
  'browser.playwright.fill': 'input',
  'browser.playwright.focus': 'input',
  'browser.playwright.type': 'input',
  'browser.playwright.select': 'input',
  'browser.playwright.check': 'input',
  'browser.playwright.uncheck': 'input',
  'browser.playwright.keyboard': 'input',
  'browser.playwright.mouse': 'input',
  'browser.playwright.click': 'pointer',
  'browser.playwright.dblclick': 'pointer',
  'browser.playwright.hover': 'pointer',
  'browser.playwright.drag': 'pointer',
  'browser.playwright.upload': 'pointer',
  'browser.playwright.wait': 'page',
  'browser.playwright.dialog': 'page',
  'browser.playwright.tabs': 'page',
  'browser.playwright.close_tab': 'page',
  'browser.playwright.snapshot': 'inspect',
  'browser.playwright.get_element_html': 'inspect',
  'browser.playwright.get_attribute': 'inspect',
  'browser.playwright.get_page_info': 'inspect',
  'browser.playwright.testing': 'inspect',
  'browser.playwright.screenshot': 'capture',
  'browser.playwright.pdf': 'capture',
  'browser.playwright.tracing': 'capture',
  'browser.playwright.storage': 'storage',
  'browser.playwright.storage_data': 'storage',
  'browser.playwright.cookie': 'storage',
  'browser.playwright.network': 'network',
  'browser.playwright.route': 'network',
  'browser.playwright.request': 'network',
  'browser.playwright.eval': 'script',

  // Data / processing
  'data.table_define': 'table',
  'data.table_write': 'table',
  'data.table_query': 'table',
  'data.table_read': 'table',
  'data.table_cursor_reset': 'table',
  'data.table_info': 'table',
  'data.table_delete': 'table',
  'data.table_clear': 'table',
  'data.object_make': 'structure',
  'data.object_merge': 'structure',
  'data.object_destruct': 'structure',
  'data.construct': 'structure',
  'data.array_info': 'structure',
  'text.construct': 'text',
  'string.replace': 'text',
  'text.regex': 'text',
  'html.clean': 'text',
  'data.json_parse': 'json',
  'data.json_stringify': 'json',
  'data.type_convert': 'json',
  'datetime.format': 'datetime',
  'datetime.boundary': 'datetime',
  'datetime.operation': 'datetime',
  'data.operation': 'math',
  'data.first_not_null': 'math',
  'data.var': 'variable',
  'url.parse': 'url',

  // Flow control
  'flow.if': 'control',
  'flow.exception': 'control',
  'flow.start': 'lifecycle',
  'flow.output': 'lifecycle',
  'flow.return': 'lifecycle',
  'flow.wait': 'lifecycle',
  'flow.counter': 'counter',
  'flow.counter_reset': 'counter',
  'workflow.run': 'subflow',
  'flow.comment': 'annotation',

  // Media
  'ffmpeg.transcode': 'video',
  'ffmpeg.trim': 'video',
  'ffmpeg.gif': 'video',
  'ffmpeg.extract_audio': 'audio',
  'ffmpeg.download': 'download',
  'ffmpeg.run_raw': 'advanced',

  // Files / IO
  'io.file_path': 'file',
  'io.file_read_write': 'file',
  'io.file_delete': 'file',
  'io.path_exists': 'file',
  'io.files': 'directory',
  'io.folder_create': 'directory',

  // Network
  'http.request': 'http',
  'api.method': 'api',
  'curl.run': 'cli',

  // Office / documents
  'office.excel_read': 'excel',
  'office.excel_write': 'excel',
  'markitdown.convert': 'pdf',
  'office.table_pdf_export': 'pdf',

  // Encoding
  'encode.base64': 'base64',
  'url.encode': 'url',
  'encode.gbk': 'charset',

  // Security
  'security.signature': 'signature',
  'security.jwt': 'token',

  // System
  'time.now': 'time',
  'time.timestamp': 'time',
  'id.uuid': 'identity',
  'context.task_id': 'context',
  'context.run_id': 'context',
  'context.workflow_id': 'context',

  // Single-node domains still have an explicit subgroup so catalogs never
  // have to special-case missing subcategories in AI group summaries.
  'llm.complete': 'llm',
  'script.run': 'code',
  'mcp.call': 'tool',
}

export function applyNodeSubcategories(
  types: readonly NodeType[],
): NodeType[] {
  return types.map((type) => {
    if (type.subcategory !== undefined) return type
    const subcategory = NODE_SUBCATEGORY_BY_TYPE_KEY[type.typeKey]
    return subcategory === undefined ? type : { ...type, subcategory }
  })
}
