/**
 * File-backed custom component definitions.
 *
 * A component is one Node.js ESM script stored under the configured
 * `components` directory. Its metadata lives in a leading JSON comment block:
 *
 *   /* @datamarten-component
 *   { "id": "price_extract", "title": "...", ... }
 *   *-/
 *   console.log(JSON.stringify({ price: 1 }))
 *
 * The script contract matches `script.run`: arguments are passed as JSON via
 * `DATAMARTEN_ARGS` and stdin, and stdout must be one JSON object.
 */

import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  nodeTypeSchema,
  type NodeExample,
  type NodeSideEffect,
  type NodeType,
  type ParamFieldSpec,
  type ParamTreeSpec,
  type ParamValueType,
} from '@datamarten/core'

const COMPONENT_ID_PATTERN = /^[a-z][a-z0-9_]*$/
const COMPONENT_HEADER_PATTERN =
  /^\s*\/\*\s*@datamarten-component\s*([\s\S]*?)\*\//
const VALUE_TYPES = new Set<ParamValueType>([
  'string',
  'integer',
  'number',
  'boolean',
  'datetime',
  'object',
  'array',
])

export interface ComponentMigration {
  from: number
  to: number
  description?: string
  /** Rename input parameters while preserving their values. */
  renameInputs?: Record<string, string>
  /** Remove obsolete input parameters. */
  removeInputs?: string[]
  /** Rename output fields and rewrite downstream references. */
  renameOutputs?: Record<string, string>
}

export interface ComponentMetadata {
  id: string
  title: string
  description: string
  version: number
  migrations: ComponentMigration[]
  tags: string[]
  input: ParamTreeSpec
  output: ParamTreeSpec
  properties: ParamTreeSpec
  whenToUse?: string
  whenNotToUse?: string
  examples: NodeExample[]
  sideEffects: NodeSideEffect[]
  idempotent: boolean
  retryable: boolean
  timeoutMs: number
  memoryMb: number
}

export interface ComponentRecord extends ComponentMetadata {
  typeKey: string
  script: string
  filePath: string
  nodeType: NodeType
}

export interface ComponentWriteInput {
  id: string
  title?: string
  description?: string
  version?: number
  migrations?: ComponentMigration[]
  tags?: string[]
  input?: ParamTreeSpec
  output?: ParamTreeSpec
  whenToUse?: string
  whenNotToUse?: string
  examples?: NodeExample[]
  sideEffects?: NodeSideEffect[]
  idempotent?: boolean
  retryable?: boolean
  timeoutMs?: number
  memoryMb?: number
  script: string
}

export interface ComponentSummary {
  id: string
  typeKey: string
  title: string
  description: string
  version: number
  migrations: ComponentMigration[]
  tags: string[]
  input: ParamTreeSpec
  output: ParamTreeSpec
  whenToUse?: string
  whenNotToUse?: string
  examples: NodeExample[]
  sideEffects: NodeSideEffect[]
  idempotent: boolean
  retryable: boolean
  timeoutMs: number
  memoryMb: number
}

export interface ComponentDetail extends ComponentSummary {
  script: string
  filePath: string
}

export interface ComponentStoreOptions {
  /** Directory holding `<id>.mjs` component files. */
  directory: string
}

