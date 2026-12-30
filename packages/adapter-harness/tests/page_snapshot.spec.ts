import { describe, expect, it } from 'vitest'
import {
  analyzeLinkPatterns,
  analyzeNavigationLinks,
  analyzeNetworkJsonShape,
  analyzeNetworkOverview,
  analyzePaginationCandidates,
  analyzeRepeatedBlocks,
  capturePageSnapshot,
  normalizeUrlPattern,
  pageOverview,
  readDomSlice,
  readTextSlice,
  sanitizeHeaders,
  searchPageSnapshot,
  type PageSnapshot,
  type SnapshotPageLike,
} from '../src/page_snapshot.ts'

const html = `<!doctype html><html><body>
<nav class="nav">
  <a href="https://example.com/category/notices">公告栏目</a>
  <a href="https://example.com/category/region">地区分类</a>
</nav>
<div id="list">
  <ul class="notice-list">
    <li class="notice-item"><a href="https://example.com/notice/101">公告一</a><span class="title">标题一</span><time class="date">2026-01-02</time></li>
    <li class="notice-item"><a href="https://example.com/notice/102">公告二</a><span class="title">标题二</span><time class="date">2026-01-03</time></li>
    <li class="notice-item"><a href="https://example.com/notice/103">公告三</a><span class="title">标题三</span><time class="date">2026-01-04</time></li>
  </ul>
</div>
<div class="pager">
  <a href="https://example.com/notices?page=2">下一页</a>
  <a href="https://example.com/notices?page=3">3</a>
</div>
<button class="load-more">加载更多</button>
</body></html>`

function snapshot(overrides: Partial<PageSnapshot> = {}): PageSnapshot {
  return {
    snapshotId: 'snap-1',
    taskId: 'task-1',
    url: 'https://example.com/notices',
    finalUrl: 'https://example.com/notices',
    title: '公告列表',
    capturedAt: '2026-12-29T00:00:00.000Z',
    html,
    visibleText: '公告栏目 地区分类\n公告一 标题一 2026-01-02\n公告二 标题二 2026-01-03\n下一页 加载更多',
    links: [
      {
        href: 'https://example.com/category/notices',
        text: '公告栏目',
        container: 'nav.nav',
      },
      {
        href: 'https://example.com/category/region',
        text: '地区分类',
        container: 'nav.nav',
      },
      {
        href: 'https://example.com/notice/101',
        text: '公告一',
        container: 'ul.notice-list',
      },
      {
        href: 'https://example.com/notice/102',
        text: '公告二',
        container: 'ul.notice-list',
      },
      {
        href: 'https://example.com/notice/103',
        text: '公告三',
        container: 'ul.notice-list',
      },
      {
        href: 'https://example.com/notices?page=2',
        text: '下一页',
        container: 'div.pager',
      },
      {
        href: 'https://example.com/notices?page=3',
        text: '3',
        container: 'div.pager',
      },
    ],
    blocks: [
      {
        signature: 'list:ul.notice-list>li.notice-item|kids:2',
        kind: 'list',
        count: 3,
        container: 'ul.notice-list',
        selector: 'ul.notice-list',
        fields: ['title', 'date'],
        sampleItems: [
          { title: '标题一', date: '2026-01-02' },
          { title: '标题二', date: '2026-01-03' },
        ],
      },
      {
        signature: 'table:table',
        kind: 'table',
        count: 1,
        fields: ['a'],
        sampleItems: [{ a: '1' }],
      },
    ],
    controls: [
      {
        tag: 'button',
        text: '加载更多',
        selector: 'button.load-more',
      },
    ],
    network: [
      {
        requestId: 'req-1',
        method: 'GET',
        url: 'https://example.com/api/notices?page=1',
        status: 200,
        contentType: 'application/json',
        headers: { Authorization: '[REDACTED]' },
        json: {
          data: {
            list: [
              { id: 101, title: '公告一', publishedAt: '2026-01-02' },
              { id: 102, title: '公告二', publishedAt: '2026-01-03' },
              { id: 103, title: '公告三', publishedAt: '2026-01-04' },
            ],
            total: 42,
            page: 1,
            pageSize: 10,
          },
        },
        jsonChars: 300,
      },
    ],
    ...overrides,
  }
}

