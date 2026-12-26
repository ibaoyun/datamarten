import { z } from 'zod'
import { taskSchema, type Task } from '../domain/task.ts'

/** Current document envelope version. Bump when the envelope changes. */
export const DOCUMENT_FORMAT_VERSION = 1

/** Kind marker for a persisted task document. */
export const TASK_DOCUMENT_KIND = 'datamarten.task'

/** Envelope shared by persisted DataMarten documents. */
export const documentEnvelopeSchema = z.object({
  kind: z.string().min(1),
  formatVersion: z.number().int().nonnegative(),
  /** Per-workflow edit revisions, used for optimistic concurrency. */
  workflowRevisions: z
    .record(z.string(), z.number().int().nonnegative())
    .optional(),
  payload: z.unknown(),
})
export type DocumentEnvelope = z.infer<typeof documentEnvelopeSchema>

/** Options for serializing a task document. */
export interface TaskDocumentOptions {
  formatVersion?: number
  workflowRevisions?: Readonly<Record<string, number>>
}

/** One step in a document format migration chain. */
export interface DocumentMigration {
  from: number
  to: number
  migrate(payload: unknown): unknown
}

/** Raised when a document cannot be brought to the current format. */
export class DocumentFormatError extends Error {
  constructor(
    readonly code: 'too-new' | 'missing-migration' | 'invalid-migration',
    message: string,
  ) {
    super(message)
    this.name = 'DocumentFormatError'
  }
}

/** Serialize a task into the current document format. */
export function serializeTaskDocument(
  task: Task,
  options: TaskDocumentOptions | number = {},
): string {
  const formatVersion =
    typeof options === 'number'
      ? options
      : (options.formatVersion ?? DOCUMENT_FORMAT_VERSION)
  const workflowRevisions =
    typeof options === 'number' ? undefined : options.workflowRevisions
  const envelope: DocumentEnvelope = {
    kind: TASK_DOCUMENT_KIND,
    formatVersion,
    payload: task,
    ...(workflowRevisions !== undefined ? { workflowRevisions } : {}),
  }
  return `${JSON.stringify(envelope, null, 2)}\n`
}

/** A parsed task document with its per-workflow revisions. */
export interface TaskDocumentRecord {
  task: Task
  workflowRevisions: Record<string, number>
}

/**
 * Parse a task document, applying migrations from its format version to the
 * current one before validating the task payload.
 */
export function parseTaskDocument(
  input: string | unknown,
  migrations: readonly DocumentMigration[] = [],
): Task {
  return parseTaskDocumentRecord(input, migrations).task
}

/** Parse a task document together with its per-workflow revisions. */
export function parseTaskDocumentRecord(
  input: string | unknown,
  migrations: readonly DocumentMigration[] = [],
): TaskDocumentRecord {
  const raw = typeof input === 'string' ? JSON.parse(input) : input
  const envelope = documentEnvelopeSchema.parse(raw)

  if (envelope.kind !== TASK_DOCUMENT_KIND) {
    throw new DocumentFormatError(
      'invalid-migration',
      `expected document kind "${TASK_DOCUMENT_KIND}", got "${envelope.kind}"`,
    )
  }

  if (envelope.formatVersion > DOCUMENT_FORMAT_VERSION) {
    throw new DocumentFormatError(
      'too-new',
      `document format ${envelope.formatVersion} is newer than supported ${DOCUMENT_FORMAT_VERSION}`,
    )
  }

  const payload = migrateDocumentPayload(
    envelope.payload,
    envelope.formatVersion,
    DOCUMENT_FORMAT_VERSION,
    migrations,
  )
  return {
    task: taskSchema.parse(payload),
    workflowRevisions: { ...(envelope.workflowRevisions ?? {}) },
  }
}

/** Apply a migration chain to a document payload. */
export function migrateDocumentPayload(
  payload: unknown,
  fromVersion: number,
  toVersion: number,
  migrations: readonly DocumentMigration[],
): unknown {
  let current = payload
  let version = fromVersion

  while (version < toVersion) {
    const migration = migrations.find((item) => item.from === version)
    if (migration == null) {
      throw new DocumentFormatError(
        'missing-migration',
        `no document migration from format ${version}`,
      )
    }
    if (migration.to <= migration.from) {
      throw new DocumentFormatError(
        'invalid-migration',
        `migration from ${migration.from} must advance the format version`,
      )
    }
    current = migration.migrate(current)
    version = migration.to
  }

  if (version !== toVersion) {
    throw new DocumentFormatError(
      'missing-migration',
      `migration chain ended at format ${version}, expected ${toVersion}`,
    )
  }

  return current
}
