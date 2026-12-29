/**
 * Lightweight schema-file inspection for result-table confirmation.
 *
 * Supports CSV/TSV headers and sample rows, JSON samples and Excel .xlsx
 * workbooks. The output is a compact field/type hint that is injected into
 * the chat prompt so the model can propose or confirm a ResultTableSchema.
 */

import ExcelJS from 'exceljs'
import type {
  ResultTableFieldType,
} from '@datamarten/planner'

const MAX_SAMPLE_ROWS = 20
const MAX_CELL_TEXT = 200

export interface ResultSchemaFileField {
  name: string
  valueType: ResultTableFieldType
  inferredFrom?: string
}

export interface ResultSchemaFileHint {
  name: string
  format: 'csv' | 'tsv' | 'json' | 'xlsx'
  sheetName?: string
  fields: ResultSchemaFileField[]
  sampleRows: Array<Record<string, unknown>>
  notes: string[]
}

function truncateText(value: string): string {
  return value.length > MAX_CELL_TEXT
    ? `${value.slice(0, MAX_CELL_TEXT)}…`
    : value
}

function compactSampleValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return truncateText(value)
  if (value === null || value === undefined) return null
  if (typeof value !== 'object') return value
  if (Array.isArray(value)) {
    if (depth >= 2) return `[array:${value.length}]`
    const items = value.slice(0, 3).map((item) => compactSampleValue(item, depth + 1))
    return value.length > 3 ? [...items, `…(+${value.length - 3})`] : items
  }
  if (depth >= 2) return '[object]'
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    result[key] = compactSampleValue(item, depth + 1)
  }
  return result
}

const DATE_PATTERN =
  /^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/u

function inferStringType(raw: string): ResultTableFieldType {
  const value = raw.trim()
  if (value.length === 0) return 'string'
  if (DATE_PATTERN.test(value)) return 'datetime'
  if (/^[+-]?\d+$/u.test(value)) return 'integer'
  if (/^[+-]?(?:\d+\.\d*|\.\d+|\d+e[+-]?\d+)$/iu.test(value)) return 'number'
  return 'string'
}

function inferValueType(value: unknown): ResultTableFieldType | undefined {
  if (value === null || value === undefined) return undefined
  if (value instanceof Date) return 'datetime'
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'number'
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.length === 0) return undefined
    if (trimmed === 'true' || trimmed === 'false') return 'boolean'
    const inferred = inferStringType(trimmed)
    return inferred === 'string' ? 'string' : inferred
  }
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'object') return 'object'
  return 'string'
}

function mergeValueTypes(
  left: ResultTableFieldType | undefined,
  right: ResultTableFieldType | undefined,
): ResultTableFieldType | undefined {
  if (left === undefined) return right
  if (right === undefined) return left
  if (left === right) return left
  const numeric = new Set<ResultTableFieldType>(['integer', 'number'])
  if (numeric.has(left) && numeric.has(right)) return 'number'
  return 'string'
}

function inferFieldsFromRows(
  rows: ReadonlyArray<Record<string, unknown>>,
  keys: readonly string[],
): ResultSchemaFileField[] {
  return keys.map((name) => {
    let type: ResultTableFieldType | undefined
    for (const row of rows) {
      type = mergeValueTypes(type, inferValueType(row[name]))
    }
    return { name, valueType: type ?? 'string' }
  })
}

function decodeText(buffer: Buffer): string {
  return buffer.toString('utf8').replace(/^\uFEFF/u, '')
}

function parseDelimited(
  text: string,
  delimiter: string,
): Array<Array<string>> {
  const rows: Array<Array<string>> = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        cell += char
      }
      continue
    }
    if (char === '"') {
      inQuotes = true
      continue
    }
    if (char === delimiter) {
      row.push(cell)
      cell = ''
      continue
    }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1
      row.push(cell)
      cell = ''
      rows.push(row)
      row = []
      if (rows.length > MAX_SAMPLE_ROWS + 2) break
      continue
    }
    cell += char
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

