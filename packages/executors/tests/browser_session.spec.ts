import { describe, expect, it } from 'vitest'
import type { Browser } from 'playwright'
import {
  BrowserResolver,
  BrowserSessionManager,
  type BrowserKind,
  type BrowserLaunchConfig,
  type BrowserLauncher,
  type BrowserProvider,
} from '../src/index.ts'

function fakeBrowser(): Browser {
  return {
    isConnected: () => true,
    close: async () => undefined,
    newContext: async () => ({
      newPage: async () => ({}),
      close: async () => undefined,
    }),
  } as unknown as Browser
}

describe('browser resolver', () => {
  it('prefers installed Chrome and falls back to Chromium', async () => {
    const launches: string[] = []
    const launcher: BrowserLauncher = {
      async launch(config) {
        launches.push(config.channel ?? 'chromium')
        if (config.channel === 'chrome') throw new Error('chrome missing')
        return fakeBrowser()
      },
    }
    const resolved = await new BrowserResolver(launcher, {
      autoInstall: false,
    }).resolve({ headless: true })
    expect(resolved.kind).toBe('chromium')
    expect(launches).toEqual(['chrome', 'chromium'])
  })

  it('installs Chromium when neither browser exists', async () => {
    let installed = false
    const launcher: BrowserLauncher = {
      async launch(config) {
        if (config.channel === 'chrome') throw new Error('chrome missing')
        if (!installed) throw new Error('chromium missing')
        return fakeBrowser()
      },
    }
    const resolved = await new BrowserResolver(launcher, {
      installChromium: async () => {
        installed = true
      },
    }).resolve({ headless: true })
    expect(resolved.kind).toBe('chromium')
  })

  it('disables automatic https upgrades for Chromium launches', async () => {
    const configs: BrowserLaunchConfig[] = []
    const launcher: BrowserLauncher = {
      async launch(config) {
        configs.push(config)
        return fakeBrowser()
      },
    }
    const resolver = new BrowserResolver(launcher)
    await resolver.resolve({ headless: true, args: ['--no-sandbox'] })
    expect(configs[0]?.args).toEqual([
      '--no-sandbox',
      '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable,HttpsFirstModeV2',
    ])

    await resolver.resolve({
      headless: true,
      args: ['--disable-features=SomeFeature'],
    })
    expect(configs[1]?.args).toEqual([
      '--disable-features=SomeFeature,HttpsUpgrades,HttpsFirstBalancedModeAutoEnable,HttpsFirstModeV2',
    ])

    await resolver.resolve({ headless: true, browserName: 'firefox' })
    expect(configs[2]?.args).toBeUndefined()
  })
})

describe('browser session manager', () => {
  it('reuses one session per key and isolates contexts', async () => {
    const provider: BrowserProvider = {
      async resolve() {
        return { browser: fakeBrowser(), kind: 'chrome' as BrowserKind }
      },
    }
    const manager = new BrowserSessionManager({ provider })
    const first = await manager.acquire('task-a')
    const again = await manager.acquire('task-a')
    const second = await manager.acquire('task-b')
    expect(first).toBe(again)
    expect(first.context).not.toBe(second.context)
    await manager.release('task-a')
    await manager.closeAll()
  })

  it('applies launch and context options', async () => {
    const launch: unknown[] = []
    const contextOptions: unknown[] = []
    let actionTimeout = 0
    const browser = {
      isConnected: () => true,
      close: async () => undefined,
      newContext: async (options: unknown) => {
        contextOptions.push(options)
        return {
          newPage: async () => ({}),
          close: async () => undefined,
          setDefaultTimeout: (value: number) => {
            actionTimeout = value
          },
          setDefaultNavigationTimeout: () => undefined,
        }
      },
    } as unknown as Browser
    const manager = new BrowserSessionManager({
      provider: {
        resolve: async (config) => {
          launch.push(config)
          return { browser, kind: 'firefox' }
        },
      },
    })
    await manager.acquire('task', {
      browserName: 'firefox',
      channel: 'msedge',
      executablePath: 'C:/firefox.exe',
      args: ['--no-sandbox'],
      proxy: { server: 'http://proxy:3128' },
      viewport: { width: 1280, height: 720 },
      locale: 'zh-CN',
      userAgent: 'agent',
      permissions: ['clipboard-read'],
      serviceWorkers: 'block',
      actionTimeoutMs: 5000,
    })
    expect(launch[0]).toMatchObject({
      browserName: 'firefox',
      channel: 'msedge',
      executablePath: 'C:/firefox.exe',
      args: ['--no-sandbox'],
      proxy: { server: 'http://proxy:3128' },
    })
    expect(contextOptions[0]).toMatchObject({
      viewport: { width: 1280, height: 720 },
      locale: 'zh-CN',
      userAgent: 'agent',
      permissions: ['clipboard-read'],
      serviceWorkers: 'block',
    })
    expect(actionTimeout).toBe(5000)
    await manager.closeAll()
  })

  it('recreates a session when browser visibility options change', async () => {
    const headlessHistory: boolean[] = []
    const manager = new BrowserSessionManager({
      provider: {
        resolve: async (config) => {
          headlessHistory.push(config.headless)
          return { browser: fakeBrowser(), kind: 'chrome' }
        },
      },
    })
    const hidden = await manager.acquire('task', { headless: true })
    expect(hidden.headless).toBe(true)
    const visible = await manager.acquire('task', { headless: false })
    expect(visible).not.toBe(hidden)
    expect(visible.headless).toBe(false)
    expect(headlessHistory).toEqual([true, false])
    const again = await manager.acquire('task', { headless: false })
    expect(again).toBe(visible)
    expect(headlessHistory).toEqual([true, false])
    await manager.closeAll()
  })

  it('releases a context without closing the shared browser', async () => {
    let browserClosed = false
    const browser = {
      isConnected: () => true,
      close: async () => {
        browserClosed = true
      },
      newContext: async () => ({
        newPage: async () => ({}),
        close: async () => undefined,
      }),
    } as unknown as Browser
    const manager = new BrowserSessionManager({
      provider: { resolve: async () => ({ browser, kind: 'chromium' }) },
    })
    const session = await manager.acquire('task')
    await manager.release('task')
    expect(manager.get('task')).toBeUndefined()
    expect(browserClosed).toBe(false)
    expect(session.kind).toBe('chromium')
  })
})