/** Parse and validate one component source file. */
export function parseComponentFile(
  filePath: string,
  source: string,
): ComponentRecord {
  const fileId = basename(filePath).replace(/\.mjs$/iu, '')
  const match = COMPONENT_HEADER_PATTERN.exec(source)
  if (match == null) {
    throw new Error(
      `component file "${filePath}" is missing a leading @datamarten-component metadata block`,
    )
  }
  let raw: unknown
  try {
    raw = JSON.parse(match[1]!.trim())
  } catch (error) {
    throw new Error(
      `component file "${filePath}" has invalid metadata JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`component file "${filePath}" metadata must be a JSON object`)
  }
  const meta = raw as Record<string, unknown>
  if (typeof meta.id === 'string' && meta.id !== fileId) {
    throw new Error(
      `component id "${meta.id}" must match file name "${fileId}.mjs"`,
    )
  }
  validateId(fileId)
  const script = source.slice(match[0].length).replace(/^\s*/u, '')
  if (script.trim().length === 0) {
    throw new Error(`component file "${filePath}" has an empty script`)
  }
  const metadata = normalizeMetadata({
    ...meta,
    id: fileId,
    script,
  })
  return buildRecord(metadata, script, filePath)
}

/** Serialize one component to its on-disk format. */
export function serializeComponentFile(
  record: Pick<ComponentRecord, keyof ComponentMetadata | 'script'>,
): string {
  const header = {
    id: record.id,
    title: record.title,
    description: record.description,
    version: record.version,
    ...(record.migrations.length > 0 ? { migrations: record.migrations } : {}),
    tags: record.tags,
    input: record.input,
    output: record.output,
    ...(record.whenToUse !== undefined ? { whenToUse: record.whenToUse } : {}),
    ...(record.whenNotToUse !== undefined
      ? { whenNotToUse: record.whenNotToUse }
      : {}),
    ...(record.examples.length > 0 ? { examples: record.examples } : {}),
    sideEffects: record.sideEffects,
    idempotent: record.idempotent,
    retryable: record.retryable,
    timeoutMs: record.timeoutMs,
    memoryMb: record.memoryMb,
  }
  return (
    `/* @datamarten-component\n${JSON.stringify(header, null, 2)}\n*/\n` +
    `${record.script.trim()}\n`
  )
}

/** Convert one component record to its workflow capability definition. */
export function componentToNodeType(record: ComponentRecord): NodeType {
  const nodeType: NodeType = {
    typeKey: record.typeKey,
    title: record.title,
    description: record.description,
    version: record.version,
    category: 'component',
    tags: ['component', ...record.tags.filter((tag) => tag !== 'component')],
    input: record.input,
    output: {
      ...record.output,
      allowAdditional: record.output.allowAdditional ?? true,
    },
    properties: { fields: [] },
    ...(record.whenToUse !== undefined ? { whenToUse: record.whenToUse } : {}),
    ...(record.whenNotToUse !== undefined
      ? { whenNotToUse: record.whenNotToUse }
      : {}),
    ...(record.examples.length > 0 ? { examples: record.examples } : {}),
    sideEffects: record.sideEffects,
    idempotent: record.idempotent,
    retryable: record.retryable,
  }
  return nodeTypeSchema.parse(nodeType)
}

/** Normalize loose metadata (from files or AI tools) into a full record. */
export function normalizeComponentInput(
  input: ComponentWriteInput,
): ComponentMetadata {
  return normalizeMetadata(input as unknown as Record<string, unknown>)
}

export class ComponentStore {
  readonly directory: string

  constructor(options: ComponentStoreOptions | string) {
    this.directory =
      typeof options === 'string' ? options : options.directory
  }

  async ensureDirectory(): Promise<void> {
    await mkdir(this.directory, { recursive: true })
  }

  async list(): Promise<ComponentRecord[]> {
    let entries: string[]
    try {
      entries = (await readdir(this.directory, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && /\.mjs$/iu.test(entry.name))
        .map((entry) => entry.name)
        .sort((left, right) => left.localeCompare(right))
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        (error as NodeJS.ErrnoException).code === 'ENOENT'
      ) {
        return []
      }
      throw error
    }
    const records: ComponentRecord[] = []
    for (const name of entries) {
      const filePath = join(this.directory, name)
      try {
        const source = await readFile(filePath, 'utf8')
        records.push(parseComponentFile(filePath, source))
      } catch {
        // A broken component file must not hide valid components.
      }
    }
    return records
  }

  async get(id: string): Promise<ComponentRecord | undefined> {
    validateId(id)
    const filePath = this.filePath(id)
    let source: string
    try {
      source = await readFile(filePath, 'utf8')
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        (error as NodeJS.ErrnoException).code === 'ENOENT'
      ) {
        return undefined
      }
      throw error
    }
    return parseComponentFile(filePath, source)
  }

  async save(input: ComponentWriteInput): Promise<ComponentRecord> {
    validateId(input.id)
    if (typeof input.script !== 'string' || input.script.trim().length === 0) {
      throw new Error('component script is required')
    }
    const metadata = normalizeMetadata(input as unknown as Record<string, unknown>)
    const record = buildRecord(metadata, input.script, this.filePath(input.id))
    const source = serializeComponentFile(record)
    await this.ensureDirectory()
    await writeFile(record.filePath, source, 'utf8')
    return record
  }

  async remove(id: string): Promise<boolean> {
    validateId(id)
    try {
      await unlink(this.filePath(id))
      return true
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        (error as NodeJS.ErrnoException).code === 'ENOENT'
      ) {
        return false
      }
      throw error
    }
  }

  filePath(id: string): string {
    return join(this.directory, `${id}.mjs`)
  }
}

export function toComponentSummary(record: ComponentRecord): ComponentSummary {
  return {
    id: record.id,
    typeKey: record.typeKey,
    title: record.title,
    description: record.description,
    version: record.version,
    migrations: record.migrations,
    tags: [...record.tags],
    input: record.input,
    output: record.output,
    ...(record.whenToUse !== undefined ? { whenToUse: record.whenToUse } : {}),
    ...(record.whenNotToUse !== undefined
      ? { whenNotToUse: record.whenNotToUse }
      : {}),
    examples: record.examples,
    sideEffects: [...record.sideEffects],
    idempotent: record.idempotent,
    retryable: record.retryable,
    timeoutMs: record.timeoutMs,
    memoryMb: record.memoryMb,
  }
}

export function toComponentDetail(record: ComponentRecord): ComponentDetail {
  return {
    ...toComponentSummary(record),
    script: record.script,
    filePath: record.filePath,
  }
}

function validateId(id: string): void {
  if (!COMPONENT_ID_PATTERN.test(id)) {
    throw new Error(
      `invalid component id "${id}": use lowercase letters, digits and underscores, starting with a letter`,
    )
  }
}

function buildRecord(
  metadata: ComponentMetadata,
  script: string,
  filePath: string,
): ComponentRecord {
  const typeKey = `component.${metadata.id}`
  const record: ComponentRecord = {
    ...metadata,
    typeKey,
    script,
    filePath,
    nodeType: {
      typeKey,
      title: metadata.title,
      description: metadata.description,
      version: metadata.version,
      category: 'component',
      tags: ['component', ...metadata.tags],
      input: metadata.input,
      output: metadata.output,
      properties: metadata.properties,
      sideEffects: metadata.sideEffects,
      idempotent: metadata.idempotent,
      retryable: metadata.retryable,
    },
  }
  record.nodeType = componentToNodeType(record)
  return record
}

function normalizeMetadata(input: Record<string, unknown>): ComponentMetadata {
  if (typeof input.id !== 'string') {
    throw new Error('component id is required')
  }
  const id = input.id
  validateId(id)
  const title =
    typeof input.title === 'string' && input.title.trim().length > 0
      ? input.title.trim()
      : id
  const description =
    typeof input.description === 'string' &&
    input.description.trim().length > 0
      ? input.description.trim()
      : `自定义组件 ${id}`
  const version =
    typeof input.version === 'number' &&
    Number.isInteger(input.version) &&
    input.version > 0
      ? input.version
      : 1
  const tags = Array.isArray(input.tags)
    ? input.tags
        .filter((tag): tag is string => typeof tag === 'string')
        .map((tag) => tag.trim())
        .filter((tag, index, list) => tag.length > 0 && list.indexOf(tag) === index)
    : []
  const inputTree = normalizeParamTree(
    input.input !== undefined ? input.input : input.inputFields,
    'input',
  )
  const outputTree = normalizeParamTree(
    input.output !== undefined ? input.output : input.outputFields,
    'output',
  )
  const examples = normalizeExamples(input.examples)
  const sideEffects = normalizeSideEffects(input.sideEffects)
  const timeoutMs = normalizeInteger(input.timeoutMs, 60000, 10, 1_800_000)
  const memoryMb = normalizeInteger(input.memoryMb, 128, 16, 1024)
  const migrations = normalizeMigrations(input.migrations)
  validateMigrationChain(version, migrations)
  const whenToUse =
    typeof input.whenToUse === 'string' && input.whenToUse.trim().length > 0
      ? input.whenToUse.trim()
      : undefined
  const whenNotToUse =
    typeof input.whenNotToUse === 'string' &&
    input.whenNotToUse.trim().length > 0
      ? input.whenNotToUse.trim()
      : undefined
  return {
    id,
    title,
    description,
    version,
    migrations,
    tags,
    input: inputTree,
    output: outputTree,
    properties: { fields: [] },
    ...(whenToUse !== undefined ? { whenToUse } : {}),
    ...(whenNotToUse !== undefined ? { whenNotToUse } : {}),
    examples,
    sideEffects,
    idempotent: input.idempotent !== false,
    retryable: input.retryable === true,
    timeoutMs,
    memoryMb,
  }
}

function normalizeInteger(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(Math.max(Math.trunc(value), min), max)
}

function normalizeExamples(value: unknown): NodeExample[] {
  if (!Array.isArray(value)) return []
  const examples: NodeExample[] = []
  for (const item of value) {
    if (item == null || typeof item !== 'object' || Array.isArray(item)) continue
    const example = item as Record<string, unknown>
    if (typeof example.title !== 'string' || example.title.trim().length === 0) {
      continue
    }
    examples.push({
      title: example.title.trim(),
      ...(typeof example.description === 'string' &&
      example.description.trim().length > 0
        ? { description: example.description.trim() }
        : {}),
      ...(isPlainObject(example.input) ? { input: example.input } : {}),
      ...(isPlainObject(example.properties)
        ? { properties: example.properties }
        : {}),
      ...(isPlainObject(example.output) ? { output: example.output } : {}),
    })
  }
  return examples
}

function normalizeSideEffects(value: unknown): NodeSideEffect[] {
  const allowed = new Set<NodeSideEffect>([
    'none',
    'filesystem',
    'network',
    'process',
    'database',
    'browser',
  ])
  const effects = Array.isArray(value)
    ? value.filter(
        (item): item is NodeSideEffect =>
          typeof item === 'string' && allowed.has(item as NodeSideEffect),
      )
    : []
  return effects.length > 0 ? [...new Set(effects)] : ['process']
}

function normalizeParamTree(value: unknown, label: string): ParamTreeSpec {
  if (value === undefined || value === null) return { fields: [] }
  if (Array.isArray(value)) {
    return { fields: normalizeFields(value, label) }
  }
  if (!isPlainObject(value)) {
    throw new Error(`component ${label} must be a parameter tree object`)
  }
  const fields = value.fields === undefined
    ? []
    : normalizeFields(value.fields, `${label}.fields`)
  return {
    fields,
    ...(typeof value.allowAdditional === 'boolean'
      ? { allowAdditional: value.allowAdditional }
      : {}),
  }
}

function normalizeFields(value: unknown, label: string): ParamFieldSpec[] {
  if (!Array.isArray(value)) {
    throw new Error(`component ${label} must be an array`)
  }
  return value.map((item, index) => {
    if (!isPlainObject(item)) {
      throw new Error(`component ${label}[${index}] must be an object`)
    }
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    if (name.length === 0) {
      throw new Error(`component ${label}[${index}].name is required`)
    }
    const valueType =
      typeof item.valueType === 'string' &&
      VALUE_TYPES.has(item.valueType as ParamValueType)
        ? (item.valueType as ParamValueType)
        : 'string'
    const children = Array.isArray(item.children)
      ? normalizeFields(item.children, `${label}[${index}].children`)
      : undefined
    return {
      name,
      valueType,
      ...(item.required === true ? { required: true } : {}),
      ...(typeof item.description === 'string'
        ? { description: item.description }
        : {}),
      ...(item.defaultValue !== undefined
        ? { defaultValue: item.defaultValue }
        : {}),
      ...(typeof item.title === 'string' ? { title: item.title } : {}),
      ...(typeof item.order === 'number' ? { order: item.order } : {}),
      ...(typeof item.visible === 'boolean' ? { visible: item.visible } : {}),
      ...(typeof item.editor === 'string' ? { editor: item.editor } : {}),
      ...(Array.isArray(item.options)
        ? {
            options: item.options.filter(
              (option): option is string => typeof option === 'string',
            ),
          }
        : {}),
      ...(children !== undefined ? { children } : {}),
    }
  })
}

function normalizeMigrations(value: unknown): ComponentMigration[] {
  if (!Array.isArray(value)) return []
  const migrations: ComponentMigration[] = []
  for (const raw of value) {
    if (!isPlainObject(raw)) continue
    const from = typeof raw.from === 'number' ? Math.trunc(raw.from) : NaN
    const to = typeof raw.to === 'number' ? Math.trunc(raw.to) : NaN
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to !== from + 1) {
      throw new Error(
        'component migrations must contain integer from/to steps where to = from + 1',
      )
    }
    const migration: ComponentMigration = { from, to }
    if (typeof raw.description === 'string' && raw.description.trim().length > 0) {
      migration.description = raw.description.trim()
    }
    if (isPlainObject(raw.renameInputs)) {
      const map = stringRecord(raw.renameInputs)
      if (Object.keys(map).length > 0) {
        migration.renameInputs = map
      }
    }
    if (Array.isArray(raw.removeInputs)) {
      const remove = raw.removeInputs.filter(
        (item): item is string => typeof item === 'string' && item.length > 0,
      )
      if (remove.length > 0) migration.removeInputs = remove
    }
    if (isPlainObject(raw.renameOutputs)) {
      const map = stringRecord(raw.renameOutputs)
      if (Object.keys(map).length > 0) {
        migration.renameOutputs = map
      }
    }
    migrations.push(migration)
  }
  return migrations.sort((left, right) => left.from - right.from)
}

function stringRecord(value: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string' && key.length > 0 && item.length > 0) {
      result[key] = item
    }
  }
  return result
}

function validateMigrationChain(
  version: number,
  migrations: readonly ComponentMigration[],
): void {
  let expected = 1
  for (const migration of migrations) {
    if (migration.from !== expected) {
      throw new Error(
        `component migrations must be contiguous from v1; expected v${expected}→v${expected + 1}, got v${migration.from}→v${migration.to}`,
      )
    }
    expected = migration.to
  }
  if (expected !== version) {
    throw new Error(
      `component version ${version} requires migrations through v${version}; last migration ends at v${expected}`,
    )
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}
