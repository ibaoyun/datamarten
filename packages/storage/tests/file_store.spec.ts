import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FileStore } from '../src/index.ts'

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-store-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('FileStore', () => {
  it('writes and reads a document', async () => {
    const dir = await tempDir()
    const path = join(dir, 'task.json')
    const store = new FileStore()

    await store.write(path, '{"hello":"world"}')
    expect(await store.read(path)).toBe('{"hello":"world"}')
  })

  it('creates parent directories and overwrites atomically', async () => {
    const dir = await tempDir()
    const path = join(dir, 'nested', 'deeper', 'task.json')
    const store = new FileStore()

    await store.write(path, 'first')
    await store.write(path, 'second')

    expect(await store.read(path)).toBe('second')
    expect(await readdir(join(dir, 'nested', 'deeper'))).toEqual(['task.json'])
  })

  it('returns undefined for a missing document', async () => {
    const dir = await tempDir()
    const store = new FileStore()
    expect(await store.read(join(dir, 'missing.json'))).toBeUndefined()
  })

  it('deletes existing and missing documents', async () => {
    const dir = await tempDir()
    const path = join(dir, 'task.json')
    const store = new FileStore()

    await store.write(path, 'x')
    expect(await store.delete(path)).toBe(true)
    expect(await store.read(path)).toBeUndefined()
    expect(await store.delete(path)).toBe(false)
  })
})
