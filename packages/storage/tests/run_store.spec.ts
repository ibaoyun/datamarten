import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RunRecord } from '@datamarten/core'
import { FileRunRecordStore } from '../src/index.ts'

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-runs-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

const record = (runId: string): RunRecord => ({
  runId,
  taskId: 'task-1',
  workflowId: 'wf-1',
  status: 'completed',
  startedAt: '2026-12-04T00:00:00.000Z',
  finishedAt: '2026-12-04T00:00:01.000Z',
  nodeStates: {},
  variables: {},
})

describe('FileRunRecordStore', () => {
  it('writes, reads and lists run records', async () => {
    const store = new FileRunRecordStore(await tempDir())
    await store.write('run-b', record('run-b'))
    await store.write('run-a', record('run-a'))

    expect(await store.read('run-a')).toEqual(record('run-a'))
    expect(await store.list()).toEqual(['run-a', 'run-b'])
  })

  it('returns undefined for a missing run', async () => {
    const store = new FileRunRecordStore(await tempDir())
    expect(await store.read('missing')).toBeUndefined()
  })

  it('rejects unsafe run ids', async () => {
    const store = new FileRunRecordStore(await tempDir())
    await expect(store.read('../escape')).rejects.toThrow(/invalid run id/)
  })
  it('serializes withRunLock across store instances sharing a directory', async () => {
    const dir = await tempDir()
    const firstStore = new FileRunRecordStore(dir)
    const secondStore = new FileRunRecordStore(dir)
    let entered!: () => void
    let release!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let active = 0
    let maxActive = 0
    const first = firstStore.withRunLock('runs', async () => {
      active += 1
      maxActive = Math.max(maxActive, active)
      entered()
      await gate
      active -= 1
    })
    await enteredPromise
    const second = secondStore.withRunLock('runs', async () => {
      active += 1
      maxActive = Math.max(maxActive, active)
      active -= 1
    })
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(maxActive).toBe(1)
    release()
    await Promise.all([first, second])
    expect(maxActive).toBe(1)
  })

})
