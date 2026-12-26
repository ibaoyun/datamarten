/** Minimal loopback static server for the Flutter Web editor build. */

import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'

export interface StaticServerOptions {
  rootDir: string
  port?: number
  host?: string
}

export interface StaticServerHandle {
  url: string
  port: number
  close(): Promise<void>
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

/** Serve one built Flutter Web directory on 127.0.0.1. */
export async function startStaticServer(
  options: StaticServerOptions,
): Promise<StaticServerHandle> {
  const root = resolve(options.rootDir)
  if (!existsSync(join(root, 'index.html'))) {
    throw new Error(
      `web root ${root} does not contain index.html; run: (cd flutter && flutter build web --release)`,
    )
  }
  const host = options.host ?? '127.0.0.1'
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    throw new Error('the editor server binds to loopback only')
  }
  const server: Server = createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD' })
      response.end('method not allowed')
      return
    }
    const url = new URL(request.url ?? '/', `http://${host}`)
    let pathname: string
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      response.writeHead(400)
      response.end('invalid path')
      return
    }
    const relative = normalize(pathname).replace(/^([/\\])+/u, '')
    let file = resolve(root, relative)
    if (!file.startsWith(`${root}${sep}`) && file !== root) {
      response.writeHead(403)
      response.end('forbidden')
      return
    }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      file = join(root, 'index.html')
    }
    const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'
    const stat = statSync(file)
    response.writeHead(200, {
      'content-type': type,
      'content-length': stat.size,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    if (request.method === 'HEAD') {
      response.end()
      return
    }
    createReadStream(file).pipe(response)
  })

  await new Promise<void>((resolve) => {
    server.listen(options.port ?? 0, host, resolve)
  })
  const address = server.address()
  if (address == null || typeof address === 'string') {
    server.close()
    throw new Error('static server failed to bind')
  }
  return {
    url: `http://${host}:${address.port}`,
    port: address.port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections?.()
      }),
  }
}
