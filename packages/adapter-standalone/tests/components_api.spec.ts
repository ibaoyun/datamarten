import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { registerBuiltinNodes } from '@datamarten/builtin'
import { CapabilityRegistry, type TaskDocumentStore } from '@datamarten/core'
import {
  ComponentManager,
  NodeExecutorRegistry,
  type ComponentWriteInput,
} from '@datamarten/executors'
import { WorkflowService } from '@datamarten/service'
import {
  startStandaloneServer,
  type StandaloneServerHandle,
} from '../src/index.ts'

class MemoryStore implements TaskDocumentStore {
  private readonly documents = new Map<string, string>()
  async read(taskId: string): Promise<string | undefined> {
    return this.documents.get(taskId)
  }
  async write(taskId: string, content: string): Promise<void> {
    this.documents.set(taskId, content)
  }
  async delete(taskId: string): Promise<boolean> {
    return this.documents.delete(taskId)
  }
  async list(): Promise<string[]> {
    return [...this.documents.keys()].sort()
  }
}

let server: StandaloneServerHandle | undefined
let root: string | undefined

afterEach(async () => {
  if (server !== undefined) await server.close()
  server = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function call(
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${server!.url}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${server!.token}`,
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  })
  return { status: response.status, body: await response.json() }
}

describe('components API', () => {
  it('creates, lists, updates, refreshes, and deletes components', async () => {
    root = await mkdtemp(join(tmpdir(), 'datamarten-components-api-'))
    const capabilities = new CapabilityRegistry()
    registerBuiltinNodes(capabilities)
    const executors = new NodeExecutorRegistry()
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities,
    })
    const events: string[] = []
    const componentManager = new ComponentManager({
      directory: join(root, 'components'),
      capabilities,
      executors: [executors],
      onChange: (change) => {
        events.push(`${change.action}:${change.id}`)
        service.events.publish({ type: 'component.changed', payload: change })
      },
    })
    await componentManager.refresh()
    server = await startStandaloneServer({
      workflowService: service,
      components: {
        directory: componentManager.directory,
        list: () => componentManager.list(),
        get: (id) => componentManager.get(id),
        create: (input) =>
          componentManager.create(input as unknown as ComponentWriteInput),
        update: (id, patch) =>
          componentManager.update(
            id,
            patch as unknown as Partial<Omit<ComponentWriteInput, 'id'>>,
          ),
        remove: (id) => componentManager.remove(id),
        refresh: () => componentManager.refresh({ notify: true }),
      },
    })

    const created = await call('/v1/components', {
      method: 'POST',
      body: JSON.stringify({
        id: 'echo',
        title: '回显',
        description: '回显输入参数。',
        inputFields: [
          { name: 'value', valueType: 'string', title: '值', required: true },
        ],
        outputFields: [{ name: 'value', valueType: 'string' }],
        script:
          'const args = JSON.parse(process.env.DATAMARTEN_ARGS ?? "{}")\nconsole.log(JSON.stringify({ value: args.value }))',
      }),
    })
    expect(created.status).toBe(201)
    expect(created.body.component.typeKey).toBe('component.echo')
    expect(created.body.component.input.fields[0]?.title).toBe('值')
    expect(capabilities.get('component.echo')?.category).toBe('component')
    expect(executors.has('component.echo')).toBe(true)
    const node = service.createNode('component.echo')
    expect(node.typeKey).toBe('component.echo')
    expect(node.input.children.find((child) => child.name === 'value')?.title).toBe('值')

    const listed = await call('/v1/components')
    expect(listed.status).toBe(200)
    expect(listed.body.components.map((item: { id: string }) => item.id)).toEqual([
      'echo',
    ])

    const detail = await call('/v1/components/echo')
    expect(detail.status).toBe(200)
    expect(detail.body.component.script).toContain('DATAMARTEN_ARGS')

    const updated = await call('/v1/components/echo', {
      method: 'PUT',
      body: JSON.stringify({ title: '新回显' }),
    })
    expect(updated.status).toBe(200)
    expect(updated.body.component.title).toBe('新回显')
    expect(capabilities.get('component.echo')?.title).toBe('新回显')

    const invalid = await call('/v1/components', {
      method: 'POST',
      body: JSON.stringify({ id: 'Bad Id', script: 'console.log("{}")' }),
    })
    expect(invalid.status).toBe(400)

    const removed = await call('/v1/components/echo', { method: 'DELETE' })
    expect(removed.status).toBe(200)
    expect(capabilities.get('component.echo')).toBeUndefined()
    expect(executors.has('component.echo')).toBe(false)
    expect(events).toEqual(['created:echo', 'updated:echo', 'deleted:echo'])
  })
})
