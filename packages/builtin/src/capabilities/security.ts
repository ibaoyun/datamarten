import type { NodeType } from '@datamarten/core'

export function securityNodes(): NodeType[] {
  return [
    {
    typeKey: 'security.signature',
    title: 'HMAC 签名',
    description: '使用密钥和哈希算法对内容生成 HMAC 签名。',
    version: 1,
    category: 'security',
    tags: ['security', 'hmac', 'signature'],
    input: {
    fields: [
    {
    name: 'algorithm',
    valueType: 'string',
    defaultValue: 'sha256',
    title: '哈希算法',
    editor: 'select',
    options: ['md5', 'sha1', 'sha256', 'sha384', 'sha512'],
    description: '用于计算 HMAC 的哈希算法。',
    },
    {
    name: 'secret',
    valueType: 'string',
    required: true,
    title: '密钥',
    description: '用于 HMAC 签名的密钥文本。',
    },
    {
    name: 'payload',
    valueType: 'string',
    required: true,
    editor: 'textarea',
    title: '签名内容',
    description: '要签名的原始文本，支持引用前序节点输出。',
    },
    {
    name: 'encoding',
    valueType: 'string',
    defaultValue: 'hex',
    title: '输出编码',
    editor: 'select',
    options: ['hex', 'base64'],
    description: '签名结果的文本编码格式。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'signature',
    valueType: 'string',
    title: '签名结果',
    description: '按所选编码输出的 HMAC 签名。',
    },
    {
    name: 'algorithm',
    valueType: 'string',
    title: '算法',
    description: '实际使用的哈希算法。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要生成接口请求 HMAC 签名时。',
    examples: [
    {
    title: 'HMAC-SHA256',
    input: { algorithm: 'sha256', secret: 'secret', payload: 'hello' },
    },
    ],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'security.jwt',
    title: 'JWT',
    description: '签发或校验 HS256 JWT。',
    version: 1,
    category: 'security',
    tags: ['security', 'jwt'],
    input: {
    fields: [
    {
    name: 'operation',
    valueType: 'string',
    defaultValue: 'sign',
    title: '操作',
    editor: 'select',
    options: ['sign', 'verify'],
    description: '签发新的 JWT，或校验已有 JWT。',
    },
    {
    name: 'secret',
    valueType: 'string',
    required: true,
    title: '密钥',
    description: 'HS256 签名密钥。',
    },
    {
    name: 'payload',
    valueType: 'object',
    title: '载荷',
    editor: 'json',
    description: '签发时写入 JWT 的 JSON 载荷，支持引用前序对象输出。',
    },
    {
    name: 'token',
    valueType: 'string',
    title: '待校验令牌',
    description: '仅校验操作使用；签发时忽略。',
    },
    {
    name: 'expiresInSeconds',
    valueType: 'integer',
    title: '有效期（秒）',
    description: '仅签发操作使用；填写后会写入 exp 过期时间，留空不设置。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'token',
    valueType: 'string',
    title: 'JWT 令牌',
    description: '签发操作生成的 JWT；校验操作不返回。',
    },
    {
    name: 'valid',
    valueType: 'boolean',
    title: '是否有效',
    description: '校验操作的结果。',
    },
    {
    name: 'payload',
    valueType: 'object',
    title: '载荷内容',
    description: '签发或校验解析出的 JWT 载荷对象。',
    },
    {
    name: 'reason',
    valueType: 'string',
    title: '失败原因',
    description: '校验失败时的原因说明。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要签发访问令牌或校验 JWT 内容时。',
    examples: [
    {
    title: '签发 JWT',
    input: { operation: 'sign', secret: 'secret', payload: { sub: 'u1' } },
    },
    ],
    sideEffects: ['none'],
    idempotent: false,
    retryable: true,
    },
  ]
}
