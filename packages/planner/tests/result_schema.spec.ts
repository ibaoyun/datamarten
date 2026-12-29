import { describe, expect, it } from 'vitest'
import { CapabilityCatalog } from '@datamarten/catalog'
import { NodeTypeRegistry } from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import {
  buildPlanningBrief,
  normalizeWorkflowBlueprint,
  PlanValidationError,
  resultTableSchemaFromTable,
  normalizeResultTableSchema,
  type ResultTableSchema,
} from '../src/index.ts'

function catalog(): CapabilityCatalog {
  const types = new NodeTypeRegistry()
  registerBuiltinNodes(types)
  return new CapabilityCatalog(types)
}

function collectionBlueprint() {
  return {
    taskType: 'collection' as const,
    summary: '采集招标公告',
    workflows: [
      { role: 'main' as const, name: '主流程', responsibility: '编排采集' },
    ],
    tables: [],
    stages: [],
    assumptions: [],
    openQuestions: [],
  }
}

describe('result table schema contract', () => {
  it('normalizes a confirmed schema and marks unique keys required', () => {
    const schema: ResultTableSchema = normalizeResultTableSchema({
      tableName: ' 招标公告结果 ',
      uniqueKey: ['公告ID'],
      fields: [
        { name: '公告ID', valueType: 'string', title: '公告编号' },
        { name: '发布时间', valueType: 'datetime' },
        { name: '附件列表', valueType: 'array' },
      ],
    })
    expect(schema.tableName).toBe('招标公告结果')
    expect(schema.uniqueKey).toEqual(['公告ID'])
    expect(schema.fields).toEqual([
      { name: '公告ID', valueType: 'string', title: '公告编号', required: true },
      { name: '发布时间', valueType: 'datetime' },
      { name: '附件列表', valueType: 'array' },
    ])
  })

  it('rejects invalid schemas instead of inventing result fields', () => {
    expect(() =>
      normalizeResultTableSchema({
        tableName: '结果表',
        uniqueKey: ['缺失ID'],
        fields: [{ name: '公告ID', valueType: 'string' }],
      }),
    ).toThrow(PlanValidationError)
    expect(() =>
      normalizeResultTableSchema({
        tableName: '结果表',
        uniqueKey: ['公告ID'],
        fields: [
          { name: '公告ID', valueType: 'string' },
          { name: '公告ID', valueType: 'string' },
        ],
      }),
    ).toThrow(/duplicate field/)
    expect(() =>
      normalizeResultTableSchema({
        tableName: '结果表',
        uniqueKey: ['公告ID'],
        fields: [{ name: '公告ID', valueType: 'unknown' }],
      }),
    ).toThrow(PlanValidationError)
  })

  it('builds a schema from an existing task table', () => {
    const schema = resultTableSchemaFromTable({
      id: 'tbl-result',
      name: '公告结果',
      fields: [
        { name: '公告ID', valueType: 'string', isPrimaryKey: true },
        { name: '标题', valueType: 'string' },
        { name: '附件', valueType: 'array' },
      ],
    })
    expect(schema).toMatchObject({
      tableId: 'tbl-result',
      tableName: '公告结果',
      uniqueKey: ['公告ID'],
    })
    expect(schema.fields.map((field) => field.name)).toEqual([
      '公告ID',
      '标题',
      '附件',
    ])
    expect(() =>
      resultTableSchemaFromTable({
        id: 'tbl-no-key',
        name: '无主键表',
        fields: [{ name: '标题', valueType: 'string' }],
      }),
    ).toThrow(/uniqueKey/)
  })

  it('forces the blueprint result table to match the confirmed schema', () => {
    const resultSchema: ResultTableSchema = {
      tableId: 'tbl-existing',
      tableName: '公告结果',
      uniqueKey: ['公告ID'],
      fields: [
        { name: '公告ID', valueType: 'string', required: true },
        { name: '标题', valueType: 'string' },
        { name: '正文', valueType: 'string' },
      ],
    }
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices',
      resultSchema,
    })
    const blueprint = normalizeWorkflowBlueprint(
      {
        ...collectionBlueprint(),
        tables: [
          {
            role: 'result',
            name: '模型自造结果表',
            primaryKey: ['id'],
            fields: [{ name: 'id', valueType: 'string' }],
          },
        ],
      },
      { brief, catalog: catalog() },
    )
    const result = blueprint.tables.find((table) => table.role === 'result')
    expect(result).toMatchObject({
      name: '公告结果',
      existingTableId: 'tbl-existing',
      primaryKey: ['公告ID'],
    })
    expect(result?.fields.map((field) => field.name)).toEqual([
      '公告ID',
      '标题',
      '正文',
    ])
  })

  it('requires a confirmed result schema for a new full collection flow', () => {
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices',
    })
    expect(() =>
      normalizeWorkflowBlueprint(collectionBlueprint(), {
        brief,
        catalog: catalog(),
      }),
    ).toThrow(/resultSchema is required/)
  })
})
