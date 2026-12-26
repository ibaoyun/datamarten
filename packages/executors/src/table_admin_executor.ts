/** Table info/delete, input passthrough, Excel and table PDF export. */

import { ensureDirectory } from './fs_utils.ts'
import { join } from 'node:path'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'
import { isValidTaskId } from '@datamarten/core'
import { TableStore } from '@datamarten/dataset'
import { BrowserResolver } from './browser/browser_resolver.ts'

export interface TableAdminExecutorOptions {
  dataDir: string
  resolveTaskDir?: (taskId: string) => string | Promise<string>
  operation: 'info' | 'delete' | 'clear' | 'reset-cursor'
}

export class TableAdminExecutor implements NodeExecutor {
  private readonly stores = new Set<TableStore>()

  constructor(private readonly options: TableAdminExecutorOptions) {}

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { table?: unknown }
    const tableName = requireString(input.table, 'table')
    const taskId = context.runContext.taskId
    if (!isValidTaskId(taskId)) throw new Error(`invalid task id "${taskId}"`)
    const store = await this.storeFor(taskId)
    try {
    const table = store.resolveTableId(tableName)
    if (this.options.operation === 'info') {
      if (table == null) {
        return { table: tableName, name: tableName, fields: [], count: 0 }
      }
      const schema = store.schema(table)
      return {
        table,
        name: tableName,
        fields: schema,
        count: store.readRecords(table).length,
        cursorPosition: store.cursorPosition(table),
      }
    }
    if (this.options.operation === 'reset-cursor') {
      if (table == null) {
        return { table: tableName, reset: false, cursorPosition: 0 }
      }
      store.setCursorRowId(table, undefined)
      return { table, reset: true, cursorPosition: 0 }
    }
    if (this.options.operation === 'clear') {
      if (table == null) return { table: tableName, cleared: 0 }
      const count = store.readRecords(table).length
      store.clearRecords(table)
      return { table, cleared: count }
    }
    if (table == null) return { table: tableName, deleted: 0 }
    const count = store.readRecords(table).length
    store.dropTable(table)
    return { table, deleted: count }
    } finally {
      store.close()
      this.stores.delete(store)
    }
  }

  close(): void {
    for (const store of this.stores) store.close()
    this.stores.clear()
  }

  private async storeFor(taskId: string): Promise<TableStore> {
    const dir =
      (await this.options.resolveTaskDir?.(taskId)) ?? this.options.dataDir
    const store = new TableStore(join(dir, `${taskId}.db`))
    this.stores.add(store)
    return store
  }
}

export interface TablePdfExportOptions {
  dataDir?: string
  resolveTaskDir?: (taskId: string) => string | Promise<string>
  storeFactory?: (path: string) => TableStore
  resolver?: BrowserResolver
}

interface PdfHeadingStyle {
  text: string
  align: 'left' | 'center' | 'right'
  bold: boolean
  fontSize: number
}

interface PdfFieldStyle {
  fieldName: string
  fontSize: number
  bold: boolean
  align: 'left' | 'center' | 'right'
  color: string
  enabled: boolean
}

export class TablePdfExportExecutor implements NodeExecutor {
  private readonly stores = new Set<TableStore>()

