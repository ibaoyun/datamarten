import { describe, expect, it } from 'vitest'
import type { Browser } from 'playwright'
import type { NodeExecutorContext } from '@datamarten/core'
import {
  BrowserSessionManager,
  PlaywrightActionExecutor,
} from '../src/index.ts'

function context(
  input: Record<string, unknown>,
  runId = 'run-1',
  workflowId = 'workflow-1',
): NodeExecutorContext {
  return {
    input,
    properties: {},
    signal: new AbortController().signal,
    node: { id: 'node', typeKey: 'test', version: 1 },
    runContext: {
      runId,
      taskId: 'task-1',
      workflowId,
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {},
      variables: {},
    },
  } as unknown as NodeExecutorContext
}

function fakeManager(calls: string[]): BrowserSessionManager {
  const page = {
    url: () => 'https://example.com/',
    title: async () => 'Example',
    goto: async (url: string) => {
      calls.push(`goto:${url}`)
      return null
    },
    locator: (selector: string) => ({
      click: async () => {
        calls.push(`click:${selector}`)
      },
      fill: async (value: string) => {
        calls.push(`fill:${selector}:${value}`)
      },
      waitFor: async () => {
        calls.push(`wait:${selector}`)
      },
    }),
    evaluate: async () => 'test-agent',
  }
  const browser = {
    isConnected: () => true,
    version: () => '1.0.0',
    close: async () => undefined,
    newContext: async () => ({
      newPage: async () => page,
      close: async () => undefined,
    }),
  } as unknown as Browser
  return new BrowserSessionManager({
    provider: { resolve: async () => ({ browser, kind: 'chrome' }) },
  })
}

