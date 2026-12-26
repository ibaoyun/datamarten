import { describe, expect, it } from 'vitest'
import type { Browser } from 'playwright'
import type { NodeExecutorContext } from '@datamarten/core'
import {
  BrowserSessionManager,
  PlaywrightActionExecutor,
} from '../src/index.ts'

function context(input: Record<string, unknown>): NodeExecutorContext {
  return {
    input,
    properties: {},
    signal: new AbortController().signal,
    node: { id: 'node', typeKey: 'test', version: 1 },
    runContext: {
      runId: 'run-3',
      taskId: 'task-3',
      workflowId: 'workflow-3',
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {},
      variables: {},
    },
  } as unknown as NodeExecutorContext
}

function setup(): {
  manager: BrowserSessionManager
  page: Record<string, unknown>
  handlers: Map<string, (value: never) => void>
  contexts: unknown[]
} {
  const handlers = new Map<string, (value: never) => void>()
  const pages: unknown[] = []
  const page: Record<string, unknown> = {
    url: () => 'https://example.com/',
    title: async () => 'Example',
    evaluate: async () => 'stored-value',
    waitForTimeout: async () => undefined,
    viewportSize: () => ({ width: 1280, height: 720 }),
  }
  pages.push(page)
  const contextObject = {
    pages: () => pages,
    newPage: async () => page,
    close: async () => undefined,
    cookies: async () => [{ name: 'sid', value: '1' }],
    addCookies: async () => undefined,
    clearCookies: async () => undefined,
    storageState: async () => ({ cookies: [], origins: [] }),
    on: (event: string, handler: (value: never) => void) => {
      handlers.set(event, handler)
    },
    off: (event: string) => handlers.delete(event),
    route: async () => undefined,
    unroute: async () => undefined,
    unrouteAll: async () => undefined,
  }
  const browser = {
    isConnected: () => true,
    version: () => '1.0.0',
    close: async () => undefined,
    newContext: async () => contextObject,
  } as unknown as Browser
  const manager = new BrowserSessionManager({
    provider: { resolve: async () => ({ browser, kind: 'chrome' }) },
  })
  return { manager, page, handlers, contexts: [contextObject] }
}

