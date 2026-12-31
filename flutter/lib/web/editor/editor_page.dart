import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:archive/archive.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart' show ValueListenable;
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:uuid/uuid.dart';

import 'api_client.dart';
import 'component_manager_dialog.dart';
import 'feature_library_dialog.dart';
import 'authoring_chat_panel.dart';
import 'canvas.dart';
import 'editor_ui_sync.dart';
import 'excel_sheet_field.dart';
import 'table_pdf_field_styles_field.dart';
import 'platform_bridge.dart';
import 'quick_create_task_dialog.dart';
import 'chrome_switches.dart';

import 'html_tag_list_field.dart';
import 'key_value_object_field.dart';
import 'playwright_key_field.dart';
import 'models.dart';
import 'node_mentions.dart';
import 'node_property_registry.dart';
import 'node_result_dialog.dart';
import 'object_properties_field.dart';
import 'param_field.dart';
import 'global_task_settings_dialog.dart';
import 'mcp_manager_dialog.dart';
import 'if_right_value_field.dart';
import 'inline_param_tree_editor.dart';
import 'reference_list_field.dart';
import 'reference_picker_dialog.dart';
import 'param_view.dart';
import 'webapi_manager_dialog.dart';
import 'nested_run_dialog.dart';
import 'subflow_params_field.dart';
import 'task_data_panel.dart';
import 'table_key_fields_param_field.dart';
import 'task_table_editor_dialog.dart';
import 'task_table_param_field.dart';
import 'task_export_dialog.dart';
import 'task_output_dialog.dart';
import 'task_resources_panel.dart';
import 'task_settings_dialog.dart';
import 'task_tables_dialog.dart';
import 'task_variable_name_field.dart';
import 'task_variables_dialog.dart';
import 'task_workspace_page.dart';
import 'ui_scale.dart';

String _fieldLabel(String name) {
  return const {
        'workflow': '目标流程',
        'variables': '流程参数',
        'items': '遍历数据',
        'rows': '数据行',
        'keyFields': '主键字段',
        'table': '数据表',
        'where': '过滤条件',
        'limit': '读取数量',
        'offset': '起始偏移',
        'fromCursor': '从游标读取',
        'moveCursor': '读取后移动游标',
        'continueOnError': '失败后继续',
        'concurrency': '并发数',
        'url': 'URL 地址',
        'waitUntil': '等待条件',
        'headless': '无头模式',
        'browser': '浏览器',
        'browserName': '浏览器类型',
        'userDataDir': '用户数据目录',
        'launchOptions': '启动参数',
        'channel': '浏览器通道',
        'executablePath': '可执行文件路径',
        'args': '启动参数列表',
        'proxy': '代理设置',
        'server': '代理服务器',
        'bypass': '绕过列表',
        'username': '用户名',
        'password': '密码',
        'contextOptions': '上下文参数',
        'viewport': '视口大小',
        'width': '宽度',
        'height': '高度',
        'locale': '语言区域',
        'userAgent': 'User-Agent',
        'storageState': '存储状态文件',
        'permissions': '权限列表',
        'serviceWorkers': 'Service Workers',
        'timeouts': '超时设置',
        'action': '操作超时',
        'navigation': '导航超时',
        'expect': '断言超时',
        'testIdAttribute': '测试 ID 属性',
        'outputDir': '输出目录',
        'saveVideo': '录制视频',
        'saveSession': '保存会话',
        'sharedBrowserContext': '共享浏览器上下文',
        'cdpEndpoint': 'CDP 端点',
        'cdpHeaders': 'CDP 请求头',
        'cdpTimeout': 'CDP 超时',
        'initScript': '初始化脚本',
        'imageResponses': '图片响应',
        'outputMode': '输出模式',
        'console': '控制台日志',
        'level': '日志级别',
        'secrets': '密钥',
        'allowUnrestrictedFileAccess': '允许无限制文件访问',
        'codegen': '代码生成',
        'selector': '选择器',
        'selectorType': '选择器类型',
        'state': '等待状态',
        'target': '目标选择器',
        'source': '拖拽源选择器',
        'filename': '文件名',
        'fileName': '文件名',
        'path': '文件路径',
        'query': '查询参数',
        'params': '查询参数',
        'headers': '请求头',
        'contentType': 'Content-Type',
        'contentTypeExtra': 'Content-Type 额外参数',
        'body': '请求体',
        'data': '请求体',
        'savePath': '保存目录',
        'saveDir': '保存目录',
        'followRedirects': '跟随重定向',
        'timeoutMs': '超时 (ms)',
        'timeoutSeconds': '超时（秒）',
        'temperature': '温度',
        'maxTokens': '最大输出 Token',
        'retries': '重试次数',
        'model': '模型选择',
        'system': '系统提示词',
        'outputSchema': '结构化输出结构',
        'prompt': '提示词',
        'method': '请求方法',
        'button': '鼠标按键',
        'submit': '填充后提交',
        'fullPage': '完整页面',
        'format': '格式',
        'printBackground': '打印背景',
        'allowedOrigins': '允许的源',
        'blockedOrigins': '拦截的源',
        'operation': '操作',
        'pageIndex': '页面序号',
        'key': '按键名称',
        'text': '输入文本',
        'values': '选项值',
        'files': '待上传文件',
        'delay': '输入间隔（毫秒）',
        'x': 'X 坐标',
        'y': 'Y 坐标',
        'deltaX': '水平滚动量',
        'deltaY': '垂直滚动量',
        'area': '存储类型',
        'outer': '包含外层 HTML',
        'name': '属性名',
        'script': '脚本',
        'mode': '处理模式',
        'promptText': '输入文本',
      }[name] ??
      name;
}

class DataMartenEditorApp extends StatelessWidget {
  const DataMartenEditorApp({super.key});

  @override
  Widget build(BuildContext context) {
    final params = Uri.base.queryParameters;
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: ThemeData.dark(useMaterial3: true),
      builder: (context, child) => ValueListenableBuilder<double?>(
        valueListenable: UiScaleController.instance,
        builder: (context, scaleOverride, _) => UiScaleHost(
          scaleOverride: scaleOverride,
          child: child ?? const SizedBox.shrink(),
        ),
      ),
      home: EditorPage(
        initialApi: params['api'],
        initialToken: params['token'],
        initialTaskId: params['task'],
        initialWorkflowId: params['workflow'],
      ),
    );
  }
}

class EditorPage extends StatefulWidget {
  const EditorPage({
    super.key,
    this.initialApi,
    this.initialToken,
    this.initialTaskId,
    this.initialWorkflowId,
  });

  final String? initialApi;
  final String? initialToken;
  final String? initialTaskId;
  final String? initialWorkflowId;

  @override
  State<EditorPage> createState() => _EditorPageState();
}

class _PendingConnection {
  const _PendingConnection(this.nodeId, this.slotId);

  final String nodeId;
  final String slotId;
}

class _NodePlacement {
  const _NodePlacement({
    required this.key,
    required this.typeKey,
    this.commandsBuilder,
  });

  final String key;
  final String typeKey;
  final List<Map<String, Object?>> Function(NodeReadModel node)?
  commandsBuilder;
}

class _ClipboardNode {
  const _ClipboardNode(this.node, this.position);

  final Map<String, Object?> node;
  final Offset position;
}

class _ClipboardConnection {
  const _ClipboardConnection({
    required this.sourceId,
    required this.sourceSlotId,
    required this.targetId,
    required this.targetSlotId,
  });

  final String sourceId;
  final String sourceSlotId;
  final String targetId;
  final String targetSlotId;
}

class _NodeClipboard {
  const _NodeClipboard(this.nodes, this.connections);

  final List<_ClipboardNode> nodes;
  final List<_ClipboardConnection> connections;
}

class _ImportCancelledException implements Exception {
  const _ImportCancelledException();
}

class _ImportProgressState {
  const _ImportProgressState({
    required this.stage,
    this.completed = 0,
    this.total = 0,
  });

  final String stage;
  final int completed;
  final int total;
}

class _EditHistoryEntry {
  const _EditHistoryEntry(this.label, this.commands);

  final String label;
  final List<dynamic> commands;
}

class _Hit {
  const _Hit.node(this.nodeId) : slotId = null, isOutput = false;

  const _Hit.slot(this.nodeId, this.slotId, this.isOutput);

  final String nodeId;
  final String? slotId;
  final bool isOutput;

  bool get isNode => slotId == null;
}

class _EditorPageState extends State<EditorPage> {
  final TextEditingController _apiController = TextEditingController(
    text: 'http://127.0.0.1:8768',
  );
  final TextEditingController _tokenController = TextEditingController();

  DataMartenApi? _api;
  final EditorPlatformBridge _platformBridge = EditorPlatformBridge.instance;
  bool _desktopBridge = false;
  bool _showTaskList = true;
  List<TaskSummary> _tasks = const [];
  List<PartitionSummary> _partitions = const [];
  String _taskQuery = '';
  String _taskPartitionFilter = 'default';
  TaskSummary? _task;
  WorkflowReadModel? _workflow;
  int _revision = 0;
  List<CapabilitySummary> _capabilities = const [];
  final Map<String, CapabilityDetail> _details = {};
  final Map<String, Offset> _positions = {};
  final List<_EditHistoryEntry> _undo = [];
  final List<_EditHistoryEntry> _redo = [];
  static const Uuid _uuid = Uuid();

  String? _selectedNodeId;
  final Set<String> _extraSelectedNodeIds = <String>{};
  Offset? _boxSelectStart;
  Offset? _boxSelectCurrent;
  bool _boxSelecting = false;
  int? _middlePanPointer;
  Offset? _middlePanStart;
  Offset? _middlePanOrigin;
  String? _selectedConnectionId;
  String? _hoveredConnectionId;
  bool _showNodePanel = false;
  String _nodeQuery = '';
  final TextEditingController _nodeSearchController = TextEditingController();
  final FocusNode _editorFocus = FocusNode();
  final Set<String> _expandedNodeCategories = <String>{};
  final Set<String> _expandedNodeSubcategories = <String>{};
  bool _showPropertyPanel = false;
  bool _showResourcesPanel = false;
  bool _showDataPanel = false;
  bool _showWorkflowPanel = false;
  bool _showAuthoringChat = false;
  final Map<String, String> _authoringSessions = <String, String>{};
  final AuthoringChatComposerController _authoringChatComposer =
      AuthoringChatComposerController();
  final Set<String> _planHighlightNodeIds = <String>{};
  final Set<String> _planHighlightConnectionIds = <String>{};
  int _resourceTab = 0;
  _PendingConnection? _pending;
  Offset? _pendingCursor;
  _NodePlacement? _placing;
  String? get _placingNodeType => _placing?.typeKey;
  bool _busy = false;
  String? _connectionError;

  RunRecordModel? _run;
  final EditorUiSync _uiSync = EditorUiSync();
  final Map<String, bool> _paramExpansion = <String, bool>{};
  final Map<String, String> _subflowOutputSync = <String, String>{};
  final ParamEditorRegistry _paramEditors = ParamEditorRegistry();
  final NodePropertyRegistry _nodeProperties = NodePropertyRegistry();
  final GlobalKey _canvasKey = GlobalKey();
  int _eventSeq = 0;
  bool _eventLoopRunning = false;
  bool _workflowReloading = false;
  String? _runningNodeId;
  _NodeClipboard? _nodeClipboard;
  int _pasteCount = 0;
  bool _historicalRun = false;
  bool _pollingTasks = false;
  bool _pollingRun = false;
  Timer? _runRefreshDebounce;
  bool _runBusy = false;
  bool _pausePending = false;
  List<ModelOptionModel> _modelOptions = const [];
  bool _modelOptionsLoaded = false;
  bool _modelOptionsLoading = false;
  WebApiDocumentModel _webApiDocument = const WebApiDocumentModel();
  bool _webApiLoaded = false;
  bool _webApiLoading = false;
  McpDocumentModel _mcpDocument = const McpDocumentModel();
  bool _mcpLoaded = false;
  bool _mcpLoading = false;

  Offset _pan = const Offset(40, 40);
  double _scale = 0.9;
  Size _canvasSize = const Size(1000, 700);

  String? _dragNodeId;
  String? _resizeNodeId;
  Offset? _resizeStartFocal;
  Size? _resizeStartSize;
  final Map<String, Size> _commentSizeOverrides = <String, Size>{};
  final Map<String, ({String? runId, int? runValue, int value})>
  _counterDisplayOverrides = {};
  Offset _gestureStartFocal = Offset.zero;
  Offset _gestureStartPan = Offset.zero;
  Map<String, Offset> _gestureStartPositions = const {};

  @override
  void initState() {
    super.initState();
    BrowserContextMenu.disableContextMenu();
    unawaited(_initPlatformBridge());
    _editorFocus.addListener(_handleEditorFocusChanged);
    _paramEditors
      ..register('json', _buildJsonEditor)
      ..register('model', _buildModelEditor)
      ..register('table', _buildTableEditor)
      ..register('textarea', _buildTextareaEditor)
      ..register('key-fields', _buildKeyFieldsEditor)
      ..register('table-rows', _buildTableRowsEditor)
      ..register('table-conditions', _buildTableConditionsEditor)
      ..register('webapi-method', _buildWebApiMethodEditor)
      ..register('object-properties', _buildObjectPropertiesEditor)
      ..register('reference-list', _buildReferenceListEditor)
      ..register('mcp-server', _buildMcpServerEditor)
      ..register('mcp-tool', _buildMcpToolEditor)
      ..register('counter-ref', _buildCounterRefEditor)
      ..register('task-var-name', _buildTaskVarNameEditor)
      ..register('html-tag-list', _buildHtmlTagListEditor)
      ..register('playwright-key', _buildPlaywrightKeyEditor)
      ..register('table-pdf-field-styles', _buildTablePdfFieldStylesEditor)
      ..register('json-any', _buildJsonAnyEditor);
    _nodeProperties
      ..register(
        'office.excel_read',
        NodePropertyOverride(input: _buildExcelReadInput),
      )
      ..register(
        'flow.start',
        NodePropertyOverride(input: _buildStartInputHint, hideOutput: true),
      )
      ..register(
        'flow.if',
        NodePropertyOverride(input: _buildIfConditionSection),
      )
      ..register(
        'workflow.run',
        NodePropertyOverride(
          beforeInput: _buildSubflowParamsSection,
          output: _buildReadOnlyOutputParams,
        ),
      )
      ..register(
        'browser.playwright.open',
        NodePropertyOverride(beforeInput: _buildPlaywrightOpenSection),
      )
      ..register(
        'browser.playwright.network',
        NodePropertyOverride(beforeInput: _buildPlaywrightNetworkNote),
      )
      ..register(
        'api.method',
        NodePropertyOverride(
          input: _buildWebApiNodeInput,
          output: _buildWebApiNodeOutput,
        ),
      )
      ..register(
        'flow.comment',
        NodePropertyOverride(input: _buildCommentEditor, hideOutput: true),
      )
      ..register(
        'flow.counter',
        NodePropertyOverride(input: _buildCounterProperties, hideOutput: true),
      )
      ..register('flow.exception', const NodePropertyOverride(hideOutput: true))
      ..register(
        'flow.output',
        NodePropertyOverride(
          input: _buildFlowOutputProperties,
          hideOutput: true,
        ),
      )
      ..register(
        'flow.return',
        NodePropertyOverride(
          input: _buildFlowOutputProperties,
          hideOutput: true,
        ),
      )
      ..register('flow.wait', const NodePropertyOverride(hideOutput: true))
      ..register(
        'data.var',
        NodePropertyOverride(
          input: _buildTaskVarProperties,
          output: _buildReadOnlyOutputParams,
        ),
      )
      ..register(
        'text.regex',
        NodePropertyOverride(output: _buildReadOnlyOutputParams),
      )
      ..register(
        'html.clean',
        NodePropertyOverride(output: _buildReadOnlyOutputParams),
      );
    const dynamicOutputTypes = const <String>{
      'http.request',
      'browser.playwright.request',
      'data.object_make',
      'data.object_merge',
      'data.object_destruct',
      'data.construct',
      'data.json_parse',
      'script.run',
    };
    for (final typeKey in dynamicOutputTypes) {
      _nodeProperties.register(
        typeKey,
        NodePropertyOverride(output: _buildEditableOutputParams),
      );
    }
    _nodeProperties.register(
      'script.run',
      NodePropertyOverride(output: _buildScriptRunOutputParams),
    );
    final api = widget.initialApi;
    final token = widget.initialToken;
    if (api != null && api.isNotEmpty && token != null && token.isNotEmpty) {
      _apiController.text = api;
      _tokenController.text = token;
      _api = DataMartenApi(baseUrl: api, token: token);
      WidgetsBinding.instance.addPostFrameCallback((_) => _boot());
    } else {
      WidgetsBinding.instance.addPostFrameCallback((_) => _tryBootstrap());
    }
  }

  Future<void> _tryBootstrap() async {
    Object? lastError;
    for (var attempt = 0; attempt < 12; attempt += 1) {
      if (!mounted) return;
      try {
        final response = await http
            .get(Uri.parse('http://127.0.0.1:8767/bootstrap'))
            .timeout(const Duration(seconds: 2));
        if (response.statusCode == 200) {
          final decoded = jsonDecode(response.body);
          if (decoded is Map && decoded['ok'] == true) {
            final api = decoded['apiUrl']?.toString() ?? '';
            final token = decoded['token']?.toString() ?? '';
            if (api.isNotEmpty && token.isNotEmpty && mounted) {
              _apiController.text = api;
              _tokenController.text = token;
              setState(() {
                _api = DataMartenApi(baseUrl: api, token: token);
                _busy = true;
              });
              await _boot();
              if (mounted && _connectionError == null) return;
            }
          }
        }
      } catch (error) {
        lastError = error;
        // Harness may still be starting; retry below.
      }
      await Future<void>.delayed(const Duration(milliseconds: 500));
    }
    if (mounted && _api == null) {
      setState(
        () => _connectionError =
            '未能自动连接本地 DataMarten Runtime，请确认 Harness 已启动。'
            '${lastError == null ? '' : '\n$lastError'}',
      );
    }
  }

  void _handleEditorFocusChanged() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    BrowserContextMenu.enableContextMenu();
    _runRefreshDebounce?.cancel();
    _uiSync.dispose();
    _apiController.dispose();
    _tokenController.dispose();
    _nodeSearchController.dispose();
    _editorFocus.removeListener(_handleEditorFocusChanged);
    _editorFocus.dispose();
    super.dispose();
  }

  Set<String> get _selectedNodeIds => {
    if (_selectedNodeId != null) _selectedNodeId!,
    ..._extraSelectedNodeIds,
  };

  NodeReadModel? get _selectedNode {
    final id = _selectedNodeId;
    final workflow = _workflow;
    if (id == null || workflow == null) return null;
    return workflow.node(id);
  }

  Future<void> _boot() async {
    final api = _api;
    if (api == null) return;
    setState(() {
      _busy = true;
      _connectionError = null;
    });
    _startEventStream(api);
    try {
      _tasks = await api.listTasks();
      _partitions = await api.listPartitions();
      var savedPartition = _taskPartitionFilter;
      try {
        savedPartition = await api.getActivePartitionId();
      } catch (_) {
        // Fall back to the current in-memory selection.
      }
      _taskPartitionFilter = _partitions.any(
        (partition) => partition.id == savedPartition,
      )
          ? savedPartition
          : 'default';
      _capabilities = await api.listCapabilities();
      final initialTaskId = widget.initialTaskId;
      if (initialTaskId != null && initialTaskId.isNotEmpty) {
        final task = _tasks
            .where((item) => item.id == initialTaskId)
            .firstOrNull;
        if (task != null && mounted) {
          setState(() => _showTaskList = false);
          await _selectTask(task, workflowId: widget.initialWorkflowId);
        }
      }
    } on ApiException catch (error) {
      _connectionError = error.message;
      _api = null;
    } catch (error) {
      _connectionError = error.toString();
      _api = null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _refreshCapabilities() async {
    final api = _api;
    if (api == null) return;
    try {
      final capabilities = await api.listCapabilities();
      if (!mounted) return;
      final workflow = _workflow;
      setState(() {
        _capabilities = capabilities;
        _details.removeWhere((key, value) => key.startsWith('component.'));
      });
      if (workflow != null) {
        await _ensureDetails(workflow);
      }
    } catch (_) {
      // Capability refresh is best-effort; the event stream will retry on
      // subsequent changes.
    }
  }

  Future<void> _startEventStream(DataMartenApi api) async {
    if (_eventLoopRunning) return;
    _eventLoopRunning = true;
    while (mounted && identical(_api, api)) {
      try {
        await for (final event in api.events(after: _eventSeq)) {
          _eventSeq = event.seq;
          _handleDomainEvent(event);
        }
      } catch (_) {
        // Reconnect with the last sequence number.
      }
      if (!mounted || !identical(_api, api)) break;
      if (_eventSeq > 0) await _resyncEventState();
      await Future<void>.delayed(const Duration(seconds: 2));
    }
    _eventLoopRunning = false;
  }

  Future<void> _resyncEventState() async {
    await _refreshTasks();
    if (_showTaskList) return;
    await _refreshCurrentTask();
    await _pollRun();
  }

  void _handleDomainEvent(DomainEventModel event) {
    final task = _task;
    final workflow = _workflow;
    if (event.type == 'component.changed') {
      unawaited(_refreshCapabilities());
      return;
    }
    if (event.type.startsWith('table.')) {
      if (task == null || event.taskId == null || event.taskId == task.id) {
        _uiSync.dataChanged();
      }
      return;
    }
    if (event.type.startsWith('run.')) {
      _applyRunEventToTaskList(event);
      _applyRunEventToEditor(event);
      return;
    }
    if (event.type.startsWith('workflow.')) {
      if (task != null && (event.taskId == null || event.taskId == task.id)) {
        if (workflow != null && event.workflowId == workflow.workflowId) {
          if (event.payload['originClientId'] == _api?.clientId) {
            return;
          }
          final revision = event.payload['revision'];
          if (event.type == 'workflow.updated' &&
              revision is num &&
              revision.toInt() <= _revision) {
            return;
          }
          if (event.type == 'workflow.deleted') {
            unawaited(_refreshTasks());
            return;
          }
          if (!_workflowReloading) {
            _workflowReloading = true;
            unawaited(
              _reloadWorkflow().whenComplete(() {
                _workflowReloading = false;
              }),
            );
          }
        } else {
          unawaited(_refreshTasks());
        }
      }
      return;
    }
    if (event.type.startsWith('task.') || event.type == 'variables.changed') {
      if (task != null && (event.taskId == null || event.taskId == task.id)) {
        unawaited(_refreshTasks());
        unawaited(_refreshCurrentTask());
      }
    }
  }

  void _applyRunEventToTaskList(DomainEventModel event) {
    final taskId = event.taskId;
    final runId = event.payload['runId']?.toString();
    final status = event.payload['status']?.toString();
    if (taskId == null || runId == null) return;
    final index = _tasks.indexWhere((task) => task.id == taskId);
    if (index < 0) {
      unawaited(_refreshTasks());
      return;
    }
    final task = _tasks[index];
    TaskSummary? updated;
    if (event.type == 'run.started') {
      updated = task.copyWith(
        lastRunStatus: 'running',
        lastRunId: runId,
        lastRunAt: event.payload['startedAt']?.toString(),
        lastRunWorkflowName: event.payload['workflowName']?.toString(),
        clearRunNode: runId != task.lastRunId,
      );
    } else if (event.type == 'run.node.changed' && status != null) {
      final parentRunId = event.payload['parentRunId']?.toString();
      final rootRunId =
          event.payload['rootRunId']?.toString() ?? parentRunId ?? runId;
      if (parentRunId != null && task.lastRunId != rootRunId) {
        return;
      }
      final rawLastNode = event.payload['lastNode'];
      final lastNode = rawLastNode is Map
          ? TaskLastNodeModel.fromJson(Map<String, dynamic>.from(rawLastNode))
          : null;
      final contextStatus = event.payload['contextStatus']?.toString();
      updated = task.copyWith(
        lastRunStatus: contextStatus ?? task.lastRunStatus,
        lastRunId: rootRunId,
        lastRunWorkflowName:
            lastNode?.workflowName ?? event.payload['workflowName']?.toString(),
        lastRunNodeId: lastNode?.nodeId ?? event.payload['nodeId']?.toString(),
        lastRunNodeName:
            lastNode?.nodeName ?? event.payload['nodeName']?.toString(),
        lastRunPath: lastNode?.displayPath ?? _runEventPath(event.payload),
        lastNode: lastNode,
      );
    } else if (event.type == 'run.finished' && status != null) {
      updated = task.copyWith(lastRunStatus: status, lastRunId: runId);
    }
    if (updated == null) return;
    setState(() {
      _tasks[index] = updated!;
      if (_task?.id == taskId) _task = updated;
    });
  }

  String? _runEventPath(Map<String, dynamic> payload) {
    final path = payload['path'];
    if (path is List) {
      final segments = path
          .map((segment) => segment.toString())
          .where((segment) => segment.isNotEmpty)
          .toList();
      if (segments.isNotEmpty) return segments.join(' / ');
    }
    final workflow = payload['workflowName']?.toString();
    final node = payload['nodeName']?.toString();
    if (node == null || node.isEmpty) return null;
    return workflow == null || workflow.isEmpty ? node : '$workflow / $node';
  }

  void _applyRunEventToEditor(DomainEventModel event) {
    final workflow = _workflow;
    if (workflow == null || event.workflowId != workflow.workflowId) return;
    if (_historicalRun) return;
    final runId = event.payload['runId']?.toString();
    if (runId == null) return;
    final current = _run;
    if (current == null) {
      if (event.type == 'run.started') unawaited(_loadLatestRun());
      return;
    }
    if (current.runId != runId) return;
    final status = event.payload['status']?.toString();
    if (event.type == 'run.started') {
      setState(() {
        _run = current.copyWith(
          status: 'running',
          clearFinishedAt: true,
          clearError: true,
          clearPausedNode: true,
          clearFailedNode: true,
        );
        _runningNodeId = null;
        _pausePending = false;
      });
      return;
    }
    if (event.type == 'run.node.changed') {
      final nodeId = event.payload['nodeId']?.toString();
      if (nodeId == null || status == null) return;
      final state = NodeRunStateModel(
        nodeId: nodeId,
        status: status,
        startedAt: event.payload['startedAt']?.toString(),
        finishedAt: event.payload['finishedAt']?.toString(),
        error: event.payload['error']?.toString(),
      );
      setState(() {
        // A node transition updates only that node. Workflow lifecycle fields
        // are owned by run.started/run.finished and must not be changed here.
        _run = current.copyWith(
          nodeStates: <String, NodeRunStateModel>{
            ...current.nodeStates,
            nodeId: state,
          },
        );
        _runningNodeId = status == 'running' ? nodeId : null;
      });
      if (status == 'completed' || status == 'failed') {
        _scheduleRunRefresh();
      }
      return;
    }
    if (event.type == 'run.finished' && status != null) {
      setState(() {
        _run = current.copyWith(
          status: status,
          finishedAt: event.payload['finishedAt']?.toString(),
          error: event.payload['error']?.toString(),
          pausedNodeId: event.payload['pausedNodeId']?.toString(),
          failedNodeId: event.payload['failedNodeId']?.toString(),
          clearError: event.payload['error'] == null,
          clearPausedNode: event.payload['pausedNodeId'] == null,
          clearFailedNode: event.payload['failedNodeId'] == null,
        );
        _runningNodeId = null;
        _pausePending = false;
      });
      _scheduleRunRefresh();
    }
  }

  Future<void> _refreshCurrentTask() async {
    final api = _api;
    final task = _task;
    if (api == null || task == null) return;
    try {
      final updated = await api.getTask(task.id);
      if (mounted && _task?.id == updated.id) {
        setState(() => _task = updated);
      }
    } catch (_) {
      // Keep the current view; the next refresh can recover.
    }
  }

  Future<void> _selectTask(
    TaskSummary task, {
    bool resetBusy = true,
    String? workflowId,
  }) async {
    final requestedWorkflow = workflowId;
    final workflowIdExists =
        requestedWorkflow != null &&
        task.workflows.any((item) => item.id == requestedWorkflow);
    final targetWorkflowId = workflowIdExists
        ? requestedWorkflow
        : task.activeWorkflowId ??
              (task.workflows.isNotEmpty ? task.workflows.first.id : null);
    if (targetWorkflowId == null) return;
    if (resetBusy) setState(() => _busy = true);
    try {
      final workflow = await _api!.getWorkflow(task.id, targetWorkflowId);
      if (!mounted) return;
      setState(() {
        _task = task;
        _workflow = workflow;
        _revision = workflow.revision;
        _selectedNodeId = null;
        _selectedConnectionId = null;
        _pending = null;
        _placing = null;
        _undo.clear();
        _redo.clear();
        _positions.clear();
        _run = null;
        _pausePending = false;
        _ensurePositions(workflow);
      });
      _scheduleCenterWorkflow(workflow);
      await _ensureDetails(workflow);
      await _loadLatestRun();
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (resetBusy && mounted) setState(() => _busy = false);
    }
  }

  Future<void> _openTask(TaskSummary task) async {
    setState(() => _showTaskList = false);
    await _selectTask(task);
  }

  Future<void> _backToTasks() async {
    setState(() {
      _showTaskList = true;
      _selectedNodeId = null;
      _selectedConnectionId = null;
      _pending = null;
      _placing = null;
      _run = null;
      _pausePending = false;
    });
    await _refreshTasks();
  }

  Future<void> _deleteTask(TaskSummary task) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除任务'),
        content: Text('确定删除任务「${task.name}」？此操作不可撤销。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() => _busy = true);
    try {
      await _api!.deleteTask(task.id);
      await _refreshTasks();
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _showTaskTables(TaskSummary task) async {
    final api = _api;
    if (api == null) return;
    await showDialog<void>(
      context: context,
      builder: (context) => TaskTablesDialog(api: api, task: task),
    );
  }

  Future<void> _openDataDirectory() async {
    final api = _api;
    if (api == null) return;
    try {
      await api.openDataDirectory();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    }
  }

  Future<void> _initPlatformBridge() async {
    final available = await _platformBridge.ensureInitialized();
    if (mounted && available != _desktopBridge) {
      setState(() => _desktopBridge = available);
    }
  }

  Future<String?> _pickDirectory(String? initialPath) async {
    try {
      if (!await _platformBridge.ensureInitialized()) return null;
      return await _platformBridge.pickDirectory(initialPath: initialPath);
    } catch (error) {
      _showError(error.toString());
      return null;
    }
  }

  Future<String?> _pickFile(
    String? initialPath, [
    List<String>? extensions,
  ]) async {
    final api = _api;
    if (api == null || !mounted) return null;
    // Local mode: native desktop bridge first, then the local runtime's
    // native dialog endpoint. Browser upload fallback is only used on
    // platforms where the runtime cannot open a local file dialog.
    try {
      if (await _platformBridge.ensureInitialized()) {
        return await _platformBridge.pickFile(
          initialPath: initialPath,
          extensions: extensions,
        );
      }
    } on Object catch (error) {
      _showError(error.toString());
      return null;
    }
    try {
      return await api.pickFile(initialPath, extensions);
    } on ApiException catch (error) {
      if (error.code != 'file-picker-unsupported') {
        _showError(error.message);
        return null;
      }
    } on Object catch (error) {
      _showError(error.toString());
      return null;
    }
    FilePickerResult? picked;
    try {
      picked = await FilePicker.platform.pickFiles(
        withData: true,
        type: extensions != null && extensions.isNotEmpty
            ? FileType.custom
            : FileType.any,
        allowedExtensions: extensions != null && extensions.isNotEmpty
            ? extensions
            : null,
      );
    } catch (error) {
      _showError(error.toString());
      return null;
    }
    if (picked == null || picked.files.isEmpty) return null;
    final file = picked.files.single;
    final bytes = file.bytes;
    if (bytes == null) {
      _showError('无法读取所选文件内容');
      return null;
    }
    try {
      return await api.uploadTempFile(file.name, bytes);
    } on ApiException catch (error) {
      _showError(error.message);
      return null;
    } catch (error) {
      _showError(error.toString());
      return null;
    }
  }

  Future<List<String>> _pickFiles([List<String>? extensions]) async {
    final api = _api;
    if (api == null || !mounted) return const [];
    // Local mode: native desktop bridge first, then the local runtime's
    // native dialog endpoint.
    try {
      if (await _platformBridge.ensureInitialized()) {
        return await _platformBridge.pickFiles(extensions: extensions);
      }
    } on Object catch (error) {
      _showError(error.toString());
      return const [];
    }
    try {
      return await api.pickFiles(null, extensions);
    } on ApiException catch (error) {
      if (error.code != 'file-picker-unsupported') {
        _showError(error.message);
        return const [];
      }
    } on Object catch (error) {
      _showError(error.toString());
      return const [];
    }
    FilePickerResult? picked;
    try {
      picked = await FilePicker.platform.pickFiles(
        allowMultiple: true,
        withData: true,
        type: extensions != null && extensions.isNotEmpty
            ? FileType.custom
            : FileType.any,
        allowedExtensions: extensions != null && extensions.isNotEmpty
            ? extensions
            : null,
      );
    } catch (error) {
      _showError(error.toString());
      return const [];
    }
    if (picked == null) return const [];
    final paths = <String>[];
    for (final file in picked.files) {
      final bytes = file.bytes;
      if (bytes == null) continue;
      try {
        paths.add(await api.uploadTempFile(file.name, bytes));
      } on ApiException catch (error) {
        _showError(error.message);
      } catch (error) {
        _showError(error.toString());
      }
    }
    return paths;
  }

  Future<void> _showTaskVariables(TaskSummary task) async {
    final api = _api;
    if (api == null) return;
    final saved = await showDialog<bool>(
      context: context,
      builder: (context) => TaskVariablesDialog(api: api, task: task),
    );
    if (saved == true && mounted) await _refreshTasks();
  }

  Future<void> _openTableManager() async {
    final api = _api;
    final task = _task;
    if (api == null || task == null) return;
    await showDialog<void>(
      context: context,
      builder: (context) => TaskTableEditorDialog(api: api, task: task),
    );
    if (_showDataPanel && mounted) setState(() {});
  }

  Future<void> _showWebApiManager() async {
    final api = _api;
    if (api == null) return;
    await showDialog<void>(
      context: context,
      builder: (context) => WebApiManagerDialog(api: api),
    );
    if (!mounted) return;
    setState(() => _webApiLoaded = false);
    await _ensureWebApiMethods();
  }

  Future<void> _showMcpManager() async {
    final api = _api;
    if (api == null) return;
    await showDialog<void>(
      context: context,
      builder: (context) => McpManagerDialog(api: api),
    );
    if (!mounted) return;
    setState(() => _mcpLoaded = false);
    await _ensureMcpDocument();
  }

  Future<void> _showComponentManager() async {
    final api = _api;
    if (api == null) return;
    await showDialog<void>(
      context: context,
      builder: (context) => ComponentManagerDialog(
        api: api,
        onChanged: () => unawaited(_refreshCapabilities()),
      ),
    );
    if (!mounted) return;
    await _refreshCapabilities();
  }

  Future<void> _showFeatureLibrary() async {
    final api = _api;
    if (api == null) return;
    await showDialog<void>(
      context: context,
      builder: (context) => FeatureLibraryDialog(api: api),
    );
  }

  Future<void> _showGlobalTaskSettings() async {
    final api = _api;
    if (api == null) return;
    try {
      final settings = await api.getGlobalTaskSettings();
      if (!mounted) return;
      await showDialog<bool>(
        context: context,
        builder: (context) =>
            GlobalTaskSettingsDialog(api: api, initial: settings),
      );
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    }
  }

  Future<void> _setBrowserSettings({
    bool? showBrowserWindow,
    bool? isolatedBrowser,
  }) async {
    final api = _api;
    final task = _task;
    if (api == null || task == null) return;
    try {
      final updated = await api.updateBrowserSettings(
        task.id,
        showBrowserWindow: showBrowserWindow ?? task.showBrowserWindow,
        isolatedBrowser: isolatedBrowser ?? task.isolatedBrowser,
      );
      if (!mounted) return;
      setState(() => _task = updated);
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    }
  }

  Object? _paramTreeValue(ParamReadModel param) {
    if (param.children.isEmpty) return param.value ?? param.defaultValue;
    return {
      for (final child in param.children) child.name: _paramTreeValue(child),
    };
  }

  Future<void> _showPlaywrightConfigPreview(NodeReadModel node) async {
    final task = _task;
    if (task == null) return;
    final browser = node.input.child('browser');
    final config = <String, Object?>{
      'url': node.input.child('url')?.value,
      'waitUntil': node.input.child('waitUntil')?.value,
      'showBrowserWindow': task.showBrowserWindow,
      'isolatedBrowser': task.isolatedBrowser,
      'headless': !task.showBrowserWindow,
      'userDataDir': task.isolatedBrowser
          ? '~/.datamarten/pwprofiles/${task.id}'
          : browser?.child('userDataDir')?.value,
      if (browser != null) 'browser': _paramTreeValue(browser),
      if (node.input.child('contextOptions') != null)
        'contextOptions': _paramTreeValue(node.input.child('contextOptions')!),
      if (node.input.child('timeouts') != null)
        'timeouts': _paramTreeValue(node.input.child('timeouts')!),
      if (node.input.child('outputDir') != null)
        'outputDir': node.input.child('outputDir')?.value,
      if (node.input.child('initScript') != null)
        'initScript': node.input.child('initScript')?.value,
    };
    final json = const JsonEncoder.withIndent('  ').convert(config);
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Playwright 配置预览'),
        content: SizedBox(
          width: 680,
          height: 520,
          child: SingleChildScrollView(
            child: SelectableText(
              json,
              style: const TextStyle(
                fontSize: 11,
                fontFamily: 'monospace',
                color: Colors.white70,
              ),
            ),
          ),
        ),
        actions: [
          TextButton.icon(
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: json));
            },
            icon: const Icon(Icons.copy, size: 16),
            label: const Text('复制'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('关闭'),
          ),
        ],
      ),
    );
  }

  Future<void> _runTask(TaskSummary task) async {
    final api = _api;
    final workflowId = task.workflows.isNotEmpty
        ? task.workflows.first.id
        : null;
    if (api == null || workflowId == null || _busy) return;
    setState(() => _busy = true);
    try {
      await api.startRun(task.id, workflowId, trigger: 'task-card');
      await _refreshTasks();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pauseTask(TaskSummary task) async {
    final api = _api;
    final runId = task.lastRunId;
    if (api == null || runId == null || _busy) return;
    setState(() => _busy = true);
    try {
      await api.pauseRun(runId);
      await _refreshTasks();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _resumeTask(TaskSummary task) async {
    final api = _api;
    final runId = task.lastRunId;
    if (api == null || runId == null || _busy) return;
    setState(() => _busy = true);
    try {
      await api.resumeRun(runId);
      await _refreshTasks();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _stopTask(TaskSummary task) async {
    final api = _api;
    final runId = task.lastRunId;
    if (api == null || runId == null || _busy) return;
    setState(() => _busy = true);
    try {
      await api.cancelRun(runId);
      await _refreshTasks();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _showTaskOutput(TaskSummary task) async {
    final api = _api;
    if (api == null) return;
    await showDialog<void>(
      context: context,
      builder: (context) => TaskOutputDialog(api: api, task: task),
    );
  }

  Future<void> _showTaskSettings(TaskSummary task) async {
    final api = _api;
    if (api == null) return;
    var changed = false;
    final updated = await showDialog<TaskSummary>(
      context: context,
      builder: (context) => TaskSettingsDialog(
        api: api,
        task: task,
        capabilities: _capabilities,
        onRepairNode: (nodeId) => _selectRepairNode(task, nodeId),
        onChanged: (next) {
          changed = true;
          setState(() {
            _tasks = [
              for (final item in _tasks)
                if (item.id == next.id) next else item,
            ];
          });
        },
      ),
    );
    if (updated != null) {
      changed = true;
      await _refreshTasks();
    }
    if (changed && mounted && _task?.id == task.id && _workflow != null) {
      await _reloadWorkflow();
    }
  }

  Future<void> _showTaskExport(TaskSummary task) async {
    final api = _api;
    if (api == null) return;
    await showDialog<void>(
      context: context,
      builder: (context) => TaskExportDialog(api: api, task: task),
    );
  }

  Future<void> _selectRepairNode(TaskSummary task, String nodeId) async {
    if (_task?.id != task.id || _showTaskList) {
      await _openTask(task);
    } else {
      await _reloadWorkflow();
    }
    if (!mounted) return;
    setState(() {
      _selectedNodeId = nodeId;
      _selectedConnectionId = null;
      _showPropertyPanel = true;
      _showNodePanel = false;
    });
  }

  Future<void> _reorderTasks(List<TaskSummary> reordered) async {
    final api = _api;
    if (api == null || _busy) return;
    if (reordered.length != _tasks.length) return;
    setState(() => _tasks = List<TaskSummary>.from(reordered));
    try {
      final updated = await api.reorderTasks(
        reordered.map((item) => item.id).toList(),
      );
      if (!mounted) return;
      setState(() => _tasks = updated);
    } on ApiException catch (error) {
      _showError(error.message);
      await _refreshTasks();
    } catch (error) {
      _showError(error.toString());
      await _refreshTasks();
    }
  }

  Future<void> _duplicateTask(TaskSummary task) async {
    final name = await _promptText('复制任务', '新任务名称', initial: '${task.name} 副本');
    if (name == null || name.trim().isEmpty) return;
    setState(() => _busy = true);
    try {
      await _api!.duplicateTask(task.id, name: name.trim());
      await _refreshTasks();
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _refreshPartitions() async {
    final api = _api;
    if (api == null) return;
    try {
      final partitions = await api.listPartitions();
      if (!mounted) return;
      final current = _taskPartitionFilter;
      final next = partitions.any((partition) => partition.id == current)
          ? current
          : partitions.any((partition) => partition.id == 'default')
              ? 'default'
              : partitions.isEmpty
                  ? 'default'
                  : partitions.first.id;
      setState(() {
        _partitions = partitions;
        _taskPartitionFilter = next;
      });
      if (next != current) unawaited(_rememberActivePartition(next));
    } catch (_) {
      // Keep the current partition list.
    }
  }

  void _handlePartitionChanged(String partitionId) {
    _taskPartitionFilter = partitionId;
    unawaited(_rememberActivePartition(partitionId));
  }

  String get _activeTaskPartitionId {
    if (_partitions.any((partition) => partition.id == _taskPartitionFilter)) {
      return _taskPartitionFilter;
    }
    if (_partitions.isEmpty ||
        _partitions.any((partition) => partition.id == 'default')) {
      return 'default';
    }
    return _partitions.first.id;
  }

  Future<void> _rememberActivePartition(String partitionId) async {
    final api = _api;
    if (api == null) return;
    try {
      await api.setActivePartitionId(partitionId);
    } catch (_) {
      // Losing the remembered partition must not block task management.
    }
  }

  Future<void> _moveTask(TaskSummary task, String? partitionId) async {
    setState(() => _busy = true);
    try {
      await _api!.moveTask(task.id, partitionId: partitionId);
      await _refreshTasks();
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _createPartition(String name, String? description) async {
    setState(() => _busy = true);
    try {
      await _api!.createPartition(name, description: description);
      await _refreshPartitions();
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _updatePartition(
    String partitionId,
    String name,
    String? description,
  ) async {
    setState(() => _busy = true);
    try {
      await _api!.updatePartition(
        partitionId,
        name: name,
        description: description,
      );
      await _refreshPartitions();
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _deletePartition(String partitionId) async {
    setState(() => _busy = true);
    try {
      await _api!.deletePartition(partitionId);
      await _refreshPartitions();
      await _refreshTasks();
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _switchWorkflow(String workflowId) async {
    final task = _task;
    if (task == null || _busy) return;
    setState(() => _busy = true);
    try {
      final workflow = await _api!.getWorkflow(task.id, workflowId);
      final updatedTask = await _api!.setActiveWorkflow(task.id, workflowId);
      if (!mounted) return;
      setState(() {
        _task = updatedTask;
        _workflow = workflow;
        _revision = workflow.revision;
        _selectedNodeId = null;
        _selectedConnectionId = null;
        _pending = null;
        _placing = null;
        _undo.clear();
        _redo.clear();
        _positions.clear();
        _run = null;
        _pausePending = false;
        _ensurePositions(workflow);
      });
      _scheduleCenterWorkflow(workflow);
      await _ensureDetails(workflow);
      await _loadLatestRun();
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _reorderWorkflows(int oldIndex, int newIndex) async {
    final task = _task;
    final api = _api;
    if (task == null || api == null || _busy) return;
    if (oldIndex == newIndex) return;
    final workflows = List<WorkflowSummary>.from(task.workflows);
    final moved = workflows.removeAt(oldIndex);
    workflows.insert(newIndex, moved);
    setState(() {
      task.workflows
        ..clear()
        ..addAll(workflows);
    });
    setState(() => _busy = true);
    try {
      final updated = await api.reorderWorkflows(
        task.id,
        workflows.map((workflow) => workflow.id).toList(),
      );
      if (!mounted) return;
      setState(() {
        task.workflows
          ..clear()
          ..addAll(updated);
      });
    } on ApiException catch (error) {
      _showError(error.message);
      await _refreshTasks();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _renameWorkflowItem(WorkflowSummary item) async {
    final task = _task;
    final api = _api;
    if (task == null || api == null || _busy) return;
    final edited = await _promptWorkflowMetadata(
      title: '编辑流程',
      nameInitial: item.name,
      descriptionInitial: item.description ?? '',
    );
    if (edited == null || edited.name.trim().isEmpty) return;
    setState(() => _busy = true);
    try {
      final renamed = await api.renameWorkflow(
        task.id,
        item.id,
        edited.name.trim(),
        description: edited.description.trim(),
      );
      if (!mounted) return;
      setState(() {
        if (_workflow?.workflowId == item.id) _workflow = renamed;
      });
      await _refreshTasks();
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _duplicateWorkflowItem(WorkflowSummary item) async {
    final task = _task;
    final api = _api;
    if (task == null || api == null || _busy) return;
    setState(() => _busy = true);
    try {
      final duplicate = await api.duplicateWorkflow(
        task.id,
        item.id,
        name: '${item.name} 副本',
      );
      await _refreshTasks();
      final refreshed = _task;
      if (refreshed == null) return;
      await _selectTask(
        refreshed,
        workflowId: duplicate.workflowId,
        resetBusy: false,
      );
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _deleteWorkflowItem(WorkflowSummary item) async {
    final task = _task;
    final api = _api;
    if (task == null || api == null || _busy) return;
    if (task.workflows.length <= 1) {
      _showError('至少保留一个流程');
      return;
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除流程'),
        content: Text('确定删除流程「${item.name}」？此操作不可撤销。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() => _busy = true);
    try {
      final activeWorkflowId = await api.deleteWorkflow(task.id, item.id);
      await _refreshTasks();
      final refreshed = _task;
      if (refreshed == null) return;
      if (_workflow?.workflowId == item.id) {
        await _selectTask(
          refreshed,
          workflowId:
              activeWorkflowId ??
              (refreshed.workflows.isNotEmpty
                  ? refreshed.workflows.first.id
                  : null),
          resetBusy: false,
        );
      }
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _showAuthoringPanel() async {
    final api = _api;
    final task = _task;
    final workflow = _workflow;
    if (api == null || task == null || workflow == null || _busy) return;
    setState(() {
      if (_showAuthoringChat) {
        _hideAuthoringChat();
      } else {
        _showAuthoringChat = true;
      }
    });
  }

  void _hideAuthoringChat() {
    if (!_showAuthoringChat) return;
    _showAuthoringChat = false;
    _planHighlightNodeIds.clear();
    _planHighlightConnectionIds.clear();
  }

  Future<void> _reloadWorkflow() async {
    final task = _task;
    final workflow = _workflow;
    if (task == null || workflow == null) return;
    setState(() => _busy = true);
    try {
      final loaded = await _api!.getWorkflow(task.id, workflow.workflowId);
      if (!mounted) return;
      setState(() {
        _workflow = loaded;
        _revision = loaded.revision;
        _ensurePositions(loaded);
        if (_selectedNodeId != null && loaded.node(_selectedNodeId!) == null) {
          _selectedNodeId = null;
          _selectedConnectionId = null;
        }
      });
      await _ensureDetails(loaded);
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _applyAndFocus(
    int revision,
    String? focusNodeId,
    String? focusConnectionId,
  ) async {
    setState(() => _revision = revision);
    await _reloadWorkflow();
    if (!mounted) return;
    final workflow = _workflow;
    if (workflow == null) return;

    Offset? worldCenter;
    String? selectedNodeId;
    String? selectedConnectionId;
    if (focusConnectionId != null) {
      for (final connection in workflow.connections) {
        if (connection.id != focusConnectionId) continue;
        final from = _positions[connection.fromNodeId];
        final to = _positions[connection.toNodeId];
        if (from != null && to != null) {
          worldCenter =
              (from + to) / 2 + const Offset(nodeWidth / 2, nodeHeight / 2);
          selectedConnectionId = connection.id;
        }
        break;
      }
    }
    if (worldCenter == null && focusNodeId != null) {
      final position = _positions[focusNodeId];
      if (position != null) {
        worldCenter = position + const Offset(nodeWidth / 2, nodeHeight / 2);
        selectedNodeId = focusNodeId;
      }
    }
    if (worldCenter == null) return;
    setState(() {
      _selectedNodeId = selectedNodeId;
      _selectedConnectionId = selectedConnectionId;
      _showPropertyPanel = true;
      _centerOnWorld(worldCenter!);
    });
  }

  void _highlightPlanTargets(List<String> nodeIds, List<String> connectionIds) {
    final workflow = _workflow;
    if (workflow == null) return;
    setState(() {
      _planHighlightNodeIds
        ..clear()
        ..addAll(nodeIds.where((id) => workflow.node(id) != null));
      _planHighlightConnectionIds
        ..clear()
        ..addAll(
          connectionIds.where(
            (id) => workflow.connections.any((item) => item.id == id),
          ),
        );
    });
  }

  void _selectPlanTargets(List<String> nodeIds, List<String> connectionIds) {
    final workflow = _workflow;
    if (workflow == null) return;
    String? selectedConnectionId;
    Offset? worldCenter;
    for (final connection in workflow.connections) {
      if (!connectionIds.contains(connection.id)) continue;
      final from = _positions[connection.fromNodeId];
      final to = _positions[connection.toNodeId];
      if (from != null && to != null) {
        worldCenter =
            (from + to) / 2 + const Offset(nodeWidth / 2, nodeHeight / 2);
        selectedConnectionId = connection.id;
      }
      break;
    }
    String? selectedNodeId;
    if (worldCenter == null) {
      for (final id in nodeIds) {
        if (workflow.node(id) == null) continue;
        final position = _positions[id];
        if (position == null) continue;
        selectedNodeId = id;
        worldCenter = position + const Offset(nodeWidth / 2, nodeHeight / 2);
        break;
      }
    }
    if (worldCenter == null) return;
    setState(() {
      _selectedNodeId = selectedNodeId;
      _selectedConnectionId = selectedConnectionId;
      _showPropertyPanel = true;
      _centerOnWorld(worldCenter!);
    });
  }

  double get _layoutViewportWidth => MediaQuery.sizeOf(context).width;

  bool get _compactLayout {
    final originalWidth =
        UiScaleScope.readOf(context)?.originalSize.width ??
        _layoutViewportWidth;
    return originalWidth < 1500;
  }

  double get _leftPanelWidth => _compactLayout
      ? (_layoutViewportWidth < 1500 ? 260 : 300)
      : (_layoutViewportWidth * 0.20).clamp(260.0, 360.0);

  double get _dataPanelWidth => _compactLayout
      ? (_layoutViewportWidth < 1500 ? 380 : 430)
      : (_layoutViewportWidth * 0.30).clamp(300.0, 520.0);

  double get _authoringChatWidth => _compactLayout
      ? (_layoutViewportWidth < 1500 ? 380 : 430)
      : (_layoutViewportWidth * 0.30).clamp(300.0, 520.0);

  double get _propertyPanelWidth => _compactLayout
      ? (_layoutViewportWidth < 1500 ? 360 : 420)
      : (_layoutViewportWidth * 0.27).clamp(260.0, 540.0);

  double? get _secondaryLeftPanelWidth {
    if (_showNodePanel || _showWorkflowPanel || _showResourcesPanel) {
      return _leftPanelWidth;
    }
    if (_showDataPanel) return _dataPanelWidth;
    return null;
  }

  double get _secondaryLeftPanelLeft =>
      _showAuthoringChat ? 8 + _authoringChatWidth + 8 : 8;

  double get _canvasLeftInset {
    final secondaryWidth = _secondaryLeftPanelWidth;
    if (secondaryWidth != null) {
      return _secondaryLeftPanelLeft + secondaryWidth + 8;
    }
    if (_showAuthoringChat) return 8 + _authoringChatWidth + 8;
    return 0;
  }

  double get _canvasRightInset =>
      _showPropertyPanel ? _propertyPanelWidth + 16 : 0;

  Size _commentSizeFor(NodeReadModel node) {
    final override = _commentSizeOverrides[node.id];
    if (override != null) return override;
    final width = node.properties.child('width')?.value;
    final height = node.properties.child('height')?.value;
    return Size(
      width is num ? width.toDouble() : commentNodeWidth,
      height is num ? height.toDouble() : commentNodeHeight,
    );
  }

  Rect _nodeRectFor(NodeReadModel node, Offset position) {
    if (node.typeKey != 'flow.comment') return nodeRect(position);
    return Rect.fromLTWH(
      position.dx,
      position.dy,
      _commentSizeFor(node).width,
      _commentSizeFor(node).height,
    );
  }

  Map<String, Size> _commentSizes() {
    final workflow = _workflow;
    if (workflow == null) return const <String, Size>{};
    return {
      for (final node in workflow.nodes)
        if (node.typeKey == 'flow.comment') node.id: _commentSizeFor(node),
    };
  }

  Offset? _workflowBoundsCenter(WorkflowReadModel workflow) {
    Rect? bounds;
    for (final node in workflow.nodes) {
      final position = _positions[node.id];
      if (position == null) continue;
      final rect = _nodeRectFor(node, position);
      bounds = bounds == null ? rect : bounds.expandToInclude(rect);
    }
    return bounds?.center;
  }

  void _scheduleCenterWorkflow(WorkflowReadModel workflow) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _workflow?.workflowId != workflow.workflowId) return;
      final center = _workflowBoundsCenter(workflow);
      if (center == null) return;
      setState(() => _centerOnWorld(center));
    });
  }

  void _centerOnWorld(Offset world) {
    final leftInset = _canvasLeftInset;
    final rightInset = _canvasRightInset;
    final visibleWidth = math.max(
      200.0,
      _canvasSize.width - leftInset - rightInset,
    );
    final center = Offset(leftInset + visibleWidth / 2, _canvasSize.height / 2);
    _pan = center - world * _scale;
  }

  Future<void> _refreshTasks() async {
    final api = _api;
    if (api == null || _pollingTasks) return;
    _pollingTasks = true;
    try {
      final tasks = await api.listTasks();
      if (!mounted) return;
      setState(() {
        _tasks = tasks;
        final current = _task;
        if (current != null) {
          for (final task in tasks) {
            if (task.id == current.id) {
              _task = task;
              break;
            }
          }
        }
      });
    } catch (_) {
      // Keep the current view; a failed list refresh should not clear it.
    } finally {
      _pollingTasks = false;
    }
  }

  Future<void> _ensureDetails(WorkflowReadModel workflow) async {
    final api = _api;
    if (api == null) return;
    final missing = workflow.nodes
        .map((node) => node.typeKey)
        .where((typeKey) => !_details.containsKey(typeKey))
        .toSet();
    for (final typeKey in missing) {
      try {
        _details[typeKey] = await api.getCapability(typeKey);
      } catch (_) {
        // Missing details fall back to default in/out slots.
      }
    }
    if (mounted) setState(() {});
  }

  Future<void> _loadLatestRun() async {
    final api = _api;
    final task = _task;
    final workflow = _workflow;
    if (api == null || task == null || workflow == null) return;
    try {
      final runs = await api.listRuns(task.id, workflow.workflowId);
      if (!mounted || _workflow?.workflowId != workflow.workflowId) return;
      if (runs.isEmpty) return;
      _setRun(runs.first, historical: false);
    } catch (_) {
      // A run list failure should not break the editor.
    }
  }

  void _setRun(RunRecordModel run, {bool historical = false}) {
    if (!mounted) return;
    String? activeNodeId;
    if (!historical && run.runKind == 'node' && run.isRunning) {
      for (final entry in run.nodeStates.entries) {
        if (entry.value.status == 'running') {
          activeNodeId = entry.key;
          break;
        }
      }
    }
    setState(() {
      _run = run;
      _historicalRun = historical;
      _pausePending = false;
      if (historical) {
        _runningNodeId = null;
      } else if (run.runKind == 'node') {
        _runningNodeId = activeNodeId;
      }
    });
  }

  void _scheduleRunRefresh() {
    _runRefreshDebounce?.cancel();
    _runRefreshDebounce = Timer(
      const Duration(milliseconds: 120),
      () => unawaited(_pollRun()),
    );
  }

  Future<void> _pollRun() async {
    if (_pollingRun) return;
    final api = _api;
    final run = _run;
    if (api == null || run == null) return;
    _pollingRun = true;
    try {
      final updated = await api.getRun(run.runId);
      if (!mounted || _run?.runId != updated.runId) return;
      _setRun(updated, historical: _historicalRun);
    } catch (_) {
      // Keep polling; transient network errors should not stop the run view.
    } finally {
      _pollingRun = false;
    }
  }

  Future<void> _startRun() async {
    final api = _api;
    final task = _task;
    final workflow = _workflow;
    if (api == null || task == null || workflow == null) return;
    if (_runBusy || _busy) return;
    setState(() => _runBusy = true);
    try {
      final run = await api.startRun(task.id, workflow.workflowId);
      _setRun(run);
    } on ApiException catch (error) {
      _showError(error.message);
      if (error.code == 'workflow-running') await _loadLatestRun();
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _runBusy = false);
    }
  }

  Future<void> _pauseRun() async {
    final api = _api;
    final run = _run;
    if (api == null ||
        run == null ||
        !run.isRunning ||
        _runBusy ||
        _historicalRun) {
      return;
    }
    setState(() {
      _runBusy = true;
      _pausePending = true;
    });
    try {
      final accepted = await api.pauseRun(run.runId);
      if (!accepted) {
        await _loadLatestRun();
      }
    } on ApiException catch (error) {
      _showError(error.message);
      if (mounted) setState(() => _pausePending = false);
    } catch (error) {
      _showError(error.toString());
      if (mounted) setState(() => _pausePending = false);
    } finally {
      if (mounted) setState(() => _runBusy = false);
    }
  }

  Future<void> _resumeRun([String? action]) async {
    final api = _api;
    final run = _run;
    if (api == null ||
        run == null ||
        !run.isPaused ||
        _runBusy ||
        _historicalRun) {
      return;
    }
    setState(() => _runBusy = true);
    try {
      final updated = await api.resumeRun(run.runId, action: action);
      _setRun(updated);
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _runBusy = false);
    }
  }

  Future<void> _cancelRun() async {
    final api = _api;
    final run = _run;
    if (api == null ||
        run == null ||
        !run.isActive ||
        _runBusy ||
        _historicalRun) {
      return;
    }
    setState(() => _runBusy = true);
    try {
      await api.cancelRun(run.runId);
      final updated = await api.getRun(run.runId);
      _setRun(updated);
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _runBusy = false);
    }
  }

  Future<void> _showNestedRuns() async {
    final run = _run;
    if (run == null) return;
    await showDialog<void>(
      context: context,
      builder: (context) =>
          NestedRunDialog(run: run, onOpenWorkflow: _openNestedWorkflow),
    );
  }

  Future<void> _openNestedWorkflow(String workflowId, String? nodeId) async {
    final task = _task;
    if (task == null) return;
    if (!task.workflows.any((workflow) => workflow.id == workflowId)) {
      _showError('该子流程不在当前任务中');
      return;
    }
    if (mounted) {
      Navigator.of(context, rootNavigator: true).pop();
    }
    await Future<void>.delayed(Duration.zero);
    if (!mounted) return;
    await _switchWorkflow(workflowId);
    if (!mounted || _workflow?.workflowId != workflowId) return;
    if (nodeId == null || _workflow?.node(nodeId) == null) return;
    setState(() {
      _selectedNodeId = nodeId;
      _selectedConnectionId = null;
      _showPropertyPanel = true;
      _showNodePanel = false;
    });
  }

  String _runStatusLabel(RunRecordModel run) {
    switch (run.status) {
      case 'running':
        return _pausePending ? '暂停中…' : '运行中';
      case 'paused':
        return run.failedNodeId != null ? '失败暂停' : '已暂停';
      case 'completed':
        return '已完成';
      case 'failed':
        return '失败';
      case 'stopped':
        return '已停止';
      case 'idle':
        return '空闲';
      default:
        return run.status;
    }
  }

  Color _runStatusColor(RunRecordModel run) {
    if (run.isRunning) {
      return _pausePending ? const Color(0xFFE3B341) : const Color(0xFF4C8DFF);
    }
    switch (run.status) {
      case 'paused':
        return const Color(0xFFE3B341);
      case 'completed':
        return const Color(0xFF3FB950);
      case 'failed':
        return const Color(0xFFF85149);
      default:
        return const Color(0xFF9AA4B2);
    }
  }

  void _layout(WorkflowReadModel workflow) {
    const double leftPadding = 80;
    const double topPadding = 80;
    const double verticalGap = 80;
    const double columnGap = 140;
    final nodeIds = <String>{for (final node in workflow.nodes) node.id};
    final outgoing = <String, List<String>>{
      for (final id in nodeIds) id: <String>[],
    };
    final edgeKeys = <String>{};
    for (final connection in workflow.connections) {
      final from = connection.fromNodeId;
      final to = connection.toNodeId;
      if (from == to || !nodeIds.contains(from) || !nodeIds.contains(to)) {
        continue;
      }
      if (!edgeKeys.add('$from\u0000$to')) continue;
      outgoing[from]!.add(to);
    }

    final startId = workflow.nodes
        .where((node) => node.typeKey == 'flow.start')
        .map((node) => node.id)
        .firstOrNull;
    final orderedIds = <String>[];
    final visited = <String>{};
    void visitDepthFirst(String root) {
      final stack = <String>[root];
      while (stack.isNotEmpty) {
        final current = stack.removeLast();
        if (!visited.add(current)) continue;
        orderedIds.add(current);
        final nextNodes = (outgoing[current] ?? const <String>[])
            .where((id) => !visited.contains(id))
            .toList();
        for (var index = nextNodes.length - 1; index >= 0; index -= 1) {
          stack.add(nextNodes[index]);
        }
      }
    }

    if (startId != null) visitDepthFirst(startId);
    for (final node in workflow.nodes) {
      if (!visited.contains(node.id)) visitDepthFirst(node.id);
    }

    final sizes = <String, Size>{
      for (final node in workflow.nodes)
        node.id: _nodeRectFor(node, Offset.zero).size,
    };
    final visibleHeight = _canvasSize.height > 0 && _scale > 0
        ? _canvasSize.height / _scale
        : 900.0;
    final maxColumnHeight = math.max(
      560.0,
      math.min(1200.0, visibleHeight - topPadding * 2),
    );

    final columns = <List<String>>[];
    var currentColumn = <String>[];
    var currentHeight = 0.0;
    for (final id in orderedIds) {
      final size = sizes[id] ?? const Size(nodeWidth, nodeHeight);
      final nextHeight = currentColumn.isEmpty
          ? size.height
          : currentHeight + verticalGap + size.height;
      if (currentColumn.isNotEmpty && nextHeight > maxColumnHeight) {
        columns.add(currentColumn);
        currentColumn = <String>[];
        currentHeight = 0.0;
      }
      if (currentColumn.isNotEmpty) currentHeight += verticalGap;
      currentColumn.add(id);
      currentHeight += size.height;
    }
    if (currentColumn.isNotEmpty) columns.add(currentColumn);

    var columnLeft = leftPadding;
    for (final column in columns) {
      var columnWidth = 0.0;
      for (final id in column) {
        final size = sizes[id] ?? const Size(nodeWidth, nodeHeight);
        if (size.width > columnWidth) columnWidth = size.width;
      }
      var y = topPadding;
      for (final id in column) {
        final size = sizes[id] ?? const Size(nodeWidth, nodeHeight);
        _positions[id] = Offset(
          columnLeft + (columnWidth - size.width) / 2,
          y,
        );
        y += size.height + verticalGap;
      }
      columnLeft += columnWidth + columnGap;
    }
  }

  void _ensurePositions(WorkflowReadModel workflow) {
    final keep = <String>{for (final node in workflow.nodes) node.id};
    _positions.removeWhere((id, _) => !keep.contains(id));
    for (final node in workflow.nodes) {
      if (_positions.containsKey(node.id)) continue;
      final x = node.properties.child('layoutX')?.value;
      final y = node.properties.child('layoutY')?.value;
      if (x is num && y is num) {
        _positions[node.id] = Offset(x.toDouble(), y.toDouble());
      }
    }
    final missing = workflow.nodes.where(
      (node) => !_positions.containsKey(node.id),
    );
    if (missing.isNotEmpty) {
      final computed = <String, Offset>{};
      final saved = Map<String, Offset>.from(_positions);
      _positions.clear();
      _layout(workflow);
      computed.addAll(_positions);
      _positions
        ..clear()
        ..addAll(saved);
      for (final node in missing) {
        _positions[node.id] =
            computed[node.id] ?? Offset(80, 80 + _positions.length * 150.0);
      }
    }
  }

  Future<ApplyResult?> _apply(
    List<dynamic> commands, {
    bool undoable = true,
    bool background = false,
    String? label,
  }) async {
    final api = _api;
    final task = _task;
    final workflow = _workflow;
    if (api == null || task == null || workflow == null || commands.isEmpty) {
      return null;
    }
    if (_busy) return null;
    final runExecuting =
        !_historicalRun && ((_run?.isActive == true) || _runningNodeId != null);
    if (runExecuting && _isStructuralEdit(commands)) {
      final running = _runningNodeId != null || _run?.isRunning == true;
      _showError(
        running
            ? '流程运行中，暂不支持增删节点或连线；可以修改节点参数'
            : '流程已暂停，暂不支持增删节点或连线；请先停止流程，或修改节点参数后继续运行',
      );
      return null;
    }
    if (!background) setState(() => _busy = true);
    try {
      final result = await api.apply(
        task.id,
        workflow.workflowId,
        _revision,
        commands,
      );
      if (!mounted) return result;
      setState(() {
        _workflow = result.workflow;
        _revision = result.revision;
        _ensurePositions(result.workflow);
        if (undoable && result.inverse.isNotEmpty) {
          _undo.add(
            _EditHistoryEntry(label ?? _commandLabel(commands), result.inverse),
          );
          _redo.clear();
        }
        if (_selectedNodeId != null &&
            result.workflow.node(_selectedNodeId!) == null) {
          _selectedNodeId = null;
          _selectedConnectionId = null;
        }
        _pending = null;
      });
      if (!background) {
        await _ensureDetails(result.workflow);
        await _refreshTasks();
      }
      return result;
    } on ApiException catch (error) {
      _showError(error.message);
      if (error.status == 409) await _reloadWorkflow();
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted && !background) setState(() => _busy = false);
    }
    return null;
  }

  bool _isStructuralEdit(List<dynamic> commands) {
    for (final command in commands) {
      final op = command is Map ? command['op']?.toString() : null;
      if (op == 'add_node' ||
          op == 'delete_node' ||
          op == 'connect' ||
          op == 'disconnect') {
        return true;
      }
    }
    return false;
  }

  String _commandLabel(List<dynamic> commands) {
    final first = commands.isNotEmpty && commands.first is Map
        ? commands.first as Map
        : const <String, dynamic>{};
    return switch (first['op']) {
      'add_node' => '添加节点',
      'delete_node' => '删除节点',
      'connect' => '连接节点',
      'disconnect' => '删除连接',
      'set_param_value' || 'set_param_ref' || 'clear_param_ref' => '修改参数',
      'update_node' => '修改节点动作',
      _ => '编辑流程',
    };
  }

  Future<void> _undoLast() async {
    if (_undo.isEmpty || _busy) return;
    final entry = _undo.last;
    final result = await _apply(entry.commands, undoable: false);
    if (result == null) return;
    setState(() {
      _undo.removeLast();
      if (result.inverse.isNotEmpty) {
        _redo.add(_EditHistoryEntry(entry.label, result.inverse));
      }
    });
  }

  Future<void> _redoLast() async {
    if (_redo.isEmpty || _busy) return;
    final entry = _redo.last;
    final result = await _apply(entry.commands, undoable: false);
    if (result == null) return;
    setState(() {
      _redo.removeLast();
      if (result.inverse.isNotEmpty) {
        _undo.add(_EditHistoryEntry(entry.label, result.inverse));
      }
    });
  }

  Future<({
    String name,
    String? partitionId,
    String? updateTaskId,
    bool overwriteResources,
  })?>
  _confirmImport(
    ImportPreviewModel preview, {
    int tableCount = 0,
    bool databaseAttached = false,
    int webApiMethods = 0,
    int mcpServers = 0,
    int componentCount = 0,
    List<TaskSummary> duplicateTasks = const <TaskSummary>[],
  }) async {
    final sourceName = preview.taskName;
    final warnings = databaseAttached
        ? preview.warnings
              .where((warning) => !warning.contains('数据表内容'))
              .toList()
        : preview.warnings;
    final nameController = TextEditingController(text: '$sourceName 导入');
    String partitionId = _activeTaskPartitionId;
    String? updateTaskId;
    var overwriteResources = false;
    final resourceLabels = <String>[
      if (webApiMethods > 0) '$webApiMethods 个 WebAPI 方法',
      if (mcpServers > 0) '$mcpServers 个 MCP 服务',
      if (componentCount > 0) '$componentCount 个组件',
    ];
    final partitions = _partitions.isEmpty
        ? const <PartitionSummary>[
            PartitionSummary(id: 'default', name: '默认分区'),
          ]
        : _partitions;
    final result =
        await showDialog<
          ({
            String name,
            String? partitionId,
            String? updateTaskId,
            bool overwriteResources,
          })
        >(
          context: context,
          builder: (context) => StatefulBuilder(
            builder: (context, setImportState) => AlertDialog(
              title: const Text('导入任务'),
              content: SizedBox(
                width: 460,
                child: SingleChildScrollView(
                  child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      '来源：$sourceName · ${preview.workflowCount} 个流程 · '
                      '${preview.nodeCount} 个节点',
                      style: const TextStyle(
                        fontSize: 11,
                        color: Colors.white54,
                      ),
                    ),
                    if (tableCount > 0) ...[
                      const SizedBox(height: 6),
                      Text(
                        databaseAttached
                            ? '已附带数据库：将导入 $tableCount 张表'
                            : '检测到 $tableCount 张表；选择同名 .db 文件可同时导入数据',
                        style: TextStyle(
                          fontSize: 10,
                          color: databaseAttached
                              ? const Color(0xFF3FB950)
                              : Colors.white54,
                        ),
                      ),
                    ],
                    if (resourceLabels.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(
                        '包含 ${resourceLabels.join('、')}。',
                        style: const TextStyle(
                          fontSize: 10,
                          color: Color(0xFFE3B341),
                        ),
                      ),
                      const SizedBox(height: 8),
                      const Text(
                        'API / MCP / 组件导入方式',
                        style: TextStyle(fontSize: 12),
                      ),
                      RadioListTile<bool>(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        value: false,
                        groupValue: overwriteResources,
                        onChanged: (value) => setImportState(
                          () => overwriteResources = value ?? false,
                        ),
                        title: const Text(
                          '保留本机同名配置',
                          style: TextStyle(fontSize: 12),
                        ),
                        subtitle: const Text(
                          '只导入本机不存在的配置；同 ID 冲突时保留本机，组件会另存副本并更新节点引用。',
                          style: TextStyle(fontSize: 10),
                        ),
                      ),
                      RadioListTile<bool>(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        value: true,
                        groupValue: overwriteResources,
                        onChanged: (value) => setImportState(
                          () => overwriteResources = value ?? true,
                        ),
                        title: const Text(
                          '覆盖本机同名配置',
                          style: TextStyle(fontSize: 12),
                        ),
                        subtitle: const Text(
                          '使用导出包中的 WebAPI、MCP 和组件覆盖本机同 ID 配置。',
                          style: TextStyle(fontSize: 10),
                        ),
                      ),
                    ],
                    if (duplicateTasks.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Container(
                        padding: const EdgeInsets.all(8),
                        decoration: BoxDecoration(
                          color: const Color(0x1AE3B341),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(color: const Color(0x55E3B341)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '发现 ${duplicateTasks.length} 个同来源导入任务：',
                              style: const TextStyle(
                                fontSize: 10,
                                color: Color(0xFFE3B341),
                              ),
                            ),
                            for (final task in duplicateTasks.take(5))
                              Padding(
                                padding: const EdgeInsets.only(top: 2),
                                child: Text(
                                  '· ${task.name}',
                                  style: const TextStyle(
                                    fontSize: 10,
                                    color: Color(0xFFE3B341),
                                  ),
                                ),
                              ),
                            if (duplicateTasks.length > 5)
                              Text(
                                '…另有 ${duplicateTasks.length - 5} 个',
                                style: const TextStyle(
                                  fontSize: 10,
                                  color: Color(0xFFE3B341),
                                ),
                              ),
                            const Padding(
                              padding: EdgeInsets.only(top: 3),
                              child: Text(
                                '继续导入会创建新任务；可先在已有任务中做来源对比。',
                                style: TextStyle(
                                  fontSize: 10,
                                  color: Colors.white54,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 8),
                      DropdownButtonFormField<String>(
                        key: ValueKey(updateTaskId ?? '_new'),
                        initialValue: updateTaskId ?? '_new',
                        decoration: const InputDecoration(labelText: '导入方式'),
                        items: [
                          const DropdownMenuItem(
                            value: '_new',
                            child: Text('创建新任务'),
                          ),
                          for (final task in duplicateTasks)
                            DropdownMenuItem(
                              value: task.id,
                              child: Text(
                                '更新：${task.name}',
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                        ],
                        onChanged: (value) => setImportState(
                          () => updateTaskId = value == '_new' ? null : value,
                        ),
                      ),
                    ],
                    if (preview.kind == 'legacy' && warnings.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Container(
                        padding: const EdgeInsets.all(8),
                        decoration: BoxDecoration(
                          color: const Color(0x1AE3B341),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(color: const Color(0x55E3B341)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            for (final warning in warnings)
                              Text(
                                '• $warning',
                                style: const TextStyle(
                                  fontSize: 10,
                                  color: Color(0xFFE3B341),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ],
                    if (preview.skippedNodes.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Text(
                        '将跳过 ${preview.skippedNodes.length} 个节点：',
                        style: const TextStyle(
                          fontSize: 11,
                          color: Color(0xFFFF8A80),
                        ),
                      ),
                      const SizedBox(height: 4),
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxHeight: 120),
                        child: Container(
                          padding: const EdgeInsets.all(8),
                          decoration: BoxDecoration(
                            color: const Color(0xFF0F141B),
                            borderRadius: BorderRadius.circular(6),
                            border: Border.all(color: Colors.white10),
                          ),
                          child: SingleChildScrollView(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                for (final node in preview.skippedNodes.take(
                                  20,
                                ))
                                  Padding(
                                    padding: const EdgeInsets.only(bottom: 3),
                                    child: Text(
                                      '${node.workflowName} / ${node.nodeName}'
                                      ' · ${node.typeKey}',
                                      style: const TextStyle(
                                        fontSize: 10,
                                        color: Colors.white54,
                                      ),
                                    ),
                                  ),
                                if (preview.skippedNodes.length > 20)
                                  Text(
                                    '…另有 ${preview.skippedNodes.length - 20} 个',
                                    style: const TextStyle(
                                      fontSize: 10,
                                      color: Colors.white38,
                                    ),
                                  ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ],
                    if (updateTaskId == null) ...[
                      const SizedBox(height: 12),
                      TextField(
                        controller: nameController,
                        autofocus: true,
                        decoration: const InputDecoration(labelText: '任务名称'),
                      ),
                      const SizedBox(height: 12),
                      StatefulBuilder(
                        builder: (context, setDialogState) =>
                            DropdownButtonFormField<String>(
                              key: ValueKey(partitionId),
                              initialValue: partitionId,
                              decoration: const InputDecoration(
                                labelText: '导入到分区',
                              ),
                              items: [
                                for (final partition in partitions)
                                  DropdownMenuItem(
                                    value: partition.id,
                                    child: Text(partition.name),
                                  ),
                              ],
                              onChanged: (value) {
                                if (value != null) {
                                  setDialogState(() => partitionId = value);
                                }
                              },
                            ),
                      ),
                    ] else
                      const Padding(
                        padding: EdgeInsets.only(top: 12),
                        child: Text(
                          '将更新已有任务；保留任务 id、名称、分区和数据表。',
                          style: TextStyle(
                            fontSize: 10,
                            color: Color(0xFF3FB950),
                          ),
                        ),
                      ),
                  ],
                  ),
                ),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('取消'),
                ),
                FilledButton(
                  onPressed: () => Navigator.pop(context, (
                    name: nameController.text.trim().isEmpty
                        ? '$sourceName 导入'
                        : nameController.text.trim(),
                    partitionId: partitionId,
                    updateTaskId: updateTaskId,
                    overwriteResources: overwriteResources,
                  )),
                  child: Text(
                    updateTaskId != null
                        ? '更新任务'
                        : duplicateTasks.isEmpty
                        ? '导入'
                        : '仍然导入',
                  ),
                ),
              ],
            ),
          ),
        );
    nameController.dispose();
    return result;
  }

  Future<({
    String name,
    String? partitionId,
    bool includeTableData,
    bool overwriteResources,
  })?>
  _confirmSyncImport(
    ImportPreviewModel preview, {
    TaskSummary? existing,
    int tableCount = 0,
    int webApiMethods = 0,
    int mcpServers = 0,
    int componentCount = 0,
  }) async {
    final nameController = TextEditingController(text: preview.taskName);
    String partitionId =
        existing?.partitionId ?? _activeTaskPartitionId;
    var includeTableData = existing == null;
    var overwriteResources = false;
    final resourceLabels = <String>[
      if (webApiMethods > 0) '$webApiMethods 个 WebAPI 方法',
      if (mcpServers > 0) '$mcpServers 个 MCP 服务',
      if (componentCount > 0) '$componentCount 个组件',
    ];
    final partitions = _partitions.isEmpty
        ? const <PartitionSummary>[
            PartitionSummary(id: 'default', name: '默认分区'),
          ]
        : _partitions;
    final result =
        await showDialog<
          ({
            String name,
            String? partitionId,
            bool includeTableData,
            bool overwriteResources,
          })
        >(
          context: context,
          builder: (context) => StatefulBuilder(
            builder: (context, setSyncState) => AlertDialog(
              title: const Text('同步任务'),
              content: SizedBox(
                width: 460,
                child: SingleChildScrollView(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        '来源：${preview.taskName} · ${preview.workflowCount} 个流程 · '
                        '${preview.nodeCount} 个节点',
                        style: const TextStyle(
                          fontSize: 11,
                          color: Colors.white54,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Container(
                        padding: const EdgeInsets.all(8),
                        decoration: BoxDecoration(
                          color: const Color(0x1AE3B341),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(color: const Color(0x55E3B341)),
                        ),
                        child: Text(
                          existing == null
                              ? '本机没有同 ID 任务，将使用导出包中的稳定 ID 创建任务。'
                              : '将覆盖本机任务「${existing.name}」的任务配置、流程、输入参数、浏览器设置。',
                          style: const TextStyle(
                            fontSize: 10,
                            color: Color(0xFFE3B341),
                          ),
                        ),
                      ),
                      if (resourceLabels.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        Text(
                          '包含 ${resourceLabels.join('、')}。',
                          style: const TextStyle(
                            fontSize: 10,
                            color: Colors.white54,
                          ),
                        ),
                      ],
                      const SizedBox(height: 10),
                      TextField(
                        controller: nameController,
                        decoration: const InputDecoration(labelText: '任务名称'),
                      ),
                      if (existing == null) ...[
                        const SizedBox(height: 8),
                        DropdownButtonFormField<String>(
                          initialValue: partitionId,
                          decoration: const InputDecoration(labelText: '所属分区'),
                          items: [
                            for (final partition in partitions)
                              DropdownMenuItem(
                                value: partition.id,
                                child: Text(
                                  partition.name,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                          ],
                          onChanged: (value) => setSyncState(
                            () => partitionId = value ?? 'default',
                          ),
                        ),
                      ],
                      if (tableCount > 0) ...[
                        const SizedBox(height: 10),
                        const Text(
                          '数据表导入方式',
                          style: TextStyle(fontSize: 12),
                        ),
                        RadioListTile<bool>(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          value: false,
                          groupValue: includeTableData,
                          onChanged: (value) => setSyncState(
                            () => includeTableData = value ?? false,
                          ),
                          title: const Text(
                            '仅导入数据表结构',
                            style: TextStyle(fontSize: 12),
                          ),
                          subtitle: const Text(
                            '只同步表结构，保留本机已有记录，不导入导出包中的数据行。',
                            style: TextStyle(fontSize: 10),
                          ),
                        ),
                        RadioListTile<bool>(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          value: true,
                          groupValue: includeTableData,
                          onChanged: (value) => setSyncState(
                            () => includeTableData = value ?? true,
                          ),
                          title: const Text(
                            '导入数据表结构和数据',
                            style: TextStyle(fontSize: 12),
                          ),
                          subtitle: const Text(
                            '使用导出包中的记录覆盖本机同表数据，并删除本机多余的数据表。',
                            style: TextStyle(fontSize: 10),
                          ),
                        ),
                      ],
                      if (resourceLabels.isNotEmpty) ...[
                        const SizedBox(height: 10),
                        const Text(
                          'API / MCP / 组件导入方式',
                          style: TextStyle(fontSize: 12),
                        ),
                        RadioListTile<bool>(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          value: false,
                          groupValue: overwriteResources,
                          onChanged: (value) => setSyncState(
                            () => overwriteResources = value ?? false,
                          ),
                          title: const Text(
                            '保留本机同名配置',
                            style: TextStyle(fontSize: 12),
                          ),
                          subtitle: const Text(
                            '只导入本机不存在的配置；同 ID 冲突时保留本机，组件会另存副本并更新节点引用。',
                            style: TextStyle(fontSize: 10),
                          ),
                        ),
                        RadioListTile<bool>(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          value: true,
                          groupValue: overwriteResources,
                          onChanged: (value) => setSyncState(
                            () => overwriteResources = value ?? true,
                          ),
                          title: const Text(
                            '覆盖本机同名配置',
                            style: TextStyle(fontSize: 12),
                          ),
                          subtitle: const Text(
                            '使用导出包中的 WebAPI、MCP 和组件覆盖本机同 ID 配置。',
                            style: TextStyle(fontSize: 10),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('取消'),
                ),
                FilledButton.icon(
                  onPressed: () => Navigator.pop(context, (
                    name: nameController.text.trim().isEmpty
                        ? preview.taskName
                        : nameController.text.trim(),
                    partitionId: partitionId,
                    includeTableData: includeTableData,
                    overwriteResources: overwriteResources,
                  )),
                  icon: const Icon(Icons.sync, size: 16),
                  label: const Text('同步'),
                ),
              ],
            ),
          ),
        );
    nameController.dispose();
    return result;
  }

  Future<void> _importTask() async {
    final api = _api;
    if (api == null || _busy) return;
    FilePickerResult? picked;
    try {
      picked = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: const ['zip', 'json', 'db'],
        allowMultiple: true,
        withData: true,
      );
    } catch (error) {
      _showError(error.toString());
      return;
    }
    if (picked == null) return;
    PlatformFile? bundleFile;
    PlatformFile? documentFile;
    PlatformFile? databaseFile;
    for (final file in picked.files) {
      final extension = file.extension?.toLowerCase();
      if (extension == 'zip') {
        bundleFile ??= file;
      } else if (extension == 'db') {
        databaseFile ??= file;
      } else if (extension == 'json') {
        documentFile ??= file;
      }
    }
    final bundleBytes = bundleFile?.bytes;
    if (bundleBytes != null) {
      await _importTaskBundle(bundleBytes);
      return;
    }
    final bytes = documentFile?.bytes;
    if (bytes == null) {
      _showError('无法读取所选任务文件');
      return;
    }
    final databaseBytes = databaseFile?.bytes;
    Map<String, dynamic> document;
    try {
      final decoded = jsonDecode(utf8.decode(bytes));
      if (decoded is! Map) {
        throw const FormatException('文件不是有效的任务 JSON');
      }
      document = Map<String, dynamic>.from(decoded);
    } on FormatException catch (error) {
      _showError(error.message);
      return;
    } catch (error) {
      _showError(error.toString());
      return;
    }
    ImportPreviewModel preview;
    try {
      preview = await api.previewImport(document);
    } on ApiException catch (error) {
      _showError(error.message);
      return;
    } catch (error) {
      _showError(error.toString());
      return;
    }
    final rawTables = document['tables'];
    final tables = rawTables is List ? rawTables : const <dynamic>[];
    final resources = document['resources'];
    int resourceCount(String group, String list) {
      if (resources is! Map) return 0;
      final value = resources[group];
      if (value is! Map) return 0;
      final items = value[list];
      return items is List ? items.length : 0;
    }
    int resourceComponentCount() {
      if (resources is! Map) return 0;
      final items = resources['components'];
      return items is List ? items.length : 0;
    }

    final options = await _confirmImport(
      preview,
      tableCount: tables.length,
      databaseAttached: databaseBytes != null,
      webApiMethods: resourceCount('webApis', 'methods'),
      mcpServers: resourceCount('mcp', 'servers'),
      componentCount: resourceComponentCount(),
      duplicateTasks: const [],
    );
    if (options == null || !mounted) return;
    final updateTarget = options.updateTaskId == null
        ? null
        : _tasks.where((task) => task.id == options.updateTaskId).firstOrNull;
    var cancelRequested = false;
    final progress = ValueNotifier<_ImportProgressState>(
      _ImportProgressState(stage: updateTarget == null ? '正在导入任务…' : '正在更新任务…'),
    );
    final progressFuture = showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (context) => _buildImportProgressDialog(
        progress,
        onCancel: () {
          if (cancelRequested) return;
          cancelRequested = true;
          progress.value = const _ImportProgressState(stage: '正在取消数据表导入…');
        },
      ),
    );
    setState(() => _busy = true);
    TaskSummary? imported;
    String? errorMessage;
    try {
      imported = updateTarget == null
          ? await api.importTask(
              document,
              name: options.name,
              partitionId: options.partitionId,
              resourceMode: options.overwriteResources ? 'sync' : 'merge',
            )
          : await api.replaceTaskFromImport(
              updateTarget.id,
              document,
              name: updateTarget.name,
              resourceMode: options.overwriteResources ? 'sync' : 'merge',
            );
      if (databaseBytes != null && tables.isNotEmpty && !cancelRequested) {
        progress.value = _ImportProgressState(
          stage: '正在导入数据表…',
          completed: 0,
          total: tables.length,
        );
        void reportProgress(int completed, int total, String tableId) {
          if (cancelRequested) {
            throw const _ImportCancelledException();
          }
          progress.value = _ImportProgressState(
            stage:
                '正在导入数据表 $completed / $total'
                '${tableId.isEmpty ? '' : ' · $tableId'}',
            completed: completed,
            total: total,
          );
        }

        try {
          var tableResult = await api.importTaskTablesStreamed(
            imported.id,
            tables,
            databaseBase64: base64Encode(databaseBytes),
            replace: updateTarget != null,
            onProgress: reportProgress,
          );
          if (!cancelRequested &&
              tableResult.any(
                (table) => !table.rowCountMatches || !table.schemaMatch,
              )) {
            progress.value = _ImportProgressState(
              stage: '校验有差异，自动重新导入数据表…',
              completed: 0,
              total: tables.length,
            );
            tableResult = await api.importTaskTablesStreamed(
              imported.id,
              tables,
              databaseBase64: base64Encode(databaseBytes),
              replace: true,
              onProgress: reportProgress,
            );
          }
        } on _ImportCancelledException {
          // Task is kept; the user can import tables later.
        } on ApiException catch (error) {
          errorMessage = '任务已导入，但数据表导入失败：${error.message}';
        } catch (error) {
          errorMessage = '任务已导入，但数据表导入失败：$error';
        }
      }
      progress.value = const _ImportProgressState(stage: '正在刷新任务列表…');
      await _refreshTasks();
    } on FormatException catch (error) {
      errorMessage = error.message;
    } on ApiException catch (error) {
      errorMessage = error.message;
    } catch (error) {
      errorMessage = error.toString();
    } finally {
      if (mounted) {
        Navigator.of(context, rootNavigator: true).pop();
      }
      await progressFuture;
      progress.dispose();
      if (mounted) setState(() => _busy = false);
    }
    if (errorMessage != null) {
      _showError(errorMessage);
      return;
    }
  }

  Future<void> _importTaskBundle(Uint8List bytes) async {
    final api = _api;
    if (api == null || _busy) return;
    Archive archive;
    try {
      archive = ZipDecoder().decodeBytes(bytes);
    } catch (error) {
      _showError('不是有效的任务包：$error');
      return;
    }
    final manifestFile = archive.findFile('manifest.json');
    if (manifestFile != null) {
      try {
        final manifest = jsonDecode(utf8.decode(manifestFile.content));
        if (manifest is! Map ||
            manifest['format'] != 'datamarten-task-bundle') {
          _showError('任务包格式不受支持');
          return;
        }
      } catch (error) {
        _showError('读取任务包清单失败：$error');
        return;
      }
    }
    final taskFile = archive.findFile('task.json');
    if (taskFile == null) {
      _showError('任务包缺少 task.json');
      return;
    }
    Map<String, dynamic> document;
    List<dynamic> tables = const [];
    try {
      final decoded = jsonDecode(utf8.decode(taskFile.content));
      if (decoded is! Map) throw const FormatException('任务包中的任务不是 JSON 对象');
      document = Map<String, dynamic>.from(decoded);
      final tableFile = archive.findFile('tables.json');
      if (tableFile != null) {
        final decodedTables = jsonDecode(utf8.decode(tableFile.content));
        if (decodedTables is! List) {
          throw const FormatException('任务包中的 data tables 不是数组');
        }
        tables = decodedTables;
      }
    } catch (error) {
      _showError('读取任务包失败：$error');
      return;
    }
    ImportPreviewModel preview;
    try {
      preview = await api.previewImport(document);
    } on ApiException catch (error) {
      _showError(error.message);
      return;
    } catch (error) {
      _showError(error.toString());
      return;
    }
    final resources = document['resources'];
    int resourceCount(String group, String list) {
      if (resources is! Map) return 0;
      final value = resources[group];
      if (value is! Map) return 0;
      final items = value[list];
      return items is List ? items.length : 0;
    }
    int resourceComponentCount() {
      if (resources is! Map) return 0;
      final items = resources['components'];
      return items is List ? items.length : 0;
    }

    final taskData = document['task'];
    final packageTaskId = taskData is Map ? taskData['id']?.toString() : null;
    final existing = packageTaskId == null
        ? null
        : _tasks.where((task) => task.id == packageTaskId).firstOrNull;
    final options = await _confirmSyncImport(
      preview,
      existing: existing,
      tableCount: tables.length,
      webApiMethods: resourceCount('webApis', 'methods'),
      mcpServers: resourceCount('mcp', 'servers'),
      componentCount: resourceComponentCount(),
    );
    if (options == null || !mounted) return;
    final progress = ValueNotifier<_ImportProgressState>(
      const _ImportProgressState(stage: '正在同步任务…'),
    );
    final progressFuture = showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (context) =>
          _buildImportProgressDialog(progress, onCancel: null),
    );
    setState(() => _busy = true);
    TaskSummary? imported;
    String? errorMessage;
    try {
      imported = existing == null
          ? await api.importTask(
              document,
              id: packageTaskId,
              name: options.name,
              partitionId: options.partitionId,
              resourceMode: options.overwriteResources ? 'sync' : 'merge',
            )
          : await api.replaceTaskFromImport(
              existing.id,
              document,
              name: options.name,
              resourceMode: options.overwriteResources ? 'sync' : 'merge',
            );
      if (tables.isNotEmpty) {
        progress.value = _ImportProgressState(
          stage: options.includeTableData
              ? '正在导入数据表结构和数据…'
              : '正在仅导入数据表结构…',
          completed: 0,
          total: tables.length,
        );
        await api.syncTaskTables(
          imported.id,
          tables,
          overwriteRecords: options.includeTableData,
        );
      }
      progress.value = const _ImportProgressState(stage: '正在刷新任务列表…');
      await _refreshTasks();
    } on ApiException catch (error) {
      errorMessage = imported == null
          ? error.message
          : '任务已同步，但数据表同步失败：${error.message}';
    } catch (error) {
      errorMessage = imported == null
          ? error.toString()
          : '任务已同步，但数据表同步失败：$error';
    } finally {
      if (mounted) {
        Navigator.of(context, rootNavigator: true).pop();
      }
      await progressFuture;
      progress.dispose();
      if (mounted) setState(() => _busy = false);
    }
    if (errorMessage != null) {
      _showError(errorMessage);
    }
  }

  Widget _buildImportProgressDialog(
    ValueListenable<_ImportProgressState> progress, {
    required VoidCallback? onCancel,
  }) {
    return AlertDialog(
      title: const Text('导入任务'),
      content: SizedBox(
        width: 380,
        child: ValueListenableBuilder<_ImportProgressState>(
          valueListenable: progress,
          builder: (context, state, _) {
            final value = state.total > 0
                ? (state.completed / state.total).clamp(0.0, 1.0)
                : null;
            return Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(state.stage, style: const TextStyle(fontSize: 12)),
                const SizedBox(height: 12),
                LinearProgressIndicator(value: value),
              ],
            );
          },
        ),
      ),
      actions: [
        if (onCancel != null)
          TextButton(onPressed: onCancel, child: const Text('取消数据表导入')),
      ],
    );
  }

  Future<void> _addTask(String? partitionId, String partitionName) async {
    final nameController = TextEditingController();
    final titleController = TextEditingController();
    final descriptionController = TextEditingController();
    String? nameError;
    final result =
        await showDialog<({String name, String? title, String? description})>(
          context: context,
          builder: (context) => StatefulBuilder(
            builder: (context, setDialogState) => AlertDialog(
              title: const Text('新建任务'),
              content: SizedBox(
                width: 440,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      '所属分区：$partitionName',
                      style: const TextStyle(
                        fontSize: 11,
                        color: Colors.white54,
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: nameController,
                      autofocus: true,
                      decoration: InputDecoration(
                        labelText: '标识名称',
                        helperText:
                            '用于 CLI 和 API 定位任务，建议使用英文或拼音，'
                            '避免空格、斜杠等特殊字符',
                        errorText: nameError,
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: titleController,
                      decoration: const InputDecoration(
                        labelText: '显示标题（可选）',
                        helperText: '仅用于界面展示，可填写中文，不改变标识名称',
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: descriptionController,
                      minLines: 2,
                      maxLines: 4,
                      decoration: const InputDecoration(
                        labelText: '任务描述（可选）',
                        helperText: '简要说明任务用途，便于在任务列表中识别',
                        alignLabelWithHint: true,
                      ),
                    ),
                  ],
                ),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('取消'),
                ),
                FilledButton(
                  onPressed: () {
                    final name = nameController.text.trim();
                    if (name.isEmpty) {
                      setDialogState(() => nameError = '任务名称不能为空');
                      return;
                    }
                    Navigator.pop(context, (
                      name: name,
                      title: titleController.text.trim().isEmpty
                          ? null
                          : titleController.text.trim(),
                      description: descriptionController.text.trim().isEmpty
                          ? null
                          : descriptionController.text.trim(),
                    ));
                  },
                  child: const Text('创建'),
                ),
              ],
            ),
          ),
        );
    nameController.dispose();
    titleController.dispose();
    descriptionController.dispose();
    if (result == null) return;
    setState(() => _busy = true);
    try {
      await _api!.createTask(
        result.name,
        title: result.title,
        description: result.description,
        partitionId: partitionId,
      );
      await _refreshTasks();
      await _ensureCapabilities();
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _quickCreateTask(
    String? partitionId,
    String partitionName,
  ) async {
    final api = _api;
    if (api == null) return;
    final created = await showDialog<TaskSummary>(
      context: context,
      builder: (context) => QuickCreateTaskDialog(
        api: api,
        partitionId: partitionId,
        partitionName: partitionName,
      ),
    );
    if (created == null || !mounted) return;
    setState(
      () => _tasks = [
        created,
        ..._tasks.where((task) => task.id != created.id),
      ],
    );
    await _refreshTasks();
    await _ensureCapabilities();
  }

  Future<void> _addWorkflow() async {
    final task = _task;
    if (task == null) return;
    final name = await _promptText('新建流程', '流程名称');
    if (name == null || name.trim().isEmpty) return;
    setState(() => _busy = true);
    try {
      await _api!.createWorkflow(task.id, name.trim());
      final refreshed = await _api!.getTask(task.id);
      await _refreshTasks();
      if (refreshed.workflows.isNotEmpty) {
        await _selectTask(refreshed, resetBusy: false);
      }
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _ensureCapabilities() async {
    final api = _api;
    if (api == null) return;
    try {
      final capabilities = await api.listCapabilities();
      if (mounted) setState(() => _capabilities = capabilities);
    } catch (_) {
      // Keep the existing palette.
    }
  }

  void _copySelectedNode() {
    final workflow = _workflow;
    final ids = _selectedNodeIds;
    if (workflow == null || ids.isEmpty) return;
    var sequence = 0;
    String nextId() =>
        'copy-${DateTime.now().microsecondsSinceEpoch}-${sequence++}';
    final nodes = <_ClipboardNode>[
      for (final node in workflow.nodes)
        if (ids.contains(node.id) && node.typeKey != 'flow.start')
          _ClipboardNode(
            _snapshotNode(node, nextId),
            _positions[node.id] ?? const Offset(80, 80),
          ),
    ];
    if (nodes.isEmpty) return;
    final copiedIds = {for (final entry in nodes) entry.node['id']!.toString()};
    final connections = <_ClipboardConnection>[
      for (final connection in workflow.connections)
        if (copiedIds.contains(connection.fromNodeId) &&
            copiedIds.contains(connection.toNodeId))
          _ClipboardConnection(
            sourceId: connection.fromNodeId,
            sourceSlotId: connection.fromSlotId,
            targetId: connection.toNodeId,
            targetSlotId: connection.toSlotId,
          ),
    ];
    setState(() {
      _nodeClipboard = _NodeClipboard(nodes, connections);
      _pasteCount = 0;
    });
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text('已复制 ${nodes.length} 个节点'),
        duration: const Duration(milliseconds: 800),
      ),
    );
  }

  Future<void> _autoLayout() async {
    final workflow = _workflow;
    if (workflow == null || _busy) return;
    // Auto layout only updates layoutX/layoutY node properties, which are
    // non-structural; allow it while a workflow or node is running.
    _layout(workflow);
    setState(() {});
    var sequence = 0;
    String nextId() =>
        'layout-${DateTime.now().microsecondsSinceEpoch}-${sequence++}';
    final commands = <Map<String, Object?>>[];
    for (final node in workflow.nodes) {
      final position = _positions[node.id];
      if (position == null) continue;
      final snapshot = _snapshotNode(node, nextId);
      final properties = snapshot['properties'] as Map<String, Object?>;
      final children = (properties['children'] as List?) ?? <dynamic>[];
      children.removeWhere((child) {
        final name = child is Map ? child['name']?.toString() : null;
        return name == 'layoutX' || name == 'layoutY';
      });
      children.addAll([
        {
          'id': nextId(),
          'name': 'layoutX',
          'valueType': 'number',
          'value': position.dx,
          'children': <dynamic>[],
        },
        {
          'id': nextId(),
          'name': 'layoutY',
          'valueType': 'number',
          'value': position.dy,
          'children': <dynamic>[],
        },
      ]);
      commands.add({
        'op': 'set_param_children',
        'nodeId': node.id,
        'path': 'properties',
        'children': children,
      });
    }
    if (commands.isNotEmpty) await _apply(commands);
  }

  Future<void> _pasteNode() async {
    final clipboard = _nodeClipboard;
    if (clipboard == null || clipboard.nodes.isEmpty || _busy) return;
    _pasteCount += 1;
    String nextId() => 'paste-${_uuid.v4()}';
    final idMap = <String, String>{
      for (final entry in clipboard.nodes)
        if (entry.node['typeKey'] != 'flow.start')
          entry.node['id']!.toString(): nextId(),
    };
    final offset = Offset(30.0 * _pasteCount, 30.0 * _pasteCount);
    final commands = <Map<String, Object?>>[];
    final pastedIds = <String>[];
    for (final entry in clipboard.nodes) {
      if (entry.node['typeKey'] == 'flow.start') continue;
      final copied = jsonDecode(jsonEncode(entry.node)) as Map<String, dynamic>;
      final oldId = entry.node['id']!.toString();
      final newId = idMap[oldId]!;
      copied['id'] = newId;
      _remapParamIds(copied['input'], nextId);
      _remapParamIds(copied['output'], nextId);
      final properties = copied['properties'];
      _remapParamIds(properties, nextId);
      _remapParamRefs(copied['input'], idMap);
      _remapParamRefs(copied['output'], idMap);
      _remapParamRefs(properties, idMap);
      for (final key in const ['errorJumpNodeId', 'resumeJumpNodeId']) {
        final value = copied[key]?.toString();
        if (value != null && idMap.containsKey(value)) {
          copied[key] = idMap[value];
        }
      }
      final target = entry.position + offset;
      if (properties is Map<String, dynamic>) {
        final children = (properties['children'] as List?) ?? <dynamic>[];
        children.removeWhere((child) {
          final name = child is Map ? child['name']?.toString() : null;
          return name == 'layoutX' || name == 'layoutY';
        });
        children.addAll([
          {
            'id': nextId(),
            'name': 'layoutX',
            'valueType': 'number',
            'value': target.dx,
            'children': <dynamic>[],
          },
          {
            'id': nextId(),
            'name': 'layoutY',
            'valueType': 'number',
            'value': target.dy,
            'children': <dynamic>[],
          },
        ]);
      }
      commands.add({'op': 'add_node', 'node': copied});
      pastedIds.add(newId);
    }
    for (final connection in clipboard.connections) {
      final sourceId = idMap[connection.sourceId];
      final targetId = idMap[connection.targetId];
      if (sourceId == null || targetId == null) continue;
      commands.add({
        'op': 'connect',
        'connection': {
          'id': 'c-${_uuid.v4()}',
          'sourceId': sourceId,
          'sourceSlotId': connection.sourceSlotId,
          'targetId': targetId,
          'targetSlotId': connection.targetSlotId,
        },
      });
    }
    final result = await _apply(commands);
    if (result != null && pastedIds.isNotEmpty) {
      setState(() {
        _selectedNodeId = pastedIds.first;
        _extraSelectedNodeIds
          ..clear()
          ..addAll(pastedIds.skip(1));
        _showPropertyPanel = true;
      });
    }
  }

  void _remapParamRefs(Object? value, Map<String, String> idMap) {
    if (value is! Map) return;
    final ref = value['ref'];
    if (ref is String && (ref.startsWith('\$') || ref.startsWith('#'))) {
      final match = RegExp(r'^[$#]([^/]+)(.*)$').firstMatch(ref);
      final nodeId = match?.group(1);
      if (nodeId != null && idMap.containsKey(nodeId)) {
        value['ref'] = '\$${idMap[nodeId]}${match!.group(2) ?? ''}';
      }
    }
    final children = value['children'];
    if (children is List) {
      for (final child in children) {
        _remapParamRefs(child, idMap);
      }
    }
  }

  Map<String, Object?> _snapshotNode(
    NodeReadModel node,
    String Function() nextId,
  ) {
    Map<String, Object?> param(ParamReadModel value) => {
      'id': nextId(),
      'name': value.name,
      'valueType': value.type,
      'children': [for (final child in value.children) param(child)],
      if (value.value != null) 'value': value.value,
      if (value.ref != null) 'ref': value.ref,
      if (value.required) 'required': true,
      if (value.description != null && value.description!.isNotEmpty)
        'description': value.description,
    };
    return {
      'id': node.id,
      'typeKey': node.typeKey,
      'name': node.title,
      'version': node.version,
      if (node.description != null) 'description': node.description,
      'input': param(node.input),
      'output': param(node.output),
      'properties': param(node.properties),
      'errorAction': node.errorAction,
      'resumeAction': node.resumeAction,
      if (node.errorJumpNodeId != null) 'errorJumpNodeId': node.errorJumpNodeId,
      if (node.resumeJumpNodeId != null)
        'resumeJumpNodeId': node.resumeJumpNodeId,
    };
  }

  void _remapParamIds(Object? value, String Function() nextId) {
    if (value is! Map) return;
    value['id'] = nextId();
    final children = value['children'];
    if (children is List) {
      for (final child in children) {
        _remapParamIds(child, nextId);
      }
    }
  }

  Future<void> _addNode(
    String typeKey, {
    Offset? worldPosition,
    List<Map<String, Object?>> Function(NodeReadModel node)? commandsBuilder,
  }) async {
    if (_busy) return;
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() => _busy = true);
    try {
      final node = await _api!.createNode(typeKey);
      final id = node['id']?.toString();
      if (id == null) return;
      final readModel = NodeReadModel.fromJson(Map<String, dynamic>.from(node));
      final target = worldPosition ?? _worldCenter();
      final size = typeKey == 'flow.comment'
          ? const Size(commentNodeWidth, commentNodeHeight)
          : const Size(nodeWidth, nodeHeight);
      final topLeft = target - Offset(size.width / 2, size.height / 2);
      final properties = node['properties'];
      if (properties is Map) {
        final children = properties['children'] is List
            ? List<dynamic>.from(properties['children'] as List)
            : <dynamic>[];
        children.removeWhere(
          (child) =>
              child is Map &&
              (child['name'] == 'layoutX' || child['name'] == 'layoutY'),
        );
        children.addAll([
          {
            'id': '$id-layoutX',
            'name': 'layoutX',
            'valueType': 'number',
            'value': topLeft.dx,
            'children': <dynamic>[],
          },
          {
            'id': '$id-layoutY',
            'name': 'layoutY',
            'valueType': 'number',
            'value': topLeft.dy,
            'children': <dynamic>[],
          },
        ]);
        properties['children'] = children;
      }
      if (!mounted) return;
      setState(() {
        _positions[id] = topLeft;
        _busy = false;
      });
      await _apply([
        {'op': 'add_node', 'node': node},
        if (commandsBuilder != null) ...commandsBuilder(readModel),
      ]);
      _editorFocus.requestFocus();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted && _busy) setState(() => _busy = false);
    }
  }

  void _beginNodePlacement(
    String typeKey, {
    String? key,
    List<Map<String, Object?>> Function(NodeReadModel node)? commandsBuilder,
  }) {
    if (_busy) return;
    FocusManager.instance.primaryFocus?.unfocus();
    final placementKey = key ?? typeKey;
    setState(() {
      _placing = _placing?.key == placementKey
          ? null
          : _NodePlacement(
              key: placementKey,
              typeKey: typeKey,
              commandsBuilder: commandsBuilder,
            );
    });
  }

  Future<void> _refreshNodeDefinition(NodeReadModel node) async {
    final api = _api;
    if (api == null || _busy) return;
    if (node.typeKey == 'api.method') {
      final methodId = node.input.child('method')?.value?.toString();
      await _ensureWebApiMethods();
      WebApiMethodModel? method;
      for (final item in _webApiDocument.methods) {
        if (item.id == methodId) {
          method = item;
          break;
        }
      }
      if (method != null) {
        await _apply(_webApiMethodCommands(node, method));
      }
      return;
    }
    setState(() => _busy = true);
    try {
      final fresh = NodeReadModel.fromJson(
        Map<String, dynamic>.from(await api.createNode(node.typeKey)),
      );
      var sequence = 0;
      String nextId() =>
          'refresh-${DateTime.now().microsecondsSinceEpoch}-${sequence++}';
      final commands = <Map<String, Object?>>[
        {
          'op': 'set_param_children',
          'nodeId': node.id,
          'path': 'input',
          'children': _mergeParamChildren(fresh.input, node.input, nextId),
        },
        {
          'op': 'set_param_children',
          'nodeId': node.id,
          'path': 'properties',
          'children': _mergeParamChildren(
            fresh.properties,
            node.properties,
            nextId,
          ),
        },
        {
          'op': 'set_param_children',
          'nodeId': node.id,
          'path': 'output',
          'children': _mergeParamChildren(fresh.output, node.output, nextId),
        },
      ];
      await _apply(commands);
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  List<Map<String, Object?>> _mergeParamChildren(
    ParamReadModel fresh,
    ParamReadModel old,
    String Function() nextId,
  ) {
    final oldByName = {for (final child in old.children) child.name: child};
    final freshNames = {for (final child in fresh.children) child.name};
    return [
      for (final child in fresh.children)
        _mergeParamChild(child, oldByName[child.name], nextId),
      for (final child in old.children)
        if (!freshNames.contains(child.name))
          _paramReadToCommand(child, nextId),
    ];
  }

  Map<String, Object?> _mergeParamChild(
    ParamReadModel fresh,
    ParamReadModel? old,
    String Function() nextId,
  ) {
    final oldByName = {
      for (final child in old?.children ?? const <ParamReadModel>[])
        child.name: child,
    };
    final freshNames = {for (final child in fresh.children) child.name};
    return {
      'id': nextId(),
      'name': fresh.name,
      'valueType': fresh.type,
      'children': [
        for (final child in fresh.children)
          _mergeParamChild(child, oldByName[child.name], nextId),
        for (final child in old?.children ?? const <ParamReadModel>[])
          if (!freshNames.contains(child.name))
            _paramReadToCommand(child, nextId),
      ],
      if (fresh.title != null) 'title': fresh.title,
      if (fresh.description != null) 'description': fresh.description,
      if (fresh.required) 'required': true,
      if (fresh.editor != null) 'editor': fresh.editor,
      if (fresh.options.isNotEmpty) 'options': fresh.options,
      if (fresh.order != null) 'order': fresh.order,
      if (fresh.visible != null) 'visible': fresh.visible,
      if (old?.value != null) 'value': old!.value,
      if (old?.ref != null) 'ref': old!.ref,
      if (old?.defaultValue != null)
        'defaultValue': old!.defaultValue
      else if (fresh.defaultValue != null)
        'defaultValue': fresh.defaultValue,
    };
  }

  Future<void> _deleteNode(String nodeId) async {
    await _apply([
      {'op': 'delete_node', 'nodeId': nodeId},
    ]);
  }

  Future<void> _connect(
    String sourceNodeId,
    String sourceSlotId,
    String targetNodeId,
    String targetSlotId,
  ) async {
    await _apply([
      {
        'op': 'connect',
        'connection': {
          'id': 'c-${_uuid.v4()}',
          'sourceId': sourceNodeId,
          'sourceSlotId': sourceSlotId,
          'targetId': targetNodeId,
          'targetSlotId': targetSlotId,
        },
      },
    ]);
  }

  Future<void> _disconnect(String connectionId) async {
    await _apply([
      {'op': 'disconnect', 'connectionId': connectionId},
    ]);
  }

  Future<void> _reconnectConnection(ConnectionReadModel connection) async {
    final workflow = _workflow;
    if (workflow == null || _busy) return;
    final result = await showDialog<_ConnectionEditResult>(
      context: context,
      builder: (context) => _ConnectionEditDialog(
        nodes: workflow.nodes,
        details: _details,
        sourceId: connection.fromNodeId,
        sourceSlotId: connection.fromSlotId,
        targetId: connection.toNodeId,
        targetSlotId: connection.toSlotId,
      ),
    );
    if (result == null || !mounted) return;
    await _apply([
      {'op': 'disconnect', 'connectionId': connection.id},
      {
        'op': 'connect',
        'connection': {
          'id': connection.id,
          'sourceId': result.sourceId,
          'sourceSlotId': result.sourceSlotId,
          'targetId': result.targetId,
          'targetSlotId': result.targetSlotId,
        },
      },
    ]);
  }

  Future<void> _setParamValue(String nodeId, String path, Object? value) async {
    await _apply([
      {'op': 'set_param_value', 'nodeId': nodeId, 'path': path, 'value': value},
    ], background: true);
  }

  Future<void> _cacheExcelSheetsForNode(
    String nodeId,
    String path,
    List<String> sheets,
  ) async {
    final current =
        _workflow?.node(nodeId)?.input.child('sheet')?.value?.toString() ?? '';
    String? selected;
    if (sheets.isNotEmpty && !sheets.contains(current)) {
      selected = sheets.first;
    }
    await _apply([
      {
        'op': 'set_param_value',
        'nodeId': nodeId,
        'path': 'properties/excelSheetsPath',
        'value': path,
      },
      {
        'op': 'set_param_value',
        'nodeId': nodeId,
        'path': 'properties/excelSheets',
        'value': sheets,
      },
      if (selected != null)
        {
          'op': 'set_param_value',
          'nodeId': nodeId,
          'path': 'input/sheet',
          'value': selected,
        },
    ], background: true);
  }

  Future<void> _setParamRef(String nodeId, String path, String ref) async {
    await _apply([
      {'op': 'set_param_ref', 'nodeId': nodeId, 'path': path, 'ref': ref},
    ], background: true);
  }

  Future<void> _clearParamRef(String nodeId, String path) async {
    await _apply([
      {'op': 'clear_param_ref', 'nodeId': nodeId, 'path': path},
    ], background: true);
  }

  Offset _worldCenter() {
    final local = Offset(_canvasSize.width / 2, _canvasSize.height / 2);
    return (local - _pan) / _scale;
  }

  Offset _toWorld(Offset local) => (local - _pan) / _scale;

  String? _hitCommentResize(Offset world) {
    final workflow = _workflow;
    if (workflow == null) return null;
    for (final node in workflow.nodes.reversed) {
      if (node.typeKey != 'flow.comment') continue;
      final position = _positions[node.id];
      if (position == null) continue;
      final rect = _nodeRectFor(node, position);
      final handle = Offset(rect.right - 10, rect.bottom - 10);
      if ((world - handle).distance <= 18) return node.id;
    }
    return null;
  }

  _Hit? _hitTest(Offset local) {
    final workflow = _workflow;
    if (workflow == null) return null;
    final world = _toWorld(local);
    for (final node in workflow.nodes.reversed) {
      final position = _positions[node.id];
      if (position == null) continue;
      final rect = _nodeRectFor(node, position);

      final outputs = nodeOutputSlots(node, _details);
      for (var index = 0; index < outputs.length; index += 1) {
        final anchor = outputSlotAnchor(rect, index, outputs.length);
        if ((world - anchor).distance <= 14) {
          return _Hit.slot(node.id, outputs[index].id, true);
        }
      }

      final inputs = nodeInputSlots(node, _details);
      if (inputs.isNotEmpty) {
        final anchor = inputSlotAnchor(rect);
        if ((world - anchor).distance <= 14) {
          return _Hit.slot(node.id, inputs.first.id, false);
        }
      }

      if (rect.contains(world)) return _Hit.node(node.id);
    }
    return null;
  }

  void _handleCanvasSecondaryTap(TapUpDetails details) {
    if (_pending != null || _placingNodeType != null) {
      setState(() {
        _pending = null;
        _pendingCursor = null;
        _placing = null;
      });
      return;
    }
    final workflow = _workflow;
    if (workflow == null || _busy) return;
    final local = details.localPosition;
    final hit = _hitTest(local);
    final nodeAction = _hitNodeAction(workflow, local);
    if (hit?.isNode == true || nodeAction != null) {
      final node = workflow.node(hit?.nodeId ?? nodeAction!.nodeId);
      if (node != null) {
        unawaited(_showNodeContextMenu(node, local));
        return;
      }
    }
    final onResultAction = _hitResultAction(workflow, local) != null;
    final onConnection =
        hitConnection(workflow, _positions, _details, _toWorld(local)) != null;
    if (hit != null || onResultAction || onConnection) return;
    unawaited(_showCanvasContextMenu(details.globalPosition));
  }

  Future<void> _showCanvasContextMenu(Offset globalPosition) async {
    final overlay =
        Overlay.of(context).context.findRenderObject() as RenderBox?;
    if (overlay == null) return;
    final anchor = overlay.globalToLocal(globalPosition);
    final selected = await showMenu<String>(
      context: context,
      position: RelativeRect.fromLTRB(
        anchor.dx,
        anchor.dy,
        overlay.size.width - anchor.dx,
        overlay.size.height - anchor.dy,
      ),
      items: const [
        PopupMenuItem(
          value: 'auto-layout-vertical',
          height: 36,
          child: Row(
            children: [
              Icon(Icons.account_tree_outlined, size: 18),
              SizedBox(width: 8),
              Text('自动重排节点（垂直优先）', style: TextStyle(fontSize: 12)),
            ],
          ),
        ),
      ],
    );
    if (!mounted) return;
    if (selected == 'auto-layout-vertical') {
      await _autoLayout();
    }
  }

  void _handleTap(Offset local) {
    final workflow = _workflow;
    final placement = _placing;
    if (placement != null) {
      final hit = _hitTest(local);
      final connectionId = workflow == null
          ? null
          : hitConnection(workflow, _positions, _details, _toWorld(local));
      final action = workflow == null ? null : _hitNodeAction(workflow, local);
      final resultAction = workflow == null
          ? null
          : _hitResultAction(workflow, local);
      if (hit == null &&
          connectionId == null &&
          action == null &&
          resultAction == null) {
        final worldPosition = _toWorld(local);
        setState(() => _placing = null);
        unawaited(
          _addNode(
            placement.typeKey,
            worldPosition: worldPosition,
            commandsBuilder: placement.commandsBuilder,
          ),
        );
        return;
      }
      setState(() => _placing = null);
    }
    final resultAction = workflow == null
        ? null
        : _hitResultAction(workflow, local);
    if (resultAction != null) {
      _handleResultAction(resultAction);
      return;
    }
    final action = workflow == null ? null : _hitNodeAction(workflow, local);
    if (action != null) {
      _handleNodeAction(action);
      return;
    }
    final hit = _hitTest(local);
    _editorFocus.requestFocus();
    if (hit == null) {
      final connectionId = workflow == null
          ? null
          : hitConnection(workflow, _positions, _details, _toWorld(local));
      setState(() {
        _selectedNodeId = null;
        _extraSelectedNodeIds.clear();
        _selectedConnectionId = connectionId;
        _pending = null;
        _showPropertyPanel = true;
      });
      return;
    }
    if (hit.isNode) {
      final pending = _pending;
      final target = workflow?.node(hit.nodeId);
      if (pending != null && target != null && pending.nodeId != hit.nodeId) {
        final inputs = nodeInputSlots(target, _details);
        if (inputs.isNotEmpty) {
          setState(() {
            _pending = null;
            _pendingCursor = null;
            _selectedNodeId = hit.nodeId;
            _selectedConnectionId = null;
            _showPropertyPanel = true;
          });
          unawaited(
            _connect(
              pending.nodeId,
              pending.slotId,
              hit.nodeId,
              inputs.first.id,
            ),
          );
          return;
        }
      }
      final additive =
          HardwareKeyboard.instance.isControlPressed ||
          HardwareKeyboard.instance.isShiftPressed;
      setState(() {
        if (additive) {
          if (_selectedNodeId == hit.nodeId) {
            if (_extraSelectedNodeIds.isNotEmpty) {
              final next = _extraSelectedNodeIds.first;
              _extraSelectedNodeIds.remove(next);
              _selectedNodeId = next;
            }
          } else if (!_extraSelectedNodeIds.remove(hit.nodeId)) {
            _extraSelectedNodeIds.add(hit.nodeId);
          }
        } else {
          _extraSelectedNodeIds.clear();
          _selectedNodeId = hit.nodeId;
        }
        _selectedConnectionId = null;
        _pending = null;
        _pendingCursor = null;
        _showPropertyPanel = true;
      });
      return;
    }
    if (hit.isOutput) {
      setState(() {
        _pending = _PendingConnection(hit.nodeId, hit.slotId!);
        _pendingCursor = _toWorld(local);
        _selectedNodeId = hit.nodeId;
        _selectedConnectionId = null;
        _showPropertyPanel = true;
      });
      return;
    }
    final pending = _pending;
    if (pending != null && pending.nodeId != hit.nodeId) {
      setState(() {
        _pending = null;
        _pendingCursor = null;
      });
      unawaited(
        _connect(pending.nodeId, pending.slotId, hit.nodeId, hit.slotId!),
      );
    } else {
      setState(() {
        _selectedNodeId = hit.nodeId;
        _selectedConnectionId = null;
        _showPropertyPanel = true;
      });
    }
  }

  Rect? _boxSelectionRect() {
    final start = _boxSelectStart;
    final current = _boxSelectCurrent;
    if (start == null || current == null) return null;
    return Rect.fromPoints(start, current);
  }

  ({String nodeId, String action})? _hitResultAction(
    WorkflowReadModel workflow,
    Offset local,
  ) {
    final run = _run;
    if (run == null) return null;
    final world = _toWorld(local);
    final states = run.displayNodeStates;
    for (final node in workflow.nodes) {
      if (node.typeKey == 'flow.comment') continue;
      final state = states[node.id];
      if (state == null || state.status == 'pending') continue;
      final position = _positions[node.id];
      if (position == null) continue;
      final card = resultCardRect(_nodeRectFor(node, position));
      if (!card.contains(world)) continue;
      final view = Offset(card.right - 46, card.top + 16);
      if ((world - view).distance <= 11) {
        return (nodeId: node.id, action: 'view');
      }
      final copy = Offset(card.right - 22, card.top + 16);
      if ((world - copy).distance <= 11) {
        return (nodeId: node.id, action: 'copy');
      }
    }
    return null;
  }

  Future<void> _handleResultAction(
    ({String nodeId, String action}) action,
  ) async {
    final state = _run?.displayNodeStates[action.nodeId];
    if (state == null) return;
    final text = state.error?.isNotEmpty == true
        ? state.error!
        : state.output == null
        ? ''
        : const JsonEncoder.withIndent('  ').convert(state.output);
    if (action.action == 'view') {
      final node = _workflow?.node(action.nodeId);
      await NodeResultDialog.show(
        context,
        title: node?.title ?? action.nodeId,
        status: state.status,
        text: text,
      );
      return;
    }
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text('已复制节点结果'),
        duration: Duration(milliseconds: 900),
      ),
    );
  }

  ({String nodeId, bool menu, Offset position})? _hitNodeAction(
    WorkflowReadModel workflow,
    Offset local,
  ) {
    final world = _toWorld(local);
    for (final node in workflow.nodes) {
      if (node.typeKey == 'flow.comment') continue;
      final position = _positions[node.id];
      if (position == null) continue;
      final rect = _nodeRectFor(node, position);
      if (!rect.inflate(8).contains(world)) continue;
      final play = Offset(rect.right - 48, rect.top + 16);
      if ((world - play).distance <= 11) {
        return (nodeId: node.id, menu: false, position: local);
      }
      if (node.typeKey == 'flow.start') continue;
      final menu = Offset(rect.right - 22, rect.top + 16);
      if ((world - menu).distance <= 11) {
        return (nodeId: node.id, menu: true, position: local);
      }
    }
    return null;
  }

  Future<void> _handleNodeAction(
    ({String nodeId, bool menu, Offset position}) action,
  ) async {
    final node = _workflow?.node(action.nodeId);
    if (node == null) return;
    if (!action.menu) {
      setState(() {
        _selectedNodeId = action.nodeId;
        _extraSelectedNodeIds.clear();
        _selectedConnectionId = null;
        _pending = null;
        _pendingCursor = null;
        _showPropertyPanel = true;
      });
      if (_runningNodeId == action.nodeId) {
        await _stopSingleNode(action.nodeId);
      } else {
        await _runSingleNode(action.nodeId);
      }
      return;
    }
    await _showNodeContextMenu(node, action.position);
  }

  Future<void> _showNodeContextMenu(
    NodeReadModel node,
    Offset localPosition,
  ) async {
    setState(() {
      _selectedNodeId = node.id;
      _extraSelectedNodeIds.clear();
      _selectedConnectionId = null;
      _pending = null;
      _pendingCursor = null;
      _showPropertyPanel = true;
    });
    var anchor = localPosition;
    final canvasBox =
        _canvasKey.currentContext?.findRenderObject() as RenderBox?;
    final overlay =
        Overlay.of(context).context.findRenderObject() as RenderBox?;
    if (canvasBox != null && overlay != null) {
      anchor = overlay.globalToLocal(canvasBox.localToGlobal(anchor));
    }
    final selected = await showMenu<String>(
      context: context,
      position: RelativeRect.fromLTRB(
        anchor.dx,
        anchor.dy + 12,
        (overlay?.size.width ?? 0) - anchor.dx,
        (overlay?.size.height ?? 0) - anchor.dy - 12,
      ),
      items: [
        const PopupMenuItem(
          value: 'insert-mention',
          height: 36,
          child: Row(
            children: [
              Icon(Icons.chat_bubble_outline, size: 18),
              SizedBox(width: 8),
              Text('插入引用到 AI 对话', style: TextStyle(fontSize: 12)),
            ],
          ),
        ),
        const PopupMenuItem(
          value: 'run',
          height: 36,
          child: Row(
            children: [
              Icon(Icons.play_arrow, size: 18),
              SizedBox(width: 8),
              Text('运行流程', style: TextStyle(fontSize: 12)),
            ],
          ),
        ),
        PopupMenuItem(
          value: 'ignore',
          height: 36,
          child: Row(
            children: [
              const Icon(Icons.visibility_off_outlined, size: 18),
              const SizedBox(width: 8),
              Text(
                node.errorAction == 'ignore' ? '恢复错误处理' : '忽略此节点错误',
                style: const TextStyle(fontSize: 12),
              ),
            ],
          ),
        ),
        const PopupMenuItem(
          value: 'refresh',
          height: 36,
          child: Row(
            children: [
              Icon(Icons.sync, size: 18),
              SizedBox(width: 8),
              Text('更新节点定义', style: TextStyle(fontSize: 12)),
            ],
          ),
        ),
        const PopupMenuItem(
          value: 'delete',
          height: 36,
          child: Row(
            children: [
              Icon(Icons.delete_outline, size: 18),
              SizedBox(width: 8),
              Text('删除节点', style: TextStyle(fontSize: 12)),
            ],
          ),
        ),
      ],
    );
    switch (selected) {
      case 'insert-mention':
        _insertNodeReferenceToChat(node);
        break;
      case 'run':
        await _runSingleNode(node.id);
        break;
      case 'ignore':
        await _apply([
          {
            'op': 'update_node',
            'nodeId': node.id,
            'errorAction': node.errorAction == 'ignore' ? 'pause' : 'ignore',
          },
        ]);
        break;
      case 'refresh':
        await _refreshNodeDefinition(node);
        break;
      case 'delete':
        await _deleteNode(node.id);
        break;
    }
  }

  void _insertNodeReferenceToChat(NodeReadModel node) {
    final markdown = nodeMentionMarkdown(node);
    if (!_showAuthoringChat) {
      setState(() => _showAuthoringChat = true);
    }
    _authoringChatComposer.insertMentionMarkdown(markdown);
  }

  Future<void> _runSingleNode(String nodeId) async {
    final api = _api;
    final task = _task;
    final workflow = _workflow;
    if (api == null ||
        task == null ||
        workflow == null ||
        _runBusy ||
        _runningNodeId != null) {
      return;
    }
    if (_run?.isRunning == true && !_historicalRun) {
      _showError('流程正在运行，请先暂停或停止后再单独运行节点');
      return;
    }
    setState(() {
      _runningNodeId = nodeId;
      _runBusy = true;
    });
    try {
      final run = await api.runNode(task.id, workflow.workflowId, nodeId);
      if (!mounted) return;
      setState(() {
        _run = run;
        _historicalRun = false;
        _selectedNodeId = nodeId;
        _showPropertyPanel = true;
      });
    } on ApiException catch (error) {
      _showError(error.message);
    } finally {
      if (mounted) {
        setState(() {
          _runningNodeId = null;
          _runBusy = false;
        });
      }
    }
  }

  Future<void> _stopSingleNode(String nodeId) async {
    final api = _api;
    final task = _task;
    final workflow = _workflow;
    if (api == null || task == null || workflow == null) return;
    try {
      await api.stopNodeRun(task.id, workflow.workflowId, nodeId);
    } on ApiException catch (error) {
      _showError(error.message);
    }
  }

  void _handleCanvasPointerSignal(PointerSignalEvent event) {
    if (event is PointerScaleEvent) {
      _zoomCanvasAt(event.localPosition, event.scale);
      return;
    }
    if (event is! PointerScrollEvent) return;
    if (HardwareKeyboard.instance.isControlPressed) {
      final factor = event.scrollDelta.dy > 0 ? 0.9 : 1.1;
      _zoomCanvasAt(event.localPosition, factor);
      return;
    }
    setState(() {
      _pan -= event.scrollDelta;
    });
  }

  void _zoomCanvasAt(Offset local, double factor) {
    if (!factor.isFinite || factor <= 0) return;
    final next = (_scale * factor).clamp(0.3, 2.2).toDouble();
    if (next == _scale) return;
    setState(() {
      _pan = local - (local - _pan) * (next / _scale);
      _scale = next;
    });
  }

  void _handleMiddlePanDown(PointerDownEvent event) {
    if (event.buttons != kMiddleMouseButton) return;
    _middlePanPointer = event.pointer;
    _middlePanStart = event.localPosition;
    _middlePanOrigin = _pan;
  }

  void _handleMiddlePanMove(PointerMoveEvent event) {
    if (_middlePanPointer != event.pointer) return;
    final start = _middlePanStart;
    final origin = _middlePanOrigin;
    if (start == null || origin == null) return;
    setState(() {
      _pan = origin + (event.localPosition - start);
    });
  }

  void _handleMiddlePanUp(PointerUpEvent event) {
    if (_middlePanPointer != event.pointer) return;
    _middlePanPointer = null;
    _middlePanStart = null;
    _middlePanOrigin = null;
  }

  void _handlePanStart(DragStartDetails details) {
    _gestureStartFocal = details.localPosition;
    _gestureStartPan = _pan;
    _gestureStartPositions = Map<String, Offset>.from(_positions);
    final resizeId = _hitCommentResize(_toWorld(details.localPosition));
    if (resizeId != null) {
      final node = _workflow?.node(resizeId);
      if (node != null) {
        _resizeNodeId = resizeId;
        _resizeStartFocal = details.localPosition;
        _resizeStartSize = _commentSizeFor(node);
        _dragNodeId = null;
        setState(() {
          _selectedNodeId = resizeId;
          _selectedConnectionId = null;
          _showPropertyPanel = true;
        });
        return;
      }
    }
    final hit = _hitTest(details.localPosition);
    if (HardwareKeyboard.instance.isShiftPressed && hit == null) {
      _boxSelecting = true;
      _boxSelectStart = _toWorld(details.localPosition);
      _boxSelectCurrent = _boxSelectStart;
      _dragNodeId = null;
      setState(() {});
      return;
    }
    _dragNodeId = hit != null && hit.isNode ? hit.nodeId : null;
  }

  void _handlePanUpdate(DragUpdateDetails details) {
    final resizeId = _resizeNodeId;
    if (resizeId != null) {
      final start = _resizeStartFocal;
      final size = _resizeStartSize;
      if (start == null || size == null) return;
      final delta = (details.localPosition - start) / _scale;
      setState(() {
        _commentSizeOverrides[resizeId] = Size(
          math.max(commentMinWidth, size.width + delta.dx),
          math.max(commentMinHeight, size.height + delta.dy),
        );
      });
      return;
    }
    if (_boxSelecting) {
      setState(() {
        _boxSelectCurrent = _toWorld(details.localPosition);
      });
      return;
    }
    final dragNodeId = _dragNodeId;
    if (dragNodeId != null) {
      final start = _gestureStartPositions[dragNodeId];
      if (start == null) return;
      final delta = (details.localPosition - _gestureStartFocal) / _scale;
      setState(() {
        _positions[dragNodeId] = start + delta;
      });
      return;
    }
    setState(() {
      _pan = _gestureStartPan + (details.localPosition - _gestureStartFocal);
    });
  }

  void _handlePanEnd(DragEndDetails details) {
    final resizeId = _resizeNodeId;
    if (resizeId != null) {
      final size = _commentSizeOverrides[resizeId];
      _resizeNodeId = null;
      _resizeStartFocal = null;
      _resizeStartSize = null;
      if (size != null) unawaited(_persistCommentSize(resizeId, size));
      return;
    }
    if (_boxSelecting) {
      final rect = _boxSelectionRect();
      _boxSelecting = false;
      _boxSelectStart = null;
      _boxSelectCurrent = null;
      if (rect != null && _workflow != null) {
        final hitIds = <String>[
          for (final node in _workflow!.nodes)
            if (_positions[node.id] != null &&
                rect.overlaps(_nodeRectFor(node, _positions[node.id]!)))
              node.id,
        ];
        setState(() {
          _extraSelectedNodeIds.clear();
          _selectedNodeId = hitIds.isEmpty ? null : hitIds.first;
          _extraSelectedNodeIds.addAll(hitIds.skip(1));
        });
      } else {
        setState(() {});
      }
      return;
    }
    final nodeId = _dragNodeId;
    _dragNodeId = null;
    final position = nodeId == null ? null : _positions[nodeId];
    final node = nodeId == null ? null : _workflow?.node(nodeId);
    if (node == null || position == null) return;
    var sequence = 0;
    String nextId() =>
        '${node.id}-layout-${DateTime.now().microsecondsSinceEpoch}-${sequence++}';
    final children = <Map<String, Object?>>[
      for (final child in node.properties.children)
        if (child.name != 'layoutX' && child.name != 'layoutY')
          {
            ..._paramReadToCommand(child, nextId),
            if (child.value != null) 'value': child.value,
            if (child.ref != null) 'ref': child.ref,
          },
      {
        'id': nextId(),
        'name': 'layoutX',
        'valueType': 'number',
        'value': position.dx,
        'children': <Object?>[],
      },
      {
        'id': nextId(),
        'name': 'layoutY',
        'valueType': 'number',
        'value': position.dy,
        'children': <Object?>[],
      },
    ];
    unawaited(
      _apply([
        {
          'op': 'set_param_children',
          'nodeId': node.id,
          'path': 'properties',
          'children': children,
        },
      ]),
    );
  }

  Future<void> _persistCommentSize(String nodeId, Size size) async {
    await _apply([
      {
        'op': 'set_param_value',
        'nodeId': nodeId,
        'path': 'properties/width',
        'value': size.width,
      },
      {
        'op': 'set_param_value',
        'nodeId': nodeId,
        'path': 'properties/height',
        'value': size.height,
      },
    ], background: true);
    if (!mounted) return;
    setState(() {
      _commentSizeOverrides.remove(nodeId);
    });
  }

  void _showError(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  Future<String?> _promptText(
    String title,
    String hint, {
    String? initial,
  }) async {
    final controller = TextEditingController(text: initial);
    final result = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: TextField(
          controller: controller,
          autofocus: true,
          decoration: InputDecoration(hintText: hint),
          onSubmitted: (value) => Navigator.pop(context, value),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, controller.text),
            child: const Text('确定'),
          ),
        ],
      ),
    );
    controller.dispose();
    return result;
  }

  Future<_WorkflowMetadataInput?> _promptWorkflowMetadata({
    required String title,
    required String nameInitial,
    required String descriptionInitial,
  }) async {
    final nameController = TextEditingController(text: nameInitial);
    final descriptionController = TextEditingController(
      text: descriptionInitial,
    );
    final result = await showDialog<_WorkflowMetadataInput>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: SizedBox(
          width: 420,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                controller: nameController,
                autofocus: true,
                decoration: const InputDecoration(
                  labelText: '流程名称',
                  hintText: '请输入流程名称',
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: descriptionController,
                minLines: 2,
                maxLines: 5,
                decoration: const InputDecoration(
                  labelText: '流程描述',
                  hintText: '可选，说明流程用途',
                ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(
              context,
              _WorkflowMetadataInput(
                name: nameController.text,
                description: descriptionController.text,
              ),
            ),
            child: const Text('确定'),
          ),
        ],
      ),
    );
    nameController.dispose();
    descriptionController.dispose();
    return result;
  }

  @override
  Widget build(BuildContext context) {
    if (_api == null) return _buildSetup();
    if (_showTaskList) {
      return Scaffold(
        body: TaskWorkspacePage(
          tasks: _tasks,
          partitions: _partitions,
          initialQuery: _taskQuery,
          initialPartition: _taskPartitionFilter,
          onQueryChanged: (value) => _taskQuery = value,
          onPartitionChanged: _handlePartitionChanged,
          busy: _busy,
          onRefresh: _boot,
          onOpenDataDirectory: () => unawaited(_openDataDirectory()),
          onGlobalSettings: _showGlobalTaskSettings,
          onWebApiManager: _showWebApiManager,
          onMcpManager: _showMcpManager,
          onComponentManager: _showComponentManager,
          onFeatureLibrary: _showFeatureLibrary,
          onQuickCreate: _quickCreateTask,
          onCreate: _addTask,
          onImport: _importTask,
          onOpen: _openTask,
          onCopy: _duplicateTask,
          onMove: _moveTask,
          onTables: _showTaskTables,
          onVariables: _showTaskVariables,
          onRun: _runTask,
          onPause: _pauseTask,
          onResume: _resumeTask,
          onStop: _stopTask,
          onOutput: _showTaskOutput,
          onSettings: _showTaskSettings,
          onExport: _showTaskExport,
          onReorder: _reorderTasks,
          onCreatePartition: _createPartition,
          onUpdatePartition: _updatePartition,
          onDeletePartition: _deletePartition,
          onDelete: _deleteTask,
        ),
      );
    }
    return CallbackShortcuts(
      bindings: _editorFocus.hasPrimaryFocus
          ? {
              const SingleActivator(
                LogicalKeyboardKey.keyC,
                control: true,
              ): () =>
                  _copySelectedNode(),
              const SingleActivator(
                LogicalKeyboardKey.keyV,
                control: true,
              ): () =>
                  _pasteNode(),
              const SingleActivator(
                LogicalKeyboardKey.keyZ,
                control: true,
              ): () =>
                  _undoLast(),
              const SingleActivator(
                LogicalKeyboardKey.keyZ,
                control: true,
                shift: true,
              ): () =>
                  _redoLast(),
              const SingleActivator(
                LogicalKeyboardKey.keyY,
                control: true,
              ): () =>
                  _redoLast(),
              const SingleActivator(LogicalKeyboardKey.escape): _clearSelection,
              const SingleActivator(LogicalKeyboardKey.delete):
                  _deleteSelection,
            }
          : const <ShortcutActivator, VoidCallback>{},
      child: Focus(
        focusNode: _editorFocus,
        autofocus: true,
        child: Scaffold(
          body: Stack(
            children: [
              Positioned.fill(child: _buildCenter()),
              if (_showAuthoringChat &&
                  _api != null &&
                  _task != null &&
                  _workflow != null)
                Positioned(
                  top: 60,
                  left: 8,
                  bottom: 8,
                  width: _authoringChatWidth,
                  child: _floatingPanel(
                    child: AuthoringChatPanel(
                      key: ValueKey('${_task!.id}/${_workflow!.workflowId}'),
                      api: _api!,
                      taskId: _task!.id,
                      taskName: _task!.name,
                      taskTitle: _task!.displayName,
                      workflowId: _workflow!.workflowId,
                      workflowName: _workflow!.name,
                      currentRevision: _workflow!.revision,
                      selectedNodeId: _selectedNodeId,
                      selectedNodeName: _selectedNodeId == null
                          ? null
                          : _workflow!.node(_selectedNodeId!)?.title,
                      selectedNodeType: _selectedNodeId == null
                          ? null
                          : _workflow!.node(_selectedNodeId!)?.typeKey,
                      composerController: _authoringChatComposer,
                      nodes: _workflow!.nodes,
                      workflows: _task!.workflows,
                      initialSessionId:
                          _authoringSessions['${_task!.id}/${_workflow!.workflowId}'],
                      onSessionReady: (sessionId) {
                        _authoringSessions['${_task!.id}/${_workflow!.workflowId}'] =
                            sessionId;
                      },
                      onClose: () => setState(_hideAuthoringChat),
                      onDirectAction: () async {
                        await _refreshTasks();
                        if (!mounted) return;
                        final task = _task;
                        final workflow = _workflow;
                        if (task == null) return;
                        final stillExists =
                            workflow != null &&
                            task.workflows.any(
                              (item) => item.id == workflow.workflowId,
                            );
                        if (stillExists) {
                          await _reloadWorkflow();
                        } else {
                          await _selectTask(task);
                        }
                        _uiSync
                          ..dataChanged()
                          ..workflowChanged()
                          ..taskChanged();
                      },
                      onApplied: (revision, focusNodeId, focusConnectionId) {
                        unawaited(
                          _applyAndFocus(
                            revision,
                            focusNodeId,
                            focusConnectionId,
                          ),
                        );
                      },
                      onHighlight: _highlightPlanTargets,
                      onSelectTargets: _selectPlanTargets,
                    ),
                  ),
                ),
              if (_showWorkflowPanel && _task != null)
                Positioned(
                  top: 60,
                  left: _secondaryLeftPanelLeft,
                  bottom: 8,
                  width: _leftPanelWidth,
                  child: _floatingPanel(child: _buildWorkflowListPanel()),
                ),
              if (_showNodePanel)
                Positioned(
                  top: 60,
                  left: _secondaryLeftPanelLeft,
                  bottom: 8,
                  width: _leftPanelWidth,
                  child: _floatingPanel(child: _buildLeftPanel()),
                ),
              if (_showDataPanel && _api != null && _task != null)
                Positioned(
                  top: 60,
                  left: _secondaryLeftPanelLeft,
                  bottom: 8,
                  width: _dataPanelWidth,
                  child: _floatingPanel(
                    child: TaskDataPanel(
                      api: _api!,
                      task: _task!,
                      uiSync: _uiSync,
                      onClose: () => setState(() => _showDataPanel = false),
                    ),
                  ),
                ),
              if (_showResourcesPanel && _api != null && _task != null)
                Positioned(
                  top: 60,
                  left: _secondaryLeftPanelLeft,
                  bottom: 8,
                  width: _leftPanelWidth,
                  child: _floatingPanel(
                    child: TaskResourcesPanel(
                      api: _api!,
                      task: _task!,
                      initialTab: _resourceTab,
                      onClose: () =>
                          setState(() => _showResourcesPanel = false),
                      onTaskChanged: (task) {
                        setState(() => _task = task);
                        _refreshTasks();
                      },
                    ),
                  ),
                ),
              if (_showPropertyPanel)
                Positioned(
                  top: 60,
                  right: 8,
                  bottom: 8,
                  width: _propertyPanelWidth,
                  child: _floatingPanel(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Padding(
                          padding: const EdgeInsets.fromLTRB(16, 8, 8, 8),
                          child: Row(
                            children: [
                              const Text(
                                '属性',
                                style: TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                              const Spacer(),
                              IconButton(
                                tooltip: '关闭属性面板',
                                onPressed: () =>
                                    setState(() => _showPropertyPanel = false),
                                icon: const Icon(Icons.close, size: 16),
                              ),
                            ],
                          ),
                        ),
                        const Divider(height: 1),
                        Expanded(child: _buildRightPanel()),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  void _clearSelection() {
    if (_pending == null &&
        _placingNodeType == null &&
        _selectedNodeId == null &&
        _selectedConnectionId == null) {
      return;
    }
    setState(() {
      _pending = null;
      _placing = null;
      _selectedNodeId = null;
      _extraSelectedNodeIds.clear();
      _selectedConnectionId = null;
    });
  }

  Future<void> _deleteSelection() async {
    if (_busy) return;
    final connectionId = _selectedConnectionId;
    if (connectionId != null) {
      setState(() => _selectedConnectionId = null);
      await _disconnect(connectionId);
      return;
    }
    final nodeIds = _selectedNodeIds.toList();
    if (nodeIds.isNotEmpty) {
      setState(() {
        _selectedNodeId = null;
        _extraSelectedNodeIds.clear();
      });
      for (final nodeId in nodeIds) {
        await _deleteNode(nodeId);
      }
    }
  }

  Widget _buildSetup() {
    return Scaffold(
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 520),
          child: Card(
            margin: const EdgeInsets.all(24),
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    'DataMarten Editor',
                    style: TextStyle(fontSize: 24, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 8),
                  const Text('连接本地 DataMarten Runtime。启动参数会打印 URL 和 Token。'),
                  const SizedBox(height: 16),
                  TextField(
                    controller: _apiController,
                    decoration: const InputDecoration(
                      labelText: 'API 地址',
                      hintText: 'http://127.0.0.1:8768',
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _tokenController,
                    decoration: const InputDecoration(labelText: 'Token'),
                  ),
                  const SizedBox(height: 16),
                  if (_connectionError != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Text(
                        _connectionError!,
                        style: const TextStyle(color: Colors.redAccent),
                      ),
                    ),
                  FilledButton(
                    onPressed: _busy
                        ? null
                        : () async {
                            final api = _apiController.text.trim();
                            final token = _tokenController.text.trim();
                            if (api.isEmpty || token.isEmpty) {
                              setState(
                                () => _connectionError = '请填写 API 地址和 Token',
                              );
                              return;
                            }
                            setState(() {
                              _api = DataMartenApi(baseUrl: api, token: token);
                              _busy = true;
                            });
                            await _boot();
                          },
                    child: Text(_busy ? '连接中…' : '连接'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildLeftPanel() {
    unawaited(_ensureWebApiMethods());
    unawaited(_ensureMcpDocument());
    final query = _nodeQuery.trim().toLowerCase();
    final filtered = _capabilities.where((capability) {
      if (capability.typeKey == 'api.method' ||
          capability.typeKey == 'mcp.call') {
        return false;
      }
      if (query.isEmpty) return true;
      return capability.title.toLowerCase().contains(query) ||
          capability.typeKey.toLowerCase().contains(query);
    });
    final grouped = <String, List<CapabilitySummary>>{};
    for (final capability in filtered) {
      grouped
          .putIfAbsent(capability.category ?? 'other', () => [])
          .add(capability);
    }
    if (query.isEmpty) {
      grouped.putIfAbsent('component', () => []);
    }
    final categories = grouped.keys.toList()
      ..sort((left, right) {
        final leftRank = _nodeCategoryRank(left);
        final rightRank = _nodeCategoryRank(right);
        if (leftRank != rightRank) return leftRank.compareTo(rightRank);
        return left.compareTo(right);
      });
    final webApiProviders = <WebApiProviderModel>[];
    final webApiMethods = <String, List<WebApiMethodModel>>{};
    for (final provider in _webApiDocument.providers) {
      final methods = _webApiDocument.methods
          .where((method) => method.providerId == provider.id)
          .where((method) {
            if (query.isEmpty) return true;
            return provider.name.toLowerCase().contains(query) ||
                method.name.toLowerCase().contains(query) ||
                (method.title ?? '').toLowerCase().contains(query) ||
                method.path.toLowerCase().contains(query);
          })
          .toList();
      if (methods.isEmpty) continue;
      webApiProviders.add(provider);
      webApiMethods[provider.id] = methods;
    }
    final mcpServers = <McpServerModel>[];
    final mcpTools = <String, List<McpToolModel>>{};
    for (final server in _mcpDocument.servers.where(
      (server) => server.enabled,
    )) {
      final tools = _mcpDocument.toolsFor(server.id).where((tool) {
        if (query.isEmpty) return true;
        return server.name.toLowerCase().contains(query) ||
            tool.name.toLowerCase().contains(query) ||
            (tool.title ?? '').toLowerCase().contains(query) ||
            (tool.description ?? '').toLowerCase().contains(query);
      }).toList();
      if (tools.isEmpty) continue;
      mcpServers.add(server);
      mcpTools[server.id] = tools;
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 8, 4),
          child: Row(
            children: [
              const Text(
                '节点',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
              ),
              const Spacer(),
              IconButton(
                tooltip: '关闭节点面板',
                onPressed: () => setState(() => _showNodePanel = false),
                icon: const Icon(Icons.close, size: 16),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
          child: TextField(
            controller: _nodeSearchController,
            onChanged: (value) {
              setState(() {
                _nodeQuery = value;
                final query = value.trim().toLowerCase();
                if (query.isEmpty) return;
                for (final capability in _capabilities) {
                  if (capability.title.toLowerCase().contains(query) ||
                      capability.typeKey.toLowerCase().contains(query)) {
                    final category = capability.category ?? 'other';
                    _expandedNodeCategories.add(category);
                    final subcategory = capability.subcategory;
                    if (subcategory != null && subcategory.isNotEmpty) {
                      _expandedNodeSubcategories.add('$category/$subcategory');
                    }
                  }
                }
                for (final provider in _webApiDocument.providers) {
                  if (provider.name.toLowerCase().contains(query) ||
                      _webApiDocument.methods.any(
                        (method) =>
                            method.providerId == provider.id &&
                            ((method.title ?? '').toLowerCase().contains(
                                  query,
                                ) ||
                                method.name.toLowerCase().contains(query) ||
                                method.path.toLowerCase().contains(query)),
                      )) {
                    _expandedNodeCategories.add(
                      'webapi-provider:${provider.id}',
                    );
                  }
                }
                for (final server in _mcpDocument.servers) {
                  if (server.name.toLowerCase().contains(query) ||
                      _mcpDocument
                          .toolsFor(server.id)
                          .any(
                            (tool) =>
                                tool.name.toLowerCase().contains(query) ||
                                (tool.title ?? '').toLowerCase().contains(
                                  query,
                                ) ||
                                (tool.description ?? '').toLowerCase().contains(
                                  query,
                                ),
                          )) {
                    _expandedNodeCategories
                      ..add('mcp')
                      ..add('mcp-server:${server.id}');
                  }
                }
              });
            },
            style: const TextStyle(fontSize: 12),
            decoration: InputDecoration(
              hintText: '搜索节点',
              prefixIcon: const Icon(Icons.search, size: 16),
              suffixIcon: _nodeQuery.isEmpty
                  ? null
                  : IconButton(
                      tooltip: '清空搜索',
                      onPressed: () {
                        _nodeSearchController.clear();
                        setState(() => _nodeQuery = '');
                      },
                      icon: const Icon(Icons.close, size: 15),
                    ),
              isDense: true,
              contentPadding: const EdgeInsets.symmetric(
                horizontal: 8,
                vertical: 8,
              ),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(6),
              ),
            ),
          ),
        ),
        Expanded(
          child: ListView(
            children: [
              if (categories.isEmpty &&
                  webApiProviders.isEmpty &&
                  mcpServers.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(16),
                  child: Text(
                    '没有可用节点',
                    style: TextStyle(fontSize: 12, color: Colors.white38),
                  ),
                ),
              for (final category in categories) ...[
                InkWell(
                  onTap: () {
                    setState(() {
                      if (!_expandedNodeCategories.remove(category)) {
                        _expandedNodeCategories.add(category);
                      }
                    });
                  },
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
                    child: Row(
                      children: [
                        Icon(
                          _expandedNodeCategories.contains(category)
                              ? Icons.keyboard_arrow_down
                              : Icons.keyboard_arrow_right,
                          size: 16,
                          color: Colors.white54,
                        ),
                        const SizedBox(width: 4),
                        Expanded(
                          child: Text(
                            _nodeCategoryLabel(category),
                            style: const TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              color: Colors.white70,
                            ),
                          ),
                        ),
                        Text(
                          '${grouped[category]!.length}',
                          style: const TextStyle(
                            fontSize: 10,
                            color: Colors.white38,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                if (_expandedNodeCategories.contains(category)) ...[
                  if (grouped[category]!.isEmpty)
                    const Padding(
                      padding: EdgeInsets.fromLTRB(30, 4, 12, 8),
                      child: Text(
                        '暂无组件。在 AI 对话中描述需求即可生成和管理组件，组件脚本保存在 components 目录。',
                        style: TextStyle(fontSize: 10, color: Colors.white38),
                      ),
                    )
                  else
                    ..._buildNodeCategoryCapabilities(
                      category,
                      grouped[category]!,
                    ),
                ],
              ],
              if (webApiProviders.isNotEmpty) ...[
                InkWell(
                  onTap: () {
                    setState(() {
                      if (!_expandedNodeCategories.remove('webapi')) {
                        _expandedNodeCategories.add('webapi');
                      }
                    });
                  },
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
                    child: Row(
                      children: [
                        Icon(
                          _expandedNodeCategories.contains('webapi')
                              ? Icons.keyboard_arrow_down
                              : Icons.keyboard_arrow_right,
                          size: 16,
                          color: Colors.white54,
                        ),
                        const SizedBox(width: 4),
                        const Expanded(
                          child: Text(
                            'WebAPI',
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              color: Colors.white70,
                            ),
                          ),
                        ),
                        Text(
                          '${webApiProviders.length}',
                          style: const TextStyle(
                            fontSize: 10,
                            color: Colors.white38,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                if (_expandedNodeCategories.contains('webapi'))
                  for (final provider in webApiProviders) ...[
                    InkWell(
                      onTap: () {
                        final key = 'webapi-provider:${provider.id}';
                        setState(() {
                          if (!_expandedNodeCategories.remove(key)) {
                            _expandedNodeCategories.add(key);
                          }
                        });
                      },
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(28, 5, 12, 3),
                        child: Row(
                          children: [
                            Icon(
                              _expandedNodeCategories.contains(
                                    'webapi-provider:${provider.id}',
                                  )
                                  ? Icons.keyboard_arrow_down
                                  : Icons.keyboard_arrow_right,
                              size: 14,
                              color: Colors.white38,
                            ),
                            const SizedBox(width: 4),
                            Expanded(
                              child: Text(
                                provider.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontSize: 11,
                                  color: Color(0xFF9DB7D9),
                                ),
                              ),
                            ),
                            Text(
                              '${webApiMethods[provider.id]!.length}',
                              style: const TextStyle(
                                fontSize: 9,
                                color: Colors.white38,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    if (_expandedNodeCategories.contains(
                      'webapi-provider:${provider.id}',
                    ))
                      for (final method in webApiMethods[provider.id]!)
                        ListTile(
                          dense: true,
                          selected:
                              _placing?.key == 'webapi-method:${method.id}',
                          selectedTileColor: const Color(0x334C8DFF),
                          contentPadding: const EdgeInsets.only(
                            left: 48,
                            right: 12,
                          ),
                          title: Text(
                            method.displayName,
                            style: const TextStyle(fontSize: 12),
                          ),
                          subtitle: Text(
                            '${method.httpMethod} ${method.path}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 9,
                              fontFamily: 'monospace',
                              color: Colors.white38,
                            ),
                          ),
                          onTap: _busy
                              ? null
                              : () => _beginNodePlacement(
                                  'api.method',
                                  key: 'webapi-method:${method.id}',
                                  commandsBuilder: (node) =>
                                      _webApiMethodCommands(node, method),
                                ),
                        ),
                  ],
              ],
              if (mcpServers.isNotEmpty) ...[
                InkWell(
                  onTap: () {
                    setState(() {
                      if (!_expandedNodeCategories.remove('mcp')) {
                        _expandedNodeCategories.add('mcp');
                      }
                    });
                  },
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
                    child: Row(
                      children: [
                        Icon(
                          _expandedNodeCategories.contains('mcp')
                              ? Icons.keyboard_arrow_down
                              : Icons.keyboard_arrow_right,
                          size: 16,
                          color: Colors.white54,
                        ),
                        const SizedBox(width: 4),
                        const Expanded(
                          child: Text(
                            'MCP',
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              color: Colors.white70,
                            ),
                          ),
                        ),
                        Text(
                          '${mcpServers.length}',
                          style: const TextStyle(
                            fontSize: 10,
                            color: Colors.white38,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                if (_expandedNodeCategories.contains('mcp'))
                  for (final server in mcpServers) ...[
                    InkWell(
                      onTap: () {
                        final key = 'mcp-server:${server.id}';
                        setState(() {
                          if (!_expandedNodeCategories.remove(key)) {
                            _expandedNodeCategories.add(key);
                          }
                        });
                      },
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(28, 5, 12, 3),
                        child: Row(
                          children: [
                            Icon(
                              _expandedNodeCategories.contains(
                                    'mcp-server:${server.id}',
                                  )
                                  ? Icons.keyboard_arrow_down
                                  : Icons.keyboard_arrow_right,
                              size: 14,
                              color: Colors.white38,
                            ),
                            const SizedBox(width: 4),
                            Expanded(
                              child: Text(
                                server.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontSize: 11,
                                  color: Color(0xFF9DB7D9),
                                ),
                              ),
                            ),
                            Text(
                              '${mcpTools[server.id]!.length}',
                              style: const TextStyle(
                                fontSize: 9,
                                color: Colors.white38,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    if (_expandedNodeCategories.contains(
                      'mcp-server:${server.id}',
                    ))
                      for (final tool in mcpTools[server.id]!)
                        ListTile(
                          dense: true,
                          selected:
                              _placing?.key ==
                              'mcp-tool:${server.id}:${tool.name}',
                          selectedTileColor: const Color(0x334C8DFF),
                          contentPadding: const EdgeInsets.only(
                            left: 48,
                            right: 12,
                          ),
                          title: Text(
                            tool.displayName,
                            style: const TextStyle(fontSize: 12),
                          ),
                          subtitle: Text(
                            tool.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 9,
                              fontFamily: 'monospace',
                              color: Colors.white38,
                            ),
                          ),
                          onTap: _busy
                              ? null
                              : () => _beginNodePlacement(
                                  'mcp.call',
                                  key: 'mcp-tool:${server.id}:${tool.name}',
                                  commandsBuilder: (node) => _mcpNodeCommands(
                                    node,
                                    server.id,
                                    tool.name,
                                  ),
                                ),
                        ),
                  ],
              ],
            ],
          ),
        ),
      ],
    );
  }

  String _connectionDisplay(ConnectionReadModel connection) {
    final workflow = _workflow;
    String nodeLabel(String id) {
      final node = workflow?.node(id);
      if (node == null) return id;
      return node.title.isEmpty ? node.typeKey : node.title;
    }

    String slotLabel(String nodeId, String slotId, {required bool source}) {
      final node = workflow?.node(nodeId);
      if (node == null) return slotId;
      final detail = _details[node.typeKey];
      final slots = source
          ? detail?.outputSlots ?? const <NodeSlot>[]
          : detail?.inputSlots ?? const <NodeSlot>[];
      for (final slot in slots) {
        if (slot.id == slotId) return slot.title;
      }
      return slotId;
    }

    final from = nodeLabel(connection.fromNodeId);
    final to = nodeLabel(connection.toNodeId);
    final fromSlot = slotLabel(
      connection.fromNodeId,
      connection.fromSlotId,
      source: true,
    );
    final toSlot = slotLabel(
      connection.toNodeId,
      connection.toSlotId,
      source: false,
    );
    return '$from${fromSlot.isEmpty ? '' : ' · $fromSlot'}'
        ' → $to${toSlot.isEmpty ? '' : ' · $toSlot'}';
  }

  List<Widget> _buildNodeCategoryCapabilities(
    String category,
    List<CapabilitySummary> capabilities,
  ) {
    final grouped = <String, List<CapabilitySummary>>{};
    for (final capability in capabilities) {
      final subcategory = capability.subcategory ?? 'general';
      grouped.putIfAbsent(subcategory, () => []).add(capability);
    }
    final subcategories = grouped.keys.toList()
      ..sort((left, right) {
        final leftRank = _nodeSubcategoryRank(category, left);
        final rightRank = _nodeSubcategoryRank(category, right);
        if (leftRank != rightRank) return leftRank.compareTo(rightRank);
        return left.compareTo(right);
      });

    Widget tile(CapabilitySummary capability, double leftPadding) {
      return ListTile(
        dense: true,
        selected: _placing?.key == capability.typeKey,
        selectedTileColor: const Color(0x334C8DFF),
        contentPadding: EdgeInsets.only(left: leftPadding, right: 12),
        title: Text(capability.title, style: const TextStyle(fontSize: 12)),
        subtitle: Text(
          capability.typeKey,
          style: const TextStyle(
            fontSize: 9,
            fontFamily: 'monospace',
            color: Colors.white38,
          ),
        ),
        onTap: _busy ? null : () => _beginNodePlacement(capability.typeKey),
      );
    }

    if (subcategories.length <= 1) {
      return [for (final capability in capabilities) tile(capability, 30)];
    }

    final widgets = <Widget>[];
    for (final subcategory in subcategories) {
      final key = '$category/$subcategory';
      final expanded = _expandedNodeSubcategories.contains(key);
      widgets.add(
        InkWell(
          onTap: () {
            setState(() {
              if (!_expandedNodeSubcategories.remove(key)) {
                _expandedNodeSubcategories.add(key);
              }
            });
          },
          child: Padding(
            padding: const EdgeInsets.fromLTRB(30, 6, 12, 3),
            child: Row(
              children: [
                Icon(
                  expanded
                      ? Icons.keyboard_arrow_down
                      : Icons.keyboard_arrow_right,
                  size: 14,
                  color: Colors.white38,
                ),
                const SizedBox(width: 3),
                Expanded(
                  child: Text(
                    _nodeSubcategoryLabel(category, subcategory),
                    style: const TextStyle(
                      fontSize: 10,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFF8FA3BF),
                    ),
                  ),
                ),
                Text(
                  '${grouped[subcategory]!.length}',
                  style: const TextStyle(fontSize: 9, color: Colors.white30),
                ),
              ],
            ),
          ),
        ),
      );
      if (expanded) {
        for (final capability in grouped[subcategory]!) {
          widgets.add(tile(capability, 46));
        }
      }
    }
    return widgets;
  }

  int _nodeSubcategoryRank(String category, String subcategory) {
    final order = switch (category) {
      'browser' => const [
        'session',
        'navigation',
        'page',
        'pointer',
        'input',
        'inspect',
        'capture',
        'storage',
        'network',
        'script',
      ],
      'data' => const [
        'table',
        'structure',
        'text',
        'json',
        'datetime',
        'math',
        'variable',
        'url',
      ],
      'flow' => const [
        'lifecycle',
        'control',
        'counter',
        'subflow',
        'annotation',
      ],
      'media' => const ['video', 'audio', 'download', 'advanced'],
      'io' => const ['file', 'directory'],
      'network' => const ['http', 'api', 'cli'],
      'office' => const ['excel', 'pdf'],
      'encoding' => const ['base64', 'url', 'charset'],
      'security' => const ['signature', 'token'],
      'system' => const ['time', 'identity', 'context'],
      _ => const <String>[],
    };
    final index = order.indexOf(subcategory);
    return index < 0 ? order.length : index;
  }

  String _nodeSubcategoryLabel(String category, String subcategory) {
    return switch ('$category/$subcategory') {
      'browser/session' => '会话与窗口',
      'browser/navigation' => '页面导航',
      'browser/page' => '等待与标签页',
      'browser/pointer' => '点击与拖拽',
      'browser/input' => '表单与输入',
      'browser/inspect' => '元素与页面读取',
      'browser/capture' => '截图与导出',
      'browser/storage' => '存储与登录态',
      'browser/network' => '网络监听与 Mock',
      'browser/script' => '页面脚本',
      'data/table' => '数据表',
      'data/structure' => '对象与数组',
      'data/text' => '文本处理',
      'data/json' => 'JSON 与类型转换',
      'data/datetime' => '日期时间',
      'data/math' => '数值与空值',
      'data/variable' => '变量',
      'data/url' => 'URL 解析',
      'flow/lifecycle' => '流程入口与输出',
      'flow/control' => '分支与异常',
      'flow/counter' => '计数器',
      'flow/subflow' => '子流程',
      'flow/annotation' => '注释',
      'media/video' => '视频处理',
      'media/audio' => '音频处理',
      'media/download' => '下载',
      'media/advanced' => '高级命令',
      'io/file' => '文件',
      'io/directory' => '目录与列表',
      'network/http' => 'HTTP 请求',
      'network/api' => 'WebAPI 方法',
      'network/cli' => 'curl 命令',
      'office/excel' => 'Excel',
      'office/pdf' => 'PDF 与文档',
      'encoding/base64' => 'Base64',
      'encoding/url' => 'URL 编码',
      'encoding/charset' => '字符集',
      'security/signature' => '签名',
      'security/token' => 'JWT Token',
      'system/time' => '时间',
      'system/identity' => '标识',
      'system/context' => '运行上下文',
      _ => subcategory,
    };
  }

  int _nodeCategoryRank(String category) {
    // Ordered by expected usage frequency in data-collection workflows.
    const order = <String>[
      'browser',
      'data',
      'ai',
      'network',
      'flow',
      'component',
      'io',
      'office',
      'media',
      'encoding',
      'system',
      'script',
      'security',
      'mcp',
      'document',
      'extension',
    ];
    final index = order.indexOf(category);
    return index < 0 ? order.length : index;
  }

  String _nodeCategoryLabel(String category) {
    return switch (category) {
      'browser' => 'Playwright',
      'data' => '数据处理',
      'ai' => 'AI 与 Agent',
      'network' => '网络请求',
      'flow' => '流程控制',
      'component' => '组件',
      'io' => '文件与输入',
      'office' => 'Office 与文档',
      'media' => '音视频',
      'encoding' => '编码转换',
      'system' => '系统数据',
      'script' => '执行脚本',
      'security' => '安全与签名',
      'mcp' => 'MCP',
      'extension' => '扩展',
      'document' => '文档处理',
      _ => category,
    };
  }

  Future<void> _showMigrationWarnings() async {
    final warnings = _task?.migrationWarnings ?? const [];
    if (warnings.isEmpty) return;
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('节点升级警告'),
        content: SizedBox(
          width: 620,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final warning in warnings)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${warning.nodeId} · ${warning.typeKey} · ${warning.code}',
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: Color(0xFFE3B341),
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          warning.message,
                          style: const TextStyle(fontSize: 12),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('知道了'),
          ),
        ],
      ),
    );
  }

  Widget _buildRunStatusChip() {
    final run = _run;
    if (run == null) {
      return const Text(
        '未运行',
        style: TextStyle(fontSize: 11, color: Colors.white38),
      );
    }
    final color = _runStatusColor(run);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color.withValues(alpha: 0.55)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 6,
            height: 6,
            decoration: BoxDecoration(color: color, shape: BoxShape.circle),
          ),
          const SizedBox(width: 6),
          Text(
            _runStatusLabel(run),
            style: TextStyle(fontSize: 11, color: color),
          ),
        ],
      ),
    );
  }

  Widget _buildRunControls() {
    final run = _run;
    final busy = _runBusy || _busy;
    if (run == null || !run.isActive) {
      return FilledButton.icon(
        onPressed: busy ? null : _startRun,
        icon: const Icon(Icons.play_arrow, size: 16),
        label: const Text('运行'),
        style: FilledButton.styleFrom(
          visualDensity: VisualDensity.compact,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          textStyle: const TextStyle(fontSize: 12),
        ),
      );
    }

    if (_historicalRun) {
      return FilledButton.icon(
        onPressed: busy ? null : _startRun,
        icon: const Icon(Icons.play_arrow, size: 16),
        label: const Text('运行'),
        style: FilledButton.styleFrom(
          visualDensity: VisualDensity.compact,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          textStyle: const TextStyle(fontSize: 12),
        ),
      );
    }

    if (run.isRunning) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          IconButton(
            tooltip: _pausePending ? '正在暂停' : '暂停',
            onPressed: busy || _pausePending ? null : _pauseRun,
            icon: _pausePending
                ? const SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.pause, size: 18),
          ),
          IconButton(
            tooltip: '停止运行',
            onPressed: busy ? null : _cancelRun,
            icon: const Icon(Icons.stop, size: 18),
          ),
        ],
      );
    }

    final failedNodeId = run.failedNodeId;
    final failedNode = failedNodeId == null
        ? null
        : _workflow?.node(failedNodeId);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        FilledButton.icon(
          onPressed: busy ? null : () => _resumeRun(),
          icon: const Icon(Icons.play_arrow, size: 16),
          label: Text(failedNodeId == null ? '继续' : '恢复'),
          style: FilledButton.styleFrom(
            visualDensity: VisualDensity.compact,
            padding: const EdgeInsets.symmetric(horizontal: 10),
            textStyle: const TextStyle(fontSize: 12),
          ),
        ),
        if (failedNodeId != null)
          PopupMenuButton<String>(
            tooltip: '恢复方式',
            enabled: !busy,
            padding: const EdgeInsets.all(8),
            icon: const Icon(Icons.more_vert, size: 18),
            onSelected: (value) => _resumeRun(value),
            itemBuilder: (context) => [
              const PopupMenuItem<String>(
                value: 'rerunCurrent',
                child: Text('重试失败节点'),
              ),
              const PopupMenuItem<String>(
                value: 'runNext',
                child: Text('跳过失败节点'),
              ),
              if (failedNode?.resumeJumpNodeId != null)
                const PopupMenuItem<String>(
                  value: 'jumpToNode',
                  child: Text('跳到恢复目标节点'),
                ),
            ],
          ),
        IconButton(
          tooltip: '停止运行',
          onPressed: busy ? null : _cancelRun,
          icon: const Icon(Icons.stop, size: 18),
        ),
      ],
    );
  }

  Widget _floatingPanel({required Widget child}) {
    return Material(
      color: const Color(0xF2141A22),
      elevation: 10,
      borderRadius: BorderRadius.circular(8),
      clipBehavior: Clip.antiAlias,
      child: Container(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: Colors.white12),
        ),
        child: child,
      ),
    );
  }

  Widget _buildWorkflowListPanel() {
    final task = _task;
    final workflows = task?.workflows ?? const <WorkflowSummary>[];
    final activeId = _workflow?.workflowId;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          height: 42,
          padding: const EdgeInsets.only(left: 12, right: 4),
          decoration: const BoxDecoration(
            color: Color(0xFF151B23),
            border: Border(bottom: BorderSide(color: Colors.white12)),
          ),
          child: Row(
            children: [
              const Icon(
                Icons.account_tree_outlined,
                size: 17,
                color: Colors.white70,
              ),
              const SizedBox(width: 8),
              const Expanded(
                child: Text(
                  '流程列表',
                  style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                ),
              ),
              IconButton(
                tooltip: '新建流程',
                onPressed: _busy || task == null ? null : _addWorkflow,
                icon: const Icon(Icons.add, size: 17),
              ),
              IconButton(
                tooltip: '关闭流程列表',
                onPressed: () => setState(() => _showWorkflowPanel = false),
                icon: const Icon(Icons.close, size: 16),
              ),
            ],
          ),
        ),
        Expanded(
          child: workflows.isEmpty
              ? const Center(
                  child: Text(
                    '还没有流程',
                    style: TextStyle(fontSize: 12, color: Colors.white38),
                  ),
                )
              : ReorderableListView.builder(
                  padding: const EdgeInsets.all(6),
                  buildDefaultDragHandles: false,
                  itemCount: workflows.length,
                  onReorderItem: _reorderWorkflows,
                  itemBuilder: (context, index) {
                    final item = workflows[index];
                    final selected = item.id == activeId;
                    return Padding(
                      key: ValueKey(item.id),
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Material(
                        color: selected
                            ? const Color(0x1F3FB950)
                            : Colors.transparent,
                        borderRadius: BorderRadius.circular(6),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(6),
                          onTap: _busy || selected
                              ? null
                              : () => _switchWorkflow(item.id),
                          child: Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 9,
                            ),
                            decoration: BoxDecoration(
                              borderRadius: BorderRadius.circular(6),
                              border: Border.all(
                                color: selected
                                    ? const Color(0xAA3FB950)
                                    : const Color(0xFF2B3442),
                              ),
                            ),
                            child: Row(
                              children: [
                                Icon(
                                  selected
                                      ? Icons.check_circle
                                      : Icons.account_tree_outlined,
                                  size: 16,
                                  color: selected
                                      ? const Color(0xFF3FB950)
                                      : Colors.white38,
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    item.name.isEmpty ? '未命名流程' : item.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 12,
                                      color: selected
                                          ? Colors.white
                                          : Colors.white70,
                                      fontWeight: selected
                                          ? FontWeight.w600
                                          : FontWeight.normal,
                                    ),
                                  ),
                                ),
                                if (index == 0) ...[
                                  const SizedBox(width: 6),
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 5,
                                      vertical: 1,
                                    ),
                                    decoration: BoxDecoration(
                                      color: const Color(0x223FB950),
                                      borderRadius: BorderRadius.circular(4),
                                      border: Border.all(
                                        color: const Color(0x553FB950),
                                      ),
                                    ),
                                    child: const Text(
                                      '主流程',
                                      style: TextStyle(
                                        fontSize: 9,
                                        color: Color(0xFF3FB950),
                                      ),
                                    ),
                                  ),
                                ],
                                const SizedBox(width: 6),
                                Text(
                                  'r${item.revision}',
                                  style: const TextStyle(
                                    fontSize: 10,
                                    color: Colors.white38,
                                    fontFamily: 'monospace',
                                  ),
                                ),
                                const SizedBox(width: 2),
                                IconButton(
                                  tooltip: '编辑流程名称与描述',
                                  onPressed: _busy
                                      ? null
                                      : () => _renameWorkflowItem(item),
                                  visualDensity: VisualDensity.compact,
                                  padding: EdgeInsets.zero,
                                  constraints: const BoxConstraints(
                                    minWidth: 26,
                                    minHeight: 26,
                                  ),
                                  icon: const Icon(
                                    Icons.edit_outlined,
                                    size: 15,
                                  ),
                                  color: Colors.white54,
                                ),
                                IconButton(
                                  tooltip: '复制流程',
                                  onPressed: _busy
                                      ? null
                                      : () => _duplicateWorkflowItem(item),
                                  visualDensity: VisualDensity.compact,
                                  padding: EdgeInsets.zero,
                                  constraints: const BoxConstraints(
                                    minWidth: 26,
                                    minHeight: 26,
                                  ),
                                  icon: const Icon(
                                    Icons.copy_outlined,
                                    size: 15,
                                  ),
                                  color: Colors.white54,
                                ),
                                IconButton(
                                  tooltip: workflows.length <= 1
                                      ? '至少保留一个流程'
                                      : '删除流程',
                                  onPressed: _busy || workflows.length <= 1
                                      ? null
                                      : () => _deleteWorkflowItem(item),
                                  visualDensity: VisualDensity.compact,
                                  padding: EdgeInsets.zero,
                                  constraints: const BoxConstraints(
                                    minWidth: 26,
                                    minHeight: 26,
                                  ),
                                  icon: const Icon(
                                    Icons.delete_outline,
                                    size: 15,
                                  ),
                                  color: Colors.white54,
                                ),
                                ReorderableDragStartListener(
                                  index: index,
                                  child: const Padding(
                                    padding: EdgeInsets.only(left: 2),
                                    child: Icon(
                                      Icons.drag_indicator,
                                      size: 16,
                                      color: Colors.white38,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    );
                  },
                ),
        ),
        const Padding(
          padding: EdgeInsets.fromLTRB(10, 6, 10, 10),
          child: Row(
            children: [
              Icon(Icons.info_outline, size: 12, color: Colors.white38),
              SizedBox(width: 4),
              Expanded(
                child: Text(
                  '列表第一个流程为主流程，启动任务时执行',
                  style: TextStyle(fontSize: 10, color: Colors.white38),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _toolGroup({required Widget child}) {
    return Container(
      height: 36,
      decoration: BoxDecoration(
        color: const Color(0xFF1A222C),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: const Color(0xFF2B3442)),
      ),
      child: Center(child: child),
    );
  }

  Widget _buildTaskTitleBar() {
    final task = _task;
    return Container(
      height: 36,
      decoration: BoxDecoration(
        color: const Color(0xFF1A222C),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: const Color(0xFF2B3442)),
      ),
      child: Row(
        children: [
          IconButton(
            tooltip: '全局任务设置',
            padding: const EdgeInsets.symmetric(horizontal: 6),
            visualDensity: VisualDensity.compact,
            constraints: const BoxConstraints.tightFor(width: 36, height: 32),
            onPressed: task == null ? null : _showGlobalTaskSettings,
            icon: const Icon(Icons.settings_suggest_outlined, size: 16),
          ),
          const SizedBox(width: 4),
          Expanded(
            child: InkWell(
              borderRadius: BorderRadius.circular(6),
              onTap: task == null ? null : () => _showTaskSettings(task),
              child: Padding(
                padding: const EdgeInsets.only(left: 2, right: 10),
                child: Row(
                  children: [
                    const Icon(Icons.settings, size: 15, color: Colors.white38),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        task?.cardTitle ?? '任务',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildCenter() {
    final workflow = _workflow;
    return Column(
      children: [
        Container(
          height: 44,
          margin: const EdgeInsets.fromLTRB(8, 8, 8, 0),
          child: LayoutBuilder(
            builder: (context, constraints) {
              final compact = constraints.maxWidth < 900;
              final narrow = constraints.maxWidth < 980;
              final medium = constraints.maxWidth < 1100;
              return Row(
                children: [
                  _toolGroup(
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const SizedBox(width: 8),
                        if (workflow != null)
                          ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 150),
                            child: PopupMenuButton<String>(
                              tooltip: '切换流程',
                              color: const Color(0xFF1A2028),
                              position: PopupMenuPosition.under,
                              enabled: !_busy,
                              onSelected: (value) {
                                if (value != workflow.workflowId) {
                                  _switchWorkflow(value);
                                }
                              },
                              itemBuilder: (context) => [
                                for (final item
                                    in _task?.workflows ??
                                        const <WorkflowSummary>[])
                                  PopupMenuItem<String>(
                                    value: item.id,
                                    height: 36,
                                    child: Text(
                                      item.name.isEmpty ? '未命名流程' : item.name,
                                      style: TextStyle(
                                        fontSize: 12,
                                        color: item.id == workflow.workflowId
                                            ? const Color(0xFF3FB950)
                                            : Colors.white,
                                      ),
                                    ),
                                  ),
                              ],
                              child: Container(
                                height: 32,
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 8,
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Flexible(
                                      child: Text(
                                        workflow.name,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 12,
                                          color: Colors.white,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 2),
                                    const Icon(
                                      Icons.arrow_drop_down,
                                      size: 18,
                                      color: Colors.white70,
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          )
                        else
                          const Padding(
                            padding: EdgeInsets.symmetric(horizontal: 8),
                            child: Text(
                              '无流程',
                              style: TextStyle(
                                fontSize: 12,
                                color: Colors.white38,
                              ),
                            ),
                          ),
                        if (!compact)
                          IconButton(
                            tooltip: '新建流程',
                            onPressed: _busy || _task == null
                                ? null
                                : _addWorkflow,
                            icon: const Icon(Icons.add, size: 17),
                          ),
                        IconButton(
                          tooltip: _showWorkflowPanel ? '关闭流程列表' : '流程列表',
                          onPressed: _task == null
                              ? null
                              : () => setState(() {
                                  _showWorkflowPanel = !_showWorkflowPanel;
                                  if (_showWorkflowPanel) {
                                    _showNodePanel = false;
                                    _showResourcesPanel = false;
                                    _showDataPanel = false;
                                  }
                                }),
                          icon: const Icon(
                            Icons.account_tree_outlined,
                            size: 17,
                          ),
                          color: _showWorkflowPanel
                              ? const Color(0xFF3FB950)
                              : Colors.white54,
                        ),
                        if (!compact)
                          IconButton(
                            tooltip: 'AI 编排',
                            onPressed:
                                _busy || _task == null || workflow == null
                                ? null
                                : _showAuthoringPanel,
                            icon: const Icon(Icons.auto_awesome, size: 17),
                            color: _showAuthoringChat
                                ? const Color(0xFFD0BCFF)
                                : Colors.white54,
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 4),
                  _toolGroup(
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        TextButton.icon(
                          onPressed: () {
                            setState(() {
                              _showDataPanel = !_showDataPanel;
                              if (_showDataPanel) {
                                _showNodePanel = false;
                                _showWorkflowPanel = false;
                                _showResourcesPanel = false;
                              }
                            });
                          },
                          icon: Icon(
                            Icons.table_chart_outlined,
                            size: 17,
                            color: _showDataPanel
                                ? const Color(0xFF3FB950)
                                : Colors.white54,
                          ),
                          label: const Text('数据表'),
                          style: TextButton.styleFrom(
                            visualDensity: VisualDensity.compact,
                            padding: const EdgeInsets.symmetric(horizontal: 6),
                            textStyle: const TextStyle(fontSize: 12),
                          ),
                        ),
                        IconButton(
                          tooltip: '管理数据表',
                          visualDensity: VisualDensity.compact,
                          onPressed: _task == null ? null : _openTableManager,
                          icon: const Icon(Icons.edit, size: 17),
                        ),
                        IconButton(
                          tooltip: '变量管理',
                          visualDensity: VisualDensity.compact,
                          onPressed: _task == null
                              ? null
                              : () => _showTaskVariables(_task!),
                          icon: const Text(
                            '{x=}',
                            style: TextStyle(
                              fontSize: 11,
                              fontFamily: 'monospace',
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 4),
                  if (!narrow)
                    _toolGroup(
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          IconButton(
                            tooltip: _showNodePanel ? '关闭节点面板' : '打开节点面板',
                            onPressed: () => setState(() {
                              _showNodePanel = !_showNodePanel;
                              if (_showNodePanel) {
                                _showResourcesPanel = false;
                                _showWorkflowPanel = false;
                                _showDataPanel = false;
                              }
                            }),
                            icon: const Icon(Icons.widgets_outlined, size: 18),
                            color: _showNodePanel
                                ? const Color(0xFF3FB950)
                                : Colors.white54,
                          ),
                          IconButton(
                            tooltip: _showPropertyPanel ? '关闭属性面板' : '打开属性面板',
                            onPressed: () => setState(
                              () => _showPropertyPanel = !_showPropertyPanel,
                            ),
                            icon: const Icon(Icons.tune, size: 18),
                            color: _showPropertyPanel
                                ? const Color(0xFF3FB950)
                                : Colors.white54,
                          ),
                          IconButton(
                            tooltip: _undo.isEmpty
                                ? '撤销 (Ctrl+Z)'
                                : '撤销 (Ctrl+Z)：${_undo.last.label}',
                            onPressed: _busy || _undo.isEmpty
                                ? null
                                : _undoLast,
                            icon: const Icon(Icons.undo, size: 18),
                          ),
                          IconButton(
                            tooltip: _redo.isEmpty
                                ? '重做 (Ctrl+Y)'
                                : '重做 (Ctrl+Y)：${_redo.last.label}',
                            onPressed: _busy || _redo.isEmpty
                                ? null
                                : _redoLast,
                            icon: const Icon(Icons.redo, size: 18),
                          ),
                        ],
                      ),
                    ),
                  if (workflow != null) ...[
                    const SizedBox(width: 4),
                    _toolGroup(
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const SizedBox(width: 8),
                          if (_task?.migrationWarnings.isNotEmpty == true) ...[
                            IconButton(
                              tooltip: '存在节点升级警告，点击查看',
                              onPressed: _showMigrationWarnings,
                              icon: const Icon(
                                Icons.warning_amber_rounded,
                                size: 18,
                                color: Color(0xFFE3B341),
                              ),
                            ),
                          ],
                          _buildRunStatusChip(),
                          const SizedBox(width: 6),
                          _buildRunControls(),
                          const SizedBox(width: 8),
                        ],
                      ),
                    ),
                  ],
                  const SizedBox(width: 4),
                  if (!medium)
                    _toolGroup(
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          IconButton(
                            tooltip: 'WebAPI 管理',
                            onPressed: _api == null ? null : _showWebApiManager,
                            icon: const Icon(Icons.api, size: 18),
                          ),
                          IconButton(
                            tooltip: 'MCP 管理',
                            onPressed: _api == null ? null : _showMcpManager,
                            icon: const Icon(Icons.cable, size: 18),
                          ),
                          IconButton(
                            tooltip: '组件管理',
                            onPressed: _api == null
                                ? null
                                : _showComponentManager,
                            icon: const Icon(
                              Icons.extension_outlined,
                              size: 18,
                            ),
                          ),
                          IconButton(
                            tooltip: '特征库',
                            onPressed: _api == null ? null : _showFeatureLibrary,
                            icon: const Icon(
                              Icons.menu_book_outlined,
                              size: 18,
                            ),
                          ),
                          const UiScaleButton(iconSize: 18),
                        ],
                      ),
                    ),
                  if (medium) ...[
                    const SizedBox(width: 4),
                    _toolGroup(
                      child: PopupMenuButton<String>(
                        tooltip: '更多工具',
                        icon: const Icon(Icons.more_horiz, size: 18),
                        onSelected: (value) {
                          switch (value) {
                            case 'node':
                              setState(() {
                                _showNodePanel = !_showNodePanel;
                                if (_showNodePanel) {
                                  _showResourcesPanel = false;
                                  _showWorkflowPanel = false;
                                  _showDataPanel = false;
                                }
                              });
                            case 'property':
                              setState(
                                () => _showPropertyPanel = !_showPropertyPanel,
                              );
                            case 'data':
                              setState(() {
                                _showDataPanel = !_showDataPanel;
                                if (_showDataPanel) {
                                  _showNodePanel = false;
                                  _showWorkflowPanel = false;
                                  _showResourcesPanel = false;
                                }
                              });
                            case 'variables':
                              if (_task != null) _showTaskVariables(_task!);
                            case 'undo':
                              _undoLast();
                            case 'redo':
                              _redoLast();
                            case 'addWorkflow':
                              _addWorkflow();
                            case 'layout':
                              _autoLayout();
                            case 'webapi':
                              _showWebApiManager();
                            case 'authoring':
                              _showAuthoringPanel();
                            case 'mcp':
                              _showMcpManager();
                            case 'components':
                              _showComponentManager();
                            case 'features':
                              _showFeatureLibrary();
                            case 'scale':
                              showUiScaleDialog(context);
                          }
                        },
                        itemBuilder: (context) => <PopupMenuEntry<String>>[
                          if (narrow) ...[
                            CheckedPopupMenuItem(
                              value: 'node',
                              checked: _showNodePanel,
                              child: const Text('节点面板'),
                            ),
                            CheckedPopupMenuItem(
                              value: 'property',
                              checked: _showPropertyPanel,
                              child: const Text('属性面板'),
                            ),
                            CheckedPopupMenuItem(
                              value: 'data',
                              checked: _showDataPanel,
                              child: const Text('数据表'),
                            ),
                            PopupMenuItem(
                              value: 'variables',
                              child: const Text('变量管理'),
                            ),
                            PopupMenuItem(
                              value: 'undo',
                              enabled: !_busy && _undo.isNotEmpty,
                              child: const Text('撤销'),
                            ),
                            PopupMenuItem(
                              value: 'redo',
                              enabled: !_busy && _redo.isNotEmpty,
                              child: const Text('重做'),
                            ),
                            PopupMenuItem(
                              value: 'addWorkflow',
                              enabled: !_busy && _task != null,
                              child: const Text('新建流程'),
                            ),
                            PopupMenuItem(
                              value: 'layout',
                              enabled: !_busy && workflow != null,
                              child: const Text('自动布局（垂直优先）'),
                            ),
                            PopupMenuItem(
                              value: 'authoring',
                              enabled:
                                  !_busy && _task != null && workflow != null,
                              child: const Text('AI 编排'),
                            ),
                            const PopupMenuDivider(),
                          ],
                          const PopupMenuItem(
                            value: 'webapi',
                            child: Text('WebAPI 能力'),
                          ),
                          const PopupMenuItem(
                            value: 'mcp',
                            child: Text('MCP 管理'),
                          ),
                          const PopupMenuItem(
                            value: 'components',
                            child: Text('组件管理'),
                          ),
                          const PopupMenuItem(
                            value: 'features',
                            child: Text('特征库'),
                          ),
                          const PopupMenuItem(
                            value: 'scale',
                            child: Text('界面缩放'),
                          ),
                        ],
                      ),
                    ),
                  ],
                  const SizedBox(width: 4),
                  Expanded(child: _buildTaskTitleBar()),
                  const SizedBox(width: 4),
                  _toolGroup(
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (_busy)
                          const Padding(
                            padding: EdgeInsets.symmetric(horizontal: 8),
                            child: SizedBox(
                              width: 16,
                              height: 16,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            ),
                          ),
                        IconButton(
                          tooltip: '重新加载流程',
                          onPressed: _busy ? null : _reloadWorkflow,
                          icon: const Icon(Icons.refresh, size: 18),
                        ),
                        IconButton(
                          tooltip: '退出并返回任务列表',
                          onPressed: _busy ? null : _backToTasks,
                          icon: const Icon(Icons.exit_to_app, size: 18),
                        ),
                      ],
                    ),
                  ),
                ],
              );
            },
          ),
        ),
        Expanded(
          child: Stack(
            children: [
              Positioned.fill(
                child: workflow == null
                    ? const Center(child: Text('该任务还没有流程，点击顶部「新建流程」'))
                    : LayoutBuilder(
                        builder: (context, constraints) {
                          _canvasSize = Size(
                            constraints.maxWidth,
                            constraints.maxHeight,
                          );
                          return ClipRect(
                            child: Listener(
                              onPointerSignal: _handleCanvasPointerSignal,
                              onPointerDown: _handleMiddlePanDown,
                              onPointerMove: _handleMiddlePanMove,
                              onPointerUp: _handleMiddlePanUp,
                              onPointerCancel: (_) => _middlePanPointer = null,
                              child: GestureDetector(
                                key: _canvasKey,
                                behavior: HitTestBehavior.opaque,
                                onTapUp: (details) =>
                                    _handleTap(details.localPosition),
                                onSecondaryTapUp: _handleCanvasSecondaryTap,
                                onPanStart: _handlePanStart,
                                onPanUpdate: _handlePanUpdate,
                                onPanEnd: _handlePanEnd,
                                child: MouseRegion(
                                  cursor: _placingNodeType != null
                                      ? SystemMouseCursors.precise
                                      : _hoveredConnectionId == null
                                      ? SystemMouseCursors.basic
                                      : SystemMouseCursors.click,
                                  onHover: (event) {
                                    final id = hitConnection(
                                      workflow,
                                      _positions,
                                      _details,
                                      _toWorld(event.localPosition),
                                    );
                                    if (id != _hoveredConnectionId) {
                                      setState(() => _hoveredConnectionId = id);
                                    }
                                    if (_pending != null) {
                                      setState(
                                        () => _pendingCursor = _toWorld(
                                          event.localPosition,
                                        ),
                                      );
                                    }
                                  },
                                  onExit: (_) {
                                    if (_hoveredConnectionId != null) {
                                      setState(
                                        () => _hoveredConnectionId = null,
                                      );
                                    }
                                  },
                                  child: CustomPaint(
                                    painter: NodeCanvasPainter(
                                      workflow: workflow,
                                      positions: _positions,
                                      details: _details,
                                      commentSizes: _commentSizes(),
                                      workflowNames: {
                                        for (final item
                                            in _task?.workflows ??
                                                const <WorkflowSummary>[])
                                          item.id: item.name,
                                      },
                                      runStates:
                                          _run?.displayNodeStates ??
                                          const <String, NodeRunStateModel>{},
                                      pan: _pan,
                                      scale: _scale,
                                      selectedNodeId: _selectedNodeId,
                                      selectedNodeIds: _selectedNodeIds,
                                      selectionRect: _boxSelectionRect(),
                                      selectedConnectionId:
                                          _selectedConnectionId,
                                      hoveredConnectionId: _hoveredConnectionId,
                                      pendingSourceNodeId: _pending?.nodeId,
                                      pendingSourceSlotId: _pending?.slotId,
                                      pendingCursor: _pendingCursor,
                                      runningNodeId: _runningNodeId,
                                      pausedNodeId: _run?.pausedNodeId,
                                      planHighlightNodeIds:
                                          _planHighlightNodeIds,
                                      planHighlightConnectionIds:
                                          _planHighlightConnectionIds,
                                    ),
                                    size: Size.infinite,
                                  ),
                                ),
                              ),
                            ),
                          );
                        },
                      ),
              ),
              if (_run != null)
                Positioned(
                  left: 8,
                  right: 8,
                  bottom: 10,
                  child: Center(
                    child: SizedBox(
                      width: 600,
                      child: _buildRunSummaryBar(_run!),
                    ),
                  ),
                ),
            ],
          ),
        ),
        if (_pending != null)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            color: const Color(0xFF2A2114),
            child: Row(
              children: [
                const Expanded(
                  child: Text(
                    '已选择输出槽，点击另一个节点的输入槽完成连接。',
                    style: TextStyle(fontSize: 12),
                  ),
                ),
                TextButton(
                  onPressed: () => setState(() => _pending = null),
                  child: const Text('取消'),
                ),
              ],
            ),
          ),
      ],
    );
  }

  Widget _buildRunSummaryBar(RunRecordModel run) {
    final color = _runStatusColor(run);
    final failed = run.failedNodeId != null;
    final nodeId = run.failedNodeId ?? run.pausedNodeId;
    final node = nodeId == null ? null : _workflow?.node(nodeId);
    final nodeLabel = node == null
        ? nodeId
        : (node.title.isEmpty ? node.typeKey : node.title);
    final detail =
        run.error ??
        (nodeLabel == null ? null : '${failed ? '失败节点' : '暂停于'} $nodeLabel');
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
      decoration: BoxDecoration(
        color: const Color(0xFF11161E),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: color.withValues(alpha: 0.55)),
        boxShadow: const [
          BoxShadow(
            color: Color(0x66000000),
            blurRadius: 12,
            offset: Offset(0, 4),
          ),
        ],
      ),
      child: Row(
        children: [
          Text(
            _runStatusLabel(run),
            style: TextStyle(
              fontSize: 12,
              color: color,
              fontWeight: FontWeight.w600,
            ),
          ),
          if (_historicalRun) ...[
            const SizedBox(width: 6),
            const Text(
              '历史',
              style: TextStyle(fontSize: 10, color: Colors.white38),
            ),
          ],
          const SizedBox(width: 10),
          if (detail != null)
            Expanded(
              child: Tooltip(
                message: detail,
                child: Text(
                  detail,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 11,
                    color: run.error != null
                        ? const Color(0xFFFF8A80)
                        : Colors.white54,
                  ),
                ),
              ),
            )
          else
            const Spacer(),
          if (detail != null) ...[
            IconButton(
              tooltip: '查看完整信息',
              visualDensity: VisualDensity.compact,
              onPressed: () => unawaited(_showRunDetail(run, detail)),
              icon: const Icon(Icons.open_in_new, size: 15),
            ),
            IconButton(
              tooltip: '复制运行信息',
              visualDensity: VisualDensity.compact,
              onPressed: () =>
                  unawaited(Clipboard.setData(ClipboardData(text: detail))),
              icon: const Icon(Icons.copy, size: 15),
            ),
          ],
          if (run.nestedRuns.isNotEmpty)
            TextButton.icon(
              onPressed: _showNestedRuns,
              icon: const Icon(Icons.account_tree_outlined, size: 15),
              label: Text('子流程 ${run.nestedRuns.length}'),
              style: TextButton.styleFrom(
                visualDensity: VisualDensity.compact,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                textStyle: const TextStyle(fontSize: 11),
              ),
            ),
          IconButton(
            tooltip: '隐藏运行详情',
            visualDensity: VisualDensity.compact,
            onPressed: _dismissRun,
            icon: const Icon(Icons.close, size: 16),
          ),
        ],
      ),
    );
  }

  Future<void> _showRunDetail(RunRecordModel run, String detail) {
    return NodeResultDialog.show(
      context,
      title: run.error != null ? '运行错误' : '运行信息',
      status: run.error != null ? 'failed' : run.status,
      text: detail,
    );
  }

  void _dismissRun() {
    setState(() => _run = null);
  }

  Widget _buildRightPanel() {
    final node = _selectedNode;
    final workflow = _workflow;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (node != null)
          Expanded(child: _buildNodeProperties(node))
        else if (workflow != null && _selectedConnectionId == null)
          Expanded(child: _buildWorkflowProperties(workflow))
        else
          const Expanded(
            child: Center(
              child: Text(
                '选择一个节点查看属性',
                style: TextStyle(color: Colors.white38),
              ),
            ),
          ),
        const Divider(height: 1),
        ExpansionTile(
          key: const PageStorageKey('right-panel-connections'),
          initiallyExpanded: false,
          tilePadding: const EdgeInsets.symmetric(horizontal: 16),
          childrenPadding: const EdgeInsets.only(bottom: 8),
          dense: true,
          title: Text(
            '连接 · ${workflow?.connections.length ?? 0}',
            style: const TextStyle(fontSize: 12, color: Colors.white54),
          ),
          children: [
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 240),
              child: ListView(
                key: const PageStorageKey('right-panel-connections-scroll'),
                shrinkWrap: true,
                children: [
                  if (workflow == null || workflow.connections.isEmpty)
                    const ListTile(
                      dense: true,
                      title: Text(
                        '暂无连接',
                        style: TextStyle(fontSize: 12, color: Colors.white38),
                      ),
                    ),
                  for (final connection
                      in workflow?.connections ?? const <ConnectionReadModel>[])
                    ListTile(
                      dense: true,
                      selected: connection.id == _selectedConnectionId,
                      selectedTileColor: const Color(0x33FFC857),
                      title: Text(
                        _connectionDisplay(connection),
                        style: const TextStyle(fontSize: 11),
                      ),
                      onTap: () {
                        setState(() {
                          _selectedConnectionId = connection.id;
                          _selectedNodeId = null;
                          _pending = null;
                        });
                      },
                      trailing: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          IconButton(
                            tooltip: '编辑连接',
                            icon: const Icon(Icons.edit_outlined, size: 16),
                            onPressed: _busy
                                ? null
                                : () => _reconnectConnection(connection),
                          ),
                          IconButton(
                            tooltip: '删除连接',
                            icon: const Icon(Icons.close, size: 16),
                            onPressed: _busy
                                ? null
                                : () {
                                    setState(
                                      () => _selectedConnectionId = null,
                                    );
                                    _disconnect(connection.id);
                                  },
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildWorkflowProperties(WorkflowReadModel workflow) {
    return ListView(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      children: [
        Row(
          children: [
            const Icon(
              Icons.account_tree_outlined,
              size: 16,
              color: Colors.white54,
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                workflow.name,
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 4),
        const SectionTitle(label: '流程属性'),
        const SizedBox(height: 10),
        Padding(
          padding: const EdgeInsets.only(left: 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              InlineParamTreeEditor(
                key: ValueKey(
                  '${workflow.workflowId}:inputParams:${workflow.inputParams.length}',
                ),
                label: '输入参数',
                emptyText: '暂无输入参数；运行流程节点按这里传参。',
                nodeId: workflow.workflowId,
                path: 'inputParams',
                children: workflow.inputParams,
                inputMode: true,
                onChanged: (children) =>
                    unawaited(_setWorkflowParams(inputParams: children)),
              ),
              const SizedBox(height: 12),
              InlineParamTreeEditor(
                key: ValueKey(
                  '${workflow.workflowId}:outputParams:${workflow.outputParams.length}',
                ),
                label: '输出参数',
                emptyText: '暂无输出参数定义。',
                nodeId: workflow.workflowId,
                path: 'outputParams',
                children: workflow.outputParams,
                onChanged: (children) =>
                    unawaited(_setWorkflowParams(outputParams: children)),
              ),
              const SizedBox(height: 12),
              const Text(
                '未选中节点时，属性面板显示当前流程配置。',
                style: TextStyle(fontSize: 10, color: Colors.white38),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Future<void> _setWorkflowParams({
    List<Map<String, Object?>>? inputParams,
    List<Map<String, Object?>>? outputParams,
  }) async {
    await _apply([
      {
        'op': 'set_workflow_params',
        if (inputParams != null) 'inputParams': inputParams,
        if (outputParams != null) 'outputParams': outputParams,
      },
    ], background: true);
  }

  Widget _buildNodeProperties(NodeReadModel node) {
    final detail = _details[node.typeKey];
    final override = _nodeProperties.resolve(node.typeKey);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
          child: Row(
            children: [
              Expanded(
                child: InkWell(
                  onTap: _busy ? null : () => _editNodeName(node),
                  borderRadius: BorderRadius.circular(4),
                  child: Tooltip(
                    message: '点击修改节点名称',
                    child: Row(
                      children: [
                        Flexible(
                          child: Text(
                            node.title.isEmpty ? node.typeKey : node.title,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                        const SizedBox(width: 4),
                        const Icon(
                          Icons.edit_outlined,
                          size: 13,
                          color: Colors.white38,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              IconButton(
                tooltip: '删除节点',
                onPressed: _busy ? null : () => _deleteNode(node.id),
                icon: const Icon(Icons.delete_outline, size: 18),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Text(
            '${detail?.title ?? node.typeKey} · ${node.typeKey}',
            style: const TextStyle(fontSize: 11, color: Colors.white54),
          ),
        ),
        if (detail?.whenToUse != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            child: Text(
              detail!.whenToUse!,
              style: const TextStyle(fontSize: 11, color: Colors.white54),
            ),
          ),
        const SizedBox(height: 8),
        Expanded(
          child: ListView(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            children: [
              _buildNodeActions(node),
              const SizedBox(height: 8),
              if (override?.beforeInput != null)
                ...override!.beforeInput!(node),
              if (override?.input != null)
                override!.input!(node)
              else ...[
                if (node.input.children.isEmpty)
                  const Text(
                    '该节点没有输入参数。',
                    style: TextStyle(fontSize: 12, color: Colors.white38),
                  ),
                for (final param in _sortedParams(node.input.children))
                  _buildParamNodeField(node, param, 'input/${param.name}'),
              ],
              const SizedBox(height: 12),
              if (override?.hideOutput != true)
                override?.output?.call(node) ??
                    _buildReadOnlyOutputParams(node),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildCommentEditor(NodeReadModel node) {
    final textInProperties = node.properties.child('text');
    final param = textInProperties ?? node.input.child('text');
    if (param == null) {
      return const Text(
        '该注释没有内容。',
        style: TextStyle(fontSize: 11, color: Colors.white38),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const ParamTitle(label: '注释内容', description: '显示在流程图中；可拖动注释右下角调整大小。'),
          const SizedBox(height: 4),
          _CommentTextEditor(
            key: ValueKey('${node.id}:comment-text'),
            initialValue: (param.value ?? '').toString(),
            onChanged: (value) => _setParamValue(
              node.id,
              textInProperties != null ? 'properties/text' : 'input/text',
              value,
            ),
          ),
        ],
      ),
    );
  }

  int? _runCounterValue(NodeReadModel node) {
    final output = _run?.displayNodeStates[node.id]?.output;
    if (output is Map) {
      final value = output['value'];
      if (value is num) return value.toInt();
    }
    return null;
  }

  int _counterDisplayValue(NodeReadModel node) {
    final runValue = _runCounterValue(node);
    final override = _counterDisplayOverrides[node.id];
    if (override != null &&
        override.runId == _run?.runId &&
        override.runValue == runValue) {
      return override.value;
    }
    return runValue ?? 0;
  }

  Future<void> _resetCounterValue(NodeReadModel node) async {
    final api = _api;
    final task = _task;
    final run = _run;
    final runValue = _runCounterValue(node);
    if (run != null) {
      if (api == null || task == null) return;
      try {
        await api.resetCounter(task.id, runId: run.runId, nodeId: node.id);
      } on ApiException catch (error) {
        _showError(error.message);
        return;
      } catch (error) {
        _showError(error.toString());
        return;
      }
    }
    if (!mounted) return;
    setState(() {
      _counterDisplayOverrides[node.id] = (
        runId: run?.runId,
        runValue: runValue,
        value: 0,
      );
    });
  }

  Widget _buildCounterProperties(NodeReadModel node) {
    final current = _counterDisplayValue(node);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final param in _sortedParams(node.input.children))
          _buildParamNodeField(node, param, 'input/${param.name}'),
        const SizedBox(height: 8),
        Row(
          children: [
            const Expanded(child: ParamTitle(label: '当前值')),
            Tooltip(
              message: '重置当前运行中的计数器，调试时使用',
              child: TextButton.icon(
                onPressed: () => unawaited(_resetCounterValue(node)),
                icon: const Icon(Icons.restart_alt, size: 15),
                label: const Text('重置', style: TextStyle(fontSize: 10)),
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 3),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          decoration: BoxDecoration(
            color: const Color(0xFF10161E),
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: const Color(0xFF2B3442)),
          ),
          child: Text(
            '$current',
            style: const TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w600,
              fontFamily: 'monospace',
              color: Colors.white,
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildTaskVarNameEditor(ParamEditorContext ctx) {
    final variables = [
      for (final variable in _taskInputVariables())
        if (!variable.name.startsWith('__')) variable,
    ];
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: TaskVariableNameField(
        key: ValueKey('${ctx.node.id}:${ctx.path}:task-var-name'),
        param: ctx.param,
        variables: variables,
        onChanged: (value) =>
            unawaited(_setParamValue(ctx.node.id, ctx.path, value)),
      ),
    );
  }

  Widget _buildHtmlTagListEditor(ParamEditorContext ctx) {
    return HtmlTagListField(
      key: ValueKey('${ctx.node.id}:${ctx.path}:html-tag-list'),
      param: ctx.param,
      commonTags: htmlPreserveCommonTags,
      onChanged: (value) =>
          unawaited(_setParamValue(ctx.node.id, ctx.path, value)),
    );
  }

  Widget _buildPlaywrightKeyEditor(ParamEditorContext ctx) {
    return PlaywrightKeyField(
      param: ctx.param,
      onChanged: (value) =>
          unawaited(_setParamValue(ctx.node.id, ctx.path, value)),
    );
  }

  Widget _buildTablePdfFieldStylesEditor(ParamEditorContext ctx) {
    return TablePdfFieldStylesField(
      key: ValueKey('${ctx.node.id}:${ctx.path}:table-pdf-styles'),
      api: _api,
      taskId: _task?.id,
      tableValue: ctx.node.input.child('table')?.value?.toString() ?? '',
      param: ctx.param,
      onChanged: (value) =>
          unawaited(_setParamValue(ctx.node.id, ctx.path, value)),
    );
  }

  Widget _buildTaskVarProperties(NodeReadModel node) {
    final operation =
        node.input.child('operation')?.value?.toString() ?? 'read';
    final children = <Widget>[];
    final operationParam = node.input.child('operation');
    if (operationParam != null) {
      children.add(
        _buildParamNodeField(node, operationParam, 'input/operation'),
      );
    }
    final variableParam =
        node.input.child('variableName') ?? node.input.child('variableId');
    if (variableParam != null) {
      children.add(
        _buildParamNodeField(
          node,
          variableParam,
          'input/${variableParam.name}',
        ),
      );
    }
    if (operation == 'write' || operation == 'set') {
      final valueParam = node.input.child('value');
      if (valueParam != null) {
        children.add(_buildParamNodeField(node, valueParam, 'input/value'));
      }
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: children,
    );
  }

  Widget _buildFlowOutputProperties(NodeReadModel node) {
    if (node.input.children.isEmpty) {
      final isTaskOutput = node.typeKey == 'flow.output';
      return Text(
        isTaskOutput
            ? '当前任务还没有定义输出参数。请先在任务设置中添加输出参数。'
            : '当前流程还没有定义输出参数。请先在流程属性中添加输出参数。',
        style: const TextStyle(fontSize: 11, color: Colors.white38),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final param in _sortedParams(node.input.children))
          _buildParamNodeField(node, param, 'input/${param.name}'),
      ],
    );
  }

  Widget _buildScriptRunOutputParams(NodeReadModel node) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _buildEditableOutputParams(node),
        Align(
          alignment: Alignment.centerRight,
          child: Tooltip(
            message: '运行脚本后，根据 stdout 中的 JSON 自动补充输出参数',
            child: TextButton.icon(
              onPressed: () => unawaited(_buildScriptOutput(node)),
              icon: const Icon(Icons.auto_fix_high, size: 14),
              label: const Text('从运行结果生成输出参数', style: TextStyle(fontSize: 10)),
              style: TextButton.styleFrom(
                minimumSize: Size.zero,
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildEditableOutputParams(NodeReadModel node) {
    return InlineParamTreeEditor(
      key: ValueKey('${node.id}:output:${node.output.children.length}'),
      label: '输出参数',
      emptyText: '暂无输出参数',
      nodeId: node.id,
      path: 'output',
      children: node.output.children,
      onChanged: (children) => unawaited(
        _apply([
          {
            'op': 'set_param_children',
            'nodeId': node.id,
            'path': 'output',
            'children': children,
          },
        ]),
      ),
    );
  }

  Widget _buildReadOnlyOutputParams(NodeReadModel node) {
    String emptyText = '该节点没有输出参数。';
    String hint = '输出参数由节点类型固定定义，仅供引用，不可编辑或删除。';
    if (node.typeKey == 'workflow.run') {
      emptyText = '目标流程未定义输出参数。';
      hint = '由目标流程的输出参数决定；请点击画布空白处，在流程属性中修改。';
    } else if (node.typeKey == 'data.var') {
      hint = '由任务输入参数定义自动生成，不可手动编辑或删除。';
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: ParamSection(
        title: '输出参数',
        titleStyle: const TextStyle(
          fontSize: 12,
          fontWeight: FontWeight.w600,
          color: Colors.white,
        ),
        children: [
          if (node.output.children.isEmpty)
            Text(
              emptyText,
              style: const TextStyle(fontSize: 10, color: Colors.white38),
            )
          else
            ..._readOnlyParamRows(node.output.children, 0),
          const SizedBox(height: 4),
          Text(
            hint,
            style: const TextStyle(fontSize: 9, color: Colors.white38),
          ),
        ],
      ),
    );
  }

  List<Widget> _readOnlyParamRows(List<ParamReadModel> params, int depth) {
    return [
      for (final param in _sortedParams(params)) ...[
        Padding(
          padding: EdgeInsets.only(left: depth * 12.0, top: 3),
          child: Builder(
            builder: (context) {
              final title = param.title?.trim();
              final label =
                  title != null && title.isNotEmpty && title != param.name
                  ? '${param.name}  ·  $title'
                  : param.name;
              return Text(
                '$label  ·  ${param.type}'
                '${param.required ? ' · 必填' : ''}',
                style: const TextStyle(fontSize: 10, color: Color(0xFF9DB7D9)),
              );
            },
          ),
        ),
        if (param.children.isNotEmpty)
          ..._readOnlyParamRows(param.children, depth + 1),
      ],
    ];
  }

  Map<String, Object?> _workflowOutputChild(
    String nodeId,
    ParamReadModel param,
    String prefix,
  ) {
    return {
      'id': '$nodeId-out-$prefix${param.name}',
      'name': param.name,
      'valueType': param.type,
      'children': [
        for (var index = 0; index < param.children.length; index += 1)
          _workflowOutputChild(
            nodeId,
            param.children[index],
            '$prefix${param.name}-$index-',
          ),
      ],
      if (param.title != null) 'title': param.title,
      if (param.description != null) 'description': param.description,
      if (param.required) 'required': true,
    };
  }

  Future<void> _syncSubflowWorkflow(
    NodeReadModel node,
    WorkflowReadModel workflow,
    List<Map<String, Object?>>? syncedVariables,
  ) async {
    final outputChildren = [
      for (var index = 0; index < workflow.outputParams.length; index += 1)
        _workflowOutputChild(node.id, workflow.outputParams[index], '$index-'),
    ];
    final outputSignature =
        '${workflow.workflowId}:${const JsonEncoder().convert(outputChildren)}';
    final syncOutput = _subflowOutputSync[node.id] != outputSignature;
    final commands = <Map<String, Object?>>[];
    if (syncedVariables != null) {
      commands.addAll([
        {
          'op': 'clear_param_value',
          'nodeId': node.id,
          'path': 'input/variables',
        },
        {
          'op': 'set_param_children',
          'nodeId': node.id,
          'path': 'input/variables',
          'children': syncedVariables,
        },
      ]);
    }
    if (syncOutput) {
      commands.add({
        'op': 'set_param_children',
        'nodeId': node.id,
        'path': 'output',
        'children': outputChildren,
      });
    }
    if (commands.isEmpty) return;
    final result = await _apply(commands);
    if (result != null && syncOutput) {
      _subflowOutputSync[node.id] = outputSignature;
    }
  }

  Widget _buildTableRowsField(
    NodeReadModel node,
    ParamReadModel param,
    String path,
    String label,
  ) {
    if (param.ref != null) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: _ParamEditor(
          key: ValueKey('${node.id}:$path:table-rows-ref'),
          label: param.name,
          displayLabel: param.title ?? label,
          type: param.type,
          required: param.required,
          param: param,
          nodeId: node.id,
          path: path,
          referenceNodes: _predecessorNodesFor(node.id),
          taskVariables: _referenceVariables,
          refInvalid: !_isParamRefResolvable(param.ref!),
          onValue: (value) => _setParamValue(node.id, path, value),
          onRef: (ref) => _setParamRef(node.id, path, ref),
          onClearRef: () => _clearParamRef(node.id, path),
          onInvalid: _showError,
        ),
      );
    }
    final rows = _tableRowsFor(param);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: ParamTitle(
                  label: label,
                  typeLabel: paramShortType(param.type),
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              if (param.children.isEmpty && rows.isEmpty)
                IconButton(
                  tooltip: '整个数据行引用前序节点输出',
                  onPressed: () => _pickRowsRef(node, path),
                  icon: const Icon(Icons.link, size: 15),
                  visualDensity: VisualDensity.compact,
                ),
              TextButton.icon(
                onPressed: () => unawaited(_addTableRow(node, param, path)),
                icon: const Icon(Icons.add, size: 15),
                label: const Text('添加行', style: TextStyle(fontSize: 11)),
              ),
            ],
          ),
          if (rows.isEmpty)
            const Text(
              '暂无数据行；点击“添加行”按表结构创建。',
              style: TextStyle(fontSize: 10, color: Colors.white38),
            )
          else
            for (final row in rows) _buildTableRow(node, param, path, row),
        ],
      ),
    );
  }

  bool _isTableRefValue(Object? value) {
    return value is String &&
        RegExp(r'^[$#][^/\s]+/[^\s/]+(?:/[^\s/]+)*$').hasMatch(value.trim());
  }

  String _inferredValueType(Object? value) {
    if (value is bool) return 'boolean';
    if (value is int) return 'integer';
    if (value is num) return 'number';
    if (value is List) return 'array';
    if (value is Map) return 'object';
    return 'string';
  }

  ParamReadModel _tableCellModel(String name, Object? value) {
    if (_isTableRefValue(value)) {
      return ParamReadModel(
        name: name,
        type: 'string',
        editor: 'value-input',
        ref: value as String,
        children: const <ParamReadModel>[],
      );
    }
    final type = _inferredValueType(value);
    return ParamReadModel(
      name: name,
      type: type,
      editor: type == 'object' || type == 'array' ? 'value-input' : null,
      value: value,
      children: const <ParamReadModel>[],
    );
  }

  List<ParamReadModel> _tableRowsFor(ParamReadModel param) {
    if (param.children.isNotEmpty) return _sortedParams(param.children);
    final value = param.value;
    if (value is Map) {
      return [
        ParamReadModel(
          name: '[0]',
          type: 'object',
          children: [
            for (final entry in value.entries)
              _tableCellModel(entry.key.toString(), entry.value),
          ],
        ),
      ];
    }
    if (value is! List) return const <ParamReadModel>[];
    return [
      for (var index = 0; index < value.length; index += 1)
        if (value[index] is Map)
          ParamReadModel(
            name: '[$index]',
            type: 'object',
            children: [
              for (final entry in (value[index] as Map).entries)
                _tableCellModel(entry.key.toString(), entry.value),
            ],
          ),
    ];
  }

  Widget _buildTableRow(
    NodeReadModel node,
    ParamReadModel param,
    String path,
    ParamReadModel row,
  ) {
    final expansionKey = '${node.id}:$path/${row.name}';
    final expanded = _paramExpansion[expansionKey] ?? false;
    return Column(
      key: ValueKey(expansionKey),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InkWell(
          onTap: () {
            setState(() => _paramExpansion[expansionKey] = !expanded);
          },
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
            child: Row(
              children: [
                Icon(
                  expanded
                      ? Icons.keyboard_arrow_down
                      : Icons.keyboard_arrow_right,
                  size: 16,
                  color: Colors.white54,
                ),
                const SizedBox(width: 2),
                Expanded(
                  child: Text(
                    row.name,
                    style: const TextStyle(fontSize: 11, color: Colors.white70),
                  ),
                ),
                IconButton(
                  tooltip: '删除行',
                  onPressed: () =>
                      unawaited(_removeTableRow(node, param, path, row)),
                  icon: const Icon(Icons.delete_outline, size: 15),
                  visualDensity: VisualDensity.compact,
                ),
              ],
            ),
          ),
        ),
        if (expanded)
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 0, 8, 6),
            child: Column(
              children: [
                for (final field in _sortedParams(row.children))
                  _buildParamNodeField(
                    node,
                    field,
                    '$path/${row.name}/${field.name}',
                    parentPath: '$path/${row.name}',
                  ),
              ],
            ),
          ),
      ],
    );
  }

  Future<void> _pickRowsRef(NodeReadModel node, String path) async {
    final ref = await showDialog<String>(
      context: context,
      builder: (context) => ReferencePickerDialog(
        nodes: _predecessorNodesFor(node.id),
        taskVariables: _referenceVariables,
      ),
    );
    if (ref == null || ref.isEmpty) return;
    await _setParamRef(node.id, path, ref);
  }

  Map<String, Object?> _paramNodeMap(ParamReadModel param, String prefix) {
    return {
      'id': '$prefix/${param.name}',
      'name': param.name,
      'valueType': param.type,
      'children': [
        for (final child in param.children)
          _paramNodeMap(child, '$prefix/${param.name}'),
      ],
      if (param.value != null) 'value': param.value,
      if (param.ref != null) 'ref': param.ref,
      if (param.description != null) 'description': param.description,
      if (param.required) 'required': true,
    };
  }

  Map<String, Object?> _tableCellCommand(
    String id,
    String name,
    Object? value,
  ) {
    if (_isTableRefValue(value)) {
      return {
        'id': id,
        'name': name,
        'valueType': 'string',
        'editor': 'value-input',
        'ref': value,
        'children': <Object?>[],
      };
    }
    final type = _inferredValueType(value);
    return {
      'id': id,
      'name': name,
      'valueType': type,
      if (type == 'object' || type == 'array') 'editor': 'value-input',
      'children': <Object?>[],
      if (value != null) 'value': value,
    };
  }

  List<Map<String, Object?>> _rowsChildren(ParamReadModel param) {
    if (param.children.isNotEmpty) {
      return [
        for (var index = 0; index < param.children.length; index += 1)
          _paramNodeMap(param.children[index], '${param.name}-$index'),
      ];
    }
    final value = param.value;
    final stamp = DateTime.now().microsecondsSinceEpoch;
    if (value is Map) {
      return [
        {
          'id': '$stamp-row-0',
          'name': '[0]',
          'valueType': 'object',
          'children': [
            for (final entry in value.entries)
              _tableCellCommand(
                '$stamp-row-0-${entry.key}',
                entry.key.toString(),
                entry.value,
              ),
          ],
        },
      ];
    }
    if (value is! List) return [];
    return [
      for (var index = 0; index < value.length; index += 1)
        if (value[index] is Map)
          {
            'id': '$stamp-row-$index',
            'name': '[$index]',
            'valueType': 'object',
            'children': [
              for (final entry in (value[index] as Map).entries)
                _tableCellCommand(
                  '$stamp-row-$index-${entry.key}',
                  entry.key.toString(),
                  entry.value,
                ),
            ],
          },
    ];
  }

  Future<void> _addTableRow(
    NodeReadModel node,
    ParamReadModel param,
    String path,
  ) async {
    final api = _api;
    final task = _task;
    if (api == null || task == null) return;
    final tableRef = node.input.child('table')?.value?.toString() ?? '';
    if (tableRef.isEmpty) {
      _showError('请先选择数据表');
      return;
    }
    final children = _rowsChildren(param);
    var index = 0;
    for (final child in children) {
      final match = RegExp(r'^\[(\d+)\]$').firstMatch('${child['name']}');
      if (match != null) {
        index = math.max(index, int.parse(match.group(1)!) + 1);
      }
    }
    var fields = const <TaskTableField>[];
    try {
      final tables = await api.listTaskTables(task.id);
      fields =
          tables
              .where((item) => item.id == tableRef || item.name == tableRef)
              .firstOrNull
              ?.fields ??
          const <TaskTableField>[];
    } catch (_) {}
    children.add({
      'id': '${node.id}-row-$index',
      'name': '[$index]',
      'valueType': 'object',
      'children': [
        for (var fieldIndex = 0; fieldIndex < fields.length; fieldIndex += 1)
          {
            'id': '${node.id}-row-$index-$fieldIndex',
            'name': fields[fieldIndex].name,
            'valueType': fields[fieldIndex].valueType,
            'children': <Object?>[],
          },
      ],
    });
    await _apply([
      {'op': 'clear_param_value', 'nodeId': node.id, 'path': path},
      {
        'op': 'set_param_children',
        'nodeId': node.id,
        'path': path,
        'children': children,
      },
    ]);
  }

  Future<void> _removeTableRow(
    NodeReadModel node,
    ParamReadModel param,
    String path,
    ParamReadModel row,
  ) async {
    final children = _rowsChildren(
      param,
    ).where((child) => child['name'] != row.name).toList();
    await _apply([
      {'op': 'clear_param_value', 'nodeId': node.id, 'path': path},
      {
        'op': 'set_param_children',
        'nodeId': node.id,
        'path': path,
        'children': children,
      },
    ]);
  }

  String? _refValueType(String? ref) {
    if (ref == null || ref.isEmpty) return null;
    final variablePrefix = ref.startsWith('\$__vars/')
        ? '\$__vars/'
        : ref.startsWith('#__vars/')
        ? '#__vars/'
        : null;
    if (variablePrefix != null) {
      final name = ref.substring(variablePrefix.length).split('/').first;
      for (final variable in _referenceVariables) {
        if (variable.name == name) return variable.valueType;
      }
      return null;
    }
    final match = RegExp(r'^[$#]([^/]+)(?:/(.*))?$').firstMatch(ref);
    if (match == null) return null;
    final node = _predecessorNodesFor(
      _selectedNodeId ?? '',
    ).where((item) => item.id == match.group(1)).firstOrNull;
    if (node == null) return null;
    ParamReadModel current = node.output;
    for (final segment in (match.group(2) ?? '').split('/')) {
      if (segment.isEmpty || RegExp(r'^\[\d+\]$').hasMatch(segment)) {
        continue;
      }
      final next = current.child(segment);
      if (next == null) return null;
      current = next;
    }
    return current.type;
  }

  String _refLabel(String? ref) {
    if (ref == null || ref.isEmpty) return '未引用';
    if (ref.startsWith('\$__vars/') || ref.startsWith('#__vars/')) {
      final prefix = ref.startsWith('\$__vars/') ? '\$__vars/' : '#__vars/';
      return '任务输入参数 / ${ref.substring(prefix.length)}';
    }
    final match = RegExp(r'^[$#]([^/]+)(?:/(.*))?$').firstMatch(ref);
    if (match == null) return ref;
    final node = _predecessorNodesFor(
      _selectedNodeId ?? '',
    ).where((item) => item.id == match.group(1)).firstOrNull;
    if (node == null) return ref;
    final path = match.group(2);
    if (path == null || path.isEmpty) return node.title;
    return '${node.title} / ${_refPathLabel(node, path)}';
  }

  String _refPathLabel(NodeReadModel node, String path) {
    ParamReadModel current = node.output;
    final labels = <String>[];
    for (final segment in path.split('/')) {
      if (segment.isEmpty) continue;
      if (RegExp(r'^\[\d+\]$').hasMatch(segment)) {
        labels.add(segment);
        continue;
      }
      final next = current.child(segment);
      if (next == null) {
        labels.add(segment);
        continue;
      }
      final title = next.title?.trim();
      labels.add(title != null && title.isNotEmpty ? title : next.name);
      current = next;
    }
    return labels.join(' / ');
  }

  Widget _buildIfConditionSection(NodeReadModel node) {
    final left = node.input.child('left');
    final operator = node.input.child('operator');
    final right = node.input.child('right');
    if (left == null || operator == null || right == null) {
      return const Text(
        'IF 节点参数不完整。',
        style: TextStyle(fontSize: 11, color: Color(0xFFF85149)),
      );
    }
    final leftType = _refValueType(left.ref);
    final rightRef = right.ref;
    final options = ifOperatorsForType(leftType);
    final current = operator.value?.toString() ?? 'equals';
    final selected = options.contains(current) ? current : options.first;
    final needsRight = ifOperatorNeedsRight(selected);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const ParamTitle(
          label: '左值',
          style: TextStyle(fontSize: 12, color: Colors.white70),
        ),
        const SizedBox(height: 3),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
          decoration: BoxDecoration(
            color: const Color(0xFF0F141B),
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: const Color(0xFF2B3442)),
          ),
          child: Row(
            children: [
              const Icon(Icons.link, size: 14, color: Color(0xFF79B8FF)),
              const SizedBox(width: 5),
              Expanded(
                child: Text(
                  left.ref == null
                      ? '请选择前序节点输出'
                      : '${_refLabel(left.ref)}${leftType == null ? '' : '  ·  $leftType'}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 11,
                    color: left.ref == null
                        ? Colors.white38
                        : const Color(0xFF9DB7D9),
                  ),
                ),
              ),
              IconButton(
                tooltip: '选择左值引用',
                onPressed: () => _pickIfLeftRef(node, operator, options),
                icon: const Icon(Icons.link, size: 15),
                visualDensity: VisualDensity.compact,
              ),
              if (left.ref != null)
                IconButton(
                  tooltip: '清除引用',
                  onPressed: () => _clearParamRef(node.id, 'input/left'),
                  icon: const Icon(Icons.close, size: 14),
                  visualDensity: VisualDensity.compact,
                ),
            ],
          ),
        ),
        const SizedBox(height: 8),
        const ParamTitle(
          label: '比较方式',
          style: TextStyle(fontSize: 12, color: Colors.white70),
        ),
        const SizedBox(height: 3),
        DropdownButtonFormField<String>(
          initialValue: selected,
          isExpanded: true,
          decoration: const InputDecoration(
            isDense: true,
            contentPadding: EdgeInsets.symmetric(horizontal: 8, vertical: 8),
            border: OutlineInputBorder(),
          ),
          style: const TextStyle(fontSize: 12, color: Colors.white),
          dropdownColor: const Color(0xFF1A2028),
          items: [
            for (final option in options)
              DropdownMenuItem(
                value: option,
                child: Text(ifOperatorLabel(option)),
              ),
          ],
          onChanged: (value) {
            if (value == null) return;
            unawaited(_setParamValue(node.id, 'input/operator', value));
          },
        ),
        if (needsRight) ...[
          const SizedBox(height: 8),
          IfRightValueField(
            key: ValueKey(
              '${node.id}:if-right:${leftType ?? 'string'}:$selected:${rightRef ?? ''}',
            ),
            type: selected.startsWith('length')
                ? 'integer'
                : selected == 'in' || selected == 'notIn'
                ? 'array'
                : (leftType == 'array' || leftType == 'object') &&
                      (selected == 'contains' || selected == 'notContains')
                ? 'string'
                : leftType ?? 'string',
            value: right.value,
            reference: rightRef,
            referenceLabel: rightRef == null ? null : _refLabel(rightRef),
            referenceType: rightRef == null ? null : _refValueType(rightRef),
            onPickReference: () => _pickIfRightRef(node),
            onClearReference: () => _clearParamRef(node.id, 'input/right'),
            onChanged: (value) => _setParamValue(node.id, 'input/right', value),
            onInvalid: _showError,
          ),
        ],
      ],
    );
  }

  Future<void> _pickIfRightRef(NodeReadModel node) async {
    final ref = await showDialog<String>(
      context: context,
      builder: (context) => ReferencePickerDialog(
        nodes: _predecessorNodesFor(node.id),
        taskVariables: _referenceVariables,
      ),
    );
    if (ref == null || ref.isEmpty) return;
    await _apply([
      {'op': 'clear_param_value', 'nodeId': node.id, 'path': 'input/right'},
      {
        'op': 'set_param_ref',
        'nodeId': node.id,
        'path': 'input/right',
        'ref': ref,
      },
    ], background: true);
  }

  Future<void> _pickIfLeftRef(
    NodeReadModel node,
    ParamReadModel operator,
    List<String> options,
  ) async {
    final ref = await showDialog<String>(
      context: context,
      builder: (context) => ReferencePickerDialog(
        nodes: _predecessorNodesFor(node.id),
        taskVariables: _referenceVariables,
      ),
    );
    if (ref == null || ref.isEmpty) return;
    await _setParamRef(node.id, 'input/left', ref);
    final type = _refValueType(ref);
    final nextOptions = ifOperatorsForType(type);
    final current = operator.value?.toString() ?? 'equals';
    if (!nextOptions.contains(current)) {
      await _setParamValue(node.id, 'input/operator', nextOptions.first);
    }
  }

  List<Widget> _buildSubflowParamsSection(NodeReadModel node) {
    if (node.typeKey != 'workflow.run') {
      return const [];
    }
    final api = _api;
    final task = _task;
    final workflowId = node.input.child('workflow')?.value?.toString() ?? '';
    if (api == null || task == null || workflowId.isEmpty) return const [];
    final variablesParam =
        node.input.child('variables') ??
        const ParamReadModel(
          name: 'variables',
          type: 'object',
          children: <ParamReadModel>[],
        );
    return [
      SubflowParamsField(
        key: ValueKey(
          '${_workflow?.workflowId ?? ''}:${node.id}:subflow:$workflowId',
        ),
        api: api,
        taskId: task.id,
        workflowId: workflowId,
        variablesParam: variablesParam,
        referenceNodes: _predecessorNodesFor(node.id),
        taskVariables: _referenceVariables,
        onPickRef: () => showDialog<String>(
          context: context,
          builder: (context) => ReferencePickerDialog(
            nodes: _predecessorNodesFor(node.id),
            taskVariables: _referenceVariables,
          ),
        ),
        onChanged: (children) => unawaited(
          _apply([
            {
              'op': 'clear_param_value',
              'nodeId': node.id,
              'path': 'input/variables',
            },
            {
              'op': 'set_param_children',
              'nodeId': node.id,
              'path': 'input/variables',
              'children': children,
            },
          ]),
        ),
        onWorkflowLoaded: (workflow, syncedVariables) =>
            _syncSubflowWorkflow(node, workflow, syncedVariables),
        onParentRef: (ref) => unawaited(
          _apply([
            {
              'op': 'set_param_children',
              'nodeId': node.id,
              'path': 'input/variables',
              'children': <Object?>[],
            },
            {
              'op': 'set_param_ref',
              'nodeId': node.id,
              'path': 'input/variables',
              'ref': ref,
            },
          ]),
        ),
        onClearParentRef: () =>
            unawaited(_clearParamRef(node.id, 'input/variables')),
      ),
      const SizedBox(height: 8),
    ];
  }

  Future<void> _buildScriptOutput(NodeReadModel node) async {
    final output = _run?.nodeStates[node.id]?.output;
    if (output is! Map) {
      _showError('还没有运行输出；先运行一次脚本节点');
      return;
    }
    final stdout = output['stdout'];
    if (stdout is! String) {
      _showError('脚本输出没有 stdout');
      return;
    }
    Object? parsed;
    try {
      parsed = jsonDecode(stdout);
    } catch (_) {
      _showError('stdout 不是 JSON，无法自动构建输出参数');
      return;
    }
    if (parsed is! Map) {
      _showError('stdout 必须是 JSON 对象');
      return;
    }
    var sequence = 0;
    String nextId() => '${node.id}-auto-${sequence++}';
    final existingNames = {
      for (final child in node.output.children) child.name,
    };
    final children = <Map<String, Object?>>[
      for (final child in node.output.children)
        _paramReadToCommand(child, nextId),
      for (final entry in parsed.entries)
        if (!existingNames.contains(entry.key.toString()) &&
            entry.key.toString().isNotEmpty)
          _paramValueToCommand(entry.key.toString(), entry.value, nextId, 0),
    ];
    await _apply([
      {
        'op': 'set_param_children',
        'nodeId': node.id,
        'path': 'output',
        'children': children,
      },
    ]);
  }

  Map<String, Object?> _paramReadToCommand(
    ParamReadModel param,
    String Function() nextId,
  ) {
    return {
      'id': nextId(),
      'name': param.name,
      'valueType': param.type,
      'children': [
        for (final child in param.children) _paramReadToCommand(child, nextId),
      ],
      if (param.title != null) 'title': param.title,
      if (param.description != null) 'description': param.description,
      if (param.required) 'required': true,
      if (param.editor != null) 'editor': param.editor,
      if (param.options.isNotEmpty) 'options': param.options,
      if (param.order != null) 'order': param.order,
      if (param.visible != null) 'visible': param.visible,
      if (param.value != null) 'value': param.value,
      if (param.ref != null) 'ref': param.ref,
      if (param.defaultValue != null) 'defaultValue': param.defaultValue,
    };
  }

  Map<String, Object?> _paramValueToCommand(
    String name,
    Object? value,
    String Function() nextId,
    int depth,
  ) {
    final type = value is bool
        ? 'boolean'
        : value is int
        ? 'integer'
        : value is num
        ? 'number'
        : value is List
        ? 'array'
        : value is Map
        ? 'object'
        : 'string';
    final children = <Map<String, Object?>>[];
    if (depth < 4 && value is Map) {
      for (final entry in value.entries) {
        children.add(
          _paramValueToCommand(
            entry.key.toString(),
            entry.value,
            nextId,
            depth + 1,
          ),
        );
      }
    } else if (depth < 4 && value is List && value.isNotEmpty) {
      children.add(_paramValueToCommand('[0]', value.first, nextId, depth + 1));
    }
    return {
      'id': nextId(),
      'name': name,
      'valueType': type,
      'children': children,
    };
  }

  Future<void> _ensureModelOptions() async {
    if (_modelOptionsLoaded || _modelOptionsLoading) return;
    final api = _api;
    if (api == null) return;
    _modelOptionsLoading = true;
    try {
      final models = await api.listModels();
      if (mounted) {
        setState(() {
          _modelOptions = models;
          _modelOptionsLoaded = true;
        });
      }
    } catch (_) {
      // Keep the current model visible; the picker reports real errors.
    } finally {
      _modelOptionsLoading = false;
    }
  }

  Widget _specialSectionTitle(String title) {
    return Padding(
      padding: const EdgeInsets.only(top: 6, bottom: 5),
      child: SectionTitle(label: title),
    );
  }

  Widget _buildStartInputHint(NodeReadModel node) {
    return const Text(
      '输入/输出参数在流程属性中配置：点击画布空白处即可编辑当前流程。',
      style: TextStyle(fontSize: 10, color: Colors.white38),
    );
  }

  Widget _buildExcelReadInput(NodeReadModel node) {
    final pathParam = node.input.child('path');
    final sheetParam = node.input.child('sheet');
    final headerRowParam = node.input.child('headerRow');
    final widgets = <Widget>[];
    if (pathParam != null) {
      widgets.add(_buildParamNodeField(node, pathParam, 'input/path'));
    }
    if (sheetParam != null) {
      final api = _api;
      final pathRef = pathParam?.ref;
      if (api == null || pathRef != null) {
        widgets.add(_buildParamNodeField(node, sheetParam, 'input/sheet'));
      } else {
        final cachePath =
            node.properties.child('excelSheetsPath')?.value?.toString() ?? '';
        final cacheNamesValue = node.properties.child('excelSheets')?.value;
        final cacheNames = cacheNamesValue is List
            ? [
                for (final item in cacheNamesValue)
                  if (item is String && item.trim().isNotEmpty) item,
              ]
            : const <String>[];
        widgets.add(
          ExcelSheetField(
            key: ValueKey(
              '${node.id}:excel-sheets:${pathParam?.value}:$pathRef',
            ),
            api: api,
            path: pathParam?.value?.toString() ?? '',
            param: sheetParam,
            cachedPath: cachePath,
            cachedSheets: cacheNames,
            onChanged: (value) =>
                unawaited(_setParamValue(node.id, 'input/sheet', value)),
            onSheetsCached: (path, sheets) =>
                _cacheExcelSheetsForNode(node.id, path, sheets),
          ),
        );
      }
    }
    if (headerRowParam != null) {
      widgets.add(
        _buildParamNodeField(node, headerRowParam, 'input/headerRow'),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: widgets,
    );
  }

  List<Widget> _buildPlaywrightNetworkNote(NodeReadModel node) {
    final operation =
        node.input.child('operation')?.value?.toString() ?? 'start';
    if (operation != 'start') return const [];
    return [
      Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: Colors.green.shade50,
          borderRadius: BorderRadius.circular(6),
          border: Border.all(color: Colors.green.shade300),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(
                  Icons.info_outline,
                  size: 16,
                  color: Colors.green.shade800,
                ),
                const SizedBox(width: 6),
                Text(
                  '来源（Origin）填写说明',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: Colors.green.shade900,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 7),
            Text(
              '• Origin 是“协议 + 域名 + 端口”，例如 https://api.example.com，不需要写后面的路径。',
              style: TextStyle(
                fontSize: 11,
                height: 1.45,
                color: Colors.green.shade900,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              '• 允许的来源：只记录列表中的来源；留空表示记录所有来源。',
              style: TextStyle(
                fontSize: 11,
                height: 1.45,
                color: Colors.green.shade900,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              '• 排除的来源：列表中的来源不会被记录；同时命中时排除优先。',
              style: TextStyle(
                fontSize: 11,
                height: 1.45,
                color: Colors.green.shade900,
              ),
            ),
          ],
        ),
      ),
    ];
  }

  List<Widget> _buildPlaywrightOpenSection(NodeReadModel node) {
    if (_task == null) return const [];
    return [
      _specialSectionTitle('Playwright 全局设置'),
      SwitchListTile(
        dense: true,
        contentPadding: EdgeInsets.zero,
        title: const Text('显示浏览器窗口', style: TextStyle(fontSize: 12)),
        subtitle: const Text(
          '关闭后当前任务所有 Playwright 节点以无头模式运行',
          style: TextStyle(fontSize: 10),
        ),
        value: _task!.showBrowserWindow,
        onChanged: _busy
            ? null
            : (value) => _setBrowserSettings(showBrowserWindow: value),
      ),
      SwitchListTile(
        dense: true,
        contentPadding: EdgeInsets.zero,
        title: const Text('隔离的会话', style: TextStyle(fontSize: 12)),
        subtitle: const Text(
          '为当前任务使用独立浏览器 profile',
          style: TextStyle(fontSize: 10),
        ),
        value: _task!.isolatedBrowser,
        onChanged: _busy
            ? null
            : (value) => _setBrowserSettings(isolatedBrowser: value),
      ),
      Align(
        alignment: Alignment.centerRight,
        child: OutlinedButton.icon(
          onPressed: () => _showPlaywrightConfigPreview(node),
          icon: const Icon(Icons.preview_outlined, size: 16),
          label: const Text('预览配置'),
          style: OutlinedButton.styleFrom(
            visualDensity: VisualDensity.compact,
            textStyle: const TextStyle(fontSize: 11),
          ),
        ),
      ),
      const SizedBox(height: 8),
    ];
  }

  Widget _buildNodeActions(NodeReadModel node) {
    if (node.typeKey == 'flow.comment') return const SizedBox.shrink();
    final workflow = _workflow;
    if (workflow == null) return const SizedBox.shrink();
    final targets = workflow.nodes.where((item) => item.id != node.id).toList()
      ..sort((a, b) => a.title.compareTo(b.title));
    final errorAction =
        const ['pause', 'ignore', 'jump'].contains(node.errorAction)
        ? node.errorAction
        : 'pause';
    final resumeAction =
        const [
          'rerunCurrent',
          'runNext',
          'jumpToNode',
        ].contains(node.resumeAction)
        ? node.resumeAction
        : 'rerunCurrent';
    final errorJumpMissing =
        errorAction == 'jump' &&
        (node.errorJumpNodeId == null ||
            workflow.node(node.errorJumpNodeId!) == null);
    final resumeJumpMissing =
        resumeAction == 'jumpToNode' &&
        (node.resumeJumpNodeId == null ||
            workflow.node(node.resumeJumpNodeId!) == null);

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: const Color(0xFF11161E),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFF2A3340)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Row(children: [SectionTitle(label: '错误与恢复')]),
          const SizedBox(height: 8),
          _buildActionDropdown(
            label: '节点失败时',
            value: errorAction,
            items: const [
              DropdownMenuItem(value: 'pause', child: Text('暂停流程')),
              DropdownMenuItem(value: 'ignore', child: Text('忽略并继续')),
              DropdownMenuItem(value: 'jump', child: Text('跳转到节点')),
            ],
            onChanged: _busy
                ? null
                : (value) {
                    if (value == null || value == errorAction) return;
                    if (value == 'jump') {
                      if (targets.isEmpty) {
                        _showError('没有可跳转的其他节点');
                        return;
                      }
                      _updateNodeAction(node.id, {
                        'errorAction': 'jump',
                        'errorJumpNodeId': targets.first.id,
                      });
                    } else {
                      _updateNodeAction(node.id, {
                        'errorAction': value,
                        'errorJumpNodeId': null,
                      });
                    }
                  },
          ),
          if (errorAction == 'jump') ...[
            const SizedBox(height: 8),
            if (errorJumpMissing)
              const Text(
                '请选择失败跳转目标',
                style: TextStyle(fontSize: 11, color: Color(0xFFE3B341)),
              )
            else
              _buildNodeTargetDropdown(
                key: 'error-jump',
                label: '失败跳转目标',
                value: node.errorJumpNodeId,
                targets: targets,
                onChanged: (target) =>
                    _updateNodeAction(node.id, {'errorJumpNodeId': target}),
              ),
          ],
          const SizedBox(height: 10),
          _buildActionDropdown(
            label: '恢复方式',
            value: resumeAction,
            items: const [
              DropdownMenuItem(value: 'rerunCurrent', child: Text('重试失败节点')),
              DropdownMenuItem(value: 'runNext', child: Text('跳过失败节点')),
              DropdownMenuItem(value: 'jumpToNode', child: Text('跳转到节点')),
            ],
            onChanged: _busy
                ? null
                : (value) {
                    if (value == null || value == resumeAction) return;
                    if (value == 'jumpToNode') {
                      if (targets.isEmpty) {
                        _showError('没有可跳转的其他节点');
                        return;
                      }
                      _updateNodeAction(node.id, {
                        'resumeAction': 'jumpToNode',
                        'resumeJumpNodeId': targets.first.id,
                      });
                    } else {
                      _updateNodeAction(node.id, {
                        'resumeAction': value,
                        'resumeJumpNodeId': null,
                      });
                    }
                  },
          ),
          if (resumeAction == 'jumpToNode') ...[
            const SizedBox(height: 8),
            if (resumeJumpMissing)
              const Text(
                '请选择恢复跳转目标',
                style: TextStyle(fontSize: 11, color: Color(0xFFE3B341)),
              )
            else
              _buildNodeTargetDropdown(
                key: 'resume-jump',
                label: '恢复跳转目标',
                value: node.resumeJumpNodeId,
                targets: targets,
                onChanged: (target) =>
                    _updateNodeAction(node.id, {'resumeJumpNodeId': target}),
              ),
          ],
        ],
      ),
    );
  }

  Widget _buildNodeTargetDropdown({
    required String key,
    required String label,
    required String? value,
    required List<NodeReadModel> targets,
    required ValueChanged<String> onChanged,
  }) {
    final valid = value != null && targets.any((node) => node.id == value);
    return _buildActionDropdown<String>(
      key: key,
      label: label,
      value: valid ? value : null,
      items: [
        for (final target in targets)
          DropdownMenuItem(
            value: target.id,
            child: Text(target.title.isEmpty ? target.typeKey : target.title),
          ),
      ],
      onChanged: _busy
          ? null
          : (target) {
              if (target != null) onChanged(target);
            },
    );
  }

  Widget _buildActionDropdown<T>({
    String? key,
    required String label,
    required T? value,
    required List<DropdownMenuItem<T>> items,
    required ValueChanged<T?>? onChanged,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          label,
          style: const TextStyle(fontSize: 11, color: Colors.white54),
        ),
        const SizedBox(height: 4),
        Container(
          key: key == null ? null : ValueKey(key),
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
          decoration: BoxDecoration(
            border: Border.all(color: const Color(0xFF394253)),
            borderRadius: BorderRadius.circular(6),
          ),
          child: DropdownButtonHideUnderline(
            child: DropdownButton<T>(
              value: value,
              isExpanded: true,
              isDense: false,
              itemHeight: 48,
              iconSize: 18,
              dropdownColor: const Color(0xFF1A2028),
              style: const TextStyle(fontSize: 12, color: Colors.white70),
              items: items,
              onChanged: onChanged,
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _editNodeName(NodeReadModel node) async {
    final controller = TextEditingController(
      text: node.title.isEmpty ? '' : node.title,
    );
    final value = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('修改节点名称'),
        content: SizedBox(
          width: 360,
          child: TextField(
            controller: controller,
            autofocus: true,
            decoration: const InputDecoration(labelText: '节点名称'),
            onSubmitted: (value) => Navigator.pop(context, value),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, controller.text),
            child: const Text('保存'),
          ),
        ],
      ),
    );
    controller.dispose();
    if (value == null) return;
    final name = value.trim();
    if (name.isEmpty || name == node.title) return;
    await _updateNodeAction(node.id, {'name': name});
  }

  Future<void> _updateNodeAction(
    String nodeId,
    Map<String, Object?> fields,
  ) async {
    await _apply([
      {'op': 'update_node', 'nodeId': nodeId, ...fields},
    ]);
  }

  List<NodeReadModel> _predecessorNodesFor(String nodeId) {
    final workflow = _workflow;
    if (workflow == null) return const [];
    final incoming = <String, List<String>>{};
    for (final connection in workflow.connections) {
      incoming
          .putIfAbsent(connection.toNodeId, () => [])
          .add(connection.fromNodeId);
    }
    final visited = <String>{};
    final queue = <String>[nodeId];
    while (queue.isNotEmpty) {
      final current = queue.removeAt(0);
      for (final source in incoming[current] ?? const <String>[]) {
        if (visited.add(source)) queue.add(source);
      }
    }
    visited.remove(nodeId);
    return workflow.nodes.where((node) => visited.contains(node.id)).toList();
  }

  List<TaskVariableModel> get _referenceVariables => [
    ..._taskInputVariables(),
    ..._workflowInputVariables(),
  ];

  List<TaskVariableModel> _taskInputVariables() {
    final task = _task;
    if (task == null) return const [];
    if (task.inputParams.isEmpty) return task.variables;
    final result = <TaskVariableModel>[];
    void add(ParamReadModel param, String prefix) {
      final path = prefix.isEmpty ? param.name : '$prefix/${param.name}';
      if (path.split('/').first.startsWith('__')) return;
      result.add(
        TaskVariableModel(
          name: path,
          valueType: param.type,
          title: param.title,
          value: param.value,
          defaultValue: param.defaultValue,
          description: param.description,
        ),
      );
      for (final child in param.children) {
        add(child, path);
      }
    }

    for (final param in task.inputParams) {
      add(param, '');
    }
    return result;
  }

  List<TaskVariableModel> _workflowInputVariables() {
    final workflow = _workflow;
    if (workflow == null) return const [];
    final start = workflow.nodes
        .where((node) => node.typeKey == 'flow.start')
        .firstOrNull;
    final params = workflow.inputParams.isNotEmpty
        ? workflow.inputParams
        : (start?.input.children ?? const <ParamReadModel>[]);
    final result = <TaskVariableModel>[];
    void add(ParamReadModel param, String prefix) {
      final path = prefix.isEmpty ? param.name : '$prefix/${param.name}';
      result.add(
        TaskVariableModel(
          name: path,
          valueType: param.type,
          title: param.title,
          description: param.description,
          workflowInput: true,
        ),
      );
      for (final child in param.children) {
        add(child, path);
      }
    }

    for (final param in params) {
      add(param, '');
    }
    return result;
  }

  bool _isParamRefResolvable(String ref) {
    if (ref.startsWith('\$__vars/') || ref.startsWith('#__vars/')) {
      final prefix = ref.startsWith('\$__vars/') ? '\$__vars/' : '#__vars/';
      final path = ref.substring(prefix.length);
      final variables = _referenceVariables;
      if (variables.any((variable) => variable.name == path)) return true;
      final name = path.split('/').first;
      return variables.any((variable) => variable.name == name);
    }
    final match = RegExp(r'^[$#]([^/]+)').firstMatch(ref);
    final nodeId = match?.group(1);
    if (nodeId == null) return false;
    return _workflow?.nodes.any((node) => node.id == nodeId) ?? false;
  }

  bool _isParamHidden(
    NodeReadModel node,
    ParamReadModel param,
    String? parentPath,
  ) {
    if (param.name == 'channel' &&
        parentPath == 'input/browser/launchOptions') {
      final browserName =
          node.input
              .child('browser')
              ?.child('browserName')
              ?.value
              ?.toString() ??
          'chromium';
      return browserName != 'chromium';
    }
    if ((param.name == 'width' || param.name == 'height') &&
        parentPath == 'input/saveVideo') {
      final enabled =
          node.input.child('saveVideo')?.child('enabled')?.value == true;
      return !enabled;
    }
    if (node.typeKey == 'browser.playwright.session' ||
        node.typeKey == 'browser.playwright.tabs') {
      final operation =
          node.input.child('operation')?.value?.toString() ??
          (node.typeKey == 'browser.playwright.session' ? 'info' : 'list');
      if (param.name == 'pageIndex') {
        return node.typeKey == 'browser.playwright.session'
            ? operation != 'activate'
            : operation != 'select' && operation != 'close';
      }
    }
    if (node.typeKey == 'browser.playwright.keyboard') {
      final operation =
          node.input.child('operation')?.value?.toString() ?? 'press';
      if (param.name == 'key') return operation == 'type';
      if (param.name == 'text') return operation != 'type';
    }
    if (node.typeKey == 'browser.playwright.mouse') {
      final operation =
          node.input.child('operation')?.value?.toString() ?? 'click';
      if (param.name == 'x' || param.name == 'y') {
        return operation != 'click' && operation != 'move';
      }
      if (param.name == 'deltaX' || param.name == 'deltaY') {
        return operation != 'wheel';
      }
    }
    if (node.typeKey == 'browser.playwright.dialog' &&
        param.name == 'promptText') {
      final operation =
          node.input.child('operation')?.value?.toString() ??
          node.input.child('mode')?.value?.toString() ??
          'accept';
      return operation == 'dismiss';
    }
    if (node.typeKey == 'browser.playwright.tracing' && param.name == 'path') {
      final operation =
          node.input.child('operation')?.value?.toString() ?? 'start';
      return operation != 'stop';
    }
    if (node.typeKey == 'browser.playwright.testing' &&
        param.name == 'expected') {
      final operation =
          node.input.child('operation')?.value?.toString() ?? 'visible';
      return operation != 'visible';
    }
    if (node.typeKey == 'browser.playwright.cookie') {
      final operation =
          node.input.child('operation')?.value?.toString() ?? 'get';
      if (param.name == 'urls') return operation != 'get';
      if (param.name == 'cookies') return operation != 'set';
      if (param.name == 'name') return operation != 'delete';
    }
    if (node.typeKey == 'browser.playwright.storage_data') {
      final operation =
          node.input.child('operation')?.value?.toString() ?? 'get';
      if (param.name == 'key') {
        return operation == 'list' || operation == 'clear';
      }
      if (param.name == 'value') return operation != 'set';
    }
    if (node.typeKey == 'browser.playwright.network') {
      final operation =
          node.input.child('operation')?.value?.toString() ?? 'start';
      if (param.name == 'allowedOrigins' || param.name == 'blockedOrigins') {
        return operation != 'start';
      }
    }
    if (node.typeKey == 'browser.playwright.route') {
      final operation =
          node.input.child('operation')?.value?.toString() ?? 'add';
      final mode = node.input.child('mode')?.value?.toString() ?? 'continue';
      if (param.name == 'pattern') return operation == 'clear';
      if (param.name == 'mode') return operation != 'add';
      if (param.name == 'status' ||
          param.name == 'contentType' ||
          param.name == 'body') {
        return operation != 'add' || mode != 'fulfill';
      }
    }
    if (node.typeKey == 'io.file_read_write' && param.name == 'text') {
      final operation =
          node.input.child('operation')?.value?.toString() ?? 'read';
      return operation == 'read';
    }
    return false;
  }

  List<ParamReadModel> _sortedParams(Iterable<ParamReadModel> params) {
    final list = params.toList();
    final positions = {
      for (var index = 0; index < list.length; index++) list[index]: index,
    };
    list.sort((left, right) {
      final byOrder = (left.order ?? 1 << 30).compareTo(right.order ?? 1 << 30);
      return byOrder != 0
          ? byOrder
          : (positions[left] ?? 0).compareTo(positions[right] ?? 0);
    });
    return list;
  }

  Widget _buildKeyFieldsEditor(ParamEditorContext ctx) {
    final node = ctx.node;
    final param = ctx.param;
    return TableKeyFieldsParamField(
      key: ValueKey('${node.id}:${ctx.path}:key-fields'),
      api: _api!,
      taskId: _task!.id,
      tableRef: node.input.child('table')?.value?.toString() ?? '',
      values: [
        for (final item
            in (param.value is List ? param.value as List : const []))
          item.toString(),
      ],
      onChanged: (values) =>
          unawaited(_setParamValue(node.id, ctx.path, values)),
    );
  }

  Widget _buildTableRowsEditor(ParamEditorContext ctx) {
    return _buildTableRowsField(ctx.node, ctx.param, ctx.path, ctx.label);
  }

  Widget _buildTableConditionsEditor(ParamEditorContext ctx) {
    final api = _api;
    final task = _task;
    if (api == null || task == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: _TableConditionsField(
        key: ValueKey('${ctx.node.id}:${ctx.path}:conditions'),
        api: api,
        task: task,
        node: ctx.node,
        param: ctx.param,
        label: ctx.label,
        basePath: ctx.path,
        referenceNodes: _predecessorNodesFor(ctx.node.id),
        taskVariables: _referenceVariables,
        logicValue: ctx.node.input.child('logic')?.value?.toString() == 'or'
            ? 'or'
            : 'and',
        onSetLogic: (value) =>
            _setParamValue(ctx.node.id, 'input/logic', value),
        onSetChildren: (children) async {
          await _apply([
            {
              'op': 'set_param_children',
              'nodeId': ctx.node.id,
              'path': ctx.path,
              'children': children,
            },
          ], background: true);
        },
        onSetValue: (path, value) => _setParamValue(ctx.node.id, path, value),
        onSetRef: (path, ref) => _setParamRef(ctx.node.id, path, ref),
        onClearRef: (path) => _clearParamRef(ctx.node.id, path),
        onError: _showError,
      ),
    );
  }

  Widget _buildJsonEditor(ParamEditorContext ctx) {
    return _buildJsonLikeEditor(ctx, allowAny: false);
  }

  Widget _buildJsonAnyEditor(ParamEditorContext ctx) {
    return _buildJsonLikeEditor(ctx, allowAny: true);
  }

  Widget _buildJsonLikeEditor(
    ParamEditorContext ctx, {
    required bool allowAny,
  }) {
    final node = ctx.node;
    final param = ctx.param;
    final path = ctx.path;
    if (param.ref != null) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: _ParamEditor(
          key: ValueKey('${node.id}:$path:json-ref'),
          label: param.name,
          displayLabel: param.title,
          type: param.type,
          required: param.required,
          param: param,
          nodeId: node.id,
          path: path,
          referenceNodes: _predecessorNodesFor(node.id),
          taskVariables: _referenceVariables,
          refInvalid: !_isParamRefResolvable(param.ref!),
          onValue: (value) => _setParamValue(node.id, path, value),
          onRef: (ref) => _setParamRef(node.id, path, ref),
          onClearRef: () => _clearParamRef(node.id, path),
          onInvalid: _showError,
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: ParamTitle(
                  label: ctx.label,
                  description: param.description,
                  required: param.required,
                  typeLabel: paramShortType(param.type),
                ),
              ),
              if (param.children.isEmpty)
                IconButton(
                  tooltip: '引用整个参数',
                  visualDensity: VisualDensity.compact,
                  onPressed: () async {
                    final ref = await showDialog<String>(
                      context: context,
                      builder: (context) => ReferencePickerDialog(
                        nodes: _predecessorNodesFor(node.id),
                        taskVariables: _referenceVariables,
                      ),
                    );
                    if (ref == null || ref.isEmpty) return;
                    await _setParamRef(node.id, path, ref);
                  },
                  icon: const Icon(Icons.link, size: 16),
                ),
            ],
          ),
          _JsonParamField(
            key: ValueKey('${node.id}:$path:json'),
            value: param.value,
            allowAny: allowAny,
            onChanged: (value) => _setParamValue(node.id, path, value),
          ),
        ],
      ),
    );
  }

  Widget _buildModelEditor(ParamEditorContext ctx) {
    final node = ctx.node;
    final param = ctx.param;
    if (_api == null || _task == null) return const SizedBox.shrink();
    unawaited(_ensureModelOptions());
    final modelView = ParamViewRegistry.resolve(
      editor: 'model',
      node: node,
      param: param,
      task: _task,
      workflow: _workflow,
      api: _api,
      models: _modelOptions,
    );
    if (modelView == null) return const SizedBox.shrink();
    return ParamViewSelect(
      key: ValueKey('${node.id}:${ctx.path}:model:${modelView.rawValue}'),
      label: ctx.label,
      view: modelView,
      required: param.required,
      typeLabel: paramShortType(param.type),
      onChanged: (value) {
        final separator = value.indexOf('::');
        final provider = separator < 0 ? null : value.substring(0, separator);
        final model = separator < 0 ? null : value.substring(separator + 2);
        unawaited(
          _apply([
            {
              'op': 'set_param_value',
              'nodeId': node.id,
              'path': 'input/provider',
              'value': provider?.isEmpty == true ? null : provider,
            },
            {
              'op': 'set_param_value',
              'nodeId': node.id,
              'path': 'input/model',
              'value': model?.isEmpty == true ? null : model,
            },
          ]),
        );
      },
    );
  }

  Widget _buildTableEditor(ParamEditorContext ctx) {
    final node = ctx.node;
    final param = ctx.param;
    if (_api == null || _task == null || param.ref != null) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: TaskTableParamField(
        key: ValueKey('${node.id}:${ctx.path}:table'),
        api: _api!,
        task: _task!,
        value: param.value?.toString() ?? '',
        onChanged: (value) => _setParamValue(node.id, ctx.path, value),
      ),
    );
  }

  Widget _buildTextareaEditor(ParamEditorContext ctx) {
    final node = ctx.node;
    final param = ctx.param;
    if (param.ref != null) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: _ParamEditor(
          key: ValueKey('${node.id}:${ctx.path}:textarea-ref'),
          label: param.name,
          displayLabel: param.title,
          type: param.type,
          required: param.required,
          param: param,
          nodeId: node.id,
          path: ctx.path,
          referenceNodes: _predecessorNodesFor(node.id),
          taskVariables: _referenceVariables,
          refInvalid: !_isParamRefResolvable(param.ref!),
          onValue: (value) => _setParamValue(node.id, ctx.path, value),
          onRef: (ref) => _setParamRef(node.id, ctx.path, ref),
          onClearRef: () => _clearParamRef(node.id, ctx.path),
          onInvalid: _showError,
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: ParamTitle(
                  label: ctx.label,
                  description: param.description,
                  required: param.required,
                  typeLabel: paramShortType(param.type),
                ),
              ),
              IconButton(
                tooltip: '引用前序节点输出',
                visualDensity: VisualDensity.compact,
                onPressed: () async {
                  final ref = await showDialog<String>(
                    context: context,
                    builder: (context) => ReferencePickerDialog(
                      nodes: _predecessorNodesFor(node.id),
                      taskVariables: _referenceVariables,
                    ),
                  );
                  if (ref == null || ref.isEmpty) return;
                  await _setParamRef(node.id, ctx.path, ref);
                },
                icon: const Icon(Icons.link, size: 16),
              ),
            ],
          ),
          _MultilineParamField(
            key: ValueKey('${node.id}:${ctx.path}:textarea'),
            value:
                param.value?.toString() ?? param.defaultValue?.toString() ?? '',
            minLines: 4,
            maxLines: 14,
            hintText: param.description ?? '',
            onChanged: (value) => _setParamValue(node.id, ctx.path, value),
          ),
        ],
      ),
    );
  }

  Future<void> _ensureWebApiMethods() async {
    if (_webApiLoaded || _webApiLoading || _api == null) return;
    _webApiLoading = true;
    try {
      final document = await _api!.getWebApis();
      if (mounted) {
        setState(() {
          _webApiDocument = document;
          _webApiLoaded = true;
        });
      }
    } catch (_) {
      // Keep an empty picker; the manager reports concrete errors.
    } finally {
      _webApiLoading = false;
    }
  }

  Future<void> _ensureMcpDocument() async {
    if (_mcpLoaded || _mcpLoading || _api == null) return;
    _mcpLoading = true;
    try {
      final document = await _api!.getMcpDocument();
      if (mounted) {
        setState(() {
          _mcpDocument = document;
          _mcpLoaded = true;
        });
      }
    } catch (_) {
      // The manager reports concrete connection errors.
    } finally {
      _mcpLoading = false;
    }
  }

  Widget _buildCounterRefEditor(ParamEditorContext ctx) {
    final counters = (_workflow?.nodes ?? const <NodeReadModel>[])
        .where((node) => node.typeKey == 'flow.counter')
        .toList();
    final labels = <String, String>{};
    final titleCounts = <String, int>{};
    for (final node in counters) {
      final title = node.title.trim().isEmpty ? node.id : node.title.trim();
      titleCounts[title] = (titleCounts[title] ?? 0) + 1;
    }
    for (final node in counters) {
      final title = node.title.trim().isEmpty ? node.id : node.title.trim();
      labels[node.id] = (titleCounts[title] ?? 0) > 1
          ? '$title (${node.id})'
          : title;
    }
    final current = ctx.param.value?.toString();
    final selected = current != null && current.isNotEmpty ? current : null;
    if (selected != null && !labels.containsKey(selected)) {
      labels[selected] = '$selected（计数器节点不存在）';
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ParamTitle(
          label: ctx.label,
          description: ctx.param.description,
          required: ctx.param.required,
          typeLabel: paramShortType(ctx.param.type),
        ),
        const SizedBox(height: 3),
        if (labels.isEmpty)
          const Text(
            '流程中还没有定义计数器节点。',
            style: TextStyle(fontSize: 10, color: Colors.white38),
          )
        else
          ParamFieldShell(
            value: DropdownButtonFormField<String>(
              key: ValueKey('${ctx.node.id}:${ctx.path}:${selected ?? ''}'),
              initialValue: selected,
              isExpanded: true,
              decoration: const InputDecoration(
                isDense: true,
                border: InputBorder.none,
                contentPadding: EdgeInsets.symmetric(
                  horizontal: 4,
                  vertical: 8,
                ),
              ),
              dropdownColor: const Color(0xFF1A2028),
              hint: const Text(
                '选择计数器节点',
                style: TextStyle(fontSize: 11, color: Colors.white38),
              ),
              items: [
                for (final entry in labels.entries)
                  DropdownMenuItem(
                    value: entry.key,
                    child: Text(
                      entry.value,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 11, color: Colors.white),
                    ),
                  ),
              ],
              onChanged: (value) {
                if (value == null) return;
                unawaited(_setParamValue(ctx.node.id, ctx.path, value));
              },
            ),
          ),
      ],
    );
  }

  Widget _buildMcpServerEditor(ParamEditorContext ctx) {
    unawaited(_ensureMcpDocument());
    final servers = _mcpDocument.servers.where((server) => server.enabled);
    final selected =
        servers.any((server) => server.id == ctx.param.value?.toString())
        ? ctx.param.value?.toString()
        : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ParamTitle(
          label: ctx.label,
          description: ctx.param.description,
          required: ctx.param.required,
          typeLabel: paramShortType(ctx.param.type),
        ),
        const SizedBox(height: 3),
        if (servers.isEmpty)
          const Text(
            '还没有可用的 MCP 服务，请先在 MCP 管理中配置。',
            style: TextStyle(fontSize: 10, color: Colors.white38),
          )
        else
          ParamFieldShell(
            value: DropdownButtonFormField<String>(
              initialValue: selected,
              isExpanded: true,
              decoration: const InputDecoration(
                isDense: true,
                border: InputBorder.none,
                contentPadding: EdgeInsets.symmetric(
                  horizontal: 4,
                  vertical: 8,
                ),
              ),
              dropdownColor: const Color(0xFF1A2028),
              hint: const Text(
                '选择 MCP 服务',
                style: TextStyle(fontSize: 11, color: Colors.white38),
              ),
              items: [
                for (final server in servers)
                  DropdownMenuItem(
                    value: server.id,
                    child: Text(
                      server.name,
                      style: const TextStyle(fontSize: 11, color: Colors.white),
                    ),
                  ),
              ],
              onChanged: (value) {
                if (value == null) return;
                unawaited(_apply(_mcpNodeCommands(ctx.node, value, null)));
              },
            ),
          ),
      ],
    );
  }

  Widget _buildMcpToolEditor(ParamEditorContext ctx) {
    unawaited(_ensureMcpDocument());
    final serverId = ctx.node.input.child('server')?.value?.toString();
    final tools = serverId == null
        ? const <McpToolModel>[]
        : _mcpDocument.toolsFor(serverId);
    final selected =
        tools.any((tool) => tool.name == ctx.param.value?.toString())
        ? ctx.param.value?.toString()
        : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ParamTitle(
          label: ctx.label,
          description: ctx.param.description,
          required: ctx.param.required,
          typeLabel: paramShortType(ctx.param.type),
        ),
        const SizedBox(height: 3),
        if (serverId == null)
          const Text(
            '请先选择 MCP 服务。',
            style: TextStyle(fontSize: 10, color: Colors.white38),
          )
        else if (tools.isEmpty)
          const Text(
            '该服务还没有工具缓存；请到 MCP 管理中刷新工具。',
            style: TextStyle(fontSize: 10, color: Colors.white38),
          )
        else
          ParamFieldShell(
            value: DropdownButtonFormField<String>(
              initialValue: selected,
              isExpanded: true,
              decoration: const InputDecoration(
                isDense: true,
                border: InputBorder.none,
                contentPadding: EdgeInsets.symmetric(
                  horizontal: 4,
                  vertical: 8,
                ),
              ),
              dropdownColor: const Color(0xFF1A2028),
              hint: const Text(
                '选择 MCP 工具',
                style: TextStyle(fontSize: 11, color: Colors.white38),
              ),
              items: [
                for (final tool in tools)
                  DropdownMenuItem(
                    value: tool.name,
                    child: Text(
                      tool.displayName,
                      style: const TextStyle(fontSize: 11, color: Colors.white),
                    ),
                  ),
              ],
              onChanged: (value) {
                if (value == null) return;
                unawaited(_apply(_mcpNodeCommands(ctx.node, serverId, value)));
              },
            ),
          ),
        if (tools.any((tool) => tool.name == selected && tool.destructive))
          const Padding(
            padding: EdgeInsets.only(top: 4),
            child: Text(
              '该工具标记为破坏性操作，请确认参数后再运行。',
              style: TextStyle(fontSize: 10, color: Color(0xFFF85149)),
            ),
          ),
      ],
    );
  }

  List<Map<String, Object?>> _mcpNodeCommands(
    NodeReadModel node,
    String serverId,
    String? toolName,
  ) {
    var sequence = 0;
    String nextId() =>
        'mcp-${DateTime.now().microsecondsSinceEpoch}-${sequence++}';
    final tool = toolName == null
        ? null
        : _mcpDocument.tools
              .where(
                (item) => item.serverId == serverId && item.name == toolName,
              )
              .firstOrNull;
    final existing = {
      for (final child in node.input.children) child.name: child,
    };
    final inputChildren = <Map<String, Object?>>[
      {
        'id': nextId(),
        'name': 'server',
        'valueType': 'string',
        'value': serverId,
        'required': true,
        'title': 'MCP 服务',
        'editor': 'mcp-server',
        'children': <dynamic>[],
      },
      {
        'id': nextId(),
        'name': 'tool',
        'valueType': 'string',
        'required': true,
        'title': 'MCP 工具',
        'editor': 'mcp-tool',
        'children': <dynamic>[],
        if (toolName != null) 'value': toolName,
      },
      {
        'id': nextId(),
        'name': 'timeoutMs',
        'valueType': 'integer',
        'title': '超时（毫秒）',
        'value': existing['timeoutMs']?.value ?? 30000,
        'children': <dynamic>[],
      },
      if (tool != null)
        for (final entry in _schemaParamCommands(
          tool.inputSchema,
          existing,
          nextId,
        ))
          entry,
    ];
    final outputChildren = <Map<String, Object?>>[
      {
        'id': nextId(),
        'name': 'ok',
        'valueType': 'boolean',
        'title': '是否成功',
        'children': <dynamic>[],
      },
      {
        'id': nextId(),
        'name': 'isError',
        'valueType': 'boolean',
        'title': '工具是否报错',
        'children': <dynamic>[],
      },
      {
        'id': nextId(),
        'name': 'text',
        'valueType': 'string',
        'title': '文本结果',
        'children': <dynamic>[],
      },
      {
        'id': nextId(),
        'name': 'content',
        'valueType': 'array',
        'title': '原始内容块',
        'children': <dynamic>[],
      },
      {
        'id': nextId(),
        'name': 'structured',
        'valueType': 'object',
        'title': '结构化结果',
        'children': tool == null
            ? <dynamic>[]
            : _schemaOutputChildren(tool.outputSchema, nextId),
      },
    ];
    return [
      {
        'op': 'set_param_children',
        'nodeId': node.id,
        'path': 'input',
        'children': inputChildren,
      },
      {
        'op': 'set_param_children',
        'nodeId': node.id,
        'path': 'output',
        'children': outputChildren,
      },
    ];
  }

  List<Map<String, Object?>> _schemaOutputChildren(
    Map<String, dynamic> schema,
    String Function() nextId,
  ) {
    final rawProperties = schema['properties'];
    if (rawProperties is! Map) return const [];
    final requiredRaw = schema['required'];
    final required = requiredRaw is List
        ? requiredRaw.map((item) => item.toString()).toSet()
        : <String>{};
    final children = <Map<String, Object?>>[];
    for (final entry in rawProperties.entries) {
      final value = entry.value;
      if (value is! Map) continue;
      final type = switch (value['type']?.toString()) {
        'integer' => 'integer',
        'number' => 'number',
        'boolean' => 'boolean',
        'object' => 'object',
        'array' => 'array',
        _ => 'string',
      };
      final description = value['description']?.toString();
      final options = value['enum'] is List
          ? (value['enum'] as List).map((item) => item.toString()).toList()
          : const <String>[];
      children.add({
        'id': nextId(),
        'name': entry.key,
        'valueType': type,
        'children': type == 'object'
            ? _schemaOutputChildren(Map<String, dynamic>.from(value), nextId)
            : <dynamic>[],
        if (value['title'] is String) 'title': value['title'],
        if (description != null && description.isNotEmpty)
          'description': description,
        if (required.contains(entry.key)) 'required': true,
        if (options.isNotEmpty) 'options': options,
      });
    }
    return children;
  }

  List<Map<String, Object?>> _schemaParamCommands(
    Map<String, dynamic> schema,
    Map<String, ParamReadModel> existing,
    String Function() nextId,
  ) {
    final rawProperties = schema['properties'];
    final properties = rawProperties is Map
        ? Map<String, dynamic>.from(rawProperties)
        : <String, dynamic>{};
    final rawRequired = schema['required'];
    final required = rawRequired is List
        ? rawRequired.map((item) => item.toString()).toSet()
        : <String>{};
    final commands = <Map<String, Object?>>[];
    for (final entry in properties.entries) {
      final value = entry.value;
      if (value is! Map) continue;
      commands.add(
        _schemaInputParam(
          entry.key,
          Map<String, dynamic>.from(value),
          existing[entry.key],
          nextId,
          required: required.contains(entry.key),
        ),
      );
    }
    return commands;
  }

  Map<String, Object?> _schemaInputParam(
    String name,
    Map<String, dynamic> schema,
    ParamReadModel? old,
    String Function() nextId, {
    required bool required,
  }) {
    final schemaType = schema['type']?.toString();
    final type = switch (schemaType) {
      'integer' => 'integer',
      'number' => 'number',
      'boolean' => 'boolean',
      'object' => 'object',
      'array' => 'array',
      _ => 'string',
    };
    final description = schema['description']?.toString();
    final rawOptions = schema['enum'];
    final options = rawOptions is List
        ? rawOptions.map((item) => item.toString()).toList()
        : const <String>[];
    final children = type == 'object'
        ? _schemaInputChildren(schema, old, nextId)
        : const <Map<String, Object?>>[];
    return {
      'id': nextId(),
      'name': name,
      'valueType': type,
      'children': children,
      if (schema['title'] is String) 'title': schema['title'],
      if (description != null && description.isNotEmpty)
        'description': description,
      if (required) 'required': true,
      if (options.isNotEmpty) 'options': options,
      // Children are authoritative; root value/ref must not be carried over.
      if (children.isEmpty && old?.value != null) 'value': old!.value,
      if (children.isEmpty && old?.ref != null) 'ref': old!.ref,
      if (children.isEmpty && schema['default'] != null)
        'defaultValue': schema['default'],
    };
  }

  List<Map<String, Object?>> _schemaInputChildren(
    Map<String, dynamic> schema,
    ParamReadModel? old,
    String Function() nextId,
  ) {
    final rawProperties = schema['properties'];
    if (rawProperties is! Map) return const [];
    final rawRequired = schema['required'];
    final required = rawRequired is List
        ? rawRequired.map((item) => item.toString()).toSet()
        : <String>{};
    final oldByName = {
      for (final child in old?.children ?? const <ParamReadModel>[])
        child.name: child,
    };
    return [
      for (final entry in rawProperties.entries)
        if (entry.value is Map)
          _schemaInputParam(
            entry.key.toString(),
            Map<String, dynamic>.from(entry.value as Map),
            oldByName[entry.key.toString()],
            nextId,
            required: required.contains(entry.key.toString()),
          ),
    ];
  }

  Widget _buildReferenceListEditor(ParamEditorContext ctx) {
    final param = ctx.param;
    final node = ctx.node;
    final path = ctx.path;
    if (param.ref != null && param.children.isEmpty) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: _ParamEditor(
          key: ValueKey('${node.id}:$path:reference-root'),
          label: param.name,
          displayLabel: param.title,
          type: param.type,
          required: param.required,
          param: param,
          nodeId: node.id,
          path: path,
          referenceNodes: _predecessorNodesFor(node.id),
          taskVariables: _referenceVariables,
          refInvalid: !_isParamRefResolvable(param.ref!),
          onValue: (value) => _setParamValue(node.id, path, value),
          onRef: (ref) => _setParamRef(node.id, path, ref),
          onClearRef: () => _clearParamRef(node.id, path),
          onInvalid: _showError,
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: ParamTitle(
                  label: ctx.label,
                  description: param.description,
                  required: param.required,
                  typeLabel: paramShortType(param.type),
                ),
              ),
              if (param.children.isEmpty)
                IconButton(
                  tooltip: '引用整个数组',
                  visualDensity: VisualDensity.compact,
                  onPressed: () async {
                    final ref = await showDialog<String>(
                      context: context,
                      builder: (context) => ReferencePickerDialog(
                        nodes: _predecessorNodesFor(node.id),
                        taskVariables: _referenceVariables,
                      ),
                    );
                    if (ref == null || ref.isEmpty) return;
                    await _setParamRef(node.id, path, ref);
                  },
                  icon: const Icon(Icons.link, size: 16),
                ),
            ],
          ),
          const SizedBox(height: 3),
          ReferenceListField(
            key: ValueKey('${node.id}:$path:reference-list'),
            param: param,
            itemType: paramArrayItemType(param, node: node),
            pickFiles:
                node.typeKey == 'browser.playwright.upload' &&
                param.name == 'files',
            onPickFiles:
                node.typeKey == 'browser.playwright.upload' &&
                    param.name == 'files'
                ? _pickFiles
                : null,
            referenceNodes: _predecessorNodesFor(node.id),
            taskVariables: _referenceVariables,
            onChanged: (children) => unawaited(
              _apply([
                {
                  'op': 'set_param_value',
                  'nodeId': node.id,
                  'path': path,
                  'value': <dynamic>[],
                },
                {
                  'op': 'set_param_children',
                  'nodeId': node.id,
                  'path': path,
                  'children': children,
                },
              ], background: true),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildObjectPropertiesEditor(ParamEditorContext ctx) {
    final param = ctx.param;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ParamTitle(
            label: ctx.label,
            description: param.description,
            required: param.required,
            typeLabel: paramShortType(param.type),
          ),
          const SizedBox(height: 3),
          ObjectPropertiesField(
            value: param.value,
            onChanged: (properties) {
              var sequence = 0;
              String nextId() =>
                  'destruct-${DateTime.now().microsecondsSinceEpoch}-${sequence++}';
              final outputChildren = <Map<String, Object?>>[
                for (final property in properties)
                  if (property['name'] is String &&
                      (property['name'] as String).isNotEmpty)
                    {
                      'id': nextId(),
                      'name': property['name'],
                      'valueType': property['valueType'] ?? 'string',
                      'children': <dynamic>[],
                    },
              ];
              unawaited(
                _apply([
                  {
                    'op': 'set_param_value',
                    'nodeId': ctx.node.id,
                    'path': ctx.path,
                    'value': properties,
                  },
                  {
                    'op': 'set_param_children',
                    'nodeId': ctx.node.id,
                    'path': 'output',
                    'children': outputChildren,
                  },
                ], background: true),
              );
            },
          ),
        ],
      ),
    );
  }

  Widget _buildWebApiMethodEditor(ParamEditorContext ctx) {
    unawaited(_ensureWebApiMethods());
    final methods = _webApiDocument.methods;
    final selected = methods.any((method) => method.id == ctx.param.value)
        ? ctx.param.value?.toString()
        : null;
    final providers = {
      for (final provider in _webApiDocument.providers) provider.id: provider,
    };
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ParamTitle(
          label: ctx.label,
          description: ctx.param.description,
          required: ctx.param.required,
          typeLabel: paramShortType(ctx.param.type),
        ),
        const SizedBox(height: 3),
        if (methods.isEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 8),
            child: Text(
              '还没有可用的 WebAPI 方法，请先在 WebAPI 管理中创建。',
              style: TextStyle(fontSize: 10, color: Colors.white38),
            ),
          )
        else
          ParamFieldShell(
            value: DropdownButtonFormField<String>(
              initialValue: selected,
              isExpanded: true,
              decoration: const InputDecoration(
                isDense: true,
                border: InputBorder.none,
                contentPadding: EdgeInsets.symmetric(
                  horizontal: 4,
                  vertical: 8,
                ),
              ),
              dropdownColor: const Color(0xFF1A2028),
              hint: const Text(
                '选择接口方法',
                style: TextStyle(fontSize: 11, color: Colors.white38),
              ),
              items: [
                for (final method in methods)
                  DropdownMenuItem(
                    value: method.id,
                    child: Text(
                      '${providers[method.providerId]?.name ?? method.providerId}'
                      ' / ${method.displayName}',
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 11, color: Colors.white),
                    ),
                  ),
              ],
              onChanged: (value) {
                if (value == null) return;
                final method = methods.firstWhere((item) => item.id == value);
                unawaited(_apply(_webApiMethodCommands(ctx.node, method)));
              },
            ),
          ),
      ],
    );
  }

  Widget _buildWebApiNodeInput(NodeReadModel node) {
    unawaited(_ensureWebApiMethods());
    final method = _webApiMethodForNode(node);
    final methodParam = node.input.child('method');
    final timeoutParam = node.input.child('timeoutSeconds');
    final methodInputNames = {
      for (final param in method?.inputParams ?? const <WebApiParamModel>[])
        if (param.name != 'method' && param.name != 'timeoutSeconds')
          param.name,
    };
    final inputParams = _sortedParams(
      node.input.children,
    ).where((param) => methodInputNames.contains(param.name)).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (methodParam != null)
          _buildParamNodeField(node, methodParam, 'input/method'),
        if (timeoutParam != null)
          _buildParamNodeField(node, timeoutParam, 'input/timeoutSeconds'),
        const SizedBox(height: 8),
        ParamSection(
          title:
              '接口输入参数'
              '${method == null ? '' : ' · ${methodInputNames.length}'}',
          titleStyle: const TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: Colors.white,
          ),
          children: [
            if (method == null)
              const Text(
                '请先选择接口方法，再填写该方法的输入参数。',
                style: TextStyle(fontSize: 10, color: Colors.white38),
              )
            else if (methodInputNames.isEmpty)
              const Text(
                '该接口方法没有定义输入参数。',
                style: TextStyle(fontSize: 10, color: Colors.white38),
              )
            else if (inputParams.isEmpty)
              const Text(
                '该方法参数尚未同步到节点，请重新选择接口方法以刷新参数。',
                style: TextStyle(fontSize: 10, color: Colors.white38),
              )
            else
              for (final param in inputParams)
                _buildParamNodeField(node, param, 'input/${param.name}'),
          ],
        ),
      ],
    );
  }

  WebApiMethodModel? _webApiMethodForNode(NodeReadModel node) {
    final methodId = node.input.child('method')?.value?.toString();
    for (final item in _webApiDocument.methods) {
      if (item.id == methodId) return item;
    }
    return null;
  }

  Widget _buildWebApiNodeOutput(NodeReadModel node) {
    unawaited(_ensureWebApiMethods());
    final methodId = node.input.child('method')?.value?.toString();
    WebApiMethodModel? method;
    for (final item in _webApiDocument.methods) {
      if (item.id == methodId) {
        method = item;
        break;
      }
    }
    final methodNames = {
      for (final param in method?.outputParams ?? const <WebApiParamModel>[])
        param.name,
    };
    final outputs = node.output.children
        .where((param) => methodNames.contains(param.name))
        .toList();
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: ParamSection(
        title:
            '接口输出参数'
            '${method == null ? '' : ' · ${method.outputParams.length}'}',
        titleStyle: const TextStyle(
          fontSize: 12,
          fontWeight: FontWeight.w600,
          color: Colors.white,
        ),
        children: [
          if (method == null)
            const Text(
              '请先在输入参数中选择接口方法。',
              style: TextStyle(fontSize: 10, color: Colors.white38),
            )
          else if (outputs.isEmpty)
            const Text(
              '该接口方法没有定义输出参数。',
              style: TextStyle(fontSize: 10, color: Colors.white38),
            )
          else
            ..._readOnlyParamRows(outputs, 0),
          const SizedBox(height: 6),
          const Text(
            '系统输出始终包含：response.status / response.ok / response.body / response.headers',
            style: TextStyle(fontSize: 9, color: Colors.white38),
          ),
        ],
      ),
    );
  }

  List<Map<String, Object?>> _webApiMethodCommands(
    NodeReadModel node,
    WebApiMethodModel method,
  ) {
    var sequence = 0;
    String nextId() =>
        'webapi-${DateTime.now().microsecondsSinceEpoch}-${sequence++}';
    final existingInput = {
      for (final param in node.input.children) param.name: param,
    };
    final inputChildren = <Map<String, Object?>>[
      {
        'id': nextId(),
        'name': 'method',
        'valueType': 'string',
        'value': method.id,
        'required': true,
        'children': <dynamic>[],
      },
      {
        'id': nextId(),
        'name': 'timeoutSeconds',
        'valueType': 'integer',
        'value': existingInput['timeoutSeconds']?.value ?? 30,
        'title': '超时（秒）',
        'children': <dynamic>[],
      },
      for (final param in method.inputParams)
        if (param.name != 'method' && param.name != 'timeoutSeconds')
          _webApiParamCommand(
            param,
            nextId,
            existing: existingInput[param.name],
          ),
    ];
    final outputChildren = <Map<String, Object?>>[
      {
        'id': nextId(),
        'name': 'response',
        'valueType': 'object',
        'title': 'HTTP 响应',
        'children': [
          {
            'id': nextId(),
            'name': 'status',
            'valueType': 'integer',
            'title': '状态码',
            'children': <dynamic>[],
          },
          {
            'id': nextId(),
            'name': 'ok',
            'valueType': 'boolean',
            'title': '是否成功',
            'children': <dynamic>[],
          },
          {
            'id': nextId(),
            'name': 'body',
            'valueType': 'string',
            'title': '响应原文',
            'children': <dynamic>[],
          },
          {
            'id': nextId(),
            'name': 'headers',
            'valueType': 'object',
            'title': '响应头',
            'children': <dynamic>[],
          },
        ],
      },
      for (final param in method.outputParams)
        _webApiParamCommand(param, nextId),
    ];
    return [
      {
        'op': 'set_param_value',
        'nodeId': node.id,
        'path': 'input/method',
        'value': method.id,
      },
      {
        'op': 'set_param_children',
        'nodeId': node.id,
        'path': 'input',
        'children': inputChildren,
      },
      {
        'op': 'set_param_children',
        'nodeId': node.id,
        'path': 'output',
        'children': outputChildren,
      },
    ];
  }

  Map<String, Object?> _webApiParamCommand(
    WebApiParamModel param,
    String Function() nextId, {
    ParamReadModel? existing,
  }) {
    final existingChildren = {
      for (final child in existing?.children ?? const <ParamReadModel>[])
        child.name: child,
    };
    final children = [
      for (final child in param.children)
        _webApiParamCommand(
          child,
          nextId,
          existing: existingChildren[child.name],
        ),
    ];
    final defaultValueChanged =
        existing != null &&
        existing.defaultValue != null &&
        !_sameJsonValue(existing.defaultValue, param.defaultValue);
    final inheritedOldDefault =
        existing != null &&
        existing.defaultValue != null &&
        existing.value != null &&
        _sameJsonValue(existing.value, existing.defaultValue);
    final useNewDefault = defaultValueChanged && inheritedOldDefault;
    return {
      'id': nextId(),
      'name': param.name,
      'valueType': param.valueType,
      'children': children,
      if (param.title != null && param.title!.isNotEmpty) 'title': param.title,
      if (param.description != null && param.description!.isNotEmpty)
        'description': param.description,
      if (param.required) 'required': true,
      if (param.defaultValue != null) 'defaultValue': param.defaultValue,
      // Child parameters are authoritative; the root cannot also carry a
      // direct value or reference.
      if (children.isEmpty && existing?.ref != null && !useNewDefault)
        'ref': existing!.ref,
      if (children.isEmpty && existing?.value != null && !useNewDefault)
        'value': existing!.value,
      if (children.isEmpty &&
          existing?.ref == null &&
          param.defaultValue != null &&
          (useNewDefault || existing?.value == null))
        'value': param.defaultValue,
    };
  }

  bool _sameJsonValue(Object? left, Object? right) {
    try {
      return jsonEncode(left) == jsonEncode(right);
    } catch (_) {
      return left == right;
    }
  }

  bool _supportsFilePicker(NodeReadModel node, ParamReadModel param) {
    switch (node.typeKey) {
      case 'io.file_read_write':
        final operation =
            node.input.child('operation')?.value?.toString() ?? 'read';
        return param.name == 'path' && operation == 'read';
      case 'office.excel_read':
        return param.name == 'path';
      case 'markitdown.convert':
      case 'ffmpeg.transcode':
      case 'ffmpeg.trim':
      case 'ffmpeg.extract_audio':
      case 'ffmpeg.gif':
        return param.name == 'inputFile';
      case 'browser.playwright.storage':
        final operation =
            node.input.child('operation')?.value?.toString() ?? 'save';
        return param.name == 'path' && operation == 'load';
      default:
        return false;
    }
  }

  List<String>? _filePickerExtensions(
    NodeReadModel node,
    ParamReadModel param,
  ) {
    if (!_supportsFilePicker(node, param)) return null;
    switch (node.typeKey) {
      case 'office.excel_read':
        return const ['xlsx', 'xlsm'];
      case 'markitdown.convert':
        return const [
          'pdf',
          'docx',
          'doc',
          'xlsx',
          'xls',
          'pptx',
          'ppt',
          'html',
          'htm',
          'txt',
          'md',
          'csv',
          'json',
          'xml',
          'epub',
        ];
      case 'ffmpeg.transcode':
      case 'ffmpeg.trim':
      case 'ffmpeg.extract_audio':
      case 'ffmpeg.gif':
        return const [
          'mp4',
          'mov',
          'mkv',
          'avi',
          'webm',
          'flv',
          'wmv',
          'm4v',
          'mpg',
          'mpeg',
          'ts',
          'mp3',
          'wav',
          'aac',
          'm4a',
          'flac',
          'ogg',
          'opus',
          'wma',
        ];
      case 'browser.playwright.storage':
        return const ['json'];
      default:
        return null;
    }
  }

  bool _supportsOutputPathPicker(NodeReadModel node, ParamReadModel param) {
    switch (node.typeKey) {
      case 'office.excel_write':
        return param.name == 'path';
      case 'io.file_read_write':
        final operation =
            node.input.child('operation')?.value?.toString() ?? 'read';
        return param.name == 'path' && operation != 'read';
      case 'markitdown.convert':
        return param.name == 'outputFile';
      case 'browser.playwright.storage':
        final operation =
            node.input.child('operation')?.value?.toString() ?? 'save';
        return param.name == 'path' && operation == 'save';
      default:
        return false;
    }
  }

  List<String>? _outputFileExtensions(NodeReadModel node) {
    switch (node.typeKey) {
      case 'office.excel_write':
        return const ['xlsx'];
      case 'markitdown.convert':
        return const ['md'];
      case 'ffmpeg.extract_audio':
        return const ['mp3', 'wav', 'aac', 'm4a'];
      case 'ffmpeg.gif':
        return const ['gif'];
      case 'ffmpeg.transcode':
      case 'ffmpeg.trim':
      case 'ffmpeg.download':
        return const ['mp4', 'mov', 'mkv', 'webm', 'avi'];
      case 'browser.playwright.storage':
        return const ['json'];
      default:
        return null;
    }
  }

  String _outputSuggestedName(NodeReadModel node, String currentValue) {
    final current = currentValue.trim();
    if (current.isNotEmpty) {
      final normalized = current.replaceAll('\\', '/');
      final index = normalized.lastIndexOf('/');
      final name = index >= 0 ? normalized.substring(index + 1) : normalized;
      if (name.isNotEmpty) return name;
    }
    String baseFromInput(String paramName, String fallback) {
      final raw = node.input.child(paramName)?.value?.toString().trim() ?? '';
      if (raw.isEmpty) return fallback;
      final normalized = raw.replaceAll('\\', '/');
      final index = normalized.lastIndexOf('/');
      final name = index >= 0 ? normalized.substring(index + 1) : normalized;
      final dot = name.lastIndexOf('.');
      final stem = dot > 0 ? name.substring(0, dot) : name;
      return stem.isEmpty ? fallback : stem;
    }

    switch (node.typeKey) {
      case 'office.excel_write':
        return 'output.xlsx';
      case 'io.file_read_write':
        return 'output.txt';
      case 'markitdown.convert':
        return '${baseFromInput('inputFile', 'output')}.md';
      case 'ffmpeg.extract_audio':
        return '${baseFromInput('inputFile', 'output')}.mp3';
      case 'ffmpeg.gif':
        return '${baseFromInput('inputFile', 'output')}.gif';
      case 'ffmpeg.download':
        return 'download.mp4';
      case 'ffmpeg.transcode':
      case 'ffmpeg.trim':
        return '${baseFromInput('inputFile', 'output')}.mp4';
      case 'browser.playwright.storage':
        return 'storage-state.json';
      default:
        return 'output';
    }
  }

  ParamFieldSpec? _paramInputFieldSpec(NodeReadModel node, String path) {
    if (!path.startsWith('input/')) return null;
    var specs = _details[node.typeKey]?.inputFields ?? const <ParamFieldSpec>[];
    ParamFieldSpec? current;
    for (final raw in path.substring('input/'.length).split('/')) {
      if (raw.isEmpty || RegExp(r'^\[\d+\]$').hasMatch(raw)) continue;
      current = null;
      for (final spec in specs) {
        if (spec.name == raw) {
          current = spec;
          break;
        }
      }
      if (current == null) return null;
      specs = current.children;
    }
    return current;
  }

  bool _isTypedKeyValueParam(
    NodeReadModel node,
    ParamReadModel param,
    ParamFieldSpec? spec,
  ) {
    if (spec?.editor == 'key-value-typed' ||
        param.editor == 'key-value-typed') {
      return true;
    }
    return const {
      'data.object_make:values',
      'text.construct:params',
      'script.run:args',
      'data.table_query:where',
      'data.table_read:where',
    }.contains('${node.typeKey}:${param.name}');
  }

  ({String keyHint, String valueHint, String addLabel}) _keyValueLabels(
    NodeReadModel node,
    ParamReadModel param,
  ) {
    switch (param.name) {
      case 'values':
        return (keyHint: '属性名', valueHint: '属性值', addLabel: '添加属性');
      case 'params':
      case 'args':
        return (keyHint: '参数名', valueHint: '参数值', addLabel: '添加参数');
      case 'headers':
      case 'cdpHeaders':
        return (keyHint: 'Header', valueHint: '值', addLabel: '添加参数');
      case 'query':
      case 'variables':
        return (keyHint: '参数名', valueHint: '值', addLabel: '添加参数');
      case 'secrets':
        return (keyHint: '名称', valueHint: '值', addLabel: '添加密钥');
      case 'data':
        return (keyHint: '字段名', valueHint: '值', addLabel: '添加字段');
      case 'where':
        return (keyHint: '字段名', valueHint: '期望值', addLabel: '添加条件');
      default:
        return (keyHint: '属性名', valueHint: '属性值', addLabel: '添加属性');
    }
  }

  Future<void> _pickOutputPath(
    NodeReadModel node,
    String path,
    String currentValue,
  ) async {
    try {
      if (!await _platformBridge.ensureInitialized()) return;
      final selected = await _platformBridge.pickOutputFile(
        initialPath: currentValue,
        suggestedName: _outputSuggestedName(node, currentValue),
        extensions: _outputFileExtensions(node),
      );
      if (selected != null && selected.isNotEmpty) {
        await _setParamValue(node.id, path, selected);
      }
    } catch (error) {
      _showError(error.toString());
    }
  }

  bool _supportsDirectoryPicker(NodeReadModel node, ParamReadModel param) {
    switch (node.typeKey) {
      case 'browser.playwright.open':
        return param.name == 'userDataDir';
      case 'browser.playwright.context':
        return param.name == 'outputDir';
      case 'browser.playwright.screenshot':
      case 'browser.playwright.pdf':
        return param.name == 'path';
      case 'http.request':
        return param.name == 'savePath';
      case 'ffmpeg.transcode':
      case 'ffmpeg.trim':
      case 'ffmpeg.extract_audio':
      case 'ffmpeg.gif':
      case 'ffmpeg.download':
        return param.name == 'path';
      case 'io.files':
      case 'io.folder_create':
        return param.name == 'path';
      case 'office.table_pdf_export':
        return param.name == 'location';
      default:
        return false;
    }
  }

  Widget _buildParamNodeField(
    NodeReadModel node,
    ParamReadModel param,
    String path, {
    String? parentPath,
    Widget? expansionTrailing,
  }) {
    if (node.typeKey == 'llm.complete' && param.name == 'provider') {
      return const SizedBox.shrink();
    }
    if (node.typeKey == 'browser.playwright.open' && param.name == 'headless') {
      return const SizedBox.shrink();
    }
    if (param.visible == false || _isParamHidden(node, param, parentPath)) {
      return const SizedBox.shrink();
    }
    if (node.typeKey.startsWith('workflow.run') && param.name == 'variables') {
      // Rendered by SubflowParamsField with references and Chinese labels.
      return const SizedBox.shrink();
    }
    final label = param.title?.trim().isNotEmpty == true
        ? param.title!
        : _fieldLabel(param.name);
    final editor = ParamEditorResolver.resolve(node, param);
    final generated = _paramEditors.build(
      editor,
      ParamEditorContext(node: node, param: param, path: path, label: label),
    );
    if (generated != null) return generated;
    final fieldSpec = _paramInputFieldSpec(node, path);
    final hasDeclaredChildren =
        fieldSpec?.children.isNotEmpty ??
        param.children.any(
          (child) =>
              child.children.isNotEmpty ||
              child.title != null ||
              child.description != null,
        );
    final isDynamicObject =
        param.type == 'object' &&
        !hasDeclaredChildren &&
        (param.editor == null ||
            param.editor == 'key-value-ref' ||
            param.editor == 'key-value-typed');
    final keyValueTyped =
        isDynamicObject && _isTypedKeyValueParam(node, param, fieldSpec);
    final keyValueLabels = _keyValueLabels(node, param);
    if (param.children.isNotEmpty && !isDynamicObject) {
      final expansionKey = '${node.id}:$path';
      return Padding(
        padding: EdgeInsets.only(left: parentPath == null ? 0 : 8),
        child: ExpansionTile(
          key: ValueKey(expansionKey),
          initiallyExpanded:
              _paramExpansion[expansionKey] ?? (parentPath == null),
          onExpansionChanged: (expanded) {
            _paramExpansion[expansionKey] = expanded;
          },
          trailing: expansionTrailing,
          tilePadding: EdgeInsets.zero,
          childrenPadding: const EdgeInsets.only(left: 10),
          dense: true,
          title: ParamTitle(
            label: label,
            description: param.description,
            required: param.required,
            typeLabel: paramShortType(param.type),
          ),
          subtitle: param.description == null
              ? null
              : Text(
                  param.description!,
                  style: const TextStyle(fontSize: 9, color: Colors.white38),
                ),
          children: [
            if (param.ref != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Row(
                  children: [
                    const Expanded(
                      child: Text(
                        '已拆解为下级参数，根节点直接引用已失效。',
                        style: TextStyle(fontSize: 9, color: Color(0xFFE3B341)),
                      ),
                    ),
                    TextButton(
                      onPressed: () => _clearParamRef(node.id, path),
                      style: TextButton.styleFrom(
                        minimumSize: Size.zero,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      child: const Text('清除', style: TextStyle(fontSize: 9)),
                    ),
                  ],
                ),
              ),
            if ((param.type == 'object' || param.type == 'array') &&
                editor == null)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton(
                  onPressed: () => _clearParamChildren(node.id, path),
                  style: TextButton.styleFrom(
                    minimumSize: Size.zero,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 6,
                      vertical: 2,
                    ),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  child: const Text(
                    '取消拆解，改用根参数',
                    style: TextStyle(fontSize: 9),
                  ),
                ),
              ),
            for (final child in _sortedParams(param.children))
              _buildParamNodeField(
                node,
                child,
                '$path/${child.name}',
                parentPath: path,
              ),
          ],
        ),
      );
    }
    final paramView = ParamViewRegistry.resolve(
      editor: editor ?? '',
      node: node,
      param: param,
      task: _task,
      workflow: _workflow,
    );
    if (paramView != null && param.ref == null) {
      Widget? trailing;
      if (node.typeKey.startsWith('workflow.run') && param.name == 'workflow') {
        final targetWorkflowId = paramView.rawValue;
        final canOpenTarget =
            targetWorkflowId.isNotEmpty &&
            targetWorkflowId != _workflow?.workflowId &&
            (_task?.workflows.any(
                  (workflow) => workflow.id == targetWorkflowId,
                ) ??
                false);
        if (canOpenTarget) {
          final targetName = paramView.displayValue ?? targetWorkflowId;
          trailing = Tooltip(
            message: '切换到目标流程：$targetName',
            child: IconButton(
              key: ValueKey('${node.id}:$path:open-target-workflow'),
              onPressed: _busy
                  ? null
                  : () => unawaited(_switchWorkflow(targetWorkflowId)),
              icon: const Icon(Icons.open_in_new, size: 15),
              padding: EdgeInsets.zero,
              constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
              splashRadius: 16,
              color: const Color(0xFF9DB7D9),
              tooltip: null,
            ),
          );
        }
      }
      return ParamViewSelect(
        key: ValueKey('${node.id}:$path:${paramView.rawValue}'),
        label: label,
        view: paramView,
        required: param.required,
        typeLabel: paramShortType(param.type),
        trailing: trailing,
        onChanged: (value) => _setParamValue(node.id, path, value),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: _ParamEditor(
        key: ValueKey('${node.id}:$path:${param.ref}:${param.masked}'),
        label: param.name,
        displayLabel: param.title,
        type: param.type,
        required: param.required,
        param: param,
        nodeId: node.id,
        nodeTypeKey: node.typeKey,
        path: path,
        referenceNodes: _predecessorNodesFor(node.id),
        taskVariables: _referenceVariables,
        refInvalid: param.ref != null && !_isParamRefResolvable(param.ref!),
        keyValueKeyHint: isDynamicObject ? keyValueLabels.keyHint : null,
        keyValueValueHint: isDynamicObject ? keyValueLabels.valueHint : null,
        keyValueAddLabel: isDynamicObject ? keyValueLabels.addLabel : null,
        keyValueTyped: keyValueTyped,
        keyValueRowMode: isDynamicObject,
        onKeyValueRows: (children) => unawaited(
          _apply([
            {'op': 'clear_param_value', 'nodeId': node.id, 'path': path},
            {
              'op': 'set_param_children',
              'nodeId': node.id,
              'path': path,
              'children': children,
            },
          ], background: true),
        ),
        onValue: (value) => _setParamValue(node.id, path, value),
        onRef: (ref) => _setParamRef(node.id, path, ref),
        onClearRef: () => _clearParamRef(node.id, path),
        onInvalid: _showError,
        onPickFile: _pickFile,
        fileExtensions: _filePickerExtensions(node, param),
        showFilePicker: _supportsFilePicker(node, param),
        onPickDirectory: _pickDirectory,
        showDirectoryPicker:
            _desktopBridge && _supportsDirectoryPicker(node, param),
        onPickOutputPath:
            _desktopBridge && _supportsOutputPathPicker(node, param)
            ? () => _pickOutputPath(node, path, param.value?.toString() ?? '')
            : null,
      ),
    );
  }

  void _clearParamChildren(String nodeId, String path) {
    unawaited(
      _apply([
        {
          'op': 'set_param_children',
          'nodeId': nodeId,
          'path': path,
          'children': <dynamic>[],
        },
      ], background: true),
    );
  }
}

/// Plain text editor for flow.comment nodes.
class _CommentTextEditor extends StatefulWidget {
  const _CommentTextEditor({
    super.key,
    required this.initialValue,
    required this.onChanged,
  });

  final String initialValue;
  final ValueChanged<String> onChanged;

  @override
  State<_CommentTextEditor> createState() => _CommentTextEditorState();
}

class _CommentTextEditorState extends State<_CommentTextEditor> {
  late final TextEditingController _controller = TextEditingController(
    text: widget.initialValue,
  );
  final FocusNode _focus = FocusNode();
  Timer? _debounce;

  @override
  void didUpdateWidget(covariant _CommentTextEditor oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_focus.hasFocus && widget.initialValue != _controller.text) {
      _controller.text = widget.initialValue;
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _controller.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _schedule() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 450), () {
      widget.onChanged(_controller.text);
    });
  }

  @override
  Widget build(BuildContext context) {
    return TextField(
      controller: _controller,
      focusNode: _focus,
      minLines: 4,
      maxLines: 12,
      style: const TextStyle(fontSize: 12, height: 1.4),
      decoration: const InputDecoration(
        hintText: '输入注释内容…',
        border: OutlineInputBorder(),
      ),
      onChanged: (_) => _schedule(),
    );
  }
}

/// Plain right-hand value input for the IF node. No reference picker.
class _ParamEditor extends StatefulWidget {
  const _ParamEditor({
    super.key,
    required this.label,
    this.displayLabel,
    required this.type,
    required this.required,
    required this.param,
    required this.nodeId,
    this.nodeTypeKey,
    required this.path,
    required this.referenceNodes,
    this.taskVariables = const <TaskVariableModel>[],
    this.refInvalid = false,
    this.keyValueKeyHint,
    this.keyValueValueHint,
    this.keyValueAddLabel,
    this.keyValueTyped = false,
    this.keyValueRowMode = false,
    this.onKeyValueRows,
    required this.onValue,
    required this.onRef,
    required this.onClearRef,
    required this.onInvalid,
    this.onPickFile,
    this.showFilePicker = false,
    this.fileExtensions,
    this.onPickDirectory,
    this.showDirectoryPicker = false,
    this.onPickOutputPath,
  });

  final String label;
  final String? displayLabel;
  final String type;
  final bool required;
  final ParamReadModel param;
  final String nodeId;
  final String? nodeTypeKey;
  final String path;
  final List<NodeReadModel> referenceNodes;
  final List<TaskVariableModel> taskVariables;
  final bool refInvalid;
  final String? keyValueKeyHint;
  final String? keyValueValueHint;
  final String? keyValueAddLabel;
  final bool keyValueTyped;
  final bool keyValueRowMode;
  final ValueChanged<List<Map<String, Object?>>>? onKeyValueRows;
  final ValueChanged<Object?> onValue;
  final ValueChanged<String> onRef;
  final VoidCallback onClearRef;
  final ValueChanged<String> onInvalid;
  final Future<String?> Function(
    String? initialPath, [
    List<String>? extensions,
  ])?
  onPickFile;
  final bool showFilePicker;
  final List<String>? fileExtensions;
  final Future<String?> Function(String? initialPath)? onPickDirectory;
  final bool showDirectoryPicker;
  final VoidCallback? onPickOutputPath;

  @override
  State<_ParamEditor> createState() => _ParamEditorState();
}

class _ParamEditorState extends State<_ParamEditor> {
  late final TextEditingController _controller;
  late final TextEditingController _refController;
  final FocusNode _inputFocus = FocusNode();
  Timer? _commitDebounce;
  bool _filePicking = false;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: _displayValue(widget.param));
    _refController = TextEditingController(text: widget.param.ref ?? '');
  }

  @override
  void didUpdateWidget(covariant _ParamEditor oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_inputFocus.hasFocus && widget.param.value != oldWidget.param.value) {
      final next = _displayValue(widget.param);
      if (next != _controller.text) {
        _controller
          ..text = next
          ..selection = TextSelection.collapsed(offset: next.length);
      }
    }
  }

  @override
  void dispose() {
    _commitDebounce?.cancel();
    _controller.dispose();
    _refController.dispose();
    _inputFocus.dispose();
    super.dispose();
  }

  String _displayValue(ParamReadModel param) {
    if (param.value != null) {
      return param.value is String
          ? param.value as String
          : jsonEncode(param.value);
    }
    if (param.defaultValue != null) {
      return param.defaultValue is String
          ? param.defaultValue as String
          : jsonEncode(param.defaultValue);
    }
    return '';
  }

  String? _refSourceType() {
    final ref = widget.param.ref;
    if (ref == null) return null;
    final variablePrefix = ref.startsWith('\$__vars/')
        ? '\$__vars/'
        : ref.startsWith('#__vars/')
        ? '#__vars/'
        : null;
    if (variablePrefix != null) {
      final name = ref.substring(variablePrefix.length).split('/').first;
      for (final variable in widget.taskVariables) {
        if (variable.name == name) return variable.valueType;
      }
      return null;
    }
    final match = RegExp(r'^[$#]([^/]+)(?:/(.*))?$').firstMatch(ref);
    if (match == null) return null;
    final nodeId = match.group(1)!;
    NodeReadModel? node;
    for (final item in widget.referenceNodes) {
      if (item.id == nodeId) {
        node = item;
        break;
      }
    }
    if (node == null) return null;
    var current = node.output;
    final path = match.group(2);
    if (path == null || path.isEmpty) return current.type;
    for (final segment in path.split('/')) {
      if (segment.isEmpty) continue;
      if (RegExp(r'^\[\d+\]$').hasMatch(segment)) continue;
      ParamReadModel? next;
      for (final child in current.children) {
        if (child.name == segment) {
          next = child;
          break;
        }
      }
      if (next == null) return null;
      current = next;
    }
    return current.type;
  }

  String? _refTypeWarning() {
    final source = _refSourceType();
    final target = widget.type;
    if (widget.nodeTypeKey == 'data.table_write' &&
        widget.label == 'rows' &&
        (source == 'object' || source == 'array')) {
      return null;
    }
    if (source == null || source == target) return null;
    if (target == 'number' && source == 'integer') return null;
    if (target == 'integer' && source == 'number') {
      return '引用类型 number → integer：非整数会在运行时转换失败。';
    }
    return '引用类型 $source → $target：运行时会按目标类型转换，请确认。';
  }

  void _scheduleCommit() {
    _commitDebounce?.cancel();
    _commitDebounce = Timer(const Duration(milliseconds: 450), _submitValue);
  }

  void _submitValue() {
    if (widget.param.masked) return;
    final text = _controller.text;
    if (widget.param.editor == 'task-var-value' ||
        widget.param.editor == 'value-input') {
      final trimmed = text.trim();
      if (trimmed.isEmpty) {
        widget.onValue('');
        return;
      }
      try {
        widget.onValue(jsonDecode(trimmed));
      } catch (_) {
        widget.onValue(text);
      }
      return;
    }
    switch (widget.type) {
      case 'integer':
        final value = int.tryParse(text.trim());
        if (value == null) {
          widget.onInvalid('${widget.label} 需要整数');
          return;
        }
        widget.onValue(value);
      case 'number':
        final value = double.tryParse(text.trim());
        if (value == null) {
          widget.onInvalid('${widget.label} 需要数字');
          return;
        }
        widget.onValue(value);
      case 'array':
      case 'object':
        try {
          widget.onValue(jsonDecode(text));
        } catch (_) {
          widget.onInvalid('${widget.label} 需要合法 JSON');
        }
      default:
        widget.onValue(text);
    }
  }

  Future<void> _editRef() async {
    final ref = await showDialog<String>(
      context: context,
      builder: (context) => ReferencePickerDialog(
        nodes: widget.referenceNodes,
        taskVariables: widget.taskVariables,
      ),
    );
    if (ref == null || ref.isEmpty) return;
    widget.onRef(ref);
  }

  List<String>? _enumOptions() {
    if (widget.param.options.isNotEmpty) return widget.param.options;
    return const {
      'browserName': ['chromium', 'firefox', 'webkit'],
      'channel': ['', 'chrome', 'msedge'],
      'serviceWorkers': ['allow', 'block'],
      'waitUntil': ['domcontentloaded', 'load', 'networkidle', 'commit'],
      'state': ['visible', 'hidden', 'attached', 'detached'],
      'selectorType': ['css', 'xpath'],
      'method': ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
      'button': ['left', 'right', 'middle'],
      'imageResponses': ['allow', 'omit'],
      'outputMode': ['file', 'stdout'],
      'codegen': ['typescript', 'none'],
      'level': ['error', 'warning', 'info', 'debug'],
    }[widget.label];
  }

  String _enumOptionLabel(String option) {
    if (option.isEmpty) return '（默认）';
    if (widget.param.name == 'operation') {
      if (widget.nodeTypeKey == 'browser.playwright.storage_data') {
        final label = const {
          'list': '列出所有项',
          'get': '读取指定键',
          'set': '设置键值对',
          'remove': '删除指定键',
          'clear': '清空存储',
        }[option];
        if (label != null) return label;
      }
      if (widget.nodeTypeKey == 'browser.playwright.network') {
        final label = const {
          'start': '开始记录',
          'stop': '停止并获取记录',
          'clear': '清空已捕获记录',
        }[option];
        if (label != null) return label;
      }
      if (widget.nodeTypeKey == 'browser.playwright.route') {
        final label = const {
          'add': '添加路由',
          'remove': '移除路由',
          'clear': '清除全部路由',
        }[option];
        if (label != null) return label;
      }
      if (widget.nodeTypeKey == 'io.file_read_write') {
        final label = const {
          'read': '读取文件',
          'write': '覆盖写入',
          'append': '追加内容',
        }[option];
        if (label != null) return label;
      }
      if (widget.nodeTypeKey == 'office.table_pdf_export' &&
          widget.param.name == 'layoutMode') {
        final label = const {'table': '表格', 'block': '区块'}[option];
        if (label != null) return label;
      }
      final label = const {
        'increment': '递增',
        'set': '设置',
        'reset': '重置',
        'read': '读取',
        'write': '写入',
        'get': '读取',
        'remove': '删除',
        'delete': '删除',
        'add': '增加',
        'subtract': '减少',
        'encode': '编码',
        'decode': '解码',
        'sign': '签发',
        'verify': '校验',
        'info': '会话信息',
        'new_page': '新建页面',
        'activate': '切换页面',
        'close': '关闭',
        'list': '列出标签页',
        'new': '新建标签页',
        'select': '切换标签页',
        'press': '按键',
        'type': '输入文本',
        'down': '按下',
        'up': '抬起',
        'click': '点击',
        'move': '移动',
        'wheel': '滚轮滚动',
        'start': '开始',
        'stop': '停止',
        'save': '保存',
        'load': '加载',
        'clear': '清空',
        'append': '追加',
        'visible': '检查可见性',
        'count': '元素数量',
        'text': '元素文本',
        'accept': '接受',
        'dismiss': '取消/关闭',
      }[option];
      if (label != null) return label;
    }
    if (widget.nodeTypeKey == 'ffmpeg.transcode' &&
        widget.param.name == 'videoCodec') {
      final label = const {
        'auto': '自动（默认编码）',
        'copy': '不重新编码（copy）',
        'libx264': 'H.264（libx264）',
        'libx265': 'H.265 / HEVC（libx265）',
        'libvpx-vp9': 'VP9（libvpx-vp9）',
        'mpeg4': 'MPEG-4',
        'h264_nvenc': 'NVIDIA H.264（h264_nvenc）',
        'hevc_nvenc': 'NVIDIA HEVC（hevc_nvenc）',
      }[option];
      if (label != null) return label;
    }
    if (widget.nodeTypeKey == 'ffmpeg.transcode' &&
        widget.param.name == 'audioCodec') {
      final label = const {
        'auto': '自动（默认编码）',
        'copy': '不重新编码（copy）',
        'aac': 'AAC',
        'libmp3lame': 'MP3（libmp3lame）',
        'libopus': 'Opus（libopus）',
        'ac3': 'AC-3',
        'pcm_s16le': 'PCM 16-bit',
      }[option];
      if (label != null) return label;
    }
    if (widget.nodeTypeKey == 'ffmpeg.transcode' &&
        widget.param.name == 'bitrate' &&
        option == 'auto') {
      return '自动（默认码率）';
    }
    if (widget.nodeTypeKey == 'ffmpeg.extract_audio' &&
        widget.param.name == 'format') {
      final label = const {
        'mp3': 'MP3 音频',
        'wav': 'WAV 无损音频',
        'aac': 'AAC 音频',
        'm4a': 'M4A 音频',
        'copy': '保留原始编码（copy）',
      }[option];
      if (label != null) return label;
    }
    if (widget.param.name == 'area') {
      final label = const {
        'local': '本地存储（localStorage）',
        'session': '会话存储（sessionStorage）',
      }[option];
      if (label != null) return label;
    }
    if (widget.param.name == 'mode' &&
        widget.nodeTypeKey == 'browser.playwright.route') {
      final label = const {
        'continue': '放行请求',
        'abort': '中止请求',
        'fulfill': '返回模拟响应',
      }[option];
      if (label != null) return label;
    }
    if (widget.param.name == 'align') {
      final label = const {
        'left': '左对齐',
        'center': '居中',
        'right': '右对齐',
      }[option];
      if (label != null) return label;
    }
    if (widget.param.name == 'encoding') {
      final label = const {
        'hex': '十六进制（hex）',
        'base64': 'Base64',
        'utf8': 'UTF-8 文本',
      }[option];
      if (label != null) return label;
    }
    if (widget.param.name == 'operator') {
      final label = const {
        '+': '加 (+)',
        '-': '减 (-)',
        '*': '乘 (*)',
        '/': '除 (/)',
        '%': '取余 (%)',
        '**': '乘方 (**)',
      }[option];
      if (label != null) return label;
    }
    if (widget.param.name == 'unit') {
      final label = const {
        'second': '秒',
        'minute': '分钟',
        'hour': '小时',
        'day': '天',
        'week': '周',
        'month': '月',
        'year': '年',
      }[option];
      if (label != null) return label;
    }
    if (widget.param.name == 'edge') {
      final label = const {'start': '开始时间', 'end': '结束时间'}[option];
      if (label != null) return label;
    }
    if (widget.param.name == 'selectorType') {
      final label = const {'css': 'CSS 选择器', 'xpath': 'XPath'}[option];
      if (label != null) return label;
    }
    if (widget.param.name == 'state') {
      final label = const {
        'visible': '可见',
        'hidden': '隐藏',
        'attached': '已挂载',
        'detached': '已移除',
      }[option];
      if (label != null) return label;
    }
    if (widget.param.name == 'targetType') {
      final label = const {
        'string': '字符串（string）',
        'integer': '整数（integer）',
        'number': '数字（number）',
        'boolean': '布尔值（boolean）',
        'object': '对象（object）',
        'array': '数组（array）',
      }[option];
      if (label != null) return label;
    }
    if (widget.param.name == 'resultType') {
      final label = const {
        'string': '字符串（string）',
        'integer': '整数（integer）',
        'number': '数字（number）',
        'boolean': '布尔值（boolean）',
      }[option];
      if (label != null) return label;
    }
    return option;
  }

  String? _enumInitialValue() {
    final options = _enumOptions();
    if (options == null || options.isEmpty) return null;
    final current =
        widget.param.value?.toString() ??
        widget.param.defaultValue?.toString() ??
        '';
    return options.contains(current) ? current : options.first;
  }

  Future<void> _revealPath(String path) async {
    try {
      final opened = await EditorPlatformBridge.instance.revealPath(path);
      if (!opened) widget.onInvalid('无法打开所在目录');
    } catch (error) {
      widget.onInvalid(error.toString());
    }
  }

  Future<void> _pickDirectoryPath() async {
    final picker = widget.onPickDirectory;
    if (picker == null) return;
    final current = _controller.text.trim();
    final path = await picker(current.isEmpty ? null : current);
    if (path == null || path.isEmpty) return;
    _controller.text = path;
    _controller.selection = TextSelection.collapsed(offset: path.length);
    widget.onValue(path);
  }

  Future<void> _pickPath() async {
    if (_filePicking) return;
    setState(() => _filePicking = true);
    try {
      final picker = widget.onPickFile;
      if (picker != null) {
        final path = await picker(
          widget.param.value?.toString(),
          widget.fileExtensions,
        );
        if (path != null && path.isNotEmpty) widget.onValue(path);
        return;
      }
      final result = await FilePicker.platform.pickFiles();
      final path = result?.files.single.path;
      if (path != null) widget.onValue(path);
    } finally {
      if (mounted) setState(() => _filePicking = false);
    }
  }

  String _displayFileName(String path) {
    final normalized = path.replaceAll('\\', '/');
    final index = normalized.lastIndexOf('/');
    final name = index >= 0 ? normalized.substring(index + 1) : normalized;
    return name.isEmpty ? path : name;
  }

  Widget _buildFilePickerField(ParamReadModel param) {
    if (_filePicking) {
      return Container(
        height: 38,
        padding: const EdgeInsets.symmetric(horizontal: 10),
        decoration: BoxDecoration(
          color: const Color(0xFF141D26),
          borderRadius: BorderRadius.circular(6),
          border: Border.all(color: const Color(0xFF2B3442)),
        ),
        child: Row(
          children: [
            const SizedBox(
              width: 14,
              height: 14,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
            const SizedBox(width: 8),
            Text(
              '正在选择文件…',
              style: const TextStyle(fontSize: 11, color: Colors.white60),
            ),
          ],
        ),
      );
    }
    final rawPath = param.value?.toString().trim() ?? '';
    if (rawPath.isEmpty) {
      return Align(
        alignment: Alignment.centerLeft,
        child: OutlinedButton.icon(
          onPressed: _pickPath,
          icon: const Icon(Icons.attach_file, size: 16),
          label: const Text('选择文件', style: TextStyle(fontSize: 11)),
          style: OutlinedButton.styleFrom(
            visualDensity: VisualDensity.compact,
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          ),
        ),
      );
    }
    final fileName = _displayFileName(rawPath);
    final invalidBlob = rawPath.startsWith('blob:');
    final statusColor = invalidBlob
        ? const Color(0xFFD29922)
        : const Color(0xFF3FB950);
    return Tooltip(
      message: rawPath,
      child: InkWell(
        borderRadius: BorderRadius.circular(6),
        onTap: _pickPath,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          decoration: BoxDecoration(
            color: const Color(0xFF141D26),
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: const Color(0xFF2B3442)),
          ),
          child: Row(
            children: [
              const Icon(
                Icons.insert_drive_file_outlined,
                size: 18,
                color: Color(0xFF8FA3BF),
              ),
              const SizedBox(width: 7),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      fileName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 12,
                        color: Color(0xFFC7D3E3),
                      ),
                    ),
                    const SizedBox(height: 1),
                    Row(
                      children: [
                        Icon(
                          invalidBlob
                              ? Icons.error_outline
                              : Icons.check_circle_outline,
                          size: 11,
                          color: statusColor,
                        ),
                        const SizedBox(width: 3),
                        Text(
                          invalidBlob ? '路径无效，请重新选择' : '已就绪',
                          style: TextStyle(fontSize: 9, color: statusColor),
                        ),
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(
                      rawPath,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 9,
                        color: Color(0xFF7D8DA3),
                      ),
                    ),
                  ],
                ),
              ),
              if (EditorPlatformBridge.instance.supportsRevealPath &&
                  !invalidBlob)
                IconButton(
                  tooltip: '打开所在目录',
                  onPressed: () => _revealPath(rawPath),
                  icon: const Icon(Icons.folder_open, size: 16),
                  visualDensity: VisualDensity.compact,
                ),
              IconButton(
                tooltip: '重新选择文件',
                onPressed: _pickPath,
                icon: const Icon(Icons.swap_horiz, size: 16),
                visualDensity: VisualDensity.compact,
              ),
              IconButton(
                tooltip: '清除文件',
                onPressed: () => widget.onValue(null),
                icon: const Icon(Icons.close, size: 15),
                visualDensity: VisualDensity.compact,
              ),
            ],
          ),
        ),
      ),
    );
  }

  String _refDisplay() {
    final ref = widget.param.ref;
    if (ref == null) return '';
    return paramRefLabel(
      ref,
      nodes: widget.referenceNodes,
      variables: widget.taskVariables,
    );
  }

  Widget _boxed(Widget child) {
    return ParamFieldShell(
      value: child,
      trailing:
          widget.param.ref == null && !widget.param.masked && !_isContainer
          ? IconButton(
              tooltip: '改为引用前序节点输出',
              onPressed: _editRef,
              icon: const Icon(Icons.link, size: 16),
              visualDensity: VisualDensity.compact,
            )
          : null,
    );
  }

  bool get _isContainer =>
      (widget.type == 'object' || widget.type == 'array') &&
      widget.param.editor != 'task-var-value' &&
      widget.param.editor != 'value-input' &&
      widget.param.editor != 'table-condition-value';

  @override
  Widget build(BuildContext context) {
    final param = widget.param;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: ParamTitle(
                label: widget.displayLabel?.trim().isNotEmpty == true
                    ? widget.displayLabel!
                    : _fieldLabel(widget.label),
                description: param.description,
                required: widget.required,
                typeLabel: paramShortType(widget.type),
              ),
            ),
            if (_isContainer &&
                param.ref == null &&
                !param.masked &&
                (!widget.keyValueRowMode || param.children.isEmpty))
              IconButton(
                tooltip: widget.type == 'object' ? '引用整个对象' : '引用整个数组',
                visualDensity: VisualDensity.compact,
                onPressed: _editRef,
                icon: const Icon(Icons.link, size: 16),
              ),
          ],
        ),
        if (param.ref != null) ...[
          _boxed(
            Container(
              color: const Color(0xFF1A222C),
              child: Row(
                children: [
                  const SizedBox(width: 6),
                  Icon(
                    widget.refInvalid ? Icons.error_outline : Icons.link,
                    size: 14,
                    color: widget.refInvalid
                        ? const Color(0xFFF85149)
                        : const Color(0xFF79B8FF),
                  ),
                  const SizedBox(width: 4),
                  Expanded(
                    child: Tooltip(
                      message: widget.refInvalid
                          ? '引用目标不存在：${param.ref}'
                          : param.ref!,
                      child: Text(
                        _refDisplay(),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12,
                          color: widget.refInvalid
                              ? const Color(0xFFF85149)
                              : const Color(0xFF9DB7D9),
                        ),
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: '重新选择引用',
                    onPressed: _editRef,
                    icon: const Icon(Icons.link, size: 15),
                    visualDensity: VisualDensity.compact,
                  ),
                  IconButton(
                    tooltip: '清除引用',
                    onPressed: widget.onClearRef,
                    icon: const Icon(Icons.close, size: 15),
                    visualDensity: VisualDensity.compact,
                  ),
                ],
              ),
            ),
          ),
          if (widget.refInvalid)
            const Padding(
              padding: EdgeInsets.only(top: 2),
              child: Text(
                '引用目标在当前流程中不存在，请重新选择',
                style: TextStyle(fontSize: 9, color: Color(0xFFF85149)),
              ),
            ),
          if (_refTypeWarning() != null)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(
                _refTypeWarning()!,
                style: const TextStyle(fontSize: 9, color: Color(0xFFE3B341)),
              ),
            ),
        ] else if (param.masked)
          _boxed(
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 8),
              child: Text(
                '<masked>',
                style: TextStyle(
                  fontFamily: 'monospace',
                  color: Colors.white38,
                ),
              ),
            ),
          )
        else if (widget.showFilePicker)
          _boxed(_buildFilePickerField(param))
        else if (widget.type == 'boolean')
          _boxed(
            Align(
              alignment: Alignment.centerLeft,
              child: Switch(
                value: param.value == true,
                onChanged: widget.onValue,
              ),
            ),
          )
        else if (widget.label == 'args' &&
            widget.path.contains('launchOptions'))
          _boxed(
            _ChromeSwitchParamField(
              key: ValueKey('${widget.nodeId}:${widget.path}:${param.value}'),
              value: [
                for (final item
                    in (param.value is List ? param.value as List : const []))
                  item.toString(),
              ],
              onChanged: widget.onValue,
            ),
          )
        else if (widget.type == 'array')
          _boxed(
            widget.label == 'rows'
                ? Padding(
                    padding: const EdgeInsets.all(6),
                    child: TextField(
                      controller: _controller,
                      focusNode: _inputFocus,
                      minLines: 4,
                      maxLines: 12,
                      style: const TextStyle(
                        fontSize: 11,
                        fontFamily: 'monospace',
                      ),
                      decoration: const InputDecoration(
                        hintText: 'JSON 数组，例如 [{"id":1}]',
                        isDense: true,
                        border: OutlineInputBorder(),
                      ),
                      onChanged: (_) => _scheduleCommit(),
                      onSubmitted: (_) => _submitValue(),
                    ),
                  )
                : _StringListParamField(
                    key: ValueKey(
                      '${widget.nodeId}:${widget.path}:string-list',
                    ),
                    value: [
                      for (final item
                          in (param.value is List
                              ? param.value as List
                              : const []))
                        item.toString(),
                    ],
                    onChanged: widget.onValue,
                  ),
          )
        else if (widget.type == 'object' && param.editor == 'object-input')
          _boxed(
            _MultilineParamField(
              value: _displayValue(param),
              minLines: 2,
              maxLines: 8,
              hintText: 'JSON 对象，或点击右侧链接引用上游对象',
              onChanged: (text) {
                if (text.trim().isEmpty) {
                  widget.onValue(null);
                  return;
                }
                try {
                  final value = jsonDecode(text);
                  if (value is! Map) {
                    widget.onInvalid('对象需要 JSON 对象');
                    return;
                  }
                  widget.onValue(value);
                } catch (_) {
                  widget.onInvalid('对象需要合法 JSON');
                }
              },
            ),
          )
        else if (widget.type == 'object' &&
            (param.children.isEmpty || widget.keyValueRowMode) &&
            param.editor != 'task-var-value' &&
            param.editor != 'value-input' &&
            param.editor != 'table-condition-value')
          _boxed(
            KeyValueRowsField(
              key: ValueKey('${widget.nodeId}:${widget.path}:kv-rows'),
              param: param,
              typed: widget.keyValueTyped,
              keyHint: widget.keyValueKeyHint ?? '属性名',
              valueHint: widget.keyValueValueHint ?? '属性值',
              addLabel: widget.keyValueAddLabel ?? '添加参数',
              referenceNodes: widget.referenceNodes,
              taskVariables: widget.taskVariables,
              onChanged:
                  widget.onKeyValueRows ??
                  (children) {
                    widget.onValue({
                      for (final child in children)
                        if (child['name'] is String)
                          child['name'] as String: child['value'],
                    });
                  },
            ),
          )
        else if (widget.type == 'string' && _enumOptions() != null)
          _boxed(
            DropdownButtonFormField<String>(
              initialValue: _enumInitialValue(),
              isDense: true,
              dropdownColor: const Color(0xFF1A2028),
              style: const TextStyle(fontSize: 12, color: Colors.white),
              decoration: const InputDecoration(
                isDense: true,
                border: OutlineInputBorder(),
              ),
              items: [
                for (final option in _enumOptions()!)
                  DropdownMenuItem(
                    value: option,
                    child: Text(_enumOptionLabel(option)),
                  ),
              ],
              onChanged: widget.onValue,
            ),
          )
        else
          _boxed(
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _controller,
                    focusNode: _inputFocus,
                    style: const TextStyle(fontSize: 12),
                    decoration: const InputDecoration(
                      isDense: true,
                      border: OutlineInputBorder(),
                    ),
                    onChanged: (_) => _scheduleCommit(),
                    onSubmitted: (_) => _submitValue(),
                  ),
                ),
                if (widget.showDirectoryPicker)
                  IconButton(
                    tooltip: '选择目录',
                    onPressed: _pickDirectoryPath,
                    icon: const Icon(Icons.folder_open, size: 16),
                    visualDensity: VisualDensity.compact,
                  ),
                if (widget.onPickOutputPath != null)
                  IconButton(
                    tooltip: '选择输出路径',
                    onPressed: widget.onPickOutputPath,
                    icon: const Icon(Icons.save_outlined, size: 16),
                    visualDensity: VisualDensity.compact,
                  ),
              ],
            ),
          ),
        if (param.description != null && param.description!.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(
              param.description!,
              style: const TextStyle(fontSize: 10, color: Colors.white38),
            ),
          ),
        const SizedBox(height: 4),
      ],
    );
  }
}

class _ConnectionEditResult {
  const _ConnectionEditResult({
    required this.sourceId,
    required this.sourceSlotId,
    required this.targetId,
    required this.targetSlotId,
  });

  final String sourceId;
  final String sourceSlotId;
  final String targetId;
  final String targetSlotId;
}

class _ConnectionEditDialog extends StatefulWidget {
  const _ConnectionEditDialog({
    required this.nodes,
    required this.details,
    required this.sourceId,
    required this.sourceSlotId,
    required this.targetId,
    required this.targetSlotId,
  });

  final List<NodeReadModel> nodes;
  final Map<String, CapabilityDetail> details;
  final String sourceId;
  final String sourceSlotId;
  final String targetId;
  final String targetSlotId;

  @override
  State<_ConnectionEditDialog> createState() => _ConnectionEditDialogState();
}

class _ConnectionEditDialogState extends State<_ConnectionEditDialog> {
  late String _sourceId = widget.sourceId;
  late String _targetId = widget.targetId;
  late String _sourceSlotId = widget.sourceSlotId;
  late String _targetSlotId = widget.targetSlotId;

  NodeReadModel? _node(String id) {
    for (final node in widget.nodes) {
      if (node.id == id) return node;
    }
    return null;
  }

  List<NodeSlot> _slots(String nodeId, {required bool output}) {
    final node = _node(nodeId);
    if (node == null) return const [];
    return output
        ? nodeOutputSlots(node, widget.details)
        : nodeInputSlots(node, widget.details);
  }

  Widget _nodeDropdown({
    required String value,
    required ValueChanged<String> onChanged,
  }) {
    return DropdownButtonFormField<String>(
      initialValue: value,
      isExpanded: true,
      dropdownColor: const Color(0xFF1A2028),
      style: const TextStyle(fontSize: 12, color: Colors.white),
      decoration: const InputDecoration(
        isDense: true,
        border: OutlineInputBorder(),
      ),
      items: [
        for (final node in widget.nodes)
          DropdownMenuItem(
            value: node.id,
            child: Text(
              node.title.isEmpty ? node.typeKey : node.title,
              overflow: TextOverflow.ellipsis,
            ),
          ),
      ],
      onChanged: (next) {
        if (next != null) onChanged(next);
      },
    );
  }

  Widget _slotDropdown({
    required String nodeId,
    required String value,
    required bool output,
    required ValueChanged<String> onChanged,
  }) {
    final slots = _slots(nodeId, output: output);
    return DropdownButtonFormField<String>(
      initialValue: slots.any((slot) => slot.id == value)
          ? value
          : slots.isEmpty
          ? null
          : slots.first.id,
      isExpanded: true,
      dropdownColor: const Color(0xFF1A2028),
      style: const TextStyle(fontSize: 12, color: Colors.white),
      decoration: const InputDecoration(
        isDense: true,
        border: OutlineInputBorder(),
      ),
      items: [
        for (final slot in slots)
          DropdownMenuItem(value: slot.id, child: Text(slot.title)),
      ],
      onChanged: (next) {
        if (next != null) onChanged(next);
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final outputSlots = _slots(_sourceId, output: true);
    final inputSlots = _slots(_targetId, output: false);
    final valid =
        _sourceId != _targetId &&
        outputSlots.isNotEmpty &&
        inputSlots.isNotEmpty;
    return AlertDialog(
      title: const Text('编辑连接'),
      content: SizedBox(
        width: 440,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('源节点', style: TextStyle(fontSize: 11)),
            const SizedBox(height: 4),
            _nodeDropdown(
              value: _sourceId,
              onChanged: (value) => setState(() {
                _sourceId = value;
                final slots = _slots(value, output: true);
                _sourceSlotId = slots.isEmpty ? '' : slots.first.id;
              }),
            ),
            const SizedBox(height: 8),
            const Text('源槽位', style: TextStyle(fontSize: 11)),
            const SizedBox(height: 4),
            _slotDropdown(
              nodeId: _sourceId,
              value: _sourceSlotId,
              output: true,
              onChanged: (value) => setState(() => _sourceSlotId = value),
            ),
            const SizedBox(height: 14),
            const Text('目标节点', style: TextStyle(fontSize: 11)),
            const SizedBox(height: 4),
            _nodeDropdown(
              value: _targetId,
              onChanged: (value) => setState(() {
                _targetId = value;
                final slots = _slots(value, output: false);
                _targetSlotId = slots.isEmpty ? '' : slots.first.id;
              }),
            ),
            const SizedBox(height: 8),
            const Text('目标槽位', style: TextStyle(fontSize: 11)),
            const SizedBox(height: 4),
            _slotDropdown(
              nodeId: _targetId,
              value: _targetSlotId,
              output: false,
              onChanged: (value) => setState(() => _targetSlotId = value),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: valid
              ? () => Navigator.pop(
                  context,
                  _ConnectionEditResult(
                    sourceId: _sourceId,
                    sourceSlotId: _sourceSlotId.isEmpty
                        ? outputSlots.first.id
                        : _sourceSlotId,
                    targetId: _targetId,
                    targetSlotId: _targetSlotId.isEmpty
                        ? inputSlots.first.id
                        : _targetSlotId,
                  ),
                )
              : null,
          child: const Text('保存'),
        ),
      ],
    );
  }
}

/// DataC-style reference picker: predecessor nodes and their output params.
class _MultilineParamField extends StatefulWidget {
  const _MultilineParamField({
    super.key,
    required this.value,
    required this.onChanged,
    this.minLines = 3,
    this.maxLines = 8,
    this.monospace = false,
    this.hintText,
  });

  final String value;
  final ValueChanged<String> onChanged;
  final int minLines;
  final int maxLines;
  final bool monospace;
  final String? hintText;

  @override
  State<_MultilineParamField> createState() => _MultilineParamFieldState();
}

class _MultilineParamFieldState extends State<_MultilineParamField> {
  late final TextEditingController _controller;
  final FocusNode _focus = FocusNode();
  var _dirty = false;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: widget.value);
    _focus.addListener(_onFocusChange);
  }

  @override
  void didUpdateWidget(covariant _MultilineParamField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_focus.hasFocus && oldWidget.value != widget.value) {
      _controller.text = widget.value;
    }
  }

  @override
  void dispose() {
    _focus.removeListener(_onFocusChange);
    _focus.dispose();
    _controller.dispose();
    super.dispose();
  }

  void _onFocusChange() {
    if (_focus.hasFocus || !_dirty) return;
    _dirty = false;
    widget.onChanged(_controller.text);
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        TextField(
          controller: _controller,
          focusNode: _focus,
          minLines: widget.minLines,
          maxLines: widget.maxLines,
          style: TextStyle(
            fontSize: 12,
            height: 1.4,
            fontFamily: widget.monospace ? 'monospace' : null,
          ),
          decoration: InputDecoration(
            hintText: widget.hintText,
            isDense: true,
            border: const OutlineInputBorder(),
            filled: true,
            fillColor: const Color(0xFF0F141B),
          ),
          onChanged: (_) => _dirty = true,
        ),
        const Padding(
          padding: EdgeInsets.only(top: 2),
          child: Text(
            '失焦后保存',
            style: TextStyle(fontSize: 9, color: Colors.white38),
          ),
        ),
      ],
    );
  }
}

/// Editable key/value table for HTTP query and headers.
class _ChromeSwitchParamField extends StatefulWidget {
  const _ChromeSwitchParamField({
    super.key,
    required this.value,
    required this.onChanged,
  });

  final List<String> value;
  final ValueChanged<Object?> onChanged;

  @override
  State<_ChromeSwitchParamField> createState() =>
      _ChromeSwitchParamFieldState();
}

class _ChromeSwitchParamFieldState extends State<_ChromeSwitchParamField> {
  late List<String> _values;
  final Map<String, TextEditingController> _valueControllers = {};

  @override
  void initState() {
    super.initState();
    _values = List<String>.from(widget.value);
    for (final option in chromeSwitchOptions) {
      if (option.requiresValue) {
        _valueControllers[option.flag] = TextEditingController(
          text: _currentValue(option) ?? option.defaultValue ?? '',
        );
      }
    }
  }

  @override
  void dispose() {
    for (final controller in _valueControllers.values) {
      controller.dispose();
    }
    super.dispose();
  }

  String? _entryFor(ChromeSwitchOption option) {
    for (final entry in _values) {
      if (entry == option.flag || entry.startsWith('${option.flag}=')) {
        return entry;
      }
    }
    return null;
  }

  String? _currentValue(ChromeSwitchOption option) {
    final entry = _entryFor(option);
    if (entry == null || !entry.contains('=')) return null;
    return entry.substring(entry.indexOf('=') + 1);
  }

  bool _selected(ChromeSwitchOption option) => _entryFor(option) != null;

  void _toggle(ChromeSwitchOption option, bool selected) {
    setState(() {
      _values.removeWhere(
        (entry) => entry == option.flag || entry.startsWith('${option.flag}='),
      );
      if (selected) {
        final value = _valueControllers[option.flag]?.text ?? '';
        _values.add(
          option.requiresValue ? '${option.flag}=$value' : option.flag,
        );
      }
      widget.onChanged(List<String>.from(_values));
    });
  }

  void _changeValue(ChromeSwitchOption option, String value) {
    if (!_selected(option)) return;
    setState(() {
      _values.removeWhere((entry) => entry.startsWith('${option.flag}='));
      _values.add('${option.flag}=$value');
      widget.onChanged(List<String>.from(_values));
    });
  }

  @override
  Widget build(BuildContext context) {
    final selectedCount = _values.length;
    return ExpansionTile(
      tilePadding: EdgeInsets.zero,
      dense: true,
      title: Text(
        'Chrome 启动参数 · 已选 $selectedCount',
        style: const TextStyle(fontSize: 12, color: Colors.white70),
      ),
      children: [
        for (final option in chromeSwitchOptions)
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              CheckboxListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                value: _selected(option),
                onChanged: (value) => _toggle(option, value == true),
                title: Text(option.flag, style: const TextStyle(fontSize: 11)),
                subtitle: Text(
                  option.description,
                  style: const TextStyle(fontSize: 9, color: Colors.white38),
                ),
              ),
              if (option.requiresValue && _selected(option))
                Padding(
                  padding: const EdgeInsets.only(left: 32, bottom: 6),
                  child: TextField(
                    controller: _valueControllers[option.flag],
                    style: const TextStyle(fontSize: 11),
                    decoration: InputDecoration(
                      isDense: true,
                      hintText: '${option.flag} 的值',
                      border: const OutlineInputBorder(),
                    ),
                    onChanged: (value) => _changeValue(option, value),
                  ),
                ),
            ],
          ),
      ],
    );
  }
}

class _StringListParamField extends StatefulWidget {
  const _StringListParamField({
    super.key,
    required this.value,
    required this.onChanged,
  });

  final List<String> value;
  final ValueChanged<Object?> onChanged;

  @override
  State<_StringListParamField> createState() => _StringListParamFieldState();
}

class _StringListParamFieldState extends State<_StringListParamField> {
  late List<TextEditingController> _controllers;
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _controllers = [
      for (final value in widget.value) TextEditingController(text: value),
    ];
  }

  @override
  void dispose() {
    _debounce?.cancel();
    for (final controller in _controllers) {
      controller.dispose();
    }
    super.dispose();
  }

  void _scheduleCommit() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), _commit);
  }

  void _commit() {
    _debounce?.cancel();
    widget.onChanged([
      for (final controller in _controllers)
        if (controller.text.trim().isNotEmpty) controller.text.trim(),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < _controllers.length; index++)
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _controllers[index],
                    style: const TextStyle(fontSize: 12),
                    decoration: const InputDecoration(
                      isDense: true,
                      border: OutlineInputBorder(),
                    ),
                    onChanged: (_) => _scheduleCommit(),
                  ),
                ),
                IconButton(
                  tooltip: '删除此项',
                  padding: EdgeInsets.zero,
                  visualDensity: VisualDensity.compact,
                  constraints: const BoxConstraints.tightFor(
                    width: 32,
                    height: 32,
                  ),
                  onPressed: () {
                    setState(() {
                      _controllers.removeAt(index).dispose();
                    });
                    _commit();
                  },
                  icon: const Icon(Icons.delete_outline, size: 16),
                ),
              ],
            ),
          ),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: () => setState(() {
              _controllers.add(TextEditingController());
            }),
            icon: const Icon(Icons.add, size: 15),
            label: const Text('添加一项', style: TextStyle(fontSize: 11)),
          ),
        ),
      ],
    );
  }
}

const _tableConditionOperators = <String, String>{
  'equals': '等于',
  'notEquals': '不等于',
  'greaterThan': '大于',
  'lessThan': '小于',
  'greaterThanOrEqual': '大于等于',
  'lessThanOrEqual': '小于等于',
  'contains': '包含',
  'startsWith': '以…开头',
  'endsWith': '以…结尾',
  'in': '在列表中 (IN)',
  'notIn': '不在列表中 (NOT IN)',
};

class _TableConditionItem {
  const _TableConditionItem({
    required this.name,
    required this.field,
    required this.operator,
    required this.value,
    required this.ref,
  });

  final String name;
  final String field;
  final String operator;
  final Object? value;
  final String? ref;

  factory _TableConditionItem.fromModel(ParamReadModel condition, int index) {
    final field = condition.child('field');
    final operator = condition.child('operator');
    final value = condition.child('value');
    return _TableConditionItem(
      name: condition.name.isEmpty ? 'condition-$index' : condition.name,
      field: field?.value?.toString() ?? '',
      operator: operator?.value?.toString() ?? 'equals',
      value: value?.value,
      ref: value?.ref,
    );
  }
}

class _TableConditionsField extends StatefulWidget {
  const _TableConditionsField({
    super.key,
    required this.api,
    required this.task,
    required this.node,
    required this.param,
    required this.label,
    required this.basePath,
    required this.referenceNodes,
    required this.taskVariables,
    required this.logicValue,
    required this.onSetLogic,
    required this.onSetChildren,
    required this.onSetValue,
    required this.onSetRef,
    required this.onClearRef,
    required this.onError,
  });

  final DataMartenApi api;
  final TaskSummary task;
  final NodeReadModel node;
  final ParamReadModel param;
  final String label;
  final String basePath;
  final List<NodeReadModel> referenceNodes;
  final List<TaskVariableModel> taskVariables;
  final String logicValue;
  final Future<void> Function(String value) onSetLogic;
  final Future<void> Function(List<Map<String, Object?>> children)
  onSetChildren;
  final Future<void> Function(String path, Object? value) onSetValue;
  final Future<void> Function(String path, String ref) onSetRef;
  final Future<void> Function(String path) onClearRef;
  final void Function(String message) onError;

  @override
  State<_TableConditionsField> createState() => _TableConditionsFieldState();
}

class _TableConditionsFieldState extends State<_TableConditionsField> {
  List<TaskTableInfo> _tables = const [];
  bool _loadingTables = true;

  @override
  void initState() {
    super.initState();
    _loadTables();
  }

  Future<void> _loadTables() async {
    try {
      final tables = await widget.api.listTaskTables(widget.task.id);
      if (mounted) setState(() => _tables = tables);
    } catch (_) {
      // Keep manual field input available when table metadata cannot load.
    } finally {
      if (mounted) setState(() => _loadingTables = false);
    }
  }

  String get _tableValue =>
      widget.node.input.child('table')?.value?.toString().trim() ?? '';

  TaskTableInfo? get _selectedTable {
    final value = _tableValue;
    if (value.isEmpty) return null;
    for (final table in _tables) {
      if (table.id == value ||
          table.name == value ||
          table.displayName == value) {
        return table;
      }
    }
    return null;
  }

  List<String> get _fieldNames => [
    for (final field in _selectedTable?.fields ?? const <TaskTableField>[])
      field.name,
  ];

  List<_TableConditionItem> get _items => [
    for (var index = 0; index < widget.param.children.length; index += 1)
      _TableConditionItem.fromModel(widget.param.children[index], index),
  ];

  Map<String, Object?> _conditionMap(_TableConditionItem item) {
    final valueMap = <String, Object?>{
      'id': '${widget.node.id}-${item.name}-value',
      'name': 'value',
      'valueType': 'object',
      'editor': 'table-condition-value',
      'children': <Object?>[],
      if (item.ref != null) 'ref': item.ref,
      if (item.value != null) 'value': item.value,
    };
    return {
      'id': '${widget.node.id}-${item.name}',
      'name': item.name,
      'valueType': 'object',
      'children': <Object?>[
        {
          'id': '${widget.node.id}-${item.name}-field',
          'name': 'field',
          'valueType': 'string',
          'value': item.field,
          'children': <Object?>[],
        },
        {
          'id': '${widget.node.id}-${item.name}-operator',
          'name': 'operator',
          'valueType': 'string',
          'value': item.operator,
          'children': <Object?>[],
        },
        valueMap,
      ],
    };
  }

  Future<void> _addCondition() async {
    final items = _items;
    final fields = _fieldNames;
    final stamp = DateTime.now().microsecondsSinceEpoch;
    final item = _TableConditionItem(
      name: 'condition-$stamp',
      field: fields.isEmpty ? '' : fields.first,
      operator: 'equals',
      value: '',
      ref: null,
    );
    await widget.onSetChildren([
      for (final current in items) _conditionMap(current),
      _conditionMap(item),
    ]);
  }

  Future<void> _removeCondition(int index) async {
    final items = _items;
    if (index < 0 || index >= items.length) return;
    await widget.onSetChildren([
      for (var i = 0; i < items.length; i += 1)
        if (i != index) _conditionMap(items[i]),
    ]);
  }

  Future<void> _pickRootRef() async {
    final ref = await showDialog<String>(
      context: context,
      builder: (context) => ReferencePickerDialog(
        nodes: widget.referenceNodes,
        taskVariables: widget.taskVariables,
      ),
    );
    if (ref == null || ref.isEmpty) return;
    await widget.onSetRef(widget.basePath, ref);
  }

  Future<void> _pickValueRef(int index) async {
    final ref = await showDialog<String>(
      context: context,
      builder: (context) => ReferencePickerDialog(
        nodes: widget.referenceNodes,
        taskVariables: widget.taskVariables,
      ),
    );
    if (ref == null || ref.isEmpty) return;
    await widget.onSetRef('${widget.basePath}/[$index]/value', ref);
  }

  Widget _logicToggle() {
    Widget chip(String label, String value, Color color) {
      final selected = widget.logicValue == value;
      return InkWell(
        onTap: selected ? null : () => unawaited(widget.onSetLogic(value)),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
          decoration: BoxDecoration(
            color: selected
                ? color.withValues(alpha: 0.22)
                : Colors.transparent,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: selected ? color.withValues(alpha: 0.7) : Colors.white12,
            ),
          ),
          child: Text(
            label,
            style: TextStyle(
              fontSize: 10,
              fontWeight: selected ? FontWeight.w600 : FontWeight.normal,
              color: selected ? color : Colors.white54,
            ),
          ),
        ),
      );
    }

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Text('满足', style: TextStyle(fontSize: 10, color: Colors.white38)),
        const SizedBox(width: 5),
        chip('全部 AND', 'and', const Color(0xFF58A6FF)),
        const SizedBox(width: 4),
        chip('任一 OR', 'or', const Color(0xFFE3B341)),
      ],
    );
  }

  Widget _refChip({
    required String ref,
    required VoidCallback onEdit,
    required VoidCallback onClear,
  }) {
    return ParamRefChip(
      ref: ref,
      nodes: widget.referenceNodes,
      variables: widget.taskVariables,
      onEdit: onEdit,
      onClear: onClear,
      compact: true,
    );
  }

  Widget _buildFieldInput(_TableConditionItem item, int index) {
    final fields = _fieldNames;
    if (fields.isEmpty) {
      return _ConditionTextInput(
        key: ValueKey('${item.name}:field:text'),
        value: item.field,
        hintText: _loadingTables ? '正在加载字段…' : '字段名',
        allowReference: false,
        typed: false,
        onChanged: (value) => unawaited(
          widget.onSetValue(
            '${widget.basePath}/[$index]/field',
            value?.toString() ?? '',
          ),
        ),
      );
    }
    final options = [...fields];
    if (item.field.isNotEmpty && !options.contains(item.field)) {
      options.add(item.field);
    }
    return DropdownButtonFormField<String>(
      key: ValueKey(
        '${widget.node.id}:${item.name}:field:${item.field}:${fields.join(",")}',
      ),
      initialValue: options.contains(item.field) ? item.field : null,
      isDense: true,
      decoration: const InputDecoration(
        isDense: true,
        hintText: '选择字段',
        border: OutlineInputBorder(),
      ),
      dropdownColor: const Color(0xFF1A2028),
      style: const TextStyle(fontSize: 11, color: Colors.white),
      items: [
        for (final field in options)
          DropdownMenuItem(value: field, child: Text(field)),
      ],
      onChanged: (value) {
        if (value == null) return;
        unawaited(
          widget.onSetValue('${widget.basePath}/[$index]/field', value),
        );
      },
    );
  }

  Widget _buildConditionRow(_TableConditionItem item, int index) {
    final operator = _tableConditionOperators.containsKey(item.operator)
        ? item.operator
        : 'equals';
    final logicLabel = widget.logicValue == 'or' ? 'OR' : 'AND';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (index > 0)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Row(
              children: [
                const SizedBox(width: 4),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 1,
                  ),
                  decoration: BoxDecoration(
                    color: const Color(0xFF1F2937),
                    borderRadius: BorderRadius.circular(4),
                  ),
                  child: Text(
                    logicLabel,
                    style: const TextStyle(
                      fontSize: 9,
                      color: Colors.white54,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ],
            ),
          ),
        Container(
          padding: const EdgeInsets.all(8),
          decoration: BoxDecoration(
            color: const Color(0xFF11161E),
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: Colors.white10),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '条件 ${index + 1}',
                      style: const TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        color: Colors.white70,
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: '删除条件',
                    visualDensity: VisualDensity.compact,
                    onPressed: () => unawaited(_removeCondition(index)),
                    icon: const Icon(
                      Icons.delete_outline,
                      size: 15,
                      color: Color(0xFFFF8A80),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Row(
                children: [
                  const SizedBox(
                    width: 40,
                    child: Text(
                      '字段',
                      style: TextStyle(fontSize: 10, color: Colors.white54),
                    ),
                  ),
                  Expanded(child: _buildFieldInput(item, index)),
                ],
              ),
              const SizedBox(height: 6),
              Row(
                children: [
                  const SizedBox(
                    width: 40,
                    child: Text(
                      '运算符',
                      style: TextStyle(fontSize: 10, color: Colors.white54),
                    ),
                  ),
                  Expanded(
                    child: DropdownButtonFormField<String>(
                      key: ValueKey(
                        '${widget.node.id}:${item.name}:operator:$operator',
                      ),
                      initialValue: operator,
                      isDense: true,
                      decoration: const InputDecoration(
                        isDense: true,
                        border: OutlineInputBorder(),
                      ),
                      dropdownColor: const Color(0xFF1A2028),
                      style: const TextStyle(fontSize: 11, color: Colors.white),
                      items: [
                        for (final entry in _tableConditionOperators.entries)
                          DropdownMenuItem(
                            value: entry.key,
                            child: Text(entry.value),
                          ),
                      ],
                      onChanged: (value) {
                        if (value == null) return;
                        unawaited(
                          widget.onSetValue(
                            '${widget.basePath}/[$index]/operator',
                            value,
                          ),
                        );
                      },
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const SizedBox(
                    width: 40,
                    child: Padding(
                      padding: EdgeInsets.only(top: 8),
                      child: Text(
                        '匹配值',
                        style: TextStyle(fontSize: 10, color: Colors.white54),
                      ),
                    ),
                  ),
                  Expanded(
                    child: _ConditionTextInput(
                      key: ValueKey(
                        '${widget.node.id}:${item.name}:value:${item.ref ?? "literal"}',
                      ),
                      value: item.value,
                      ref: item.ref,
                      refLabel: item.ref == null
                          ? null
                          : paramRefLabel(
                              item.ref!,
                              nodes: widget.referenceNodes,
                              variables: widget.taskVariables,
                            ),
                      hintText: operator == 'in' || operator == 'notIn'
                          ? 'JSON 数组，如 ["a","b"]'
                          : '期望值',
                      allowReference: true,
                      typed: true,
                      onChanged: (value) => unawaited(
                        widget.onSetValue(
                          '${widget.basePath}/[$index]/value',
                          value,
                        ),
                      ),
                      onPickRef: () => unawaited(_pickValueRef(index)),
                      onClearRef: () => unawaited(
                        widget.onClearRef('${widget.basePath}/[$index]/value'),
                      ),
                    ),
                  ),
                ],
              ),
              if (operator == 'in' || operator == 'notIn')
                const Padding(
                  padding: EdgeInsets.only(left: 40, top: 4),
                  child: Text(
                    '可填写 JSON 数组，或点击链接引用节点输出的数组。',
                    style: TextStyle(fontSize: 9, color: Colors.white38),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    final rootRef = widget.param.ref;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: ParamTitle(
                label: widget.param.title?.trim().isNotEmpty == true
                    ? widget.param.title!
                    : widget.label,
                description: widget.param.description,
                required: widget.param.required,
                typeLabel: paramShortType(widget.param.type),
              ),
            ),
            if (rootRef == null) ...[
              if (items.isEmpty)
                IconButton(
                  tooltip: '引用整个条件数组',
                  visualDensity: VisualDensity.compact,
                  onPressed: () => unawaited(_pickRootRef()),
                  icon: const Icon(Icons.link, size: 15),
                ),
              TextButton.icon(
                onPressed: () => unawaited(_addCondition()),
                icon: const Icon(Icons.add, size: 15),
                label: const Text('添加条件', style: TextStyle(fontSize: 11)),
              ),
            ],
          ],
        ),
        if (rootRef != null)
          _refChip(
            ref: rootRef,
            onEdit: () => unawaited(_pickRootRef()),
            onClear: () => unawaited(widget.onClearRef(widget.basePath)),
          )
        else ...[
          if (items.length > 1)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: _logicToggle(),
            ),
          if (items.isEmpty)
            const Text(
              '暂无查询条件；不添加条件表示查询全部记录。',
              style: TextStyle(fontSize: 10, color: Colors.white38),
            )
          else
            for (var index = 0; index < items.length; index += 1)
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: _buildConditionRow(items[index], index),
              ),
        ],
      ],
    );
  }
}

class _ConditionTextInput extends StatefulWidget {
  const _ConditionTextInput({
    super.key,
    required this.value,
    required this.hintText,
    required this.allowReference,
    required this.typed,
    required this.onChanged,
    this.ref,
    this.refLabel,
    this.onPickRef,
    this.onClearRef,
  });

  final Object? value;
  final String? ref;
  final String? refLabel;
  final String hintText;
  final bool allowReference;
  final bool typed;
  final ValueChanged<Object?> onChanged;
  final VoidCallback? onPickRef;
  final VoidCallback? onClearRef;

  @override
  State<_ConditionTextInput> createState() => _ConditionTextInputState();
}

class _ConditionTextInputState extends State<_ConditionTextInput> {
  late final TextEditingController _controller;
  final FocusNode _focus = FocusNode();
  Timer? _debounce;

  String _format(Object? value) {
    if (value == null) return '';
    if (value is String) return value;
    try {
      return jsonEncode(value);
    } catch (_) {
      return value.toString();
    }
  }

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: _format(widget.value));
  }

  @override
  void didUpdateWidget(covariant _ConditionTextInput oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_focus.hasFocus && _format(widget.value) != _controller.text) {
      final next = _format(widget.value);
      _controller
        ..text = next
        ..selection = TextSelection.collapsed(offset: next.length);
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _controller.dispose();
    _focus.dispose();
    super.dispose();
  }

  Object? _parse(String text) {
    if (!widget.typed) return text;
    final trimmed = text.trim();
    if (trimmed.isEmpty) return '';
    try {
      return jsonDecode(trimmed);
    } catch (_) {
      return text;
    }
  }

  void _scheduleCommit() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 450), () {
      widget.onChanged(_parse(_controller.text));
    });
  }

  void _commitNow() {
    _debounce?.cancel();
    widget.onChanged(_parse(_controller.text));
  }

  @override
  Widget build(BuildContext context) {
    final ref = widget.ref;
    if (ref != null && widget.allowReference) {
      return ParamRefChip(
        ref: ref,
        nodes: const <NodeReadModel>[],
        label: widget.refLabel ?? ref,
        onEdit: widget.onPickRef,
        onClear: widget.onClearRef,
        compact: true,
      );
    }
    return Row(
      children: [
        Expanded(
          child: TextField(
            controller: _controller,
            focusNode: _focus,
            style: const TextStyle(fontSize: 11),
            decoration: InputDecoration(
              hintText: widget.hintText,
              isDense: true,
              border: const OutlineInputBorder(),
            ),
            onChanged: (_) => _scheduleCommit(),
            onSubmitted: (_) => _commitNow(),
          ),
        ),
        if (widget.allowReference)
          IconButton(
            tooltip: '引用前序节点输出',
            visualDensity: VisualDensity.compact,
            onPressed: widget.onPickRef,
            icon: const Icon(Icons.link, size: 15),
          ),
      ],
    );
  }
}

/// JSON editor for an object parameter with validation feedback.
class _JsonParamField extends StatefulWidget {
  const _JsonParamField({
    super.key,
    required this.value,
    required this.onChanged,
    this.allowAny = false,
  });

  final Object? value;
  final ValueChanged<Object?> onChanged;
  final bool allowAny;

  @override
  State<_JsonParamField> createState() => _JsonParamFieldState();
}

class _JsonParamFieldState extends State<_JsonParamField> {
  late final TextEditingController _controller;
  final FocusNode _focus = FocusNode();
  Timer? _debounce;
  String? _error;

  String _encode(Object? value) {
    if (value == null) return '';
    try {
      return const JsonEncoder.withIndent('  ').convert(value);
    } catch (_) {
      return value.toString();
    }
  }

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: _encode(widget.value));
    _focus.addListener(_commit);
  }

  @override
  void didUpdateWidget(covariant _JsonParamField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_focus.hasFocus && oldWidget.value != widget.value) {
      _controller.text = _encode(widget.value);
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _focus.removeListener(_commit);
    _focus.dispose();
    _controller.dispose();
    super.dispose();
  }

  void _schedule() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 700), _validate);
  }

  void _validate() {
    final text = _controller.text.trim();
    if (text.isEmpty) {
      if (mounted) setState(() => _error = null);
      widget.onChanged(null);
      return;
    }
    try {
      final value = jsonDecode(text);
      if (!widget.allowAny && value is! Map) {
        if (mounted) setState(() => _error = '必须是 JSON 对象');
        return;
      }
      if (mounted) setState(() => _error = null);
      widget.onChanged(value);
    } catch (error) {
      if (mounted) setState(() => _error = 'JSON 无效：$error');
    }
  }

  void _commit() {
    if (!_focus.hasFocus) _validate();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        TextField(
          controller: _controller,
          focusNode: _focus,
          minLines: 6,
          maxLines: 16,
          style: const TextStyle(
            fontSize: 11,
            height: 1.4,
            fontFamily: 'monospace',
          ),
          decoration: InputDecoration(
            hintText: widget.allowAny
                ? 'JSON 值，如 { "a": 1 }、[1, 2]、"text"'
                : '{ "type": "object", ... }',
            isDense: true,
            border: const OutlineInputBorder(),
            filled: true,
            fillColor: const Color(0xFF0F141B),
          ),
          onChanged: (_) => _schedule(),
        ),
        Padding(
          padding: const EdgeInsets.only(top: 2),
          child: Text(
            _error ??
                (widget.allowAny
                    ? '任意 JSON 值，失焦/停止输入后保存'
                    : 'JSON 对象，失焦/停止输入后保存'),
            style: TextStyle(
              fontSize: 9,
              color: _error == null ? Colors.white38 : const Color(0xFFF85149),
            ),
          ),
        ),
      ],
    );
  }
}

class _WorkflowMetadataInput {
  const _WorkflowMetadataInput({required this.name, required this.description});

  final String name;
  final String description;
}
