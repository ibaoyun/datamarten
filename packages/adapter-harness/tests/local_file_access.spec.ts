import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AuthoringChatFileAccess } from '@datamarten/adapter-standalone'
import {
  createLocalDirectory,
  defaultFileAccess,
  deleteLocalPath,
  editLocalFile,
  listLocalFiles,
  normalizeFileAccess,
  readLocalFile,
  searchLocalFiles,
  writeLocalFile,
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

describe('local file permissions', () => {
  it('defaults to whole-computer read and migrates old permission shapes', () => {
    expect(defaultFileAccess()).toEqual({ mode: 'read' })
    expect(normalizeFileAccess({ mode: 'full' })).toEqual({ mode: 'full' })
    expect(normalizeFileAccess({ mode: 'read' })).toEqual({ mode: 'read' })
    expect(normalizeFileAccess({ mode: 'off' })).toEqual({ mode: 'read' })
    expect(normalizeFileAccess({ mode: 'all' })).toEqual({ mode: 'read' })
    expect(
      normalizeFileAccess({ mode: 'scoped', roots: ['/tmp'] }),
    ).toEqual({ mode: 'read' })
    expect(normalizeFileAccess(undefined)).toEqual({ mode: 'read' })
  })

  it('lists local folders by default', async () => {
    const { notes } = await workspace()
    const listing = (await listLocalFiles(defaultFileAccess(), notes)) as {
      ok: boolean
      path: string
      entries: Array<{ name: string; type: string }>
    }
    expect(listing.ok).toBe(true)
    expect(listing.path.toLowerCase()).toBe(notes.toLowerCase())
    expect(listing.entries.map((entry) => entry.name).sort()).toEqual([
      'a.md',
      'find-needle-name.txt',
    ])
  })

  it('reads files with absolute paths, pagination, and binary rejection', async () => {
    const { allowed, notes, outside } = await workspace()
    const access = defaultFileAccess()
    const first = (await readLocalFile(
      access,
      join(notes, 'a.md'),
      2,
      2,
    )) as {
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

    const last = (await readLocalFile(
      access,
      join(notes, 'a.md'),
      4,
      10,
    )) as {
      content: string
      truncated: boolean
      nextOffset?: number
    }
    expect(last.content).toBe('4\tline four')
    expect(last.truncated).toBe(false)
    expect(last.nextOffset).toBeUndefined()

    const outsideRead = (await readLocalFile(
      access,
      join(outside, 'private.txt'),
      1,
      10,
    )) as { content: string }
    expect(outsideRead.content).toContain('outside secret')

    await expect(
      readLocalFile(access, join(allowed, 'binary.dat'), 1, 10),
    ).rejects.toThrow('二进制文件')
  })

  it('searches local file names and text content', async () => {
    const { allowed, notes } = await workspace()
    const result = (await searchLocalFiles(
      defaultFileAccess(),
      allowed,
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
          match.path.toLowerCase() === join(notes, 'a.md').toLowerCase() &&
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

  it('protects internal DataMarten and Harness paths from read, search, and writes', async () => {
    const { allowed, secret } = await workspace()
    const access = defaultFileAccess()
    await expect(
      readLocalFile(access, join(secret, 'internal.txt'), 1, 10, [secret]),
    ).rejects.toThrow('不允许访问')
    const listing = (await listLocalFiles(access, allowed, [secret])) as {
      entries: Array<{ name: string }>
    }
    expect(listing.entries.map((entry) => entry.name)).not.toContain('secret')
    const search = (await searchLocalFiles(
      access,
      allowed,
      'internal',
      50,
      [secret],
    )) as { matches: Array<{ path: string }> }
    expect(search.matches).toEqual([])
    await expect(
      writeLocalFile(
        { mode: 'full' },
        join(secret, 'new.txt'),
        'x',
        false,
        true,
        [secret],
      ),
    ).rejects.toThrow('不允许访问')
  })

  it('denies file mutations in the default read permission', async () => {
    const { notes } = await workspace()
    const access = defaultFileAccess()
    await expect(
      writeLocalFile(access, join(notes, 'new.txt'), 'x', false, true),
    ).rejects.toThrow('只读')
    await expect(
      editLocalFile(access, join(notes, 'a.md'), 'line one', 'line 1', false),
    ).rejects.toThrow('只读')
    await expect(
      createLocalDirectory(access, join(notes, 'new-dir'), true),
    ).rejects.toThrow('只读')
    await expect(
      deleteLocalPath(access, join(notes, 'a.md'), false),
    ).rejects.toThrow('只读')
  })

  it('writes, edits, creates directories, and deletes with full control', async () => {
    const { allowed, notes } = await workspace()
    const full: AuthoringChatFileAccess = { mode: 'full' }
    const nested = join(allowed, 'generated', 'deep', 'out.txt')
    const created = (await writeLocalFile(
      full,
      nested,
      'hello\nworld\n',
      false,
      true,
    )) as { ok: boolean; created: boolean }
    expect(created.ok).toBe(true)
    expect(created.created).toBe(true)
    expect(await readFile(nested, 'utf8')).toBe('hello\nworld\n')

    await writeLocalFile(full, nested, 'one\n', false, true)
    expect(await readFile(nested, 'utf8')).toBe('one\n')
    await writeLocalFile(full, nested, 'two\n', true, true)
    expect(await readFile(nested, 'utf8')).toBe('one\ntwo\n')

    const aFile = join(notes, 'a.md')
    const edited = (await editLocalFile(
      full,
      aFile,
      'needle in content',
      'replaced',
      false,
    )) as { ok: boolean; replacements: number }
    expect(edited.ok).toBe(true)
    expect(edited.replacements).toBe(1)
    expect(await readFile(aFile, 'utf8')).toContain('replaced')

    await writeFile(aFile, 'dup dup dup\n', 'utf8')
    await expect(
      editLocalFile(full, aFile, 'dup', 'x', false),
    ).rejects.toThrow('出现了 3 次')
    await editLocalFile(full, aFile, 'dup', 'x', true)
    expect(await readFile(aFile, 'utf8')).toBe('x x x\n')

    const dir = join(allowed, 'made-dir')
    const made = (await createLocalDirectory(full, dir, true)) as {
      created: boolean
    }
    expect(made.created).toBe(true)
    expect((await stat(dir)).isDirectory()).toBe(true)
    expect(
      ((await createLocalDirectory(full, dir, true)) as { created: boolean })
        .created,
    ).toBe(false)

    await writeLocalFile(full, join(dir, 'inside.txt'), 'x', false, true)
    await expect(
      deleteLocalPath(full, dir, false),
    ).rejects.toThrow('目录非空')
    await deleteLocalPath(full, dir, true)
    await expect(stat(dir)).rejects.toThrow()
    await deleteLocalPath(full, nested, false)
    await expect(stat(nested)).rejects.toThrow()
  })

  it('refuses dangerous deletions and protected ancestors', async () => {
    const { allowed, secret } = await workspace()
    const full: AuthoringChatFileAccess = { mode: 'full' }
    await expect(
      deleteLocalPath(full, homedir(), true, []),
    ).rejects.toThrow('用户主目录')
    await expect(
      deleteLocalPath(full, allowed, true, [secret]),
    ).rejects.toThrow('不能删除包含')
  })
})
