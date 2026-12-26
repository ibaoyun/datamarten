/**
 * Loopback bootstrap endpoint for the Harness client.
 *
 * The API and editor ports and the bearer token are random per launch. The
 * client fetches this fixed loopback URL to learn them. Requests must carry a
 * local Harness/desktop Origin and responses are CORS-restricted to it.
 */

import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import type { AddressInfo } from 'node:net'

export interface BootstrapConfig {
  editorUrl: string
  /** Optional Flutter dev-server URL the client may prefer when reachable. */
  devEditorUrl?: string
  apiUrl: string
  token: string
}

export interface BootstrapServerHandle {
  url: string
  port: number
  close(): Promise<void>
}

function isAllowedOrigin(origin: string | undefined): origin is string {
  if (origin === undefined || origin.length === 0) return false
  if (origin === 'null') return true
  try {
    const url = new URL(origin)
    if (url.protocol === 'dsh-app:') return true
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
    )
  } catch {
    return false
  }
}

/** Start the fixed-loopback bootstrap endpoint. */
export async function startBootstrapServer(
  config: BootstrapConfig,
  port = 8767,
  host = '127.0.0.1',
): Promise<BootstrapServerHandle> {
  const server: Server = createServer(
    (request: IncomingMessage, response: ServerResponse) => {
      const origin = request.headers.origin
      if (request.method === 'OPTIONS') {
        if (!isAllowedOrigin(origin)) {
          response.writeHead(403)
          response.end()
          return
        }
        response.writeHead(204, {
          'access-control-allow-origin': origin,
          'access-control-allow-methods': 'GET, OPTIONS',
          'access-control-allow-headers': 'content-type',
          vary: 'origin',
        })
        response.end()
        return
      }
      if (request.method !== 'GET' || request.url !== '/bootstrap') {
        response.writeHead(404)
        response.end()
        return
      }
      if (!isAllowedOrigin(origin)) {
        response.writeHead(403, {
          'content-type': 'application/json; charset=utf-8',
          vary: 'origin',
        })
        response.end(
          JSON.stringify({
            ok: false,
            error: {
              code: 'origin-not-allowed',
              message: 'bootstrap is limited to local Harness origins',
            },
          }),
        )
        return
      }
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': origin,
        vary: 'origin',
      })
      response.end(JSON.stringify({ ok: true, ...config }))
    },
  )
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address() as AddressInfo
  return {
    url: `http://${host}:${address.port}/bootstrap`,
    port: address.port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
      }),
  }
}
