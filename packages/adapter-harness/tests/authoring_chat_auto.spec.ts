import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import {
  LlmAdapter,
  type GenerateOptions,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import ExcelJS from 'exceljs'
import { afterEach, describe, expect, it } from 'vitest'
import { GLOBAL_MEMORY_TASK_ID } from '@datamarten/core'
import { FileTaskMemoryStore } from '@datamarten/storage'
import { sitePageFeatureKey } from '@datamarten/feature-library'
import { apply } from '../src/index.ts'
import { HarnessAuthoringChat } from '../src/authoring_chat.ts'

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

class MockAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  constructor(private readonly replies: (string | StreamChunk[])[]) {
    super()
  }

  override providerInfo(provider: string) {
    return { id: provider, name: provider }
  }

  override listModels(provider: string) {
    return Promise.resolve([
      {
        provider,
        id: 'mock',
        name: 'Mock',
        inputModalities: ['text'] as const,
      },
    ])
  }

  override resolveModel(
    provider: string,
    model: string,
  ): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({
      provider,
      id: model,
      name: model,
      inputModalities: ['text'],
      context: { contextWindow: 16_384 },
    })
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const reply = this.replies.shift()
    if (reply === undefined) throw new Error('MockAdapter: script exhausted')
    if (Array.isArray(reply)) {
      yield* reply
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: reply }
    yield {
      type: 'block-end',
      index: 0,
      block: { type: 'text', text: reply },
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

function toolCall(id: string, name: string, args: object): StreamChunk[] {
  const argumentsJson = JSON.stringify(args)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    {
      type: 'tool-call-delta',
      index: 0,
      id: id as never,
      name,
      argumentsDelta: argumentsJson,
    },
    {
      type: 'block-end',
      index: 0,
      block: {
        type: 'tool-call',
        id: id as never,
        name,
        arguments: argumentsJson,
      },
    },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

function errorChunks(message: string, code: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    {
      type: 'finish',
      reason: {
        kind: 'error',
        failure: { message, code },
      },
    } as StreamChunk,
  ]
}

const planJson = JSON.stringify({
  goal: '运行脚本生成结果',
  summary: '运行一个确定性脚本。',
  steps: [
    {
      id: 'script',
      title: '运行脚本',
      typeKey: 'script.run',
      reason: '生成固定结果。',
      input: { script: 'console.log("auto")' },
    },
  ],
})

const blueprintJson = JSON.stringify({
  taskType: 'other',
  summary: '运行脚本生成结果。',
  workflows: [
    { role: 'main', name: '主流程', responsibility: '运行脚本生成结果。' },
  ],
  tables: [],
  stages: [],
  assumptions: [],
  openQuestions: [],
})

interface FakeSubagentService {
  provider?: {
    name: string
    start(request: {
      prompt: ReadonlyArray<{ type?: string; text?: string }>
      parent: unknown
      signal: AbortSignal
      label?: string
    }): Promise<{
      id: string
      result: Promise<{
        output: ReadonlyArray<{ type: string; text?: string }>
        structured?: unknown
        diagnostic?: string
        stopReason: string
      }>
      dispose(): Promise<void>
    }>
  }
  starts: number
  registerProvider(provider: NonNullable<FakeSubagentService['provider']>): () => void
  startActivation(spec: {
    prompt: ReadonlyArray<{ type?: string; text?: string }>
    parent: unknown
    signal: AbortSignal
    label?: string
  }): Promise<{
    childId: string
    result: Promise<{
      output: ReadonlyArray<{ type: string; text?: string }>
      structured?: unknown
      diagnostic?: string
      stopReason: string
    }>
    dispose(): Promise<void>
  }>
}

async function setup(
  replies: (string | StreamChunk[])[],
  options: {
    subagents?: boolean
    root?: string
    browserSessionManager?: unknown
    pwProfilesDir?: string
    webApiService?: unknown
  } = {},
) {
  const root =
    options.root ?? (await mkdtemp(join(tmpdir(), 'datamarten-chat-auto-')))
  const dataDir = join(root, 'tasks')
  const ctx = new Context()
  cleanups.push(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  })
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(JsonlSessionPersistence, {
    root: join(root, 'sessions'),
    compression: 'none',
  })
  await mountAgentLoopTestHarness(ctx)
  ctx.provide('agentDefaultModel', {
    currentSelection: () => ({ provider: 'mock', model: 'mock' }),
  } as never)
  const adapter = new MockAdapter(replies)
  ctx.llm.registerAdapter(['mock'], adapter)
  await ctx.plugin({
    name: 'datamarten-chat-auto-test',
    inject: ['agents', 'llm', 'tools'],
    apply: (inner: Context) => apply(inner, { dataDir }),
  })
  let fakeSubagents: FakeSubagentService | undefined
  if (options.subagents === true) {
    fakeSubagents = {
      starts: 0,
      registerProvider(provider) {
        this.provider = provider
        return () => {
          this.provider = undefined
        }
      },
      async startActivation(spec) {
        this.starts += 1
        const provider = this.provider
        if (provider === undefined) throw new Error('no provider')
        const run = await provider.start({
          prompt: spec.prompt,
          parent: spec.parent,
          signal: spec.signal,
          ...(spec.label !== undefined ? { label: spec.label } : {}),
        })
        return {
          childId: run.id,
          result: run.result,
          dispose: () => run.dispose(),
        }
      },
    }
    ctx.provide('subagents', fakeSubagents as never)
  }
  const chat = new HarnessAuthoringChat(ctx, {
    service: ctx.datamarten.workflowService,
    authoring: ctx.datamarten.authoringService,
    featureLibrary: ctx.datamarten.featureLibrary,
    dataDir,
    ...(options.browserSessionManager !== undefined
      ? { browserSessionManager: options.browserSessionManager as never }
      : {}),
    ...(options.pwProfilesDir !== undefined
      ? { pwProfilesDir: options.pwProfilesDir }
      : {}),
    ...(options.webApiService !== undefined
      ? { webApiService: options.webApiService as never }
      : {}),
  })
  cleanups.push(() => chat.dispose())
  const task = await ctx.datamarten.workflowService.createTask({
    name: 'chat auto',
  })
  return { ctx, chat, task, fakeSubagents, adapter, dataDir }
}

async function waitIdle(
  chat: HarnessAuthoringChat,
  sessionId: string,
): Promise<Array<{ type: string; [key: string]: unknown }>> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const events = chat.poll(sessionId, 0) as Array<{
      type: string
      [key: string]: unknown
    }>
    if (
      events.some(
        (event) => event.type === 'status' && event['state'] === 'idle',
      )
    ) {
      return events
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('chat did not become idle')
}

describe('Harness authoring chat auto apply', () => {
  it('applies a generated plan immediately by default', async () => {
    const { ctx, chat, task } = await setup([
      toolCall('call-plan', 'dm_chat_plan', {
        goal: '运行脚本生成结果',
      }),
      blueprintJson,
      planJson,
      '已完成。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '运行脚本生成结果')
    const events = await waitIdle(chat, info.sessionId)
    const plan = events.find((event) => event.type === 'plan')
    expect(plan?.['autoApplied']).toBe(true)
    expect(events.some((event) => event.type === 'applied')).toBe(true)
    const workflow = await ctx.datamarten.workflowService.getWorkflow(
      task.id,
      task.activeWorkflowId!,
    )
    expect(workflow.nodes).toHaveLength(1)
  })

  it('leaves the plan pending when autoApply is disabled', async () => {
    const { ctx, chat, task } = await setup([
      toolCall('call-plan', 'dm_chat_plan', {
        goal: '运行脚本生成结果',
      }),
      blueprintJson,
      planJson,
      '计划已生成。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '运行脚本生成结果', undefined, {
      workflowId: task.activeWorkflowId,
      autoApply: false,
    })
    const events = await waitIdle(chat, info.sessionId)
    const plan = events.find((event) => event.type === 'plan')
    expect(plan?.['autoApplied']).toBe(false)
    expect(plan?.['applyMode']).toBe('manual')
    expect(events.some((event) => event.type === 'applied')).toBe(false)
    const workflow = await ctx.datamarten.workflowService.getWorkflow(
      task.id,
      task.activeWorkflowId!,
    )
    expect(workflow.nodes).toEqual([])
  })

  it('applies focused node patches directly through the editor tool', async () => {
    const { ctx, chat, task } = await setup([
      toolCall('call-patch', 'dm_chat_patch_workflow', {
        goal: '添加脚本节点',
        operations: [
          {
            op: 'add_node',
            typeKey: 'script.run',
            nodeId: 'node-editor-script',
            name: '生成结果',
            input: { script: 'console.log(1)' },
          },
        ],
      }),
      '已修改。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '添加脚本节点')
    const events = await waitIdle(chat, info.sessionId)
    const result = events.find(
      (event) => event.type === 'tool_result' && event['callId'] === 'call-patch',
    )
    expect(result).toBeDefined()
    const parsed = JSON.parse(String(result?.['text'])) as {
      ok: boolean
      applied: boolean
      revision: number
    }
    expect(parsed.ok).toBe(true)
    expect(parsed.applied).toBe(true)
    expect(parsed.revision).toBe(1)
    expect(events.some((event) => event.type === 'applied')).toBe(true)
    const workflow = await ctx.datamarten.workflowService.getWorkflow(
      task.id,
      task.activeWorkflowId!,
    )
    expect(workflow.nodes.map((node) => node.id)).toEqual([
      'node-editor-script',
    ])
  })

  it('does not apply direct patches when autoApply is off', async () => {
    const { ctx, chat, task } = await setup([
      toolCall('call-patch', 'dm_chat_patch_workflow', {
        operations: [
          {
            op: 'add_node',
            typeKey: 'script.run',
            nodeId: 'node-manual-script',
            input: { script: 'console.log(1)' },
          },
        ],
      }),
      '当前为手动模式。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '添加脚本节点', undefined, {
      workflowId: task.activeWorkflowId,
      autoApply: false,
    })
    const events = await waitIdle(chat, info.sessionId)
    const result = events.find(
      (event) => event.type === 'tool_result' && event['callId'] === 'call-patch',
    )
    expect(result).toBeDefined()
    const parsed = JSON.parse(String(result?.['text'])) as {
      ok: boolean
      applied: boolean
      errorCode: string
    }
    expect(parsed.ok).toBe(false)
    expect(parsed.applied).toBe(false)
    expect(parsed.errorCode).toBe('manual-mode')
    const workflow = await ctx.datamarten.workflowService.getWorkflow(
      task.id,
      task.activeWorkflowId!,
    )
    expect(workflow.nodes).toEqual([])
  })

  it('loads resource tools on demand instead of exposing them all upfront', async () => {
    const { chat, task } = await setup([
      toolCall('call-load', 'dm_chat_load_resource_tools', {
        groups: ['tables'],
      }),
      toolCall('call-list', 'dm_chat_list_tables', {}),
      '资源工具已加载。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '准备查看数据表')
    const events = await waitIdle(chat, info.sessionId)
    const result = events.find(
      (event) => event.type === 'tool_result' && event['callId'] === 'call-load',
    )
    expect(result).toBeDefined()
    const parsed = JSON.parse(String(result?.['text'])) as {
      ok: boolean
      addedTools: string[]
      loadedGroups: string[]
    }
    expect(parsed.ok).toBe(true)
    expect(parsed.addedTools).toContain('dm_chat_list_tables')
    expect(parsed.addedTools).not.toContain('dm_chat_list_webapis')
    expect(parsed.loadedGroups).toEqual(['tables'])
    const listResult = events.find(
      (event) => event.type === 'tool_result' && event['callId'] === 'call-list',
    )
    expect(listResult?.['isError']).toBe(false)
    const listed = JSON.parse(String(listResult?.['text'])) as {
      ok: boolean
      tables: unknown[]
    }
    expect(listed.ok).toBe(true)
    expect(listed.tables).toEqual([])
  })

  it('runs Scout through the Harness subagent service when available', async () => {
    const { ctx, chat, task, fakeSubagents } = await setup(
      [
        toolCall('call-scout', 'dm_chat_scout_related_nodes', {
          question: '分析关联节点',
        }),
        JSON.stringify({
          summary: '流程为空',
          keyNodes: [],
          edges: [],
          focusNodeIds: [],
          missingInfo: [],
          risks: [],
        }),
        '分析完成。',
      ],
      { subagents: true },
    )
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '分析流程')
    const events = await waitIdle(chat, info.sessionId)
    expect(fakeSubagents?.starts).toBe(1)
    const result = events.find(
      (event) => event.type === 'tool_result' && event['callId'] === 'call-scout',
    )
    console.log('WEBAPI_RESULT', result?.text); expect(result?.['isError']).toBe(false)
    const parsed = JSON.parse(String(result?.['text'])) as {
      ok: boolean
      summary: string
    }
    expect(parsed.ok).toBe(true)
    expect(parsed.summary).toBe('流程为空')
  })

  it('runs the Verifier through the Harness subagent service', async () => {
    const { ctx, chat, task, fakeSubagents } = await setup(
      [
        toolCall('call-verify', 'dm_chat_verify_workflow', {}),
        JSON.stringify({
          ok: true,
          summary: '校验通过',
          issues: [],
          suggestions: [],
        }),
        '校验完成。',
      ],
      { subagents: true },
    )
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '校验当前流程')
    const events = await waitIdle(chat, info.sessionId)
    expect(fakeSubagents?.starts).toBe(1)
    const result = events.find(
      (event) => event.type === 'tool_result' && event['callId'] === 'call-verify',
    )
    console.log('WEBAPI_RESULT', result?.text); expect(result?.['isError']).toBe(false)
    const parsed = JSON.parse(String(result?.['text'])) as {
      ok: boolean
      summary: string
      issues: unknown[]
    }
    expect(parsed.ok).toBe(true)
    expect(parsed.summary).toBe('校验通过')
    expect(parsed.issues).toEqual([])
  })
  it('remembers user corrections and injects task memory on later turns', async () => {
    const { chat, task, adapter, dataDir } = await setup([
      toolCall('call-remember', 'dm_chat_remember', {
        kind: 'correction',
        topic: 'playwright',
        content: '网页采集必须使用 Playwright，不要用普通 HTTP',
        priority: 'high',
        source: 'user-correction',
        sourceText: '不要用普通 HTTP，改用 Playwright',
      }),
      '已记住。',
      '好的。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(
      info.sessionId,
      '不对，网页采集应该使用 Playwright，不要用普通 HTTP',
    )
    const firstEvents = await waitIdle(chat, info.sessionId)
    const toolResult = firstEvents.find(
      (event) =>
        event.type === 'tool_result' &&
        event['callId'] === 'call-remember',
    )
    expect(toolResult?.['isError']).toBe(false)
    const store = new FileTaskMemoryStore(dataDir)
    const entries = await store.list(task.id)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      kind: 'correction',
      content: '网页采集必须使用 Playwright，不要用普通 HTTP',
      priority: 'high',
      source: 'user-correction',
    })

    const beforeSeq = Math.max(
      0,
      ...chat.poll(info.sessionId, 0).map((event) => event.seq),
    )
    await chat.send(info.sessionId, '继续')
    for (let attempt = 0; attempt < 500; attempt += 1) {
      const newer = chat.poll(info.sessionId, beforeSeq)
      if (
        newer.some(
          (event) =>
            event.type === 'status' && event['state'] === 'idle',
        )
      ) {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    const serialized = adapter.requests
      .map((request) => JSON.stringify(request))
      .join('\n')
    expect(serialized).toContain('当前任务记忆')
    expect(serialized).toContain('网页采集必须使用 Playwright，不要用普通 HTTP')
  })

  it('auto-captures explicit remember instructions and includes them immediately', async () => {
    const { chat, task, adapter, dataDir } = await setup(['收到。'])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    const message = '记住：标准表名必须是预采集表、结果表、已采集表'
    await chat.send(info.sessionId, message)
    await waitIdle(chat, info.sessionId)
    const store = new FileTaskMemoryStore(dataDir)
    const entries = await store.list(task.id)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      kind: 'emphasis',
      content: '标准表名必须是预采集表、结果表、已采集表',
      priority: 'high',
      source: 'user-explicit',
    })
    const serialized = adapter.requests
      .map((request) => JSON.stringify(request))
      .join('\n')
    expect(serialized).toContain('当前任务记忆')
    expect(serialized).toContain('预采集表、结果表、已采集表')
  })

  it('seeds and injects global memory into chat prompts', async () => {
    const { chat, task, adapter, dataDir } = await setup(['好的。'])
    const store = new FileTaskMemoryStore(dataDir)
    const globalMemories = await store.list(GLOBAL_MEMORY_TASK_ID)
    expect(
      globalMemories.some((entry) =>
        entry.content.includes('Playwright 关闭节点'),
      ),
    ).toBe(true)
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '继续')
    await waitIdle(chat, info.sessionId)
    const serialized = adapter.requests
      .map((request) => JSON.stringify(request))
      .join('\n')
    expect(serialized).toContain('[全局]')
    expect(serialized).toContain('Playwright 关闭节点')
  })

  it('auto-captures explicit global remember instructions', async () => {
    const { chat, task, dataDir } = await setup(['收到。'])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(
      info.sessionId,
      '记住：以后所有任务都只在任务结束时关闭 Playwright，放到全局记忆',
    )
    await waitIdle(chat, info.sessionId)
    const store = new FileTaskMemoryStore(dataDir)
    expect(await store.list(task.id)).toEqual([])
    const globalMemories = await store.list(GLOBAL_MEMORY_TASK_ID)
    expect(
      globalMemories.some((entry) =>
        entry.content.includes('只在任务结束时关闭 Playwright'),
      ),
    ).toBe(true)
  })

  it('denies creating a custom component without an explicit user request', async () => {
    const { chat, task } = await setup([
      toolCall('call-load', 'dm_chat_load_resource_tools', {
        groups: ['components'],
      }),
      toolCall('call-create', 'dm_chat_create_component', {
        id: 'auto_component',
        title: '自动组件',
        description: '不应被创建',
        script: 'console.log(JSON.stringify({ ok: true }))',
        inputFields: [],
        outputFields: [],
      }),
      '已改用脚本执行节点。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '实现一个自定义解析逻辑')
    const events = await waitIdle(chat, info.sessionId)
    const result = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-create',
    )
    expect(result?.['isError']).toBe(true)
    expect(String(result?.['text'])).toContain('没有明确要求')
  })

  it('stores per-session local file permission with read as the default', async () => {
    const { chat, task } = await setup(['好的。'])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    expect(await chat.fileAccess(info.sessionId)).toEqual({ mode: 'read' })
    expect(
      await chat.setFileAccess(info.sessionId, { mode: 'full' }),
    ).toEqual({ mode: 'full' })
    expect(await chat.fileAccess(info.sessionId)).toEqual({ mode: 'full' })
    expect(
      await chat.setFileAccess(info.sessionId, { mode: 'read' }),
    ).toEqual({ mode: 'read' })
    const fileAccessEvents = chat
      .poll(info.sessionId, 0)
      .filter((event) => event.type === 'file_access')
    expect(fileAccessEvents).toHaveLength(2)
  })

  it('reads any local file by default while protecting internal data and denying writes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'datamarten-chat-docs-'))
    const docsDir = join(root, 'docs')
    const dataDir = join(root, 'tasks')
    const outsideFile = join(root, 'outside.txt')
    const { chat, task, adapter } = await setup(
      [
        toolCall('call-list', 'dm_chat_list_local_files', { path: docsDir }),
        toolCall('call-read', 'dm_chat_read_local_file', {
          file_path: join(docsDir, 'requirements.md'),
          offset: 1,
          limit: 10,
        }),
        toolCall('call-outside', 'dm_chat_read_local_file', {
          file_path: outsideFile,
        }),
        toolCall('call-protected', 'dm_chat_read_local_file', {
          file_path: join(dataDir, 'internal.txt'),
        }),
        toolCall('call-write', 'dm_chat_write_local_file', {
          file_path: join(docsDir, 'created.txt'),
          content: 'blocked',
        }),
        '读取完成。',
      ],
      { root },
    )
    await mkdir(docsDir, { recursive: true })
    await mkdir(dataDir, { recursive: true })
    await writeFile(
      join(docsDir, 'requirements.md'),
      'alpha line\nbeta line\n',
      'utf8',
    )
    await writeFile(outsideFile, 'outside secret\n', 'utf8')
    await writeFile(join(dataDir, 'internal.txt'), 'internal\n', 'utf8')
    const info = await chat.create(task.id, task.activeWorkflowId!)
    expect(await chat.fileAccess(info.sessionId)).toEqual({ mode: 'read' })
    await chat.send(info.sessionId, '读取 docs 里的需求文档')
    const events = await waitIdle(chat, info.sessionId)
    const resultFor = (callId: string) =>
      events.find(
        (event) =>
          event.type === 'tool_result' && event['callId'] === callId,
      )
    expect(resultFor('call-list')?.['isError']).toBe(false)
    const listed = JSON.parse(String(resultFor('call-list')?.['text'])) as {
      ok: boolean
      entries: Array<{ name: string }>
    }
    expect(listed.ok).toBe(true)
    expect(listed.entries.map((entry) => entry.name)).toContain(
      'requirements.md',
    )
    expect(resultFor('call-read')?.['isError']).toBe(false)
    const read = JSON.parse(String(resultFor('call-read')?.['text'])) as {
      ok: boolean
      content: string
    }
    expect(read.ok).toBe(true)
    expect(read.content).toContain('alpha line')
    expect(read.content).toContain('beta line')
    expect(resultFor('call-outside')?.['isError']).toBe(false)
    expect(String(resultFor('call-outside')?.['text'])).toContain(
      'outside secret',
    )
    expect(resultFor('call-protected')?.['isError']).toBe(true)
    expect(String(resultFor('call-protected')?.['text'])).toContain(
      '不允许访问',
    )
    expect(resultFor('call-write')?.['isError']).toBe(true)
    expect(String(resultFor('call-write')?.['text'])).toContain('只读')
    const serialized = adapter.requests
      .map((request) => JSON.stringify(request))
      .join('\n')
    expect(serialized).toContain('本地文件权限：本机所有文件（只读，默认）')
  })

  it('allows creating, editing, and deleting local files in full control mode', async () => {
    const root = await mkdtemp(join(tmpdir(), 'datamarten-chat-full-'))
    const docsDir = join(root, 'docs')
    const outsideFile = join(root, 'outside.txt')
    const { chat, task, adapter } = await setup(
      [
        toolCall('call-write', 'dm_chat_write_local_file', {
          file_path: join(docsDir, 'generated.txt'),
          content: 'hello world\n',
        }),
        toolCall('call-edit', 'dm_chat_edit_local_file', {
          file_path: join(docsDir, 'requirements.md'),
          old_string: 'alpha line',
          new_string: 'gamma line',
        }),
        toolCall('call-delete', 'dm_chat_delete_local_path', {
          path: join(docsDir, 'generated.txt'),
        }),
        toolCall('call-mkdir', 'dm_chat_create_local_directory', {
          path: join(docsDir, 'sub'),
        }),
        '完成。',
      ],
      { root },
    )
    await mkdir(docsDir, { recursive: true })
    await writeFile(
      join(docsDir, 'requirements.md'),
      'alpha line\nbeta line\n',
      'utf8',
    )
    await writeFile(outsideFile, 'outside secret\n', 'utf8')
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.setFileAccess(info.sessionId, { mode: 'full' })
    await chat.send(info.sessionId, '修改并整理 docs 目录')
    const events = await waitIdle(chat, info.sessionId)
    const resultFor = (callId: string) =>
      events.find(
        (event) =>
          event.type === 'tool_result' && event['callId'] === callId,
      )
    for (const callId of ['call-write', 'call-edit', 'call-delete', 'call-mkdir']) {
      expect(resultFor(callId)?.['isError']).toBe(false)
    }
    expect(await readFile(join(docsDir, 'requirements.md'), 'utf8')).toBe(
      'gamma line\nbeta line\n',
    )
    await expect(stat(join(docsDir, 'generated.txt'))).rejects.toThrow()
    expect((await stat(join(docsDir, 'sub'))).isDirectory()).toBe(true)
    const serialized = adapter.requests
      .map((request) => JSON.stringify(request))
      .join('\n')
    expect(serialized).toContain('本地文件权限：完全控制')
  })

  it('shares the task Playwright session and profile with network inspection', async () => {
    const root = await mkdtemp(join(tmpdir(), 'datamarten-chat-inspect-'))
    const profilesDir = join(root, 'profiles')
    const manager = new FakeInspectBrowserManager()
    const { chat, task } = await setup(
      [
        toolCall('call-inspect', 'dm_chat_inspect_network', {
          url: 'https://example.com/list',
          waitMs: 500,
        }),
        '探测完成。',
      ],
      {
        root,
        browserSessionManager: manager,
        pwProfilesDir: profilesDir,
      },
    )
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '探测列表接口')
    const events = await waitIdle(chat, info.sessionId)
    const result = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-inspect',
    )
    console.log('WEBAPI_RESULT', result?.text); expect(result?.['isError']).toBe(false)
    expect(manager.acquireCalls).toHaveLength(1)
    expect(manager.acquireCalls[0]).toEqual({
      key: task.id,
      options: {
        headless: false,
        userDataDir: join(profilesDir, task.id),
      },
    })
    expect(manager.releaseCalls).toEqual([])
    expect(manager.sessions.has(task.id)).toBe(true)
    // The probe uses its own tab in the shared context and leaves the task page untouched.
    const session = manager.sessions.get(task.id)!
    expect(session.contextPages).toHaveLength(2)
    expect(session.page.url()).toBe('about:blank')
    expect(session.contextPages[1]?.url()).toBe('https://example.com/list')
    const parsed = JSON.parse(String(result?.['text'])) as {
      ok: boolean
      loginRequired: boolean
      hint?: string
    }
    expect(parsed.ok).toBe(true)
    expect(parsed.loginRequired).toBe(false)
    expect(parsed.hint).toContain('任务浏览器环境')
  })

  it('reuses an existing task browser session without replacing it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'datamarten-chat-inspect-'))
    const manager = new FakeInspectBrowserManager()
    const { chat, task } = await setup(
      [
        toolCall('call-inspect', 'dm_chat_inspect_network', {
          url: 'https://example.com/list',
          waitMs: 500,
        }),
        '探测完成。',
      ],
      {
        root,
        browserSessionManager: manager,
        pwProfilesDir: join(root, 'profiles'),
      },
    )
    const existing = await manager.acquire(task.id, { headless: false })
    existing.page.setUrl('https://example.com/current')
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '再次探测列表接口')
    const events = await waitIdle(chat, info.sessionId)
    const result = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-inspect',
    )
    console.log('WEBAPI_RESULT', result?.text); expect(result?.['isError']).toBe(false)
    expect(manager.sessions.get(task.id)).toBe(existing)
    expect(manager.releaseCalls).toEqual([])
    expect(sessionPageUrl(existing)).toBe('https://example.com/current')
    expect(existing.contextPages[1]?.url()).toBe('https://example.com/list')
  })

  it('mirrors task browser visibility and profile settings during inspection', async () => {
    const root = await mkdtemp(join(tmpdir(), 'datamarten-chat-inspect-'))
    const manager = new FakeInspectBrowserManager()
    const { ctx, chat, task } = await setup(
      [
        toolCall('call-inspect', 'dm_chat_inspect_network', {
          url: 'https://example.com/list',
          waitMs: 500,
        }),
        '探测完成。',
      ],
      {
        root,
        browserSessionManager: manager,
        pwProfilesDir: join(root, 'profiles'),
      },
    )
    await ctx.datamarten.workflowService.updateBrowserSettings(task.id, {
      showBrowserWindow: false,
      isolatedBrowser: false,
    })
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '探测列表接口')
    const events = await waitIdle(chat, info.sessionId)
    const result = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-inspect',
    )
    console.log('WEBAPI_RESULT', result?.text); expect(result?.['isError']).toBe(false)
    expect(manager.acquireCalls[0]).toEqual({
      key: task.id,
      options: { headless: true },
    })
    expect(manager.releaseCalls).toEqual([])
  })

  it('records the confirmed result schema and uses it for collection planning', async () => {
    const collectionBlueprintJson = JSON.stringify({
      taskType: 'collection',
      summary: '采集公告',
      workflows: [
        { role: 'main', name: '主流程', responsibility: '编排采集。' },
      ],
      tables: [],
      stages: [],
      assumptions: [],
      openQuestions: [],
    })
    const transitionPlanJson = JSON.stringify({
      goal: '采集公告',
      summary: '写入并清空过渡表。',
      steps: [
        {
          id: 'open',
          title: '打开页面',
          typeKey: 'browser.playwright.open',
          reason: '打开列表页。',
          input: { url: 'https://example.com/notices' },
        },
        {
          id: 'write-transition',
          title: '写入过渡表批次',
          typeKey: 'data.table_write',
          reason: '写入当前批次。',
          input: { table: '过渡表', rows: [{ 公告ID: 'A-1' }] },
        },
        {
          id: 'clear-transition',
          title: '清空过渡表',
          typeKey: 'data.table_clear',
          reason: '本批采集后清空过渡表。',
          input: { table: '过渡表' },
        },
      ],
    })
    const landingPlanJson = JSON.stringify({
      goal: '采集公告',
      summary: '遍历过渡表并写入结果表和已采集表。',
      steps: [
        {
          id: 'reset-cursor',
          title: '重置过渡表游标',
          typeKey: 'data.table_cursor_reset',
          reason: '遍历过渡表。',
          input: { table: '过渡表' },
        },
        {
          id: 'read-transition',
          title: '读取一条过渡记录',
          typeKey: 'data.table_read',
          reason: '逐条处理。',
          input: { table: '过渡表', moveCursor: true },
        },
        {
          id: 'collect-html',
          title: '获取详情页 HTML',
          typeKey: 'browser.playwright.get_element_html',
          reason: '读取详情页。',
          input: { selector: ['html'] },
        },
        {
          id: 'query-collected',
          title: '查询已采集表',
          typeKey: 'data.table_query',
          reason: '判断是否已采集。',
          input: { table: '已采集表', conditions: [] },
        },
        {
          id: 'write-result',
          title: '写入结果表',
          typeKey: 'data.table_write',
          reason: '写入完整目标记录。',
          input: {
            table: '公告结果',
            rows: [{ 公告ID: 'A-1', 公告标题: '公告一' }],
            keyFields: ['公告ID'],
            autoAddFields: false,
          },
        },
        {
          id: 'write-collected',
          title: '登记已采集',
          typeKey: 'data.table_write',
          reason: '登记唯一标识。',
          input: {
            table: '已采集表',
            rows: [{ 公告ID: 'A-1' }],
            keyFields: ['公告ID'],
            autoAddFields: false,
          },
        },
      ],
    })
    const mainPlanJson = JSON.stringify({
      goal: '采集公告',
      summary: '主流程清空结果表。',
      steps: [
        {
          id: 'clear-result',
          title: '清空结果表',
          typeKey: 'data.table_clear',
          reason: '新采集运行清空结果表。',
          input: { table: '公告结果' },
        },
      ],
    })
    const { ctx, chat, task, dataDir } = await setup([
      toolCall('call-load-page', 'dm_chat_load_resource_tools', {
        groups: ['page'],
      }),
      toolCall('call-schema', 'dm_chat_set_result_table_schema', {
        tableName: '公告结果',
        uniqueKey: ['公告ID'],
        fields: [
          { name: '公告ID', valueType: 'string' },
          { name: '公告标题', valueType: 'string' },
          { name: '发布时间', valueType: 'datetime' },
        ],
      }),
      toolCall('call-probe', 'dm_chat_save_entry_probe_report', {
        entryUrl: 'https://example.com/notices',
        title: '公告列表',
        pageRole: 'transition',
        confidence: 0.92,
        reasons: ['存在重复公告列表项和详情链接模板'],
        transitionFields: [
          { name: '公告ID', valueType: 'string' },
          { name: '公告标题', valueType: 'string' },
          { name: '发布时间', valueType: 'datetime' },
        ],
      }),
      toolCall('call-plan', 'dm_chat_plan', { goal: '采集公告' }),
      collectionBlueprintJson,
      transitionPlanJson,
      landingPlanJson,
      mainPlanJson,
      '已完成。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '采集公告，写入公告结果表')
    const events = await waitIdle(chat, info.sessionId)
    const schemaResult = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-schema',
    )
    expect(schemaResult?.['isError']).toBe(false)
    expect(JSON.parse(String(schemaResult?.['text']))).toMatchObject({
      ok: true,
      source: 'new-table',
      resultSchema: {
        tableName: '公告结果',
        uniqueKey: ['公告ID'],
      },
    })
    const probeResult = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-probe',
    )
    expect(probeResult?.['isError']).toBe(false)
    expect(JSON.parse(String(probeResult?.['text']))).toMatchObject({
      ok: true,
      entryProbeReport: {
        pageRole: 'transition',
        plannerHints: {
          needTransitionTable: true,
        },
      },
    })
    const planResult = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-plan',
    )
    expect(planResult?.['isError']).toBe(false)
    const planEvent = events.find((event) => event.type === 'plan')
    expect(planEvent?.['autoApplied']).toBe(true)
    expect(
      Array.isArray(planEvent?.['attempts']) ? planEvent['attempts'] : [],
    ).not.toEqual([])
    expect(events.some((event) => event.type === 'applied')).toBe(true)
    const tables = await ctx.datamarten.workflowService.listTaskTables(task.id)
    const resultTable = tables.find((table) => table.name === '公告结果')
    expect(resultTable?.fields.map((field) => `${field.name}:${field.valueType}`)).toEqual([
      '公告ID:string',
      '公告标题:string',
      '发布时间:datetime',
    ])
    await chat.dispose()
    const persisted = JSON.parse(
      await readFile(join(dataDir, 'authoring-chat.json'), 'utf8'),
    ) as {
      sessions: Array<{
        resultTableSchema?: { tableName?: string }
        entryProbeReport?: { pageRole?: string }
      }>
    }
    expect(persisted.sessions[0]?.resultTableSchema?.tableName).toBe('公告结果')
    expect(persisted.sessions[0]?.entryProbeReport?.pageRole).toBe('transition')
  })

  it('rejects collection planning before the result schema is confirmed', async () => {
    const collectionBlueprintJson = JSON.stringify({
      taskType: 'collection',
      summary: '采集公告',
      workflows: [
        { role: 'main', name: '主流程', responsibility: '编排采集。' },
      ],
      tables: [],
      stages: [],
      assumptions: [],
      openQuestions: [],
    })
    const { chat, task } = await setup([
      toolCall('call-plan', 'dm_chat_plan', { goal: '采集公告' }),
      collectionBlueprintJson,
      '需要先确认结果表结构。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '采集公告')
    const events = await waitIdle(chat, info.sessionId)
    const planResult = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-plan',
    )
    expect(planResult?.['isError']).toBe(true)
    expect(String(planResult?.['text'])).toContain('resultSchema is required')
  })

  it('saves an entry probe report and proposes a result schema candidate', async () => {
    const { chat, task, dataDir } = await setup([
      toolCall('call-load-page', 'dm_chat_load_resource_tools', {
        groups: ['page'],
      }),
      toolCall('call-probe', 'dm_chat_save_entry_probe_report', {
        entryUrl: 'https://example.com/notice/1',
        title: '公告详情',
        pageRole: 'landing',
        confidence: 0.93,
        reasons: ['单个公告详情页，无重复详情链接模板'],
        transitionFields: [
          { name: '公告ID', valueType: 'string' },
          { name: '标题', valueType: 'string' },
        ],
        landingLocator: { type: 'id', field: '公告ID' },
        nextPageVerification: {
          url: 'https://example.com/notice/1',
          pageRole: 'landing',
          landingFields: ['正文', '发布时间'],
        },
      }),
      '已记录入口页探测报告。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '分析入口页并记录报告')
    const events = await waitIdle(chat, info.sessionId)
    const result = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-probe',
    )
    console.log('WEBAPI_RESULT', result?.text); expect(result?.['isError']).toBe(false)
    const parsed = JSON.parse(String(result?.['text'])) as {
      ok: boolean
      needsResultSchemaConfirmation: boolean
      entryProbeReport: { pageRole: string; plannerHints: Record<string, unknown> }
      resultSchemaCandidate: {
        tableName: string
        uniqueKey: string[]
        fields: Array<{ name: string; valueType: string }>
      }
      hint: string
    }
    expect(parsed.ok).toBe(true)
    expect(parsed.needsResultSchemaConfirmation).toBe(true)
    expect(parsed.entryProbeReport.pageRole).toBe('landing')
    expect(parsed.entryProbeReport.plannerHints).toMatchObject({
      needTransitionTable: false,
    })
    expect(parsed.resultSchemaCandidate).toMatchObject({
      tableName: '结果表',
      uniqueKey: ['公告ID'],
    })
    expect(parsed.resultSchemaCandidate.fields.map((field) => field.name)).toEqual([
      '公告ID',
      '标题',
      '正文',
      '发布时间',
    ])
    expect(parsed.hint).toContain('回显候选结果表结构')
    await chat.dispose()
    const persisted = JSON.parse(
      await readFile(join(dataDir, 'authoring-chat.json'), 'utf8'),
    ) as {
      sessions: Array<{ entryProbeReport?: { pageRole?: string } }>
    }
    expect(persisted.sessions[0]?.entryProbeReport?.pageRole).toBe('landing')
  })

  it('stops the turn and alerts the user on fatal model balance errors', async () => {
    const { chat, task, adapter } = await setup([
      toolCall('call-plan', 'dm_chat_plan', { goal: '采集公告' }),
      errorChunks('Insufficient balance', 'ACCOUNT_QUOTA'),
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '帮我采集公告')
    const events = await waitIdle(chat, info.sessionId)
    const errors = events.filter((event) => event.type === 'error')
    expect(errors).toHaveLength(1)
    expect(String(errors[0]?.['message'])).toContain('余额不足')
    expect(String(errors[0]?.['message'])).toContain('Insufficient balance')
    const planCalls = events.filter(
      (event) =>
        event.type === 'tool_call' && event['name'] === 'dm_chat_plan',
    )
    expect(planCalls).toHaveLength(1)
    // One main-agent request plus one planner request; no retry loop.
    expect(adapter.requests).toHaveLength(2)
    const statuses = events.filter((event) => event.type === 'status')
    expect(statuses.at(-1)?.['state']).toBe('idle')
  })

  it('adds confirmed missing fields while adopting an existing result table', async () => {
    const replies: (string | StreamChunk[])[] = []
    const { ctx, chat, task } = await setup(replies)
    const table = await ctx.datamarten.workflowService.createTaskTable(
      task.id,
      '公告结果',
      [
        { name: '公告ID', valueType: 'string', isPrimaryKey: true },
        { name: '旧字段', valueType: 'string' },
      ],
    )
    replies.push(
      toolCall('call-schema', 'dm_chat_set_result_table_schema', {
        tableId: table.id,
        uniqueKey: ['公告ID'],
        fields: [
          { name: '公告ID', valueType: 'string' },
          { name: '旧字段', valueType: 'string' },
          { name: '公告标题', valueType: 'string' },
          { name: '发布时间', valueType: 'datetime' },
        ],
      }),
      '已确认。',
    )
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '按已有结果表补充字段')
    const events = await waitIdle(chat, info.sessionId)
    const result = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-schema',
    )
    console.log('WEBAPI_RESULT', result?.text); expect(result?.['isError']).toBe(false)
    const parsed = JSON.parse(String(result?.['text'])) as {
      source: string
      addedFields?: string[]
      resultSchema: {
        tableId?: string
        tableName: string
        uniqueKey: string[]
        fields: Array<{ name: string; valueType: string }>
      }
    }
    expect(parsed.source).toBe('existing-table')
    expect(parsed.addedFields).toEqual(['公告标题', '发布时间'])
    expect(parsed.resultSchema).toMatchObject({
      tableId: table.id,
      tableName: '公告结果',
      uniqueKey: ['公告ID'],
    })
    expect(parsed.resultSchema.fields.map((field) => field.name)).toEqual([
      '公告ID',
      '旧字段',
      '公告标题',
      '发布时间',
    ])
  })

  it('redacts sensitive WebAPI provider headers in tool output', async () => {
    const { chat, task } = await setup(
      [
        toolCall('call-load-webapi', 'dm_chat_load_resource_tools', {
          groups: ['webapi'],
        }),
        toolCall('call-list-webapi', 'dm_chat_list_webapis', {}),
        '已查看。',
      ],
      {
        webApiService: {
          list: async () => ({
            providers: [
              {
                id: 'provider-1',
                name: '测试服务',
                baseUrl: 'https://example.com',
                headers: {
                  'X-API-Key': 'sk-secret-value',
                  Accept: 'application/json',
                },
              },
            ],
            methods: [],
          }),
        },
      },
    )
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '查看已配置的 WebAPI')
    const events = await waitIdle(chat, info.sessionId)
    const result = events.find(
      (event) =>
        event.type === 'tool_result' &&
        event['callId'] === 'call-list-webapi',
    )
    expect(result?.['isError']).toBe(false)
    const text = String(result?.['text'])
    expect(text).toContain('X-API-Key')
    expect(text).toContain('[REDACTED]')
    expect(text).not.toContain('sk-secret-value')
  })

  it('looks up node capability documentation through chat tools', async () => {
    const { chat, task } = await setup([
      toolCall('call-cap-groups', 'dm_chat_list_capability_groups', {}),
      toolCall('call-cap-search', 'dm_chat_search_capabilities', {
        query: 'browser.playwright.request',
        category: 'browser',
        subcategory: 'network',
      }),
      toolCall('call-cap-get', 'dm_chat_get_capability', {
        typeKey: 'browser.playwright.request',
      }),
      '已查看节点说明。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '查看 Playwright HTTP 请求节点说明')
    const events = await waitIdle(chat, info.sessionId)
    const resultFor = (callId: string) =>
      events.find(
        (event) =>
          event.type === 'tool_result' && event['callId'] === callId,
      )
    const groupsResult = resultFor('call-cap-groups')
    expect(groupsResult?.['isError']).toBe(false)
    const groups = JSON.parse(String(groupsResult?.['text'])) as {
      ok: boolean
      groups: Array<{ category: string }>
    }
    expect(groups.ok).toBe(true)
    expect(groups.groups.some((group) => group.category === 'browser')).toBe(
      true,
    )

    const searchResult = resultFor('call-cap-search')
    expect(searchResult?.['isError']).toBe(false)
    const search = JSON.parse(String(searchResult?.['text'])) as {
      matches: Array<{ typeKey: string }>
    }
    expect(search.matches.map((match) => match.typeKey)).toContain(
      'browser.playwright.request',
    )

    const getResult = resultFor('call-cap-get')
    expect(getResult?.['isError']).toBe(false)
    const capability = JSON.parse(String(getResult?.['text'])) as {
      capability: {
        typeKey: string
        constraints: string[]
        inputs: Array<{ name: string; description?: string }>
      }
      plannerText: string
    }
    expect(capability.capability.typeKey).toBe('browser.playwright.request')
    expect(capability.capability.constraints.join('\n')).toContain(
      'browser.playwright.open',
    )
    expect(
      capability.capability.inputs.find((field) => field.name === 'url')
        ?.description,
    ).toContain('请求地址')
    expect(capability.plannerText).toContain('When to use:')
  })

  it('extracts schema hints from an xlsx attachment', async () => {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('公告')
    sheet.addRow(['公告ID', '发布时间', '公告标题'])
    sheet.addRow(['A-1', new Date('2026-01-02T00:00:00Z'), '公告一'])
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer())
    const { chat, task, adapter } = await setup(['收到结构文件。'])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '按附件结构建立结果表', [
      {
        name: '公告样本.xlsx',
        mediaType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        data: buffer.toString('base64'),
      },
    ])
    await waitIdle(chat, info.sessionId)
    const serialized = adapter.requests
      .map((request) => JSON.stringify(request))
      .join('\n')
    expect(serialized).toContain('公告样本.xlsx')
    expect(serialized).toContain('结构文件候选字段')
    expect(serialized).toContain('公告ID: string')
    expect(serialized).toContain('发布时间: datetime')
    expect(serialized).toContain('公告标题: string')
  })

  it('captures page snapshots and analyzes them with lazy page tools', async () => {
    const root = await mkdtemp(join(tmpdir(), 'datamarten-chat-page-'))
    const manager = new FakeInspectBrowserManager()
    const replies: (string | StreamChunk[])[] = [
      toolCall('call-load-page', 'dm_chat_load_resource_tools', {
        groups: ['page'],
      }),
      toolCall('call-capture', 'dm_chat_capture_page', {
        url: 'https://example.com/notices',
        waitMs: 0,
      }),
      '已生成页面快照。',
    ]
    const { chat, task } = await setup(replies, {
      root,
      browserSessionManager: manager,
    })
    manager.nextEvaluation = {
      title: '公告列表',
      html: '<html><body><div id="list"><div class="item">A</div><div class="item">B</div></div></body></html>',
      visibleText: 'A B',
      links: [
        { href: 'https://example.com/notice/1', text: 'A' },
        { href: 'https://example.com/notice/2', text: 'B' },
      ],
      blocks: [],
      controls: [],
    }
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '分析入口页结构')
    const turnOne = await waitIdle(chat, info.sessionId)
    const loadResult = turnOne.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-load-page',
    )
    expect(String(loadResult?.['text'])).toContain('dm_chat_page_overview')
    const captureResult = turnOne.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-capture',
    )
    expect(captureResult?.['isError']).toBe(false)
    const captured = JSON.parse(String(captureResult?.['text'])) as {
      ok: boolean
      snapshotId: string
      overview: { title: string; linkCount: number }
    }
    expect(captured.ok).toBe(true)
    expect(captured.snapshotId).toMatch(/^snap-/)
    expect(captured.overview).toMatchObject({ title: '公告列表', linkCount: 2 })
    expect(String(captureResult?.['text'])).not.toContain('<div id="list">')

    const beforeSeq = Math.max(
      0,
      ...chat.poll(info.sessionId, 0).map((event) => event.seq),
    )
    const snapshotId = captured.snapshotId
    replies.push(
      toolCall('call-links', 'dm_chat_page_link_patterns', { snapshotId }),
      toolCall('call-search', 'dm_chat_page_search', {
        snapshotId,
        query: 'item',
        regex: true,
        limit: 1,
      }),
      toolCall('call-read-dom', 'dm_chat_page_read_dom', {
        snapshotId,
        selector: '#list .item',
        maxChars: 500,
      }),
      toolCall('call-next', 'dm_chat_probe_next_page', {
        snapshotId,
        link: '/notice/1',
        purpose: 'confirm landing page',
        waitMs: 0,
      }),
      '分析完成。',
    )
    await chat.send(info.sessionId, '继续分析')
    let turnTwo: Array<{ type: string; [key: string]: unknown }> = []
    for (let attempt = 0; attempt < 500; attempt += 1) {
      const newer = chat.poll(info.sessionId, beforeSeq) as Array<{
        type: string
        [key: string]: unknown
      }>
      if (
        newer.some(
          (event) => event.type === 'status' && event['state'] === 'idle',
        )
      ) {
        turnTwo = newer
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(turnTwo.length).toBeGreaterThan(0)
    const resultFor = (callId: string) =>
      turnTwo.find(
        (event) =>
          event.type === 'tool_result' && event['callId'] === callId,
      )
    const linksResult = resultFor('call-links')
    expect(linksResult?.['isError']).toBe(false)
    const links = JSON.parse(String(linksResult?.['text'])) as {
      groups: Array<{ pattern: string; count: number }>
    }
    expect(links.groups).toContainEqual(
      expect.objectContaining({
        pattern: 'https://example.com/notice/{id}',
        count: 2,
      }),
    )
    const searchResult = resultFor('call-search')
    expect(searchResult?.['isError']).toBe(false)
    expect(JSON.parse(String(searchResult?.['text']))).toMatchObject({
      ok: true,
      totalMatches: expect.any(Number),
    })
    const domResult = resultFor('call-read-dom')
    expect(domResult?.['isError']).toBe(false)
    expect(JSON.parse(String(domResult?.['text']))).toMatchObject({
      found: true,
      html: '<div class="item">A</div>',
    })
    const nextResult = resultFor('call-next')
    expect(nextResult?.['isError']).toBe(false)
    const next = JSON.parse(String(nextResult?.['text'])) as {
      snapshotId: string
      parentSnapshotId: string
      purpose: string
      overview: { finalUrl: string }
    }
    expect(next.snapshotId).not.toBe(snapshotId)
    expect(next.parentSnapshotId).toBe(snapshotId)
    expect(next.purpose).toBe('confirm landing page')
    expect(next.overview.finalUrl).toBe('https://example.com/notice/1')
    const snapshotDir = join(root, 'tasks', 'page-snapshots')
    const parentSnapshot = JSON.parse(
      await readFile(join(snapshotDir, `${snapshotId}.json`), 'utf8'),
    ) as { snapshotId: string; taskId?: string; depth?: number }
    expect(parentSnapshot).toMatchObject({
      snapshotId,
      taskId: task.id,
      depth: 0,
    })
    const nextSnapshot = JSON.parse(
      await readFile(join(snapshotDir, `${next.snapshotId}.json`), 'utf8'),
    ) as { snapshotId: string; depth?: number; parentSnapshotId?: string }
    expect(nextSnapshot).toMatchObject({
      snapshotId: next.snapshotId,
      parentSnapshotId: snapshotId,
      depth: 1,
    })
  })

  it('manages task output parameters and syncs flow.output inputs', async () => {
    const { ctx, chat, task } = await setup([
      toolCall('call-add-output', 'dm_chat_patch_workflow', {
        operations: [
          {
            op: 'add_node',
            typeKey: 'flow.output',
            nodeId: 'node-out',
            name: '输出结果',
          },
        ],
      }),
      toolCall('call-set-output', 'dm_chat_set_task_output_params', {
        outputParams: [
          {
            name: '记录数',
            valueType: 'integer',
            description: '结果记录数',
          },
        ],
      }),
      toolCall('call-get-output', 'dm_chat_get_task_output_params', {}),
      toolCall('call-get-vars', 'dm_chat_get_variables', {}),
      '已建立任务输出参数。',
    ])
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '把结果数作为任务输出参数返回给任务调用者')
    const events = await waitIdle(chat, info.sessionId)
    const setResult = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-set-output',
    )
    expect(setResult?.['isError']).toBe(false)
    expect(JSON.parse(String(setResult?.['text']))).toMatchObject({
      ok: true,
      outputParams: [
        { name: '记录数', valueType: 'integer', description: '结果记录数' },
      ],
    })
    const getResult = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-get-output',
    )
    expect(JSON.parse(String(getResult?.['text']))).toMatchObject({
      ok: true,
      outputParams: [{ name: '记录数', valueType: 'integer' }],
    })
    const varsResult = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-get-vars',
    )
    expect(JSON.parse(String(varsResult?.['text']))).toEqual({
      ok: true,
      variables: [],
    })
    const taskView = await ctx.datamarten.workflowService.getTask(task.id)
    expect(taskView.outputParams?.map((param) => param.name)).toEqual([
      '记录数',
    ])
    expect(taskView.inputParams ?? []).toEqual([])
    const exported = await ctx.datamarten.workflowService.exportTask(task.id)
    const outputNode =
      exported.task.workflows[0]!.nodes['node-out']!
    expect(
      outputNode.input.children.find((child) => child.name === '记录数'),
    ).toBeDefined()
  })

  it('looks up site features and merges saved probe reports into the feature library', async () => {
    const { ctx, chat, task } = await setup([
      toolCall('call-load-page', 'dm_chat_load_resource_tools', {
        groups: ['page'],
      }),
      toolCall('call-lookup', 'dm_chat_lookup_features', {
        url: 'https://example.com/notices',
        pageRole: 'transition',
      }),
      toolCall('call-probe', 'dm_chat_save_entry_probe_report', {
        entryUrl: 'https://example.com/notices',
        title: '公告列表',
        pageRole: 'transition',
        confidence: 0.92,
        reasons: ['存在重复公告列表项'],
        transitionListSelectors: ['.new-list'],
        transitionFields: [{ name: '公告标题', valueType: 'string' }],
      }),
      '已记录。',
    ])
    const key = sitePageFeatureKey(
      'https://example.com/notices',
      'transition',
    )
    ctx.datamarten.featureLibrary.upsert(key, {
      customNote: 'keep me',
      selectors: { list: '.old-list' },
    })
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '查看网站特征并记录本次探测结果')
    const events = await waitIdle(chat, info.sessionId)
    const lookupResult = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-lookup',
    )
    expect(lookupResult?.['isError']).toBe(false)
    const lookup = JSON.parse(String(lookupResult?.['text'])) as {
      features: Array<{ featureKey: string; content: Record<string, unknown> }>
    }
    expect(lookup.features[0]?.featureKey).toBe(key)
    expect(lookup.features[0]?.content).toMatchObject({
      customNote: 'keep me',
    })
    const probeResult = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-probe',
    )
    expect(probeResult?.['isError']).toBe(false)
    expect(JSON.parse(String(probeResult?.['text']))).toMatchObject({
      ok: true,
      featureLibraryUpdate: { featureKey: key, created: false },
    })
    const stored = JSON.parse(
      ctx.datamarten.featureLibrary.get(key)!.content,
    ) as Record<string, unknown>
    expect(stored).toMatchObject({
      customNote: 'keep me',
      selectors: { list: '.old-list' },
      source: 'entry-page-probe',
      pageRole: 'transition',
      transitionListSelectors: ['.new-list'],
    })
  })

  it('includes matching feature hints in capture_page results', async () => {
    const root = await mkdtemp(join(tmpdir(), 'datamarten-chat-feature-'))
    const manager = new FakeInspectBrowserManager()
    const { ctx, chat, task } = await setup(
      [
        toolCall('call-load-page', 'dm_chat_load_resource_tools', {
          groups: ['page'],
        }),
        toolCall('call-capture', 'dm_chat_capture_page', {
          url: 'https://example.com/notices',
          waitMs: 0,
        }),
        '已分析。',
      ],
      { root, browserSessionManager: manager },
    )
    const key = sitePageFeatureKey(
      'https://example.com/notices',
      'transition',
    )
    ctx.datamarten.featureLibrary.upsert(key, {
      selectors: { list: '.notice-list' },
    })
    manager.nextEvaluation = {
      title: '公告列表',
      html: '<html><body><ul class="notice-list"><li>A</li></ul></body></html>',
      visibleText: 'A',
      links: [],
      blocks: [],
      controls: [],
    }
    const info = await chat.create(task.id, task.activeWorkflowId!)
    await chat.send(info.sessionId, '分析入口页')
    const events = await waitIdle(chat, info.sessionId)
    const captureResult = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-capture',
    )
    expect(captureResult?.['isError']).toBe(false)
    const captured = JSON.parse(String(captureResult?.['text'])) as {
      featureHints?: Array<{
        featureKey: string
        content: Record<string, unknown>
      }>
    }
    expect(captured.featureHints?.[0]?.featureKey).toBe(key)
    expect(captured.featureHints?.[0]?.content).toEqual({
      selectors: { list: '.notice-list' },
    })
  })

})

