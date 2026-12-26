import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { NodeExecutorContext } from '@datamarten/core'
import {
  ExcelReadExecutor,
  ExcelWriteExecutor,
} from '../src/index.ts'

function context(input: unknown): NodeExecutorContext {
  return {
    node: { typeKey: 'office.test' } as never,
    input,
    properties: {},
    signal: new AbortController().signal,
    runContext: {} as never,
  }
}

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-office-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('office executors', () => {
  it('writes and reads Excel rows by header', async () => {
    const dir = await tempDir()
    const path = join(dir, 'data.xlsx')
    const write = await new ExcelWriteExecutor().execute(
      context({
        path,
        sheet: '公告',
        rows: [
          { title: 'A', url: 'https://a' },
          { title: 'B', url: 'https://b' },
        ],
      }),
    )
    expect(write).toMatchObject({ sheet: '公告', rowsWritten: 2 })

    const read = (await new ExcelReadExecutor().execute(
      context({ path }),
    )) as {
      sheet: string
      sheetNames: string[]
      rows: Array<Record<string, unknown>>
      count: number
    }
    expect(read.sheet).toBe('公告')
    expect(read.sheetNames).toEqual(['公告'])
    expect(read.rows).toEqual([
      { title: 'A', url: 'https://a' },
      { title: 'B', url: 'https://b' },
    ])
    expect(read.count).toBe(2)
  })

  it('appends rows when overwrite is false and auto-adds xlsx extension', async () => {
    const dir = await tempDir()
    const basePath = join(dir, 'nested', 'report')
    const first = (await new ExcelWriteExecutor().execute(
      context({ path: basePath, rows: [{ a: 1, b: 2 }] }),
    )) as { path: string; rowsWritten: number }
    expect(first.path).toBe(`${basePath}.xlsx`)
    const appended = (await new ExcelWriteExecutor().execute(
      context({
        path: basePath,
        rows: [{ a: 3, b: 4 }],
        overwrite: false,
      }),
    )) as { path: string; rowsWritten: number }
    expect(appended).toMatchObject({
      path: `${basePath}.xlsx`,
      rowsWritten: 1,
    })
    const read = (await new ExcelReadExecutor().execute(
      context({ path: `${basePath}.xlsx` }),
    )) as { rows: Array<Record<string, unknown>>; count: number }
    expect(read.rows).toEqual([
      { a: 1, b: 2 },
      { a: 3, b: 4 },
    ])
    expect(read.count).toBe(2)
  })

  it('reads Excel as a matrix when headerRow is 0', async () => {
    const dir = await tempDir()
    const path = join(dir, 'matrix.xlsx')
    await new ExcelWriteExecutor().execute(
      context({ path, rows: [{ a: 1, b: 2 }] }),
    )
    const read = (await new ExcelReadExecutor().execute(
      context({ path, headerRow: 0 }),
    )) as { rows: unknown[][] }
    expect(read.rows).toEqual([
      ['a', 'b'],
      [1, 2],
    ])
  })

})
