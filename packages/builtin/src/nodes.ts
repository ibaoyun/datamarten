import { applyNodeSubcategories } from './node_groups.ts'
import type { NodeType } from '@datamarten/core'

/** Anything that can register a capability definition. */
export interface NodeTypeRegistrar {
  register(type: NodeType): void
}

function mediaOutput() {
  return {
    fields: [
      {
        name: 'ok',
        valueType: 'boolean' as const,
        title: '是否成功',
        description: '命令退出码为 0 时为 true。',
      },
      {
        name: 'exitCode',
        valueType: 'integer' as const,
        title: '退出码',
        description: 'ffmpeg 命令退出码。',
      },
      {
        name: 'outputFile',
        valueType: 'string' as const,
        title: '输出文件',
        description:
          '实际生成或保存的输出文件完整路径（保存目录 + 文件名）；输入留空自动生成时也会在这里返回。原始命令未指定输出文件时可能为空。',
      },
      {
        name: 'stderr',
        valueType: 'string' as const,
        title: '错误输出',
        description: 'ffmpeg 标准错误输出（最多保留约 1MB）；成功时通常为空。',
      },
      {
        name: 'durationMs',
        valueType: 'integer' as const,
        title: '耗时（毫秒）',
        description: '执行 ffmpeg 所花费的时间。',
      },
    ],
  }
}

function ffmpegOutputDirField() {
  return {
    name: 'path',
    valueType: 'string' as const,
    title: '保存目录',
    description:
      '输出目录完整路径；留空时保存到系统下载目录；目录不存在时自动创建；支持引用前序节点输出。',
  }
}

function ffmpegOutputNameField(description: string) {
  return {
    name: 'filename',
    valueType: 'string' as const,
    title: '文件名',
    description,
  }
}

type PlaywrightOutputField = NodeType['output']['fields'][number]

function pwField(
  name: string,
  valueType: PlaywrightOutputField['valueType'],
  title: string,
  description?: string,
): PlaywrightOutputField {
  return {
    name,
    valueType,
    title,
    ...(description !== undefined ? { description } : {}),
  }
}

function playwrightBaseOutput(): PlaywrightOutputField[] {
  return [
    pwField('ok', 'boolean', '是否成功'),
    pwField('action', 'string', '动作'),
    pwField('url', 'string', '页面地址'),
    pwField('title', 'string', '页面标题'),
  ]
}

function playwrightOutputForAction(action: string): PlaywrightOutputField[] {
  const base = playwrightBaseOutput()
  const withExtra = (...fields: PlaywrightOutputField[]) => [...base, ...fields]
  switch (action) {
    case 'open':
    case 'goto':
    case 'go_back':
    case 'go_forward':
    case 'reload':
      return withExtra(
        pwField('waitUntil', 'string', '等待条件', '导航完成的等待条件。'),
      )
    case 'close':
      return [
        pwField('ok', 'boolean', '是否成功'),
        pwField('action', 'string', '动作'),
        pwField('closed', 'boolean', '是否已关闭'),
      ]
    case 'config_print':
      return withExtra(
        pwField('browser', 'string', '浏览器类型'),
        pwField('version', 'string', '浏览器版本'),
        pwField('userAgent', 'string', 'User-Agent'),
      )
    case 'fill':
      return withExtra(pwField('submitted', 'boolean', '是否已提交'))
    case 'select':
      return withExtra(
        pwField('selected', 'array', '已选值', '实际传给 selectOption 的选项值列表。'),
      )
    case 'upload':
      return withExtra(
        pwField('uploaded', 'integer', '上传数量', '本次设置到文件输入框的文件数量。'),
      )
    case 'resize':
      return withExtra(
        pwField('width', 'integer', '宽度'),
        pwField('height', 'integer', '高度'),
      )
    case 'wait':
      return withExtra(
        pwField(
          'selector',
          'string',
          '等待选择器',
          '实际等待的选择器，XPath 会自动加 xpath= 前缀。',
        ),
        pwField('state', 'string', '等待状态', '元素达到的等待状态。'),
      )
    case 'session':
      return withExtra(
        pwField('pages', 'array', '页面地址列表', '当前会话所有页面的 URL 列表。'),
        pwField('pageCount', 'integer', '页面数量', '当前会话的页面总数。'),
        pwField('browser', 'string', '浏览器类型', '当前会话使用的浏览器类型。'),
        pwField('closed', 'boolean', '是否已关闭', '关闭会话操作成功时为 true。'),
      )
    case 'storage':
      return withExtra(
        pwField(
          'outputFile',
          'string',
          '保存文件',
          'save 操作保存的 JSON 文件路径。',
        ),
        pwField('loaded', 'string', '加载来源', 'load 操作加载的状态文件路径。'),
        pwField('pages', 'integer', '页面数量', 'load 操作后当前会话的页面数量。'),
        pwField('cookies', 'integer', 'Cookie 数量', 'save 操作导出的 Cookie 数量。'),
        pwField('origins', 'integer', '来源数量', 'save 操作导出的 localStorage 来源数量。'),
        pwField('state', 'object', '存储状态', 'save 操作导出的完整浏览器存储状态对象。'),
      )
    case 'storage_data':
      return withExtra(
        pwField(
          'value',
          'string',
          '存储值',
          'get 返回的字符串值；set 返回写入值；remove/clear/list 返回空值。',
        ),
        pwField(
          'items',
          'object',
          '全部存储项',
          'list 操作返回的键值对对象。',
        ),
      )
    case 'attach':
      return withExtra(
        pwField('browser', 'string', '连接类型', '已连接外部浏览器时为 attached。'),
      )
    case 'cookie':
      return withExtra(
        pwField(
          'cookies',
          'array',
          'Cookie 列表',
          'get 操作返回的 Cookie 对象列表；其他操作为空数组。',
        ),
        pwField(
          'cookieCount',
          'integer',
          'Cookie 数量',
          'get 操作返回的 Cookie 数量；set 操作返回设置的 Cookie 数量；delete/clear 为 0。',
        ),
      )
    case 'network':
      return withExtra(
        pwField(
          'requests',
          'array',
          '网络请求列表',
          'stop 操作返回按捕获顺序记录的请求列表；每项包含 method、url、resourceType、status、failure。',
        ),
      )
    case 'route':
      return withExtra(
        pwField(
          'routes',
          'integer',
          '路由数量',
          'add 注册成功返回 1；remove 与 clear 返回 0。',
        ),
        pwField(
          'pattern',
          'string',
          '匹配模式',
          '本次操作使用的 URL 匹配模式；clear 操作不返回。',
        ),
        pwField(
          'mode',
          'string',
          '处理方式',
          'add 操作使用的处理方式（continue/abort/fulfill）；remove/clear 不返回。',
        ),
      )
    case 'snapshot':
      return withExtra(
        pwField(
          'snapshot',
          'string',
          '页面快照',
          'aria snapshot 文本，包含元素引用，可直接引用或交给 LLM 处理。',
        ),
      )
    case 'screenshot':
    case 'pdf':
      return withExtra(
        pwField('outputFile', 'string', '输出文件', '实际保存的文件完整路径。'),
      )
    case 'tracing':
      return withExtra(
        pwField('outputFile', 'string', '追踪文件', '停止追踪时保存的 zip 文件实际路径。'),
        pwField('tracing', 'boolean', '是否已开始追踪', '开始追踪成功时为 true。'),
      )
    case 'dialog':
      return withExtra(
        pwField('message', 'string', '对话框内容', '对话框显示的文本内容。'),
        pwField(
          'dialogType',
          'string',
          '对话框类型',
          'alert、confirm、prompt 或 beforeunload。',
        ),
        pwField('accepted', 'boolean', '是否已接受', '选择接受时为 true，取消/关闭时为 false。'),
      )
    case 'tabs':
      return withExtra(
        pwField('pages', 'array', '标签页列表', '当前所有标签页的 URL 列表。'),
        pwField('pageCount', 'integer', '标签页数量', '当前标签页总数。'),
      )
    case 'mouse':
      return withExtra(
        pwField('x', 'integer', 'X 坐标', '本次鼠标操作使用的 X 坐标。'),
        pwField('y', 'integer', 'Y 坐标', '本次鼠标操作使用的 Y 坐标。'),
      )
    case 'get_element_html':
      return withExtra(
        pwField(
          'html',
          'string',
          'HTML 内容',
          '页面或元素的 HTML 源码。',
        ),
        pwField(
          'iframes',
          'array',
          'iframe 内容',
          '选中元素内 iframe 的文档内容列表；每项包含 index、src、name、title、url、html。',
        ),
      )
    case 'get_attribute':
      return withExtra(pwField('value', 'string', '属性值'))
    case 'get_page_info':
      return withExtra(
        pwField('userAgent', 'string', 'User-Agent'),
        pwField('viewport', 'object', '视口尺寸'),
      )
    case 'testing':
      return withExtra(
        pwField(
          'value',
          'string',
          '测试结果值',
          '可见性检查返回 true/false，count 返回数量，text 返回文本内容。',
        ),
        pwField(
          'matched',
          'boolean',
          '是否匹配预期',
          '仅 visible 操作返回，表示可见性是否符合期望。',
        ),
      )
    case 'eval':
      return withExtra(pwField('result', 'object', '脚本执行结果'))
    case 'request':
      return withExtra(
        pwField('status', 'integer', 'HTTP 状态码'),
        pwField('statusText', 'string', 'HTTP 状态文本'),
        pwField('contentType', 'string', '响应 Content-Type'),
        pwField('outputFile', 'string', '二进制文件路径'),
        pwField('fileName', 'string', '二进制文件名'),
        pwField('fileSize', 'integer', '二进制文件大小'),
        pwField('body', 'string', '响应文本'),
        pwField('json', 'object', '响应 JSON'),
      )
    default:
      return base
  }
}

