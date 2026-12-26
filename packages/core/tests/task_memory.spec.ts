import { describe, expect, it } from 'vitest'
import {
  activeTaskMemories,
  renderTaskMemoryPrompt,
  type TaskMemoryEntry,
} from '../src/index.ts'

function memory(
  overrides: Partial<TaskMemoryEntry> & Pick<TaskMemoryEntry, 'id'>,
): TaskMemoryEntry {
  return {
    id: overrides.id,
    taskId: 'task-1',
    scope: 'task',
    kind: 'convention',
    topic: 'tables',
    content: '标准表名：预采集表、结果表、已采集表',
    priority: 'normal',
    status: 'active',
    source: 'user-explicit',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('task memory rendering', () => {
  it('filters inactive and other-workflow memories, with high priority first', () => {
    const entries = [
      memory({ id: 'normal', priority: 'normal' }),
      memory({
        id: 'high',
        priority: 'high',
        content: '必须使用 Playwright',
        updatedAt: '2026-01-02T00:00:00.000Z',
      }),
      memory({
        id: 'other-workflow',
        scope: 'workflow:workflow-b',
        content: '只属于另一个流程',
      }),
      memory({
        id: 'current-workflow',
        scope: 'workflow:workflow-a',
        content: '当前流程规则',
      }),
      memory({
        id: 'inactive',
        status: 'superseded',
        content: '已替代规则',
      }),
      memory({
        id: 'global',
        taskId: '__global__',
        scope: 'global',
        priority: 'high',
        content: 'Playwright 关闭节点只需要在任务结束时使用一次',
        updatedAt: '2026-01-03T00:00:00.000Z',
      }),
    ]
    const active = activeTaskMemories(entries, { workflowId: 'workflow-a' })
    expect(active.map((entry) => entry.id)).toEqual([
      'global',
      'high',
      'current-workflow',
      'normal',
    ])
    const prompt = renderTaskMemoryPrompt(entries, { workflowId: 'workflow-a' })
    expect(prompt).toContain('## 当前任务记忆')
    expect(prompt).toContain('[重要]')
    expect(prompt).toContain('[全局]')
    expect(prompt).toContain('Playwright 关闭节点')
    expect(prompt).toContain('必须使用 Playwright')
    expect(prompt).toContain('当前流程规则')
    expect(prompt).not.toContain('只属于另一个流程')
    expect(prompt).not.toContain('已替代规则')
  })

  it('returns an empty prompt when there is no applicable memory', () => {
    expect(renderTaskMemoryPrompt([])).toBe('')
    expect(
      renderTaskMemoryPrompt(
        [memory({ id: 'a', scope: 'workflow:workflow-b' })],
        { workflowId: 'workflow-a' },
      ),
    ).toBe('')
  })

  it('bounds rendered memory by character budget and reports omitted entries', () => {
    const entries = Array.from({ length: 5 }, (_, index) =>
      memory({
        id: `m-${index}`,
        content: `规则 ${index} ${'x'.repeat(120)}`,
        updatedAt: `2026-01-0${index + 1}T00:00:00.000Z`,
      }),
    )
    const prompt = renderTaskMemoryPrompt(entries, { maxChars: 500 })
    expect(prompt).toContain('另有')
    expect(prompt).toContain('未展开')
  })
})
