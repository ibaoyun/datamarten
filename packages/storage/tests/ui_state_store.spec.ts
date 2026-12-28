import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FileUiStateStore } from '../src/index.ts'

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

async function createStore() {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-ui-state-'))
  dirs.push(dir)
  const path = join(dir, 'ui-state.json')
  return { path, store: new FileUiStateStore(path) }
}

describe('FileUiStateStore', () => {
  it('reads and writes the active partition across instances', async () => {
    const { path, store } = await createStore()
    expect(await store.read()).toEqual({})
    await store.write({ activePartitionId: 'work' })
    expect(await new FileUiStateStore(path).read()).toEqual({
      activePartitionId: 'work',
    })
  })

  it('ignores corrupt or empty state files', async () => {
    const { path, store } = await createStore()
    await writeFile(path, '{not json', 'utf8')
    expect(await store.read()).toEqual({})
    await writeFile(path, JSON.stringify({ activePartitionId: ' ' }), 'utf8')
    expect(await store.read()).toEqual({})
  })
})
