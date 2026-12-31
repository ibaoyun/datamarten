import type { NodeType } from '@datamarten/core'
import { exampleInputForFields } from './helpers.ts'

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
    case 'close_tab':
      return withExtra(
        pwField('closed', 'boolean', '是否已关闭', '实际关闭了标签页时为 true。'),
        pwField('pages', 'array', '标签页列表', '关闭后剩余标签页的 URL 列表。'),
        pwField('pageCount', 'integer', '标签页数量', '关闭后剩余标签页总数。'),
      )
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
    examples: options.examples ?? [
      { title, input: exampleInputForFields(fields) },
    ],
    sideEffects: ['network', 'process'],
    idempotent: false,
    retryable: true,
  }
}

export function browserNodes(): NodeType[] {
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
      {
        name: 'useIndependentTab',
        valueType: 'boolean',
        defaultValue: true,
        title: '使用独立标签页',
        description:
          '开启时（默认）当前工作流在共享浏览器上下文中使用独立标签页，父子流程页面互不覆盖；关闭时复用任务共享页面，恢复多个流程共用同一页面的行为。',
      },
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
      {
        name: 'url',
        valueType: 'string',
        required: true,
        title: '导航地址',
        description: '要导航到的目标 URL；支持引用前序节点输出。',
      },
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
    playwrightNode(
      'close_tab',
      'Playwright 关闭标签页',
      '只关闭当前工作流正在使用的标签页，不关闭整个浏览器会话，也不影响其他工作流的标签页。',
      [],
      '需要关闭当前工作流的独立标签页时。',
      undefined,
      {
        whenNotToUse: '需要关闭整个浏览器会话时使用 browser.playwright.close。',
        examples: [{ title: '关闭当前标签页', input: {} }],
      },
    ),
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
      {
        name: 'value',
        valueType: 'string',
        required: true,
        title: '填充值',
        description: '要填入输入框的文本；支持引用前序节点输出。',
      },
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
      {
        name: 'width',
        valueType: 'integer',
        required: true,
        title: '宽度',
        description: '页面视口宽度（像素）。',
      },
      {
        name: 'height',
        valueType: 'integer',
        required: true,
        title: '高度',
        description: '页面视口高度（像素）。',
      },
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
      {
        name: 'name',
        valueType: 'string',
        required: true,
        title: '属性名',
        description: '要读取的元素属性名称，例如 href、src、data-id。',
      },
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
      {
        name: 'script',
        valueType: 'string',
        required: true,
        title: 'JS 表达式',
        description: '要在页面上下文中执行的 JavaScript 表达式或脚本。',
      },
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
