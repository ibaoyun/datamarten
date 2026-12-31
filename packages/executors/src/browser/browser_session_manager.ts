/** Per-run Playwright browser/context/page lifecycle. */

import {
  chromium,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from 'playwright'
import {
  BrowserResolver,
  launchPersistentBrowser,
  type BrowserKind,
  type BrowserLaunchConfig,
  type BrowserName,
  type BrowserProvider,
} from './browser_resolver.ts'

export interface BrowserSession {
  key: string
  browser: Browser
  context: BrowserContext
  page: Page
  kind: BrowserKind
  /** Effective headless mode used to launch this session. */
  headless?: boolean
  /** Persistent profile directory used by this session, when any. */
  userDataDir?: string
  /** Attached sessions disconnect instead of closing the user's context. */
  attached?: boolean
  /** Persistent-context session; closing the context closes the browser. */
  persistent?: boolean
  /** Per-workflow page tabs inside the shared task browser context. */
  workflowPages?: Map<string, Page>
  /** Base page shared when an open node disables independent tabs. */
  sharedPage?: Page
}

export interface BrowserSessionOptions {
  headless?: boolean
  browserName?: BrowserName
  channel?: BrowserLaunchConfig['channel']
  executablePath?: string
  args?: string[]
  proxy?: BrowserLaunchConfig['proxy']
  userDataDir?: string
  viewport?: { width: number; height: number }
  ignoreHTTPSErrors?: boolean
  storageState?: BrowserContextOptions['storageState']
  locale?: string
  userAgent?: string
  permissions?: string[]
  serviceWorkers?: 'allow' | 'block'
  actionTimeoutMs?: number
  navigationTimeoutMs?: number
  recordVideo?: BrowserContextOptions['recordVideo']
  initScripts?: string[]
}

export interface BrowserSessionManagerOptions extends BrowserSessionOptions {
  provider?: BrowserProvider
}

export class BrowserSessionManager {
  private readonly provider: BrowserProvider
  private readonly defaults: BrowserSessionOptions
  private resolved:
    | { browser: Browser; kind: BrowserKind; headless: boolean }
    | undefined
  private readonly sessions = new Map<string, BrowserSession>()
  private readonly pending = new Map<string, Promise<BrowserSession>>()

  constructor(options: BrowserSessionManagerOptions = {}) {
    this.provider = options.provider ?? new BrowserResolver()
    const { provider: _provider, ...defaults } = options
    this.defaults = defaults
  }

  async acquire(
    key: string,
    options: BrowserSessionOptions = {},
  ): Promise<BrowserSession> {
    const existing = this.sessions.get(key)
    if (existing !== undefined) {
      if (
        this.isAlive(existing) &&
        this.matchesRequestedOptions(existing, options)
      ) {
        return existing
      }
      await this.release(key)
    }
    const pending = this.pending.get(key)
    if (pending !== undefined) return pending
    const promise = this.open(key, options).finally(() => {
      this.pending.delete(key)
    })
    this.pending.set(key, promise)
    return promise
  }

  private isAlive(session: BrowserSession): boolean {
    try {
      if (
        typeof session.browser.isConnected === 'function' &&
        !session.browser.isConnected()
      ) {
        return false
      }
      if (
        typeof session.page.isClosed === 'function' &&
        session.page.isClosed()
      ) {
        if (typeof session.context.pages === 'function') {
          const pages = session.context.pages()
          const live = pages.find(
            (page) => !(typeof page.isClosed === 'function' && page.isClosed()),
          )
          if (live !== undefined) {
            session.page = live
            return true
          }
          // The intentional close_tab action can leave an empty context; keep
          // it alive so the next action can create a fresh tab.
          return true
        }
        return false
      }
      return true
    } catch {
      return false
    }
  }

  private matchesRequestedOptions(
    session: BrowserSession,
    options: BrowserSessionOptions,
  ): boolean {
    if (session.attached === true) return true
    if (options.headless !== undefined && session.headless !== options.headless) {
      return false
    }
    if (
      options.userDataDir !== undefined &&
      session.userDataDir !== options.userDataDir
    ) {
      return false
    }
    return true
  }

  get(key: string): BrowserSession | undefined {
    return this.sessions.get(key)
  }

  async newPage(key: string): Promise<Page> {
    const session = this.sessions.get(key)
    if (session === undefined) throw new Error(`no browser session "${key}"`)
    const page = await session.context.newPage()
    session.page = page
    return page
  }

  pages(key: string): Page[] {
    return this.sessions.get(key)?.context.pages() ?? []
  }

  activatePage(key: string, index: number): Page {
    const session = this.sessions.get(key)
    if (session === undefined) throw new Error(`no browser session "${key}"`)
    const page = session.context.pages()[index]
    if (page === undefined) throw new Error(`no page at index ${index}`)
    session.page = page
    return page
  }

  async reset(
    key: string,
    options: BrowserSessionOptions = {},
  ): Promise<BrowserSession> {
    await this.release(key)
    return this.acquire(key, options)
  }

  async attachOverCDP(key: string, endpoint: string): Promise<BrowserSession> {
    await this.release(key)
    const browser = await chromium.connectOverCDP(endpoint)
    const context = browser.contexts()[0] ?? (await browser.newContext())
    const page = context.pages()[0] ?? (await context.newPage())
    const session: BrowserSession = {
      key,
      browser,
      context,
      page,
      sharedPage: page,
      kind: 'attached',
      attached: true,
    }
    this.sessions.set(key, session)
    return session
  }

  async release(key: string): Promise<void> {
    const session = this.sessions.get(key)
    if (session === undefined) return
    this.sessions.delete(key)
    if (session.attached === true) {
      await session.browser.close().catch(() => undefined)
    } else {
      await session.context.close().catch(() => undefined)
    }
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((key) => this.release(key)))
    const browser = this.resolved?.browser
    this.resolved = undefined
    await browser?.close().catch(() => undefined)
  }

  private async open(
    key: string,
    options: BrowserSessionOptions,
  ): Promise<BrowserSession> {
    const pick = <K extends keyof BrowserSessionOptions>(key: K) =>
      options[key] ?? this.defaults[key]
    const browserName = pick('browserName')
    const channel = pick('channel')
    const executablePath = pick('executablePath')
    const args = pick('args')
    const proxy = pick('proxy')
    const userDataDir = pick('userDataDir')
    const launchConfig: BrowserLaunchConfig = {
      headless: pick('headless') ?? true,
      ...(browserName !== undefined ? { browserName } : {}),
      ...(channel !== undefined ? { channel } : {}),
      ...(executablePath !== undefined ? { executablePath } : {}),
      ...(args !== undefined ? { args } : {}),
      ...(proxy !== undefined ? { proxy } : {}),
    }
    const effectiveHeadless = launchConfig.headless
    const viewport = pick('viewport')
    const ignoreHTTPSErrors = pick('ignoreHTTPSErrors')
    const storageState = pick('storageState')
    const locale = pick('locale')
    const userAgent = pick('userAgent')
    const permissions = pick('permissions')
    const serviceWorkers = pick('serviceWorkers')
    const recordVideo = pick('recordVideo')
    const initScripts = pick('initScripts')
    const contextOptions: BrowserContextOptions = {
      ...(viewport !== undefined ? { viewport } : {}),
      ...(ignoreHTTPSErrors !== undefined ? { ignoreHTTPSErrors } : {}),
      ...(storageState !== undefined ? { storageState } : {}),
      ...(locale !== undefined ? { locale } : {}),
      ...(userAgent !== undefined ? { userAgent } : {}),
      ...(permissions !== undefined ? { permissions } : {}),
      ...(serviceWorkers !== undefined ? { serviceWorkers } : {}),
      ...(recordVideo !== undefined ? { recordVideo } : {}),
    }
    let browser: Browser
    let context: BrowserContext
    let kind: BrowserKind
    let persistent = false
    if (userDataDir !== undefined) {
      context = await launchPersistentBrowser(
        userDataDir,
        launchConfig,
        viewport === undefined
          ? { ...contextOptions, viewport: null }
          : contextOptions,
      )
      const owner = context.browser()
      if (owner === null) {
        throw new Error('persistent browser context has no browser')
      }
      browser = owner
      kind = browserName ?? 'chromium'
      persistent = true
    } else {
      if (
        this.resolved === undefined ||
        !this.resolved.browser.isConnected() ||
        this.resolved.headless !== effectiveHeadless
      ) {
        const previous = this.resolved?.browser
        const resolved = await this.provider.resolve(launchConfig)
        this.resolved = {
          browser: resolved.browser,
          kind: resolved.kind,
          headless: effectiveHeadless,
        }
        if (
          previous !== undefined &&
          previous !== resolved.browser &&
          typeof previous.close === 'function'
        ) {
          await previous.close().catch(() => undefined)
        }
      }
      browser = this.resolved.browser
      kind = this.resolved.kind
      context = await browser.newContext(contextOptions)
    }
    for (const script of initScripts ?? []) {
      await context.addInitScript({ content: script })
    }
    const actionTimeout = pick('actionTimeoutMs')
    if (actionTimeout !== undefined) context.setDefaultTimeout(actionTimeout)
    const navigationTimeout = pick('navigationTimeoutMs')
    if (navigationTimeout !== undefined) {
      context.setDefaultNavigationTimeout(navigationTimeout)
    }
    try {
      const page = persistent
        ? context.pages()[0] ?? (await context.newPage())
        : await context.newPage()
      const session: BrowserSession = {
        key,
        browser,
        context,
        page,
        sharedPage: page,
        kind,
        headless: effectiveHeadless,
        ...(userDataDir !== undefined ? { userDataDir } : {}),
        ...(persistent ? { persistent: true } : {}),
      }
      this.sessions.set(key, session)
      return session
    } catch (error) {
      await context.close().catch(() => undefined)
      throw error
    }
  }
}
