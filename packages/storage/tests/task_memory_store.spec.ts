import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  GLOBAL_MEMORY_TASK_ID,
} from '@datamarten/core'
import {
  FileTaskMemoryStore,
  moveTaskScopedFiles,
} from '../src/index.ts'

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0).reverse()) {
    await rm(dir, { recursive: true, force: true })
  }
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-memory-'))
  dirs.push(dir)
  return dir
}

describe('FileTaskMemoryStore', () => {
  it('creates, lists, updates, supersedes, and forgets task memories', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'task-1.json'), '{}', 'utf8')
    let sequence = 0
    let now = 1000
    const store = new FileTaskMemoryStore(
      dir,
      () => `memory-${++sequence}`,
      () => new Date(now++).toISOString(),
    )

    const first = await store.remember('task-1', {
      kind: 'correction',
      topic: 'playwright',
      content: '采集必须使用 Playwright，不要用普通 HTTP',
      priority: 'high',
      source: 'user-correction',
      sourceText: '不要用普通 HTTP，改用 Playwright',
    })
    expect(first).toMatchObject({
      id: 'memory-1',
      taskId: 'task-1',
      scope: 'task',
      kind: 'correction',
      status: 'active',
      priority: 'high',
    })
    const file = join(dir, 'task-1.memories.json')
    const persisted = JSON.parse(await readFile(file, 'utf8')) as {
      version: number
      taskId: string
      entries: unknown[]
    }
    expect(persisted).toMatchObject({ version: 1, taskId: 'task-1' })
    expect(persisted.entries).toHaveLength(1)

    const duplicate = await store.remember('task-1', {
      kind: 'correction',
      topic: 'playwright',
      content: '  采集必须使用   Playwright，不要用普通 HTTP  ',
    })
    expect(duplicate.id).toBe(first.id)
    expect(await store.list('task-1')).toHaveLength(1)

    const updated = await store.update('task-1', first.id, {
      content: '采集优先使用 Playwright，不要用普通 HTTP',
    })
    expect(updated.content).toContain('优先使用')

    const replacement = await store.remember('task-1', {
      kind: 'emphasis',
      topic: 'tables',
      content: '标准表名：预采集表、结果表、已采集表',
      supersedes: first.id,
    })
    const entries = await store.list('task-1')
    expect(
      entries.find((entry) => entry.id === first.id)?.status,
    ).toBe('superseded')
    expect(replacement.supersedes).toBe(first.id)

    expect(await store.forget('task-1', replacement.id)).toBe(true)
    expect(await store.forget('task-1', replacement.id)).toBe(false)
    const remaining = await store.list('task-1')
    expect(remaining.map((entry) => entry.id)).toEqual([first.id])

    expect(await store.clear('task-1')).toBe(true)
    expect(await store.list('task-1')).toEqual([])
  })

  it('validates memory fields before writing', async () => {
    const dir = await tempDir()
    const store = new FileTaskMemoryStore(dir)
    await expect(
      store.remember('task-1', {
        kind: 'preference',
        topic: ' ',
        content: '有效内容',
      }),
    ).rejects.toThrow(/topic/)
    await expect(
      store.remember('task-1', {
        kind: 'preference',
        topic: 'topic',
        content: ' ',
      }),
    ).rejects.toThrow(/content/)
    await expect(
      store.remember('task-1', {
        kind: 'preference',
        topic: 'topic',
        content: 'x'.repeat(2001),
      }),
    ).rejects.toThrow(/exceeds/)
    await expect(
      store.remember('task-1', {
        kind: 'preference',
        topic: 'topic',
        content: '有效内容',
        scope: 'workflow',
      }),
    ).rejects.toThrow(/scope/)
  })

  it('stores memory beside task files in the task partition', async () => {
    const dir = await tempDir()
    const partitionDir = join(dir, '招标公告')
    await writeFile(
      join(dir, 'partitions.json'),
      JSON.stringify([{ id: 'p-1', name: '招标公告' }]),
      'utf8',
    )
    await mkdir(partitionDir, { recursive: true })
    await writeFile(
      join(partitionDir, 'task-p.json'),
      JSON.stringify({ id: 'task-p', partitionId: 'p-1' }),
      'utf8',
    )
    const store = new FileTaskMemoryStore(dir, () => 'memory-p')
    await store.remember('task-p', {
      kind: 'convention',
      topic: 'naming',
      content: '统一使用结果表',
    })
    expect(
      await readFile(join(partitionDir, 'task-p.memories.json'), 'utf8'),
    ).toContain('统一使用结果表')
    expect(await store.list('task-p')).toHaveLength(1)
  })

  it('stores global memories at the tasks root', async () => {
    const dir = await tempDir()
    const store = new FileTaskMemoryStore(dir, () => 'global-memory')
    const entry = await store.remember(GLOBAL_MEMORY_TASK_ID, {
      kind: 'convention',
      topic: 'playwright-close',
      content:
        'Playwright 关闭节点只需要在任务结束时使用一次即可，不需要在流程中频繁使用。',
      priority: 'high',
      scope: 'global',
    })
    expect(entry).toMatchObject({
      taskId: GLOBAL_MEMORY_TASK_ID,
      scope: 'global',
      priority: 'high',
    })
    expect(
      await readFile(join(dir, `${GLOBAL_MEMORY_TASK_ID}.memories.json`), 'utf8'),
    ).toContain('Playwright 关闭节点')
    expect(await store.list(GLOBAL_MEMORY_TASK_ID)).toHaveLength(1)
  })

  it('moves the memory file with other task-scoped files', async () => {
    const dir = await tempDir()
    const from = join(dir, 'from')
    const to = join(dir, 'to')
    await Promise.all([
      mkdir(from, { recursive: true }),
      mkdir(to, { recursive: true }),
    ])
    await writeFile(
      join(from, 'task-m.memories.json'),
      JSON.stringify({ version: 1, taskId: 'task-m', updatedAt: 'now', entries: [] }),
      'utf8',
    )
    const moved = await moveTaskScopedFiles('task-m', from, to)
    expect(moved.movedFiles).toBe(1)
    expect(
      await readFile(join(to, 'task-m.memories.json'), 'utf8'),
    ).toContain('task-m')
    await expect(
      readFile(join(from, 'task-m.memories.json'), 'utf8'),
    ).rejects.toThrow()
  })
})