const PLAYWRIGHT_KEYBOARD_KEYS = [
  'Enter',
  'Escape',
  'Tab',
  'Backspace',
  'Delete',
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
  'a',
  'b',
  'c',
  'd',
  'e',
  'f',
  'g',
  'h',
  'i',
  'j',
  'k',
  'l',
  'm',
  'n',
  'o',
  'p',
  'q',
  'r',
  's',
  't',
  'u',
  'v',
  'w',
  'x',
  'y',
  'z',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
]

function playwrightNode(
  action: string,
  title: string,
  description: string,
  fields: NodeType['input']['fields'],
  whenToUse: string,
  outputFields?: NodeType['output']['fields'],
  options: {
    whenNotToUse?: string
    examples?: NonNullable<NodeType['examples']>
  } = {},
): NodeType {
  return {
    typeKey: `browser.playwright.${action}`,
    title,
    description,
    version: 1,
    category: 'browser',
    tags: ['playwright', 'browser', action],
    input: { fields },
    output: {
      ...(action === 'request' ? { allowAdditional: true } : {}),
      fields: outputFields ?? playwrightOutputForAction(action),
    },
    properties: { fields: [] },
    whenToUse,
    ...(options.whenNotToUse !== undefined
      ? { whenNotToUse: options.whenNotToUse }
      : {}),
    examples: options.examples ?? [{ title, input: {} }],
    sideEffects: ['network', 'process'],
    idempotent: false,
    retryable: true,
  }
}

