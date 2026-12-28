import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AuthoringChatFileAccess } from '@datamarten/adapter-standalone'
import {
  defaultFileAccess,
  listLocalDirectoriesForPicker,
  listLocalFiles,
  readLocalFile,
  searchLocalFiles,
  validateLocalFileAccess,
} from '../src/local_file_access.ts'

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'datamarten-local-files-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const allowed = join(root, 'allowed')
  const notes = join(allowed, 'notes')
  const outside = join(root, 'outside')
  const secret = join(allowed, 'secret')
  await mkdir(notes, { recursive: true })
  await mkdir(outside, { recursive: true })
  await mkdir(secret, { recursive: true })
  await writeFile(
    join(notes, 'a.md'),
    'line one\nneedle in content\nline three\nline four\n',
    'utf8',
  )
  await writeFile(join(notes, 'find-needle-name.txt'), 'nothing here\n', 'utf8')
  await writeFile(join(outside, 'private.txt'), 'outside secret\n', 'utf8')
  await writeFile(join(secret, 'internal.txt'), 'internal\n', 'utf8')
  await writeFile(
    join(allowed, 'binary.dat'),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]),
  )
  return { root, allowed, notes, outside, secret }
}

describe('local file access permissions', () => {
  it('defaults to off and rejects reads until the user grants access', async () => {
    const { notes } = await workspace()
    expect(defaultFileAccess()).toEqual({ mode: 'off' })
    await expect(
      listLocalFiles(defaultFileAccess(), notes),
    ).rejects.toThrow('本地文件读取权限未开启')
    await expect(
      readLocalFile(defaultFileAccess(), join(notes, 'a.md'), 1, 10),
    ).rejects.toThrow('本地文件读取权限未开启')
  })

  it('validates scoped roots and canonicalizes them', async () => {
    const { allowed, notes, secret } = await workspace()
    const access = await validateLocalFileAccess(
      { mode: 'scoped', roots: [allowed, notes] },
      [],
    )
    expect(access.mode).toBe('scoped')
    if (access.mode !== 'scoped') return
    expect(access.roots).toHaveLength(1)
    expect(access.roots[0]?.toLowerCase()).toBe(allowed.toLowerCase())

    await expect(
      validateLocalFileAccess({ mode: 'scoped', roots: ['relative/path'] }, []),
    ).rejects.toThrow('绝对路径')
    await expect(
      validateLocalFileAccess(
        { mode: 'scoped', roots: [join(notes, 'a.md')] },
        [],
      ),
    ).rejects.toThrow('不是文件夹')
    await expect(
      validateLocalFileAccess({ mode: 'scoped', roots: [secret] }, [allowed]),
    ).rejects.toThrow('不能授权读取')
  })

  it('lists folders and reads authorized text files with pagination', async () => {
    const { allowed, notes } = await workspace()
    const access: AuthoringChatFileAccess = {
      mode: 'scoped',
      roots: [allowed],
    }
    const listing = (await listLocalFiles(access, 'notes')) as {
      ok: boolean
      path: string
      entries: Array<{ name: string; type: string }>
    }
    expect(listing.ok).toBe(true)
    expect(listing.path.toLowerCase()).toBe(notes.toLowerCase())
    expect(
      listing.entries.map((entry) => entry.name).sort(),
    ).toEqual(['a.md', 'find-needle-name.txt'])

    const first = (await readLocalFile(access, 'notes/a.md', 2, 2)) as {
      ok: boolean
      content: string
      totalLines: number
      truncated: boolean
      nextOffset?: number
    }
    expect(first.ok).toBe(true)
    expect(first.totalLines).toBe(4)
    expect(first.content).toBe('2\tneedle in content\n3\tline three')
    expect(first.truncated).toBe(true)
    expect(first.nextOffset).toBe(4)

    const last = (await readLocalFile(access, 'notes/a.md', 4, 10)) as {
      content: string
      truncated: boolean
      nextOffset?: number
    }
    expect(last.content).toBe('4\tline four')
    expect(last.truncated).toBe(false)
    expect(last.nextOffset).toBeUndefined()
  })

  it('rejects paths outside the granted scope and binary files', async () => {
    const { allowed, notes, outside, secret } = await workspace()
    const access: AuthoringChatFileAccess = {
      mode: 'scoped',
      roots: [allowed],
    }
    await expect(
      readLocalFile(access, join(outside, 'private.txt'), 1, 10),
    ).rejects.toThrow('不在授权的本地文件读取范围内')
    await expect(
      readLocalFile(access, '../outside/private.txt', 1, 10),
    ).rejects.toThrow('不在授权的本地文件读取范围内')
    await expect(
      readLocalFile(access, join(allowed, 'binary.dat'), 1, 10),
    ).rejects.toThrow('二进制文件')
    await expect(
      readLocalFile(
        access,
        join(secret, 'internal.txt'),
        1,
        10,
        [secret],
      ),
    ).rejects.toThrow('不允许读取')
    expect(notes.toLowerCase()).toContain('allowed')
  })

  it('searches file names and text content inside the scope', async () => {
    const { allowed } = await workspace()
    const access: AuthoringChatFileAccess = {
      mode: 'scoped',
      roots: [allowed],
    }
    const result = (await searchLocalFiles(
      access,
      '.',
      'needle',
      50,
    )) as {
      ok: boolean
      matches: Array<{ type: string; path: string; line?: number }>
      truncated: boolean
    }
    expect(result.ok).toBe(true)
    expect(result.truncated).toBe(false)
    expect(
      result.matches.some(
        (match) =>
          match.type === 'content' &&
          match.path.toLowerCase() ===
            join(allowed, 'notes', 'a.md').toLowerCase() &&
          match.line === 2,
      ),
    ).toBe(true)
    expect(
      result.matches.some(
        (match) =>
          match.type === 'filename' &&
          match.path.toLowerCase().includes('find-needle-name'),
      ),
    ).toBe(true)
  })

  it('allows full-computer read-only mode but still protects internal paths', async () => {
    const { root, outside, secret } = await workspace()
    const access: AuthoringChatFileAccess = { mode: 'all' }
    const read = (await readLocalFile(
      access,
      join(outside, 'private.txt'),
      1,
      10,
      [secret],
    )) as { content: string }
    expect(read.content).toContain('outside secret')
    await expect(
      readLocalFile(access, join(secret, 'internal.txt'), 1, 10, [secret]),
    ).rejects.toThrow('不允许读取')
    expect(root.length).toBeGreaterThan(0)
  })

  it('lists child directories for the folder picker', async () => {
    const { allowed, notes } = await workspace()
    const listing = await listLocalDirectoriesForPicker(allowed)
    expect(listing.path.toLowerCase()).toBe(allowed.toLowerCase())
    expect(
      listing.directories.map((entry) => entry.name).sort(),
    ).toEqual(['notes', 'secret'])
    expect(listing.home.length).toBeGreaterThan(0)
    expect(listing.parent?.toLowerCase()).toBe(
      join(allowed, '..').toLowerCase(),
    )
    expect(notes.length).toBeGreaterThan(0)
  })
})
