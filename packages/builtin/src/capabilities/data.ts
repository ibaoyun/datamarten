import type { NodeType } from '@datamarten/core'

export function dataNodes(): NodeType[] {
  return [
    {
    typeKey: 'data.table_define',
    title: '定义数据表',
    description: '创建或更新任务数据表的字段 schema 与主键。',
    version: 1,
    category: 'data',
    tags: ['data', 'table', 'schema'],
    input: {
    fields: [
    {
    name: 'table',
    valueType: 'string',
    required: true,
    title: '表名',
    description: '要定义的数据表名称；不存在时自动创建，已存在时更新字段定义。',
    },
    {
    name: 'fields',
    valueType: 'array',
    required: true,
    title: '字段定义',
    description: '字段定义数组：{name, valueType, required}。',
    },
    {
    name: 'keyFields',
    valueType: 'array',
    description: '作为主键/去重键的字段名。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'defined', valueType: 'boolean' },
    { name: 'fields', valueType: 'array' },
    ],
    },
    properties: { fields: [] },
    whenToUse: '写入数据前需要显式定义表结构或主键时。',
    examples: [
    {
    title: '定义公告表',
    input: {
    table: '公告',
    fields: [
    { name: 'title', valueType: 'string', required: true },
    { name: 'url', valueType: 'string' },
    ],
    keyFields: ['title'],
    },
    },
    ],
    sideEffects: ['database'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.table_write',
    title: '写入数据表',
    description: '把记录写入任务数据表，返回写入条数。',
    version: 1,
    category: 'data',
    tags: ['data', 'table', 'write'],
    input: {
    fields: [
    {
    name: 'table',
    valueType: 'string',
    required: true,
    editor: 'table',
    description: '表名或表 ID；优先使用用户可见的表名。',
    },
    {
    name: 'rows',
    valueType: 'array',
    editor: 'table-rows',
    title: '数据行',
    required: true,
    description:
    '要写入的记录数组，或单个记录对象（会自动作为一行写入）；可引用前序节点输出。',
    },
    { name: 'keyFields', valueType: 'array', title: '主键字段' },
    {
    name: 'autoAddFields',
    valueType: 'boolean',
    defaultValue: true,
    title: '自动添加字段',
    description:
    '开启时，写入数据出现表结构中不存在的字段会自动添加到表结构，并保留原有字段；关闭时仅允许写入已定义字段。',
    },
    ],
    },
    output: {
    fields: [{ name: 'written', valueType: 'integer' }],
    },
    properties: { fields: [] },
    whenToUse: '需要把抓取结果持久化到数据表时。',
    examples: [
    {
    title: '写入公告表',
    input: {
    table: '公告',
    rows: [{ title: '示例公告' }],
    keyFields: ['title'],
    },
    },
    ],
    sideEffects: ['database'],
    idempotent: false,
    retryable: false,
    },
    {
    typeKey: 'data.table_query',
    title: '查询数据表',
    description: '按字段条件过滤读取任务数据表，支持 AND/OR 组合与分页。',
    version: 1,
    category: 'data',
    tags: ['data', 'table', 'query'],
    input: {
    fields: [
    {
    name: 'table',
    valueType: 'string',
    required: true,
    editor: 'table',
    title: '数据表',
    description: '要查询的数据表。',
    },
    {
    name: 'conditions',
    valueType: 'array',
    title: '查询条件',
    editor: 'table-conditions',
    description:
    '每个条件由字段、运算符和匹配值组成；支持等于、比较、包含、开头/结尾和 IN/NOT IN。',
    },
    {
    name: 'logic',
    valueType: 'string',
    defaultValue: 'and',
    title: '条件关系',
    editor: 'select',
    options: ['and', 'or'],
    visible: false,
    description: 'AND：所有条件同时满足；OR：任一条件满足。',
    },
    {
    name: 'limit',
    valueType: 'integer',
    defaultValue: 100,
    title: '最多返回条数',
    description: '单次最多返回的记录数，默认 100。',
    },
    {
    name: 'offset',
    valueType: 'integer',
    defaultValue: 0,
    title: '跳过条数',
    description: '跳过前面的记录数，用于分页，默认 0。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'rows', valueType: 'array' },
    { name: 'count', valueType: 'integer' },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要从任务数据表按条件读取、过滤或分页展示记录时。',
    examples: [
    {
    title: '查询公告表',
    input: {
    table: '公告',
    conditions: [
    { field: 'category', operator: 'equals', value: 'notice' },
    ],
    logic: 'and',
    limit: 20,
    },
    },
    ],
    sideEffects: ['database'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.table_read',
    title: '读取单条记录',
    description: '按游标读取一条表记录，默认读取后移动游标。',
    version: 1,
    category: 'data',
    tags: ['data', 'table', 'read', 'cursor'],
    input: {
    fields: [
    {
    name: 'table',
    valueType: 'string',
    required: true,
    editor: 'table',
    title: '数据表',
    description: '要读取的数据表。',
    },
    {
    name: 'moveCursor',
    valueType: 'boolean',
    title: '读取后移动游标',
    defaultValue: true,
    description: '读取后把游标移动到下一条未读记录，默认开启。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'row', valueType: 'object' },
    { name: 'found', valueType: 'boolean' },
    { name: 'cursorPosition', valueType: 'integer' },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要按游标逐条读取数据时。',
    examples: [{ title: '读取一条', input: { table: 'tbl_demo' } }],
    sideEffects: ['database'],
    idempotent: false,
    retryable: true,
    },
    {
    typeKey: 'data.table_cursor_reset',
    title: '重置游标',
    description: '把数据表游标重置到开头。',
    version: 1,
    category: 'data',
    tags: ['data', 'table', 'cursor', 'reset'],
    input: {
    fields: [
    {
    name: 'table',
    valueType: 'string',
    required: true,
    editor: 'table',
    description: '数据表 ID。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'table', valueType: 'string' },
    { name: 'reset', valueType: 'boolean' },
    { name: 'cursorPosition', valueType: 'integer' },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要从头开始重新遍历数据表时。',
    examples: [{ title: '重置游标', input: { table: 'tbl_demo' } }],
    sideEffects: ['database'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.object_make',
    title: '构造对象',
    description: '逐项构造对象，属性值支持任意类型及引用前序节点输出。',
    version: 1,
    category: 'data',
    tags: ['data', 'object', 'construct'],
    input: {
    fields: [
    {
    name: 'values',
    valueType: 'object',
    editor: 'key-value-typed',
    title: '对象属性',
    description:
    '逐行填写属性名和属性值；属性值支持文本、数字、布尔、JSON 及前序节点引用。',
    },
    ],
    },
    output: {
    allowAdditional: true,
    fields: [
    {
    name: 'object',
    valueType: 'object',
    title: '构造结果',
    description: '由属性名和属性值组成的对象。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要把多个属性组合成一个对象时。',
    examples: [{ title: '构造对象', input: { values: { a: 1 } } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.object_merge',
    title: '合并对象',
    description: '按顺序浅合并多个对象，后面的同名属性覆盖前面的属性。',
    version: 1,
    category: 'data',
    tags: ['data', 'object', 'merge'],
    input: {
    fields: [
    {
    name: 'objects',
    valueType: 'array',
    required: true,
    title: '对象列表',
    description:
    '按顺序合并的对象列表；每一项可引用前序节点输出的对象，或填写 JSON 对象。',
    },
    ],
    },
    output: {
    allowAdditional: true,
    fields: [
    {
    name: 'object',
    valueType: 'object',
    title: '合并结果',
    description: '浅合并后的对象。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要合并多个对象并让后面的属性覆盖前面的属性时。',
    examples: [{ title: '合并', input: { objects: [{ a: 1 }, { b: 2 }] } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.object_destruct',
    title: '解构对象',
    description: '从一个对象输入中拆解出若干独立输出属性；输出字段由拆解属性定义。',
    version: 1,
    category: 'data',
    tags: ['data', 'object', 'destruct'],
    input: {
    fields: [
    {
    name: 'source',
    valueType: 'object',
    required: true,
    title: '拆解对象',
    editor: 'object-input',
    description: '要拆解的对象或合法 JSON 对象文本，支持引用前序节点输出。',
    },
    {
    name: 'properties',
    valueType: 'array',
    title: '拆解属性',
    editor: 'object-properties',
    description:
    '定义要输出的属性名称和类型；可通过 $节点ID/属性名 引用各输出属性。',
    },
    ],
    },
    output: { allowAdditional: true, fields: [] },
    properties: { fields: [] },
    whenToUse: '需要从对象中拆解出多个独立字段时。',
    examples: [
    {
    title: '取字段',
    input: {
    source: { a: 1, b: 2 },
    properties: [{ name: 'a', valueType: 'integer' }],
    },
    },
    ],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.construct',
    title: '数据构造',
    description: '原样输出构造值，支持任意 JSON 值及前序节点引用。',
    version: 1,
    category: 'data',
    tags: ['data', 'construct'],
    input: {
    fields: [
    {
    name: 'value',
    valueType: 'object',
    required: true,
    editor: 'json-any',
    title: '构造值',
    description:
    '要原样输出的 JSON 值，支持对象、数组、文本、数字、布尔及引用前序节点输出。',
    },
    ],
    },
    output: {
    allowAdditional: true,
    fields: [
    {
    name: 'value',
    valueType: 'object',
    title: '构造结果',
    description: '原样输出的值。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要把自定义 JSON 对象、数组或值原样传入流程时。',
    examples: [{ title: '构造数组', input: { value: [1, 2] } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.array_info',
    title: '数组信息',
    description: '输出数组长度、首尾元素、是否为空和唯一值数量。',
    version: 1,
    category: 'data',
    tags: ['data', 'array', 'info'],
    input: {
    fields: [
    {
    name: 'value',
    valueType: 'array',
    required: true,
    title: '数组',
    description: '要分析的数组，支持引用前序节点输出。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'length', valueType: 'integer', title: '长度' },
    {
    name: 'first',
    valueType: 'object',
    title: '首项',
    description: '数组第一个元素；空数组时为 null。',
    },
    {
    name: 'last',
    valueType: 'object',
    title: '末项',
    description: '数组最后一个元素；空数组时为 null。',
    },
    { name: 'isEmpty', valueType: 'boolean', title: '是否为空' },
    { name: 'uniqueCount', valueType: 'integer', title: '唯一值数量' },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要判断数组规模、首尾元素或是否为空时。',
    examples: [{ title: '数组信息', input: { value: [1, 2] } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.var',
    title: '变量读写',
    description: '读取或写入当前运行上下文中的输入变量或运行变量；不用于声明或返回任务输出参数（任务输出参数请使用 flow.output 节点并提前在任务上声明输出参数）。',
    version: 1,
    category: 'data',
    tags: ['data', 'var', 'variable'],
    input: {
    fields: [
    {
    name: 'operation',
    valueType: 'string',
    defaultValue: 'read',
    title: '操作',
    editor: 'select',
    options: ['read', 'write'],
    description: '读取参数当前值，或把新值写入参数。',
    },
    {
    name: 'variableName',
    valueType: 'string',
    required: true,
    editor: 'task-var-name',
    title: '参数名',
    description: '输入要读取或写入的参数名称；也可点击右侧按钮从任务输入参数中选择。写入时参数不存在会自动创建。',
    },
    {
    name: 'value',
    valueType: 'object',
    editor: 'task-var-value',
    title: '参数值',
    description: '仅写入时使用；填写要写入的新值，支持引用前序节点输出。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'name', valueType: 'string', title: '参数名' },
    { name: 'value', valueType: 'object', title: '参数值' },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要读取或修改任务输入参数或流程参数时。',
    examples: [
    {
    title: '写入参数',
    input: { operation: 'write', variableName: 'result', value: 'done' },
    },
    ],
    sideEffects: ['none'],
    idempotent: false,
    retryable: true,
    },
    {
    typeKey: 'data.operation',
    title: '数值运算',
    description: '对两个数值执行加、减、乘、除、取余或乘方运算。',
    version: 1,
    category: 'data',
    tags: ['data', 'math', 'operation'],
    input: {
    fields: [
    {
    name: 'a',
    valueType: 'number',
    required: true,
    title: '操作数 A',
    description: '左侧数值操作数。',
    },
    {
    name: 'b',
    valueType: 'number',
    required: true,
    title: '操作数 B',
    description: '右侧数值操作数。',
    },
    {
    name: 'operator',
    valueType: 'string',
    defaultValue: '+',
    title: '运算符',
    editor: 'select',
    options: ['+', '-', '*', '/', '%', '**'],
    description: '选择要执行的数值运算符；除数为 0 时会报错。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'value',
    valueType: 'number',
    title: '运算结果',
    description: '两个操作数按所选运算符计算的结果。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要进行数值计算时。',
    examples: [{ title: '加法', input: { a: 1, b: 2 } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'text.construct',
    title: '文本构造',
    description:
    '通过文本模板和参数构造文本，使用 {{参数名}} 将参数值插入模板。',
    version: 1,
    category: 'data',
    tags: ['data', 'string', 'text', 'construct', 'template'],
    input: {
    fields: [
    {
    name: 'params',
    valueType: 'object',
    editor: 'key-value-typed',
    title: '构造参数',
    description:
    '定义模板中使用的参数名和参数值；值支持文本、数字、布尔、JSON 及前序节点引用。',
    },
    {
    name: 'template',
    valueType: 'string',
    required: true,
    editor: 'textarea',
    title: '文本内容',
    description:
    '使用 {{参数名}} 引用上方参数值，例如 Hello {{name}}；可多行编辑。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'value',
    valueType: 'string',
    title: '构造结果',
    description: '替换参数后的文本。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要按模板拼接 URL、文件名、请求内容或提示文本时。',
    examples: [
    {
    title: '构造文本',
    input: {
    params: { name: '小明', age: 18 },
    template: '姓名：{{name}}，年龄：{{age}}',
    },
    },
    ],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'string.replace',
    title: '替换字符串',
    description: '按普通文本或正则表达式查找并替换字符串内容。',
    version: 1,
    category: 'data',
    tags: ['data', 'string', 'replace'],
    input: {
    fields: [
    {
    name: 'input',
    valueType: 'string',
    required: true,
    title: '输入文本',
    description: '要替换的原始文本，支持引用前序节点输出。',
    },
    {
    name: 'pattern',
    valueType: 'string',
    required: true,
    title: '查找内容',
    description:
    '普通模式下按字面文本查找；开启正则模式时按正则表达式解析。',
    },
    {
    name: 'replacement',
    valueType: 'string',
    defaultValue: '',
    title: '替换为',
    description: '替换后的文本；正则模式下支持 $1 等分组引用。',
    },
    {
    name: 'regex',
    valueType: 'boolean',
    defaultValue: false,
    title: '使用正则表达式',
    description: '开启后“查找内容”按正则表达式处理。',
    },
    {
    name: 'flags',
    valueType: 'string',
    defaultValue: 'g',
    title: '正则标志',
    description: '仅正则模式生效，如 g（全局）、i（忽略大小写）、m（多行）。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'value',
    valueType: 'string',
    title: '替换结果',
    description: '替换后的文本。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要替换文本内容或按正则批量替换时。',
    examples: [{ title: '普通替换', input: { input: 'a-b', pattern: '-', replacement: '_' } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'text.regex',
    title: '正则提取',
    description: '按正则表达式提取文本内容，并用捕获分组重组为所需结果。',
    version: 1,
    category: 'data',
    tags: ['data', 'regex', 'extract', 'text'],
    input: {
    fields: [
    {
    name: 'input',
    valueType: 'string',
    required: true,
    title: '提取源',
    description: '要从中提取内容的原始文本，支持引用前序节点输出。',
    },
    {
    name: 'pattern',
    valueType: 'string',
    required: true,
    title: '正则表达式',
    description: '用于匹配和捕获的正则表达式。',
    },
    {
    name: 'flags',
    valueType: 'string',
    defaultValue: 'g',
    title: '正则标志',
    description: '如 g（全局）、i（忽略大小写）、m（多行）、s（点号匹配换行）。',
    },
    {
    name: 'format',
    valueType: 'string',
    defaultValue: '$0',
    title: '结果重组',
    description:
    '使用 $1、$2、$3… 引用捕获分组重新组合结果，$0 表示完整匹配；例如 $1-$2。',
    },
    {
    name: 'asArray',
    valueType: 'boolean',
    defaultValue: false,
    title: '组装为数组',
    description:
    '匹配到多个重复项（如列表）时开启，输出所有重组结果；关闭时只输出第一个结果。',
    },
    {
    name: 'resultType',
    valueType: 'string',
    defaultValue: 'string',
    title: '结果类型',
    editor: 'select',
    options: ['string', 'integer', 'number', 'boolean'],
    description: '把每个重组结果转换为指定数据类型。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'value',
    valueType: 'object',
    title: '提取结果',
    description: '单个重组结果；开启“组装为数组”时为结果数组。',
    },
    {
    name: 'count',
    valueType: 'integer',
    title: '匹配数量',
    description: '匹配项总数。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse:
    '需要从文本中批量提取内容，并通过捕获分组重组为单值或数组时。',
    examples: [
    {
    title: '提取并重组列表',
    input: {
    input: '订单A-12，订单B-34',
    pattern: '订单(\\w+)-(\\d+)',
    flags: 'g',
    format: '$1:$2',
    asArray: true,
    },
    },
    ],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.json_parse',
    title: '解析 JSON',
    description: '把 JSON 文本解析为对象、数组或其他值。',
    version: 1,
    category: 'data',
    tags: ['data', 'json', 'parse'],
    input: {
    fields: [
    {
    name: 'text',
    valueType: 'string',
    required: true,
    title: 'JSON 文本',
    description: '要解析的 JSON 字符串，支持引用前序节点输出。',
    },
    ],
    },
    output: {
    allowAdditional: true,
    fields: [{ name: 'value', valueType: 'object', title: '解析结果' }],
    },
    properties: { fields: [] },
    whenToUse: '需要把 JSON 字符串转为可访问字段的对象、数组或其他值时。',
    examples: [{ title: '解析对象', input: { text: '{"a":1}' } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.json_stringify',
    title: '序列化 JSON',
    description: '把对象、数组或其他值序列化为 JSON 文本。',
    version: 1,
    category: 'data',
    tags: ['data', 'json', 'stringify'],
    input: {
    fields: [
    {
    name: 'value',
    valueType: 'object',
    required: true,
    editor: 'value-input',
    title: '值',
    description: '要序列化的值，支持引用前序节点输出。',
    },
    ],
    },
    output: {
    fields: [{ name: 'text', valueType: 'string', title: 'JSON 文本' }],
    },
    properties: { fields: [] },
    whenToUse: '需要把对象、数组或其他值转换成 JSON 字符串时。',
    examples: [{ title: '序列化对象', input: { value: { a: 1 } } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.type_convert',
    title: '类型转换',
    description: '把输入值转换为字符串、整数、数字、布尔值、对象或数组。',
    version: 1,
    category: 'data',
    tags: ['data', 'type', 'convert'],
    input: {
    fields: [
    {
    name: 'value',
    valueType: 'object',
    required: true,
    editor: 'value-input',
    title: '输入值',
    description: '要转换的值，支持任意类型及引用前序节点输出。',
    },
    {
    name: 'targetType',
    valueType: 'string',
    defaultValue: 'string',
    title: '目标类型',
    editor: 'select',
    options: ['string', 'integer', 'number', 'boolean', 'object', 'array'],
    description: '转换后的目标数据类型。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'value',
    valueType: 'object',
    title: '转换结果',
    description: '转换后的值，实际类型由目标类型决定。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要把输入值或引用值转换为指定数据类型时。',
    examples: [{ title: '转整数', input: { value: '42', targetType: 'integer' } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'datetime.format',
    title: '日期格式化',
    description: '把日期时间格式化为指定格式，并输出时间戳和 ISO 时间。',
    version: 1,
    category: 'data',
    tags: ['datetime', 'format'],
    input: {
    fields: [
    {
    name: 'value',
    valueType: 'object',
    editor: 'value-input',
    title: '日期时间',
    description:
    '日期时间字符串或毫秒时间戳，留空使用当前时间；支持引用前序节点输出。',
    },
    {
    name: 'format',
    valueType: 'string',
    defaultValue: 'YYYY-MM-DD HH:mm:ss',
    title: '输出格式',
    description:
    '支持 YYYY、MM、DD、HH、mm、ss、SSS 等占位符，例如 YYYY-MM-DD HH:mm:ss。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'value', valueType: 'string', title: '格式化结果' },
    {
    name: 'timestamp',
    valueType: 'integer',
    title: '时间戳',
    description: '毫秒时间戳。',
    },
    {
    name: 'iso',
    valueType: 'string',
    title: 'ISO 时间',
    description: 'ISO 8601 字符串。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要把日期格式化为业务字符串时。',
    examples: [
    {
    title: '格式化',
    input: { value: '2026-01-02T03:04:05Z', format: 'YYYY-MM-DD' },
    },
    ],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'datetime.boundary',
    title: '日期边界',
    description: '输出指定日期当天的开始时间和结束时间两个边界值。',
    version: 1,
    category: 'data',
    tags: ['datetime', 'boundary', 'day'],
    input: {
    fields: [
    {
    name: 'value',
    valueType: 'object',
    editor: 'value-input',
    title: '日期',
    description:
    '日期或日期时间字符串（如 2026-09-02 或 2026-09-02 12:00:00）或毫秒时间戳，留空使用当前日期；支持引用前序节点输出。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'start',
    valueType: 'string',
    title: '开始时间',
    description: '指定日期当天 00:00:00 的时间边界。',
    },
    {
    name: 'end',
    valueType: 'string',
    title: '结束时间',
    description: '指定日期当天 23:59:59.999 的时间边界。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse:
    '需要按某一天查询匹配数据，获取当天 00:00:00 到 23:59:59.999 两个时间边界时。',
    examples: [{ title: '当日边界', input: { value: '2026-09-02' } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'datetime.operation',
    title: '日期运算',
    description: '按秒、分、时、天、月、年对日期时间进行加减运算。',
    version: 1,
    category: 'data',
    tags: ['datetime', 'add', 'subtract'],
    input: {
    fields: [
    {
    name: 'value',
    valueType: 'object',
    editor: 'value-input',
    title: '基准时间',
    description:
    '基准日期时间字符串或毫秒时间戳，留空使用当前时间；支持引用前序节点输出。',
    },
    {
    name: 'amount',
    valueType: 'integer',
    defaultValue: 0,
    title: '数量',
    description: '要增加或减少的数量。',
    },
    {
    name: 'unit',
    valueType: 'string',
    defaultValue: 'day',
    title: '单位',
    editor: 'select',
    options: ['second', 'minute', 'hour', 'day', 'month', 'year'],
    description: '加减数量的时间单位。',
    },
    {
    name: 'operation',
    valueType: 'string',
    defaultValue: 'add',
    title: '运算',
    editor: 'select',
    options: ['add', 'subtract'],
    description: '在基准时间上增加或减少指定数量。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'value',
    valueType: 'string',
    title: '计算结果',
    description: '计算后的 ISO 8601 时间字符串。',
    },
    {
    name: 'timestamp',
    valueType: 'integer',
    title: '时间戳',
    description: '毫秒时间戳。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要计算过期时间或时间窗口时。',
    examples: [
    { title: '加一天', input: { amount: 1, unit: 'day', operation: 'add' } },
    ],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.first_not_null',
    title: '首个非空值',
    description: '按顺序返回候选值中第一个非空值（非 null、非空字符串或不存在的引用）。',
    version: 1,
    category: 'data',
    tags: ['data', 'fallback', 'null'],
    input: {
    fields: [
    {
    name: 'values',
    valueType: 'array',
    required: true,
    title: '候选值',
    description:
    '按顺序检查的候选值，每一项都可以输入文本或引用前序节点输出；空字符串、null 或不存在的引用会被跳过。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'value', valueType: 'object', title: '命中值' },
    {
    name: 'index',
    valueType: 'integer',
    title: '命中位置',
    description: '命中候选值的索引；未找到时为 -1。',
    },
    {
    name: 'found',
    valueType: 'boolean',
    title: '是否找到',
    description: '是否找到非空候选值。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要多个候选值按顺序兜底时。',
    examples: [{ title: '兜底', input: { values: ['', null, 'x'] } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.table_info',
    title: '数据表信息',
    description: '输出表字段、主键和行数。',
    version: 1,
    category: 'data',
    tags: ['data', 'table', 'info'],
    input: {
    fields: [
    {
    name: 'table',
    valueType: 'string',
    required: true,
    editor: 'table',
    description: '表名或表 ID；优先使用用户可见的表名。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'table', valueType: 'string' },
    { name: 'fields', valueType: 'array' },
    { name: 'count', valueType: 'integer' },
    { name: 'cursorPosition', valueType: 'integer' },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要检查表结构或行数时。',
    examples: [{ title: '表信息', input: { table: '公告' } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'data.table_delete',
    title: '删除数据表',
    description: '删除整个数据表，包括表结构和全部记录。',
    version: 1,
    category: 'data',
    tags: ['data', 'table', 'delete', 'drop'],
    input: {
    fields: [
    {
    name: 'table',
    valueType: 'string',
    required: true,
    editor: 'table',
    description: '要删除的数据表 ID。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'table', valueType: 'string' },
    { name: 'deleted', valueType: 'integer' },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要彻底删除数据表及其全部数据时。',
    whenNotToUse: '只想清空记录、保留表结构时使用清空数据表节点。',
    examples: [{ title: '删除整表', input: { table: 'tbl_demo' } }],
    sideEffects: ['filesystem'],
    idempotent: false,
    retryable: false,
    },
    {
    typeKey: 'data.table_clear',
    title: '清空数据表',
    description: '删除数据表中的全部记录，但保留表结构。',
    version: 1,
    category: 'data',
    tags: ['data', 'table', 'clear', 'truncate'],
    input: {
    fields: [
    {
    name: 'table',
    valueType: 'string',
    required: true,
    editor: 'table',
    description: '要清空的数据表 ID。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'table', valueType: 'string' },
    { name: 'cleared', valueType: 'integer' },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要重新采集但保留表字段时。',
    whenNotToUse: '需要连表一起删除时使用删除数据表节点。',
    examples: [{ title: '清空记录', input: { table: 'tbl_demo' } }],
    sideEffects: ['filesystem'],
    idempotent: false,
    retryable: false,
    },
    {
    typeKey: 'url.parse',
    title: 'URL 解析',
    description: '解析 URL 的协议、主机、路径、查询参数和锚点。',
    version: 1,
    category: 'data',
    tags: ['url', 'parse'],
    input: {
    fields: [
    {
    name: 'value',
    valueType: 'string',
    required: true,
    title: 'URL 地址',
    description: '要解析的完整 URL，支持引用前序节点输出。',
    },
    ],
    },
    output: {
    fields: [
    { name: 'protocol', valueType: 'string', title: '协议' },
    {
    name: 'host',
    valueType: 'string',
    title: '主机（含端口）',
    },
    {
    name: 'hostname',
    valueType: 'string',
    title: '主机名',
    },
    {
    name: 'port',
    valueType: 'string',
    title: '端口',
    },
    { name: 'pathname', valueType: 'string', title: '路径' },
    { name: 'search', valueType: 'string', title: '查询字符串' },
    { name: 'hash', valueType: 'string', title: '锚点' },
    {
    name: 'query',
    valueType: 'object',
    title: '查询参数',
    description: 'URL 查询参数键值对象。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse: '需要拆分 URL 获取主机、路径或查询参数时。',
    examples: [
    {
    title: '解析 URL',
    input: { value: 'https://example.com/a?x=1#top' },
    },
    ],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
    {
    typeKey: 'html.clean',
    title: 'HTML 清洗',
    description:
    '清理 HTML 中的无用标签、属性和注释，保留关键标签及 id/name 等重要属性，减少传给模型的 token。',
    version: 1,
    category: 'data',
    tags: ['html', 'clean', 'text'],
    input: {
    fields: [
    {
    name: 'html',
    valueType: 'string',
    required: true,
    title: 'HTML 内容',
    description: '要清洗的 HTML 文本，支持引用前序节点输出。',
    },
    {
    name: 'textOnly',
    valueType: 'boolean',
    defaultValue: false,
    title: '仅提取文本',
    description: '开启后移除所有标签，仅输出纯文本；忽略标签和属性配置。',
    },
    {
    name: 'preserveTags',
    valueType: 'string',
    defaultValue:
    'div,table,thead,tbody,tr,td,th,ul,ol,li,a,img',
    editor: 'html-tag-list',
    title: '保留标签',
    description:
    '勾选常用或输入其他需要保留的标签；未选中的标签会被移除。script、style 等内容型标签会连同内容一起删除，其他标签只移除标签本身并保留内部文本。',
    },
    {
    name: 'clearAttributes',
    valueType: 'boolean',
    defaultValue: true,
    title: '清理属性',
    description:
    '开启后仅保留“保留属性”中列出的属性，其余属性全部移除。',
    },
    {
    name: 'preserveAttributes',
    valueType: 'string',
    defaultValue: 'id,name,href',
    title: '保留属性',
    description:
    '多个属性名用逗号分隔；支持 data-* 前缀通配；仅在“清理属性”开启时生效。',
    },
    {
    name: 'removeComments',
    valueType: 'boolean',
    defaultValue: true,
    title: '移除注释',
    description: '移除 HTML 注释，减少无效内容。',
    },
    {
    name: 'preserveSpaces',
    valueType: 'boolean',
    defaultValue: true,
    title: '保留空格',
    description:
    '保留普通空格（U+0020）；关闭后移除所有普通空格。',
    },
    {
    name: 'preserveTabs',
    valueType: 'boolean',
    defaultValue: true,
    title: '保留制表符',
    description: '保留制表符（\\t）；关闭后移除所有制表符。',
    },
    {
    name: 'preserveLineFeeds',
    valueType: 'boolean',
    defaultValue: true,
    title: '保留换行符',
    description: '保留换行符（\\n）；关闭后移除所有换行符。',
    },
    {
    name: 'preserveCarriageReturns',
    valueType: 'boolean',
    defaultValue: false,
    title: '保留回车符',
    description:
    '保留回车符（\\r）；关闭后移除所有回车符（CRLF 会变成 LF）。',
    },
    {
    name: 'preserveOtherWhitespace',
    valueType: 'boolean',
    defaultValue: true,
    title: '保留其他空白符',
    description:
    '保留全角空格、不换行空格、换页符、垂直制表符等其他空白字符；关闭后移除。',
    },
    ],
    },
    output: {
    fields: [
    {
    name: 'text',
    valueType: 'string',
    title: '清理结果',
    description:
    '清理后的 HTML；开启“仅提取文本”时为纯文本。',
    },
    ],
    },
    properties: { fields: [] },
    whenToUse:
    '需要在传给 LLM 或后续节点前压缩 HTML、保留关键标签和属性时。',
    examples: [
    {
    title: '清理 HTML 保留关键属性',
    input: {
    html: '<div id="main" class="noise"><a href="/detail" class="link">详情</a></div>',
    preserveAttributes: 'id,name,href',
    },
    },
    ],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
    },
  ]
}
