import { randomUUID } from 'node:crypto'
import type { BrowserSessionManager } from './browser/browser_session_manager.ts'

export interface PageTitleResult {
  title: string
  finalUrl: string
  originalUrl: string
}

/** Open a URL in a temporary headless Playwright context and read its title. */
export async function fetchPageTitle(
  manager: BrowserSessionManager,
  rawUrl: string,
): Promise<PageTitleResult> {
  const input = rawUrl.trim()
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new Error(`无效的目标地址：${rawUrl}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('目标地址必须以 http:// 或 https:// 开头')
  }
  const key = `page-title-${randomUUID()}`
  const session = await manager.acquire(key, { headless: true })
  try {
    const page = session.page
    await page.goto(url.toString(), {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    })
    await page
      .waitForLoadState?.('load', { timeout: 3_000 })
      .catch(() => undefined)
    await page.waitForTimeout?.(300)
    let title = (await page.title().catch(() => '')).trim()
    if (title.length === 0) {
      title = (
        await page
          .evaluate(() => {
            const doc = globalThis.document as {
              querySelector(selector: string): {
                getAttribute(name: string): string | null
                textContent?: string | null
              } | null
            }
            const meta = doc.querySelector('meta[property="og:title"]')
            const metaTitle = meta?.getAttribute('content')?.trim() ?? ''
            if (metaTitle.length > 0) return metaTitle
            const h1 = doc.querySelector('h1')?.textContent?.trim() ?? ''
            return h1
          })
          .catch(() => '')
      ).trim()
    }
    return {
      title: title.slice(0, 200),
      finalUrl: page.url(),
      originalUrl: url.toString(),
    }
  } finally {
    await manager.release(key).catch(() => undefined)
  }
}
