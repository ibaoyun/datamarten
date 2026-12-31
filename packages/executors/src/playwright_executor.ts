/** Playwright action executors backed by one session per workflow run. */

import { randomUUID } from 'node:crypto'
import { access, writeFile } from 'node:fs/promises'
import { ensureDirectory } from './fs_utils.ts'
import { basename, dirname, extname, join } from 'node:path'
import { tmpdir } from 'node:os'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'
import type { Frame, Locator, Page, Request, Response } from 'playwright'
import type {
  BrowserSession,
  BrowserSessionOptions,
} from './browser/browser_session_manager.ts'
import { BrowserSessionManager } from './browser/browser_session_manager.ts'
import { systemDownloadsDir } from './downloads_dir.ts'

interface StorageLike {
  readonly length: number
  key(index: number): string | null
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  clear(): void
}

export type PlaywrightAction =
  | 'open'
  | 'goto'
  | 'go_back'
  | 'go_forward'
  | 'reload'
  | 'close'
  | 'config_print'
  | 'click'
  | 'dblclick'
  | 'focus'
  | 'fill'
  | 'type'
  | 'select'
  | 'check'
  | 'uncheck'
  | 'hover'
  | 'drag'
  | 'upload'
  | 'resize'
  | 'wait'
  | 'session'
  | 'storage'
  | 'storage_data'
  | 'attach'
  | 'cookie'
  | 'network'
  | 'route'
  | 'snapshot'
  | 'screenshot'
  | 'pdf'
  | 'tracing'
  | 'dialog'
  | 'tabs'
  | 'keyboard'
  | 'mouse'
  | 'get_element_html'
  | 'get_attribute'
  | 'get_page_info'
  | 'close_tab'
  | 'testing'
  | 'eval'
  | 'request'

export interface PlaywrightActionExecutorOptions {
  manager: BrowserSessionManager
}

