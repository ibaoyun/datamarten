import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FeatureLibraryService,
  featureLookupCandidates,
  featurePathTemplate,
  mergeFeatureContent,
  normalizeFeatureUrl,
  pageFeatureKey,
  sanitizeFeatureContent,
  serializeFeatureContent,
  sitePageFeatureKey,
} from '../src/index.ts'

const cleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function createService(): FeatureLibraryService {
  const dir = mkdtempSync(join(tmpdir(), 'dm-features-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const service = new FeatureLibraryService({
    dbPath: join(dir, 'features.sqlite'),
  })
  cleanups.push(() => service.close())
  return service
}

describe('feature library natural keys', () => {
  it('normalizes URLs and derives stable site keys', () => {
    expect(
      normalizeFeatureUrl(
        'HTTPS://www.Example.com/notice/123/?utm_source=x&b=2&a=1#top',
      ),
    ).toBe('https://example.com/notice/123?a=1&b=2')
    expect(featurePathTemplate('https://example.com/notice/123')).toBe(
      '/notice/:id',
    )
    expect(pageFeatureKey('https://example.com/notice/123')).toBe(
      'page:https://example.com/notice/123',
    )
    expect(
      sitePageFeatureKey('https://example.com/notice/123', 'landing'),
    ).toBe('site:example.com|/notice/:id|landing')
    const candidates = featureLookupCandidates(
      'https://example.com/notice/123',
      'landing',
    )
    expect(candidates.exact).toEqual(
      expect.arrayContaining([
        'page:https://example.com/notice/123',
        'site:example.com',
        'site:example.com|/notice/:id|landing',
      ]),
    )
    expect(candidates.prefixes).toEqual(['site:example.com|/notice/:id|'])
  })
})

describe('feature library content merge', () => {
  it('merges objects and arrays without dropping existing keys', () => {
    const merged = mergeFeatureContent(
      {
        selectors: { list: '#old', detail: '.detail' },
        notes: ['等待列表'],
        preserved: { enabled: true },
      },
      {
        selectors: { list: '#new' },
        notes: ['等待列表', '需要滚动'],
      },
    )
    expect(merged).toEqual({
      selectors: { list: '#new', detail: '.detail' },
      notes: ['等待列表', '需要滚动'],
      preserved: { enabled: true },
    })
  })

  it('redacts obvious secrets before export', () => {
    expect(
      sanitizeFeatureContent({
        auth: { token: 'abc', cookie: 'sid=1' },
        notes: 'Authorization: Bearer secret-value',
        sampleItems: [{ secret: 'x' }],
      }),
    ).toEqual({
      auth: { token: '[REDACTED]', cookie: '[REDACTED]' },
      notes: 'Authorization: Bearer [REDACTED]',
    })
  })
})

describe('feature library SQLite service', () => {
  it('stores a single features table and supports lookup/upsert/delete', () => {
    const service = createService()
    const key = sitePageFeatureKey(
      'https://example.com/notices',
      'transition',
    )
    service.upsert(key, {
      selectors: { list: '.notice-list' },
      notes: ['列表页'],
    })
    service.upsert(pageFeatureKey('https://example.com/notices'), {
      selectors: { list: '#notice-list' },
      pagination: { mode: 'page' },
    })
    service.upsert('site:example.com', { requiresLogin: false })

    const matches = service.lookup('https://example.com/notices')
    expect(matches.map((item) => item.featureKey)).toEqual(
      expect.arrayContaining([
        key,
        pageFeatureKey('https://example.com/notices'),
        'site:example.com',
      ]),
    )
    expect(matches.find((item) => item.featureKey === key)?.parsed).toEqual({
      selectors: { list: '.notice-list' },
      notes: ['列表页'],
    })

    const updated = service.upsert(key, {
      selectors: { detail: '.article-body' },
    })
    expect(updated.created).toBe(false)
    expect(JSON.parse(updated.record.content)).toEqual({
      selectors: { list: '.notice-list', detail: '.article-body' },
      notes: ['列表页'],
    })

    expect(service.delete(key)).toBe(true)
    expect(service.get(key)).toBeUndefined()

    const db = new DatabaseSync(service.dbPath, { readOnly: true })
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      )
      .all() as Array<{ name?: string }>
    db.close()
    expect(tables).toEqual([{ name: 'features' }])
  })

  it('replaces content only when explicitly requested', () => {
    const service = createService()
    const key = 'site:example.com|/notices|transition'
    service.upsert(key, { selectors: { list: '#old' }, oldNote: 'remove' })
    service.upsert(key, { selectors: { list: '#new' } }, { replace: true })
    expect(JSON.parse(service.get(key)!.content)).toEqual({
      selectors: { list: '#new' },
    })
  })

  it('exports a clean SQLite snapshot and imports it by merging keys', () => {
    const source = createService()
    const key = 'site:example.com|/notices|transition'
    source.upsert(key, {
      selectors: { list: '#shared' },
      notes: ['来源说明'],
      apiToken: 'sk-secret-secret-secret-secret',
    })
    source.upsert('site:example.com|/detail/:id|landing', {
      selectors: { content: '.article' },
    })
    const exported = source.exportDatabaseBytes()
    expect(exported.exported).toBe(2)

    const target = createService()
    target.upsert(key, {
      selectors: { detail: '.existing' },
      notes: ['本地说明'],
      localOnly: true,
    })
    const summary = target.importDatabaseBytes(exported.bytes)
    expect(summary).toEqual({
      added: 1,
      updated: 1,
      invalid: 0,
      total: 2,
    })
    const merged = JSON.parse(target.get(key)!.content)
    expect(merged).toEqual({
      selectors: { list: '#shared', detail: '.existing' },
      notes: ['本地说明', '来源说明'],
      localOnly: true,
      apiToken: '[REDACTED]',
    })
    expect(
      JSON.parse(
        target.get('site:example.com|/detail/:id|landing')!.content,
      ),
    ).toEqual({ selectors: { content: '.article' } })
  })

  it('rejects non-object content and invalid databases', () => {
    const service = createService()
    expect(() => service.upsert('site:x', 'not json')).toThrow(/JSON/)
    expect(() => service.upsert('site:x', serializeFeatureContent([]))).toThrow(
      /object/,
    )
    expect(() => service.importDatabaseBytes(Buffer.from('not sqlite'))).toThrow()
  })
})
