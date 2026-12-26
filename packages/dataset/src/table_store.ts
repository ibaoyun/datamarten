import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** One field in a dataset table schema. */
export interface DatasetField {
  name: string
  valueType: string
  isPrimaryKey?: boolean
  description?: string
}

/** Options for writing records. */
export interface WriteRecordsOptions {
  /** Dedupe/update by these fields. Defaults to the schema's primary keys. */
  keyFields?: string[]
  /** Schema to persist when the table is created or updated. */
  fields?: DatasetField[]
}

/**
 * SQLite-backed dataset store for one task database.
 *
 * Records are JSON objects kept in `t_<hex(tableId)>` tables; schema metadata
 * lives in `__datamarten_tables`. Rowids are stable and reads are ordered.
 * Table ids are hex-encoded in SQL identifiers, so Unicode names are safe.
 */
export class TableStore {
  private readonly db: DatabaseSync
  private closed = false

  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA busy_timeout = 5000')
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS "__datamarten_tables" (' +
        'table_id TEXT PRIMARY KEY, name TEXT, fields TEXT NOT NULL, ' +
        'cursor_rowid INTEGER)',
    )
    const columns = this.db
      .prepare('PRAGMA table_info("__datamarten_tables")')
      .all() as Array<{ name?: string }>
    if (!columns.some((column) => column.name === 'name')) {
      this.db.exec(
        'ALTER TABLE "__datamarten_tables" ADD COLUMN name TEXT',
      )
    }
    if (!columns.some((column) => column.name === 'cursor_rowid')) {
      this.db.exec(
        'ALTER TABLE "__datamarten_tables" ADD COLUMN cursor_rowid INTEGER',
      )
    }
  }

  /** Generate a stable random table id, not derived from the display name. */
  static generateId(): string {
    return `tbl_${randomBytes(16).toString('hex')}`
  }

  /** The SQL identifier used for a table id. */
  tableName(tableId: string): string {
    if (typeof tableId !== 'string' || tableId.length === 0) {
      throw new Error('table id must be a non-empty string')
    }
    return `t_${Buffer.from(tableId, 'utf8').toString('hex')}`
  }

  /** Create a table when missing and persist its schema. */
  ensureTable(
    tableId: string,
    fields: DatasetField[] = [],
    displayName?: string,
  ): void {
    const name = this.tableName(tableId)
    this.db.exec(
      `CREATE TABLE IF NOT EXISTS "${name}" (` +
        'rowid INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL)',
    )
    const existing = this.db
      .prepare(
        'SELECT name FROM "__datamarten_tables" WHERE table_id = ?',
      )
      .get(tableId) as { name?: string | null } | undefined
    const effectiveName =
      displayName?.trim() || existing?.name || tableId
    this.db
      .prepare(
        'INSERT INTO "__datamarten_tables"(table_id, name, fields) ' +
          'VALUES (?, ?, ?) ' +
          'ON CONFLICT(table_id) DO UPDATE SET ' +
          'name=excluded.name, fields=excluded.fields',
      )
      .run(tableId, effectiveName, JSON.stringify(fields))
  }

  /** Find a table id by its human-facing name. */
  findByName(name: string): string | undefined {
    const row = this.db
      .prepare(
        'SELECT table_id FROM "__datamarten_tables" WHERE name = ? LIMIT 1',
      )
      .get(name) as { table_id?: string } | undefined
    return row?.table_id
  }

  /**
   * Resolve a table by id first, then by display name.
   * Returns undefined when neither matches.
   */
  resolveTableId(idOrName: string): string | undefined {
    if (this.hasTable(idOrName)) return idOrName
    return this.findByName(idOrName)
  }

  /** Create a named table, generating an id when the name is new. */
  ensureNamedTable(
    displayName: string,
    fields: DatasetField[] = [],
  ): { id: string; name: string } {
    const name = displayName.trim()
    if (name === '') throw new Error('table name must not be empty')
    const existingId = this.findByName(name)
    let id = existingId ?? TableStore.generateId()
    if (existingId == null) {
      while (this.hasTable(id)) id = TableStore.generateId()
    }
    this.ensureTable(id, fields, name)
    return { id, name }
  }

  /** Rename a table's display name; its id and rows stay unchanged. */
  renameTableName(tableId: string, displayName: string): void {
    const name = displayName.trim()
    if (name === '') throw new Error('table name must not be empty')
    const conflict = this.findByName(name)
    if (conflict != null && conflict !== tableId) {
      throw new Error(`table name "${name}" already exists`)
    }
    const result = this.db
      .prepare(
        'UPDATE "__datamarten_tables" SET name = ? WHERE table_id = ?',
      )
      .run(name, tableId)
    if (Number(result.changes) === 0) {
      throw new Error(`table "${tableId}" does not exist`)
    }
  }

  clearRecords(tableId: string): void {
    const name = this.tableName(tableId)
    this.db.exec(`DELETE FROM "${name}"`)
  }

  hasTable(tableId: string): boolean {
    return (
      this.db
        .prepare(
          'SELECT 1 AS present FROM "__datamarten_tables" WHERE table_id = ?',
        )
        .get(tableId) != null
    )
  }

  schema(tableId: string): DatasetField[] {
    const row = this.db
      .prepare(
        'SELECT fields FROM "__datamarten_tables" WHERE table_id = ?',
      )
      .get(tableId) as { fields?: string } | undefined
    if (row?.fields == null) return []
    return JSON.parse(row.fields) as DatasetField[]
  }

  /** Current cursor rowid, or undefined when the cursor is not set. */
  cursorRowId(tableId: string): number | undefined {
    const row = this.db
      .prepare(
        'SELECT cursor_rowid FROM "__datamarten_tables" WHERE table_id = ?',
      )
      .get(tableId) as { cursor_rowid?: number | bigint | null } | undefined
    if (row?.cursor_rowid == null) return undefined
    return Number(row.cursor_rowid)
  }

  /** Set or clear the table cursor. */
  setCursorRowId(tableId: string, rowId: number | undefined): void {
    this.db
      .prepare(
        'UPDATE "__datamarten_tables" SET cursor_rowid = ? ' +
          'WHERE table_id = ?',
      )
      .run(rowId ?? null, tableId)
  }

  /** 1-based cursor position among rows ordered by rowid. */
  cursorPosition(tableId: string): number {
    const rowId = this.cursorRowId(tableId)
    if (rowId == null || !this.hasTable(tableId)) return 0
    const name = this.tableName(tableId)
    const row = this.db
      .prepare(`SELECT COUNT(*) AS position FROM "${name}" WHERE rowid <= ?`)
      .get(rowId) as { position: number | bigint }
    return Number(row.position)
  }

  listTables(): Array<{
    id: string
    name: string
    fields: DatasetField[]
    cursorRowId?: number
    cursorPosition: number
  }> {
    const rows = this.db
      .prepare(
        'SELECT table_id, name, fields, cursor_rowid ' +
          'FROM "__datamarten_tables" ORDER BY name, table_id',
      )
      .all() as Array<{
      table_id: string
      name?: string | null
      fields: string
      cursor_rowid?: number | bigint | null
    }>
    return rows.map((row) => ({
      id: row.table_id,
      name: row.name?.trim() || row.table_id,
      fields: JSON.parse(row.fields) as DatasetField[],
      ...(row.cursor_rowid != null
        ? { cursorRowId: Number(row.cursor_rowid) }
        : {}),
      cursorPosition: this.cursorPosition(row.table_id),
    }))
  }

  /**
   * Insert or upsert records.
   * @returns Number of rows processed (inserted + updated).
   */
  writeRecords(
    tableId: string,
    rows: readonly Record<string, unknown>[],
    options: WriteRecordsOptions = {},
  ): number {
    for (const row of rows) {
      if (row == null || typeof row !== 'object' || Array.isArray(row)) {
        throw new Error('dataset rows must be JSON objects')
      }
    }
    if (rows.length === 0) return 0

    if (!this.hasTable(tableId)) {
      this.ensureTable(
        tableId,
        options.fields ?? inferFields(rows, options.keyFields),
      )
    } else if (options.fields != null) {
      this.ensureTable(tableId, options.fields)
    }

    const keyFields =
      options.keyFields ??
      this.schema(tableId)
        .filter((field) => field.isPrimaryKey === true)
        .map((field) => field.name)
    const name = this.tableName(tableId)
    const insert = this.db.prepare(
      `INSERT INTO "${name}"(data) VALUES (?)`,
    )
    const update = this.db.prepare(
      `UPDATE "${name}" SET data = ? WHERE rowid = ?`,
    )

    const byKey = new Map<string, number | bigint>()
    if (keyFields.length > 0) {
      const existing = this.db
        .prepare(`SELECT rowid, data FROM "${name}" ORDER BY rowid`)
        .all() as Array<{ rowid: number | bigint; data: string }>
      for (const record of existing) {
        const parsed = JSON.parse(record.data) as Record<string, unknown>
        byKey.set(keySignature(parsed, keyFields), record.rowid)
      }
    }

    this.db.exec('BEGIN IMMEDIATE')
    let written = 0
    try {
      for (const row of rows) {
        const json = JSON.stringify(row)
        if (keyFields.length > 0) {
          const signature = keySignature(row, keyFields)
          const rowid = byKey.get(signature)
          if (rowid != null) {
            update.run(json, rowid)
          } else {
            const result = insert.run(json)
            byKey.set(signature, result.lastInsertRowid)
          }
        } else {
          insert.run(json)
        }
        written += 1
      }
      this.db.exec('COMMIT')
      return written
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Read records paired with their stable rowids. */
  readRecordsWithIds(
    tableId: string,
    options: { limit?: number; offset?: number } = {},
  ): Array<{ rowId: number; data: Record<string, unknown> }> {
    if (!this.hasTable(tableId)) return []
    const name = this.tableName(tableId)
    const limit = options.limit ?? -1
    const offset = options.offset ?? 0
    const rows = this.db
      .prepare(
        `SELECT rowid, data FROM "${name}" ORDER BY rowid LIMIT ? OFFSET ?`,
      )
      .all(limit, offset) as Array<{ rowid: number | bigint; data: string }>
    return rows.map((row) => ({
      rowId: Number(row.rowid),
      data: JSON.parse(row.data) as Record<string, unknown>,
    }))
  }

  /** Update one row by its stable rowid. */
  updateRow(
    tableId: string,
    rowId: number,
    row: Record<string, unknown>,
  ): boolean {
    const name = this.tableName(tableId)
    const result = this.db
      .prepare(`UPDATE "${name}" SET data = ? WHERE rowid = ?`)
      .run(JSON.stringify(row), rowId)
    return Number(result.changes) > 0
  }

  /** Delete rows by stable rowid. */
  deleteRowIds(tableId: string, rowIds: readonly number[]): number {
    if (rowIds.length === 0) return 0
    const name = this.tableName(tableId)
    const remove = this.db.prepare(`DELETE FROM "${name}" WHERE rowid = ?`)
    this.db.exec('BEGIN IMMEDIATE')
    let deleted = 0
    try {
      for (const rowId of rowIds) {
        const result = remove.run(rowId)
        deleted += Number(result.changes)
      }
      const cursor = this.cursorRowId(tableId)
      if (cursor != null && rowIds.includes(cursor)) {
        this.setCursorRowId(tableId, undefined)
      }
      this.db.exec('COMMIT')
      return deleted
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Read records in rowid order. */
  readRecords(
    tableId: string,
    options: { limit?: number; offset?: number } = {},
  ): Array<Record<string, unknown>> {
    if (!this.hasTable(tableId)) return []
    const name = this.tableName(tableId)
    const limit = options.limit ?? -1
    const offset = options.offset ?? 0
    const rows = this.db
      .prepare(
        `SELECT data FROM "${name}" ORDER BY rowid LIMIT ? OFFSET ?`,
      )
      .all(limit, offset) as Array<{ data: string }>
    return rows.map(
      (row) => JSON.parse(row.data) as Record<string, unknown>,
    )
  }

  /** Delete rows matching keys; returns the deleted count. */
  deleteRecords(
    tableId: string,
    keys: readonly Record<string, unknown>[],
    keyFields: readonly string[],
  ): number {
    if (!this.hasTable(tableId) || keyFields.length === 0) return 0
    const name = this.tableName(tableId)
    const targets = new Set(keys.map((row) => keySignature(row, keyFields)))
    const rows = this.db
      .prepare(`SELECT rowid, data FROM "${name}"`)
      .all() as Array<{ rowid: number; data: string }>
    const remove = rows.filter((row) =>
      targets.has(
        keySignature(JSON.parse(row.data) as Record<string, unknown>, keyFields),
      ),
    )
    const statement = this.db.prepare(`DELETE FROM "${name}" WHERE rowid = ?`)
    for (const row of remove) statement.run(row.rowid)
    return remove.length
  }

  /** Rename a table id, keeping its schema and rows. */
  renameTable(oldId: string, newId: string): void {
    if (!this.hasTable(oldId)) throw new Error(`table "${oldId}" does not exist`)
    if (this.hasTable(newId)) throw new Error(`table "${newId}" already exists`)
    const oldName = this.tableName(oldId)
    const newName = this.tableName(newId)
    this.db.exec(`ALTER TABLE "${oldName}" RENAME TO "${newName}"`)
    this.db
      .prepare(
        'UPDATE "__datamarten_tables" SET table_id = ? WHERE table_id = ?',
      )
      .run(newId, oldId)
  }

  /** Replace a table's field schema. */
  updateFields(tableId: string, fields: DatasetField[]): void {
    if (!this.hasTable(tableId)) throw new Error(`table "${tableId}" does not exist`)
    this.ensureTable(tableId, fields)
  }

  /** Drop a table and its schema metadata. */
  dropTable(tableId: string): void {
    this.db.exec(`DROP TABLE IF EXISTS "${this.tableName(tableId)}"`)
    this.db
      .prepare('DELETE FROM "__datamarten_tables" WHERE table_id = ?')
      .run(tableId)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.db.close()
  }
}

/** Infer a schema from row keys (first 100 rows). */
export function inferFields(
  rows: readonly Record<string, unknown>[],
  keyFields: readonly string[] = [],
): DatasetField[] {
  const types = new Map<string, string>()
  for (const row of rows.slice(0, 100)) {
    for (const [name, value] of Object.entries(row)) {
      if (!types.has(name)) types.set(name, inferValueType(value))
    }
  }
  return [...types.entries()].map(([name, valueType]) => ({
    name,
    valueType,
    ...(keyFields.includes(name) ? { isPrimaryKey: true } : {}),
  }))
}

function inferValueType(value: unknown): string {
  if (value == null) return 'string'
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'number'
  }
  if (typeof value === 'boolean') return 'boolean'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'object') return 'object'
  return 'string'
}

function keySignature(
  row: Record<string, unknown>,
  keyFields: readonly string[],
): string {
  return keyFields
    .map((field) => String(JSON.stringify(row[field])))
    .join('|')
}
