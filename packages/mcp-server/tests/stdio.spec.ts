/**
 * External-process MCP contract: spawn the stdio CLI, then read, edit, and run
 * through a real MCP client transport (the same path an external agent uses).
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { afterEach, describe, expect, it } from 'vitest'
import { createMcpService } from '../src/index.ts'

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function payload(result: unknown): any {
  const content = (result as { content: { type: string; text?: string }[] })
    .content
  return JSON.parse(
    content.find((item) => item.type === 'text')?.text ?? 'null',
  )
}

describe('MCP stdio process', () => {
  it('reads, edits, and runs through an external client', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-stdio-'))
    const { service } = createMcpService({ dataDir })
    const task = await service.createTask({ name: 'stdio-task' })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('script.run')
    node.input.children.find((child) => child.name === 'script')!.value =
      'console.log("stdio-v1")'
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node },
    ])

    const cli = resolve(
      process.cwd(),
      'packages/mcp-server/src/cli.ts',
    )
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx/esm', cli, '--data-dir', dataDir],
      cwd: process.cwd(),
      stderr: 'pipe',
    })
    const client = new Client({ name: 'external-agent', version: '1.0.0' })
    await client.connect(transport)
    cleanups.push(async () => {
      await client.close()
      await rm(dataDir, { recursive: true, force: true })
    })

    const tools = await client.listTools()
    expect(tools.tools.map((tool) => tool.name)).toContain(
      'datamarten_apply_commands',
    )

    const read = payload(
      await client.callTool({
        name: 'datamarten_read_workflow',
        arguments: { taskId: task.id, workflowId },
      }),
    )
    expect(read.revision).toBe(1)

    const applied = payload(
      await client.callTool({
        name: 'datamarten_apply_commands',
        arguments: {
          taskId: task.id,
          workflowId,
          expectedRevision: 1,
          commands: [
            {
              op: 'set_param_value',
              nodeId: node.id,
              path: 'input/script',
              value: 'console.log("stdio-v2")',
            },
          ],
        },
      }),
    )
    expect(applied.revision).toBe(2)

    const run = payload(
      await client.callTool({
        name: 'datamarten_run_workflow',
        arguments: { taskId: task.id, workflowId, wait: true },
      }),
    )
    expect(run.run.status).toBe('completed')
    expect(
      (Object.values(run.run.nodeStates)[0] as { output: { stdout: string } })
        .output.stdout,
    ).toContain('stdio-v2')
  }, 30_000)
})