function playwrightNodes(): NodeType[] {
  const selector = {
    name: 'selector',
    valueType: 'array' as const,
    required: true,
    title: '选择器',
    description:
      '按顺序尝试的 CSS 或 XPath 选择器列表；第一个在页面中存在的选择器生效，后续选择器会被忽略。每项支持引用前序节点输出。',
  }
  const timeout = {
    name: 'timeoutMs',
    valueType: 'integer' as const,
    defaultValue: 30000,
    title: '超时（毫秒）',
    description: '操作等待超时时间，默认 30000 毫秒。',
  }
  return [
    playwrightNode('open', 'Playwright 打开页面', '启动浏览器并打开 URL。', [
      { name: 'url', valueType: 'string', required: true, description: '要打开的页面地址。' },
      { name: 'waitUntil', valueType: 'string', defaultValue: 'domcontentloaded', description: '导航完成的等待条件。' },
      { name: 'headless', valueType: 'boolean', defaultValue: true, description: '关闭后显示浏览器窗口。' },
      {
        name: 'browser',
        valueType: 'object',
        children: [
          { name: 'browserName', valueType: 'string', defaultValue: 'chromium', description: '要启动的浏览器内核。' },
          { name: 'userDataDir', valueType: 'string', description: '独立用户数据目录，用于隔离登录态。' },
          {
            name: 'launchOptions',
            valueType: 'object',
            description: '浏览器进程启动参数。',
            children: [
              { name: 'channel', valueType: 'string', description: '使用系统安装的 Chrome 或 Edge。' },
              { name: 'executablePath', valueType: 'string', description: '浏览器可执行文件绝对路径。' },
              {
                name: 'args',
                valueType: 'array',
                defaultValue: [
                  '--no-sandbox',
                  '--no-first-run',
                  '--disable-search-engine-choice-screen',
                  '--enable-experimental-web-platform-features',
                  '--enable-automation-api',
                  '--disable-blink-features=AutomationControlled',
                  '--disable-features=LocalNetworkAccessChecks',
                  '--exclude-switches=enable-automation',
                  '--disable-infobars',
                ],
              },
              {
                name: 'proxy',
                valueType: 'object',
                description: '代理设置。',
                children: [
                  { name: 'server', valueType: 'string', description: '例如 http://127.0.0.1:7890。' },
                  { name: 'bypass', valueType: 'string', description: '不走代理的地址列表。' },
                  { name: 'username', valueType: 'string' },
                  { name: 'password', valueType: 'string' },
                ],
              },
            ],
          },
          {
            name: 'contextOptions',
            valueType: 'object',
            description: '浏览器上下文参数。',
            children: [
              {
                name: 'viewport',
                valueType: 'object',
                description: '页面视口大小。',
                children: [
                  { name: 'width', valueType: 'integer' },
                  { name: 'height', valueType: 'integer' },
                ],
              },
              { name: 'locale', valueType: 'string', description: '例如 zh-CN。' },
              { name: 'userAgent', valueType: 'string', description: '自定义 User-Agent。' },
              { name: 'storageState', valueType: 'string', description: '登录状态 JSON 文件。' },
              { name: 'permissions', valueType: 'array', description: '例如 geolocation、clipboard-read。' },
              { name: 'serviceWorkers', valueType: 'string', defaultValue: 'allow', description: '是否允许 Service Workers。' },
            ],
          },
        ],
      },
      {
        name: 'timeouts',
        valueType: 'object',
        description: '默认超时，单位毫秒。',
        children: [
          { name: 'action', valueType: 'integer', defaultValue: 5000, description: '普通操作超时。' },
          { name: 'navigation', valueType: 'integer', defaultValue: 60000, description: '页面导航超时。' },
          { name: 'expect', valueType: 'integer', defaultValue: 5000, description: '断言超时。' },
        ],
      },
      { name: 'testIdAttribute', valueType: 'string', defaultValue: 'data-testid', description: '测试 ID 属性名。' },
      { name: 'outputDir', valueType: 'string', description: '截图、PDF、视频的输出目录。' },
      {
        name: 'saveVideo',
        valueType: 'object',
        description: '录制浏览器操作视频。',
        children: [
          { name: 'enabled', valueType: 'boolean', defaultValue: false, description: '开启录制。' },
          { name: 'width', valueType: 'integer' },
          { name: 'height', valueType: 'integer' },
        ],
      },
      { name: 'saveSession', valueType: 'boolean', defaultValue: false, description: '运行结束后保存会话状态。' },
      { name: 'sharedBrowserContext', valueType: 'boolean', defaultValue: false, description: '在运行内共享浏览器上下文。' },
      { name: 'cdpEndpoint', valueType: 'string', description: '连接已运行的浏览器，例如 http://127.0.0.1:9222。' },
      { name: 'cdpHeaders', valueType: 'object', description: '连接 CDP 时附加的请求头。' },
      { name: 'cdpTimeout', valueType: 'integer', description: 'CDP 连接超时，单位毫秒。' },
      { name: 'initScript', valueType: 'array', description: '页面加载前注入的 JavaScript。' },
      { name: 'imageResponses', valueType: 'string', defaultValue: 'allow', description: '图片响应处理方式。' },
      { name: 'outputMode', valueType: 'string', defaultValue: 'file', description: '输出到文件或标准输出。' },
      {
        name: 'console',
        valueType: 'object',
        description: '控制台日志级别。',
        children: [
          { name: 'level', valueType: 'string', defaultValue: 'info' },
        ],
      },
      { name: 'secrets', valueType: 'object', description: '运行期间可引用的密钥。' },
      {
        name: 'allowUnrestrictedFileAccess',
        valueType: 'boolean',
        defaultValue: false,
      },
      { name: 'codegen', valueType: 'string', defaultValue: 'none' },
    ], '需要浏览器渲染或交互时。'),
    playwrightNode('goto', 'Playwright 导航', '在当前页面导航到 URL。', [
      { name: 'url', valueType: 'string', required: true },
      { name: 'waitUntil', valueType: 'string', defaultValue: 'domcontentloaded' },
      { name: 'timeoutMs', valueType: 'integer', defaultValue: 60000 },
    ], '复用当前浏览器页面继续导航时。'),
    playwrightNode('go_back', 'Playwright 后退', '返回浏览器历史上一页。', [
      { name: 'waitUntil', valueType: 'string', defaultValue: 'domcontentloaded' },
      { name: 'timeoutMs', valueType: 'integer', defaultValue: 60000 },
    ], '需要后退时。'),
    playwrightNode('go_forward', 'Playwright 前进', '前进到浏览器历史下一页。', [
      { name: 'waitUntil', valueType: 'string', defaultValue: 'domcontentloaded' },
      { name: 'timeoutMs', valueType: 'integer', defaultValue: 60000 },
    ], '需要前进时。'),
    playwrightNode('reload', 'Playwright 刷新', '刷新当前页面。', [
      { name: 'waitUntil', valueType: 'string', defaultValue: 'domcontentloaded' },
      { name: 'timeoutMs', valueType: 'integer', defaultValue: 60000 },
    ], '需要刷新页面时。'),
    playwrightNode('close', 'Playwright 关闭浏览器', '关闭当前运行的浏览器会话。', [], '流程结束时释放浏览器。'),
    playwrightNode('config_print', 'Playwright 配置输出', '输出当前浏览器和 UA。', [], '需要确认浏览器版本或 UA 时。'),
    playwrightNode('click', 'Playwright 点击', '点击选择器匹配的元素。', [
      selector,
      { name: 'button', valueType: 'string', defaultValue: 'left' },
      timeout,
    ], '需要点击页面元素时。'),
    playwrightNode('dblclick', 'Playwright 双击', '双击选择器匹配的元素。', [
      selector,
      { name: 'button', valueType: 'string', defaultValue: 'left' },
      timeout,
    ], '需要双击页面元素时。'),
    playwrightNode('fill', 'Playwright 填充', '填充输入框。', [
      selector,
      { name: 'value', valueType: 'string', required: true },
      { name: 'submit', valueType: 'boolean', defaultValue: false },
      timeout,
    ], '需要设置输入框值时。'),
    playwrightNode('focus', 'Playwright 聚焦元素', '将焦点移动到选择器匹配的元素。', [
      selector,
      timeout,
    ], '需要让输入框等元素获得焦点，再继续输入或按键时。', undefined, {
      whenNotToUse: '需要直接填写输入框时使用 browser.playwright.fill；需要点击元素时使用 browser.playwright.click。',
      examples: [
        { title: '聚焦搜索框', input: { selector: ['#search'] } },
      ],
    }),
    playwrightNode('type', 'Playwright 键盘输入', '向指定元素逐字符输入文本，模拟真实键盘输入。', [
      selector,
      {
        name: 'text',
        valueType: 'string',
        required: true,
        title: '输入文本',
        description: '要逐字符输入到目标元素中的文本，支持引用前序节点输出。',
      },
      {
        name: 'delay',
        valueType: 'integer',
        defaultValue: 0,
        title: '输入间隔（毫秒）',
        description: '相邻字符之间的输入延迟，单位毫秒，默认 0（不延迟）。',
      },
      timeout,
    ], '需要模拟真实逐字符键盘输入时。', undefined, {
      whenNotToUse: '仅需快速填写输入框内容时优先使用 browser.playwright.fill。',
      examples: [
        {
          title: '逐字输入搜索关键词',
          input: { selector: ['#search'], text: 'hello', delay: 50 },
        },
      ],
    }),
    playwrightNode('select', 'Playwright 下拉选择', '从原生 select 下拉框中选择一个或多个选项。', [
      {
        ...selector,
        description:
          '指向 select 元素的 CSS 或 XPath 选择器列表；按顺序尝试，第一个存在的选择器生效，后续忽略。每项支持引用前序节点输出。',
      },
      {
        name: 'values',
        valueType: 'array',
        required: true,
        title: '选项值',
        description:
          '要选择的 option 的 value 或 label；添加多个值表示多选；每个值支持引用前序节点输出。',
      },
      timeout,
    ], '需要从原生 select 下拉框中选择选项时。', undefined, {
      whenNotToUse: '自定义下拉组件（非原生 select）请使用 click、键盘或元素测试节点。',
      examples: [
        { title: '选择单个选项', input: { selector: ['#city'], values: ['cq'] } },
        {
          title: '选择多个选项',
          input: { selector: ['#tags'], values: ['a', 'b'] },
        },
      ],
    }),
    playwrightNode('check', 'Playwright 勾选', '勾选复选框。', [
      selector,
      timeout,
    ], '需要勾选复选框时。'),
    playwrightNode('uncheck', 'Playwright 取消勾选', '取消勾选复选框。', [
      selector,
      timeout,
    ], '需要取消勾选复选框时。'),
    playwrightNode('hover', 'Playwright 悬停', '悬停到元素。', [
      selector,
      timeout,
    ], '需要触发 hover 菜单时。'),
    playwrightNode('drag', 'Playwright 拖拽', '将元素拖拽到目标位置。', [
      {
        name: 'source',
        valueType: 'array',
        required: true,
        title: '拖拽源选择器',
        description:
          '要拖拽的元素的 CSS 或 XPath 选择器列表；按顺序尝试，第一个存在的选择器生效，后续忽略。每项支持引用前序节点输出。',
      },
      {
        name: 'target',
        valueType: 'array',
        required: true,
        title: '拖拽目标选择器',
        description:
          '拖拽释放目标元素的 CSS 或 XPath 选择器列表；按顺序尝试，第一个存在的选择器生效，后续忽略。每项支持引用前序节点输出。',
      },
      timeout,
    ], '需要拖拽排序、移动元素或拖拽到释放区域时。', undefined, {
      whenNotToUse: '普通点击或悬停请使用 click、hover 节点；需要分步按住、移动、释放时使用 mouse 节点。',
      examples: [
        {
          title: '拖拽列表项到目标位置',
          input: { source: ['#item-1'], target: ['#drop-zone'] },
        },
      ],
    }),
    playwrightNode('upload', 'Playwright 上传', '设置文件输入框并上传一个或多个本地文件。', [
      {
        ...selector,
        title: '文件输入框选择器',
        description:
          '指向 input[type="file"] 元素的 CSS 或 XPath 选择器列表；按顺序尝试，第一个存在的选择器生效，后续忽略。每项支持引用前序节点输出。',
      },
      {
        name: 'files',
        valueType: 'array',
        required: true,
        title: '待上传文件',
        description:
          '要上传的本地文件路径列表；可点击“选择文件”从本地选择（支持多选），也可引用前序节点输出。',
      },
      timeout,
    ], '需要向页面文件输入框上传一个或多个本地文件时。', undefined, {
      whenNotToUse: '上传目标需为页面实际存在的 input[type="file"] 元素；普通文本输入请使用 fill 或键盘输入节点。',
      examples: [
        {
          title: '上传单个文件',
          input: {
            selector: ['input[type="file"]'],
            files: ['C:/data/report.pdf'],
          },
        },
        {
          title: '上传多个文件',
          input: {
            selector: ['input[type="file"]'],
            files: ['C:/data/a.csv', 'C:/data/b.csv'],
          },
        },
      ],
    }),
    playwrightNode('resize', 'Playwright 窗口尺寸', '设置页面 viewport。', [
      { name: 'width', valueType: 'integer', required: true },
      { name: 'height', valueType: 'integer', required: true },
    ], '需要切换桌面/移动视口时。'),
    playwrightNode('wait', 'Playwright 等待', '等待页面元素达到指定状态。', [
      {
        name: 'selector',
        valueType: 'array',
        required: true,
        title: '选择器',
        description:
          '要等待的页面元素选择器列表；按顺序尝试，第一个在页面中存在的选择器生效，后续选择器会被忽略。支持 CSS 或 XPath 表达式，系统自动识别类型；每项支持引用前序节点输出。',
      },
      {
        name: 'state',
        valueType: 'string',
        defaultValue: 'visible',
        editor: 'select',
        options: ['visible', 'hidden', 'attached', 'detached'],
        title: '等待状态',
        description: '等待元素达到的状态；默认可见（visible）。',
      },
      timeout,
    ], '需要等待页面元素出现、隐藏或挂载时；固定等待时长请使用 flow.wait 节点。'),
    playwrightNode('session', 'Playwright 会话', '查看、切换或关闭当前浏览器会话。', [
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'info',
        editor: 'select',
        options: ['info', 'new_page', 'activate', 'close'],
        title: '操作',
        description:
          '会话操作：查看信息（info）、新建页面（new_page）、切换页面（activate）或关闭会话（close）。',
      },
      {
        name: 'pageIndex',
        valueType: 'integer',
        defaultValue: 1,
        title: '页面序号',
        description: '从 1 开始；仅“切换页面（activate）”时生效。',
      },
    ], '需要查看会话页面列表、切换当前活动页面、新建页面或关闭整个浏览器会话时。', undefined, {
      whenNotToUse: '仅管理某个标签页时优先使用 browser.playwright.tabs。',
      examples: [
        { title: '查看会话信息', input: { operation: 'info' } },
        {
          title: '切换到第一个页面',
          input: { operation: 'activate', pageIndex: 1 },
        },
        { title: '关闭会话', input: { operation: 'close' } },
      ],
    }),
    playwrightNode('storage', 'Playwright 存储状态', '保存或加载当前浏览器上下文的 Cookie 与 localStorage 登录状态。', [
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'save',
        editor: 'select',
        options: ['save', 'load'],
        title: '操作',
        description:
          'save 保存当前浏览器 Cookie 与 localStorage 到 JSON 文件；load 从 JSON 文件恢复登录状态。',
      },
      {
        name: 'path',
        valueType: 'string',
        title: '状态文件路径',
        description:
          'save：保存认证状态的 JSON 文件路径，留空时自动保存到系统临时目录下的 datamarten-storage 目录并使用 GUID 文件名；load：要加载的认证状态 JSON 文件路径，必填。',
      },
    ], '需要保存登录态并在后续运行中复用时。', undefined, {
      whenNotToUse: '仅操作单个 Cookie 请使用 Playwright Cookie；仅读写 localStorage 或 sessionStorage 某一项请使用 Playwright Web Storage。',
      examples: [
        { title: '保存状态到临时文件', input: { operation: 'save' } },
        {
          title: '保存状态到指定文件',
          input: { operation: 'save', path: 'auth/state.json' },
        },
        {
          title: '从文件加载状态',
          input: { operation: 'load', path: 'auth/state.json' },
        },
      ],
    }),
    playwrightNode('storage_data', 'Playwright 网页存储', '读写当前页面的本地存储（localStorage）或会话存储（sessionStorage）。', [
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'get',
        editor: 'select',
        options: ['list', 'get', 'set', 'remove', 'clear'],
        title: '操作',
        description:
          'list 列出所有键值对；get 读取指定键；set 设置键值对；remove 删除指定键；clear 清空当前存储。',
      },
      {
        name: 'area',
        valueType: 'string',
        defaultValue: 'local',
        editor: 'select',
        options: ['local', 'session'],
        title: '存储类型',
        description:
          'local 对应 localStorage（本地存储，长期保留）；session 对应 sessionStorage（会话存储，关闭标签页后清除）。',
      },
      {
        name: 'key',
        valueType: 'string',
        title: '键名',
        description: 'get、set、remove 操作要使用的键名；list 与 clear 不使用。',
      },
      {
        name: 'value',
        valueType: 'string',
        title: '值',
        description:
          '仅 set 操作使用：要写入的字符串值，支持引用前序节点输出。',
      },
    ], '需要读取、写入、删除或清空当前页面 localStorage 或 sessionStorage 时。', undefined, {
      whenNotToUse: '需要保存/加载完整登录状态（Cookie + localStorage）请使用 Playwright 存储状态；操作 Cookie 请使用 Playwright Cookie。',
      examples: [
        { title: '列出全部存储项', input: { operation: 'list', area: 'local' } },
        {
          title: '读取指定键',
          input: { operation: 'get', area: 'local', key: 'token' },
        },
        {
          title: '设置键值对',
          input: {
            operation: 'set',
            area: 'session',
            key: 'step',
            value: '2',
          },
        },
        {
          title: '删除指定键',
          input: { operation: 'remove', area: 'local', key: 'token' },
        },
      ],
    }),
    playwrightNode('attach', 'Playwright 连接浏览器', '通过 CDP 连接已经启动的 Chrome/Chromium 浏览器。', [
      {
        name: 'endpoint',
        valueType: 'string',
        required: true,
        title: 'CDP 端点',
        description:
          'Chrome DevTools Protocol 端点地址，例如 http://127.0.0.1:9222 或 ws://127.0.0.1:9222/devtools/browser/...；需先以 --remote-debugging-port=9222 启动浏览器。',
      },
    ], '需要接管已经启动并开启远程调试端口的 Chrome/Chromium 浏览器时。', undefined, {
      whenNotToUse: '普通场景不需要连接外部浏览器，请使用 browser.playwright.open 启动新浏览器。',
      examples: [
        {
          title: '连接本地调试端口',
          input: { endpoint: 'http://127.0.0.1:9222' },
        },
      ],
    }),
    playwrightNode('cookie', 'Playwright Cookie', '读取、设置、删除或清空当前浏览器上下文的 Cookie。', [
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'get',
        editor: 'select',
        options: ['get', 'set', 'clear', 'delete'],
        title: '操作',
        description:
          'get 读取 Cookie（可按 URL 过滤）；set 添加 Cookie；delete 按名称删除 Cookie；clear 清空全部 Cookie。',
      },
      {
        name: 'urls',
        valueType: 'array',
        title: 'URL 过滤',
        description:
          '仅 get 操作使用：只返回匹配这些 URL 的 Cookie；每个元素为一个 URL，留空返回全部 Cookie。',
      },
      {
        name: 'cookies',
        valueType: 'array',
        title: 'Cookie 列表',
        description:
          '仅 set 操作使用：要设置的 Cookie 对象数组，每项至少包含 name、value，以及 url 或 domain/path；支持引用前序节点输出。',
      },
      {
        name: 'name',
        valueType: 'string',
        title: 'Cookie 名称',
        description: '仅 delete 操作使用：要删除的 Cookie 名称。',
      },
    ], '需要读取、设置、删除或清空当前浏览器上下文 Cookie 时。', undefined, {
      whenNotToUse: '需要保存或加载完整登录状态（含 localStorage）请使用 browser.playwright.storage。',
      examples: [
        { title: '读取全部 Cookie', input: { operation: 'get' } },
        {
          title: '读取指定 URL 的 Cookie',
          input: {
            operation: 'get',
            urls: ['https://example.com/api'],
          },
        },
        {
          title: '设置 Cookie',
          input: {
            operation: 'set',
            cookies: [
              { name: 'sid', value: '1', url: 'https://example.com' },
            ],
          },
        },
        { title: '删除指定 Cookie', input: { operation: 'delete', name: 'sid' } },
        { title: '清空全部 Cookie', input: { operation: 'clear' } },
      ],
    }),
    playwrightNode('network', 'Playwright 网络记录', '开始、停止或清空页面网络请求记录，并获取捕获到的请求列表。', [
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'start',
        editor: 'select',
        options: ['start', 'stop', 'clear'],
        title: '操作',
        description:
          'start 开始记录网络请求（会重置之前记录）；stop 停止记录并返回捕获的请求列表；clear 清空已捕获的请求并继续记录。',
      },
      {
        name: 'allowedOrigins',
        valueType: 'array',
        title: '允许的来源',
        description:
          '只记录这些来源的请求；留空表示不限制。填写 Origin（协议 + 域名 + 端口），例如 https://api.example.com，不含后面的路径；仅 start 使用。',
      },
      {
        name: 'blockedOrigins',
        valueType: 'array',
        title: '排除的来源',
        description:
          '不记录这些来源的请求，优先级高于允许的来源。填写 Origin（协议 + 域名 + 端口），例如 https://analytics.example.com，不含后面的路径；仅 start 使用。',
      },
    ], '需要捕获分析页面网络请求时。', undefined, {
      whenNotToUse: '需要拦截或修改请求响应请使用 Playwright 路由 Mock；发起单次 HTTP 请求请使用 Playwright HTTP 请求。',
      examples: [
        { title: '开始记录网络请求', input: { operation: 'start' } },
        {
          title: '仅记录指定接口来源',
          input: {
            operation: 'start',
            allowedOrigins: ['https://api.example.com'],
          },
        },
        { title: '停止并获取请求列表', input: { operation: 'stop' } },
        { title: '清空已捕获记录', input: { operation: 'clear' } },
      ],
    }),
    playwrightNode('route', 'Playwright 路由 Mock', '拦截页面网络请求，支持放行、中止或返回自定义模拟响应。', [
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'add',
        editor: 'select',
        options: ['add', 'remove', 'clear'],
        title: '操作',
        description:
          'add 添加路由拦截规则；remove 移除指定匹配模式的路由规则；clear 移除当前会话的全部路由规则。',
      },
      {
        name: 'pattern',
        valueType: 'string',
        title: 'URL 匹配模式',
        description:
          '要拦截的 URL glob 模式，例如 **/api/users 或 **/*.png；add 和 remove 操作使用，支持引用前序节点输出。',
      },
      {
        name: 'mode',
        valueType: 'string',
        defaultValue: 'continue',
        editor: 'select',
        options: ['continue', 'abort', 'fulfill'],
        title: '处理方式',
        description:
          'continue 放行请求；abort 中止请求（模拟网络失败或屏蔽资源）；fulfill 直接返回自定义模拟响应；仅 add 操作使用。',
      },
      {
        name: 'status',
        valueType: 'integer',
        defaultValue: 200,
        title: '响应状态码',
        description:
          '仅处理方式为 fulfill 时使用，默认 200，例如 200、404、500。',
      },
      {
        name: 'contentType',
        valueType: 'string',
        title: '响应 Content-Type',
        description:
          '仅处理方式为 fulfill 时使用，例如 application/json、text/html。',
      },
      {
        name: 'body',
        valueType: 'string',
        title: '响应体',
        description:
          '仅处理方式为 fulfill 时使用，返回的响应体文本（如 JSON 字符串），支持引用前序节点输出。',
      },
    ], '需要 Mock 接口响应、放行或屏蔽特定网络请求时。', undefined, {
      whenNotToUse: '仅需要被动记录网络请求时请使用 Playwright 网络记录节点。',
      examples: [
        {
          title: '返回模拟 JSON 响应',
          input: {
            operation: 'add',
            pattern: '**/api/users',
            mode: 'fulfill',
            status: 200,
            contentType: 'application/json',
            body: '{"ok":true}',
          },
        },
        {
          title: '中止图片请求',
          input: {
            operation: 'add',
            pattern: '**/*.png',
            mode: 'abort',
          },
        },
        {
          title: '移除指定路由',
          input: { operation: 'remove', pattern: '**/*.png' },
        },
        { title: '清除全部路由', input: { operation: 'clear' } },
      ],
    }),
    playwrightNode('snapshot', 'Playwright 快照', '捕获当前页面的 AI 优化 aria 快照，包含可交互元素引用。', [
      {
        name: 'target',
        valueType: 'array',
        title: '快照范围限定',
        description:
          '要限定快照范围的 CSS 选择器（如 "#main"）或 XPath 列表；按顺序尝试，第一个存在的选择器生效，后续忽略；留空则捕获整个页面。',
      },
      {
        name: 'depth',
        valueType: 'integer',
        title: '深度',
        description: '限制快照树深度（如 4），留空不限制。',
      },
    ], '需要给 LLM、调试或后续节点提供页面结构与元素引用时。', undefined, {
      whenNotToUse: '需要图片或 PDF 时使用 screenshot 或 pdf 节点。',
      examples: [
        { title: '捕获整页快照', input: {} },
        { title: '捕获指定区域快照', input: { target: ['#main'], depth: 4 } },
      ],
    }),
    playwrightNode('screenshot', 'Playwright 截图', '截取当前页面或指定元素并保存为 PNG 图片。', [
      {
        name: 'target',
        valueType: 'array',
        title: '截图目标',
        description:
          '要截图的元素选择器列表（CSS 或 XPath）；按顺序尝试，第一个存在的选择器生效，后续忽略；留空时截取整个页面。',
      },
      {
        name: 'path',
        valueType: 'string',
        title: '保存目录',
        description:
          '截图保存目录；留空时自动保存到系统临时目录下的 datamarten-screenshots 目录；目录不存在会自动创建。',
      },
      {
        name: 'filename',
        valueType: 'string',
        title: '文件名',
        description:
          '截图文件名；留空时使用随机 GUID 命名（自动添加 .png 后缀），避免重复覆盖。',
      },
      timeout,
    ], '需要保存页面整页或指定元素截图时。', undefined, {
      whenNotToUse: '需要页面结构或元素引用时使用 snapshot 节点；需要导出 PDF 时使用 pdf 节点。',
      examples: [
        { title: '截取整个页面', input: {} },
        { title: '截取指定元素', input: { target: ['#main'] } },
        {
          title: '保存到指定目录和文件名',
          input: { path: 'screenshots', filename: 'home.png' },
        },
      ],
    }),
    playwrightNode('pdf', 'Playwright PDF', '把当前页面导出为 PDF 文件。', [
      {
        name: 'path',
        valueType: 'string',
        title: '保存目录',
        description:
          'PDF 保存目录；留空时自动保存到系统临时目录下的 datamarten-pdfs 目录；目录不存在会自动创建。',
      },
      {
        name: 'filename',
        valueType: 'string',
        title: '文件名',
        description:
          'PDF 文件名；留空时使用随机 GUID 命名（自动添加 .pdf 后缀），避免重复覆盖。',
      },
      {
        name: 'format',
        valueType: 'string',
        defaultValue: 'A4',
        editor: 'select',
        options: [
          'A4',
          'A3',
          'A5',
          'A6',
          'Letter',
          'Legal',
          'Tabloid',
          'Ledger',
          'A0',
          'A1',
          'A2',
        ],
        title: '纸张格式',
        description: '选择 PDF 纸张格式，默认 A4。',
      },
      {
        name: 'printBackground',
        valueType: 'boolean',
        defaultValue: true,
        title: '打印背景',
        description: '是否打印 CSS 背景颜色和背景图片，默认开启。',
      },
    ], '需要把页面导出为 PDF 时。', undefined, {
      examples: [
        { title: '导出页面为 PDF', input: {} },
        {
          title: '保存到指定目录和文件名',
          input: { path: 'pdfs', filename: 'report.pdf' },
        },
      ],
    }),
    playwrightNode('tracing', 'Playwright 追踪', '开始或停止 Playwright tracing，录制 DOM 快照、截图与网络活动。', [
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'start',
        editor: 'select',
        options: ['start', 'stop'],
        title: '操作',
        description: 'start 开始录制追踪；stop 停止录制并保存追踪文件。',
      },
      {
        name: 'path',
        valueType: 'string',
        title: '保存路径',
        description:
          '追踪 zip 文件保存路径；仅 stop 操作使用，留空时自动保存到系统临时目录下的 datamarten-traces 目录；目录不存在会自动创建。',
      },
    ], '需要诊断页面执行过程、复现问题或分析网络活动时。', undefined, {
      whenNotToUse: '只需要单张页面截图或页面结构时，优先使用 screenshot 或 snapshot 节点。',
      examples: [
        { title: '开始录制追踪', input: { operation: 'start' } },
        { title: '停止并保存到临时目录', input: { operation: 'stop' } },
        {
          title: '停止并保存到指定路径',
          input: { operation: 'stop', path: 'traces/run.zip' },
        },
      ],
    }),
    playwrightNode('dialog', 'Playwright 对话框', '等待并处理浏览器原生 alert/confirm/prompt 对话框。', [
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'accept',
        editor: 'select',
        options: ['accept', 'dismiss'],
        title: '处理方式',
        description: 'accept 接受对话框；dismiss 关闭或取消对话框。',
      },
      {
        name: 'promptText',
        valueType: 'string',
        title: '输入内容',
        description:
          '仅处理 prompt 对话框并选择“接受”时生效，作为用户输入文本提交；留空提交空字符串；alert/confirm 会忽略此项。',
      },
      timeout,
    ], '需要处理浏览器原生 alert/confirm/prompt 对话框时。', undefined, {
      whenNotToUse: '页面内普通 DOM 弹窗不是浏览器原生对话框，请使用点击、等待或元素测试节点处理。',
      examples: [
        { title: '接受确认对话框', input: { operation: 'accept' } },
        { title: '取消确认对话框', input: { operation: 'dismiss' } },
        {
          title: '接受并输入 prompt 文本',
          input: { operation: 'accept', promptText: 'hello' },
        },
      ],
    }),
    playwrightNode('tabs', 'Playwright 标签页', '列出、新建、切换或关闭标签页。', [
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'list',
        editor: 'select',
        options: ['list', 'new', 'select', 'close'],
        title: '操作',
        description:
          '标签页操作：列出（list）、新建（new）、切换（select）或关闭（close）标签页。',
      },
      {
        name: 'pageIndex',
        valueType: 'integer',
        defaultValue: 1,
        title: '页面序号',
        description: '从 1 开始；仅“切换标签页（select）”和“关闭标签页（close）”时生效。',
      },
    ], '需要列出、新建、切换或关闭浏览器标签页时。', undefined, {
      whenNotToUse: '查看会话整体信息或关闭整个浏览器会话时使用 browser.playwright.session。',
      examples: [
        { title: '列出所有标签页', input: { operation: 'list' } },
        { title: '新建标签页', input: { operation: 'new' } },
        {
          title: '切换到第二个标签页',
          input: { operation: 'select', pageIndex: 2 },
        },
      ],
    }),
    playwrightNode('keyboard', 'Playwright 键盘', '对当前页面执行按键、逐字输入、按下或抬起按键。', [
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'press',
        editor: 'select',
        options: ['press', 'type', 'down', 'up'],
        title: '操作',
        description:
          'press 按键、type 逐字输入文本、down 按下按键、up 抬起按键。可选值：press、type、down、up。',
      },
      {
        name: 'key',
        valueType: 'string',
        title: '按键名称',
        editor: 'playwright-key',
        options: PLAYWRIGHT_KEYBOARD_KEYS,
        description:
          '从常用按键标签中选择，例如 Enter、Escape、Tab、ArrowDown、Shift、a、1；press / down / up 使用。',
      },
      {
        name: 'text',
        valueType: 'string',
        title: '输入文本',
        description: '要逐字输入的文本；仅 type 操作使用。',
      },
    ], '需要向当前焦点元素发送按键、输入文本或组合键（按下/抬起）时。', undefined, {
      whenNotToUse: '需要直接填写输入框内容时优先使用 browser.playwright.fill。',
      examples: [
        { title: '按下回车键', input: { operation: 'press', key: 'Enter' } },
        {
          title: '逐字输入文本',
          input: { operation: 'type', text: 'hello' },
        },
        {
          title: '组合键按下 Shift',
          input: { operation: 'down', key: 'Shift' },
        },
      ],
    }),
    playwrightNode('mouse', 'Playwright 鼠标', '在当前页面执行点击、移动、按下、抬起或滚轮操作。', [
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'click',
        editor: 'select',
        options: ['click', 'move', 'down', 'up', 'wheel'],
        title: '操作',
        description:
          'click 点击、move 移动、down 按下、up 抬起、wheel 滚动。可选值：click、move、down、up、wheel。',
      },
      {
        name: 'x',
        valueType: 'integer',
        defaultValue: 0,
        title: 'X 坐标',
        description: '页面坐标 X；click 和 move 使用。',
      },
      {
        name: 'y',
        valueType: 'integer',
        defaultValue: 0,
        title: 'Y 坐标',
        description: '页面坐标 Y；click 和 move 使用。',
      },
      {
        name: 'deltaX',
        valueType: 'integer',
        title: '水平滚动量',
        description: '水平滚动像素，正值向右；仅 wheel 操作使用。',
      },
      {
        name: 'deltaY',
        valueType: 'integer',
        title: '垂直滚动量',
        description: '垂直滚动像素，正值向下；仅 wheel 操作使用。',
      },
    ], '需要按页面坐标执行鼠标点击、移动、按下/抬起或滚轮滚动时。', undefined, {
      whenNotToUse: '普通元素点击优先使用 browser.playwright.click 节点。',
      examples: [
        { title: '点击坐标', input: { operation: 'click', x: 100, y: 200 } },
        { title: '移动鼠标', input: { operation: 'move', x: 100, y: 200 } },
        { title: '向下滚动', input: { operation: 'wheel', deltaY: 600 } },
      ],
    }),
    playwrightNode('get_element_html', 'Playwright 获取 HTML', '读取页面或元素的 HTML 源码：选择器留空或填 html/body 读取整页，或填具体元素读取其 innerHTML/outerHTML；支持多个选择器依次尝试并合并 iframe 内容。', [
      {
        name: 'selector',
        valueType: 'array',
        title: '选择器',
        description:
          'CSS 或 XPath 选择器列表；留空读取整页 HTML（等价于 html）。按顺序尝试，第一个在页面中存在的选择器生效，后续选择器会被忽略。每项支持引用前序节点输出。',
      },
      {
        name: 'outer',
        valueType: 'boolean',
        defaultValue: false,
        title: '包含外层标签',
        description:
          '开启后返回元素 outerHTML，关闭后返回 innerHTML；读取整页 HTML 时开启可包含 <html> 外层标签。',
      },
      {
        name: 'includeIframes',
        valueType: 'boolean',
        defaultValue: true,
        title: '包含 iframe 内容',
        description:
          '开启后读取选中元素内 iframe 的页面内容，在 html 中对应 iframe 标签后追加 div[data-datamarten-iframe-content] 内容，并在 iframes 输出中返回结构化结果；支持跨域 iframe，无法读取的 iframe 会忽略内容。',
      },
    ], '需要读取页面 HTML 源码或指定元素 HTML 时；整页 HTML 可留空选择器或使用 html/body。', undefined, {
      whenNotToUse: '只需要可交互元素的 AI 友好结构快照时使用 snapshot；需要图片或 PDF 时使用 screenshot 或 pdf。',
      examples: [
        {
          title: '读取整页 HTML',
          input: {},
        },
        {
          title: '读取整页完整 HTML 标签',
          input: { selector: ['html'], outer: true },
        },
        {
          title: '读取详情容器及 iframe 内容',
          input: { selector: ['#detail'], includeIframes: true },
        },
        {
          title: '依次尝试多个选择器',
          input: {
            selector: ['#detail', '.detail-content', '[data-role="detail"]'],
          },
        },
        {
          title: '只读取元素 HTML 标签',
          input: { selector: ['#detail'], includeIframes: false },
        },
      ],
    }),
    playwrightNode('get_attribute', 'Playwright 元素属性', '读取元素属性值。', [
      selector,
      { name: 'name', valueType: 'string', required: true },
    ], '需要读取 href/src/data-* 等属性时。'),
    playwrightNode('get_page_info', 'Playwright 页面信息', '输出 URL、title、UA、viewport。', [], '需要页面基础信息时。'),
    playwrightNode('testing', 'Playwright 元素测试', '检查元素的可见性，或读取元素数量、文本内容。', [
      {
        ...selector,
        title: '元素选择器',
        description:
          '要检查的元素的 CSS 或 XPath 选择器列表；按顺序尝试，第一个存在的选择器生效，后续忽略。每项支持引用前序节点输出。',
      },
      {
        name: 'operation',
        valueType: 'string',
        defaultValue: 'visible',
        editor: 'select',
        options: ['visible', 'count', 'text'],
        title: '操作',
        description:
          'visible 检查元素是否可见并与期望值比较；count 返回元素数量；text 返回元素文本内容。',
      },
      {
        name: 'expected',
        valueType: 'boolean',
        defaultValue: true,
        title: '期望可见',
        description:
          '仅 visible 操作使用：开启期望元素可见，关闭期望元素不可见。',
      },
    ], '需要判断元素可见性、读取元素数量或文本内容时。', undefined, {
      whenNotToUse: '需要截图或页面结构请使用 screenshot / snapshot 节点；需要条件分支可结合 IF 节点。',
      examples: [
        {
          title: '检查元素可见',
          input: { selector: ['#submit'], operation: 'visible', expected: true },
        },
        { title: '统计元素数量', input: { selector: ['.item'], operation: 'count' } },
        { title: '读取元素文本', input: { selector: ['h1'], operation: 'text' } },
      ],
    }),
    playwrightNode('eval', 'Playwright 执行脚本', '在页面上下文执行 JS 表达式。', [
      { name: 'script', valueType: 'string', required: true },
    ], '需要页面内取数或调用页面函数时。'),
    playwrightNode('request', 'Playwright HTTP 请求', '在 Playwright 浏览器上下文中发起 HTTP 请求，共享 Cookie 与登录态。', [
      { name: 'url', valueType: 'string', required: true, description: '请求地址。' },
      { name: 'method', valueType: 'string', defaultValue: 'GET', description: 'GET/POST/PUT/PATCH/DELETE/HEAD。' },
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
      { name: 'contentType', valueType: 'string', defaultValue: 'application/json', description: '请求体 Content-Type。' },
      { name: 'contentTypeExtra', valueType: 'string', defaultValue: 'charset=utf-8', description: 'Content-Type 附加参数。' },
      {
        name: 'data',
        valueType: 'object',
        editor: 'key-value-ref',
        title: '请求体',
        description: '请求体键值；每个值可引用前序节点输出。',
      },
      { name: 'savePath', valueType: 'string', description: '二进制响应保存目录；留空保存到系统下载目录。' },
      { name: 'fileName', valueType: 'string', description: '二进制响应文件名；留空自动生成。' },
      { name: 'followRedirects', valueType: 'boolean', defaultValue: true, description: '是否跟随重定向。' },
      timeout,
    ], '需要复用浏览器 Cookie、登录态或同一代理环境发起请求时。'),
  ]
}

