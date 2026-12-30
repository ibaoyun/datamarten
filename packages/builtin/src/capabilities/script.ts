import type { NodeType } from '@datamarten/core'

export function scriptNodes(): NodeType[] {
  return [
    {
    typeKey: 'script.run',
    title: '执行脚本',
    description:
    '在临时目录中运行 Node.js ESM 脚本并返回 stdout / stderr / exitCode；stdout 是合法 JSON 时自动解析到 json 输出。',
    version: 1,
    category: 'script',
    tags: ['script', 'process'],
    input: {
    fields: [
    {
    name: 'script',
    valueType: 'string',
    required: true,
    editor: 'textarea',
    title: '脚本代码',
    description:
    '要执行的 Node.js ESM 脚本内容（保存为 script.mjs）。脚本在临时目录中运行，默认启用 Node 权限模型，仅允许读写该临时目录；使用 console.log 输出结果，stdout 为 JSON 时会自动解析到 json 输出。',
    },
    {
    name: 'args',
    valueType: 'object',
    editor: 'key-value-typed',
    title: '脚本参数',
    description:
    '可选。脚本参数对象；每个子字段会作为同名 JSON 键传入 process.env.DATAMARTEN_ARGS 和 stdin，字段名需与脚本读取的键一致；支持引用前序节点输出。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    defaultValue: 30000,
    title: '超时（毫秒）',
    description:
    '脚本最长运行时间，默认 30000 毫秒；范围 10–300000 毫秒；超时会终止脚本并报错。',
    },
    {
    name: 'memoryMb',
    valueType: 'integer',
    defaultValue: 128,
    title: '内存上限（MB）',
    description:
    'Node.js 堆内存上限（--max-old-space-size），默认 128 MB；范围 16–1024 MB。',
    },
    ],
    },
    output: {
    allowAdditional: true,
    fields: [
    {
    name: 'ok',
    valueType: 'boolean',
    title: '是否成功',
    description: '脚本退出码为 0 时为 true。',
    },
    {
    name: 'stdout',
    valueType: 'string',
    title: '标准输出',
    description: '脚本标准输出文本；stdout 与 stderr 合计最多保留约 1MB。',
    },
    {
    name: 'stderr',
    valueType: 'string',
    title: '错误输出',
    description: '脚本标准错误输出文本；stdout 与 stderr 合计最多保留约 1MB。',
    },
    {
    name: 'exitCode',
    valueType: 'integer',
    title: '退出码',
    description: '脚本进程退出码；0 表示成功。',
    },
    {
    name: 'durationMs',
    valueType: 'integer',
    title: '耗时（毫秒）',
    description: '执行脚本所花费的时间。',
    },
    {
    name: 'data',
    valueType: 'object',
    title: '输出数据',
    description:
    'stdout 解析结果：JSON 对象/数组或字符串结果；若为 JSON 对象，其字段同时展开到节点输出根。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse:
    '用户明确要求写代码，或预置节点确实无法表达的确定性转换、数据处理时；可通过脚本参数接收前序节点结果。',
    whenNotToUse:
    '能用 HTTP/Playwright HTTP 请求、数据表、文本处理等预置节点组合完成时，不要用一个 script 节点包办抓取、解析和写表；读取当前浏览器页面或元素 HTML 应使用 browser.playwright.get_element_html，不要用脚本节点发起请求或拼接页面 HTML 代替。',
    examples: [
    {
    title: '传入参数并输出 JSON',
    input: {
    script:
    "const args = JSON.parse(process.env.DATAMARTEN_ARGS ?? '{}')\nconsole.log(JSON.stringify({ sum: Number(args.a) + Number(args.b) }))",
    args: { a: 1, b: 2 },
    timeoutMs: 30000,
    memoryMb: 128,
    },
    },
    {
    title: '从 stdin 读取参数',
    input: {
    script:
    "let raw = ''\nprocess.stdin.setEncoding('utf8')\nprocess.stdin.on('data', (chunk) => { raw += chunk })\nprocess.stdin.on('end', () => console.log(JSON.stringify(JSON.parse(raw || '{}'))))",
    args: { name: 'demo' },
    },
    },
    ],
    sideEffects: ['process'],
    idempotent: false,
    retryable: false,
    },
  ]
}
