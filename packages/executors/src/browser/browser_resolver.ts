/** Browser selection: installed Chrome first, then Chromium, then install. */

import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type LaunchOptions,
} from 'playwright'

const execFileAsync = promisify(execFile)

export type BrowserName = 'chromium' | 'firefox' | 'webkit'
export type BrowserKind = 'chrome' | BrowserName | 'attached'

export interface BrowserLaunchConfig {
  headless: boolean
  browserName?: BrowserName
  /** Playwright channel; set to `chrome` for installed Google Chrome. */
  channel?: 'chrome' | 'msedge'
  executablePath?: string
  args?: string[]
  proxy?: LaunchOptions['proxy']
}

export interface BrowserProvider {
  resolve(config: BrowserLaunchConfig): Promise<ResolvedBrowser>
}

export interface ResolvedBrowser {
  browser: Browser
  kind: BrowserKind
}

export interface BrowserLauncher {
  launch(config: BrowserLaunchConfig): Promise<Browser>
}

// Chrome's HTTPS-First mode upgrades plain http URLs before navigation. Some
// data-source sites are HTTP-only or have an invalid HTTPS certificate, which
// surfaces as net::ERR_BLOCKED_BY_CLIENT in Playwright. Scraping must navigate
// the exact URL the user supplied.
const DISABLE_HTTPS_UPGRADE_FEATURES = [
  'HttpsUpgrades',
  'HttpsFirstBalancedModeAutoEnable',
  'HttpsFirstModeV2',
]

/** Append default Chromium args while preserving caller-provided features. */
export function applyChromiumLaunchDefaults(args: readonly string[] = []): string[] {
  const next = [...args]
  const prefix = '--disable-features='
  const index = next.findIndex((arg) => arg.startsWith(prefix))
  if (index < 0) {
    next.push(`${prefix}${DISABLE_HTTPS_UPGRADE_FEATURES.join(',')}`)
    return next
  }
  const existing = next[index]!
    .slice(prefix.length)
    .split(',')
    .map((feature) => feature.trim())
    .filter((feature) => feature.length > 0)
  const merged = [...new Set([...existing, ...DISABLE_HTTPS_UPGRADE_FEATURES])]
  next[index] = `${prefix}${merged.join(',')}`
  return next
}

export interface BrowserResolverOptions {
  /** Download Chromium when neither Chrome nor Chromium is available. */
  autoInstall?: boolean
  /** Test seam for the Chromium installer. */
  installChromium?: () => Promise<void>
}

class PlaywrightBrowserLauncher implements BrowserLauncher {
  async launch(config: BrowserLaunchConfig): Promise<Browser> {
    const engine =
      config.browserName === 'firefox'
        ? firefox
        : config.browserName === 'webkit'
          ? webkit
          : chromium
    return engine.launch({
      headless: config.headless,
      ...(config.channel !== undefined ? { channel: config.channel } : {}),
      ...(config.executablePath !== undefined
        ? { executablePath: config.executablePath }
        : {}),
      ...(config.args !== undefined ? { args: config.args } : {}),
      ...(config.proxy !== undefined ? { proxy: config.proxy } : {}),
    })
  }
}

export async function launchPersistentBrowser(
  userDataDir: string,
  config: BrowserLaunchConfig,
  contextOptions: BrowserContextOptions = {},
): Promise<BrowserContext> {
  const engine =
    config.browserName === 'firefox'
      ? firefox
      : config.browserName === 'webkit'
        ? webkit
        : chromium
  const options: BrowserContextOptions & LaunchOptions = {
    ...contextOptions,
    headless: config.headless,
    ...(config.channel !== undefined ? { channel: config.channel } : {}),
    ...(config.executablePath !== undefined
      ? { executablePath: config.executablePath }
      : {}),
    ...(config.args !== undefined
      ? {
          args:
            (config.browserName ?? 'chromium') === 'chromium'
              ? applyChromiumLaunchDefaults(config.args)
              : config.args,
        }
      : (config.browserName ?? 'chromium') === 'chromium'
        ? { args: applyChromiumLaunchDefaults() }
        : {}),
    ...(config.proxy !== undefined ? { proxy: config.proxy } : {}),
  }
  const preferChrome =
    (config.browserName ?? 'chromium') === 'chromium' &&
    config.channel === undefined &&
    config.executablePath === undefined
  if (preferChrome) {
    try {
      return await engine.launchPersistentContext(userDataDir, {
        ...options,
        channel: 'chrome',
      })
    } catch (error) {
      const text = message(error)
      if (isProfileBusy(text)) {
        throw new Error(
          `browser profile "${userDataDir}" is already in use; ` +
            `close the existing browser window before launching a new run`,
        )
      }
      if (!isChromeMissing(text)) throw error
      // Chrome is not installed; fall through to Playwright Chromium.
    }
  }
  return engine.launchPersistentContext(userDataDir, options)
}

function isProfileBusy(text: string): boolean {
  return /processsingleton|profile.*(?:in use|locked)|user data.*(?:in use|locked)|already in use/i.test(
    text,
  )
}

function isChromeMissing(text: string): boolean {
  return /executable doesn't exist|is not found|chromium distribution.*chrome/i.test(
    text,
  )
}

async function installChromium(): Promise<void> {
  const require = createRequire(import.meta.url)
  const manifest = require.resolve('playwright/package.json')
  const cli = join(dirname(manifest), 'cli.js')
  await execFileAsync(process.execPath, [cli, 'install', 'chromium'], {
    windowsHide: true,
  })
}

export class BrowserResolver implements BrowserProvider {
  constructor(
    private readonly launcher: BrowserLauncher = new PlaywrightBrowserLauncher(),
    private readonly options: BrowserResolverOptions = {},
  ) {}

  async resolve(config: BrowserLaunchConfig): Promise<ResolvedBrowser> {
    const failures: string[] = []
    const engine = config.browserName ?? 'chromium'
    const launchConfig: BrowserLaunchConfig =
      engine === 'chromium'
        ? { ...config, args: applyChromiumLaunchDefaults(config.args) }
        : config
    const preferChrome =
      engine === 'chromium' &&
      config.channel === undefined &&
      config.executablePath === undefined
    if (preferChrome) {
      try {
        return {
          browser: await this.launcher.launch({
            ...launchConfig,
            channel: 'chrome',
          }),
          kind: 'chrome',
        }
      } catch (error) {
        failures.push(`chrome: ${message(error)}`)
      }
    }

    try {
      return {
        browser: await this.launcher.launch(launchConfig),
        kind: engine,
      }
    } catch (error) {
      failures.push(`${engine}: ${message(error)}`)
    }

    if (engine === 'chromium' && this.options.autoInstall !== false) {
      await (this.options.installChromium ?? installChromium)()
      try {
        return {
          browser: await this.launcher.launch(launchConfig),
          kind: 'chromium',
        }
      } catch (error) {
        failures.push(`chromium after install: ${message(error)}`)
      }
    }

    throw new Error(`no browser available (${failures.join('; ')})`)
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
