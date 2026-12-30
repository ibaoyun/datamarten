import type { NodeType } from '@datamarten/core'

export function encodingNodes(): NodeType[] {
  return [
    {
    typeKey: 'encode.base64',
    title: 'Base64',
    description: '对文本进行 Base64 编码或解码。',
    version: 1,
    category: 'encoding',
    tags: ['encode', 'base64'],
    input: {
    fields: [
    {
    name: 'operation',
    valueType: 'string',
    defaultValue: 'encode',
    title: '操作',
    editor: 'select',
    options: ['encode', 'decode'],
    description: '编码为 Base64 文本，或从 Base64 解码为原始文本。',
    },
    {
    name: 'value',
    valueType: 'string',
    required: true,
    title: '输入内容',
    description:
    '编码时填写原始文本；解码时填写 Base64 字符串；支持引用前序节点输出。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'value',
    valueType: 'string',
    title: '输出结果',
    description: '编码或解码后的文本。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要对文本进行 Base64 编码或解码时。',
    examples: [{ title: 'Base64 编码', input: { operation: 'encode', value: 'hello' } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'url.encode',
    title: 'URL 编码',
    description: '对 URL 片段进行 encodeURIComponent 编码或解码。',
    version: 1,
    category: 'encoding',
    tags: ['url', 'encode'],
    input: {
    fields: [
    {
    name: 'operation',
    valueType: 'string',
    defaultValue: 'encode',
    title: '操作',
    editor: 'select',
    options: ['encode', 'decode'],
    description: '对文本进行 URL 编码或解码。',
    },
    {
    name: 'value',
    valueType: 'string',
    required: true,
    title: '输入内容',
    description: '要编码或解码的文本，支持引用前序节点输出。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'value',
    valueType: 'string',
    title: '输出结果',
    description: 'URL 编码或解码后的文本。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要拼接或解析 URL 查询参数中的特殊字符时。',
    examples: [{ title: 'URL 编码', input: { operation: 'encode', value: 'a b&c' } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'encode.gbk',
    title: 'GBK 编解码',
    description:
    '在字符串与 GBK 字节数组之间转换：编码得到字节数组，解码字节数组得到字符串。',
    version: 1,
    category: 'encoding',
    tags: ['encode', 'gbk', 'decode'],
    input: {
    fields: [
    {
    name: 'operation',
    valueType: 'string',
    defaultValue: 'encode',
    title: '操作类型',
    editor: 'select',
    options: ['encode', 'decode'],
    description: '编码：字符串 → 字节数组；解码：字节数组 → 字符串。',
    },
    {
    name: 'value',
    valueType: 'object',
    required: true,
    editor: 'value-input',
    title: '输入数据',
    description:
    '编码时填写字符串；解码时提供 GBK 字节数组（如 [214,208,206,196]）；支持引用前序节点输出。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'value',
    valueType: 'object',
    title: '输出结果',
    description:
    '编码操作为 GBK 字节数组（整数数组）；解码操作为字符串。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要在字符串与 GBK 字节数组之间转换时。',
    examples: [
    { title: 'GBK 编码', input: { operation: 'encode', value: '中文' } },
    {
    title: 'GBK 解码',
    input: { operation: 'decode', value: [214, 208, 206, 196] },
    },
    ],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
  ]
}
