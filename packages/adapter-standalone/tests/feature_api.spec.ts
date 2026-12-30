import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FeatureLibraryService,
  sitePageFeatureKey,
} from '@datamarten/feature-library'
import {
  startStandaloneServer,
  type StandaloneServerHandle,
} from '../src/index.ts'

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function startWithFeatures(): Promise<{
  service: FeatureLibraryService
  server: StandaloneServerHandle
}> {
  const dir = mkdtempSync(join(tmpdir(), 'dm-feature-api-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const service = new FeatureLibraryService({
    dbPath: join(dir, 'features.sqlite'),
  })
  cleanups.push(() => service.close())
  const server = await startStandaloneServer({ featureLibrary: service })
  cleanups.push(() => server.close())
  return { service, server }
}

describe('feature library API', () => {
  it('lists, stores, reads, deletes, and looks up features', async () => {
    const { server } = await startWithFeatures()
    const headers = {
      authorization: `Bearer ${server.token}`,
      'content-type': 'application/json',
    }
    const key = sitePageFeatureKey(
      'https://example.com/notices',
      'transition',
    )
    const putResponse = await fetch(
      `${server.url}/v1/features/${encodeURIComponent(key)}`,
      {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          content: { selectors: { list: '.notice-list' } },
        }),
      },
    )
    expect(putResponse.status).toBe(201)
    const putBody = (await putResponse.json()) as any
    expect(putBody.created).toBe(true)

    const listResponse = await fetch(`${server.url}/v1/features?query=notice`, {
      headers,
    })
    expect(listResponse.status).toBe(200)
    const listBody = (await listResponse.json()) as any
    expect(listBody.total).toBe(1)
    expect(listBody.features[0].featureKey).toBe(key)

    const lookupResponse = await fetch(`${server.url}/v1/features/lookup`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ url: 'https://example.com/notices' }),
    })
    const lookupBody = (await lookupResponse.json()) as any
    expect(lookupBody.features[0].parsed).toEqual({
      selectors: { list: '.notice-list' },
    })

    const getResponse = await fetch(
      `${server.url}/v1/features/${encodeURIComponent(key)}`,
      { headers },
    )
    expect(getResponse.status).toBe(200)
    expect(((await getResponse.json()) as any).feature.featureKey).toBe(key)

    const deleteResponse = await fetch(
      `${server.url}/v1/features/${encodeURIComponent(key)}`,
      { method: 'DELETE', headers },
    )
    expect(deleteResponse.status).toBe(200)
    const missing = await fetch(
      `${server.url}/v1/features/${encodeURIComponent(key)}`,
      { headers },
    )
    expect(missing.status).toBe(404)
  })

  it('exports and imports a whole SQLite feature database', async () => {
    const first = await startWithFeatures()
    const headers = {
      authorization: `Bearer ${first.server.token}`,
      'content-type': 'application/json',
    }
    const key = 'site:example.com|/notices|transition'
    await fetch(
      `${first.server.url}/v1/features/${encodeURIComponent(key)}`,
      {
        method: 'PUT',
        headers,
        body: JSON.stringify({ content: { selectors: { list: '#source' } } }),
      },
    )
    const exportResponse = await fetch(
      `${first.server.url}/v1/features/export`,
      { headers },
    )
    expect(exportResponse.status).toBe(200)
    expect(exportResponse.headers.get('content-type')).toContain('sqlite')
    const bytes = Buffer.from(await exportResponse.arrayBuffer())
    expect(bytes.subarray(0, 15).toString('utf8')).toBe('SQLite format 3')

    const second = await startWithFeatures()
    const secondHeaders = { authorization: `Bearer ${second.server.token}` }
    await fetch(
      `${second.server.url}/v1/features/${encodeURIComponent(key)}`,
      {
        method: 'PUT',
        headers: { ...secondHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          content: { selectors: { detail: '#local' } },
        }),
      },
    )
    const importResponse = await fetch(
      `${second.server.url}/v1/features/import`,
      {
        method: 'POST',
        headers: {
          ...secondHeaders,
          'content-type': 'application/vnd.sqlite3',
        },
        body: bytes,
      },
    )
    expect(importResponse.status).toBe(200)
    expect(((await importResponse.json()) as any).summary).toEqual({
      added: 0,
      updated: 1,
      invalid: 0,
      total: 1,
    })
    const merged = second.service.get(key)
    expect(JSON.parse(merged!.content)).toEqual({
      selectors: { list: '#source', detail: '#local' },
    })
  })

  it('returns 503 when no feature library is configured', async () => {
    const server = await startStandaloneServer()
    cleanups.push(() => server.close())
    const response = await fetch(`${server.url}/v1/features`, {
      headers: { authorization: `Bearer ${server.token}` },
    })
    expect(response.status).toBe(503)
  })

  it('routes feature-library AI chat sessions through an injected bridge', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dm-feature-chat-api-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const service = new FeatureLibraryService({
      dbPath: join(dir, 'features.sqlite'),
    })
    const events: Array<{ seq: number; type: string; [key: string]: unknown }> = []
    const sent: Array<{ sessionId: string; text: string }> = []
    const server = await startStandaloneServer({
      featureLibrary: service,
      featureChat: {
        async create() {
          return { sessionId: 'feature-session-1' }
        },
        async send(sessionId, text) {
          sent.push({ sessionId, text })
          events.push({ seq: 1, type: 'status', state: 'idle' })
        },
        poll(_sessionId, afterSeq) {
          return events.filter((event) => event.seq > afterSeq)
        },
        subscribe() {
          return () => undefined
        },
        async stop() {},
        async model() {
          return { provider: 'mock', model: 'mock' }
        },
        async selectModel(_sessionId, selection) {
          return selection
        },
        async close() {},
      },
    })
    cleanups.push(() => server.close())
    const headers = {
      authorization: `Bearer ${server.token}`,
      'content-type': 'application/json',
    }
    const createResponse = await fetch(
      `${server.url}/v1/features/chat/sessions`,
      { method: 'POST', headers, body: JSON.stringify({}) },
    )
    expect(createResponse.status).toBe(201)
    expect(await createResponse.json()).toEqual({
      ok: true,
      sessionId: 'feature-session-1',
    })
    const sendResponse = await fetch(
      `${server.url}/v1/features/chat/sessions/feature-session-1/messages`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: '查看特征库' }),
      },
    )
    expect(sendResponse.status).toBe(202)
    expect(sent).toEqual([
      { sessionId: 'feature-session-1', text: '查看特征库' },
    ])
    const pollResponse = await fetch(
      `${server.url}/v1/features/chat/sessions/feature-session-1/events/poll?after=0`,
      { headers },
    )
    expect(((await pollResponse.json()) as any).events).toHaveLength(1)
  })
})
