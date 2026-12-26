import type { TaskView, WorkflowService } from '@datamarten/service'

/**
 * Create one editable example task when the store is empty.
 *
 * The seed uses the public service API (create task, create nodes, apply
 * commands), so it exercises the same path the editor will use. Execution is
 * intentionally absent.
 *
 * @returns The seeded task, or `undefined` when tasks already exist.
 */
export async function seedExampleWorkflow(
  service: WorkflowService,
): Promise<TaskView | undefined> {
  const existing = await service.listTasks()
  if (existing.length > 0) return undefined

  const task = await service.createTask({
    id: 'demo-task',
    name: '示例任务',
    workflowName: '抓取公告',
  })
  const workflowId = task.activeWorkflowId
  if (workflowId == null) {
    throw new Error('seeded task has no active workflow')
  }

  const initial = await service.getWorkflow(task.id, workflowId)
  const start = initial.nodes.find((node) => node.typeKey === 'flow.start')
  const open = service.createNode('browser.playwright.open')
  const extract = service.createNode('browser.playwright.get_element_html')
  const write = service.createNode('data.table_write')

  try {
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node: open },
      ...(start === undefined
        ? []
        : [
            {
              op: 'connect' as const,
              connection: {
                id: 'seed-start-open',
                sourceId: start.id,
                sourceSlotId: 'out',
                targetId: open.id,
                targetSlotId: 'in',
              },
            },
          ]),
      { op: 'add_node', node: extract },
      { op: 'add_node', node: write },
      {
        op: 'connect',
        connection: {
          id: 'seed-open-extract',
          sourceId: open.id,
          sourceSlotId: 'out',
          targetId: extract.id,
          targetSlotId: 'in',
        },
      },
      {
        op: 'connect',
        connection: {
          id: 'seed-extract-write',
          sourceId: extract.id,
          sourceSlotId: 'out',
          targetId: write.id,
          targetSlotId: 'in',
        },
      },
      {
        op: 'set_param_value',
        nodeId: open.id,
        path: 'input.url',
        value: 'https://example.com/notices',
      },
      {
        op: 'set_param_value',
        nodeId: extract.id,
        path: 'input.selector',
        value: ['#list .item'],
      },
      {
        op: 'set_param_value',
        nodeId: write.id,
        path: 'input.table',
        value: '公告',
      },
      {
        op: 'set_param_value',
        nodeId: write.id,
        path: 'input.rows',
        value: [],
      },
    ])
  } catch (error) {
    await service.deleteTask(task.id).catch(() => undefined)
    throw error
  }

  return service.getTask(task.id)
}
