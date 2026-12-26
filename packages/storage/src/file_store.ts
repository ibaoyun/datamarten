/**
 * Node-only atomic text-file store. Writes go to a temporary sibling and are
 * published with an atomic rename, so readers never observe a half-written
 * document.
 */

import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Minimal text-file store used by the runtime adapters. */
export interface TextFileStore {
  read(path: string): Promise<string | undefined>
  write(path: string, content: string): Promise<void>
  delete(path: string): Promise<boolean>
}

/** Filesystem implementation of {@link TextFileStore}. */
export class FileStore implements TextFileStore {
  async read(path: string): Promise<string | undefined> {
    try {
      return await readFile(path, 'utf8')
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return undefined
      throw error
    }
  }

  async write(path: string, content: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true })
    const temp = `${path}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
    try {
      await writeFile(temp, content, { encoding: 'utf8' })
      await renameWithRetry(temp, path)
    } finally {
      await unlink(temp).catch(() => undefined)
    }
  }

  async delete(path: string): Promise<boolean> {
    try {
      await unlink(path)
      return true
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return false
      throw error
    }
  }
}

/** Create a filesystem store. */
export function createFileStore(): TextFileStore {
  return new FileStore()
}

const retryableRenameCodes = new Set(['EPERM', 'EACCES', 'EBUSY'])

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code == null || !retryableRenameCodes.has(code) || attempt === 4) {
        throw error
      }
      await delay(10 * (attempt + 1))
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isErrno(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === code
}