describe('playwright state executors', () => {
  it('starts and stops tracing with a temp default path', async () => {
    const { manager, contexts } = setup()
    const starts: Array<Record<string, unknown>> = []
    const stops: Array<Record<string, unknown>> = []
    ;(contexts[0] as Record<string, unknown>).tracing = {
      start: async (options: Record<string, unknown>) => {
        starts.push(options)
      },
      stop: async (options: Record<string, unknown>) => {
        stops.push(options)
      },
    }
    const tracing = new PlaywrightActionExecutor('tracing', { manager })
    const started = (await tracing.execute(
      context({ operation: 'start' }),
    )) as Record<string, unknown>
    expect(started).toMatchObject({ ok: true, tracing: true })
    expect(starts[0]).toMatchObject({ screenshots: true, snapshots: true })
    const stopped = (await tracing.execute(
      context({ operation: 'stop' }),
    )) as Record<string, unknown>
    expect(String(stopped.outputFile)).toMatch(
      /datamarten-traces[\\/]trace-run-3-node\.zip$/,
    )
    expect(stops[0]?.path).toBe(stopped.outputFile)
    await manager.closeAll()
  })

  it('accepts and dismisses browser dialogs', async () => {
    const { manager, page } = setup()
    let acceptedText: string | undefined
    let dismissed = false
    page.waitForEvent = async (event: string) => {
      expect(event).toBe('dialog')
      return {
        message: () => 'confirm?',
        type: () => 'prompt',
        accept: async (text?: string) => {
          acceptedText = text
        },
        dismiss: async () => {
          dismissed = true
        },
      }
    }
    const dialog = new PlaywrightActionExecutor('dialog', { manager })
    const accepted = (await dialog.execute(
      context({ operation: 'accept', promptText: 'hello' }),
    )) as Record<string, unknown>
    expect(accepted).toMatchObject({
      ok: true,
      action: 'dialog',
      message: 'confirm?',
      dialogType: 'prompt',
      accepted: true,
    })
    expect(acceptedText).toBe('hello')
    const dismissedResult = (await dialog.execute(
      context({ operation: 'dismiss' }),
    )) as Record<string, unknown>
    expect(dismissedResult).toMatchObject({ accepted: false })
    expect(dismissed).toBe(true)
    await manager.closeAll()
  })

  it('captures full-page and element screenshots with default temp path', async () => {
    const { manager, page } = setup()
    const pageShots: Array<Record<string, unknown>> = []
    const locatorShots: Array<Record<string, unknown>> = []
    page.screenshot = async (options: Record<string, unknown>) => {
      pageShots.push(options)
    }
    page.locator = (selector: string) => ({
      screenshot: async (options: Record<string, unknown>) => {
        locatorShots.push({ selector, ...options })
      },
    })
    const screenshot = new PlaywrightActionExecutor('screenshot', { manager })
    const full = (await screenshot.execute(context({}))) as Record<
      string,
      unknown
    >
    expect(String(full.outputFile)).toMatch(
      /datamarten-screenshots[\\/][0-9a-f-]+\.png$/i,
    )
    expect(pageShots[0]).toMatchObject({ fullPage: true })
    const element = (await screenshot.execute(
      context({ target: '#main', filename: 'home' }),
    )) as Record<string, unknown>
    expect(String(element.outputFile)).toMatch(
      /datamarten-screenshots[\\/]home\.png$/,
    )
    expect(locatorShots[0]).toMatchObject({ selector: '#main' })
    await manager.closeAll()
  })

  it('exports PDFs with default temp path and GUID filename', async () => {
    const { manager, page } = setup()
    const calls: Array<Record<string, unknown>> = []
    page.pdf = async (options: Record<string, unknown>) => {
      calls.push(options)
    }
    const pdf = new PlaywrightActionExecutor('pdf', { manager })
    const generated = (await pdf.execute(
      context({ format: 'A4' }),
    )) as Record<string, unknown>
    expect(String(generated.outputFile)).toMatch(
      /datamarten-pdfs[\\/][0-9a-f-]+\.pdf$/i,
    )
    expect(calls[0]).toMatchObject({ printBackground: true, format: 'A4' })
    const custom = (await pdf.execute(
      context({ filename: 'report', format: 'Letter' }),
    )) as Record<string, unknown>
    expect(String(custom.outputFile)).toMatch(
      /datamarten-pdfs[\\/]report\.pdf$/,
    )
    expect(calls[1]).toMatchObject({ printBackground: true, format: 'Letter' })
    await manager.closeAll()
  })

  it('captures AI aria snapshots with depth and target', async () => {
    const { manager, page } = setup()
    const pageCalls: Array<Record<string, unknown>> = []
    const locatorCalls: Array<Record<string, unknown>> = []
    page.ariaSnapshot = async (options: Record<string, unknown>) => {
      pageCalls.push(options)
      return '- button "Go" [ref=e1]'
    }
    page.locator = (selector: string) => ({
      ariaSnapshot: async (options: Record<string, unknown>) => {
        locatorCalls.push({ selector, ...options })
        return '- main [ref=e2]'
      },
    })
    const snapshot = new PlaywrightActionExecutor('snapshot', { manager })
    const full = (await snapshot.execute(
      context({ depth: 4 }),
    )) as Record<string, unknown>
    expect(full.snapshot).toContain('ref=e1')
    expect(pageCalls[0]).toMatchObject({ mode: 'ai', depth: 4 })
    const scoped = (await snapshot.execute(
      context({ target: '#main' }),
    )) as Record<string, unknown>
    expect(scoped.snapshot).toContain('ref=e2')
    expect(locatorCalls[0]).toMatchObject({ selector: '#main', mode: 'ai' })
    await manager.closeAll()
  })

  it('focuses a selector-matched element', async () => {
    const { manager, page } = setup()
    const calls: Array<Record<string, unknown>> = []
    page.locator = (selector: string) => {
      const locator = {
        selector,
        focus: async (options: Record<string, unknown>) => {
          calls.push({ selector, ...options })
        },
      }
      return locator
    }
    const focus = new PlaywrightActionExecutor('focus', { manager })
    const result = (await focus.execute(
      context({ selector: '#search', timeoutMs: 2000 }),
    )) as Record<string, unknown>
    expect(result).toMatchObject({
      ok: true,
      action: 'focus',
      url: 'https://example.com/',
      title: 'Example',
    })
    expect(calls[0]).toEqual({ selector: '#search', timeout: 2000 })
    await manager.closeAll()
  })

  it('waits for a selector and rejects an empty selector', async () => {
    const { manager, page } = setup()
    const calls: Array<Record<string, unknown>> = []
    page.locator = () => ({
      waitFor: async (options: Record<string, unknown>) => {
        calls.push(options)
      },
    })
    const wait = new PlaywrightActionExecutor('wait', { manager })
    const result = (await wait.execute(
      context({ selector: '#app', state: 'visible' }),
    )) as Record<string, unknown>
    expect(result).toMatchObject({
      ok: true,
      selector: '#app',
      state: 'visible',
    })
    expect(calls[0]).toMatchObject({ state: 'visible' })
    const xpathResult = (await wait.execute(
      context({ selector: '//button[@id="ok"]', state: 'attached' }),
    )) as Record<string, unknown>
    expect(xpathResult.selector).toBe('xpath=//button[@id="ok"]')
    await expect(wait.execute(context({}))).rejects.toThrow('selector')
  })

  it('reports page info when the node has no inputs', async () => {
    const { manager } = setup()
    const executor = new PlaywrightActionExecutor('get_page_info', { manager })
    const result = (await executor.execute(
      context(undefined as unknown as Record<string, unknown>),
    )) as Record<string, unknown>
    expect(result).toMatchObject({
      ok: true,
      action: 'get_page_info',
      url: 'https://example.com/',
      title: 'Example',
      viewport: { width: 1280, height: 720 },
    })
  })

  it('lists session pages and reads web storage', async () => {
    const { manager, page } = setup()
    const session = new PlaywrightActionExecutor('session', { manager })
    const storage = new PlaywrightActionExecutor('storage_data', { manager })
    const sessionResult = (await session.execute(
      context({ operation: 'info' }),
    )) as Record<string, unknown>
    expect(sessionResult).toMatchObject({
      ok: true,
      pages: ['https://example.com/'],
    })

    const storageResult = (await storage.execute(
      context({ operation: 'get', key: 'token' }),
    )) as Record<string, unknown>
    expect(storageResult).toMatchObject({ ok: true, value: 'stored-value' })
    expect(page.evaluate).toBeTypeOf('function')
    await manager.closeAll()
  })

  it('sets cookies and captures network events', async () => {
    const { manager, handlers } = setup()
    const cookie = new PlaywrightActionExecutor('cookie', { manager })
    const network = new PlaywrightActionExecutor('network', { manager })
    const cookieResult = (await cookie.execute(
      context({
        operation: 'set',
        cookies: [{ name: 'sid', value: '1', url: 'https://example.com' }],
      }),
    )) as Record<string, unknown>
    expect(cookieResult).toMatchObject({
      ok: true,
      cookies: [],
      cookieCount: 1,
    })
    const getResult = (await cookie.execute(
      context({ operation: 'get' }),
    )) as Record<string, unknown>
    expect(getResult.cookies).toEqual([{ name: 'sid', value: '1' }])
    expect(getResult.cookieCount).toBe(1)
    const deleteResult = (await cookie.execute(
      context({ operation: 'delete', name: 'sid' }),
    )) as Record<string, unknown>
    expect(deleteResult).toMatchObject({ cookies: [], cookieCount: 0 })

    await network.execute(context({ operation: 'start' }))
    handlers.get('request')?.({
      method: () => 'GET',
      url: () => 'https://example.com/api',
      resourceType: () => 'fetch',
    } as never)
    const stop = (await network.execute(
      context({ operation: 'stop' }),
    )) as Record<string, unknown>
    expect(stop.requests).toHaveLength(1)
    await manager.closeAll()
  })
})
