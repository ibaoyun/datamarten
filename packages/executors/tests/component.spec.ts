import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  NodeUpgradeRegistry,
  WORKFLOW_SCHEMA_VERSION,
  createNodeInstance,
  upgradeWorkflowNodes,
  type NodeExecutorContext,
  type NodeInstance,
  type Workflow,
} from '@datamarten/core'
import {
  ComponentExecutor,
  ComponentManager,
  ComponentStore,
  NodeExecutorRegistry,
} from '../src/index.ts'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function tempDir(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'datamarten-components-'))
  cleanups.push(async () => {
    await rm(directory, { recursive: true, force: true })
  })
  return directory
}

function context(
  nodeType: Parameters<typeof createNodeInstance>[0],
  input: Record<string, unknown>,
): NodeExecutorContext {
  return {
    node: createNodeInstance(nodeType, { id: 'node-component' }),
    input,
    properties: {},
    signal: new AbortController().signal,
    runContext: {
      runId: 'run-1',
      taskId: 'task-1',
      workflowId: 'workflow-1',
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {},
      variables: {},
    },
  }
}

describe('component store and manager', () => {
  it('creates, lists, updates, executes, and removes a component', async () => {
    const directory = await tempDir()
    const capabilities = new CapabilityRegistry()
    const executors = new NodeExecutorRegistry()
    const changes: string[] = []
    const manager = new ComponentManager({
      directory,
      capabilities,
      executors: [executors],
      onChange: (change) => changes.push(`${change.action}:${change.id}`),
    })

    await manager.refresh()
    expect(await manager.list()).toEqual([])

    const detail = await manager.create({
      id: 'greeter',
      title: '问候语',
      description: '根据名称生成问候语。',
      input: {
        fields: [
          {
            name: 'name',
            valueType: 'string',
            required: true,
            title: '名称',
            description: '要问候的名字。',
          },
        ],
      },
      output: {
        fields: [
          {
            name: 'greeting',
            valueType: 'string',
            title: '问候语',
          },
        ],
      },
      script:
        "const args = JSON.parse(process.env.DATAMARTEN_ARGS ?? '{}')\nconsole.log(JSON.stringify({ greeting: `hello ${args.name}` }))",
    })

    expect(detail.typeKey).toBe('component.greeter')
    expect(detail.id).toBe('greeter')
    const source = await readFile(join(directory, 'greeter.mjs'), 'utf8')
    expect(source).toContain('@datamarten-component')
    expect(source).toContain('"id": "greeter"')

    const nodeType = capabilities.require('component.greeter')
    expect(nodeType.category).toBe('component')
    expect(nodeType.tags).toContain('component')
    expect(nodeType.input.fields[0]?.title).toBe('名称')
    expect(executors.get('component.greeter')).toBeInstanceOf(ComponentExecutor)

    const executor = executors.get('component.greeter')!
    const result = await executor.execute(
      context(nodeType, { name: 'marten' }),
    )
    expect(result).toEqual({ greeting: 'hello marten' })

    await manager.update('greeter', {
      title: '新的问候语',
      script:
        "console.log(JSON.stringify({ greeting: 'updated' }))",
    })
    expect(capabilities.require('component.greeter').title).toBe('新的问候语')
    expect(
      await executors
        .get('component.greeter')!
        .execute(context(nodeType, { name: 'x' })),
    ).toEqual({ greeting: 'updated' })

    const listed = await manager.list()
    expect(listed).toHaveLength(1)
    expect(listed[0]?.title).toBe('新的问候语')
    expect(listed[0]?.script).toBeUndefined()

    expect(changes).toEqual(['created:greeter', 'updated:greeter'])
    expect(await manager.remove('greeter')).toBe(true)
    expect(capabilities.get('component.greeter')).toBeUndefined()
    expect(executors.get('component.greeter')).toBeUndefined()
    expect(await manager.remove('greeter')).toBe(false)
  })


  it('supports declarative component schema migrations', async () => {
    const directory = await tempDir()
    const capabilities = new CapabilityRegistry()
    const executors = new NodeExecutorRegistry()
    const upgrades = new NodeUpgradeRegistry()
    const manager = new ComponentManager({
      directory,
      capabilities,
      executors: [executors],
      nodeUpgrades: upgrades,
    })
    await manager.create({
      id: 'greeter',
      title: 'Greeter',
      description: 'Greets.',
      version: 2,
      migrations: [
        {
          from: 1,
          to: 2,
          renameInputs: { oldName: 'name' },
          renameOutputs: { oldText: 'text' },
        },
      ],
      input: {
        fields: [{ name: 'name', valueType: 'string' }],
      },
      output: {
        fields: [{ name: 'text', valueType: 'string' }],
      },
      script: 'console.log(JSON.stringify({ text: "ok" }))',
    })
    expect(upgrades.validate(capabilities)).toEqual([])
    const legacy: NodeInstance = {
      id: 'greeter-node',
      typeKey: 'component.greeter',
      name: 'Greeter',
      version: 1,
      input: {
        id: 'greeter-node/input',
        name: 'input',
        valueType: 'object',
        children: [
          {
            id: 'old-input',
            name: 'oldName',
            valueType: 'string',
            value: 'Ada',
            children: [],
          },
        ],
      },
      output: {
        id: 'greeter-node/output',
        name: 'output',
        valueType: 'object',
        children: [
          {
            id: 'old-output',
            name: 'oldText',
            valueType: 'string',
            children: [],
          },
        ],
      },
      properties: {
        id: 'greeter-node/properties',
        name: 'properties',
        valueType: 'object',
        children: [],
      },
      errorAction: 'pause',
      resumeAction: 'rerunCurrent',
    }
    const workflow: Workflow = {
      id: 'wf',
      name: 'Workflow',
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      nodes: { 'greeter-node': legacy },
      connections: {},
    }
    const result = upgradeWorkflowNodes(workflow, capabilities, upgrades)
    expect(result.issues).toEqual([])
    expect(result.changed).toBe(true)
    expect(workflow.nodes['greeter-node']?.version).toBe(2)
    expect(workflow.nodes['greeter-node']?.input.children[0]?.name).toBe('name')
    expect(workflow.nodes['greeter-node']?.output.children[0]?.name).toBe('text')

    await expect(
      manager.create({
        id: 'broken',
        title: 'Broken',
        description: 'Broken.',
        version: 2,
        script: 'console.log(JSON.stringify({}))',
      }),
    ).rejects.toThrow(/requires migrations/)
  })

  it('rejects invalid metadata and skips broken files while listing', async () => {
    const directory = await tempDir()
    const store = new ComponentStore({ directory })
    await expect(
      store.save({ id: 'Bad Id', script: 'console.log("{}")' }),
    ).rejects.toThrow(/invalid component id/)

    const valid = `/* @datamarten-component
{"id":"valid","title":"Valid","description":"Valid component","input":{"fields":[]},"output":{"fields":[]}}
*/
console.log(JSON.stringify({ ok: true }))
`
    await writeFile(join(directory, 'valid.mjs'), valid, 'utf8')
    await writeFile(join(directory, 'broken.mjs'), 'console.log(1)', 'utf8')
    const records = await store.list()
    expect(records.map((record) => record.id)).toEqual(['valid'])
  })

  it('reports script failures and non-object stdout', async () => {
    const directory = await tempDir()
    const capabilities = new CapabilityRegistry()
    const executors = new NodeExecutorRegistry()
    const manager = new ComponentManager({
      directory,
      capabilities,
      executors: [executors],
    })
    await manager.create({
      id: 'failing',
      title: '失败组件',
      description: '总是失败。',
      script: "console.error('boom'); process.exit(2)",
    })
    const nodeType = capabilities.require('component.failing')
    await expect(
      executors
        .get('component.failing')!
        .execute(context(nodeType, {})),
    ).rejects.toThrow(/exited with code 2: boom/)

    await manager.create({
      id: 'scalar',
      title: '非对象输出',
      description: '输出标量。',
      script: 'console.log("42")',
    })
    const scalarType = capabilities.require('component.scalar')
    await expect(
      executors
        .get('component.scalar')!
        .execute(context(scalarType, {})),
    ).rejects.toThrow(/must print one JSON object/)
  })
})
