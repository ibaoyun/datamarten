import { Context } from '@deepseek-ai/cordis'
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it } from 'vitest'
import { AllowListedToolRegistry } from '../src/authoring_chat.ts'

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function tool(name: string, value = name) {
  return defineTool({
    name,
    description: `Tool ${name}.`,
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, result) => [{ type: 'text', text: result }],
    },
    execute: async () => value,
  })
}

describe('DataMarten chat tool isolation', () => {
  it('hides tools registered later in the agent own scope', async () => {
    const ctx = new Context()
    cleanups.push(async () => {
      await ctx.fiber.dispose()
    })
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)

    const allowed = new Set(['dm_chat_read_workflow'])
    const handle = await ctx.agents.create({
      sessionId: 'isolated-agent' as SessionId,
      setup: async (agentCtx) => {
        agentCtx.tools.register(tool('dm_chat_read_workflow'))
        agentCtx.tools.setRoot(new AllowListedToolRegistry(allowed))
      },
    })
    // Simulates CUA registering its program tool after agent setup.
    handle.agent.ctx.tools.register(tool('cua_run_code'))

    expect(ctx.tools.getAll(handle.agent).map((item) => item.name)).toEqual([
      'dm_chat_read_workflow',
    ])
    expect(ctx.tools.get('cua_run_code', handle.agent)).toBeUndefined()
    expect(
      ctx.tools.get('dm_chat_read_workflow', handle.agent)?.name,
    ).toBe('dm_chat_read_workflow')
  })
})
