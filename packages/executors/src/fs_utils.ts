/** Safe directory creation helpers for output paths and folders. */

import { mkdir, stat } from 'node:fs/promises'

/**
 * Ensure a directory exists without attempting to create drive roots or
 * existing directories. On Windows, `mkdir('D:\\', { recursive: true })`
 * raises EPERM even though the drive root exists.
 */
export async function ensureDirectory(directory: string): Promise<void> {
  if (directory === '' || directory === '.') return
  try {
    const info = await stat(directory)
    if (info.isDirectory()) return
    throw new Error(`path exists and is not a directory: ${directory}`)
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      (error as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      await mkdir(directory, { recursive: true })
      return
    }
    throw error
  }
}
