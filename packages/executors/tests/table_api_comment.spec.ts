import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { NodeExecutorContext } from '@datamarten/core'
import {
  CommentExecutor,
  ExtensionComponentExecutor,
  TableAdminExecutor,
  TableDefineExecutor,
  TablePdfExportExecutor,
  TableWriteExecutor,
} from '../src/index.ts'

function context(input: Record<string, unknown>): NodeExecutorContext {
  return {
    input,
    properties: {},
    signal: new AbortController().signal,
    node: { id: 'n', typeKey: 'test', version: 1 },
    runContext: {
      runId: 'r',
      taskId: 'test-task',
      workflowId: 'w',
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {},
      variables: {},
    },
  } as unknown as NodeExecutorContext
}

describe('table admin nodes', () => {
  it('reports info, clears rows and drops the whole table', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dm-table-'))
    try {
      const define = new TableDefineExecutor({ dataDir: dir })
      const write = new TableWriteExecutor({ dataDir: dir })
      const info = new TableAdminExecutor({ dataDir: dir, operation: 'info' })
      const clear = new TableAdminExecutor({ dataDir: dir, operation: 'clear' })
      const remove = new TableAdminExecutor({ dataDir: dir, operation: 'delete' })
      await define.execute(
        context({
          table: 't',
          fields: [
            { name: 'id', valueType: 'string' },
            { name: 'v', valueType: 'string' },
          ],
          keyFields: ['id'],
        }),
      )
      await write.execute(
        context({ table: 't', rows: [{ id: 'a', v: '1' }, { id: 'b', v: '2' }] }),
      )
      expect(await info.execute(context({ table: 't' }))).toMatchObject({ count: 2 })
      expect(await clear.execute(context({ table: 't' }))).toMatchObject({
        cleared: 2,
      })
      expect(await info.execute(context({ table: 't' }))).toMatchObject({
        count: 0,
      })
      expect(await remove.execute(context({ table: 't' }))).toMatchObject({
        deleted: 0,
      })
      expect(await info.execute(context({ table: 't' }))).toMatchObject({
        count: 0,
        fields: [],
      })
      define.close()
      write.close()
      info.close()
      remove.close()
    } finally {
      // Windows may keep the SQLite file handle briefly; temp cleanup is best-effort.
      void rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})

describe('api and comment nodes', () => {
  it('creates comment and extension outputs', async () => {
    expect(await new CommentExecutor().execute(context({ text: 'hi' }))).toEqual({
      comment: 'hi',
    })
    expect(
      await new ExtensionComponentExecutor().execute(
        context({ component: 'c', value: 1 }),
      ),
    ).toEqual({ component: 'c', value: 1 })
  })

  it('exports a data table PDF with layout and field styles', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dm-table-pdf-'))
    try {
      const define = new TableDefineExecutor({ dataDir: dir })
      const write = new TableWriteExecutor({ dataDir: dir })
      await define.execute(
        context({
          table: 'tbl_demo',
          fields: [
            { name: 'name', valueType: 'string' },
            { name: 'url', valueType: 'string' },
            { name: 'hidden', valueType: 'string' },
          ],
          keyFields: ['name'],
        }),
      )
      await write.execute(
        context({
          table: 'tbl_demo',
          rows: [{ name: '测试', url: 'https://example.com', hidden: 'x' }],
        }),
      )
      const htmlContent: string[] = []
      const pdfOptions: Array<Record<string, unknown>> = []
      const page = {
        setContent: async (html: string) => {
          htmlContent.push(html)
        },
        pdf: async (options: Record<string, unknown>) => {
          pdfOptions.push(options)
        },
      }
      const resolver = {
        resolve: async () => ({
          kind: 'chrome',
          browser: {
            newPage: async () => page,
            close: async () => undefined,
          },
        }),
      }
      const exporter = new TablePdfExportExecutor({
        dataDir: dir,
        resolver: resolver as never,
      })
      const outDir = join(dir, 'out')
      const result = await exporter.execute(
        context({
          table: 'tbl_demo',
          location: outDir,
          exportFileName: 'report',
          layoutMode: 'table',
          title: { text: '公告列表', align: 'center', bold: true, fontSize: 20 },
          header: { text: '页眉', align: 'left', bold: false, fontSize: 12 },
          footer: { text: '{page}/{total}', align: 'right', bold: false, fontSize: 9 },
          fieldStyles: [
            {
              fieldName: 'name',
              fontSize: 12,
              bold: true,
              align: 'center',
              color: '#ff0000',
              enabled: true,
            },
            {
              fieldName: 'url',
              fontSize: 10,
              bold: false,
              align: 'left',
              color: '#000000',
              enabled: true,
            },
            {
              fieldName: 'hidden',
              fontSize: 10,
              bold: false,
              align: 'left',
              color: '#000000',
              enabled: false,
            },
          ],
        }),
      )
      expect(result).toEqual({
        fileName: join(outDir, 'report.pdf'),
        rows: 1,
      })
      expect(pdfOptions[0]).toMatchObject({
        path: join(outDir, 'report.pdf'),
        displayHeaderFooter: true,
      })
      expect(htmlContent[0]).toContain('公告列表')
      expect(htmlContent[0]).toContain('测试')
      expect(htmlContent[0]).toContain('https://example.com')
      expect(htmlContent[0]).not.toContain('<th>hidden</th>')
      expect(String(pdfOptions[0]?.['footerTemplate'])).toContain(
        'class="pageNumber"',
      )
      exporter.close()
      define.close()
      write.close()
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