describe('page snapshot local analyzers', () => {
  it('normalizes link templates and groups repeated links', () => {
    expect(normalizeUrlPattern('https://example.com/notice/123')).toBe(
      'https://example.com/notice/{id}',
    )
    expect(normalizeUrlPattern('https://example.com/notice/456')).toBe(
      'https://example.com/notice/{id}',
    )
    const patterns = analyzeLinkPatterns(snapshot())
    const notice = patterns.groups.find((group) =>
      group.pattern.includes('/notice/{id}'),
    )
    expect(notice?.count).toBe(3)
    expect(notice?.sampleTexts).toContain('公告一')
    expect(notice?.containers).toContain('ul.notice-list')
    expect(patterns.totalGroups).toBeGreaterThanOrEqual(2)
  })

  it('returns repeated blocks with bounded samples', () => {
    const result = analyzeRepeatedBlocks(snapshot(), { minCount: 2 })
    expect(result.blocks.map((block) => block.kind)).toEqual(['list'])
    expect(result.blocks[0]?.count).toBe(3)
    expect(result.blocks[0]?.selector).toBe('ul.notice-list')
    expect(result.blocks[0]?.fields).toEqual(['title', 'date'])
  })

  it('finds pagination candidates across links, queries and controls', () => {
    const result = analyzePaginationCandidates(snapshot())
    expect(
      result.candidates.some(
        (candidate) =>
          candidate.kind === 'link' && candidate.text === '下一页',
      ),
    ).toBe(true)
    expect(
      result.candidates.some(
        (candidate) => candidate.kind === 'query' && candidate.param === 'page',
      ),
    ).toBe(true)
    expect(
      result.candidates.some(
        (candidate) =>
          candidate.kind === 'button' && candidate.text === '加载更多',
      ),
    ).toBe(true)
    expect(
      result.candidates.some(
        (candidate) => candidate.kind === 'link' && candidate.text === '3',
      ),
    ).toBe(true)
  })

  it('identifies navigation candidates and excludes repeated detail links', () => {
    const result = analyzeNavigationLinks(snapshot())
    expect(result.links.map((link) => link.url)).toContain(
      'https://example.com/category/notices',
    )
    expect(result.links.map((link) => link.url)).not.toContain(
      'https://example.com/notice/101',
    )
  })

  it('summarizes JSON network responses and extracts bounded json shapes', () => {
    const overview = analyzeNetworkOverview(snapshot())
    expect(overview.totalNetworkRecords).toBe(1)
    expect(overview.candidates[0]).toMatchObject({
      requestId: 'req-1',
      recordPath: 'data.list',
      recordCount: 3,
      paginationHints: { total: 42, page: 1, pageSize: 10 },
    })
    expect(overview.candidates[0]?.fields.map((field) => field.name)).toEqual([
      'id',
      'title',
      'publishedAt',
    ])
    expect(JSON.stringify(overview)).not.toContain('Authorization')

    const shape = analyzeNetworkJsonShape(snapshot(), {
      requestId: 'req-1',
      maxSampleItems: 1,
    })
    expect(shape.path).toBe('data.list')
    expect(shape.sampleItems).toHaveLength(1)
    expect(shape.truncated).toBe(true)
    expect(shape.fields.find((field) => field.name === 'id')?.valueType).toBe(
      'integer',
    )
    expect(() =>
      analyzeNetworkJsonShape(snapshot(), { requestId: 'missing' }),
    ).toThrow(/未找到网络请求/)
  })

  it('searches html and text with bounded snippets', () => {
    const literal = searchPageSnapshot(snapshot(), {
      query: '公告二',
      limit: 2,
    })
    expect(literal.matches.some((match) => match.source === 'text')).toBe(true)
    expect(literal.matches.some((match) => match.source === 'html')).toBe(true)
    const regex = searchPageSnapshot(snapshot(), {
      query: '加载更多',
      regex: '加载.{0,2}更多',
      limit: 1,
    })
    expect(regex.matches).toHaveLength(1)
    expect(regex.truncated).toBe(true)
  })

  it('reads selector-based local DOM slices and paginated text slices', () => {
    const item = readDomSlice(snapshot(), {
      selector: '#list .notice-item',
      maxChars: 5000,
    })
    expect(item.found).toBe(true)
    expect(item.html.startsWith('<li class="notice-item">')).toBe(true)
    expect(item.html.endsWith('</li>')).toBe(true)
    expect(item.truncated).toBe(false)

    const slice = readDomSlice(snapshot(), {
      selector: '#list',
      maxChars: 200,
    })
    expect(slice.found).toBe(true)
    expect(slice.totalChars).toBeGreaterThan(200)
    expect(slice.truncated).toBe(true)
    expect(slice.nextOffset).toBe(200)

    const next = readDomSlice(snapshot(), {
      selector: '#list',
      start: slice.nextOffset,
      maxChars: 5000,
    })
    expect(next.offset).toBe(200)
    expect(next.html).toContain('</div>')

    const text = readTextSlice(
      snapshot({ visibleText: '长文本'.repeat(100) }),
      { start: 5, limit: 200 },
    )
    expect(text.start).toBe(5)
    expect(text.end).toBe(205)
    expect(text.text).toHaveLength(200)
    expect(text.truncated).toBe(true)
    expect(text.nextOffset).toBe(205)
  })

  it('builds a compact overview and redacts sensitive headers', () => {
    const overview = pageOverview(snapshot())
    expect(overview).toMatchObject({
      snapshotId: 'snap-1',
      linkCount: 7,
      repeatedBlocks: 1,
      tableLikeBlocks: 1,
      jsonNetworkCandidates: 1,
    })
    expect(overview.htmlChars).toBe(html.length)
    expect(
      sanitizeHeaders({
        Cookie: 'session=secret',
        Authorization: 'Bearer token',
        'Content-Type': 'application/json',
      }),
    ).toEqual({
      Cookie: '[REDACTED]',
      Authorization: '[REDACTED]',
      'Content-Type': 'application/json',
    })
  })

  it('captures a snapshot from a page with network metadata', async () => {
    let currentUrl = 'about:blank'
    const listeners = new Map<string, Array<(value: any) => void>>()
    const fakeRequest = {
      resourceType: () => 'xhr',
      url: () => 'https://example.com/api/notices',
      method: () => 'GET',
      postData: () => JSON.stringify({ token: 'secret-value', page: 1 }),
      allHeaders: async () => ({
        Cookie: 'sid=abc',
        Accept: 'application/json',
      }),
    }
    const fakeResponse = {
      request: () => fakeRequest,
      status: () => 200,
      headers: () => ({ 'content-type': 'application/json; charset=utf-8' }),
      text: async () =>
        JSON.stringify({ list: [{ id: 1, title: 'A' }], total: 1 }),
    }
    const page: SnapshotPageLike = {
      url: () => currentUrl,
      goto: async (next) => {
        currentUrl = next
        for (const handler of listeners.get('request') ?? []) {
          handler(fakeRequest)
        }
        for (const handler of listeners.get('response') ?? []) {
          handler(fakeResponse)
        }
        return null
      },
      evaluate: async () => ({
        title: '公告列表',
        html: '<html><body><div id="list">A</div></body></html>',
        visibleText: 'A',
        links: [{ href: 'https://example.com/notice/1', text: 'A' }],
        blocks: [],
        controls: [],
      }),
      on: (event, handler) => {
        const list = listeners.get(event) ?? []
        list.push(handler)
        listeners.set(event, list)
      },
      off: (event, handler) => {
        const list = listeners.get(event) ?? []
        const index = list.indexOf(handler)
        if (index >= 0) list.splice(index, 1)
      },
    }
    const captured = await capturePageSnapshot(page, {
      taskId: 'task-1',
      url: 'https://example.com/notices',
      waitMs: 0,
    })
    expect(captured.finalUrl).toBe('https://example.com/notices')
    expect(captured.title).toBe('公告列表')
    expect(captured.links).toHaveLength(1)
    expect(captured.network).toHaveLength(1)
    expect(captured.network[0]).toMatchObject({
      requestId: 'req-1',
      method: 'GET',
      status: 200,
      headers: { Cookie: '[REDACTED]', Accept: 'application/json' },
    })
    expect(captured.network[0]?.postData).toContain('"token":"[REDACTED]"')
    expect(captured.network[0]?.json).toEqual({
      list: [{ id: 1, title: 'A' }],
      total: 1,
    })
    expect(listeners.get('request')).toHaveLength(0)
    expect(listeners.get('response')).toHaveLength(0)
  })
})