export class PlaywrightActionExecutor implements NodeExecutor {
  constructor(
    private readonly action: PlaywrightAction,
    private readonly options: PlaywrightActionExecutorOptions,
  ) {}

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = asRecord(context.input)
    const key = sessionKey(context)
    if (this.action === 'attach') {
      try {
        const endpoint = requireString(input.endpoint, 'endpoint')
        const attached = await this.options.manager.attachOverCDP(key, endpoint)
        return {
          ok: true,
          action: this.action,
          url: attached.page.url(),
          title: await attached.page.title().catch(() => ''),
          browser: 'attached',
        }
      } catch (error) {
        throw new Error(message(error))
      }
    }
    if (
      this.action === 'close' ||
      (this.action === 'session' && input.operation === 'close')
    ) {
      await this.options.manager.release(key)
      return { ok: true, action: this.action, closed: true }
    }
    const cdpEndpoint =
      this.action === 'open' ? optionalString(input.cdpEndpoint) : undefined
    const sessionOptions =
      this.action === 'open'
        ? openSessionOptions(input, context.runContext.variables)
        : runtimeBrowserSessionOptions(context.runContext.variables)
    const session =
      cdpEndpoint !== undefined
        ? await this.options.manager.attachOverCDP(key, cdpEndpoint)
        : await this.options.manager.acquire(key, sessionOptions)
    try {
      if (this.action === 'close_tab') {
        const extra = await closeWorkflowTab(session, context)
        return { ok: true, action: this.action, ...extra }
      }
      const useIndependentTab =
        this.action === 'open'
          ? input.useIndependentTab !== false
          : undefined
      const page = await resolveWorkflowPage(
        session,
        context,
        useIndependentTab,
      )
      session.page = page
      const extra = await this.run(this.action, session, input, context)
      return {
        ok: true,
        action: this.action,
        url: page.url(),
        title: await page.title().catch(() => ''),
        ...extra,
      }
    } catch (error) {
      throw new Error(
        error instanceof Error ? error.message : String(error),
      )
    }
  }

  private async run(
    action: PlaywrightAction,
    session: BrowserSession,
    input: Record<string, unknown>,
    context: NodeExecutorContext,
  ): Promise<Record<string, unknown>> {
    const page = session.page
    const timeoutMs = optionalTimeout(input.timeoutMs)

    switch (action) {
      case 'attach':
        return {}
      case 'open':
      case 'goto': {
        const url = requireString(input.url, 'url')
        const waitUntil = navigationWaitUntil(input.waitUntil)
        const navigationTimeout =
          optionalTimeout(asRecord(input.timeouts).navigation) ?? timeoutMs
        await page.goto(url, {
          waitUntil,
          ...(navigationTimeout !== undefined
            ? { timeout: navigationTimeout }
            : {}),
        })
        return { url: page.url(), waitUntil }
      }
      case 'go_back':
      case 'go_forward':
      case 'reload': {
        const waitUntil = navigationWaitUntil(input.waitUntil)
        const navigationTimeout =
          optionalTimeout(asRecord(input.timeouts).navigation) ?? timeoutMs
        if (action === 'reload') {
          await page.reload({
            waitUntil,
            ...(navigationTimeout !== undefined
              ? { timeout: navigationTimeout }
              : {}),
          })
        } else {
          const options = {
            waitUntil,
            ...(navigationTimeout !== undefined
              ? { timeout: navigationTimeout }
              : {}),
          }
          if (action === 'go_back') await page.goBack(options)
          else await page.goForward(options)
        }
        return { url: page.url(), waitUntil }
      }
      case 'close':
        return {}
      case 'close_tab':
        return {}
      case 'config_print':
        return {
          browser: session.kind,
          version: session.browser.version(),
          userAgent: await page.evaluate(() => navigator.userAgent),
        }
      case 'click':
      case 'dblclick': {
        const target = await resolveActionPlaywrightLocator(
          page,
          parsePlaywrightSelectors(input.selector, input.selectors),
        )
        await target.click({
          ...(typeof input.button === 'string'
            ? { button: input.button as 'left' | 'right' | 'middle' }
            : {}),
          ...(action === 'dblclick' ? { clickCount: 2 } : {}),
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        return {}
      }
      case 'fill': {
        const target = await resolveActionPlaywrightLocator(
          page,
          parsePlaywrightSelectors(input.selector, input.selectors),
        )
        await target.fill(requireString(input.value, 'value'), {
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        if (input.submit === true) await page.keyboard.press('Enter')
        return { submitted: input.submit === true }
      }
      case 'focus': {
        const target = await resolveActionPlaywrightLocator(
          page,
          parsePlaywrightSelectors(input.selector, input.selectors),
        )
        await target.focus({
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        return {}
      }
      case 'type': {
        const target = await resolveActionPlaywrightLocator(
          page,
          parsePlaywrightSelectors(input.selector, input.selectors),
        )
        await target.pressSequentially(requireString(input.text, 'text'), {
          ...(typeof input.delay === 'number'
            ? { delay: Math.max(0, input.delay) }
            : {}),
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        return {}
      }
      case 'select': {
        const values = stringList(input.values ?? input.value, 'values')
        const target = await resolveActionPlaywrightLocator(
          page,
          parsePlaywrightSelectors(input.selector, input.selectors),
        )
        await target.selectOption(values, {
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        return { selected: values }
      }
      case 'check':
      case 'uncheck': {
        const target = await resolveActionPlaywrightLocator(
          page,
          parsePlaywrightSelectors(input.selector, input.selectors),
        )
        await target[action]({
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        return {}
      }
      case 'hover': {
        const target = await resolveActionPlaywrightLocator(
          page,
          parsePlaywrightSelectors(input.selector, input.selectors),
        )
        await target.hover({
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        return {}
      }
      case 'drag': {
        const sourceSelectors = parsePlaywrightSelectors(input.source)
        const targetSelectors = parsePlaywrightSelectors(input.target)
        const sourceLocator = await resolveActionPlaywrightLocator(
          page,
          sourceSelectors,
          'source',
        )
        const targetLocator = await resolveActionPlaywrightLocator(
          page,
          targetSelectors,
          'target',
        )
        await sourceLocator.dragTo(targetLocator, {
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        return {}
      }
      case 'upload': {
        const files = stringList(input.files, 'files')
        const target = await resolveActionPlaywrightLocator(
          page,
          parsePlaywrightSelectors(input.selector, input.selectors),
        )
        await target.setInputFiles(files, {
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        return { uploaded: files.length }
      }
      case 'resize': {
        const width = requirePositiveInt(input.width, 'width')
        const height = requirePositiveInt(input.height, 'height')
        await page.setViewportSize({ width, height })
        return { width, height }
      }
      case 'wait': {
        const rawSelectors = parsePlaywrightSelectors(
          input.selector,
          input.selectors,
        )
        if (rawSelectors.length === 0) {
          throw new Error('selector must be a non-empty string or array')
        }
        const selectors = rawSelectors.map(playwrightWaitSelector)
        const state =
          input.state === 'hidden'
            ? 'hidden'
            : input.state === 'attached'
              ? 'attached'
              : input.state === 'detached'
                ? 'detached'
                : 'visible'
        const waitTimeoutMs = timeoutMs ?? 30000
        if (state === 'hidden' || state === 'detached') {
          const search = await searchFirstExistingPlaywrightLocator(
            page,
            selectors,
          )
          if (search.match === undefined) {
            return { selector: selectors[0]!, state }
          }
          await search.match.locator.waitFor({
            state,
            ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
          })
          return { selector: search.match.selector, state }
        }
        const match = await waitForFirstExistingPlaywrightLocator(
          page,
          selectors,
          waitTimeoutMs,
        )
        await match.locator.waitFor({
          state,
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        return { selector: match.selector, state }
      }
      case 'session': {
        const operation = optionalString(input.operation) ?? 'info'
        const pageUrls = () => session.context.pages().map((item) => item.url())
        if (operation === 'new_page') {
          const next = await this.options.manager.newPage(session.key)
          session.page = next
          session.workflowPages?.set(workflowPageScope(context), next)
          const pages = pageUrls()
          return { url: next.url(), pages, pageCount: pages.length }
        }
        if (operation === 'activate') {
          const index = requirePositiveInt(input.pageIndex ?? 1, 'pageIndex') - 1
          const next = this.options.manager.activatePage(session.key, index)
          session.page = next
          session.workflowPages?.set(workflowPageScope(context), next)
          const pages = pageUrls()
          return { url: next.url(), pages, pageCount: pages.length }
        }
        const pages = pageUrls()
        return {
          pages,
          pageCount: pages.length,
          url: page.url(),
          title: await page.title().catch(() => ''),
          browser: session.kind,
        }
      }
      case 'storage': {
        const operation = optionalString(input.operation) ?? 'save'
        if (operation === 'load') {
          const configuredPath = optionalString(input.path)?.trim() ?? ''
          if (configuredPath === '' && input.state === undefined) {
            throw new Error(
              'storage load requires a non-empty JSON state file path',
            )
          }
          if (configuredPath !== '') await access(configuredPath)
          const reloaded = await this.options.manager.reset(session.key, {
            storageState: (
              configuredPath !== '' ? configuredPath : input.state
            ) as never,
          })
          return {
            url: reloaded.page.url(),
            loaded: configuredPath !== '' ? configuredPath : 'state',
            pages: reloaded.context.pages().length,
          }
        }
        const configuredPath = optionalString(input.path)?.trim() ?? ''
        const outputFile =
          configuredPath !== ''
            ? configuredPath
            : join(
                tmpdir(),
                'datamarten-storage',
                `storage-${randomUUID()}.json`,
              )
        const parent = dirname(outputFile)
        if (parent !== '' && parent !== '.') {
          await ensureDirectory(parent)
        }
        const state = await session.context.storageState({ path: outputFile })
        return {
          outputFile,
          cookies: state.cookies.length,
          origins: state.origins.length,
          state,
        }
      }
      case 'storage_data': {
        const operation = optionalString(input.operation) ?? 'get'
        const area = optionalString(input.area) ?? 'local'
        const key = optionalString(input.key)?.trim() ?? ''
        if (
          (operation === 'get' ||
            operation === 'set' ||
            operation === 'remove') &&
          key === ''
        ) {
          throw new Error(`storage_data ${operation} requires a non-empty key`)
        }
        const result = await page.evaluate(
          ({ area: target, operation: op, key: storageKey, value: newValue }) => {
            const scope = globalThis as unknown as {
              localStorage: StorageLike
              sessionStorage: StorageLike
            }
            const store =
              target === 'session' ? scope.sessionStorage : scope.localStorage
            if (op === 'list') {
              const items: Record<string, string> = {}
              for (let index = 0; index < store.length; index += 1) {
                const itemKey = store.key(index)
                if (itemKey !== null) {
                  items[itemKey] = store.getItem(itemKey) ?? ''
                }
              }
              return items
            }
            if (op === 'set') {
              store.setItem(storageKey, String(newValue ?? ''))
              return newValue ?? ''
            }
            if (op === 'remove') {
              store.removeItem(storageKey)
              return null
            }
            if (op === 'clear') {
              store.clear()
              return null
            }
            return store.getItem(storageKey)
          },
          {
            area,
            operation,
            key,
            ...(input.value !== undefined ? { value: input.value } : {}),
          },
        )
        if (operation === 'list') {
          return {
            value: null,
            items:
              result !== null && typeof result === 'object'
                ? result
                : {},
          }
        }
        return { value: result }
      }
      case 'cookie': {
        const operation = optionalString(input.operation) ?? 'get'
        if (operation === 'set') {
          const cookies = input.cookies
          if (!Array.isArray(cookies) || cookies.length === 0) {
            throw new Error('cookie set requires a non-empty cookies array')
          }
          await session.context.addCookies(cookies as never)
          return { cookies: [], cookieCount: cookies.length }
        }
        if (operation === 'delete') {
          const name = optionalString(input.name)?.trim() ?? ''
          if (name === '') {
            throw new Error('cookie delete requires a non-empty name')
          }
          await session.context.clearCookies({ name })
          return { cookies: [], cookieCount: 0 }
        }
        if (operation === 'clear') {
          await session.context.clearCookies()
          return { cookies: [], cookieCount: 0 }
        }
        const urls = Array.isArray(input.urls)
          ? input.urls.filter((item): item is string => typeof item === 'string')
          : undefined
        const cookies = await session.context.cookies(
          urls !== undefined && urls.length > 0 ? urls : undefined,
        )
        return { cookies, cookieCount: cookies.length }
      }
      case 'network': {
        const operation = optionalString(input.operation) ?? 'start'
        if (operation === 'stop') return { requests: stopNetworkLog(session.key) }
        if (operation === 'clear') {
          clearNetworkLog(session.key)
          return { requests: [] }
        }
        startNetworkLog(session.key, session, {
          allowed: stringArray(input.allowedOrigins) ?? [],
          blocked: stringArray(input.blockedOrigins) ?? [],
        })
        return { requests: [] }
      }
      case 'route': {
        const operation = optionalString(input.operation) ?? 'add'
        if (operation === 'clear') {
          await session.context.unrouteAll({ behavior: 'ignoreErrors' })
          return { routes: 0 }
        }
        const pattern = requireString(input.pattern, 'pattern').trim()
        if (operation === 'remove') {
          await session.context.unroute(pattern)
          return { routes: 0, pattern }
        }
        const mode = optionalString(input.mode) ?? 'continue'
        if (mode !== 'continue' && mode !== 'abort' && mode !== 'fulfill') {
          throw new Error(
            `unsupported route mode "${mode}" (expected continue, abort or fulfill)`,
          )
        }
        await session.context.route(pattern, async (route) => {
          if (mode === 'abort') {
            await route.abort()
          } else if (mode === 'fulfill') {
            await route.fulfill({
              status: typeof input.status === 'number' ? input.status : 200,
              ...(input.contentType !== undefined
                ? { contentType: String(input.contentType) }
                : {}),
              body:
                input.body === undefined
                  ? ''
                  : typeof input.body === 'string'
                    ? input.body
                    : JSON.stringify(input.body),
            })
          } else {
            await route.continue()
          }
        })
        return { routes: 1, pattern, mode }
      }
      case 'snapshot': {
        const targetSelectors = parsePlaywrightSelectors(input.target).map(
          playwrightWaitSelector,
        )
        const depthValue = input.depth
        const depth =
          typeof depthValue === 'number' && Number.isFinite(depthValue)
            ? Math.max(0, Math.floor(depthValue))
            : undefined
        const options = {
          mode: 'ai' as const,
          ...(depth !== undefined ? { depth } : {}),
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        }
        const aria =
          targetSelectors.length > 0
            ? await (
                await resolveActionPlaywrightLocator(
                  page,
                  targetSelectors,
                  'target',
                )
              ).ariaSnapshot(options)
            : await page.ariaSnapshot(options)
        return { snapshot: aria }
      }
      case 'screenshot': {
        const targetSelectors = parsePlaywrightSelectors(input.target).map(
          playwrightWaitSelector,
        )
        const configuredPath = optionalString(input.path)?.trim() ?? ''
        const filename = optionalString(input.filename)?.trim() ?? ''
        let outputFile: string
        if (
          configuredPath !== '' &&
          filename === '' &&
          extname(configuredPath) !== ''
        ) {
          // Backward compatibility for nodes that stored a full file path.
          outputFile = configuredPath
        } else {
          const saveDir =
            configuredPath !== ''
              ? configuredPath
              : join(tmpdir(), 'datamarten-screenshots')
          const resolvedName =
            filename === ''
              ? `${randomUUID()}.png`
              : extname(filename) === ''
                ? `${filename}.png`
                : filename
          outputFile = join(saveDir, resolvedName)
        }
        const parent = dirname(outputFile)
        if (parent !== '' && parent !== '.') {
          await ensureDirectory(parent)
        }
        if (targetSelectors.length > 0) {
          const targetLocator = await resolveActionPlaywrightLocator(
            page,
            targetSelectors,
            'target',
          )
          await targetLocator.screenshot({ path: outputFile })
        } else {
          const expanded = await expandScrollableContainers(page)
          try {
            await page.evaluate(
              () =>
                new Promise<void>((resolve) => {
                  requestAnimationFrame(() =>
                    requestAnimationFrame(() => resolve()),
                  )
                }),
            )
            await page.screenshot({
              path: outputFile,
              fullPage: true,
              ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
            })
          } finally {
            if (expanded) await restoreScrollableContainers(page)
          }
        }
        return { outputFile }
      }
      case 'pdf': {
        const configuredPath = optionalString(input.path)?.trim() ?? ''
        const filename = optionalString(input.filename)?.trim() ?? ''
        let outputFile: string
        if (
          configuredPath !== '' &&
          filename === '' &&
          extname(configuredPath) !== ''
        ) {
          // Backward compatibility for nodes that stored a full file path.
          outputFile = configuredPath
        } else {
          const saveDir =
            configuredPath !== ''
              ? configuredPath
              : join(tmpdir(), 'datamarten-pdfs')
          const resolvedName =
            filename === ''
              ? `${randomUUID()}.pdf`
              : extname(filename) === ''
                ? `${filename}.pdf`
                : filename
          outputFile = join(saveDir, resolvedName)
        }
        const parent = dirname(outputFile)
        if (parent !== '' && parent !== '.') {
          await ensureDirectory(parent)
        }
        const format = optionalString(input.format)
        await page.pdf({
          path: outputFile,
          printBackground: input.printBackground !== false,
          ...(format !== undefined ? { format } : {}),
        })
        return { outputFile }
      }
      case 'tracing': {
        const operation = optionalString(input.operation) ?? 'start'
        if (operation === 'stop') {
          const configuredPath = optionalString(input.path)?.trim() ?? ''
          const path =
            configuredPath !== ''
              ? configuredPath
              : defaultTracePath(context)
          const parent = dirname(path)
          if (parent !== '' && parent !== '.') {
            await ensureDirectory(parent)
          }
          await session.context.tracing.stop({ path })
          return { outputFile: path }
        }
        try {
          await session.context.tracing.start({
            screenshots: true,
            snapshots: true,
          })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (/already (been )?started/i.test(message)) {
            return { tracing: true }
          }
          throw error
        }
        return { tracing: true }
      }
      case 'dialog': {
        const operation =
          optionalString(input.operation) ??
          optionalString(input.mode) ??
          'accept'
        const dialog = await page.waitForEvent('dialog', {
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        const info = { message: dialog.message(), dialogType: dialog.type() }
        if (operation === 'dismiss') {
          await dialog.dismiss()
          return { ...info, accepted: false }
        }
        await dialog.accept(optionalString(input.promptText))
        return { ...info, accepted: true }
      }
      case 'tabs': {
        const operation = optionalString(input.operation) ?? 'list'
        const pageUrls = () => session.context.pages().map((item) => item.url())
        const scope = workflowPageScope(context)
        if (operation === 'new') {
          const next = await this.options.manager.newPage(session.key)
          session.page = next
          session.workflowPages?.set(scope, next)
          const pages = pageUrls()
          return { pages, pageCount: pages.length, url: next.url() }
        }
        const index = Math.max(
          0,
          requirePositiveInt(input.pageIndex ?? 1, 'pageIndex') - 1,
        )
        if (operation === 'close') {
          const target = session.context.pages()[index]
          await target?.close()
          if (target !== undefined) {
            if (session.workflowPages?.get(scope) === target) {
              session.workflowPages.delete(scope)
            }
            if (session.sharedPage === target) delete session.sharedPage
            if (session.page === target) {
              const remaining = session.context
                .pages()
                .filter((item) => !pageIsClosed(item))
              session.page = remaining[0] ?? target
            }
          }
          const pages = pageUrls()
          return { pages, pageCount: pages.length }
        }
        if (operation === 'select') {
          const next = this.options.manager.activatePage(session.key, index)
          session.page = next
          session.workflowPages?.set(scope, next)
          const pages = pageUrls()
          return { pages, pageCount: pages.length, url: next.url() }
        }
        const pages = pageUrls()
        return { pages, pageCount: pages.length }
      }
      case 'keyboard': {
        const operation = optionalString(input.operation) ?? 'press'
        if (operation === 'type') {
          await page.keyboard.type(requireString(input.text, 'text'))
        } else if (operation === 'down') {
          await page.keyboard.down(requireString(input.key, 'key'))
        } else if (operation === 'up') {
          await page.keyboard.up(requireString(input.key, 'key'))
        } else {
          await page.keyboard.press(requireString(input.key, 'key'))
        }
        return {}
      }
      case 'mouse': {
        const x = typeof input.x === 'number' ? input.x : 0
        const y = typeof input.y === 'number' ? input.y : 0
        const operation = optionalString(input.operation) ?? 'click'
        if (operation === 'move') {
          await page.mouse.move(x, y)
        } else if (operation === 'down') {
          await page.mouse.down()
        } else if (operation === 'up') {
          await page.mouse.up()
        } else if (operation === 'wheel') {
          await page.mouse.wheel(
            typeof input.deltaX === 'number' ? input.deltaX : 0,
            typeof input.deltaY === 'number' ? input.deltaY : 0,
          )
        } else {
          await page.mouse.click(x, y)
        }
        return { x, y }
      }
      case 'get_element_html': {
        const parsedSelectors = parsePlaywrightSelectors(
          input.selector,
          input.selectors,
        )
        const selectors =
          parsedSelectors.length > 0 ? parsedSelectors : ['html']
        const search = await searchFirstExistingPlaywrightLocator(
          page,
          selectors,
        )
        if (search.match === undefined) {
          const reason =
            search.lastError === undefined ? '' : `: ${message(search.lastError)}`
          throw new Error(
            `no selector matched: ${JSON.stringify(selectors)}${reason}`,
          )
        }
        const match = search.match
        const outer = input.outer === true
        const includeIframes = input.includeIframes !== false
        const target = match.count > 1 ? match.locator.first() : match.locator
        let html = outer
          ? await target.evaluate((node) => node.outerHTML)
          : await target.innerHTML()
        const iframeEntries = includeIframes
          ? await collectIframeEntries(target)
          : []
        html = mergeIframeContents(html, iframeEntries)
        return {
          html,
          iframes: iframeEntries.map((entry, index) => ({
            index,
            src: entry.src,
            name: entry.name,
            title: entry.title,
            url: entry.url,
            html: entry.html,
          })),
        }
      }
      case 'get_attribute': {
        const target = await resolveActionPlaywrightLocator(
          page,
          parsePlaywrightSelectors(input.selector, input.selectors),
        )
        const value = await target.getAttribute(
          requireString(input.name, 'name'),
        )
        return { value }
      }
      case 'get_page_info':
        return {
          url: page.url(),
          title: await page.title(),
          userAgent: await page.evaluate(() => navigator.userAgent),
          viewport: page.viewportSize(),
        }
      case 'testing': {
        const selectors = parsePlaywrightSelectors(
          input.selector,
          input.selectors,
        )
        if (selectors.length === 0) {
          throw new Error('selector must be a non-empty string or array')
        }
        const operation = optionalString(input.operation) ?? 'visible'
        if (operation === 'count') {
          const search = await searchFirstExistingPlaywrightLocator(
            page,
            selectors,
          )
          return { value: String(search.match?.count ?? 0) }
        }
        if (operation === 'text') {
          const target = await resolveActionPlaywrightLocator(page, selectors)
          return { value: await target.innerText() }
        }
        const search = await searchFirstExistingPlaywrightLocator(
          page,
          selectors,
        )
        const visible =
          search.match === undefined
            ? false
            : await search.match.locator.isVisible()
        const expected = input.expected === undefined ? true : Boolean(input.expected)
        return { matched: visible === expected, value: String(visible) }
      }
      case 'eval': {
        const script = requireString(input.script, 'script')
        const value = await page.evaluate(script)
        return { result: value }
      }
      case 'request': {
        const rawUrl = requireString(input.url, 'url')
        const query = asRecord(input.params ?? input.query)
        const url = new URL(rawUrl)
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined && value !== null) {
            url.searchParams.set(key, String(value))
          }
        }
        const method = (optionalString(input.method) ?? 'GET').toUpperCase()
        const baseContentType =
          optionalString(input.contentType) ?? 'application/json'
        const extra = optionalString(input.contentTypeExtra) ?? ''
        const contentType =
          extra.trim() === ''
            ? baseContentType
            : `${baseContentType}${extra.startsWith(';') ? '' : '; '}${extra}`
        const lowerContentType = contentType.toLowerCase()
        const headers: Record<string, string> = {
          ...(input.headers !== null && typeof input.headers === 'object'
            ? (input.headers as Record<string, string>)
            : {}),
        }
        const hasContentType = Object.keys(headers).some(
          (key) => key.toLowerCase() === 'content-type',
        )
        if (!hasContentType) headers['content-type'] = contentType

        const rawData = input.data ?? input.body
        const isForm = lowerContentType.includes(
          'application/x-www-form-urlencoded',
        )
        const isMultipart = lowerContentType.includes('multipart/form-data')
        let data: string | undefined
        let form: Record<string, string> | undefined
        if (method === 'GET' || method === 'HEAD' || rawData === undefined) {
          data = undefined
        } else if (isMultipart && rawData !== null && typeof rawData === 'object') {
          form = Object.fromEntries(
            Object.entries(rawData as Record<string, unknown>).map(
              ([name, value]) => [name, String(value ?? '')],
            ),
          )
        } else if (isForm) {
          data =
            rawData !== null && typeof rawData === 'object'
              ? new URLSearchParams(
                  Object.entries(rawData as Record<string, unknown>).map(
                    ([key, value]) => [key, String(value ?? '')],
                  ),
                ).toString()
              : String(rawData)
        } else {
          data =
            typeof rawData === 'string' ? rawData : JSON.stringify(rawData)
        }

        const response = await session.context.request.fetch(url.toString(), {
          method,
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
          ...(data !== undefined ? { data } : {}),
          ...(form !== undefined ? { form } : {}),
          failOnStatusCode: false,
          ...(input.followRedirects === false ? { maxRedirects: 0 } : {}),
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
        })
        const buffer = await response.body()
        const responseHeaders = response.headers()
        const responseContentType = responseHeaders['content-type'] ?? ''
        const disposition = responseHeaders['content-disposition'] ?? ''
        const isBinary =
          isBinaryContentType(responseContentType) ||
          disposition.toLowerCase().includes('attachment')
        if (isBinary) {
          const saveDir =
            optionalString(input.savePath) ??
            optionalString(input.saveDir) ??
            systemDownloadsDir()
          let urlName: string | undefined
          try {
            urlName = requestFileNameFromUrl(new URL(response.url()))
          } catch {
            urlName = requestFileNameFromUrl(url)
          }
          const dispositionName = fileNameFromContentDisposition(disposition)
          const requested = optionalString(input.fileName)
          const suggested = requested ?? dispositionName ?? urlName
          const extension =
            (suggested !== undefined ? extname(suggested) : '') ||
            (urlName !== undefined ? extname(urlName) : '') ||
            (dispositionName !== undefined
              ? extname(dispositionName)
              : '') ||
            extensionForContentType(responseContentType)
          const fileName = buildRequestFileName(suggested, extension)
          await ensureDirectory(saveDir)
          const outputFile = join(saveDir, fileName)
          await writeFile(outputFile, buffer)
          return {
            status: response.status(),
            statusText: response.statusText(),
            contentType: responseContentType,
            outputFile,
            fileName,
            fileSize: buffer.length,
          }
        }
        const text = buffer.toString('utf8')
        let json: unknown
        try {
          json = JSON.parse(text)
        } catch {
          json = undefined
        }
        return {
          status: response.status(),
          statusText: response.statusText(),
          contentType: responseContentType,
          body: text,
          ...(json !== undefined ? { json } : {}),
        }
      }
    }
  }
}

interface NetworkCapture {
  entries: Array<Record<string, unknown>>
  detach: () => void
  clear: () => void
}

const networkCaptures = new Map<string, NetworkCapture>()

function startNetworkLog(
  key: string,
  session: BrowserSession,
  filter: { allowed: string[]; blocked: string[] },
): void {
  stopNetworkLog(key)
  const entries: Array<Record<string, unknown>> = []
  const byRequest = new Map<Request, Record<string, unknown>>()
  const onRequest = (request: Request): void => {
    let origin = ''
    try {
      origin = new URL(request.url()).origin
    } catch {
      origin = ''
    }
    if (filter.blocked.includes(origin)) return
    if (filter.allowed.length > 0 && !filter.allowed.includes(origin)) return
    const entry = {
      method: request.method(),
      url: request.url(),
      resourceType: request.resourceType(),
      status: undefined,
      failure: undefined,
    }
    entries.push(entry)
    byRequest.set(request, entry)
  }
  const onResponse = (response: Response): void => {
    const entry = byRequest.get(response.request())
    if (entry !== undefined) entry.status = response.status()
  }
  const onFailed = (request: Request): void => {
    const entry = byRequest.get(request)
    if (entry !== undefined) entry.failure = request.failure()?.errorText
  }
  session.context.on('request', onRequest)
  session.context.on('response', onResponse)
  session.context.on('requestfailed', onFailed)
  networkCaptures.set(key, {
    entries,
    detach: () => {
      session.context.off('request', onRequest)
      session.context.off('response', onResponse)
      session.context.off('requestfailed', onFailed)
    },
    clear: () => {
      entries.length = 0
      byRequest.clear()
    },
  })
}

function stopNetworkLog(key: string): Array<Record<string, unknown>> {
  const capture = networkCaptures.get(key)
  if (capture === undefined) return []
  networkCaptures.delete(key)
  capture.detach()
  return capture.entries
}

function clearNetworkLog(key: string): void {
  networkCaptures.get(key)?.clear()
}

async function expandScrollableContainers(page: Page): Promise<boolean> {
  try {
    return await page.evaluate(() => {
      type SavedStyle = { el: HTMLElement; style: string | null }
      const scope = window as unknown as {
        __dshScreenshotSavedStyles?: SavedStyle[]
      }
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>('body *'),
      )
        .filter((el) => {
          if (
            el instanceof HTMLInputElement ||
            el instanceof HTMLTextAreaElement ||
            el instanceof HTMLSelectElement
          ) {
            return false
          }
          const computed = getComputedStyle(el)
          const overflowY = computed.overflowY
          if (
            overflowY !== 'auto' &&
            overflowY !== 'scroll' &&
            overflowY !== 'overlay'
          ) {
            return false
          }
          if (el.clientHeight < 40) return false
          return el.scrollHeight > el.clientHeight + 4
        })
        .sort((a, b) => b.scrollHeight - a.scrollHeight)
        .slice(0, 8)
      if (candidates.length === 0) return false
      const root = document.documentElement
      const body = document.body
      const toExpand = new Set<HTMLElement>([root, body])
      for (const candidate of candidates) {
        let current: HTMLElement | null = candidate
        while (current !== null) {
          toExpand.add(current)
          current = current.parentElement
        }
      }
      const saved: SavedStyle[] = []
      for (const el of toExpand) {
        saved.push({ el, style: el.getAttribute('style') })
      }
      for (const el of toExpand) {
        el.style.setProperty('overflow', 'visible', 'important')
        el.style.setProperty('overflow-y', 'visible', 'important')
        el.style.setProperty('height', 'auto', 'important')
        el.style.setProperty('max-height', 'none', 'important')
      }
      for (const el of candidates) {
        const scrollHeight = Math.max(el.scrollHeight, el.clientHeight)
        el.style.setProperty('height', `${scrollHeight}px`, 'important')
      }
      scope.__dshScreenshotSavedStyles = saved
      return true
    })
  } catch {
    return false
  }
}

async function restoreScrollableContainers(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      type SavedStyle = { el: HTMLElement; style: string | null }
      const scope = window as unknown as {
        __dshScreenshotSavedStyles?: SavedStyle[]
      }
      const saved = scope.__dshScreenshotSavedStyles
      if (saved === undefined) return
      for (const entry of saved) {
        if (entry.style === null) entry.el.removeAttribute('style')
        else entry.el.setAttribute('style', entry.style)
      }
      delete scope.__dshScreenshotSavedStyles
    })
    .catch(() => undefined)
}

function defaultTracePath(context: NodeExecutorContext): string {
  const segment = (value: string | undefined): string =>
    (value ?? '').replace(/[^A-Za-z0-9_-]/g, '_') || 'default'
  const runId = segment(context.runContext?.runId)
  const nodeId = segment(context.node?.id)
  return join(
    tmpdir(),
    'datamarten-traces',
    `trace-${runId}-${nodeId}.zip`,
  )
}

function playwrightWaitSelector(selector: string): string {
  if (/^xpath=/i.test(selector)) return selector
  if (
    selector.startsWith('/') ||
    selector.startsWith('(//') ||
    selector.startsWith('(/') ||
    selector.startsWith('./') ||
    selector.startsWith('../')
  ) {
    return `xpath=${selector}`
  }
  return selector
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {}
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((item): item is string => typeof item === 'string')
}

function navigationWaitUntil(
  value: unknown,
): 'load' | 'domcontentloaded' | 'networkidle' | 'commit' {
  return value === 'load'
    ? 'load'
    : value === 'networkidle'
      ? 'networkidle'
      : value === 'commit'
        ? 'commit'
        : 'domcontentloaded'
}

function runtimeBrowserSessionOptions(
  variables: Record<string, unknown>,
): BrowserSessionOptions {
  const options: BrowserSessionOptions = {}
  if (typeof variables.__pw_show_browser_window === 'boolean') {
    options.headless = !variables.__pw_show_browser_window
  }
  if (typeof variables.__pw_user_data_dir === 'string') {
    options.userDataDir = variables.__pw_user_data_dir
  }
  return options
}

function openSessionOptions(
  input: Record<string, unknown>,
  variables: Record<string, unknown>,
): BrowserSessionOptions {
  const browser = asRecord(input.browser)
  const launch = asRecord(browser.launchOptions)
  const context = asRecord(browser.contextOptions)
  const proxy = asRecord(launch.proxy)
  const viewport = asRecord(context.viewport)
  const timeouts = asRecord(input.timeouts)
  const width = optionalTimeout(viewport.width)
  const height = optionalTimeout(viewport.height)
  const permissions = stringArray(context.permissions)
  const args = stringArray(launch.args)
  const channel = optionalString(launch.channel)
  const browserName = optionalString(browser.browserName)
  const globalShowWindow = variables.__pw_show_browser_window
  const globalUserDataDir = variables.__pw_user_data_dir
  const userDataDir =
    typeof globalUserDataDir === 'string'
      ? globalUserDataDir
      : optionalString(browser.userDataDir)
  const headless =
    typeof globalShowWindow === 'boolean'
      ? !globalShowWindow
      : typeof input.headless === 'boolean'
        ? input.headless
        : true
  const serviceWorkers = optionalString(context.serviceWorkers)
  const proxyServer = optionalString(proxy.server)
  const executablePath = optionalString(launch.executablePath)
  const proxyBypass = optionalString(proxy.bypass)
  const proxyUsername = optionalString(proxy.username)
  const proxyPassword = optionalString(proxy.password)
  const locale = optionalString(context.locale)
  const userAgent = optionalString(context.userAgent)
  const storageState = optionalString(context.storageState)
  const actionTimeout = optionalTimeout(timeouts.action)
  const navigationTimeout = optionalTimeout(timeouts.navigation)
  const video = asRecord(input.saveVideo)
  const videoWidth = optionalTimeout(video.width)
  const videoHeight = optionalTimeout(video.height)
  const outputDir = optionalString(input.outputDir)
  const initScripts = stringArray(input.initScript)
  return {
    headless,
    ...(browserName === 'chromium' ||
    browserName === 'firefox' ||
    browserName === 'webkit'
      ? { browserName }
      : {}),
    ...(channel === 'chrome' || channel === 'msedge' ? { channel } : {}),
    ...(userDataDir !== undefined ? { userDataDir } : {}),
    ...(executablePath !== undefined ? { executablePath } : {}),
    ...(args !== undefined ? { args } : {}),
    ...(proxyServer !== undefined
      ? {
          proxy: {
            server: proxyServer,
            ...(proxyBypass !== undefined ? { bypass: proxyBypass } : {}),
            ...(proxyUsername !== undefined
              ? { username: proxyUsername }
              : {}),
            ...(proxyPassword !== undefined
              ? { password: proxyPassword }
              : {}),
          },
        }
      : {}),
    ...(width !== undefined && height !== undefined
      ? { viewport: { width, height } }
      : {}),
    ...(locale !== undefined ? { locale } : {}),
    ...(userAgent !== undefined ? { userAgent } : {}),
    ...(storageState !== undefined ? { storageState } : {}),
    ...(permissions !== undefined ? { permissions } : {}),
    ...(serviceWorkers === 'allow' || serviceWorkers === 'block'
      ? { serviceWorkers }
      : {}),
    ...(actionTimeout !== undefined
      ? { actionTimeoutMs: actionTimeout }
      : {}),
    ...(navigationTimeout !== undefined
      ? { navigationTimeoutMs: navigationTimeout }
      : {}),
    ...(outputDir !== undefined && video.enabled === true
      ? {
          recordVideo: {
            dir: outputDir,
            ...(videoWidth !== undefined && videoHeight !== undefined
              ? { size: { width: videoWidth, height: videoHeight } }
              : {}),
          },
        }
      : {}),
    ...(initScripts !== undefined ? { initScripts } : {}),
  }
}

function isBinaryContentType(contentType: string): boolean {
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  if (mime === '') return false
  if (
    mime === 'application/pdf' ||
    mime === 'application/octet-stream' ||
    mime === 'application/zip' ||
    mime === 'application/gzip' ||
    mime === 'application/x-7z-compressed' ||
    mime === 'application/x-rar-compressed' ||
    mime === 'application/x-tar'
  ) {
    return true
  }
  return (
    mime.startsWith('image/') ||
    mime.startsWith('audio/') ||
    mime.startsWith('video/') ||
    mime.startsWith('font/') ||
    mime.startsWith('application/msword') ||
    mime.startsWith('application/vnd.ms-') ||
    mime.startsWith('application/vnd.openxmlformats-officedocument')
  )
}

const REQUEST_MIME_EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'image/svg+xml': '.svg',
  'application/zip': '.zip',
  'application/gzip': '.gz',
  'application/x-7z-compressed': '.7z',
  'application/x-rar-compressed': '.rar',
  'application/x-tar': '.tar',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':
    '.pptx',
  'application/json': '.json',
  'application/xml': '.xml',
  'text/xml': '.xml',
  'text/plain': '.txt',
  'text/html': '.html',
  'text/csv': '.csv',
  'application/octet-stream': '.bin',
}

function extensionForContentType(contentType: string): string {
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  return REQUEST_MIME_EXTENSIONS[mime] ?? '.bin'
}

function buildRequestFileName(
  userFileName: string | undefined,
  extension: string,
): string {
  const name = userFileName?.trim() ?? ''
  if (name === '') return `${randomUUID()}${extension}`
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name : `${name}${extension}`
}

function requestFileNameFromUrl(url: URL): string | undefined {
  let name = basename(url.pathname)
  if (name === '') return undefined
  try {
    name = decodeURIComponent(name)
  } catch {
    // Keep the raw path segment when it is not valid percent-encoding.
  }
  name = name.replace(/[\\/:*?"<>|]/g, '_').trim()
  return name.length > 0 ? name : undefined
}

function fileNameFromContentDisposition(
  disposition: string,
): string | undefined {
  if (disposition.trim() === '') return undefined
  const encoded = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(disposition)
  if (encoded !== null) {
    const raw = encoded[1]!.trim().replace(/^"|"$/g, '')
    try {
      const decoded = decodeURIComponent(raw)
      if (decoded.length > 0) return decoded.replace(/[\\/:*?"<>|]/g, '_')
    } catch {
      if (raw.length > 0) return raw.replace(/[\\/:*?"<>|]/g, '_')
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(disposition)
  const value = (plain?.[1] ?? plain?.[2])?.trim()
  if (value === undefined || value.length === 0) return undefined
  return value.replace(/[\\/:*?"<>|]/g, '_')
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function parsePlaywrightSelectors(
  primary: unknown,
  extra?: unknown,
): string[] {
  const selectors: string[] = []
  const add = (value: unknown): void => {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed.length === 0) return
      if (trimmed.startsWith('[')) {
        try {
          const parsed: unknown = JSON.parse(trimmed)
          if (Array.isArray(parsed)) {
            for (const item of parsed) add(item)
            return
          }
        } catch {
          // Treat as a regular selector when it is not valid JSON.
        }
      }
      for (const line of trimmed.split(/\r?\n/)) {
        const item = line.trim()
        if (item.length > 0 && !selectors.includes(item)) {
          selectors.push(item)
        }
      }
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) add(item)
    }
  }
  add(primary)
  add(extra)
  return selectors
}

interface PlaywrightLocatorRoot {
  locator(selector: string): Locator
}

interface PlaywrightLocatorMatch {
  selector: string
  locator: Locator
  count: number
}

interface PlaywrightLocatorSearchResult {
  match: PlaywrightLocatorMatch | undefined
  lastError: unknown
}

function playwrightLocatorRoots(page: Page): PlaywrightLocatorRoot[] {
  const candidate = page as Page & {
    frames?: () => Frame[]
    mainFrame?: () => Frame
  }
  if (typeof candidate.frames !== 'function') return [page]
  let frames: Frame[] = []
  try {
    frames = candidate.frames()
  } catch {
    return [page]
  }
  let main: Frame | undefined
  if (typeof candidate.mainFrame === 'function') {
    try {
      main = candidate.mainFrame()
    } catch {
      main = undefined
    }
  }
  const ordered: PlaywrightLocatorRoot[] = []
  if (main !== undefined) ordered.push(main)
  for (const frame of frames) {
    if (frame !== main) ordered.push(frame)
  }
  return ordered.length > 0 ? ordered : [page]
}

async function searchFirstExistingPlaywrightLocator(
  page: Page,
  selectors: readonly string[],
): Promise<PlaywrightLocatorSearchResult> {
  const roots = playwrightLocatorRoots(page)
  let lastError: unknown
  for (const selector of selectors) {
    for (const root of roots) {
      let locator: Locator
      try {
        locator = root.locator(selector)
      } catch (error) {
        lastError = error
        continue
      }
      const maybeCount = locator as Locator & {
        count?: () => Promise<number>
      }
      let count = 1
      if (typeof maybeCount.count === 'function') {
        try {
          count = await maybeCount.count()
        } catch (error) {
          lastError = error
          continue
        }
      }
      if (count > 0) {
        return { match: { selector, locator, count }, lastError: undefined }
      }
    }
  }
  return { match: undefined, lastError }
}

async function resolveActionPlaywrightLocator(
  page: Page,
  selectors: readonly string[],
  fieldName = 'selector',
): Promise<Locator> {
  if (selectors.length === 0) {
    throw new Error(`${fieldName} must be a non-empty string or array`)
  }
  const roots = playwrightLocatorRoots(page)
  const fallbacks: Locator[] = []
  let firstError: unknown
  for (const selector of selectors) {
    for (const root of roots) {
      let locator: Locator
      try {
        locator = root.locator(selector)
      } catch (error) {
        firstError ??= error
        continue
      }
      const maybeCount = locator as Locator & {
        count?: () => Promise<number>
      }
      if (typeof maybeCount.count !== 'function') return locator
      let count = 0
      try {
        count = await maybeCount.count()
      } catch (error) {
        firstError ??= error
        continue
      }
      if (count > 0) return locator
      fallbacks.push(locator)
    }
  }
  if (fallbacks.length > 0) return fallbacks[0]!
  if (firstError !== undefined) throw firstError
  throw new Error(`no selector matched: ${JSON.stringify(selectors)}`)
}

async function waitForFirstExistingPlaywrightLocator(
  page: Page,
  selectors: readonly string[],
  timeoutMs: number,
): Promise<PlaywrightLocatorMatch> {
  const deadline = Date.now() + timeoutMs
  while (true) {
    const search = await searchFirstExistingPlaywrightLocator(page, selectors)
    if (search.match !== undefined) return search.match
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      const reason =
        search.lastError === undefined ? '' : `: ${message(search.lastError)}`
      throw new Error(
        `timeout waiting for any selector to exist: ${JSON.stringify(selectors)}${reason}`,
      )
    }
    await delay(Math.min(100, Math.max(1, remaining)))
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

interface IframeHtmlEntry {
  iframeHtml: string
  src: string
  name: string
  title: string
  url: string
  html: string
}

async function collectIframeEntries(root: Locator): Promise<IframeHtmlEntry[]> {
  const entries: IframeHtmlEntry[] = []
  const rootTag = await root
    .evaluate((node) => node.tagName)
    .catch(() => '')
  if (rootTag === 'IFRAME') {
    const rootEntry = await readIframeEntry(root)
    if (rootEntry !== undefined) entries.push(rootEntry)
  }
  const iframes = root.locator('iframe')
  const count = await iframes.count().catch(() => 0)
  for (let index = 0; index < count; index += 1) {
    const entry = await readIframeEntry(iframes.nth(index))
    if (entry !== undefined) entries.push(entry)
  }
  return entries
}

async function readIframeEntry(
  locator: Locator,
): Promise<IframeHtmlEntry | undefined> {
  const meta = await locator
    .evaluate((element) => ({
      iframeHtml: element.outerHTML,
      src: element.getAttribute('src') ?? '',
      name: element.getAttribute('name') ?? '',
      title: element.getAttribute('title') ?? '',
    }))
    .catch(() => undefined)
  if (meta === undefined) return undefined
  const handle = await locator.elementHandle().catch(() => null)
  if (handle === null) {
    return { ...meta, url: '', html: '' }
  }
  const frame = await handle.contentFrame().catch(() => null)
  if (frame === null) {
    return { ...meta, url: '', html: '' }
  }
  const html = await serializeFrameContent(frame, 0)
  return { ...meta, url: frame.url(), html }
}

async function serializeFrameContent(
  frame: Frame,
  depth: number,
): Promise<string> {
  if (depth > 4) return ''
  await frame
    .waitForLoadState('domcontentloaded', { timeout: 3000 })
    .catch(() => undefined)
  let html = await frame
    .evaluate(() =>
      document.body
        ? document.body.innerHTML
        : document.documentElement
          ? document.documentElement.outerHTML
          : '',
    )
    .catch(() => '')
  const iframes = frame.locator('iframe')
  const count = await iframes.count().catch(() => 0)
  if (count === 0) return html
  const nested: IframeHtmlEntry[] = []
  for (let index = 0; index < count; index += 1) {
    const handle = await iframes.nth(index).elementHandle().catch(() => null)
    if (handle === null) continue
    const meta = await iframes
      .nth(index)
      .evaluate((element) => ({
        iframeHtml: element.outerHTML,
        src: element.getAttribute('src') ?? '',
        name: element.getAttribute('name') ?? '',
        title: element.getAttribute('title') ?? '',
      }))
      .catch(() => undefined)
    if (meta === undefined) continue
    const nestedFrame = await handle.contentFrame().catch(() => null)
    const nestedHtml =
      nestedFrame === null
        ? ''
        : await serializeFrameContent(nestedFrame, depth + 1)
    nested.push({
      ...meta,
      url: nestedFrame?.url() ?? '',
      html: nestedHtml,
    })
  }
  html = mergeIframeContents(html, nested)
  return html
}

function mergeIframeContents(
  html: string,
  entries: readonly IframeHtmlEntry[],
): string {
  let result = html
  let searchFrom = 0
  for (const entry of entries) {
    if (entry.html.trim().length === 0) continue
    const index = result.indexOf(entry.iframeHtml, searchFrom)
    if (index < 0) continue
    const end = index + entry.iframeHtml.length
    const wrapper = `\n${renderIframeContent(entry)}`
    result = result.slice(0, end) + wrapper + result.slice(end)
    searchFrom = end + wrapper.length
  }
  return result
}

function renderIframeContent(entry: IframeHtmlEntry): string {
  const srcAttr =
    entry.src.length > 0
      ? ` data-datamarten-iframe-src="${escapeHtmlAttribute(entry.src)}"`
      : ''
  return `<div data-datamarten-iframe-content="true"${srcAttr}>\n${entry.html}\n</div>`
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sessionKey(context: NodeExecutorContext): string {
  // One browser session per task: rerunning a workflow from the toolbar must
  // reuse the page that is already open instead of launching another browser
  // against the same user-data profile.
  return context.runContext.taskId
}

function workflowPageScope(context: NodeExecutorContext): string {
  const workflowId = context.runContext?.workflowId
  return typeof workflowId === 'string' && workflowId.length > 0
    ? workflowId
    : 'default'
}

function pageIsClosed(page: Page | undefined): boolean {
  if (page === undefined) return true
  try {
    return typeof page.isClosed === 'function' ? page.isClosed() : false
  } catch {
    return false
  }
}

/**
 * Keep one tab per workflow inside the task's shared browser context.
 *
 * Nested workflows share cookies/login through the context, but child
 * navigation (for example landing pages) must not overwrite the parent
 * workflow's current page (for example the list page used for pagination).
 */
async function resolveWorkflowPage(
  session: BrowserSession,
  context: NodeExecutorContext,
  useIndependentTab?: boolean,
): Promise<Page> {
  const scope = workflowPageScope(context)
  if (session.workflowPages === undefined) {
    session.workflowPages = new Map<string, Page>()
  }
  const pages = session.workflowPages
  if (useIndependentTab === false) {
    let shared = session.sharedPage
    if (shared === undefined || pageIsClosed(shared)) {
      const live = session.context
        .pages()
        .find((item) => !pageIsClosed(item))
      shared =
        live ??
        (pages.size === 0 && !pageIsClosed(session.page)
          ? session.page
          : await session.context.newPage())
      session.sharedPage = shared
    }
    pages.set(scope, shared)
    return shared
  }
  const mapped = pages.get(scope)
  if (mapped !== undefined && !pageIsClosed(mapped)) {
    return mapped
  }
  let base = session.sharedPage
  if (base === undefined || pageIsClosed(base)) {
    base = !pageIsClosed(session.page) ? session.page : undefined
  }
  const basePage = base
  if (basePage !== undefined) session.sharedPage = basePage
  const page =
    pages.size === 0 && basePage !== undefined
      ? basePage
      : await session.context.newPage()
  if (session.sharedPage === undefined) session.sharedPage = page
  pages.set(scope, page)
  return page
}

async function closeWorkflowTab(
  session: BrowserSession,
  context: NodeExecutorContext,
): Promise<Record<string, unknown>> {
  const scope = workflowPageScope(context)
  const mapped = session.workflowPages?.get(scope)
  const target =
    mapped !== undefined && !pageIsClosed(mapped) ? mapped : undefined
  if (target === undefined) {
    const pages = session.context
      .pages()
      .filter((item) => !pageIsClosed(item))
      .map((item) => item.url())
    return { closed: false, pages, pageCount: pages.length }
  }
  const url = target.url()
  const title = await target.title().catch(() => '')
  if (session.workflowPages?.get(scope) === target) {
    session.workflowPages.delete(scope)
  }
  await target.close()
  if (session.sharedPage === target) delete session.sharedPage
  const remaining = session.context
    .pages()
    .filter((item) => !pageIsClosed(item))
  if (session.page === target) {
    session.page =
      session.sharedPage !== undefined && !pageIsClosed(session.sharedPage)
        ? session.sharedPage
        : remaining[0] ?? target
  }
  return {
    closed: true,
    url,
    title,
    pages: remaining.map((item) => item.url()),
    pageCount: remaining.length,
  }
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${name} must be a non-empty string`)
  }
  return value
}

function stringList(value: unknown, name: string): string[] {
  const values = Array.isArray(value) ? value : [value]
  if (values.length === 0 || values.some((item) => typeof item !== 'string')) {
    throw new Error(`${name} must be a string or array of strings`)
  }
  return values as string[]
}

function requirePositiveInt(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`)
  }
  return value
}

function optionalTimeout(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.min(600_000, Math.max(1, Math.floor(value)))
}
