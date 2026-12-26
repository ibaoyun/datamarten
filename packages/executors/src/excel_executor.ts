/** Office Excel read/write executors backed by ExcelJS (MIT). */

import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ensureDirectory } from './fs_utils.ts'
import ExcelJS from 'exceljs'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

export interface ExcelReadInput {
  path?: unknown
  sheet?: unknown
  headerRow?: unknown
}

export interface ExcelWriteInput {
  path?: unknown
  sheet?: unknown
  rows?: unknown
  headers?: unknown
  overwrite?: unknown
}

/** Read one worksheet as rows (array mode) or objects (header mode). */
export class ExcelReadExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as ExcelReadInput
    const path = requireString(input.path, 'path')
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(path)
    const sheetName =
      typeof input.sheet === 'string' && input.sheet.trim().length > 0
        ? input.sheet.trim()
        : undefined
    let worksheet =
      sheetName === undefined
        ? workbook.worksheets[0]
        : workbook.getWorksheet(sheetName)
    if (
      worksheet == null &&
      sheetName !== undefined &&
      workbook.worksheets.length === 1
    ) {
      worksheet = workbook.worksheets[0]
    }
    if (worksheet == null) {
      const names = workbook.worksheets.map((sheet) => sheet.name).join(', ')
      throw new Error(
        `worksheet "${sheetName ?? ''}" does not exist in ${path}; available sheets: ${names}`,
      )
    }
    const matrix = normalizeMatrix(worksheet)
    const headerRow = integer(input.headerRow, 1, 0, 1000)
    const rows =
      headerRow > 0 && matrix.length >= headerRow
        ? toObjects(matrix, headerRow - 1)
        : matrix
    return {
      sheet: worksheet.name,
      sheetNames: workbook.worksheets.map((sheet) => sheet.name),
      rows,
      count: rows.length,
    }
  }
}

/** Write rows into one worksheet and save the workbook. */
export class ExcelWriteExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as ExcelWriteInput
    const rawPath =
      typeof input.path === 'string' ? input.path.trim() : ''
    const path =
      rawPath === ''
        ? join(tmpdir(), 'datamarten-excel', `${randomUUID()}.xlsx`)
        : /\.xlsx$/i.test(rawPath)
          ? rawPath
          : `${rawPath}.xlsx`
    if (!Array.isArray(input.rows)) {
      throw new Error('office.excel_write requires a rows array')
    }
    if (input.rows.length === 0) {
      throw new Error('office.excel_write requires at least one row')
    }
    const objects = input.rows.map((row, index) => {
      if (row == null || typeof row !== 'object' || Array.isArray(row)) {
        throw new Error(`row ${index} must be a JSON object`)
      }
      return row as Record<string, unknown>
    })
    const configuredHeaders = Array.isArray(input.headers)
      ? input.headers.filter(
          (header): header is string =>
            typeof header === 'string' && header.length > 0,
        )
      : []
    const sheetName =
      typeof input.sheet === 'string' && input.sheet.trim().length > 0
        ? input.sheet.trim()
        : 'Sheet1'
    const overwrite = input.overwrite !== false
    const parent = dirname(path)
    if (parent !== '' && parent !== '.') {
      await ensureDirectory(parent)
    }
    const exists = await access(path)
      .then(() => true)
      .catch(() => false)
    const workbook = new ExcelJS.Workbook()
    let worksheet: ExcelJS.Worksheet
    let existingHeaders: string[] = []
    if (!overwrite && exists) {
      await workbook.xlsx.readFile(path)
      worksheet = workbook.getWorksheet(sheetName) ?? workbook.addWorksheet(sheetName)
      if (worksheet.rowCount > 0) {
        const firstRow = worksheet.getRow(1)
        existingHeaders = (Array.isArray(firstRow.values) ? firstRow.values : [])
          .slice(1)
          .map((value) => (value == null ? '' : String(value)))
          .filter((value) => value.length > 0)
      }
    } else {
      worksheet = workbook.addWorksheet(sheetName)
    }
    const headerList =
      configuredHeaders.length > 0
        ? configuredHeaders
        : existingHeaders.length > 0
          ? existingHeaders
          : Object.keys(objects[0]!)
    if (worksheet.rowCount === 0) {
      worksheet.addRow(headerList)
    }
    for (const row of objects) {
      worksheet.addRow(headerList.map((header) => row[header] ?? null))
    }
    await workbook.xlsx.writeFile(path)
    return {
      path,
      sheet: worksheet.name,
      rowsWritten: objects.length,
      headers: headerList,
    }
  }
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`excel requires a non-empty ${field}`)
  }
  return value
}

function integer(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(Math.max(Math.trunc(value), min), max)
}

function normalizeMatrix(
  worksheet: ExcelJS.Worksheet,
): unknown[][] {
  const matrix: unknown[][] = []
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const values = Array.isArray(row.values) ? row.values : []
    matrix.push(values.slice(1).map(cellValue))
  })
  return matrix
}

function toObjects(
  matrix: unknown[][],
  headerIndex: number,
): Array<Record<string, unknown>> {
  const headers = matrix[headerIndex] ?? []
  return matrix.slice(headerIndex + 1).map((row) => {
    const record: Record<string, unknown> = {}
    const used = new Map<string, number>()
    headers.forEach((header, index) => {
      const raw = header == null ? '' : String(header).trim()
      const base = raw.length > 0 ? raw : `column${index + 1}`
      const count = used.get(base) ?? 0
      const key = count === 0 ? base : `${base}_${count + 1}`
      used.set(base, count + 1)
      record[key] = row[index] ?? null
    })
    return record
  })
}

function cellValue(value: unknown): unknown {
  if (value == null) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    if ('text' in record && typeof record.text === 'string') {
      return record.text
    }
    if ('result' in record) return record.result
    if ('richText' in record && Array.isArray(record.richText)) {
      return record.richText
        .map((part) => (part as { text?: string }).text ?? '')
        .join('')
    }
    if (value instanceof Date) return value.toISOString()
  }
  return value
}
