import { describe, expect, it } from 'vitest'
import {
  DOCUMENT_FORMAT_VERSION,
  DocumentFormatError,
  TASK_DOCUMENT_KIND,
  parseTaskDocument,
  parseTaskDocumentRecord,
  serializeTaskDocument,
  taskSchema,
  type DocumentMigration,
} from '../src/index.ts'

const rawTask = {
  id: 'task-1',
  name: '抓取任务',
  schemaVersion: 1,
  workflows: [
    {
      id: 'wf-main',
      name: '主流程',
      schemaVersion: 1,
      nodes: {},
      connections: {},
    },
  ],
  activeWorkflowId: 'wf-main',
}

describe('task document persistence', () => {
  it('round-trips a task through the envelope', () => {
    const task = taskSchema.parse(rawTask)
    const text = serializeTaskDocument(task)
    expect(text.endsWith('\n')).toBe(true)

    const envelope = JSON.parse(text)
    expect(envelope).toMatchObject({
      kind: TASK_DOCUMENT_KIND,
      formatVersion: DOCUMENT_FORMAT_VERSION,
    })

    expect(parseTaskDocument(text)).toEqual(task)
  })

  it('round-trips per-workflow revisions', () => {
    const task = taskSchema.parse(rawTask)
    const text = serializeTaskDocument(task, {
      workflowRevisions: { 'wf-main': 7 },
    })
    const record = parseTaskDocumentRecord(text)
    expect(record.task).toEqual(task)
    expect(record.workflowRevisions).toEqual({ 'wf-main': 7 })
    expect(parseTaskDocumentRecord(serializeTaskDocument(task)).workflowRevisions).toEqual({})
  })

  it('rejects documents from a newer format', () => {
    const task = taskSchema.parse(rawTask)
    const text = serializeTaskDocument(
      task,
      DOCUMENT_FORMAT_VERSION + 1,
    )
    expect(() => parseTaskDocument(text)).toThrowError(DocumentFormatError)
    try {
      parseTaskDocument(text)
    } catch (error) {
      expect((error as DocumentFormatError).code).toBe('too-new')
    }
  })

  it('applies a migration chain', () => {
    const legacy = {
      kind: TASK_DOCUMENT_KIND,
      formatVersion: 0,
      payload: {
        id: rawTask.id,
        name: rawTask.name,
        workflows: rawTask.workflows,
      },
    }
    const migration: DocumentMigration = {
      from: 0,
      to: 1,
      migrate: (payload) => ({
        ...(payload as Record<string, unknown>),
        schemaVersion: 1,
      }),
    }

    const task = parseTaskDocument(legacy, [migration])
    expect(task.id).toBe('task-1')
    expect(task.schemaVersion).toBe(1)
  })

  it('rejects a missing migration', () => {
    const legacy = {
      kind: TASK_DOCUMENT_KIND,
      formatVersion: 0,
      payload: rawTask,
    }
    expect(() => parseTaskDocument(legacy)).toThrowError(/no document migration/)
  })

  it('rejects the wrong document kind', () => {
    const task = taskSchema.parse(rawTask)
    const text = serializeTaskDocument(task)
    const envelope = JSON.parse(text)
    envelope.kind = 'other.document'
    expect(() => parseTaskDocument(envelope)).toThrowError(/expected document kind/)
  })
})