function parseCsvOrTsv(
  name: string,
  text: string,
  preferredDelimiter?: string,
): ResultSchemaFileHint {
  const firstLine = text.split(/\r?\n/u, 1)[0] ?? ''
  const delimiter =
    preferredDelimiter ??
    (firstLine.includes('\t')
      ? '\t'
      : firstLine.includes(';') && !firstLine.includes(',')
        ? ';'
        : ',')
  const rows = parseDelimited(text, delimiter)
  const nonEmptyRows = rows.filter((cells) =>
    cells.some((cell) => cell.trim().length > 0),
  )
  if (nonEmptyRows.length === 0) {
    throw new Error(`结构文件 ${name} 为空`)
  }
  const headerCells = nonEmptyRows[0]!
  const columns: Array<{ index: number; name: string }> = []
  const seen = new Set<string>()
  for (let index = 0; index < headerCells.length; index += 1) {
    const header = headerCells[index]!.trim()
    if (header.length === 0) continue
    if (seen.has(header)) {
      throw new Error(`结构文件 ${name} 存在重复表头 "${header}"`)
    }
    seen.add(header)
    columns.push({ index, name: header })
  }
  if (columns.length === 0) {
    throw new Error(`结构文件 ${name} 缺少表头`)
  }
  const sampleRows: Array<Record<string, unknown>> = []
  for (const cells of nonEmptyRows.slice(1, MAX_SAMPLE_ROWS + 1)) {
    const row: Record<string, unknown> = {}
    for (const column of columns) {
      const value = (cells[column.index] ?? '').trim()
      if (value.length > 0) row[column.name] = value
    }
    if (Object.keys(row).length > 0) sampleRows.push(row)
  }
  const fields = inferFieldsFromRows(
    sampleRows,
    columns.map((column) => column.name),
  )
  return {
    name,
    format: preferredDelimiter === '\t' ? 'tsv' : 'csv',
    fields,
    sampleRows,
    notes:
      sampleRows.length === 0
        ? ['文件只有表头，没有样例数据；字段类型默认按 string 推断。']
        : [`按表头与前 ${sampleRows.length} 行样例推断字段类型。`],
  }
}

function extractJsonRows(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) {
    const objects = value.filter(
      (item): item is Record<string, unknown> =>
        item !== null && typeof item === 'object' && !Array.isArray(item),
    )
    if (objects.length > 0) return objects
    throw new Error('JSON 数组中没有对象样例，无法推断字段名')
  }
  if (value !== null && typeof value === 'object') {
    return [value as Record<string, unknown>]
  }
  throw new Error('JSON 样例必须是对象或对象数组')
}

