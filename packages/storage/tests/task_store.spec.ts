import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FileTaskDocumentStore } from '../src/index.ts'

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-tasks-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('FileTaskDocumentStore', () => {
  it('writes, reads, lists and deletes task documents', async () => {
    const store = new FileTaskDocumentStore(await tempDir())

    await store.write('task-1', '{"kind":"datamarten.task"}')
    expect(await store.read('task-1')).toBe('{"kind":"datamarten.task"}')
    expect(await store.list()).toEqual(['task-1'])

    expect(await store.delete('task-1')).toBe(true)
    expect(await store.read('task-1')).toBeUndefined()
    expect(await store.delete('task-1')).toBe(false)
  })

  it('lists only task documents and sorts ids', async () => {
    const store = new FileTaskDocumentStore(await tempDir())
    await store.write('b', '{}')
    await store.write('a', '{}')

    expect(await store.list()).toEqual(['a', 'b'])
  })

  it('rejects unsafe task ids', async () => {
    const store = new FileTaskDocumentStore(await tempDir())
    await expect(store.read('../escape')).rejects.toThrow(/invalid task id/)
    await expect(store.write('a/b', '{}')).rejects.toThrow(/invalid task id/)
  })
})