function simpleNode(
  typeKey: string,
  title: string,
  description: string,
  category: string,
  inputFields: NodeType['input']['fields'],
  outputFields: NodeType['output']['fields'],
  tags: string[],
): NodeType {
  return {
    typeKey, title, description, version: 1, category, tags,
    input: { fields: inputFields },
    output: { fields: outputFields },
    properties: { fields: [] },
    examples: [{ title, input: {} }],
    sideEffects: typeKey.startsWith('io.') || typeKey.startsWith('encode.')
      ? ['filesystem'] : ['none'],
    idempotent: true,
    retryable: true,
  }
}

function fileNodes(): NodeType[] {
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
      { name: 'path', valueType: 'string', required: true },
    ], [{ name: 'path', valueType: 'string' }], ['io', 'folder']),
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

/** Built-in capabilities available to the editor MVP. */
const RAW_BUILTIN_NODE_TYPES: NodeType[] = [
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
    typeKey: 'workflow.run',
    title: '运行流程',
    description: '在同一任务内运行另一个流程，并返回其运行上下文。',
    version: 1,
    category: 'flow',
    tags: ['workflow', 'subflow'],
    input: {
      fields: [
        {
          name: 'workflow',
          valueType: 'string',
          title: '目标流程',
          required: true,
          editor: 'workflow-ref',
          description: '目标流程 ID；UI 显示流程名称。',
        },
        { name: 'variables', valueType: 'object', title: '流程参数' },
      ],
    },
    output: {
      allowAdditional: true,
      fields: [
        { name: 'workflowId', valueType: 'string' },
        { name: 'workflowName', valueType: 'string' },
        { name: 'variables', valueType: 'object' },
        { name: 'nodeStates', valueType: 'object' },
      ],
    },
    properties: { fields: [] },
    whenToUse: '需要复用同一任务中的另一个流程时。',
    whenNotToUse: '简单顺序流程可以直接内联。',
    examples: [
      {
        title: '运行子流程',
        input: { workflow: 'wf_subflow', variables: { keyword: '公告' } },
      },
    ],
    sideEffects: ['process'],
    idempotent: false,
    retryable: false,
  },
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
  {
    typeKey: 'ffmpeg.transcode',
    title: 'FFmpeg 转码',
    description: '使用 FFmpeg 把音视频文件转码为另一种容器/编码。',
    version: 2,
    category: 'media',
    tags: ['ffmpeg', 'video', 'transcode'],
    input: {
      fields: [
        {
          name: 'inputFile',
          valueType: 'string',
          required: true,
          title: '输入文件路径',
          description:
            '要处理的本地音视频文件完整路径，支持 ffmpeg 支持的常见格式；支持引用前序节点输出。',
        },
        ffmpegOutputDirField(),
        ffmpegOutputNameField(
          '输出文件名，可省略扩展名；留空时沿用输入文件名（扩展名改为 .mp4），无法获取时使用随机 GUID；扩展名按视频容器校正，未指定或无法识别时使用 .mp4；支持引用前序节点输出。',
        ),
        {
          name: 'videoCodec',
          valueType: 'string',
          defaultValue: 'auto',
          editor: 'select',
          options: [
            'auto',
            'copy',
            'libx264',
            'libx265',
            'libvpx-vp9',
            'mpeg4',
            'h264_nvenc',
            'hevc_nvenc',
          ],
          title: '视频编码器',
          description:
            '视频编码方案：auto 由 FFmpeg 自动选择；copy 不重新编码直接复制视频流；也可选择 H.264/H.265/VP9/MPEG-4 或 NVIDIA 硬件编码。',
        },
        {
          name: 'audioCodec',
          valueType: 'string',
          defaultValue: 'auto',
          editor: 'select',
          options: [
            'auto',
            'copy',
            'aac',
            'libmp3lame',
            'libopus',
            'ac3',
            'pcm_s16le',
          ],
          title: '音频编码器',
          description:
            '音频编码方案：auto 由 FFmpeg 自动选择；copy 不重新编码直接复制音频流；也可选择 AAC/MP3/Opus/AC-3/PCM。',
        },
        {
          name: 'bitrate',
          valueType: 'string',
          defaultValue: 'auto',
          editor: 'select',
          options: ['auto', '500k', '1M', '2M', '4M', '8M', '10M'],
          title: '视频码率',
          description: '视频目标码率：auto 使用 FFmpeg 默认码率；可选择常用码率。',
        },
        {
          name: 'overwrite',
          valueType: 'boolean',
          defaultValue: true,
          title: '覆盖已有文件',
          description: '开启时允许覆盖同名输出文件；关闭时不覆盖已存在的文件。',
        },
        {
          name: 'timeoutMs',
          valueType: 'integer',
          defaultValue: 300000,
          title: '超时（毫秒）',
          description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
        },
      ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse:
      '需要改变音视频文件容器或编码格式（例如 mov 转 mp4、调整视频编码器或码率）时。',
    whenNotToUse:
      '需要裁剪片段请使用裁剪音视频节点；只需要提取音频轨请使用提取音频节点；需要转 GIF 请使用视频转 GIF 节点。',
    examples: [
      {
        title: '转 mp4',
        input: {
          inputFile: 'in.mov',
          path: 'downloads',
          filename: 'out',
          videoCodec: 'libx264',
        },
      },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: false,
    retryable: true,
  },
  {
    typeKey: 'ffmpeg.trim',
    title: 'FFmpeg 裁剪音视频',
    description: '按起始时间和时长裁剪。',
    version: 2,
    category: 'media',
    tags: ['ffmpeg', 'video', 'trim'],
    input: {
      fields: [
        {
          name: 'inputFile',
          valueType: 'string',
          required: true,
          title: '输入文件路径',
          description:
            '要处理的本地音视频文件完整路径，支持 ffmpeg 支持的常见格式；支持引用前序节点输出。',
        },
        ffmpegOutputDirField(),
        ffmpegOutputNameField(
          '输出文件名，可省略扩展名；留空时从输入文件名获取，无法获取时使用随机 GUID；未指定扩展名时沿用输入文件扩展名，无法识别时使用 .mp4；支持引用前序节点输出。',
        ),
        {
          name: 'start',
          valueType: 'string',
          defaultValue: '0',
          title: '开始时间',
          description: '裁剪起始时间，格式如 00:00:10 或 10（秒），默认 0。',
        },
        {
          name: 'duration',
          valueType: 'string',
          title: '持续时长',
          description: '从开始时间截取的时长，格式如 00:00:30 或 30（秒）；留空表示截取到结尾。',
        },
        {
          name: 'overwrite',
          valueType: 'boolean',
          defaultValue: true,
          title: '覆盖已有文件',
          description: '开启时允许覆盖同名输出文件；关闭时不覆盖已存在的文件。',
        },
        {
          name: 'timeoutMs',
          valueType: 'integer',
          defaultValue: 300000,
          title: '超时（毫秒）',
          description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
        },
      ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse: '需要按开始时间和持续时长截取一段音视频时（不重新编码，使用复制流）。',
    whenNotToUse:
      '需要改变编码或容器格式请使用视频转码节点；需要转 GIF 请使用视频转 GIF 节点。',
    examples: [
      {
        title: '截取前 30 秒',
        input: { inputFile: 'in.mp4', filename: 'clip.mp4', duration: '30' },
      },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: false,
    retryable: true,
  },
  {
    typeKey: 'ffmpeg.extract_audio',
    title: 'FFmpeg 提取音频',
    description: '从视频中提取音频轨。',
    version: 2,
    category: 'media',
    tags: ['ffmpeg', 'audio', 'extract'],
    input: {
      fields: [
        {
          name: 'inputFile',
          valueType: 'string',
          required: true,
          title: '输入文件路径',
          description:
            '要处理的本地音视频文件完整路径，支持 ffmpeg 支持的常见格式；支持引用前序节点输出。',
        },
        ffmpegOutputDirField(),
        ffmpegOutputNameField(
          '输出文件名，可省略扩展名；留空时从输入文件名获取并替换为音频扩展名，无法获取时使用随机 GUID；非 copy 格式时扩展名按音频格式自动校正（如 .mp3）；支持引用前序节点输出。',
        ),
        {
          name: 'format',
          valueType: 'string',
          defaultValue: 'mp3',
          editor: 'select',
          options: ['mp3', 'wav', 'aac', 'm4a', 'copy'],
          title: '音频格式',
          description:
            '音频输出格式：mp3、wav、aac、m4a；选择 copy 时保留原始音频编码直接复制。',
        },
        {
          name: 'bitrate',
          valueType: 'string',
          defaultValue: '192k',
          editor: 'select',
          options: ['64k', '96k', '128k', '192k', '256k', '320k'],
          title: '音频码率',
          description: '音频目标码率；format 选择 copy 时忽略此参数。',
        },
        {
          name: 'overwrite',
          valueType: 'boolean',
          defaultValue: true,
          title: '覆盖已有文件',
          description: '开启时允许覆盖同名输出文件；关闭时不覆盖已存在的文件。',
        },
        {
          name: 'timeoutMs',
          valueType: 'integer',
          defaultValue: 300000,
          title: '超时（毫秒）',
          description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
        },
      ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse: '需要从视频文件中提取音频轨并导出为 mp3、wav、aac 或 m4a 时。',
    whenNotToUse: '需要同时转换视频容器或编码请使用视频转码节点。',
    examples: [
      {
        title: '导出 mp3',
        input: { inputFile: 'in.mp4', filename: 'out' },
      },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: false,
    retryable: true,
  },
  {
    typeKey: 'ffmpeg.gif',
    title: 'FFmpeg 视频转 GIF',
    description: '按时间、帧率和宽度生成 GIF。',
    version: 2,
    category: 'media',
    tags: ['ffmpeg', 'gif'],
    input: {
      fields: [
        {
          name: 'inputFile',
          valueType: 'string',
          required: true,
          title: '输入文件路径',
          description:
            '要处理的本地音视频文件完整路径，支持 ffmpeg 支持的常见格式；支持引用前序节点输出。',
        },
        ffmpegOutputDirField(),
        ffmpegOutputNameField(
          '输出文件名，可省略扩展名；留空时从输入文件名获取并替换为 .gif，无法获取时使用随机 GUID；扩展名始终自动校正为 .gif；支持引用前序节点输出。',
        ),
        {
          name: 'start',
          valueType: 'string',
          defaultValue: '0',
          title: '开始时间',
          description: 'GIF 截取起始时间，格式如 00:00:02 或 2（秒），默认 0。',
        },
        {
          name: 'duration',
          valueType: 'string',
          title: '持续时长',
          description: '从开始时间截取的时长，格式如 5 或 00:00:05；留空表示直到结尾。',
        },
        {
          name: 'fps',
          valueType: 'integer',
          defaultValue: 10,
          title: '帧率（FPS）',
          description: 'GIF 每秒帧数，范围 1-60，默认 10。',
        },
        {
          name: 'width',
          valueType: 'integer',
          defaultValue: 480,
          title: '输出宽度（像素）',
          description: 'GIF 宽度（像素），高度按比例缩放，范围 16-4096，默认 480。',
        },
        {
          name: 'overwrite',
          valueType: 'boolean',
          defaultValue: true,
          title: '覆盖已有文件',
          description: '开启时允许覆盖同名输出文件；关闭时不覆盖已存在的文件。',
        },
        {
          name: 'timeoutMs',
          valueType: 'integer',
          defaultValue: 300000,
          title: '超时（毫秒）',
          description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
        },
      ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse: '需要从短视频中截取片段并生成 GIF 动图时。',
    whenNotToUse: '需要输出普通视频文件请使用视频转码节点。',
    examples: [
      {
        title: '生成 GIF',
        input: {
          inputFile: 'in.mp4',
          filename: 'out',
          duration: '5',
        },
      },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: false,
    retryable: true,
  },
  {
    typeKey: 'ffmpeg.download',
    title: 'FFmpeg 下载音视频',
    description: '通过 ffmpeg 拉取网络音视频流并保存。',
    version: 2,
    category: 'media',
    tags: ['ffmpeg', 'download'],
    input: {
      fields: [
        {
          name: 'url',
          valueType: 'string',
          required: true,
          title: '音视频地址',
          description:
            '要通过 ffmpeg 下载或拉取的音视频地址（如 http/https/rtmp 直链）；支持引用前序节点输出。',
        },
        ffmpegOutputDirField(),
        ffmpegOutputNameField(
          '输出文件名，可省略扩展名；留空时优先从来源 URL、重定向地址或 Content-Disposition 获取，获取失败时使用随机 GUID；扩展名未指定或无法识别时从来源 URL/Content-Type 推断，推断失败时使用 .mp4；支持引用前序节点输出。',
        ),
        {
          name: 'overwrite',
          valueType: 'boolean',
          defaultValue: true,
          title: '覆盖已有文件',
          description: '开启时允许覆盖同名输出文件；关闭时不覆盖已存在的文件。',
        },
        {
          name: 'timeoutMs',
          valueType: 'integer',
          defaultValue: 300000,
          title: '超时（毫秒）',
          description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
        },
      ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse: '需要通过 ffmpeg 下载音视频直链或网络流并保存到本地时。',
    whenNotToUse:
      '普通 HTTP JSON/文本接口请求请使用 HTTP 请求或 Curl 请求节点；本地文件转码请使用视频转码节点。',
    examples: [
      {
        title: '下载 mp4',
        input: {
          url: 'https://example.com/video.mp4',
          filename: 'video',
        },
      },
    ],
    sideEffects: ['network', 'filesystem', 'process'],
    idempotent: false,
    retryable: true,
  },
  {
    typeKey: 'ffmpeg.run_raw',
    title: 'FFmpeg 原始命令',
    description: '直接传递参数数组给 ffmpeg，用于预置动词未覆盖的场景。',
    version: 1,
    category: 'media',
    tags: ['ffmpeg', 'raw'],
    input: {
      fields: [
        {
          name: 'args',
          valueType: 'array',
          required: true,
          title: 'ffmpeg 参数列表',
          description:
            '完整 ffmpeg 参数数组，不经过 shell；例如 ["-i","input.mp4","output.mp4"]；每项为字符串，支持引用前序节点输出。',
        },
        {
          name: 'timeoutMs',
          valueType: 'integer',
          defaultValue: 300000,
          title: '超时（毫秒）',
          description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
        },
      ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse:
      '预置 ffmpeg 动词无法覆盖、需要直接控制完整参数数组时；参数确定且不需要 shell 解析。',
    whenNotToUse:
      '转码、裁剪、提取音频、视频转 GIF 或下载音视频请优先使用对应的预置节点，AI 和配置更可靠。',
    examples: [
      {
        title: '查看版本',
        input: { args: ['-version'] },
      },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: false,
    retryable: false,
  },
  {
    typeKey: 'flow.if',
    title: 'IF 条件判断',
    description: '比较两个值、判断空值或集合关系，走 true / false 分支。',
    version: 1,
    category: 'flow',
    tags: ['control', 'if', 'condition', 'compare', 'branch'],
    input: {
      fields: [
        {
          name: 'left',
          valueType: 'object',
          title: '左值',
          editor: 'if-left',
          required: true,
          description: '左值必须引用前序节点输出，不填写常量。',
        },
        {
          name: 'operator',
          valueType: 'string',
          title: '比较方式',
          defaultValue: 'equals',
          editor: 'if-operator',
          description: '比较方式；字符串比较不区分大小写。',
          options: [
            'equals',
            'notEquals',
            'greaterThan',
            'greaterThanOrEqual',
            'lessThan',
            'lessThanOrEqual',
            'contains',
            'notContains',
            'startsWith',
            'endsWith',
            'in',
            'notIn',
            'isEmpty',
            'isNotEmpty',
            'isNull',
            'isNotNull',
            'isTrue',
            'isFalse',
          ],
        },
        {
          name: 'right',
          valueType: 'object',
          title: '右值',
          editor: 'if-right',
          description: '按左值类型输入的普通值；为空类判断不需要。',
        },
      ],
    },
    output: {
      fields: [
        { name: 'result', valueType: 'boolean', title: '是否成立' },
        { name: 'operator', valueType: 'string', title: '比较方式' },
        { name: 'left', valueType: 'object', title: '左值' },
        { name: 'right', valueType: 'object', title: '右值' },
      ],
    },
    properties: { fields: [] },
    inputSlots: [{ id: 'in', title: '输入' }],
    outputSlots: [
      { id: 'true', title: '成立' },
      { id: 'false', title: '不成立' },
    ],
    whenToUse: '需要比较数值、字符串、数组或判断空值时。',
    examples: [
      {
        title: '判断数组非空',
        input: { left: '{{rows}}', operator: 'isNotEmpty' },
      },
    ],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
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
    typeKey: 'flow.start',
    title: '开始',
    description: '流程执行入口；从该节点开始执行可达子图。',
    version: 1,
    category: 'flow',
    tags: ['flow', 'start', 'begin'],
    input: { fields: [] },
    output: { fields: [] },
    properties: { fields: [] },
    inputSlots: [],
    outputSlots: [{ id: 'out', title: '开始' }],
    whenToUse: '每个流程应有一个开始节点，明确执行入口。',
    examples: [{ title: '开始', input: {} }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
  },
  {
    typeKey: 'flow.wait',
    title: '等待',
    description: '按毫秒等待后继续。',
    version: 1,
    category: 'flow',
    tags: ['flow', 'wait', 'delay'],
    input: {
      fields: [
        {
          name: 'delayMs',
          valueType: 'integer',
          defaultValue: 1000,
          title: '等待时间（毫秒）',
          description: '暂停执行指定的毫秒数后继续，最大 600000 毫秒。',
        },
      ],
    },
    output: {
      fields: [
        {
          name: 'waitedMs',
          valueType: 'integer',
          title: '实际等待（毫秒）',
          description: '本次实际等待的毫秒数。',
        },
      ],
    },
    properties: { fields: [] },
    whenToUse: '需要固定延迟或限速时。',
    examples: [{ title: '等待 1 秒', input: { delayMs: 1000 } }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
  },
  {
    typeKey: 'flow.output',
    title: '输出',
    description: '把结果输出到任务定义的输出参数。',
    version: 1,
    category: 'flow',
    tags: ['flow', 'output'],
    input: { allowAdditional: true, fields: [] },
    output: { fields: [] },
    properties: { fields: [] },
    whenToUse: '需要把计算结果作为任务输出时。',
    examples: [{ title: '输出结果', input: {} }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
  },
  {
    typeKey: 'flow.return',
    title: '返回',
    description: '给当前流程定义的输出参数赋值，供父流程读取。',
    version: 1,
    category: 'flow',
    tags: ['flow', 'return'],
    input: { allowAdditional: true, fields: [] },
    output: { fields: [] },
    properties: { fields: [] },
    whenToUse: '子流程需要把结果返回给父流程时。',
    examples: [{ title: '返回结果', input: {} }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
  },
  {
    typeKey: 'flow.exception',
    title: '抛出异常',
    description: '立即让节点失败并记录消息。',
    version: 1,
    category: 'flow',
    tags: ['flow', 'exception', 'error'],
    input: {
      fields: [
        {
          name: 'message',
          valueType: 'string',
          title: '异常消息',
          description: '节点执行时抛出该异常消息，可用于测试错误处理流程。',
        },
      ],
    },
    output: { fields: [] },
    properties: { fields: [] },
    whenToUse: '需要主动触发失败分支时。',
    examples: [{ title: '抛出错误', input: { message: '业务失败' } }],
    sideEffects: ['none'],
    idempotent: false,
    retryable: false,
  },
  {
    typeKey: 'flow.counter',
    title: '计数器',
    description: '在当前运行内按步长增加或减少计数器。',
    version: 1,
    category: 'flow',
    tags: ['flow', 'counter'],
    input: {
      fields: [
        {
          name: 'initialValue',
          valueType: 'integer',
          defaultValue: 0,
          title: '初始值',
          description: '计数器尚未创建时的起始值。',
        },
        {
          name: 'step',
          valueType: 'integer',
          defaultValue: 1,
          title: '步长',
          description: '正数增加，负数减少。',
        },
      ],
    },
    output: {
      fields: [
        { name: 'name', valueType: 'string', title: '计数器名称' },
        { name: 'value', valueType: 'integer', title: '当前值' },
        { name: 'previous', valueType: 'integer', title: '操作前值' },
      ],
    },
    properties: { fields: [] },
    whenToUse: '需要循环计数或去重计数时。',
    examples: [{ title: '加一', input: { initialValue: 0, step: 1 } }],
    sideEffects: ['none'],
    idempotent: false,
    retryable: true,
  },
  {
    typeKey: 'flow.counter_reset',
    title: '重置计数器',
    description: '将指定计数器重置为初始状态。',
    version: 1,
    category: 'flow',
    tags: ['flow', 'counter', 'reset'],
    input: {
      fields: [
        {
          name: 'targetCounter',
          valueType: 'string',
          required: true,
          title: '目标计数器',
          description: '选择要重置的计数器节点。',
        },
      ],
    },
    output: {
      fields: [
        { name: 'name', valueType: 'string', title: '目标计数器' },
        { name: 'value', valueType: 'integer', title: '重置后值' },
      ],
    },
    properties: { fields: [] },
    whenToUse: '需要重置循环计数时。',
    examples: [{ title: '重置计数器', input: { targetCounter: 'node-counter' } }],
    sideEffects: ['none'],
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
    typeKey: 'time.now',
    title: '当前时间',
    description: '输出当前时间（ISO 8601 字符串）。',
    version: 1,
    category: 'system',
    tags: ['time', 'now', 'datetime'],
    input: { fields: [] },
    output: { fields: [{ name: 'value', valueType: 'datetime' }] },
    properties: { fields: [] },
    whenToUse: '需要记录当前时间或生成时间戳文本时。',
    whenNotToUse: '需要毫秒数字时使用时间戳节点。',
    examples: [{ title: '当前时间', input: {} }],
    sideEffects: ['none'],
    idempotent: false,
    retryable: true,
  },
  {
    typeKey: 'time.timestamp',
    title: '时间戳',
    description: '输出当前 Unix 时间戳（毫秒，整数）。',
    version: 1,
    category: 'system',
    tags: ['time', 'timestamp', 'epoch'],
    input: { fields: [] },
    output: { fields: [{ name: 'value', valueType: 'integer' }] },
    properties: { fields: [] },
    whenToUse: '需要可比较、可计算的毫秒时间戳时。',
    whenNotToUse: '需要可读日期字符串时使用当前时间节点。',
    examples: [{ title: '时间戳', input: {} }],
    sideEffects: ['none'],
    idempotent: false,
    retryable: true,
  },
  {
    typeKey: 'id.uuid',
    title: 'UUID',
    description: '生成一个随机 UUID 字符串。',
    version: 1,
    category: 'system',
    tags: ['id', 'uuid', 'random'],
    input: { fields: [] },
    output: { fields: [{ name: 'value', valueType: 'string' }] },
    properties: { fields: [] },
    whenToUse: '需要唯一标识一条记录或一次调用时。',
    examples: [{ title: 'UUID', input: {} }],
    sideEffects: ['none'],
    idempotent: false,
    retryable: true,
  },
  {
    typeKey: 'context.task_id',
    title: '任务 ID',
    description: '输出当前任务 ID（字符串）。',
    version: 1,
    category: 'system',
    tags: ['context', 'task', 'id'],
    input: { fields: [] },
    output: { fields: [{ name: 'value', valueType: 'string' }] },
    properties: { fields: [] },
    whenToUse: '需要把任务 ID 写入结果或请求参数时。',
    examples: [{ title: '任务 ID', input: {} }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
  },
  {
    typeKey: 'context.run_id',
    title: '运行 ID',
    description: '输出当前运行 ID（字符串）。',
    version: 1,
    category: 'system',
    tags: ['context', 'run', 'id'],
    input: { fields: [] },
    output: { fields: [{ name: 'value', valueType: 'string' }] },
    properties: { fields: [] },
    whenToUse: '需要关联一次具体运行或输出审计信息时。',
    examples: [{ title: '运行 ID', input: {} }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
  },
  {
    typeKey: 'context.workflow_id',
    title: '流程 ID',
    description: '输出当前流程 ID（字符串）。',
    version: 1,
    category: 'system',
    tags: ['context', 'workflow', 'id'],
    input: { fields: [] },
    output: { fields: [{ name: 'value', valueType: 'string' }] },
    properties: { fields: [] },
    whenToUse: '需要按流程归类结果或引用流程时。',
    examples: [{ title: '流程 ID', input: {} }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
  },
  {
    typeKey: 'data.var',
    title: '变量读写',
    description: '读取或写入当前运行的任务输入参数或流程参数。',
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
  {
    typeKey: 'flow.comment',
    title: '注释',
    description: '无副作用的注释节点。',
    version: 1,
    category: 'flow',
    tags: ['flow', 'comment'],
    input: { fields: [] },
    output: { fields: [] },
    inputSlots: [],
    outputSlots: [],
    properties: {
      fields: [
        {
          name: 'text',
          valueType: 'string',
          title: '注释内容',
          editor: 'textarea',
        },
        {
          name: 'width',
          valueType: 'number',
          defaultValue: 240,
          visible: false,
        },
        {
          name: 'height',
          valueType: 'number',
          defaultValue: 120,
          visible: false,
        },
      ],
    },
    whenToUse: '需要在流程图中放置说明文字时。',
    examples: [{ title: '注释', input: {} }],
    sideEffects: ['none'],
    idempotent: true,
    retryable: true,
  },
  ...playwrightNodes(),
  ...fileNodes(),
]

/** Built-in capabilities with stable category/subcategory grouping. */
export const BUILTIN_NODE_TYPES: NodeType[] = applyNodeSubcategories(
  RAW_BUILTIN_NODE_TYPES,
)

/** Register every built-in capability. */
export function registerBuiltinNodes(registrar: NodeTypeRegistrar): void {
  for (const type of BUILTIN_NODE_TYPES) {
    registrar.register(type)
  }
}
