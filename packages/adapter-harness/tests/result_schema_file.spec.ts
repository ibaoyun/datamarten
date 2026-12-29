import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import {
  formatResultSchemaHint,
  parseResultSchemaFile,
} from '../src/result_schema_file.ts'

describe('result schema file parsing', () => {
  it('infers fields and types from CSV headers and samples', async () => {
    const csv = [
      '\uFEFF公告ID,公告标题,发布时间,附件数量',
      'A-1,"公告, 一",2026-01-02 10:30:00,3',
      'A-2,公告二,2026-01-03,5',
    ].join('\n')
    const hint = await parseResultSchemaFile(
      'sample.csv',
      '.csv',
      Buffer.from(csv, 'utf8'),
    )
    expect(hint?.format).toBe('csv')
    expect(hint?.fields).toEqual([
      { name: '公告ID', valueType: 'string' },
      { name: '公告标题', valueType: 'string' },
      { name: '发布时间', valueType: 'datetime' },
      { name: '附件数量', valueType: 'integer' },
    ])
    expect(hint?.sampleRows[0]).toMatchObject({ 公告标题: '公告, 一' })
    expect(formatResultSchemaHint(hint!)).toContain('发布时间: datetime')
  })

  it('infers nested and primitive types from JSON samples', async () => {
    const hint = await parseResultSchemaFile(
      'sample.json',
      '.json',
      Buffer.from(
        JSON.stringify([
          {
            公告ID: 'A-1',
            金额: 12.5,
            已发布: true,
            附件: [{ name: 'a.pdf' }],
            扩展: { 来源: '网站' },
          },
        ]),
        'utf8',
      ),
    )
    expect(hint?.fields).toEqual([
      { name: '公告ID', valueType: 'string' },
      { name: '金额', valueType: 'number' },
      { name: '已发布', valueType: 'boolean' },
      { name: '附件', valueType: 'array' },
      { name: '扩展', valueType: 'object' },
    ])
  })

  it('reads xlsx workbook headers and sample rows', async () => {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('结果')
    sheet.addRow(['公告ID', '发布时间', '公告标题'])
    sheet.addRow(['A-1', new Date('2026-01-02T00:00:00Z'), '公告一'])
    const hint = await parseResultSchemaFile(
      'sample.xlsx',
      '.xlsx',
      Buffer.from(await workbook.xlsx.writeBuffer()),
    )
    expect(hint).toMatchObject({
      format: 'xlsx',
      sheetName: '结果',
    })
    expect(hint?.fields).toEqual([
      { name: '公告ID', valueType: 'string' },
      { name: '发布时间', valueType: 'datetime' },
      { name: '公告标题', valueType: 'string' },
    ])
    expect(formatResultSchemaHint(hint!)).toContain('公告ID: string')
  })

  it('guides users away from legacy xls files', async () => {
    await expect(
      parseResultSchemaFile('legacy.xls', '.xls', Buffer.from('xls')),
    ).rejects.toThrow(/xlsx/)
  })
})
