class ChromeSwitchOption {
  const ChromeSwitchOption(
    this.flag,
    this.description, {
    this.requiresValue = false,
    this.defaultValue,
    this.defaultEnabled = false,
  });

  final String flag;
  final String description;
  final bool requiresValue;
  final String? defaultValue;
  final bool defaultEnabled;
}

/// Chrome automation switches ported from dataC's ChromeSwitch.
const chromeSwitchOptions = <ChromeSwitchOption>[
  ChromeSwitchOption(
    '--allow-insecure-localhost',
    '忽略 localhost 的 TLS/SSL 错误。',
  ),
  ChromeSwitchOption('--allow-http-screen-capture', '允许非安全来源使用屏幕捕获 API。'),
  ChromeSwitchOption(
    '--auto-accept-camera-and-microphone-capture',
    '自动接受摄像头和麦克风权限。',
  ),
  ChromeSwitchOption('--auto-open-devtools-for-tabs', '自动打开开发者工具。'),
  ChromeSwitchOption('--auto-select-desktop-capture-source', '自动选择桌面捕获源。'),
  ChromeSwitchOption(
    '--auto-select-tab-capture-source-by-title',
    '按标题自动选择标签页捕获源。',
  ),
  ChromeSwitchOption(
    '--auto-select-window-capture-source-by-title',
    '按标题自动选择窗口捕获源。',
  ),
  ChromeSwitchOption('--disable-animations', '禁用 CSS/JS 动画。'),
  ChromeSwitchOption('--disable-background-networking', '禁用后台网络请求。'),
  ChromeSwitchOption('--disable-background-media-suspend', '后台不挂起媒体播放。'),
  ChromeSwitchOption('--disable-background-timer-throttling', '禁用后台定时器节流。'),
  ChromeSwitchOption('--disable-background-tasks', '禁用后台预加载任务。'),
  ChromeSwitchOption(
    '--disable-blink-features',
    '禁用 Blink 特性。',
    requiresValue: true,
    defaultValue: 'AutomationControlled',
    defaultEnabled: true,
  ),
  ChromeSwitchOption('--disable-component-update', '禁用组件自动更新。'),
  ChromeSwitchOption('--disable-crashpad-for-testing', '禁用 Crashpad 崩溃报告。'),
  ChromeSwitchOption('--disable-default-apps', '禁用默认扩展/应用安装。'),
  ChromeSwitchOption('--disable-extensions', '禁用所有扩展。'),
  ChromeSwitchOption(
    '--disable-features',
    '禁用 Chromium 特性。',
    requiresValue: true,
    defaultValue: 'LocalNetworkAccessChecks',
    defaultEnabled: true,
  ),
  ChromeSwitchOption('--disable-gpu', '禁用 GPU 硬件加速。'),
  ChromeSwitchOption('--disable-hang-monitor', '禁用挂起监控对话框。'),
  ChromeSwitchOption('--disable-infobars', '隐藏自动化测试提示条。', defaultEnabled: true),
  ChromeSwitchOption('--disable-password-manager', '禁用密码管理器弹窗。'),
  ChromeSwitchOption('--disable-popup-auto-hide', '禁止弹窗自动隐藏。'),
  ChromeSwitchOption('--disable-popup-auto-activation', '禁用弹窗自动激活。'),
  ChromeSwitchOption('--disable-popup-blocking', '禁用弹窗阻止。'),
  ChromeSwitchOption('--disable-renderer-accessibility', '关闭渲染器无障碍功能。'),
  ChromeSwitchOption('--disable-renderer-backgrounding', '防止渲染进程后台化。'),
  ChromeSwitchOption('--disable-save-password-bubble', '禁用保存密码提示。'),
  ChromeSwitchOption(
    '--disable-search-engine-choice-screen',
    '禁用搜索引擎选择屏幕。',
    defaultEnabled: true,
  ),
  ChromeSwitchOption('--disable-site-isolation', '禁用站点隔离。'),
  ChromeSwitchOption('--disable-smooth-scrolling', '禁用平滑滚动。'),
  ChromeSwitchOption('--disable-web-security', '禁用同源策略（仅测试）。'),
  ChromeSwitchOption(
    '--enable-automation-api',
    '启用自动化测试 API。',
    defaultEnabled: true,
  ),
  ChromeSwitchOption('--enable-automation', '启用自动化控制标识。'),
  ChromeSwitchOption('--enable-benchmarking', '启用性能基准测试。'),
  ChromeSwitchOption(
    '--enable-experimental-web-platform-features',
    '启用实验性 Web 平台功能。',
    defaultEnabled: true,
  ),
  ChromeSwitchOption('--enable-logging', '启用日志输出。'),
  ChromeSwitchOption(
    '--exclude-switches',
    '排除默认启动开关。',
    requiresValue: true,
    defaultValue: 'enable-automation',
    defaultEnabled: true,
  ),
  ChromeSwitchOption(
    '--force-device-scale-factor',
    '强制设备缩放因子。',
    requiresValue: true,
  ),
  ChromeSwitchOption('--ignore-certificate-errors', '忽略 SSL 证书错误。'),
  ChromeSwitchOption('--ignore-certificate-errors-spki-list', '忽略指定公钥哈希的证书错误。'),
  ChromeSwitchOption('--incognito', '隐身模式。'),
  ChromeSwitchOption('--keep-alive-for-test', '窗口关闭后保持进程运行。'),
  ChromeSwitchOption(
    '--loading-predictor-allow-local-request-for-testing',
    '允许本地地址预获取。',
  ),
  ChromeSwitchOption('--log-file', '日志输出到文件。', requiresValue: true),
  ChromeSwitchOption('--log-level', '设置日志级别。', requiresValue: true),
  ChromeSwitchOption('--no-proxy-server', '不使用代理服务器。'),
  ChromeSwitchOption('--no-default-browser-check', '禁用默认浏览器检查。'),
  ChromeSwitchOption('--no-first-run', '跳过首次运行向导。', defaultEnabled: true),
  ChromeSwitchOption('--no-sandbox', '禁用沙箱（仅可信环境）。', defaultEnabled: true),
  ChromeSwitchOption('--proxy-auto-detect', '自动检测代理。'),
  ChromeSwitchOption('--proxy-pac-url', '使用 PAC 脚本代理。', requiresValue: true),
  ChromeSwitchOption(
    '--proxy-server',
    '设置代理服务器。',
    requiresValue: true,
    defaultValue: 'http://127.0.0.1:8080',
  ),
  ChromeSwitchOption(
    '--remote-debugging-port',
    '远程调试端口。',
    requiresValue: true,
    defaultValue: '9222',
  ),
  ChromeSwitchOption('--save-page-as-mhtml', '默认保存为 MHTML。'),
  ChromeSwitchOption('--single-process', '单进程模式（仅调试）。'),
  ChromeSwitchOption('--start-fullscreen', '启动时全屏。'),
  ChromeSwitchOption('--start-maximized', '启动时最大化。'),
  ChromeSwitchOption(
    '--unsafely-treat-insecure-origin-as-secure',
    '将指定不安全来源视为安全。',
    requiresValue: true,
  ),
  ChromeSwitchOption('--use-fake-device-for-media-stream', '使用虚拟媒体设备。'),
  ChromeSwitchOption('--use-fake-ui-for-media-stream', '自动允许媒体权限。'),
  ChromeSwitchOption('--use-mobile-user-agent', '使用移动端 UA。'),
  ChromeSwitchOption(
    '--user-agent',
    '覆盖 User-Agent。',
    requiresValue: true,
    defaultValue: '',
  ),
  ChromeSwitchOption('--virtual-time-budget', '虚拟时间预算。', requiresValue: true),
];

const chromeDefaultEnabledFlags = <String>{
  '--no-sandbox',
  '--no-first-run',
  '--disable-search-engine-choice-screen',
  '--enable-experimental-web-platform-features',
  '--enable-automation-api',
  '--disable-blink-features',
  '--disable-features',
  '--exclude-switches',
  '--disable-infobars',
};