interface FakeInspectListener {
  (value: never): void
}

interface FakeInspectPage {
  url(): string
  setUrl(url: string): void
  title(): Promise<string>
  goto(url: string): Promise<null>
  evaluate(fn: unknown, arg?: unknown): Promise<unknown>
  setEvaluationResult(value: unknown): void
  waitForTimeout(ms: number): Promise<void>
  on(event: string, handler: FakeInspectListener): void
  off(event: string, handler: FakeInspectListener): void
  isClosed(): boolean
  close(): Promise<void>
}

interface FakeInspectContext {
  pages(): FakeInspectPage[]
  newPage(): Promise<FakeInspectPage>
  close(): Promise<void>
  on(event: string, handler: FakeInspectListener): void
  off(event: string, handler: FakeInspectListener): void
}

interface FakeInspectSession {
  key: string
  browser: { isConnected(): boolean }
  context: FakeInspectContext
  contextPages: FakeInspectPage[]
  page: FakeInspectPage
  kind: string
  headless?: boolean
  userDataDir?: string
}

function fakeInspectPage(initialEvaluation?: unknown): FakeInspectPage {
  let url = 'about:blank'
  let closed = false
  let evaluation: unknown = initialEvaluation ?? {
    title: '公告列表',
    html: '',
    visibleText: '',
    links: [],
    blocks: [],
    controls: [],
  }
  const page: FakeInspectPage = {
    url: () => url,
    setUrl: (next) => {
      url = next
    },
    title: async () => '公告列表',
    goto: async (next) => {
      url = next
      return null
    },
    evaluate: async () => evaluation,
    setEvaluationResult: (value) => {
      evaluation = value
    },
    waitForTimeout: async () => undefined,
    on: () => undefined,
    off: () => undefined,
    isClosed: () => closed,
    close: async () => {
      closed = true
    },
  }
  return page
}

