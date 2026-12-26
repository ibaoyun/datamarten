import { describe, expect, it } from 'vitest'
import { startStandaloneServer } from '../src/index.ts'

describe('standalone runtime API', () => {
  it('binds loopback only and generates a launch token', async () => {
    await expect(
      startStandaloneServer({ host: '0.0.0.0' }),
    ).rejects.toThrow(/loopback/)
    const server = await startStandaloneServer()
    try {
      expect(server.host).toBe('127.0.0.1')
      expect(server.port).toBeGreaterThan(0)
      expect(server.token.length).toBeGreaterThan(20)
    } finally {
      await server.close()
    }
  })

  it('requires the launch token', async () => {
    const server = await startStandaloneServer()
    try {
      const response = await fetch(`${server.url}/health`)
      expect(response.status).toBe(401)
      expect(await response.json()).toEqual({ ok: false, error: 'unauthorized' })
    } finally {
      await server.close()
    }
  })

  it('serves the injected model catalog', async () => {
    const server = await startStandaloneServer({
      modelCatalog: {
        async list() {
          return [
            {
              provider: 'mock',
              id: 'mock-model',
              name: 'Mock Model',
            },
          ]
        },
      },
    })
    try {
      const unauthorized = await fetch(`${server.url}/v1/models`)
      expect(unauthorized.status).toBe(401)
      const response = await fetch(`${server.url}/v1/models`, {
        headers: { authorization: `Bearer ${server.token}` },
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        ok: true,
        models: [
          { provider: 'mock', id: 'mock-model', name: 'Mock Model' },
        ],
      })
    } finally {
      await server.close()
    }
  })

  it('serves health and hello without Harness', async () => {
    const server = await startStandaloneServer()
    try {
      const headers = { authorization: `Bearer ${server.token}` }
      const health = await fetch(`${server.url}/health`, { headers })
      expect(health.status).toBe(200)
      expect(await health.json()).toMatchObject({
        ok: true,
        service: 'datamarten',
        harness: false,
      })

      const hello = await fetch(`${server.url}/v1/hello`, { headers })
      expect(hello.status).toBe(200)
      expect(await hello.json()).toMatchObject({
        ok: true,
        message: 'Hello DataMarten',
        harness: false,
      })

      const missing = await fetch(`${server.url}/nope`, { headers })
      expect(missing.status).toBe(404)
    } finally {
      await server.close()
    }
  })
})