describe('playwright action executor', () => {
  it('opens pages and reuses the run session', async () => {
    const calls: string[] = []
    const manager = fakeManager(calls)
    const open = new PlaywrightActionExecutor('open', { manager })
    const click = new PlaywrightActionExecutor('click', { manager })
    const first = (await open.execute(
      context({ url: 'https://example.com' }),
    )) as Record<string, unknown>
    const second = (await click.execute(
      context({ selector: '#submit' }),
    )) as Record<string, unknown>
    expect(first).toMatchObject({
      ok: true,
      action: 'open',
      title: 'Example',
    })
    expect(second.ok).toBe(true)
    expect(calls).toEqual([
      'goto:https://example.com',
      'click:#submit',
    ])
    await manager.closeAll()
  })

  it('reuses one browser session across toolbar runs of the same task', async () => {
    const calls: string[] = []
    const manager = fakeManager(calls)
    const open = new PlaywrightActionExecutor('open', { manager })
    const click = new PlaywrightActionExecutor('click', { manager })
    await open.execute(context({ url: 'https://example.com' }, 'run-1'))
    const first = manager.get('task-1')
    expect(first).toBeDefined()
    await click.execute(context({ selector: '#submit' }, 'run-2'))
    expect(manager.get('task-1')).toBe(first)
    expect(manager.get('task-1/run-2')).toBeUndefined()
    await manager.closeAll()
  })

  it('isolates nested workflow pages while sharing the browser context', async () => {
    const calls: string[] = []
    const pages = [0, 1].map((index) => ({
      isClosed: () => false,
      url: () => `https://page-${index + 1}.example/`,
      title: async () => `Page ${index + 1}`,
      goto: async (url: string) => {
        calls.push(`goto:${index + 1}:${url}`)
        return null
      },
      locator: (selector: string) => ({
        count: async () =>
          index === 0 && selector === '#pagination' ? 1 : 0,
        innerHTML: async () => `<div>page-${index + 1}</div>`,
      }),
      evaluate: async () => 'test-agent',
    }))
    let nextPage = 0
    const browserContext = {
      newPage: async () => {
        const page = pages[nextPage]
        nextPage += 1
        return page
      },
      pages: () => pages.slice(0, nextPage),
      close: async () => undefined,
    }
    const manager = new BrowserSessionManager({
      provider: {
        resolve: async () => ({
          browser: {
            isConnected: () => true,
            version: () => '1.0.0',
            close: async () => undefined,
            newContext: async () => browserContext,
          } as unknown as Browser,
          kind: 'chrome',
        }),
      },
    })
    const open = new PlaywrightActionExecutor('open', { manager })
    const getHtml = new PlaywrightActionExecutor('get_element_html', {
      manager,
    })
    await open.execute(
      context({ url: 'https://parent.example/list' }, 'parent-run', 'parent-wf'),
    )
    await open.execute(
      context({ url: 'https://child.example/detail' }, 'child-run', 'child-wf'),
    )
    const result = (await getHtml.execute(
      context(
        {
          selector: ['#pagination ul.m-pagination-page', '#pagination'],
          includeIframes: false,
        },
        'parent-run',
        'parent-wf',
      ),
    )) as { html: string }
    expect(result.html).toBe('<div>page-1</div>')
    expect(calls).toEqual([
      'goto:1:https://parent.example/list',
      'goto:2:https://child.example/detail',
    ])
    expect(manager.get('task-1')?.context.pages()).toHaveLength(2)
    await manager.closeAll()
  })

  it('reuses the shared page when useIndependentTab is disabled', async () => {
    const calls: string[] = []
    const pages = [0, 1].map((index) => ({
      isClosed: () => false,
      url: () => `https://page-${index + 1}.example/`,
      title: async () => `Page ${index + 1}`,
      goto: async (url: string) => {
        calls.push(`goto:${index + 1}:${url}`)
        return null
      },
      locator: () => ({ count: async () => 0 }),
    }))
    let nextPage = 0
    const browserContext = {
      newPage: async () => pages[nextPage++]!,
      pages: () => pages.slice(0, nextPage),
      close: async () => undefined,
    }
    const manager = new BrowserSessionManager({
      provider: {
        resolve: async () => ({
          browser: {
            isConnected: () => true,
            version: () => '1.0.0',
            close: async () => undefined,
            newContext: async () => browserContext,
          } as unknown as Browser,
          kind: 'chrome',
        }),
      },
    })
    const open = new PlaywrightActionExecutor('open', { manager })
    await open.execute(
      context({ url: 'https://parent.example/list' }, 'p', 'parent-wf'),
    )
    await open.execute(
      context(
        { url: 'https://child.example/detail', useIndependentTab: false },
        'c',
        'child-wf',
      ),
    )
    expect(calls).toEqual([
      'goto:1:https://parent.example/list',
      'goto:1:https://child.example/detail',
    ])
    expect(manager.get('task-1')?.context.pages()).toHaveLength(1)
    await manager.closeAll()
  })

  it('closes only the current workflow tab without closing the browser', async () => {
    const calls: string[] = []
    const pages = [0, 1].map((index) => {
      let closed = false
      return {
        isClosed: () => closed,
        url: () => `https://page-${index + 1}.example/`,
        title: async () => `Page ${index + 1}`,
        goto: async (url: string) => {
          calls.push(`goto:${index + 1}:${url}`)
          return null
        },
        locator: (selector: string) => ({
          count: async () =>
            index === 0 && selector === '#pagination' ? 1 : 0,
          innerHTML: async () => `<div>page-${index + 1}</div>`,
        }),
        close: async () => {
          closed = true
        },
      }
    })
    let nextPage = 0
    const browserContext = {
      newPage: async () => pages[nextPage++]!,
      pages: () => pages.slice(0, nextPage).filter((page) => !page.isClosed()),
      close: async () => undefined,
    }
    const manager = new BrowserSessionManager({
      provider: {
        resolve: async () => ({
          browser: {
            isConnected: () => true,
            version: () => '1.0.0',
            close: async () => undefined,
            newContext: async () => browserContext,
          } as unknown as Browser,
          kind: 'chrome',
        }),
      },
    })
    const open = new PlaywrightActionExecutor('open', { manager })
    const getHtml = new PlaywrightActionExecutor('get_element_html', {
      manager,
    })
    const closeTab = new PlaywrightActionExecutor('close_tab', { manager })
    await open.execute(
      context({ url: 'https://parent.example/list' }, 'p', 'parent-wf'),
    )
    await open.execute(
      context({ url: 'https://child.example/detail' }, 'c', 'child-wf'),
    )
    const closed = (await closeTab.execute(
      context({}, 'c', 'child-wf'),
    )) as {
      ok: boolean
      action: string
      closed: boolean
      pageCount: number
      pages: string[]
    }
    expect(closed).toMatchObject({
      ok: true,
      action: 'close_tab',
      closed: true,
      pageCount: 1,
      pages: ['https://page-1.example/'],
    })
    const parentHtml = (await getHtml.execute(
      context({ selector: '#pagination', includeIframes: false }, 'p', 'parent-wf'),
    )) as { html: string }
    expect(parentHtml.html).toBe('<div>page-1</div>')
    // A second close in the same workflow does not fall back to the parent tab.
    const again = (await closeTab.execute(
      context({}, 'c', 'child-wf'),
    )) as { closed: boolean; pageCount: number }
    expect(again).toMatchObject({ closed: false, pageCount: 1 })
    expect(manager.get('task-1')?.context.pages()).toHaveLength(1)
    await manager.closeAll()
  })

  it('throws when an action fails so the node enters failed state', async () => {
    const manager = fakeManager([])
    const fill = new PlaywrightActionExecutor('fill', { manager })
    const page = await manager.acquire('task-1/run-1')
    page.page.locator = (() => {
      throw new Error('locator failed')
    }) as never
    await expect(
      fill.execute(context({ selector: '#input', value: 'x' })),
    ).rejects.toThrow('locator failed')
    await manager.closeAll()
  })

  it('includes iframe document content in get_element_html output', async () => {
    const manager = fakeManager([])
    const session = await manager.acquire('task-1/run-1')
    const iframeOuter =
      '<iframe id="frame" src="https://example.com/frame"></iframe>'
    const rootInner = `<p>before</p>${iframeOuter}<p>after</p>`
    const rootElement = {
      tagName: 'DIV',
      outerHTML: `<div id="root">${rootInner}</div>`,
      getAttribute: () => null,
    }
    const iframeElement = {
      tagName: 'IFRAME',
      outerHTML: iframeOuter,
      getAttribute: (name: string) =>
        name === 'src'
          ? 'https://example.com/frame'
          : name === 'name'
            ? 'frameName'
            : name === 'title'
              ? 'Frame Title'
              : null,
    }
    const frame = {
      url: () => 'https://example.com/frame',
      waitForLoadState: async () => undefined,
      evaluate: async () => '<p>iframe body</p>',
      locator: () => ({ count: async () => 0 }),
    }
    const iframeLocator = {
      evaluate: async (fn: (element: unknown) => unknown) => fn(iframeElement),
      elementHandle: async () => ({ contentFrame: async () => frame }),
    }
    const rootLocator = {
      count: async () => 1,
      evaluate: async (fn: (element: unknown) => unknown) => fn(rootElement),
      innerHTML: async () => rootInner,
      locator: (selector: string) => {
        if (selector !== 'iframe') throw new Error(`unexpected: ${selector}`)
        return {
          count: async () => 1,
          nth: () => iframeLocator,
        }
      },
    }
    session.page.locator = (() => rootLocator) as never

    const executor = new PlaywrightActionExecutor('get_element_html', {
      manager,
    })
    const result = (await executor.execute(
      context({ selector: '#root' }),
    )) as {
      html: string
      iframes: Array<Record<string, unknown>>
    }
    expect(result.html).toContain(iframeOuter)
    expect(result.html).toContain(
      '<div data-datamarten-iframe-content="true" data-datamarten-iframe-src="https://example.com/frame">\n<p>iframe body</p>\n</div>',
    )
    expect(result.iframes).toEqual([
      {
        index: 0,
        src: 'https://example.com/frame',
        name: 'frameName',
        title: 'Frame Title',
        url: 'https://example.com/frame',
        html: '<p>iframe body</p>',
      },
    ])

    const disabled = (await executor.execute(
      context({ selector: '#root', includeIframes: false }),
    )) as { html: string; iframes: unknown[] }
    expect(disabled.html).toBe(rootInner)
    expect(disabled.iframes).toEqual([])
    await manager.closeAll()
  })

  it('reads whole page HTML when get_element_html selector is empty', async () => {
    const manager = fakeManager([])
    const session = await manager.acquire('task-1/run-1')
    const pageHtml =
      '<html><head><title>Example</title></head><body><p>whole page</p></body></html>'
    const htmlElement = {
      tagName: 'HTML',
      outerHTML: pageHtml,
      getAttribute: () => null,
    }
    const htmlLocator = {
      count: async () => 1,
      evaluate: async (fn: (element: unknown) => unknown) => fn(htmlElement),
      innerHTML: async () =>
        '<head><title>Example</title></head><body><p>whole page</p></body>',
      locator: () => ({ count: async () => 0 }),
    }
    const calls: string[] = []
    session.page.locator = ((selector: string) => {
      calls.push(selector)
      return selector === 'html' ? htmlLocator : { count: async () => 0 }
    }) as never

    const executor = new PlaywrightActionExecutor('get_element_html', {
      manager,
    })
    const result = (await executor.execute(
      context({ outer: true, includeIframes: false }),
    )) as { html: string }
    expect(result.html).toBe(pageHtml)
    expect(calls).toEqual(['html'])
    await manager.closeAll()
  })

  it('uses the first existing selector and ignores later selectors', async () => {
    const manager = fakeManager([])
    const session = await manager.acquire('task-1/run-1')
    const calls: string[] = []
    const locators: Record<string, Record<string, unknown>> = {
      '#missing': { count: async () => 0 },
      '#empty': { count: async () => 1, innerHTML: async () => '' },
      '#found': { count: async () => 1, innerHTML: async () => '<div>found</div>' },
      '#later': { count: async () => 1, innerHTML: async () => '<div>later</div>' },
    }
    session.page.locator = ((selector: string) => {
      calls.push(selector)
      return locators[selector] ?? { count: async () => 0 }
    }) as never
    const executor = new PlaywrightActionExecutor('get_element_html', {
      manager,
    })
    const result = (await executor.execute(
      context({
        selector: ['#missing', '#found', '#later'],
        includeIframes: false,
      }),
    )) as { html: string }
    expect(result.html).toBe('<div>found</div>')
    expect(calls).toEqual(['#missing', '#found'])

    calls.length = 0
    const emptyFirst = (await executor.execute(
      context({
        selector: ['#empty', '#found'],
        includeIframes: false,
      }),
    )) as { html: string }
    expect(emptyFirst.html).toBe('')
    expect(calls).toEqual(['#empty'])

    calls.length = 0
    const lines = (await executor.execute(
      context({
        selector: '#found\n#later',
        includeIframes: false,
      }),
    )) as { html: string }
    expect(lines.html).toBe('<div>found</div>')
    expect(calls).toEqual(['#found'])
    await manager.closeAll()
  })

  it('uses runtime visibility when a non-open action creates a session', async () => {
    const launchHeadless: boolean[] = []
    const page = {
      url: () => 'https://example.com/',
      title: async () => 'Example',
      locator: () => ({
        count: async () => 1,
        click: async () => undefined,
      }),
    }
    const browser = {
      isConnected: () => true,
      close: async () => undefined,
      newContext: async () => ({
        newPage: async () => page,
        close: async () => undefined,
      }),
    } as unknown as Browser
    const manager = new BrowserSessionManager({
      provider: {
        resolve: async (config) => {
          launchHeadless.push(config.headless)
          return { browser, kind: 'chrome' }
        },
      },
    })
    const click = new PlaywrightActionExecutor('click', { manager })
    const ctx = context({ selector: ['#target'] })
    ctx.runContext.variables.__pw_show_browser_window = true
    await click.execute(ctx)
    expect(launchHeadless).toEqual([false])
    await manager.closeAll()
  })

  it('resolves selectors across iframe frames in selector priority order', async () => {
    const manager = fakeManager([])
    const session = await manager.acquire('task-1/run-1')
    const calls: string[] = []
    const clicked: string[] = []
    const mainLocator = (selector: string) => ({
      count: async () => {
        calls.push(`main:${selector}`)
        return selector === '.pdfcont' ? 1 : 0
      },
      innerHTML: async () => '<div>main</div>',
      click: async () => {
        clicked.push(`main:${selector}`)
      },
    })
    const childLocator = (selector: string) => ({
      count: async () => {
        calls.push(`frame:${selector}`)
        return selector === '#viewerContainer' ? 1 : 0
      },
      innerHTML: async () => '<div id="viewerContainer">pdf</div>',
      click: async () => {
        clicked.push(`frame:${selector}`)
      },
    })
    const mainFrame = { locator: mainLocator }
    const childFrame = { locator: childLocator }
    session.page.frames = (() => [mainFrame, childFrame]) as never
    session.page.mainFrame = (() => mainFrame) as never

    const htmlExecutor = new PlaywrightActionExecutor('get_element_html', {
      manager,
    })
    const result = (await htmlExecutor.execute(
      context({
        selector: ['#viewerContainer', '.pdfcont'],
        includeIframes: false,
      }),
    )) as { html: string }
    expect(result.html).toBe('<div id="viewerContainer">pdf</div>')
    expect(calls).toEqual([
      'main:#viewerContainer',
      'frame:#viewerContainer',
    ])

    calls.length = 0
    clicked.length = 0
    const clickExecutor = new PlaywrightActionExecutor('click', { manager })
    await clickExecutor.execute(
      context({
        selector: ['#viewerContainer', '.pdfcont'],
      }),
    )
    expect(clicked).toEqual(['frame:#viewerContainer'])
    expect(calls).toEqual([
      'main:#viewerContainer',
      'frame:#viewerContainer',
    ])
    await manager.closeAll()
  })

  it('applies first-existing selector selection to actions and waits', async () => {
    const manager = fakeManager([])
    const session = await manager.acquire('task-1/run-1')
    const clicked: string[] = []
    session.page.locator = ((selector: string) => ({
      count: async () => (selector === '#second' ? 1 : 0),
      click: async () => {
        clicked.push(selector)
      },
      waitFor: async () => {
        clicked.push(`wait:${selector}`)
      },
    })) as never
    const click = new PlaywrightActionExecutor('click', { manager })
    await click.execute(
      context({ selector: ['#missing', '#second', '#third'] }),
    )
    expect(clicked).toEqual(['#second'])

    clicked.length = 0
    session.page.locator = ((selector: string) => ({
      count: async () => (selector === '#ready' ? 1 : 0),
      waitFor: async (options: unknown) => {
        clicked.push(`wait:${selector}:${String((options as { state?: string }).state)}`)
      },
    })) as never
    const wait = new PlaywrightActionExecutor('wait', { manager })
    const waitResult = (await wait.execute(
      context({
        selector: ['#not-yet', '#ready', '#later'],
        state: 'visible',
        timeoutMs: 1000,
      }),
    )) as { selector: string; state: string }
    expect(waitResult.selector).toBe('#ready')
    expect(waitResult.state).toBe('visible')
    expect(clicked).toEqual(['wait:#ready:visible'])
    await manager.closeAll()
  })
})