class FakeInspectBrowserManager {
  readonly acquireCalls: Array<{
    key: string
    options: Record<string, unknown>
  }> = []
  readonly releaseCalls: string[] = []
  readonly sessions = new Map<string, FakeInspectSession>()
  nextEvaluation?: unknown

  async acquire(
    key: string,
    options: Record<string, unknown> = {},
  ): Promise<FakeInspectSession> {
    this.acquireCalls.push({ key, options })
    const existing = this.sessions.get(key)
    if (existing !== undefined && !existing.page.isClosed()) return existing
    const contextPages: FakeInspectPage[] = []
    const context: FakeInspectContext = {
      pages: () => contextPages,
      newPage: async () => {
        const page = fakeInspectPage(this.nextEvaluation)
        contextPages.push(page)
        return page
      },
      close: async () => undefined,
      on: () => undefined,
      off: () => undefined,
    }
    const page = await context.newPage()
    const session: FakeInspectSession = {
      key,
      browser: { isConnected: () => true },
      context,
      contextPages,
      page,
      kind: 'chromium',
      ...(typeof options.headless === 'boolean'
        ? { headless: options.headless }
        : {}),
      ...(typeof options.userDataDir === 'string'
        ? { userDataDir: options.userDataDir }
        : {}),
    }
    this.sessions.set(key, session)
    return session
  }

  async release(key: string): Promise<void> {
    this.releaseCalls.push(key)
    this.sessions.delete(key)
  }

  get(key: string): FakeInspectSession | undefined {
    return this.sessions.get(key)
  }
}

function sessionPageUrl(session: FakeInspectSession): string {
  return session.page.url()
}
