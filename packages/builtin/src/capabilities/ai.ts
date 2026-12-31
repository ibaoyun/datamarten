import type { NodeType } from '@datamarten/core'

export function aiNodes(): NodeType[] {
  return [
    {
    typeKey: 'llm.complete',
    title: 'LLM 调用',
    description: '直接调用大模型完成一次文本/结构化输出，不走 agent 循环。',
    version: 1,
    category: 'ai',
    tags: ['llm', 'model', 'completion'],
    input: {
    fields: [
    {
    name: 'variables',
    valueType: 'object',
    title: '提示词参数',
    editor: 'key-value-ref',
    description:
    '定义提示词中使用的参数；每个值都可以引用前序节点输出。',
    },
    {
    name: 'prompt',
    valueType: 'string',
    required: true,
    title: '用户提示词',
    editor: 'textarea',
    description:
    '可使用 {{参数名}} 插入“提示词参数”，例如：请总结 {{content}}。',
    },
    {
    name: 'system',
    valueType: 'string',
    title: '系统提示词',
    editor: 'textarea',
    description:
    '设定模型的角色和行为规则；作为系统指令放在用户提示词之前。',
    },
    { name: 'provider', valueType: 'string', visible: false },
    {
    name: 'model',
    valueType: 'string',
    title: '模型选择',
    editor: 'model',
    },
    { name: 'temperature', valueType: 'number', title: '温度' },
    {
    name: 'maxTokens',
    valueType: 'integer',
    title: '最大输出 Token',
    },
    {
    name: 'reasoningEffort',
    valueType: 'string',
    title: '推理强度',
    description:
    '可选：off / low / high / max。提供结构化输出（outputSchema）时默认关闭思考（off），避免推理过程消耗输出 Token；确实需要更强推理时再显式设置。',
    },
    {
    name: 'outputSchema',
    valueType: 'object',
    title: '结构化输出结构',
    editor: 'json',
    description:
    '可选。必须是 JSON 对象（不要填写 JSON 字符串或带引号的文本）；填写 JSON Schema 后，模型只返回符合该结构的 JSON，结果写入 structured 输出。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    title: '超时（毫秒）',
    defaultValue: 60000,
    },
    {
    name: 'retries',
    valueType: 'integer',
    title: '重试次数',
    defaultValue: 0,
    },
    ],
    },
    output: {
    fields: [
    { name: 'text', valueType: 'string' },
    { name: 'structured', valueType: 'object' },
    { name: 'structuredError', valueType: 'string' },
    { name: 'model', valueType: 'string' },
    { name: 'inputTokens', valueType: 'integer' },
    { name: 'outputTokens', valueType: 'integer' },
    ],
    },
    properties: { fields: [] },
    whenToUse: '单次生成/总结/抽取，不需要工具或会话时。',
    whenNotToUse: '需要工具调用、多轮循环或复杂开放式任务时，请组合浏览器、HTTP、脚本等预置节点完成。',
    examples: [
    {
    title: '总结文本',
    input: {
    prompt: '把下面内容总结成三点：...',
    provider: 'deepseek-account',
    model: 'deepseek-flash',
    },
    },
    ],
    sideEffects: ['network'],
    idempotent: false,
    retryable: true,
    },
  ]
}