  constructor(private readonly options: TablePdfExportOptions = {}) {}

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as Record<string, unknown>
    const tableRef = requireString(input['table'], 'table').trim()
    const location = requireString(input['location'], 'location').trim()
    const taskId = context.runContext.taskId
    if (!isValidTaskId(taskId)) throw new Error(`invalid task id "${taskId}"`)
    if (this.options.dataDir == null) {
      throw new Error('office.table_pdf_export requires dataDir')
    }
    const store = await this.storeFor(taskId)
    try {
    const tableId = store.resolveTableId(tableRef)
    if (tableId == null) {
      throw new Error(`table "${tableRef}" does not exist`)
    }
    const tableMeta = store.listTables().find((item) => item.id === tableId)
    const tableName = tableMeta?.name ?? tableId
    const rows = store.readRecords(tableId)
    const layoutMode = input['layoutMode'] === 'block' ? 'block' : 'table'

    const customName =
      typeof input['exportFileName'] === 'string'
        ? input['exportFileName'].trim()
        : ''
    const exportFileName =
      customName.length > 0
        ? /\.pdf$/i.test(customName)
          ? customName
          : `${customName}.pdf`
        : `${sanitizeFileName(tableName)}_${formatTimestamp(new Date())}.pdf`
    await ensureDirectory(location)
    const filePath = join(location, exportFileName)

    const fieldNames: string[] = []
    const seenFields = new Set<string>()
    for (const field of tableMeta?.fields ?? []) {
      if (field.name.length > 0 && seenFields.add(field.name)) {
        fieldNames.push(field.name)
      }
    }
    for (const row of rows) {
      for (const key of Object.keys(row)) {
        if (seenFields.add(key)) fieldNames.push(key)
      }
    }

    const rawFieldStyles = Array.isArray(input['fieldStyles'])
      ? input['fieldStyles']
      : []
    const configuredStyles = rawFieldStyles
      .filter(
        (item): item is Record<string, unknown> =>
          item != null && typeof item === 'object' && !Array.isArray(item),
      )
      .map((item) => normalizeFieldStyle(item))
    const fieldSet = new Set(fieldNames)
    const styles =
      configuredStyles.length > 0
        ? configuredStyles.filter(
            (style) => style.enabled && fieldSet.has(style.fieldName),
          )
        : fieldNames.map((name) => ({
            fieldName: name,
            fontSize: 10,
            bold: false,
            align: 'left' as const,
            color: '#000000',
            enabled: true,
          }))
    const outputFieldNames = [
      ...new Set(styles.map((style) => style.fieldName)),
    ]
    const styleMap = new Map(styles.map((style) => [style.fieldName, style]))

    const header = normalizeHeadingStyle(input['header'], 12, false)
    const footer = normalizeHeadingStyle(input['footer'], 9, false)
    const title = normalizeHeadingStyle(input['title'], 20, true)
    const subtitle = normalizeHeadingStyle(input['subtitle'], 14, false)

    const body = renderPdfBody({
      layoutMode,
      title,
      subtitle,
      outputFieldNames,
      styleMap,
      rows,
    })
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box}
      body{font-family:"Microsoft YaHei","Segoe UI",Arial,sans-serif;font-size:10px;color:#000;margin:0}
      table{border-collapse:collapse;width:100%;table-layout:auto}
      th,td{border:1px solid #999;padding:4px 6px;vertical-align:top;word-break:break-word}
      th{background:#eeeeee;font-size:10px;font-weight:bold;text-align:left}
      a{color:inherit}
      .block{break-inside:avoid;page-break-inside:avoid;margin-bottom:10px}
      .block-line{padding:1px 0}
    </style></head><body>${body}</body></html>`

    const hasHeader = header.text.trim().length > 0
    const hasFooter = footer.text.trim().length > 0
    const resolver = this.options.resolver ?? new BrowserResolver()
    const resolved = await resolver.resolve({ headless: true })
    try {
      const page = await resolved.browser.newPage()
      await page.setContent(html)
      await page.pdf({
        path: filePath,
        format: 'A4',
        printBackground: true,
        ...(hasHeader || hasFooter
          ? {
              displayHeaderFooter: true,
              headerTemplate: hasHeader
                ? renderHeadingTemplate(header)
                : '<span></span>',
              footerTemplate: hasFooter
                ? renderHeadingTemplate(footer, true)
                : '<span></span>',
              margin: {
                top: hasHeader ? '48px' : '24px',
                bottom: hasFooter ? '48px' : '24px',
                left: '24px',
                right: '24px',
              },
            }
          : { margin: { top: '24px', bottom: '24px', left: '24px', right: '24px' } }),
      })
      return { fileName: filePath, rows: rows.length }
    } finally {
      await resolved.browser.close().catch(() => undefined)
    }
    } finally {
      store.close()
      this.stores.delete(store)
    }
  }

  close(): void {
    for (const store of this.stores) store.close()
    this.stores.clear()
  }

  private async storeFor(taskId: string): Promise<TableStore> {
    const dir =
      (await this.options.resolveTaskDir?.(taskId)) ??
      this.options.dataDir ??
      ''
    const path = join(dir, `${taskId}.db`)
    const store = this.options.storeFactory?.(path) ?? new TableStore(path)
    this.stores.add(store)
    return store
  }
}

function normalizeHeadingStyle(
  value: unknown,
  defaultFontSize: number,
  defaultBold: boolean,
): PdfHeadingStyle {
  const record =
    value != null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  const align = normalizeAlign(record['align'], 'center')
  const fontSize =
    typeof record['fontSize'] === 'number' &&
    Number.isFinite(record['fontSize']) &&
    record['fontSize'] > 0
      ? record['fontSize']
      : defaultFontSize
  return {
    text: typeof record['text'] === 'string' ? record['text'] : '',
    align,
    bold: typeof record['bold'] === 'boolean' ? record['bold'] : defaultBold,
    fontSize,
  }
}

function normalizeFieldStyle(record: Record<string, unknown>): PdfFieldStyle {
  const fieldName =
    typeof record['fieldName'] === 'string' ? record['fieldName'].trim() : ''
  const fontSize =
    typeof record['fontSize'] === 'number' &&
    Number.isFinite(record['fontSize']) &&
    record['fontSize'] > 0
      ? record['fontSize']
      : 10
  const color =
    typeof record['color'] === 'string' && isHexColor(record['color'])
      ? record['color']
      : '#000000'
  return {
    fieldName,
    fontSize,
    bold: record['bold'] === true,
    align: normalizeAlign(record['align'], 'left'),
    color,
    enabled: record['enabled'] !== false,
  }
}

function normalizeAlign(
  value: unknown,
  fallback: 'left' | 'center' | 'right',
): 'left' | 'center' | 'right' {
  return value === 'left' || value === 'center' || value === 'right'
    ? value
    : fallback
}

function isHexColor(value: string): boolean {
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(
    value.trim(),
  )
}

function renderPdfBody(options: {
  layoutMode: 'table' | 'block'
  title: PdfHeadingStyle
  subtitle: PdfHeadingStyle
  outputFieldNames: string[]
  styleMap: Map<string, PdfFieldStyle>
  rows: Record<string, unknown>[]
}): string {
  const parts: string[] = []
  if (options.title.text.trim().length > 0) {
    parts.push(renderHeadingHtml(options.title, 'h1'))
  }
  if (options.subtitle.text.trim().length > 0) {
    parts.push(renderHeadingHtml(options.subtitle, 'h2'))
  }
  if (options.layoutMode === 'block') {
    for (let index = 0; index < options.rows.length; index += 1) {
      const row = options.rows[index]!
      const lines: string[] = [
        `<div class="block-line" style="font-weight:bold">序号: ${index + 1}</div>`,
      ]
      for (const name of options.outputFieldNames) {
        const style = options.styleMap.get(name)
        const css = fieldCss(style)
        const value = stringifyPdfValue(row[name])
        const valueHtml = renderCellValueHtml(value)
        lines.push(
          `<div class="block-line" style="${css}">${escapeHtml(name)}: ${valueHtml}</div>`,
        )
      }
      parts.push(`<div class="block">${lines.join('')}</div>`)
    }
    return parts.join('')
  }
  const head = [
    '<th style="text-align:center">序号</th>',
    ...options.outputFieldNames.map(
      (name) => `<th>${escapeHtml(name)}</th>`,
    ),
  ].join('')
  const bodyRows = options.rows
    .map((row, index) => {
      const cells = [
        `<td style="text-align:center">${index + 1}</td>`,
        ...options.outputFieldNames.map((name) => {
          const style = options.styleMap.get(name)
          const valueHtml = renderCellValueHtml(
            stringifyPdfValue(row[name]),
          )
          return `<td style="${fieldCss(style)}">${valueHtml}</td>`
        }),
      ]
      return `<tr>${cells.join('')}</tr>`
    })
    .join('')
  parts.push(
    `<table><thead><tr>${head}</tr></thead><tbody>${bodyRows}</tbody></table>`,
  )
  return parts.join('')
}

function renderHeadingHtml(style: PdfHeadingStyle, tag: 'h1' | 'h2'): string {
  return `<${tag} style="margin:0 0 8px;font-size:${style.fontSize}pt;font-weight:${style.bold ? 'bold' : 'normal'};text-align:${style.align};color:#000">${escapeHtml(style.text)}</${tag}>`
}

function renderHeadingTemplate(
  style: PdfHeadingStyle,
  footer = false,
): string {
  let text = escapeHtml(style.text)
  if (footer) {
    text = text
      .replaceAll('{page}', '<span class="pageNumber"></span>')
      .replaceAll('{total}', '<span class="totalPages"></span>')
  }
  return `<div style="width:100%;padding:0 24px;font-family:'Microsoft YaHei','Segoe UI',Arial,sans-serif;font-size:${style.fontSize}pt;font-weight:${style.bold ? 'bold' : 'normal'};text-align:${style.align};color:#000;">${text}</div>`
}

function fieldCss(style: PdfFieldStyle | undefined): string {
  if (style === undefined) return 'text-align:left;color:#000000;font-size:10pt'
  return [
    `text-align:${style.align}`,
    `color:${style.color}`,
    `font-size:${style.fontSize}pt`,
    style.bold ? 'font-weight:bold' : 'font-weight:normal',
  ].join(';')
}

function renderCellValueHtml(value: string): string {
  const trimmed = value.trim()
  if (isUrl(trimmed)) {
    const href = /^www\./i.test(trimmed) ? `http://${trimmed}` : trimmed
    return `<a href="${escapeHtml(href)}">${escapeHtml(value)}</a>`
  }
  return escapeHtml(value)
}

function isUrl(value: string): boolean {
  return /^(https?|ftp):\/\/\S+$|^www\.\S+$/i.test(value)
}

function stringifyPdfValue(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function sanitizeFileName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+|\.+$/g, '')
  return cleaned.length > 0 ? cleaned : 'table'
}

function formatTimestamp(date: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}_${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${name} must be a non-empty string`)
  }
  return value
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
