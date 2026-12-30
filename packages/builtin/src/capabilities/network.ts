import type { NodeType } from '@datamarten/core'

export function networkNodes(): NodeType[] {
  return [
    {
    typeKey: 'http.request',
    title: 'HTTP 请求',
    description: '发起 HTTP 请求并返回状态、响应头和响应体。',
    version: 1,
    category: 'network',
    tags: ['http', 'network'],
    input: {
    fields: [
    {
    name: 'url',
    valueType: 'string',
    required: true,
    title: 'URL 地址',
    description: '请求地址，支持引用前序节点输出。',
    },
    {
    name: 'method',
    valueType: 'string',
    defaultValue: 'GET',
    title: '请求方法',
    editor: 'select',
    options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
    description: 'HTTP 请求方法。',
    },
    {
    name: 'params',
    valueType: 'object',
    editor: 'key-value-ref',
    title: '查询参数',
    description: 'URL 查询参数；每个值可引用前序节点输出。',
    },
    {
    name: 'headers',
    valueType: 'object',
    editor: 'key-value-ref',
    title: '请求头',
    description: '请求头；每个值可引用前序节点输出。',
    },
    {
    name: 'contentType',
    valueType: 'string',
    defaultValue: 'application/json',
    title: 'Content-Type',
    description: '请求体 Content-Type 类型。',
    },
    {
    name: 'contentTypeExtra',
    valueType: 'string',
    defaultValue: 'charset=utf-8',
    title: 'Content-Type 附加参数',
    description: 'Content-Type 附加参数，例如 charset=utf-8。',
    },
    {
    name: 'data',
    valueType: 'object',
    editor: 'key-value-ref',
    title: '请求体',
    description:
    '请求体键值；每个值可引用前序节点输出；按 Content-Type 序列化为 JSON、表单或 multipart。',
    },
    {
    name: 'savePath',
    valueType: 'string',
    title: '保存目录',
    description: '响应文件保存目录；留空不保存。',
    },
    {
    name: 'fileName',
    valueType: 'string',
    title: '文件名',
    description: '响应文件名；留空自动命名。',
    },
    {
    name: 'followRedirects',
    valueType: 'boolean',
    defaultValue: true,
    title: '跟随重定向',
    description: '是否自动跟随 3xx 重定向。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    defaultValue: 120000,
    title: '无响应超时（毫秒）',
    description:
    '等待服务器响应或相邻数据块的超时时间，默认 120000；设为 0 表示不限制超时。',
    },
    ],
    },
    output: {
    allowAdditional: true,
    fields: [
    { name: 'status', valueType: 'integer', title: '状态码' },
    { name: 'ok', valueType: 'boolean', title: '是否成功' },
    { name: 'contentType', valueType: 'string', title: '响应 Content-Type' },
    { name: 'headers', valueType: 'object', title: '响应头' },
    {
    name: 'body',
    valueType: 'string',
    title: '响应体',
    description: '文本响应体；二进制响应不返回正文而保存为文件。',
    },
    {
    name: 'json',
    valueType: 'object',
    title: 'JSON 响应',
    description: '响应体解析后的 JSON；非 JSON 时为空。',
    },
    {
    name: 'outputFile',
    valueType: 'string',
    title: '保存文件',
    description: '二进制响应保存后的完整文件路径。',
    },
    { name: 'fileName', valueType: 'string', title: '文件名' },
    {
    name: 'fileSize',
    valueType: 'integer',
    title: '文件大小（字节）',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要调用接口或下载数据时。',
    whenNotToUse: '需要浏览器渲染或点击操作时，使用 browser 能力。',
    examples: [
    {
    title: '获取 JSON',
    input: { url: 'https://example.com/api/notices' },
    },
    ],
    sideEffects: ['network'],
    idempotent: false,
    retryable: true,
    permissions: ['network'],
    },
    {
    typeKey: 'curl.run',
    title: 'Curl 请求',
    description: '调用 curl 发起 HTTP/HTTPS/FTP 请求或下载文件。',
    version: 1,
    category: 'network',
    tags: ['curl', 'http', 'download', 'cli'],
    input: {
    fields: [
    {
    name: 'url',
    valueType: 'string',
    required: true,
    title: 'URL 地址',
    description: '请求或下载地址，支持引用前序节点输出。',
    },
    {
    name: 'method',
    valueType: 'string',
    defaultValue: 'GET',
    title: '请求方法',
    editor: 'select',
    options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
    description: 'HTTP 请求方法。',
    },
    {
    name: 'headers',
    valueType: 'object',
    editor: 'key-value-ref',
    title: '请求头',
    description: '请求头；每个值可引用前序节点输出。',
    },
    {
    name: 'body',
    valueType: 'string',
    editor: 'textarea',
    title: '请求体',
    description: '请求体文本；支持引用前序节点输出，留空不发送。',
    },
    {
    name: 'cookie',
    valueType: 'string',
    title: 'Cookie',
    description: '附加 Cookie 请求头，例如 a=1; b=2。',
    },
    {
    name: 'username',
    valueType: 'string',
    title: '用户名',
    description: 'HTTP Basic Auth 用户名；留空不启用。',
    },
    {
    name: 'password',
    valueType: 'string',
    title: '密码',
    description: 'HTTP Basic Auth 密码，仅填写用户名时生效。',
    },
    {
    name: 'outputFile',
    valueType: 'string',
    title: '输出文件',
    description:
    '响应保存到的完整文件路径；留空时响应输出到 stdout；下载文件时建议填写。',
    },
    {
    name: 'followRedirects',
    valueType: 'boolean',
    defaultValue: true,
    title: '跟随重定向',
    description: '是否自动跟随 3xx 重定向。',
    },
    {
    name: 'insecure',
    valueType: 'boolean',
    defaultValue: false,
    title: '跳过 SSL 验证',
    description: '跳过 TLS 证书验证（不安全，仅调试用）。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    defaultValue: 120000,
    title: '超时（毫秒）',
    description:
    'Curl 请求总超时，单位毫秒，默认 120000；设为 0 表示不限制超时。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'ok', valueType: 'boolean', title: '是否成功' },
    {
    name: 'exitCode',
    valueType: 'integer',
    title: '退出码',
    description: 'curl 进程退出码，0 表示成功。',
    },
    {
    name: 'stdout',
    valueType: 'string',
    title: '标准输出',
    description: '未写入输出文件时的响应内容。',
    },
    {
    name: 'stderr',
    valueType: 'string',
    title: '标准错误',
    description: 'curl 输出的错误信息。',
    },
    {
    name: 'outputFile',
    valueType: 'string',
    title: '输出文件',
    description: '填写了输出文件时的保存路径。',
    },
    {
    name: 'durationMs',
    valueType: 'integer',
    title: '耗时（毫秒）',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要 curl 的下载、上传或特殊协议能力时。',
    whenNotToUse: '普通 JSON API 调用优先使用 http.request。',
    examples: [
    {
    title: '下载文件',
    input: {
    url: 'https://example.com/file.zip',
    outputFile: 'downloads/file.zip',
    },
    },
    ],
    sideEffects: ['network', 'filesystem', 'process'],
    idempotent: false,
    retryable: true,
    },
    {
    typeKey: 'api.method',
    title: 'WebAPI 方法调用',
    description: '调用全局 WebAPI 管理中已定义的接口方法。',
    version: 1,
    category: 'network',
    tags: ['webapi', 'http', 'api'],
    input: {
    allowAdditional: true,
    fields: [
    {
    name: 'method',
    valueType: 'string',
    required: true,
    title: '接口方法',
    editor: 'webapi-method',
    description: '选择 WebAPI 管理中已定义的接口方法。',
    },
    {
    name: 'timeoutSeconds',
    valueType: 'integer',
    title: '超时（秒）',
    defaultValue: 30,
    },
    ],
    },
    output: {
    allowAdditional: true,
    fields: [
    {
    name: 'response',
    valueType: 'object',
    title: 'HTTP 响应',
    children: [
    { name: 'status', valueType: 'integer', title: '状态码' },
    { name: 'ok', valueType: 'boolean', title: '是否成功' },
    { name: 'body', valueType: 'string', title: '响应原文' },
    { name: 'headers', valueType: 'object', title: '响应头' },
    ],
    },
    ],
    },
    properties: { fields: [] },
    whenToUse:
    '需要调用已经在 WebAPI 管理中定义好的第三方接口方法时。',
    whenNotToUse:
    '任意网站的临时 HTTP/API 抓取请使用 HTTP 请求或 Playwright HTTP 请求。',
    examples: [],
    sideEffects: ['network'],
    idempotent: false,
    retryable: true,
    },
  ]
}
