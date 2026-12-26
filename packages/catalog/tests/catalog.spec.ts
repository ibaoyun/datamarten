import { describe, expect, it } from 'vitest'
import { CapabilityCatalog, type CapabilitySource } from '../src/index.ts'
import type { NodeType } from '@datamarten/core'

const types: NodeType[] = [
  {
    typeKey: 'browser.open',
    title: '打开页面',
    description: 'Open a URL in the browser.',
    version: 1,
    category: 'browser',
    subcategory: 'navigation',
    tags: ['browser', 'navigation'],
    input: {
      fields: [{ name: 'url', valueType: 'string', required: true }],
    },
    output: { fields: [{ name: 'page', valueType: 'object' }] },
    whenToUse: '需要先加载页面时。',
    examples: [
      {
        title: '打开产品页',
        input: { url: 'https://example.com/product' },
      },
    ],
    sideEffects: ['network', 'browser'],
    permissions: ['network'],
  },
  {
    typeKey: 'browser.get_content',
    title: '获取页面内容',
    description: 'Extract text content from the current page.',
    version: 1,
    category: 'browser',
    subcategory: 'inspect',
    tags: ['browser', 'extract'],
    input: {
      fields: [{ name: 'selector', valueType: 'string', required: true }],
    },
    output: { fields: [{ name: 'text', valueType: 'string' }] },
    whenToUse: '页面加载完成后提取正文。',
    idempotent: true,
  },
  {
    typeKey: 'ffmpeg.transcode',
    title: '视频转码',
    description: '把视频转码为另一种格式。',
    version: 1,
    category: 'video',
    subcategory: 'transcode',
    tags: ['ffmpeg', 'video'],
    input: {
      fields: [{ name: 'inputFile', valueType: 'string', required: true }],
    },
    output: { fields: [{ name: 'outputFile', valueType: 'string' }] },
    whenToUse: '需要转换视频格式时。',
    sideEffects: ['filesystem', 'process'],
    retryable: true,
  },
  {
    typeKey: 'browser.legacy',
    title: '旧版页面操作',
    description: 'Deprecated browser action.',
    version: 1,
    category: 'browser',
    tags: ['browser'],
    input: { fields: [] },
    output: { fields: [] },
    deprecated: true,
  },
]

const source: CapabilitySource = {
  list: () => types,
  get: (typeKey) => types.find((type) => type.typeKey === typeKey),
}

const catalog = new CapabilityCatalog(source)

describe('capability catalog', () => {
  it('lists non-deprecated capabilities sorted by key', () => {
    expect(catalog.list().map((entry) => entry.typeKey)).toEqual([
      'browser.get_content',
      'browser.open',
      'ffmpeg.transcode',
    ])
  })

  it('gets details and rejects missing capabilities', () => {
    const detail = catalog.get('browser.open')
    expect(detail?.input.fields[0]?.name).toBe('url')
    expect(detail?.examples[0]?.title).toBe('打开产品页')
    expect(detail?.permissions).toEqual(['network'])
    expect(detail?.inputSlots.map((slot) => slot.id)).toEqual(['in'])
    expect(detail?.outputSlots.map((slot) => slot.id)).toEqual(['out'])
    expect(catalog.get('missing.type')).toBeUndefined()
    expect(() => catalog.require('missing.type')).toThrow(/not registered/)
  })

  it('searches by text, tags and category', () => {
    expect(
      catalog.search({ text: 'browser' }).map((entry) => entry.typeKey),
    ).toEqual(['browser.open', 'browser.get_content'])
    expect(
      catalog.search({ text: '转码' }).map((entry) => entry.typeKey),
    ).toEqual(['ffmpeg.transcode'])
    expect(
      catalog.search({ text: 'browser content' }).map((entry) => entry.typeKey),
    ).toEqual(['browser.get_content'])
    expect(
      catalog.search({ tags: ['extract'] }).map((entry) => entry.typeKey),
    ).toEqual(['browser.get_content'])
    expect(
      catalog.search({ category: 'video' }).map((entry) => entry.typeKey),
    ).toEqual(['ffmpeg.transcode'])
  })

  it('falls back to partial ASCII matches when no capability matches every term', () => {
    const results = catalog
      .search({ text: 'open a page and extract its text' })
      .map((entry) => entry.typeKey)
    expect(results).toEqual(
      expect.arrayContaining(['browser.open', 'browser.get_content']),
    )
  })

  it('excludes deprecated capabilities unless requested', () => {
    expect(catalog.search({ text: 'legacy' })).toEqual([])
    expect(
      catalog.search({ text: 'legacy', includeDeprecated: true }).map(
        (entry) => entry.typeKey,
      ),
    ).toEqual(['browser.legacy'])
  })

  it('ranks natural-language Chinese requirements by coverage', () => {
    expect(catalog.search({ text: '提取页面正文' })[0]?.typeKey).toBe(
      'browser.get_content',
    )
    expect(catalog.search({ text: '把视频转换成另一种格式' })[0]?.typeKey).toBe(
      'ffmpeg.transcode',
    )
    expect(catalog.search({ text: '打开产品页' })[0]?.typeKey).toBe(
      'browser.open',
    )
  })

  it('matches input and output field names', () => {
    expect(catalog.search({ text: 'selector' })[0]?.typeKey).toBe(
      'browser.get_content',
    )
    expect(catalog.search({ text: 'outputFile' })[0]?.typeKey).toBe(
      'ffmpeg.transcode',
    )
  })

  it('honours the result limit', () => {
    expect(catalog.search({ text: 'browser', limit: 1 })).toHaveLength(1)
  })

  it('describes a capability for prompts', () => {
    const text = catalog.describe('browser.open')
    expect(text).toContain('browser.open — 打开页面')
    expect(text).toContain('url:string!')
    expect(text).toContain('When to use: 需要先加载页面时。')
    expect(text).toContain('Example: 打开产品页')
  })
  it('groups capabilities by category and subcategory', () => {
    const groups = catalog.groups()
    const browser = groups.find((group) => group.category === 'browser')
    expect(browser?.count).toBe(2)
    expect(browser?.subcategories).toEqual([
      { category: 'browser', subcategory: 'inspect', count: 1 },
      { category: 'browser', subcategory: 'navigation', count: 1 },
    ])
    expect(
      catalog
        .search({ category: 'browser', subcategory: 'inspect' })
        .map((entry) => entry.typeKey),
    ).toEqual(['browser.get_content'])
    expect(
      catalog
        .search({ subcategory: 'navigation' })
        .map((entry) => entry.typeKey),
    ).toEqual(['browser.open'])
    expect(catalog.get('browser.open')?.subcategory).toBe('navigation')
  })

})