function parseJsonHint(name: string, text: string): ResultSchemaFileHint {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new Error(
      `JSON 文件解析失败：${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const rows = extractJsonRows(parsed)
  const keys: string[] = []
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!keys.includes(key)) keys.push(key)
    }
  }
  if (keys.length === 0) throw new Error('JSON 样例中没有字段')
  const sampleRows = rows.slice(0, MAX_SAMPLE_ROWS)
  return {
    name,
    format: 'json',
    fields: inferFieldsFromRows(sampleRows, keys),
    sampleRows: sampleRows.map(
      (row) => compactSampleValue(row) as Record<string, unknown>,
    ),
    notes: [`按 ${sampleRows.length} 条 JSON 样例的字段名与值类型推断。`],
  }
}

function normalizeExcelCell(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return undefined
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object') {
    const record = value as unknown as Record<string, unknown>
    if (Array.isArray(record['richText'])) {
      return (record['richText'] as Array<{ text?: unknown }>)
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join('')
    }
    if (typeof record['text'] === 'string') return record['text']
    if ('result' in record) {
      return normalizeExcelCell(record['result'] as ExcelJS.CellValue)
    }
    if (record['hyperlink'] !== undefined && typeof record['hyperlink'] === 'string') {
      return record['hyperlink']
    }
  }
  return value
}

async function parseXlsxHint(
  name: string,
  buffer: Buffer,
): Promise<ResultSchemaFileHint> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer as never)
  const worksheets = workbook.worksheets
  if (worksheets.length === 0) throw new Error('Excel 文件中没有工作表')
  const notes: string[] = []
  if (worksheets.length > 1) {
    notes.push(
      `工作簿包含 ${worksheets.length} 个工作表：${worksheets
        .map((sheet) => sheet.name)
        .join('、')}；当前读取「${worksheets[0]!.name}」，如应使用其他工作表请告知。`,
    )
  }
  const sheet = worksheets[0]!
  const rows: Array<Array<unknown>> = []
  sheet.eachRow({ includeEmpty: false }, (row) => {
    if (rows.length > MAX_SAMPLE_ROWS + 1) return
    const cells: unknown[] = []
    const cellCount = Math.max(row.cellCount, row.actualCellCount)
    for (let index = 1; index <= cellCount; index += 1) {
      cells.push(normalizeExcelCell(row.getCell(index).value))
    }
    if (cells.some((cell) => cell !== undefined && cell !== null && String(cell).trim() !== '')) {
      rows.push(cells)
    }
  })
  if (rows.length === 0) throw new Error(`工作表「${sheet.name}」为空`)
  const headerRow = rows[0]!
  const columns: Array<{ index: number; name: string }> = []
  const seen = new Set<string>()
  for (let index = 0; index < headerRow.length; index += 1) {
    const raw = headerRow[index]
    const header = raw === undefined || raw === null ? '' : String(raw).trim()
    if (header.length === 0) continue
    if (seen.has(header)) {
      throw new Error(`工作表「${sheet.name}」第一行存在重复表头 "${header}"`)
    }
    seen.add(header)
    columns.push({ index, name: header })
  }
  if (columns.length === 0) {
    throw new Error(`工作表「${sheet.name}」第一行缺少表头`)
  }
  const sampleRows: Array<Record<string, unknown>> = []
  for (const cells of rows.slice(1, MAX_SAMPLE_ROWS + 1)) {
    const row: Record<string, unknown> = {}
    for (const column of columns) {
      const value = cells[column.index]
      if (value === undefined || value === null) continue
      if (typeof value === 'string' && value.trim().length === 0) continue
      row[column.name] = compactSampleValue(value)
    }
    if (Object.keys(row).length > 0) sampleRows.push(row)
  }
  const fields = inferFieldsFromRows(sampleRows, columns.map((column) => column.name))
  notes.push(
    sampleRows.length === 0
      ? '工作表只有表头，没有样例数据；字段类型默认按 string 推断。'
      : `按第一行表头与前 ${sampleRows.length} 行样例推断字段类型。`,
  )
  return {
    name,
    format: 'xlsx',
    sheetName: sheet.name,
    fields,
    sampleRows,
    notes,
  }
}

/**
 * Parse a schema-bearing attachment. Returns undefined when the file type is
 * not supported for schema inference. Throws with a user-facing message when
 * the file claims to be supported but is malformed.
 */
export async function parseResultSchemaFile(
  name: string,
  extension: string,
  buffer: Buffer,
): Promise<ResultSchemaFileHint | undefined> {
  if (extension === '.xlsx') {
    return parseXlsxHint(name, buffer)
  }
  if (extension === '.xls') {
    throw new Error(
      `旧版 Excel 文件 ${name} 不受支持，请另存为 .xlsx 或 CSV 后再附加`,
    )
  }
  if (extension === '.csv') {
    return parseCsvOrTsv(name, decodeText(buffer), ',')
  }
  if (extension === '.tsv') {
    return parseCsvOrTsv(name, decodeText(buffer), '\t')
  }
  if (extension === '.json') {
    return parseJsonHint(name, decodeText(buffer))
  }
  return undefined
}

/** Render a compact prompt section for a schema file hint. */
export function formatResultSchemaHint(hint: ResultSchemaFileHint): string {
  const fieldLines = hint.fields
    .map(
      (field) =>
        `- ${field.name}: ${field.valueType}` +
        (field.inferredFrom !== undefined ? ` (${field.inferredFrom})` : ''),
    )
    .join('\n')
  const sampleLines =
    hint.sampleRows.length === 0
      ? '（无样例行）'
      : hint.sampleRows
          .slice(0, 5)
          .map((row) => JSON.stringify(row))
          .join('\n')
  return [
    `### ${hint.name}（${hint.format}${hint.sheetName !== undefined ? ` / ${hint.sheetName}` : ''}）`,
    `结构文件候选字段：\n${fieldLines}`,
    `样例：\n${sampleLines}`,
    ...hint.notes.map((note) => `说明：${note}`),
  ].join('\n')
}
