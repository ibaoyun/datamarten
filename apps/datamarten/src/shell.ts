/** Standalone shell: runtime API + Flutter Web editor + optional browser open. */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ServeHandle } from './server.ts'
import { startRuntimeServer, type ServeOptions } from './server.ts'
import {
  startStaticServer,
  type StaticServerHandle,
} from '@datamarten/adapter-standalone'

export interface ShellOptions extends ServeOptions {
  webRoot?: string
  webPort?: number
  /** Open the default browser. Defaults to true. */
  open?: boolean
}

export interface ShellHandle {
  runtime: ServeHandle
  web: StaticServerHandle
  editorUrl: string
  close(): Promise<void>
}

/** Start the kernel, serve the editor, and return the URL. */
export async function startStandaloneShell(
  options: ShellOptions = {},
): Promise<ShellHandle> {
  const runtime = await startRuntimeServer(options)
  const webRoot = resolveWebRoot(options.webRoot)
  const web = await startStaticServer({
    rootDir: webRoot,
    ...(options.webPort !== undefined ? { port: options.webPort } : {}),
  })
  const editorUrl =
    `${web.url}/?api=${encodeURIComponent(runtime.server.url)}` +
    `&token=${encodeURIComponent(runtime.server.token)}`
  if (options.open !== false) openBrowser(editorUrl)
  return {
    runtime,
    web,
    editorUrl,
    close: async () => {
      await web.close()
      await runtime.server.close()
    },
  }
}

/** Resolve the editor build directory from explicit/env/default candidates. */
export function resolveWebRoot(explicit?: string): string {
  const repositoryWebRoot = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '..', '..', '..', 'flutter', 'build', 'web',
  )
  const candidates = [
    explicit,
    process.env.DATAMARTEN_WEB_ROOT,
    repositoryWebRoot,
    join(process.cwd(), 'flutter', 'build', 'web'),
    join(process.cwd(), 'build', 'web'),
    join(dirname(process.execPath), 'web'),
  ].filter((candidate): candidate is string => candidate !== undefined)
  for (const candidate of candidates) {
    const root = resolve(candidate)
    if (existsSync(join(root, 'index.html'))) return root
  }
  throw new Error(
    'Flutter Web editor build not found; run: (cd flutter && flutter build web --release), or pass --web-root',
  )
}

function openBrowser(url: string): void {
  const [command, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]
  const child = spawn(command, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  child.unref()
}
