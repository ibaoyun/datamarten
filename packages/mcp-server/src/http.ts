/** Streamable HTTP MCP endpoint backed by one shared DataMarten service core. */

import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node'
import type { McpServer } from '@modelcontextprotocol/server'
import type { AuthoringService } from '@datamarten/planner'
import type { WorkflowService } from '@datamarten/service'
import { createDataMartenMcpServer } from './index.ts'

export interface DataMartenMcpHttpOptions {
  service: WorkflowService
  authoringService?: AuthoringService
  name?: string
  version?: string
}

interface SessionRecord {
  server: McpServer
  transport: NodeStreamableHTTPServerTransport
}

export interface DataMartenMcpHttpHandler {
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>
  close(): Promise<void>
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  if (res.headersSent) return
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

/**
 * Create a stateful Streamable HTTP MCP handler.
 *
 * Each MCP client session gets its own server/transport pair, but every
 * server shares the same DataMarten service core. Sessions are removed on
 * DELETE or handler close.
 */
export function createDataMartenMcpHttpHandler(
  options: DataMartenMcpHttpOptions,
): DataMartenMcpHttpHandler {
  const sessions = new Map<string, SessionRecord>()

  const createSession = async (): Promise<SessionRecord> => {
    let record!: SessionRecord
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (sessionId) => {
        sessions.set(sessionId, record)
      },
      onsessionclosed: (sessionId) => {
        sessions.delete(sessionId)
        void record.server.close().catch(() => undefined)
      },
    })
    const server = createDataMartenMcpServer({
      service: options.service,
      ...(options.authoringService !== undefined
        ? { authoringService: options.authoringService }
        : {}),
      ...(options.name !== undefined ? { name: options.name } : {}),
      ...(options.version !== undefined ? { version: options.version } : {}),
    })
    record = { server, transport }
    transport.onclose = () => {
      if (transport.sessionId !== undefined) {
        sessions.delete(transport.sessionId)
      }
    }
    await server.connect(transport)
    return record
  }

  return {
    async handle(req, res) {
      const rawSessionId = req.headers['mcp-session-id']
      const sessionId = Array.isArray(rawSessionId)
        ? rawSessionId[0]
        : rawSessionId
      let record =
        sessionId !== undefined && sessionId.length > 0
          ? sessions.get(sessionId)
          : undefined
      if (record === undefined && sessionId !== undefined && sessionId.length > 0) {
        sendJson(res, 404, {
          jsonrpc: '2.0',
          error: { code: -32001, message: 'MCP session not found' },
          id: null,
        })
        return
      }
      let temporary = false
      if (record === undefined) {
        if (req.method !== 'POST') {
          sendJson(res, 400, {
            jsonrpc: '2.0',
            error: { code: -32000, message: 'MCP session header is required' },
            id: null,
          })
          return
        }
        record = await createSession()
        temporary = true
      }
      try {
        await record.transport.handleRequest(req, res)
      } catch (error) {
        if (!res.headersSent) {
          sendJson(res, 500, {
            jsonrpc: '2.0',
            error: {
              code: -32603,
              message: error instanceof Error ? error.message : String(error),
            },
            id: null,
          })
        } else if (!res.writableEnded) {
          res.end()
        }
      } finally {
        if (temporary && record.transport.sessionId === undefined) {
          await record.server.close().catch(() => undefined)
        }
      }
    },
    async close() {
      const records = [...sessions.values()]
      sessions.clear()
      await Promise.all(
        records.map((record) => record.server.close().catch(() => undefined)),
      )
    },
  }
}
