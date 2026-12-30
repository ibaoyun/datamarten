import type { NodeType } from '@datamarten/core'
import { exampleInputForFields } from './helpers.ts'

function simpleNode(
  typeKey: string,
  title: string,
  description: string,
  category: string,
  inputFields: NodeType['input']['fields'],
  outputFields: NodeType['output']['fields'],
  tags: string[],
  whenToUse: string,
): NodeType {
  return {
    typeKey, title, description, version: 1, category, tags,
    input: { fields: inputFields },
    output: { fields: outputFields },
    properties: { fields: [] },
    whenToUse,
    examples: [{ title, input: exampleInputForFields(inputFields) }],
    sideEffects: typeKey.startsWith('io.') || typeKey.startsWith('encode.')
      ? ['filesystem'] : ['none'],
    idempotent: true,
    retryable: true,
  }
}

export function ioNodes(): NodeType[] {
  return [
    {
    typeKey: 'io.file_path',
    title: '文件路径拆解',
    description: '将完整文件路径拆解为目录路径、文件名（不含扩展名）和扩展名。',
    version: 1,
    category: 'io',
    tags: ['io', 'file', 'path'],
    input: {
    fields: [
    {
    name: 'path',
    valueType: 'string',
    required: true,
    title: '文件路径',
    description:
    '要拆解的完整文件路径，例如 C:/data/report.pdf；支持引用前序节点输出。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'path',
    valueType: 'string',
    title: '目录路径',
    description:
    '拆解出的目录路径部分，包含末尾路径分隔符；没有目录部分时为空字符串。',
    },
    {
    name: 'fileName',
    valueType: 'string',
    title: '文件名',
    description: '拆解出的文件名部分，不包含扩展名。',
    },
    {
    name: 'fileNameWithExt',
    valueType: 'string',
    title: '文件名（含扩展名）',
    description: '拆解出的文件名和扩展名组合，例如 report.pdf；无扩展名时仅为文件名。',
    },
    {
    name: 'ext',
    valueType: 'string',
    title: '扩展名',
    description: '拆解出的扩展名，不带点号；没有扩展名时为空字符串。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要从完整文件路径中分别取出目录、文件名和扩展名时。',
    whenNotToUse: '需要判断路径是否存在请使用路径/文件存在性节点；获取目录下文件列表请使用获取目录文件节点。',
    examples: [
    { title: '拆解文件路径', input: { path: 'C:/data/report.pdf' } },
    { title: '拆解相对路径', input: { path: 'downloads/archive.tar.gz' } },
    ],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'io.files',
    title: '获取目录文件',
    description: '获取指定目录下的文件完整路径列表，可选是否递归包含子目录。',
    version: 1,
    category: 'io',
    tags: ['io', 'file', 'list'],
    input: {
    fields: [
    {
    name: 'path',
    valueType: 'string',
    required: true,
    title: '目录路径',
    description:
    '要读取的目录路径，例如 C:/data 或 downloads；支持引用前序节点输出。',
    },
    {
    name: 'includeSubdirectories',
    valueType: 'boolean',
    defaultValue: false,
    title: '包含子目录',
    description:
    '开启后递归读取子目录中的文件；关闭时只读取当前目录。',
    },
    {
    name: 'extensions',
    valueType: 'array',
    title: '文件类型过滤',
    description:
    '只返回指定扩展名的文件，例如 .txt、.json、.png；不带点也可（如 txt，会自动补全为 .txt）；留空返回所有文件；每项支持引用前序节点输出。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'files',
    valueType: 'array',
    title: '文件列表',
    description:
    '文件完整路径字符串数组（包含路径和文件名）；包含子目录时递归返回子目录中的文件路径。',
    },
    {
    name: 'count',
    valueType: 'integer',
    title: '文件数量',
    description: '返回的文件路径总数。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要列出本地目录下的文件完整路径，或递归获取子目录文件路径时。',
    whenNotToUse: '读取单个文件内容请使用文件读写节点；判断路径是否存在请使用路径存在判断节点。',
    examples: [
    { title: '读取当前目录文件', input: { path: 'C:/data' } },
    {
    title: '递归读取子目录文件',
    input: { path: 'C:/data', includeSubdirectories: true },
    },
    {
    title: '只获取文本和 JSON 文件',
    input: { path: 'C:/data', extensions: ['.txt', '.json'] },
    },
    ],
    sideEffects: ['filesystem'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'io.file_read_write',
    title: '文件读写',
    description: '读取、写入（覆盖）或追加本地文件内容。',
    version: 1,
    category: 'io',
    tags: ['io', 'file', 'read', 'write'],
    input: {
    fields: [
    {
    name: 'operation',
    valueType: 'string',
    defaultValue: 'read',
    editor: 'select',
    options: ['read', 'write', 'append'],
    title: '操作',
    description:
    'read 读取文件内容到 value；write 覆盖写入文件；append 追加内容到文件末尾。',
    },
    {
    name: 'path',
    valueType: 'string',
    required: true,
    title: '文件路径',
    description:
    '要读取或写入的文件完整路径；write/append 时父目录不存在会自动创建；支持引用前序节点输出。',
    },
    {
    name: 'encoding',
    valueType: 'string',
    defaultValue: 'utf8',
    editor: 'select',
    options: ['utf8', 'base64'],
    title: '编码',
    description:
    'utf8 按 UTF-8 文本处理；base64 读取时返回 Base64 字符串，写入时把输入文本按 Base64 解码后写入文件。默认 utf8。',
    },
    {
    name: 'text',
    valueType: 'string',
    editor: 'textarea',
    title: '写入内容',
    description:
    'write 写入或 append 追加的文本内容，支持引用前序节点输出；read 操作不使用。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'value',
    valueType: 'string',
    title: '文件内容',
    description:
    'read 操作返回的文件内容；utf8 为文本，base64 为 Base64 字符串。',
    },
    {
    name: 'bytes',
    valueType: 'integer',
    title: '读取字节数',
    description: 'read 操作读取的文件字节数。',
    },
    {
    name: 'written',
    valueType: 'integer',
    title: '写入字节数',
    description: 'write/append 操作实际写入的字节数。',
    },
    {
    name: 'path',
    valueType: 'string',
    title: '文件路径',
    description: 'write/append 操作写入的文件路径。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要读取本地文件文本内容，或写入、追加文本到本地文件时。',
    whenNotToUse: '读写 Excel/PDF 等结构化文档请使用对应的 Office/PDF 节点；二进制文件下载请使用 HTTP 请求或 Curl 节点。',
    examples: [
    { title: '读取文本文件', input: { operation: 'read', path: 'data/input.txt' } },
    {
    title: '写入文本文件',
    input: { operation: 'write', path: 'out/result.txt', text: 'hello' },
    },
    {
    title: '追加一行日志',
    input: { operation: 'append', path: 'out/log.txt', text: 'done\n' },
    },
    ],
    sideEffects: ['filesystem'],
    idempotent: false,
    retryable: true,
    },
    simpleNode('io.folder_create', '创建目录', '递归创建目录。', 'io', [
    {
      name: 'path',
      valueType: 'string',
      required: true,
      title: '目录路径',
      description: '要递归创建的目录完整路径；父目录不存在时一并创建。',
    },
    ], [{ name: 'path', valueType: 'string' }], ['io', 'folder'], '需要创建目录及其父目录时。'),
    {
    typeKey: 'io.file_delete',
    title: '删除文件/目录',
    description: '删除指定的文件或目录，可选是否递归删除目录内容。',
    version: 1,
    category: 'io',
    tags: ['io', 'file', 'delete'],
    input: {
    fields: [
    {
    name: 'path',
    valueType: 'string',
    required: true,
    title: '文件或目录路径',
    description:
    '要删除的文件或目录完整路径，支持引用前序节点输出；路径不存在时不会报错。',
    },
    {
    name: 'recursive',
    valueType: 'boolean',
    defaultValue: true,
    title: '递归删除目录',
    description:
    '开启后，路径为目录时会递归删除目录及其全部内容；关闭时仅可删除文件或空目录。删除后不可恢复。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'deleted',
    valueType: 'string',
    title: '已删除路径',
    description: '本次操作删除的文件或目录路径。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要删除本地文件、空目录或整个目录树时。',
    whenNotToUse: '删除前如需确认路径是否存在，可先结合路径/文件存在性节点；请谨慎开启递归删除。',
    examples: [
    { title: '删除单个文件', input: { path: 'C:/data/temp.txt' } },
    {
    title: '递归删除目录',
    input: { path: 'C:/data/temp', recursive: true },
    },
    ],
    sideEffects: ['filesystem'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'io.path_exists',
    title: '路径/文件存在性',
    description: '判断指定文件或目录路径是否存在，并返回类型和大小。',
    version: 1,
    category: 'io',
    tags: ['io', 'path'],
    input: {
    fields: [
    {
    name: 'path',
    valueType: 'string',
    required: true,
    title: '路径',
    description:
    '要检查的文件或目录完整路径，支持引用前序节点输出。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'exists',
    valueType: 'boolean',
    title: '是否存在',
    description: '路径存在时为 true，不存在时为 false。',
    },
    {
    name: 'isFile',
    valueType: 'boolean',
    title: '是否为文件',
    description: '路径存在且为普通文件时为 true。',
    },
    {
    name: 'isDirectory',
    valueType: 'boolean',
    title: '是否为目录',
    description: '路径存在且为目录时为 true。',
    },
    {
    name: 'size',
    valueType: 'integer',
    title: '大小（字节）',
    description: '文件大小（字节）；不存在或非普通文件时可能为 0。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要判断文件或目录是否存在，或区分路径是文件还是目录时。',
    whenNotToUse: '获取目录下的文件列表请使用获取目录文件节点；读取文件内容请使用文件读写节点。',
    examples: [
    { title: '检查文件是否存在', input: { path: 'C:/data/input.txt' } },
    { title: '检查目录是否存在', input: { path: 'C:/data' } },
    ],
    sideEffects: ['filesystem'],
    idempotent: true,
    retryable: true,
    },
  ]
}
