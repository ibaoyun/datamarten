import { describe, expect, it } from 'vitest'
import { nodeMentionPromptSection } from '../src/authoring_chat.ts'
import { StandaloneAuthoringChat } from '../src/standalone_authoring_chat.ts'

describe('nodeMentionPromptSection', () => {
  it('maps markdown node mentions to explicit node ids without duplicates', () => {
    const section = nodeMentionPromptSection(
      '把 [LLM 调用]($node-llm) 连接到 [HTTP 请求]($node-http)，再检查 [LLM 调用]($node-llm)。',
    )
    expect(section).toContain('节点ID=node-llm, 引用路径=$node-llm')
    expect(section).toContain('节点ID=node-http, 引用路径=$node-http')
    expect(section.match(/节点ID=node-llm/gu)).toHaveLength(1)
  })

  it('maps markdown workflow mentions to explicit workflow ids without duplicates', () => {
    const section = nodeMentionPromptSection(
      '先检查 [采购流程](workflow:wf-2)，再参考 [采购流程](workflow:wf-2) 并更新 [主流程](workflow:wf-1)。',
    )
    expect(section).toContain('流程ID=wf-2')
    expect(section).toContain('流程ID=wf-1')
    expect(section.match(/流程ID=wf-2/gu)).toHaveLength(1)
    expect(section).toContain('workflowId')
  })

  it('maps node and workflow mentions together', () => {
    const section = nodeMentionPromptSection(
      '把 [LLM 调用]($node-llm) 复制到 [目标流程](workflow:wf-2)',
    )
    expect(section).toContain('节点ID=node-llm, 引用路径=$node-llm')
    expect(section).toContain('流程ID=wf-2')
  })

  it('returns an empty section when there are no node mentions', () => {
    expect(nodeMentionPromptSection('普通消息')).toBe('')
  })
})

describe('StandaloneAuthoringChat sessions', () => {
  it('reuses one chat session across workflows in the same task', async () => {
    const chat = new StandaloneAuthoringChat({
      authoring: {} as never,
      config: {
        provider: 'test',
        baseUrl: 'http://127.0.0.1:1',
        apiKey: 'test',
        model: 'test-model',
      },
    })
    const first = await chat.create('task-1', 'workflow-a')
    const second = await chat.create('task-1', 'workflow-b')
    expect(second.sessionId).toBe(first.sessionId)
    expect((await chat.create('task-2', 'workflow-b')).sessionId).not.toBe(
      first.sessionId,
    )
  })
})
