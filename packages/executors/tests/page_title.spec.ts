import { describe, expect, it } from 'vitest'
import { fetchPageTitle } from '../src/page_title.ts'

function fakeManager(page: Record<string, unknown>) {
  let released = ''
  return {
    manager: {
      acquire: async () => ({ page }),
      release: async (key: string) => {
        released = key
      },
    },
    released: () => released,
  }
}

describe('fetchPageTitle', () => {
  it('reads the page title in a temporary headless session', async () => {
    const visits: unknown[] = []
    const page = {
      goto: async (url: string, options: unknown) => {
        visits.push({ url, options })
      },
      waitForLoadState: async () => undefined,
      waitForTimeout: async () => undefined,
      title: async () => '  示例页面  ',
      url: () => 'https://example.com/final',
      evaluate: async () => '',
    }
    const fake = fakeManager(page)
    const result = await fetchPageTitle(
      fake.manager as never,
      'https://example.com',
    )
    expect(result).toEqual({
      title: '示例页面',
      finalUrl: 'https://example.com/final',
      originalUrl: 'https://example.com/',
    })
    expect(visits[0]).toMatchObject({
      url: 'https://example.com/',
      options: { waitUntil: 'domcontentloaded' },
    })
    expect(fake.released()).toContain('page-title-')
  })

  it('falls back to og:title or h1 and rejects non-http URLs', async () => {
    const page = {
      goto: async () => undefined,
      waitForLoadState: async () => undefined,
      waitForTimeout: async () => undefined,
      title: async () => '',
      url: () => 'https://example.com/',
      evaluate: async () => '页面标题',
    }
    const fake = fakeManager(page)
    const result = await fetchPageTitle(
      fake.manager as never,
      'https://example.com/',
    )
    expect(result.title).toBe('页面标题')
    await expect(
      fetchPageTitle(fake.manager as never, 'file:///tmp/a.html'),
    ).rejects.toThrow(/http/)
  })
})
