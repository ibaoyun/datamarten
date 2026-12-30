import type { NodeType } from '@datamarten/core'

export function officeNodes(): NodeType[] {
  return [
    {
    typeKey: 'office.excel_read',
    title: '读取 Excel',
    description: '读取 xlsx 工作表，按表头转成记录或返回矩阵。',
    version: 1,
    category: 'office',
    tags: ['office', 'excel', 'read'],
    input: {
    fields: [
    {
    name: 'path',
    valueType: 'string',
    required: true,
    title: 'Excel 文件路径',
    description: '要读取的 .xlsx 文件完整路径，支持引用前序节点输出。',
    },
    {
    name: 'sheet',
    valueType: 'string',
    title: '工作表名称',
    description: '选择要读取的工作表；选择 Excel 文件后自动解析工作表列表，留空时读取第一个工作表。',
    },
    {
    name: 'headerRow',
    valueType: 'integer',
    defaultValue: 1,
    title: '表头行号',
    description:
    '指定第几行作为表头并转换为对象数组，默认 1；设为 0 时返回二维数组矩阵（包含全部行）。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'sheet',
    valueType: 'string',
    title: '工作表名称',
    description: '实际读取的工作表名称。',
    },
    {
    name: 'sheetNames',
    valueType: 'array',
    title: '全部工作表',
    description: '工作簿中的所有工作表名称列表。',
    },
    {
    name: 'rows',
    valueType: 'array',
    title: '数据行',
    description:
    '读取到的数据；表头行号大于 0 时为对象数组，表头行号为 0 时为二维数组矩阵（包含表头行）。',
    },
    {
    name: 'count',
    valueType: 'integer',
    title: '数据行数',
    description: '返回的 rows 数量；矩阵模式包含表头行。',
    },
    ],
    },
    properties: {
    fields: [
    {
    name: 'excelSheetsPath',
    valueType: 'string',
    visible: false,
    title: '工作表缓存路径',
    description: '前端用于缓存工作表列表的文件路径。',
    },
    {
    name: 'excelSheets',
    valueType: 'array',
    visible: false,
    title: '工作表缓存',
    description: '前端缓存的工作表名称列表，文件路径变化时重新解析并在选择文件后保存。',
    },
    ],
    },
    whenToUse: '需要读取已有 Excel 文件中的工作表数据时。',
    whenNotToUse: '写入 Excel 请使用写入 Excel 节点；只读取普通文本文件请使用文件读写节点。',
    examples: [
    {
    title: '读取第一个工作表',
    input: { path: 'data.xlsx' },
    },
    {
    title: '读取指定工作表并按第一行转对象',
    input: { path: 'data.xlsx', sheet: 'Sheet1', headerRow: 1 },
    },
    {
    title: '读取二维矩阵',
    input: { path: 'data.xlsx', headerRow: 0 },
    },
    ],
    sideEffects: ['filesystem'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'office.excel_write',
    title: '写入 Excel',
    description: '把记录写入 xlsx 工作表，自动生成表头。',
    version: 1,
    category: 'office',
    tags: ['office', 'excel', 'write'],
    input: {
    fields: [
    {
    name: 'path',
    valueType: 'string',
    title: 'Excel 文件路径',
    description:
    '保存的 .xlsx 文件完整路径；缺少 .xlsx 后缀时会自动补全；父目录不存在时会自动创建；留空时自动生成到系统临时目录下的 datamarten-excel 目录，并使用随机 GUID 文件名；支持引用前序节点输出。',
    },
    {
    name: 'sheet',
    valueType: 'string',
    defaultValue: 'Sheet1',
    title: '工作表名称',
    description: '要写入的工作表名称，默认 Sheet1。',
    },
    {
    name: 'rows',
    valueType: 'array',
    required: true,
    title: '数据行',
    description:
    '要写入的数据行对象数组；每个元素为 JSON 对象，键名默认作为表头，例如 [{"name":"A","value":1}]；支持引用前序节点输出。',
    },
    {
    name: 'headers',
    valueType: 'array',
    title: '表头列',
    description:
    '指定写入的列顺序和表头名称；留空时使用第一行对象的键名；每项为字符串。',
    },
    {
    name: 'overwrite',
    valueType: 'boolean',
    defaultValue: true,
    title: '覆盖已有文件',
    description:
    '开启时创建或覆盖整个 Excel 文件；关闭时若文件已存在，则追加到同名工作表已有数据之后。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'path',
    valueType: 'string',
    title: 'Excel 文件路径',
    description:
    '实际保存的 .xlsx 文件完整路径；输入路径留空时返回自动生成的文件路径。',
    },
    {
    name: 'sheet',
    valueType: 'string',
    title: '工作表名称',
    description: '实际写入的工作表名称。',
    },
    {
    name: 'rowsWritten',
    valueType: 'integer',
    title: '写入行数',
    description: '本次写入的数据行数量（不含表头）。',
    },
    {
    name: 'headers',
    valueType: 'array',
    title: '实际表头',
    description: '本次写入使用的表头列顺序。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要把抓取或查询得到的结构化数据保存为 Excel 文件时。',
    whenNotToUse: '只需要导出 CSV 或 PDF 表格时请使用对应的导出节点。',
    examples: [
    {
    title: '导出公告',
    input: {
    path: 'notices.xlsx',
    rows: [{ title: 'A', url: 'https://example.com' }],
    },
    },
    {
    title: '追加到已有工作表',
    input: {
    path: 'notices.xlsx',
    sheet: 'Sheet1',
    rows: [{ title: 'B', url: 'https://example.com/b' }],
    overwrite: false,
    },
    },
    ],
    sideEffects: ['filesystem'],
    idempotent: false,
    retryable: true,
    },
    {
    typeKey: 'markitdown.convert',
    title: 'MarkItDown 转换',
    description: '调用 markitdown 把 PDF/Office/HTML 等文件转换为 Markdown。',
    version: 1,
    category: 'office',
    tags: ['markitdown', 'markdown', 'pdf', 'office', 'cli'],
    input: {
    fields: [
    {
    name: 'inputFile',
    valueType: 'string',
    required: true,
    title: '输入文件路径',
    description:
    '要转换的本地文件完整路径（支持 PDF、Word、Excel、PowerPoint、HTML 等 MarkItDown 支持的格式）；支持引用前序节点输出。',
    },
    {
    name: 'outputFile',
    valueType: 'string',
    title: '输出 Markdown 文件',
    description:
    '可选。填写后把转换结果保存到该文件路径（建议使用 .md 后缀），父目录不存在时自动创建；留空时自动生成到系统临时目录下的 datamarten-markdown 目录，并使用随机 GUID 文件名，同时返回 markdown 文本和实际 outputFile 路径；支持引用前序节点输出。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    defaultValue: 120000,
    title: '超时（毫秒）',
    description: '转换命令最长运行时间，默认 120000 毫秒。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'ok',
    valueType: 'boolean',
    title: '是否成功',
    description: '转换命令退出码为 0 时为 true。',
    },
    {
    name: 'exitCode',
    valueType: 'integer',
    title: '退出码',
    description: 'MarkItDown 命令退出码。',
    },
    {
    name: 'markdown',
    valueType: 'string',
    title: 'Markdown 内容',
    description: '未指定输出文件时返回的转换结果文本；指定输出文件时由文件保存。',
    },
    {
    name: 'outputFile',
    valueType: 'string',
    title: '输出文件',
    description:
    '实际保存的 Markdown 文件完整路径；输入输出文件留空时返回自动生成的临时文件路径。',
    },
    {
    name: 'stderr',
    valueType: 'string',
    title: '错误输出',
    description: '命令的标准错误输出；成功时通常为空。',
    },
    {
    name: 'durationMs',
    valueType: 'integer',
    title: '耗时（毫秒）',
    description: '执行转换所花费的时间。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse:
    '需要把本地 PDF、Office 文档、HTML 等文件转换为 Markdown 文本，供 LLM 总结、抽取或脚本后续处理时。',
    whenNotToUse:
    '需要读取或写入普通文本文件请使用文件读写节点；需要读取 Excel 结构化数据请使用读取 Excel 节点。',
    examples: [
    {
    title: 'PDF 转 Markdown 文件',
    input: { inputFile: 'doc.pdf', outputFile: 'doc.md' },
    },
    {
    title: '直接返回 Markdown 文本',
    input: { inputFile: 'report.docx' },
    },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'office.table_pdf_export',
    title: '数据表导出 PDF',
    description: '选择任务中的数据表，配置标题、页眉页脚、正文模式和字段样式后导出为 PDF。',
    version: 1,
    category: 'office',
    tags: ['office', 'pdf', 'table', 'export'],
    input: {
    fields: [
    {
    name: 'table',
    valueType: 'string',
    required: true,
    editor: 'table',
    title: '数据表',
    description: '选择当前任务中要导出的数据表。',
    },
    {
    name: 'location',
    valueType: 'string',
    required: true,
    title: '导出目录',
    description: 'PDF 文件保存目录，目录不存在时自动创建；支持引用前序节点输出。',
    },
    {
    name: 'exportFileName',
    valueType: 'string',
    title: '文件名',
    description:
    '导出文件名，可省略 .pdf 后缀；留空自动生成“表名_日期_时间.pdf”；支持引用前序节点输出。',
    },
    {
    name: 'layoutMode',
    valueType: 'string',
    defaultValue: 'table',
    editor: 'select',
    options: ['table', 'block'],
    title: '正文模式',
    description: 'table：以表格形式展示每条记录；block：每条记录作为独立区块展示。',
    },
    {
    name: 'header',
    valueType: 'object',
    title: '页眉',
    description: '显示在每一页顶部，文本留空则不显示页眉。',
    children: [
    { name: 'text', valueType: 'string', defaultValue: '', title: '文本', description: '页眉文本，留空不显示。' },
    { name: 'align', valueType: 'string', defaultValue: 'center', editor: 'select', options: ['left', 'center', 'right'], title: '对齐' },
    { name: 'bold', valueType: 'boolean', defaultValue: false, title: '加粗' },
    { name: 'fontSize', valueType: 'number', defaultValue: 12, title: '字号' },
    ],
    },
    {
    name: 'footer',
    valueType: 'object',
    title: '页脚',
    description: '显示在每一页底部，支持 {page} 页码和 {total} 总页数占位符；文本留空则不显示页脚。',
    children: [
    { name: 'text', valueType: 'string', defaultValue: '', title: '文本', description: '页脚文本，支持 {page} 和 {total}。' },
    { name: 'align', valueType: 'string', defaultValue: 'center', editor: 'select', options: ['left', 'center', 'right'], title: '对齐' },
    { name: 'bold', valueType: 'boolean', defaultValue: false, title: '加粗' },
    { name: 'fontSize', valueType: 'number', defaultValue: 9, title: '字号' },
    ],
    },
    {
    name: 'title',
    valueType: 'object',
    title: '主标题',
    description: '显示在正文开头（仅第一页）。',
    children: [
    { name: 'text', valueType: 'string', defaultValue: '', title: '文本', description: '主标题文本，留空不显示。' },
    { name: 'align', valueType: 'string', defaultValue: 'center', editor: 'select', options: ['left', 'center', 'right'], title: '对齐' },
    { name: 'bold', valueType: 'boolean', defaultValue: true, title: '加粗' },
    { name: 'fontSize', valueType: 'number', defaultValue: 20, title: '字号' },
    ],
    },
    {
    name: 'subtitle',
    valueType: 'object',
    title: '副标题',
    description: '显示在主标题下方（仅第一页），文本留空不显示。',
    children: [
    { name: 'text', valueType: 'string', defaultValue: '', title: '文本', description: '副标题文本，留空不显示。' },
    { name: 'align', valueType: 'string', defaultValue: 'center', editor: 'select', options: ['left', 'center', 'right'], title: '对齐' },
    { name: 'bold', valueType: 'boolean', defaultValue: false, title: '加粗' },
    { name: 'fontSize', valueType: 'number', defaultValue: 14, title: '字号' },
    ],
    },
    {
    name: 'fieldStyles',
    valueType: 'array',
    editor: 'table-pdf-field-styles',
    title: '字段配置',
    description:
    '配置导出字段的顺序、是否输出、字号、加粗、对齐和颜色；元素格式：{fieldName, fontSize, bold, align, color, enabled}。留空时按数据表字段默认样式全部导出。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'fileName',
    valueType: 'string',
    title: '导出文件',
    description: '导出的 PDF 文件完整路径。',
    },
    {
    name: 'rows',
    valueType: 'integer',
    title: '导出行数',
    description: '导出到 PDF 的数据行数量。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要把当前任务中的数据表按自定义样式导出为 PDF 文件时。',
    whenNotToUse: '需要导出 Excel 文件请使用写入 Excel 节点；需要保存网页 PDF 请使用 Playwright PDF 节点。',
    examples: [
    {
    title: '导出数据表为 PDF',
    input: {
    table: 'tbl_demo',
    location: 'reports',
    exportFileName: '公告列表',
    layoutMode: 'table',
    title: { text: '公告列表', align: 'center', bold: true, fontSize: 20 },
    fieldStyles: [],
    },
    },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: true,
    retryable: true,
    },
  ]
}
