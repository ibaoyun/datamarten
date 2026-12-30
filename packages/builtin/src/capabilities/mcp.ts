import type { NodeType } from '@datamarten/core'

export function mcpNodes(): NodeType[] {
  return [
    {
    typeKey: 'mcp.call',
    title: 'MCP 工具调用',
    description: '调用已连接的 MCP 服务提供的工具。',
    version: 1,
    category: 'mcp',
    tags: ['mcp', 'tool', 'agent'],
    input: {
    allowAdditional: true,
    fields: [
    {
    name: 'server',
    valueType: 'string',
    required: true,
    title: 'MCP 服务',
    editor: 'mcp-server',
    description: '选择 MCP 管理中的连接器。',
    },
    {
    name: 'tool',
    valueType: 'string',
    required: true,
    title: 'MCP 工具',
    editor: 'mcp-tool',
    description: '选择该服务提供的工具。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    title: '超时（毫秒）',
    defaultValue: 30000,
    },
    ],
    },
    output: {
    fields: [
    { name: 'ok', valueType: 'boolean', title: '是否成功' },
    { name: 'isError', valueType: 'boolean', title: '工具是否报错' },
    { name: 'text', valueType: 'string', title: '文本结果' },
    { name: 'content', valueType: 'array', title: '原始内容块' },
    { name: 'structured', valueType: 'object', title: '结构化结果' },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要调用用户已配置的 MCP 服务工具时。',
    whenNotToUse: '普通网站请求使用 HTTP / Playwright HTTP 请求。',
    examples: [],
    sideEffects: ['network'],
    idempotent: false,
    retryable: true,
    },
  ]
}
