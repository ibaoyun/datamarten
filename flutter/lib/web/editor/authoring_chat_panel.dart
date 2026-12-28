import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:web/web.dart' as web;

import 'api_client.dart';
import 'authoring_markdown.dart';
import 'models.dart';
import 'node_mentions.dart';
import 'platform_bridge.dart';

@JS('document.execCommand')
external bool _execCommand(String command);

/// Allows other editor surfaces (for example the node context menu) to insert
/// a mention into the chat composer at its current cursor position.
class AuthoringChatComposerController {
  Object? _owner;
  void Function(String markdown)? _handler;
  final List<String> _pending = <String>[];

  void insertMentionMarkdown(String markdown) {
    final handler = _handler;
    if (handler != null) {
      handler(markdown);
      return;
    }
    _pending.add(markdown);
  }

  void attach(Object owner, void Function(String markdown) handler) {
    _owner = owner;
    _handler = handler;
    if (_pending.isEmpty) return;
    final queued = List<String>.of(_pending);
    _pending.clear();
    for (final markdown in queued) {
      handler(markdown);
    }
  }

  void detach(Object owner) {
    if (!identical(_owner, owner)) return;
    _owner = null;
    _handler = null;
  }
}

/// Docked AI authoring chat backed by a persistent Harness agent session.
class AuthoringChatPanel extends StatefulWidget {
  const AuthoringChatPanel({
    super.key,
    required this.api,
    required this.taskId,
    required this.taskName,
    this.taskTitle,
    required this.workflowId,
    required this.workflowName,
    required this.currentRevision,
    required this.onClose,
    this.composerController,
    this.selectedNodeId,
    this.selectedNodeName,
    this.selectedNodeType,
    this.nodes = const <NodeReadModel>[],
    this.workflows = const <WorkflowSummary>[],
    this.initialSessionId,
    this.onSessionReady,
    this.onApplied,
    this.onDirectAction,
    this.onHighlight,
    this.onSelectTargets,
  });

  final DataMartenApi api;
  final String taskId;
  final String taskName;
  final String? taskTitle;
  final String workflowId;
  final String workflowName;
  final int currentRevision;
  final VoidCallback onClose;
  final AuthoringChatComposerController? composerController;
  final String? selectedNodeId;
  final String? selectedNodeName;
  final String? selectedNodeType;
  final List<NodeReadModel> nodes;
  final List<WorkflowSummary> workflows;
  final String? initialSessionId;
  final ValueChanged<String>? onSessionReady;
  final void Function(
    int revision,
    String? focusNodeId,
    String? focusConnectionId,
  )?
  onApplied;
  final VoidCallback? onDirectAction;
  final void Function(List<String> nodeIds, List<String> connectionIds)?
  onHighlight;
  final void Function(List<String> nodeIds, List<String> connectionIds)?
  onSelectTargets;

  @override
  State<AuthoringChatPanel> createState() => _AuthoringChatPanelState();
}

class _PendingAttachment {
  const _PendingAttachment({
    required this.name,
    required this.bytes,
    required this.mediaType,
  });

  final String name;
  final Uint8List bytes;
  final String mediaType;
}

class _ChatEntry {
  _ChatEntry({
    required this.kind,
    this.role,
    this.text,
    this.plan,
    this.revision,
  });

  final String kind;
  final String? role;
  String? text;
  final Map<String, dynamic>? plan;
  final int? revision;
  bool expanded = false;
}

class _ActiveNodeMention {
  const _ActiveNodeMention({
    required this.start,
    required this.trigger,
    required this.query,
  });

  final int start;
  final String trigger;
  final String query;
}

class _AuthoringChatPanelState extends State<AuthoringChatPanel> {
  final NodeMentionEditingController _input = NodeMentionEditingController();
  final FocusNode _inputFocus = FocusNode();
  final ScrollController _scroll = ScrollController();
  late final JSFunction _pasteListener = _onPaste.toJS;
  _ActiveNodeMention? _mention;
  final List<_PendingAttachment> _attachments = <_PendingAttachment>[];
  final List<_ChatEntry> _entries = <_ChatEntry>[];
  Timer? _poller;
  String? _sessionId;
  String? _error;
  bool _mentionWorkflowsExpanded = true;
  bool _mentionNodesExpanded = true;
  bool _starting = true;
  bool _sending = false;
  bool _stopping = false;
  bool _thinking = false;
  String _statusText = 'AI 正在规划…';
  String _stageLabel = '理解需求';
  String? _pendingToolError;
  bool _hadAssistantMessageInTurn = false;
  bool _turnErrorShown = false;
  int _tokenInput = 0;
  int _tokenOutput = 0;
  int _tokenCacheRead = 0;
  int _tokenCacheWrite = 0;
  int _tokenPlannerInput = 0;
  int _tokenPlannerOutput = 0;
  final Map<String, String> _toolNames = <String, String>{};
  bool _polling = false;
  bool _loadingHistory = false;
  int _after = 0;
  Map<String, dynamic>? _latestPlan;
  Map<String, dynamic>? _pendingAutoPlan;
  final Set<String> _appliedPlanIds = <String>{};
  final Set<String> _stalePlanIds = <String>{};
  bool _autoApply = true;
  List<ModelOptionModel> _models = const [];
  Map<String, dynamic>? _modelSelection;
  String _fileAccessMode = 'off';
  List<String> _fileAccessRoots = const [];

  @override
  void initState() {
    super.initState();
    web.document.addEventListener('paste', _pasteListener);
    final draft = _readDraft();
    if (draft != null) {
      _input.text = draft;
      _input.selection = TextSelection.collapsed(offset: draft.length);
    }
    _input.addListener(_handleInputChanged);
    widget.composerController?.attach(this, _insertExternalMentionMarkdown);
    _start();
  }

  @override
  void dispose() {
    web.document.removeEventListener('paste', _pasteListener);
    _input.removeListener(_handleInputChanged);
    widget.composerController?.detach(this);
    _poller?.cancel();
    _input.dispose();
    _inputFocus.dispose();
    _scroll.dispose();
    super.dispose();
  }

  String get _draftKey => 'datamarten.authoringChatDraft.${widget.taskId}';

  String? _readDraft() {
    try {
      return web.window.localStorage.getItem(_draftKey);
    } catch (_) {
      return null;
    }
  }

  void _saveDraft() {
    try {
      final text = _input.text;
      if (text.trim().isEmpty) {
        web.window.localStorage.removeItem(_draftKey);
      } else {
        web.window.localStorage.setItem(_draftKey, text);
      }
    } catch (_) {
      // Ignore storage failures; the composer remains usable.
    }
  }

  bool _isMentionTrigger(String char) =>
      char == '@' || char == '\$' || char == '＠' || char == '＄';

  _ActiveNodeMention? _readActiveMention(TextEditingValue value) {
    final text = value.text;
    final selection = value.selection;
    if (!selection.isValid || !selection.isCollapsed) return null;
    final cursor = selection.extentOffset.clamp(0, text.length);
    if (cursor <= 0) return null;
    for (final match in mentionPattern.allMatches(text)) {
      if (cursor > match.start && cursor <= match.end) return null;
    }
    var scanned = 0;
    for (
      var index = cursor - 1;
      index >= 0 && scanned < 80;
      index -= 1, scanned += 1
    ) {
      final char = text[index];
      if (_isMentionTrigger(char)) {
        if (index > 0) {
          final prev = text.codeUnitAt(index - 1);
          final asciiWord =
              (prev >= 48 && prev <= 57) ||
              (prev >= 65 && prev <= 90) ||
              (prev >= 97 && prev <= 122) ||
              prev == 95;
          if (asciiWord) continue;
        }
        final query = text.substring(index + 1, cursor);
        if ((char == '\$' || char == '＄') && query.contains('/')) {
          return null;
        }
        return _ActiveNodeMention(start: index, trigger: char, query: query);
      }
      if (char == ' ' || char == '\t' || char == '\n' || char == '\r') {
        break;
      }
    }
    return null;
  }

  void _handleInputChanged() {
    _saveDraft();
    final next = _readActiveMention(_input.value);
    final current = _mention;
    if (next?.start == current?.start &&
        next?.trigger == current?.trigger &&
        next?.query == current?.query) {
      return;
    }
    if (mounted) {
      setState(() => _mention = next);
    } else {
      _mention = next;
    }
  }

  List<NodeReadModel> get _mentionMatches {
    final mention = _mention;
    if (mention == null) return const <NodeReadModel>[];
    final query = mention.query.trim().toLowerCase();
    if (query.isEmpty) return widget.nodes;
    return [
      for (final node in widget.nodes)
        if (node.title.toLowerCase().contains(query) ||
            node.id.toLowerCase().contains(query) ||
            node.typeKey.toLowerCase().contains(query))
          node,
    ];
  }

  bool get _mentionIncludesWorkflows {
    final trigger = _mention?.trigger;
    return trigger == '@' || trigger == '＠';
  }

  List<WorkflowSummary> get _workflowMentionMatches {
    if (!_mentionIncludesWorkflows) return const <WorkflowSummary>[];
    final query = _mention?.query.trim().toLowerCase() ?? '';
    if (query.isEmpty) return widget.workflows;
    return [
      for (final workflow in widget.workflows)
        if (workflow.name.toLowerCase().contains(query) ||
            workflow.id.toLowerCase().contains(query) ||
            (workflow.description ?? '').toLowerCase().contains(query))
          workflow,
    ];
  }

  void _handleSubmit() {
    if (_mention != null) {
      final workflowMatches = _workflowMentionMatches;
      final nodeMatches = _mentionMatches;
      if (workflowMatches.isNotEmpty) {
        _insertWorkflowMention(workflowMatches.first);
        return;
      }
      if (nodeMatches.isNotEmpty) {
        _insertNodeMention(nodeMatches.first);
        return;
      }
    }
    unawaited(_send());
  }

  void _insertMentionToken(String token) {
    final mention = _mention;
    if (mention == null) return;
    final text = _input.text;
    final selection = _input.selection;
    final cursor = selection.isValid
        ? selection.extentOffset.clamp(0, text.length)
        : text.length;
    final start = mention.start.clamp(0, cursor);
    final rest = text.substring(cursor);
    final needsSpace = rest.isEmpty || !RegExp(r'^\s').hasMatch(rest);
    final insertion = '$token${needsSpace ? ' ' : ''}';
    final nextText = text.substring(0, start) + insertion + rest;
    final caret = start + insertion.length;
    _input.value = TextEditingValue(
      text: nextText,
      selection: TextSelection.collapsed(offset: caret),
    );
    _inputFocus.requestFocus();
  }

  void _insertNodeMention(NodeReadModel node) {
    _insertMentionToken(nodeMentionMarkdown(node));
  }

  void _insertExternalMentionMarkdown(String markdown) {
    final text = _input.text;
    final selection = _input.selection;
    final cursor = selection.isValid
        ? selection.extentOffset.clamp(0, text.length)
        : text.length;
    final rest = text.substring(cursor);
    final needsSpace = rest.isEmpty || !RegExp(r'^\s').hasMatch(rest);
    final insertion = '$markdown${needsSpace ? ' ' : ''}';
    final nextText = text.substring(0, cursor) + insertion + rest;
    final caret = cursor + insertion.length;
    _input.value = TextEditingValue(
      text: nextText,
      selection: TextSelection.collapsed(offset: caret),
    );
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _inputFocus.requestFocus();
    });
  }

  void _insertWorkflowMention(WorkflowSummary workflow) {
    _insertMentionToken(workflowMentionMarkdown(workflow));
  }

  void _clearDraft() {
    try {
      web.window.localStorage.removeItem(_draftKey);
    } catch (_) {
      // Ignore storage failures.
    }
  }

  String get _storageKey => 'datamarten.authoringChat.${widget.taskId}';

  String? _readStoredSession() {
    try {
      return web.window.localStorage.getItem(_storageKey);
    } catch (_) {
      return null;
    }
  }

  void _storeSession(String sessionId) {
    try {
      web.window.localStorage.setItem(_storageKey, sessionId);
    } catch (_) {
      // Private browsing may reject storage; the backend still has history.
    }
  }

  void _clearStoredSession() {
    try {
      web.window.localStorage.removeItem(_storageKey);
    } catch (_) {
      // Ignore storage failures.
    }
  }

  Future<void> _start() async {
    final cached = widget.initialSessionId ?? _readStoredSession();
    if (cached != null) {
      try {
        final events = await widget.api.pollAuthoringChat(
          widget.taskId,
          cached,
          after: 0,
        );
        if (!mounted) return;
        setState(() {
          _sessionId = cached;
          _starting = false;
          _storeSession(cached);
          _loadingHistory = true;
          try {
            for (final event in events) {
              final seq = event['seq'];
              if (seq is int) _after = seq > _after ? seq : _after;
              _applyEvent(event);
            }
          } finally {
            _loadingHistory = false;
          }
        });
        _beginPolling();
        final modelSession = _sessionId;
        if (modelSession != null) {
          unawaited(_loadModelState(modelSession));
          unawaited(_loadFileAccessState(modelSession));
        }
        return;
      } catch (_) {
        _clearStoredSession();
        // Fall through and create a fresh session.
      }
    }
    try {
      final sessionId = await widget.api.createAuthoringChat(
        widget.taskId,
        workflowId: widget.workflowId,
      );
      if (!mounted) return;
      setState(() {
        _sessionId = sessionId;
        _starting = false;
      });
      _storeSession(sessionId);
      widget.onSessionReady?.call(sessionId);
      _beginPolling();
      final modelSession = _sessionId;
      if (modelSession != null) {
        unawaited(_loadModelState(modelSession));
        unawaited(_loadFileAccessState(modelSession));
      }
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _starting = false;
          _error = _errorMessage(error);
        });
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _starting = false;
          _error = error.toString();
        });
      }
    }
  }

  Future<void> _newSession() async {
    if (_starting) return;
    final previous = _sessionId;
    _poller?.cancel();
    setState(() {
      _starting = true;
      _sessionId = null;
      _entries.clear();
      _latestPlan = null;
      _pendingAutoPlan = null;
      _after = 0;
      _thinking = false;
      _stopping = false;
      _stageLabel = '理解需求';
      _statusText = 'AI 正在规划…';
      _toolNames.clear();
      _error = null;
      _fileAccessMode = 'off';
      _fileAccessRoots = const [];
    });
    try {
      if (previous != null) {
        await widget.api
            .closeAuthoringChat(widget.taskId, previous)
            .catchError((_) {});
      }
      final sessionId = await widget.api.createAuthoringChat(
        widget.taskId,
        workflowId: widget.workflowId,
        fresh: true,
      );
      if (!mounted) return;
      setState(() {
        _sessionId = sessionId;
        _starting = false;
      });
      _storeSession(sessionId);
      widget.onSessionReady?.call(sessionId);
      _beginPolling();
      final modelSession = _sessionId;
      if (modelSession != null) {
        unawaited(_loadModelState(modelSession));
        unawaited(_loadFileAccessState(modelSession));
      }
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _starting = false;
          _error = _errorMessage(error);
        });
      }
    }
  }

  void _beginPolling() {
    _poller?.cancel();
    _poller = Timer.periodic(const Duration(milliseconds: 700), (_) => _poll());
  }

  Future<void> _poll() async {
    final sessionId = _sessionId;
    if (sessionId == null || _polling) return;
    _polling = true;
    try {
      final events = await widget.api.pollAuthoringChat(
        widget.taskId,
        sessionId,
        after: _after,
      );
      if (!mounted || events.isEmpty) return;
      var changed = false;
      for (final event in events) {
        final seq = event['seq'];
        if (seq is int) _after = seq > _after ? seq : _after;
        _applyEvent(event);
        changed = true;
      }
      if (changed && mounted) {
        setState(() {});
        _scrollToEnd();
      }
    } catch (_) {
      // A transient poll failure is retried by the timer.
    } finally {
      _polling = false;
    }
  }

  String _resourceGroupLabels(Object? raw) {
    if (raw is! List) return '';
    const labels = <String, String>{
      'tables': '数据表',
      'webapi': 'WebAPI',
      'mcp': 'MCP',
      'components': '自定义组件',
    };
    return raw
        .whereType<String>()
        .map((group) => labels[group] ?? group)
        .where((label) => label.isNotEmpty)
        .toSet()
        .join('、');
  }

  void _applyEvent(Map<String, dynamic> event) {
    final type = event['type'];
    if (type == 'file_access') {
      _applyFileAccess(event['fileAccess']);
      return;
    }
    if (type == 'message') {
      final text = event['text'];
      if (text is! String || text.trim().isEmpty) return;
      final role = event['role'] is String
          ? event['role'] as String
          : 'assistant';
      final attachments = event['attachments'];
      final attachmentNames = attachments is List
          ? attachments
                .whereType<Map>()
                .map((item) => item['name']?.toString() ?? '')
                .where((name) => name.isNotEmpty)
                .toList()
          : const <String>[];
      final displayText = role == 'user' && attachmentNames.isNotEmpty
          ? '$text\n\n📎 ${attachmentNames.join('、')}'
          : text;
      if (role == 'user' &&
          _entries.isNotEmpty &&
          _entries.last.kind == 'message' &&
          _entries.last.role == 'user' &&
          _entries.last.text == displayText) {
        return;
      }
      if (role == 'assistant' &&
          _entries.isNotEmpty &&
          _entries.last.kind == 'message' &&
          _entries.last.role == 'assistant') {
        _entries.last.text = '${_entries.last.text ?? ''}\n\n$text'.trim();
        _entries.last.expanded = false;
        _hadAssistantMessageInTurn = true;
        _pendingToolError = null;
        _thinking = false;
        return;
      }
      _entries.add(_ChatEntry(kind: 'message', role: role, text: displayText));
      if (role == 'user') {
        _pendingToolError = null;
        _hadAssistantMessageInTurn = false;
        _turnErrorShown = false;
      } else if (role == 'assistant') {
        _hadAssistantMessageInTurn = true;
        _pendingToolError = null;
        _thinking = false;
      }
      return;
    }
    if (type == 'plan') {
      final plan = Map<String, dynamic>.from(event);
      final expected = plan['expectedRevision'];
      final planWorkflowId = plan['workflowId']?.toString();
      final stale =
          (planWorkflowId != null && planWorkflowId != widget.workflowId) ||
          (expected is int && expected != widget.currentRevision);
      _latestPlan = stale ? null : plan;
      final autoApplied = plan['autoApplied'] == true;
      final applyError = plan['applyError']?.toString();
      if (_autoApply && !stale && !_loadingHistory && !autoApplied) {
        _pendingAutoPlan = plan;
      }
      _entries.removeWhere((entry) => entry.kind == 'plan');
      _entries.add(_ChatEntry(kind: 'plan', plan: plan));
      if (applyError != null && applyError.isNotEmpty) {
        _entries.add(_ChatEntry(kind: 'error', text: '计划自动应用失败：$applyError'));
      }
      if (_autoApply &&
          !stale &&
          !_loadingHistory &&
          !autoApplied &&
          applyError == null) {
        Future<void>.delayed(const Duration(seconds: 1), () {
          if (!mounted || _thinking || _pendingAutoPlan == null) return;
          final pending = _pendingAutoPlan!;
          _pendingAutoPlan = null;
          unawaited(_applyPlan(pending));
        });
      }
      return;
    }
    if (type == 'applied') {
      _latestPlan = null;
      _pendingAutoPlan = null;
      final planId = event['planId']?.toString();
      if (planId != null && planId.isNotEmpty) {
        _appliedPlanIds.add(planId);
        _stalePlanIds.remove(planId);
      }
      final revision = event['revision'];
      final changed = event['changedNodeIds'];
      final focus = changed is List && changed.isNotEmpty
          ? changed.first?.toString()
          : null;
      final changedConnections = event['changedConnectionIds'];
      final connection =
          changedConnections is List && changedConnections.isNotEmpty
          ? changedConnections.first?.toString()
          : null;
      if (revision is int) {
        widget.onApplied?.call(revision, focus, connection);
      }
      final diffText = event['diffText']?.toString().trim() ?? '';
      final diffPreview = diffText.length > 1500
          ? '${diffText.substring(0, 1500)}…'
          : diffText;
      _entries.add(
        _ChatEntry(
          kind: 'system',
          text: diffPreview.isEmpty
              ? '已应用，流程 revision = ${revision ?? '?'}'
              : '已应用，流程 revision = ${revision ?? '?'}\n$diffPreview',
          revision: revision is int ? revision : null,
        ),
      );
      _thinking = false;
      return;
    }
    if (type == 'undone') {
      _latestPlan = null;
      _pendingAutoPlan = null;
      _entries.removeWhere((entry) => entry.kind == 'plan');
      final revision = event['revision'];
      final count = event['count'];
      final countValue = count is num ? count.toInt() : 1;
      if (revision is int) widget.onApplied?.call(revision, null, null);
      _entries.add(
        _ChatEntry(
          kind: 'system',
          text:
              '已撤销${countValue > 1 ? ' $countValue 轮' : '上一轮'}，流程 revision = ${revision ?? '?'}',
          revision: revision is int ? revision : null,
        ),
      );
      _thinking = false;
      return;
    }
    if (type == 'direct_action') {
      _thinking = false;
      final summary = event['summary']?.toString();
      if (summary != null && summary.isNotEmpty) {
        _entries.add(_ChatEntry(kind: 'system', text: summary));
      }
      widget.onDirectAction?.call();
      return;
    }
    if (type == 'resource_tools') {
      final groups = event['groups'];
      final loadedGroups = _resourceGroupLabels(groups);
      if (loadedGroups.isNotEmpty) {
        _entries.add(_ChatEntry(kind: 'system', text: '已加载资源工具：$loadedGroups'));
      }
      return;
    }
    if (type == 'usage') {
      int readCount(Object? value) => value is num ? value.toInt() : 0;
      final input = event['inputTokens'];
      final output = event['outputTokens'];
      final cacheRead = event['cacheReadTokens'];
      final cacheWrite = event['cacheWriteTokens'];
      final plannerInput = event['plannerInputTokens'];
      final plannerOutput = event['plannerOutputTokens'];
      if (input is num) _tokenInput = input.toInt();
      if (output is num) _tokenOutput = output.toInt();
      if (cacheRead is num) _tokenCacheRead = cacheRead.toInt();
      if (cacheWrite is num) _tokenCacheWrite = cacheWrite.toInt();
      if (plannerInput is num) _tokenPlannerInput = plannerInput.toInt();
      if (plannerOutput is num) _tokenPlannerOutput = plannerOutput.toInt();
      if (input == null &&
          output == null &&
          cacheRead == null &&
          cacheWrite == null) {
        _tokenInput = readCount(event['totalTokens']);
      }
      return;
    }
    if (type == 'stage') {
      final stage = event['stage']?.toString();
      final detail = event['detail']?.toString().trim();
      final label = switch (stage) {
        'gather' => '收集流程上下文',
        'plan' => '生成并校验计划',
        'apply' => '应用流程计划',
        _ => '理解需求',
      };
      _stageLabel = label;
      _thinking = true;
      final toolCalls = event['toolCalls'];
      final progress = toolCalls is num ? '（已调用工具 ${toolCalls.toInt()} 次）' : '';
      _statusText =
          '${detail != null && detail.isNotEmpty ? detail : label}$progress';
      return;
    }
    if (type == 'plan_progress') {
      final round = event['round'];
      final maxRounds = event['maxRounds'];
      final phase = event['phase']?.toString();
      final repairKind = event['repairKind']?.toString();
      final suffix = round is num && maxRounds is num
          ? '（第 ${round.toInt()}/${maxRounds.toInt()} 轮）'
          : '';
      _thinking = true;
      _stageLabel = phase == 'repairing' ? '修复计划' : '生成并校验计划';
      _statusText = phase == 'repairing'
          ? switch (repairKind) {
              'type' => '计划能力不匹配，正在修正节点类型$suffix…',
              'reference' => '计划引用无效，正在修正引用$suffix…',
              _ => '计划校验未通过，正在修复$suffix…',
            }
          : '正在规划流程$suffix…';
      return;
    }
    if (type == 'tool_call') {
      final callId = event['callId']?.toString();
      final name = event['name']?.toString() ?? '工具';
      if (callId != null) _toolNames[callId] = name;
      _thinking = true;
      _statusText = '$_stageLabel · 正在执行 $name…';
      return;
    }
    if (type == 'tool_result') {
      final callId = event['callId']?.toString();
      final name = callId == null ? '工具' : _toolNames[callId] ?? '工具';
      final isError = event['isError'] == true;
      if (isError) {
        final message = event['text']?.toString().trim() ?? '';
        if (message.isNotEmpty) _pendingToolError = message;
      }
      _thinking = true;
      _statusText = isError
          ? '$_stageLabel · $name 执行失败，正在处理…'
          : '$_stageLabel · $name 已完成，继续处理…';
      return;
    }
    if (type == 'status') {
      final idle = event['state'] == 'idle';
      _thinking = !idle;
      if (!idle) _stopping = false;
      if (_thinking) _statusText = 'AI 正在处理…';
      if (idle) {
        _stopping = false;
        if (!_turnErrorShown &&
            !_hadAssistantMessageInTurn &&
            _pendingToolError != null &&
            _pendingToolError!.trim().isNotEmpty) {
          final raw = _pendingToolError!.trim();
          final cleaned = raw.replaceFirst(RegExp(r'^Error:\s*'), '').trim();
          _entries.add(
            _ChatEntry(
              kind: 'error',
              text: cleaned.isEmpty ? raw : 'AI 对话失败：$cleaned',
            ),
          );
        }
        _pendingToolError = null;
        _hadAssistantMessageInTurn = false;
        _turnErrorShown = false;
      }
      if (!_thinking && _pendingAutoPlan != null) {
        final plan = _pendingAutoPlan!;
        _pendingAutoPlan = null;
        unawaited(_applyPlan(plan));
      } else if (!_thinking) {
        // AI may have applied changes through a tool; refresh the canvas even
        // when no explicit `applied` event reached this panel.
        widget.onDirectAction?.call();
      }
      return;
    }
    if (type == 'stopped') {
      _thinking = false;
      _stopping = false;
      _pendingToolError = null;
      _pendingAutoPlan = null;
      _hadAssistantMessageInTurn = false;
      _turnErrorShown = false;
      _stageLabel = '理解需求';
      _statusText = 'AI 正在规划…';
      if (_entries.isEmpty ||
          _entries.last.kind != 'system' ||
          _entries.last.text != '已停止当前 AI 任务') {
        _entries.add(_ChatEntry(kind: 'system', text: '已停止当前 AI 任务'));
      }
      return;
    }
    if (type == 'error') {
      _thinking = false;
      _stopping = false;
      _turnErrorShown = true;
      _pendingToolError = null;
      _entries.add(
        _ChatEntry(kind: 'error', text: event['message']?.toString()),
      );
    }
  }

  Future<void> _loadModelState(String sessionId) async {
    try {
      final models = await widget.api.listModels();
      final selection = await widget.api.getAuthoringChatModel(
        widget.taskId,
        sessionId,
      );
      if (!mounted) return;
      setState(() {
        _models = models;
        _modelSelection = selection;
      });
    } catch (_) {
      // Model selection is optional; keep the default.
    }
  }

  void _applyFileAccess(Object? raw) {
    if (raw is! Map) {
      _fileAccessMode = 'off';
      _fileAccessRoots = const [];
      return;
    }
    final mode = raw['mode']?.toString();
    if (mode == 'all') {
      _fileAccessMode = 'all';
      _fileAccessRoots = const [];
      return;
    }
    if (mode == 'scoped') {
      final roots = raw['roots'];
      _fileAccessMode = 'scoped';
      _fileAccessRoots = roots is List
          ? roots.whereType<String>().toList(growable: false)
          : const [];
      return;
    }
    _fileAccessMode = 'off';
    _fileAccessRoots = const [];
  }

  Future<void> _loadFileAccessState(String sessionId) async {
    try {
      final access = await widget.api.getAuthoringChatFileAccess(
        widget.taskId,
        sessionId,
      );
      if (!mounted || _sessionId != sessionId) return;
      setState(() => _applyFileAccess(access));
    } catch (_) {
      // File access defaults to off when unavailable.
    }
  }

  String get _fileAccessShortLabel {
    switch (_fileAccessMode) {
      case 'all':
        return '全盘';
      case 'scoped':
        return '${_fileAccessRoots.length} 目录';
      default:
        return '关闭';
    }
  }

  String get _fileAccessTooltip {
    if (_fileAccessMode == 'all') {
      return '本地文件读取权限：整台电脑（仅只读）';
    }
    if (_fileAccessMode == 'scoped' && _fileAccessRoots.isNotEmpty) {
      return '本地文件读取权限：仅允许以下文件夹（只读）\n'
          '${_fileAccessRoots.join('\n')}';
    }
    return '本地文件读取权限：关闭（AI 不能读取本地文件）';
  }

  Future<void> _pickFileAccess() async {
    final sessionId = _sessionId;
    if (sessionId == null || _starting) return;
    final updated = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (dialogContext) => _FileAccessDialog(
        initialMode: _fileAccessMode,
        initialRoots: _fileAccessRoots,
        browseDirectories: (path) => widget.api
            .listAuthoringLocalDirectories(widget.taskId, path: path),
        onSave: (mode, roots) => widget.api.setAuthoringChatFileAccess(
          widget.taskId,
          sessionId,
          mode: mode,
          roots: roots,
        ),
      ),
    );
    if (updated == null || !mounted) return;
    setState(() => _applyFileAccess(updated));
  }

  ModelOptionModel? get _currentModel {
    final selection = _modelSelection;
    if (selection == null) return null;
    final provider = selection['provider']?.toString();
    final id = selection['model']?.toString();
    for (final model in _models) {
      if (model.provider == provider && model.id == id) return model;
    }
    return null;
  }

  String _reasoningLabel() {
    final effort = _modelSelection?['reasoningEffort']?.toString();
    if (effort == null || effort.isEmpty) return '';
    for (final option in _currentModel?.reasoningEfforts ?? const []) {
      if (option.id == effort) return ' · ${option.name}';
    }
    return ' · $effort';
  }

  Future<void> _pickChatModel() async {
    final selection = _modelSelection;
    final sessionId = _sessionId;
    if (sessionId == null) return;
    final provider = selection?['provider']?.toString();
    final modelId = selection?['model']?.toString();
    final reasoning = selection?['reasoningEffort']?.toString();
    final models = _models.isNotEmpty ? _models : await widget.api.listModels();
    if (!mounted) return;
    final chosen = await showDialog<ModelOptionModel>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('选择模型'),
        content: SizedBox(
          width: 520,
          height: 420,
          child: ListView(
            children: [
              for (final model in models)
                ListTile(
                  dense: true,
                  selected: model.provider == provider && model.id == modelId,
                  title: Text(model.name, style: const TextStyle(fontSize: 12)),
                  subtitle: Text(
                    '${model.provider}/${model.id}'
                    '${model.supportsImages ? ' · 支持图片' : ''}',
                    style: const TextStyle(fontSize: 10),
                  ),
                  onTap: () => Navigator.pop(context, model),
                ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
        ],
      ),
    );
    if (chosen == null || !mounted) return;
    String? effort;
    if (chosen.reasoningEfforts.isNotEmpty) {
      effort = await showDialog<String>(
        context: context,
        builder: (context) => SimpleDialog(
          title: const Text('推理等级'),
          children: [
            for (final option in chosen.reasoningEfforts)
              SimpleDialogOption(
                onPressed: () => Navigator.pop(context, option.id),
                child: Text(option.name, style: const TextStyle(fontSize: 12)),
              ),
          ],
        ),
      );
      effort ??= reasoning;
    }
    try {
      final updated = await widget.api.selectAuthoringChatModel(
        widget.taskId,
        sessionId,
        provider: chosen.provider,
        model: chosen.id,
        reasoningEffort: effort,
      );
      if (!mounted) return;
      setState(() {
        _models = models;
        _modelSelection = updated;
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = _errorMessage(error));
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  void _onPaste(web.Event event) {
    unawaited(_handlePaste(event as web.ClipboardEvent));
  }

  Future<void> _handlePaste(web.ClipboardEvent event) async {
    if (!mounted || !_inputFocus.hasFocus) return;
    final files = event.clipboardData?.files;
    if (files == null || files.length == 0) return;
    var handled = false;
    for (var index = 0; index < files.length; index++) {
      final file = files.item(index);
      if (file == null) continue;
      final mediaType = file.type;
      final isImage = mediaType.startsWith('image/');
      if (isImage && !(_currentModel?.supportsImages ?? false)) {
        handled = true;
        _showImageUnsupported();
        continue;
      }
      if (_attachments.length >= 5) break;
      try {
        final buffer = await file.arrayBuffer().toDart;
        final bytes = buffer.toDart.asUint8List();
        if (bytes.length > 2 * 1024 * 1024) {
          _showAttachmentError('${file.name} 超过 2MB 限制');
          continue;
        }
        if (!mounted) return;
        setState(() {
          _attachments.add(
            _PendingAttachment(
              name: file.name.isEmpty ? 'pasted-file' : file.name,
              bytes: bytes,
              mediaType: isImage
                  ? mediaType
                  : _mediaTypeFor(file.name.isEmpty ? 'pasted.txt' : file.name),
            ),
          );
        });
        handled = true;
      } catch (_) {
        _showAttachmentError('读取剪贴板文件失败');
      }
    }
    if (handled) event.preventDefault();
  }

  void _showImageUnsupported() {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        const SnackBar(
          content: Text('当前模型不支持图片理解，请切换到支持图片的模型后再粘贴。'),
          duration: Duration(seconds: 3),
        ),
      );
  }

  void _showAttachmentError(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(content: Text(message), duration: const Duration(seconds: 3)),
      );
  }

  Future<void> _pickAttachments() async {
    final result = await FilePicker.platform.pickFiles(
      allowMultiple: true,
      withData: true,
      type: FileType.custom,
      allowedExtensions: const [
        'txt',
        'md',
        'markdown',
        'json',
        'csv',
        'tsv',
        'log',
        'yaml',
        'yml',
        'xml',
        'html',
        'htm',
        'sql',
        'js',
        'ts',
        'dart',
        'py',
        'java',
        'c',
        'cpp',
        'h',
        'css',
        'ini',
        'toml',
        'sh',
        'ps1',
      ],
    );
    if (result == null || !mounted) return;
    setState(() {
      for (final file in result.files) {
        final bytes = file.bytes;
        if (bytes == null) continue;
        if (_attachments.length >= 5) break;
        _attachments.add(
          _PendingAttachment(
            name: file.name,
            bytes: bytes,
            mediaType: _mediaTypeFor(file.name),
          ),
        );
      }
    });
  }

  String _mediaTypeFor(String name) {
    final lower = name.toLowerCase();
    if (lower.endsWith('.json')) return 'application/json';
    if (lower.endsWith('.csv')) return 'text/csv';
    if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
      return 'text/markdown';
    }
    return 'text/plain';
  }

  Future<void> _send() async {
    final sessionId = _sessionId;
    final rawText = _input.text.trim();
    final pending = [..._attachments];
    if (sessionId == null || (rawText.isEmpty && pending.isEmpty) || _sending) {
      return;
    }
    final text = rawText.isEmpty ? '请查看附件。' : rawText;
    _input.clear();
    setState(() {
      _attachments.clear();
      _sending = true;
      _stopping = false;
      _thinking = true;
      _stageLabel = '理解需求';
      _statusText = 'AI 正在处理…';
      _error = null;
    });
    try {
      await widget.api.sendAuthoringChat(
        widget.taskId,
        sessionId,
        text,
        attachments: [
          for (final attachment in pending)
            {
              'name': attachment.name,
              'mediaType': attachment.mediaType,
              'data': base64Encode(attachment.bytes),
            },
        ],
        context: {
          'taskName': widget.taskName,
          if (widget.taskTitle != null) 'taskTitle': widget.taskTitle,
          'workflowId': widget.workflowId,
          'workflowName': widget.workflowName,
          if (widget.selectedNodeId != null)
            'selectedNodeId': widget.selectedNodeId,
          if (widget.selectedNodeName != null)
            'selectedNodeName': widget.selectedNodeName,
          if (widget.selectedNodeType != null)
            'selectedNodeType': widget.selectedNodeType,
          'autoApply': _autoApply,
        },
      );
      _clearDraft();
      unawaited(_poll());
    } on ApiException catch (error) {
      if (mounted) {
        if (rawText.isNotEmpty) _input.text = rawText;
        setState(() {
          _error = _errorMessage(error);
          _attachments.insertAll(0, pending);
        });
      }
    } catch (error) {
      if (mounted) {
        if (rawText.isNotEmpty) _input.text = rawText;
        setState(() {
          _error = error.toString();
          _thinking = false;
          _attachments.insertAll(0, pending);
        });
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _stop() async {
    final sessionId = _sessionId;
    if (sessionId == null || _stopping) return;
    setState(() => _stopping = true);
    try {
      await widget.api.stopAuthoringChat(widget.taskId, sessionId);
      if (!mounted) return;
      setState(() {
        _stopping = false;
        _thinking = false;
        _pendingAutoPlan = null;
        _pendingToolError = null;
        _stageLabel = '理解需求';
        _statusText = 'AI 正在规划…';
      });
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _stopping = false;
        _error = _errorMessage(error);
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _stopping = false;
        _error = error.toString();
      });
    }
  }

  Future<void> _applyPlan(Map<String, dynamic> plan) async {
    final planId = plan['planId'];
    final expectedRevision = plan['expectedRevision'];
    final planWorkflowId = plan['workflowId']?.toString();
    if (planId is! String || expectedRevision is! int || _thinking) return;
    if ((planWorkflowId != null && planWorkflowId != widget.workflowId) ||
        expectedRevision != widget.currentRevision) {
      setState(() {
        _pendingAutoPlan = null;
        _thinking = false;
        _latestPlan = null;
        if (_stalePlanIds.add(planId)) {
          _entries.add(
            _ChatEntry(kind: 'system', text: '流程已更新，原计划已过期，未自动应用；请重新生成计划。'),
          );
        }
      });
      _scrollToEnd();
      return;
    }
    setState(() => _thinking = true);
    try {
      final result = await widget.api.applyAuthoring(
        widget.taskId,
        planId: planId,
        expectedRevision: expectedRevision,
      );
      if (!mounted) return;
      widget.onApplied?.call(
        result.revision,
        result.focusNodeIds.isNotEmpty ? result.focusNodeIds.first : null,
        result.focusConnectionId,
      );
      setState(() {
        _latestPlan = null;
        _pendingAutoPlan = null;
        _appliedPlanIds.add(planId);
        _stalePlanIds.remove(planId);
        _entries.add(
          _ChatEntry(
            kind: 'system',
            text: '已应用计划，流程 revision = ${result.revision}',
            revision: result.revision,
          ),
        );
        _thinking = false;
      });
      _scrollToEnd();
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _pendingAutoPlan = null;
          if (error.code == 'revision-conflict') {
            if (_stalePlanIds.add(planId)) {
              _entries.add(
                _ChatEntry(kind: 'system', text: '流程已更新，原计划已过期，未应用；请重新生成计划。'),
              );
            }
          } else {
            _error = _errorMessage(error);
          }
          _thinking = false;
        });
        _scrollToEnd();
      }
    }
  }

  void _applyLatest() {
    final plan = _latestPlan;
    if (plan == null || _thinking) return;
    unawaited(_applyPlan(plan));
  }

  Future<void> _undo() async {
    setState(() => _thinking = true);
    try {
      final result = await widget.api.undoAuthoring(
        widget.taskId,
        workflowId: widget.workflowId,
      );
      if (!mounted) return;
      widget.onApplied?.call(result.revision, null, null);
      setState(() {
        _entries.add(
          _ChatEntry(
            kind: 'system',
            text: '已撤销上一轮，流程 revision = ${result.revision}',
            revision: result.revision,
          ),
        );
        _thinking = false;
      });
      _scrollToEnd();
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _error = _errorMessage(error);
          _thinking = false;
        });
      }
    }
  }

  void _scrollToEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scroll.hasClients) return;
      _scroll.animateTo(
        _scroll.position.maxScrollExtent,
        duration: const Duration(milliseconds: 180),
        curve: Curves.easeOut,
      );
    });
  }

  String _errorMessage(ApiException error) {
    return switch (error.code) {
      'authoring-chat-not-configured' =>
        '当前服务没有启用 Harness authoring chat 桥。请通过 Harness adapter '
            '的 editor API 打开编辑器。',
      'authoring-not-configured' =>
        '当前 DataMarten 服务没有注入 LLM runtime。请通过 Harness adapter '
            '的 editor API 使用 AI 编排。',
      'revision-conflict' => '流程在生成计划后已被修改，请重新生成计划。',
      'authoring-conflict' => '流程在生成计划后已被修改，请重新生成计划。',
      'authoring-plan-applied' => '该计划已经应用，无需重复应用。',
      'authoring-no-round' => '当前没有可撤销的 AI 操作轮次。',
      _ => error.message,
    };
  }

  @override
  Widget build(BuildContext context) {
    return CallbackShortcuts(
      bindings: <ShortcutActivator, VoidCallback>{
        const SingleActivator(LogicalKeyboardKey.enter, control: true):
            _applyLatest,
        const SingleActivator(LogicalKeyboardKey.enter, meta: true):
            _applyLatest,
      },
      child: Focus(
        autofocus: true,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildHeader(),
            const Divider(height: 1),
            Expanded(
              child: _starting
                  ? const Center(
                      child: SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                    )
                  : ListView(
                      controller: _scroll,
                      padding: const EdgeInsets.all(10),
                      children: [
                        if (_entries.isEmpty)
                          const Padding(
                            padding: EdgeInsets.symmetric(vertical: 24),
                            child: Text(
                              '描述你想怎么改流程。\n'
                              'AI 会先给出计划和 diff，确认后再应用。',
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontSize: 11,
                                color: Colors.white38,
                                height: 1.5,
                              ),
                            ),
                          ),
                        for (final entry in _entries) _buildEntry(entry),
                        if (_thinking)
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 8),
                            child: Row(
                              children: [
                                const SizedBox(
                                  width: 12,
                                  height: 12,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    _statusText,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      fontSize: 10,
                                      color: Colors.white38,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                      ],
                    ),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(10, 0, 10, 6),
                child: Text(
                  _error!,
                  style: const TextStyle(
                    fontSize: 10,
                    color: Color(0xFFF85149),
                  ),
                ),
              ),
            _buildTokenUsage(),
            _buildComposer(),
          ],
        ),
      ),
    );
  }

  String _formatTokenCount(int value) {
    if (value >= 1000000) {
      return '${(value / 1000000).toStringAsFixed(2)}M';
    }
    if (value >= 1000) {
      return '${(value / 1000).toStringAsFixed(1)}k';
    }
    return '$value';
  }

  Widget _buildTokenUsage() {
    final inputTotal = _tokenInput + _tokenCacheRead + _tokenCacheWrite;
    final total = inputTotal + _tokenOutput;
    if (total <= 0) return const SizedBox.shrink();
    return Tooltip(
      message:
          '本次对话 Token 消耗（含规划）\n'
          '输入：$inputTotal（未缓存 $_tokenInput，缓存读取 $_tokenCacheRead，缓存写入 $_tokenCacheWrite）\n'
          '输出：$_tokenOutput\n'
          '其中规划：输入 $_tokenPlannerInput，输出 $_tokenPlannerOutput\n'
          '合计：$total',
      child: Padding(
        padding: const EdgeInsets.fromLTRB(10, 0, 10, 4),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            const Icon(Icons.toll_outlined, size: 11, color: Colors.white38),
            const SizedBox(width: 4),
            Text(
              '↑ ${_formatTokenCount(inputTotal)}  ↓ ${_formatTokenCount(_tokenOutput)}',
              style: const TextStyle(
                fontSize: 9,
                color: Colors.white38,
                fontFamily: 'monospace',
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildHeader() {
    return Container(
      height: 42,
      padding: const EdgeInsets.only(left: 10, right: 2),
      color: const Color(0xFF151B23),
      child: Row(
        children: [
          const Icon(Icons.auto_awesome, size: 16, color: Color(0xFFB388FF)),
          const SizedBox(width: 7),
          const Text(
            'AI 编排',
            style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              widget.workflowName,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 10, color: Colors.white38),
            ),
          ),
          IconButton(
            tooltip: '新建会话',
            onPressed: _starting ? null : _newSession,
            icon: const Icon(Icons.add_comment_outlined, size: 16),
            visualDensity: VisualDensity.compact,
          ),
          Tooltip(
            message: _autoApply ? 'Auto 已开启：计划自动应用' : 'Auto 已关闭：手动应用计划',
            child: TextButton.icon(
              onPressed: () {
                setState(() {
                  _autoApply = !_autoApply;
                  if (!_autoApply) _pendingAutoPlan = null;
                });
              },
              style: TextButton.styleFrom(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                minimumSize: Size.zero,
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              icon: Icon(
                Icons.bolt,
                size: 14,
                color: _autoApply ? const Color(0xFF3FB950) : Colors.white38,
              ),
              label: Text(
                'Auto',
                style: TextStyle(
                  fontSize: 10,
                  color: _autoApply ? const Color(0xFF3FB950) : Colors.white38,
                ),
              ),
            ),
          ),
          IconButton(
            tooltip: '撤销最近一轮',
            onPressed: _thinking ? null : _undo,
            icon: const Icon(Icons.undo, size: 16),
            visualDensity: VisualDensity.compact,
          ),
          IconButton(
            tooltip: '关闭面板（会话保留）',
            onPressed: widget.onClose,
            icon: const Icon(Icons.close, size: 16),
            visualDensity: VisualDensity.compact,
          ),
        ],
      ),
    );
  }

  Widget _buildEntry(_ChatEntry entry) {
    if (entry.kind == 'plan') return _buildPlanCard(entry);
    if (entry.kind == 'error') {
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Text(
          entry.text ?? 'AI 编排失败',
          style: const TextStyle(fontSize: 10, color: Color(0xFFF85149)),
        ),
      );
    }
    if (entry.kind == 'system') {
      final text = entry.text ?? '';
      final lines = text.split(RegExp(r'\r?\n'));
      final hasMoreLines =
          lines.length > 1 &&
          lines.skip(1).any((line) => line.trim().isNotEmpty);
      final expandable = hasMoreLines || text.length > 80;
      final collapsedText = !entry.expanded && hasMoreLines
          ? '${lines.first.trim()} …'
          : text;
      final content = Text(
        collapsedText,
        maxLines: entry.expanded ? null : 1,
        overflow: entry.expanded ? TextOverflow.visible : TextOverflow.ellipsis,
        style: const TextStyle(
          fontSize: 10,
          height: 1.4,
          color: Color(0xFF3FB950),
        ),
      );
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Padding(
              padding: EdgeInsets.only(top: 1),
              child: Icon(
                Icons.check_circle_outline,
                size: 12,
                color: Color(0xFF3FB950),
              ),
            ),
            const SizedBox(width: 5),
            Expanded(
              child: expandable
                  ? InkWell(
                      onTap: () =>
                          setState(() => entry.expanded = !entry.expanded),
                      borderRadius: BorderRadius.circular(3),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(child: content),
                          const SizedBox(width: 4),
                          Padding(
                            padding: const EdgeInsets.only(top: 1),
                            child: Icon(
                              entry.expanded
                                  ? Icons.expand_less
                                  : Icons.expand_more,
                              size: 14,
                              color: const Color(0xFF3FB950),
                            ),
                          ),
                        ],
                      ),
                    )
                  : content,
            ),
          ],
        ),
      );
    }
    final user = entry.role == 'user';
    return LayoutBuilder(
      builder: (context, constraints) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Align(
          alignment: user ? Alignment.centerRight : Alignment.centerLeft,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: user
                ? CrossAxisAlignment.end
                : CrossAxisAlignment.start,
            children: [
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 7,
                ),
                width: user ? constraints.maxWidth * 0.9 : double.infinity,
                decoration: BoxDecoration(
                  color: user
                      ? const Color(0x333B82F6)
                      : const Color(0xFF1A222C),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(
                    color: user ? const Color(0x553B82F6) : Colors.white10,
                  ),
                ),
                child: user
                    ? NodeMentionText(
                        text: entry.text ?? '',
                        style: const TextStyle(
                          fontSize: 11,
                          height: 1.45,
                          color: Colors.white,
                        ),
                      )
                    : _buildAssistantContent(entry),
              ),
              const SizedBox(height: 3),
              Tooltip(
                message: '复制',
                child: InkWell(
                  onTap: () => _copyMessage(entry.text ?? ''),
                  borderRadius: BorderRadius.circular(4),
                  child: const Padding(
                    padding: EdgeInsets.symmetric(horizontal: 2, vertical: 2),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.copy_rounded,
                          size: 12,
                          color: Colors.white54,
                        ),
                        SizedBox(width: 3),
                        Text(
                          '复制',
                          style: TextStyle(fontSize: 9, color: Colors.white54),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildAssistantContent(_ChatEntry entry) {
    return AuthoringMarkdown(text: entry.text ?? '');
  }

  Future<void> _copyMessage(String text) async {
    // Keep the synchronous DOM copy inside the click gesture; awaiting the
    // Clipboard API first consumes the user activation in some iframes.
    var copied = _copyViaDom(text);
    if (!copied) {
      try {
        await web.window.navigator.clipboard.writeText(text).toDart;
        copied = true;
      } catch (_) {
        try {
          await Clipboard.setData(ClipboardData(text: text));
          copied = true;
        } catch (_) {
          copied = false;
        }
      }
    }
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(copied ? '已复制' : '复制失败，请检查浏览器权限'),
        duration: const Duration(milliseconds: 1200),
      ),
    );
  }

  bool _copyViaDom(String text) {
    final body = web.document.body;
    if (body == null) return false;
    final element = web.document.createElement('textarea');
    if (element is! web.HTMLTextAreaElement) return false;
    element.value = text;
    element.style.position = 'fixed';
    element.style.top = '0';
    element.style.left = '0';
    element.style.width = '1px';
    element.style.height = '1px';
    element.style.opacity = '0';
    element.style.zIndex = '-1';
    body.append(element);
    try {
      element.focus();
      element.select();
      element.setSelectionRange(0, text.length);
      return _execCommand('copy');
    } finally {
      element.remove();
    }
  }

  Widget _buildPlanCard(_ChatEntry entry) {
    final plan = entry.plan!;
    final steps = plan['steps'];
    final stepList = steps is List ? steps : const [];
    final connections = plan['connections'];
    final connectionList = connections is List ? connections : const [];
    final summary = plan['summary']?.toString() ?? '';
    final diff = plan['previewDiffText']?.toString() ?? '';
    final expected = plan['expectedRevision'];
    final planId = plan['planId']?.toString() ?? '';
    final planWorkflowId = plan['workflowId']?.toString();
    final otherWorkflow =
        planWorkflowId != null && planWorkflowId != widget.workflowId;
    final applied = _appliedPlanIds.contains(planId);
    final stale =
        !applied &&
        (otherWorkflow ||
            (expected is int && expected != widget.currentRevision) ||
            _stalePlanIds.contains(planId));
    final commandCount = plan['commandCount'];
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: const Color(0xFF0F141B),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0x553FB950)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(
                Icons.account_tree_outlined,
                size: 14,
                color: Color(0xFF3FB950),
              ),
              const SizedBox(width: 6),
              const Expanded(
                child: Text(
                  '计划预览',
                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
                ),
              ),
              Text(
                '${stepList.length} 步 · ${commandCount ?? '?'} 命令 · '
                'r$expected',
                style: const TextStyle(fontSize: 9, color: Colors.white38),
              ),
              InkWell(
                onTap: () => setState(() => entry.expanded = !entry.expanded),
                borderRadius: BorderRadius.circular(4),
                child: Icon(
                  entry.expanded
                      ? Icons.keyboard_arrow_up
                      : Icons.keyboard_arrow_down,
                  size: 15,
                  color: Colors.white54,
                ),
              ),
            ],
          ),
          if (entry.expanded && summary.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              summary,
              style: const TextStyle(
                fontSize: 10,
                height: 1.4,
                color: Colors.white54,
              ),
            ),
          ],
          if (entry.expanded)
            for (var index = 0; index < stepList.length; index += 1)
              MouseRegion(
                cursor: SystemMouseCursors.click,
                onEnter: (_) => _highlightStep(stepList[index]),
                onExit: (_) => widget.onHighlight?.call(const [], const []),
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => _selectStep(stepList[index]),
                  child: Padding(
                    padding: const EdgeInsets.only(top: 5),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${index + 1}. ${_stepTitle(stepList[index])}',
                          style: const TextStyle(
                            fontSize: 10,
                            color: Colors.white70,
                          ),
                        ),
                        for (final detail in _stepDetails(stepList[index]))
                          Padding(
                            padding: const EdgeInsets.only(top: 2, left: 12),
                            child: Text(
                              detail,
                              style: const TextStyle(
                                fontSize: 9,
                                color: Color(0xFF8FA3BF),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
          if (entry.expanded)
            for (final connection in connectionList)
              MouseRegion(
                cursor: SystemMouseCursors.click,
                onEnter: (_) => _highlightConnection(connection),
                onExit: (_) => widget.onHighlight?.call(const [], const []),
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => _selectConnection(connection),
                  child: Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      _connectionTitle(connection),
                      style: const TextStyle(
                        fontSize: 10,
                        color: Color(0xFF8FA3BF),
                      ),
                    ),
                  ),
                ),
              ),
          if (entry.expanded &&
              (stepList.isNotEmpty || connectionList.isNotEmpty))
            const Padding(
              padding: EdgeInsets.only(top: 6),
              child: Text(
                '悬停高亮 · 点击在画布中定位',
                style: TextStyle(fontSize: 9, color: Colors.white38),
              ),
            ),
          if (entry.expanded && diff.isNotEmpty) ...[
            const SizedBox(height: 8),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(
                color: const Color(0xFF0B0F14),
                borderRadius: BorderRadius.circular(5),
                border: Border.all(color: Colors.white10),
              ),
              child: Text(
                diff,
                style: const TextStyle(
                  fontSize: 9,
                  height: 1.35,
                  fontFamily: 'monospace',
                  color: Colors.white54,
                ),
              ),
            ),
          ],
          if (entry.expanded) ...[
            const SizedBox(height: 8),
            Row(
              children: [
                FilledButton.icon(
                  onPressed: applied || stale || _thinking
                      ? null
                      : () => _applyPlan(plan),
                  icon: Icon(
                    applied
                        ? Icons.check
                        : stale
                        ? Icons.block
                        : Icons.play_arrow,
                    size: 14,
                  ),
                  label: Text(
                    applied
                        ? '已应用'
                        : otherWorkflow
                        ? '其他流程计划'
                        : stale
                        ? '计划已过期'
                        : _thinking
                        ? '等待 AI 完成…'
                        : '应用计划',
                  ),
                  style: FilledButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    textStyle: const TextStyle(fontSize: 11),
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  otherWorkflow
                      ? '该计划属于其他流程，请切换到对应流程查看'
                      : stale
                      ? '流程已更新，请重新生成计划'
                      : '此阶段尚未写入流程',
                  style: const TextStyle(fontSize: 9, color: Colors.white38),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  String _connectionTitle(Object? edit) {
    if (edit is! Map) return '连接: $edit';
    final action = edit['action']?.toString() ?? 'connect';
    if (action == 'disconnect') {
      final id = edit['connectionId']?.toString();
      if (id != null && id.isNotEmpty) return '断开连接 · $id';
      return '断开连接 · ${edit['sourceNodeId']} → ${edit['targetNodeId']}';
    }
    return '连接 · ${edit['sourceNodeId']} → ${edit['targetNodeId']}';
  }

  List<String> _stepNodeIds(Object? step) {
    if (step is! Map) return const [];
    final nodeId = step['nodeId']?.toString();
    return nodeId == null || nodeId.isEmpty ? const [] : [nodeId];
  }

  void _highlightStep(Object? step) {
    widget.onHighlight?.call(_stepNodeIds(step), const []);
  }

  void _selectStep(Object? step) {
    widget.onSelectTargets?.call(_stepNodeIds(step), const []);
  }

  List<String> _connectionNodeIds(Object? edit) {
    if (edit is! Map) return const [];
    final ids = <String>[];
    for (final key in ['sourceNodeId', 'targetNodeId']) {
      final value = edit[key]?.toString();
      if (value != null && value.isNotEmpty && !ids.contains(value)) {
        ids.add(value);
      }
    }
    return ids;
  }

  List<String> _connectionIds(Object? edit) {
    if (edit is! Map) return const [];
    final id = edit['connectionId']?.toString();
    return id == null || id.isEmpty ? const [] : [id];
  }

  void _highlightConnection(Object? edit) {
    widget.onHighlight?.call(_connectionNodeIds(edit), _connectionIds(edit));
  }

  void _selectConnection(Object? edit) {
    widget.onSelectTargets?.call(
      _connectionNodeIds(edit),
      _connectionIds(edit),
    );
  }

  String _stepTitle(Object? step) {
    if (step is Map) {
      final title = step['title']?.toString() ?? '';
      final typeKey = step['typeKey']?.toString() ?? '';
      final action = step['action']?.toString() ?? 'add';
      final prefix = switch (action) {
        'update' => '[修改] ',
        'delete' => '[删除] ',
        _ => '',
      };
      final label = title.isEmpty ? typeKey : '$title · $typeKey';
      return '$prefix$label';
    }
    return step.toString();
  }

  List<String> _stepDetails(Object? step) {
    if (step is! Map) return const [];
    final details = <String>[];
    final action = step['action']?.toString() ?? 'add';
    final nodeId = step['nodeId']?.toString();
    if (nodeId != null && nodeId.isNotEmpty) {
      details.add('节点 $nodeId');
    }
    final nodeName = step['nodeName']?.toString();
    if (nodeName != null && nodeName.isNotEmpty) {
      details.add('名称 → $nodeName');
    }
    if (step.containsKey('nodeDescription')) {
      final description = step['nodeDescription'];
      details.add(
        description == null || description.toString().isEmpty
            ? '描述 → 清空'
            : '描述 → $description',
      );
    }
    final properties = step['properties'];
    if (properties is Map && properties.isNotEmpty) {
      details.add('属性 → ${properties.keys.join(', ')}');
    }
    final errorAction = step['errorAction']?.toString();
    if (errorAction != null && errorAction.isNotEmpty) {
      details.add('失败策略 → $errorAction');
    }
    final resumeAction = step['resumeAction']?.toString();
    if (resumeAction != null && resumeAction.isNotEmpty) {
      details.add('恢复策略 → $resumeAction');
    }
    if (action == 'delete') {
      details.add('该节点及其连接将被移除');
    }
    return details;
  }

  Widget _buildMentionMenu(
    List<WorkflowSummary> workflows,
    List<NodeReadModel> nodes, {
    required bool includeWorkflows,
  }) {
    final total = workflows.length + nodes.length;
    final List<Widget> items = <Widget>[];
    void addSectionHeader({
      required String label,
      required int count,
      required IconData icon,
      required bool expanded,
      required VoidCallback onToggle,
    }) {
      items.add(
        InkWell(
          onTap: onToggle,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(6, 5, 8, 3),
            child: Row(
              children: [
                Icon(
                  expanded ? Icons.expand_more : Icons.chevron_right,
                  size: 14,
                  color: Colors.white38,
                ),
                const SizedBox(width: 2),
                Icon(icon, size: 11, color: Colors.white38),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    label,
                    style: const TextStyle(fontSize: 9, color: Colors.white38),
                  ),
                ),
                Text(
                  '$count',
                  style: const TextStyle(fontSize: 9, color: Colors.white38),
                ),
              ],
            ),
          ),
        ),
      );
    }

    if (workflows.isNotEmpty) {
      addSectionHeader(
        label: '流程',
        count: workflows.length,
        icon: Icons.account_tree_outlined,
        expanded: _mentionWorkflowsExpanded,
        onToggle: () => setState(
          () => _mentionWorkflowsExpanded = !_mentionWorkflowsExpanded,
        ),
      );
      if (_mentionWorkflowsExpanded) {
        for (final workflow in workflows) {
          final label = workflowMentionLabel(workflow);
          final description = workflow.description?.trim() ?? '';
          final isCurrent = workflow.id == widget.workflowId;
          items.add(
            InkWell(
              onTap: () => _insertWorkflowMention(workflow),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                child: Row(
                  children: [
                    Icon(
                      Icons.account_tree_outlined,
                      size: 14,
                      color: isCurrent
                          ? const Color(0xFF3FB950)
                          : const Color(0xFF79B8FF),
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Flexible(
                                child: Text(
                                  label,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 11,
                                    color: Colors.white70,
                                  ),
                                ),
                              ),
                              if (isCurrent) ...[
                                const SizedBox(width: 5),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 4,
                                    vertical: 1,
                                  ),
                                  decoration: BoxDecoration(
                                    color: const Color(0x223FB950),
                                    borderRadius: BorderRadius.circular(3),
                                    border: Border.all(
                                      color: const Color(0x553FB950),
                                    ),
                                  ),
                                  child: const Text(
                                    '当前',
                                    style: TextStyle(
                                      fontSize: 8,
                                      color: Color(0xFF3FB950),
                                    ),
                                  ),
                                ),
                              ],
                            ],
                          ),
                          const SizedBox(height: 1),
                          Text(
                            description.isEmpty
                                ? workflow.id
                                : '${workflow.id} · $description',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 9,
                              fontFamily: 'monospace',
                              color: Colors.white38,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        }
      }
    }
    if (nodes.isNotEmpty) {
      addSectionHeader(
        label: '节点',
        count: nodes.length,
        icon: Icons.data_object,
        expanded: _mentionNodesExpanded,
        onToggle: () =>
            setState(() => _mentionNodesExpanded = !_mentionNodesExpanded),
      );
      if (_mentionNodesExpanded) {
        for (final node in nodes) {
          final label = nodeMentionLabel(node);
          final selected = node.id == widget.selectedNodeId;
          items.add(
            InkWell(
              onTap: () => _insertNodeMention(node),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                child: Row(
                  children: [
                    Icon(
                      Icons.account_tree_outlined,
                      size: 14,
                      color: selected
                          ? const Color(0xFF79B8FF)
                          : Colors.white38,
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 11,
                              color: selected
                                  ? const Color(0xFF9DB7D9)
                                  : Colors.white70,
                            ),
                          ),
                          const SizedBox(height: 1),
                          Text(
                            '${nodeMentionPath(node)} · ${node.typeKey}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 9,
                              fontFamily: 'monospace',
                              color: Colors.white38,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        }
      }
    }
    return Container(
      decoration: BoxDecoration(
        color: const Color(0xFF0B1016),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFF2B3442)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(8, 6, 8, 4),
            child: Row(
              children: [
                const Icon(
                  Icons.alternate_email,
                  size: 12,
                  color: Colors.white38,
                ),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    total == 0
                        ? includeWorkflows
                              ? '没有匹配的流程或节点'
                              : '没有匹配的节点'
                        : includeWorkflows
                        ? '选择流程或节点插入引用'
                        : '选择当前流程节点插入引用',
                    style: const TextStyle(fontSize: 10, color: Colors.white54),
                  ),
                ),
                if (total > 0)
                  Text(
                    '$total',
                    style: const TextStyle(fontSize: 9, color: Colors.white38),
                  ),
              ],
            ),
          ),
          if (total > 0)
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 240),
              child: ListView(
                shrinkWrap: true,
                padding: const EdgeInsets.only(bottom: 4),
                children: items,
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildComposer() {
    final modelLabel = _modelSelection == null
        ? '默认模型'
        : '${_modelSelection!['model']}${_reasoningLabel()}';
    final workflowMentionSource = widget.workflows;
    final showMentionMenu =
        _mention != null &&
        (widget.nodes.isNotEmpty || workflowMentionSource.isNotEmpty) &&
        !_starting &&
        !_sending;
    return Container(
      padding: const EdgeInsets.fromLTRB(8, 8, 8, 10),
      child: Container(
        padding: const EdgeInsets.fromLTRB(10, 8, 8, 6),
        decoration: BoxDecoration(
          color: const Color(0xFF111820),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: const Color(0xFF6E4438)),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_attachments.isNotEmpty) ...[
              Wrap(
                spacing: 6,
                runSpacing: 4,
                children: [
                  for (var index = 0; index < _attachments.length; index++)
                    InputChip(
                      visualDensity: VisualDensity.compact,
                      avatar: const Icon(Icons.description_outlined, size: 14),
                      label: Text(
                        _attachments[index].name,
                        style: const TextStyle(fontSize: 10),
                      ),
                      onDeleted: _sending
                          ? null
                          : () => setState(() => _attachments.removeAt(index)),
                    ),
                ],
              ),
              const SizedBox(height: 4),
            ],
            if (showMentionMenu) ...[
              _buildMentionMenu(
                _workflowMentionMatches,
                _mentionMatches,
                includeWorkflows: _mentionIncludesWorkflows,
              ),
              const SizedBox(height: 6),
            ],
            TextField(
              controller: _input,
              focusNode: _inputFocus,
              minLines: 1,
              maxLines: 4,
              enabled: !_starting,
              textInputAction: TextInputAction.send,
              style: const TextStyle(fontSize: 12),
              decoration: const InputDecoration(
                hintText: '描述要修改的流程（输入 @ 引用节点或流程，\$ 引用节点）',
                hintStyle: TextStyle(fontSize: 11, color: Colors.white38),
                isDense: true,
                border: InputBorder.none,
                contentPadding: EdgeInsets.symmetric(
                  horizontal: 2,
                  vertical: 6,
                ),
              ),
              onSubmitted: (_) => _handleSubmit(),
            ),
            const SizedBox(height: 4),
            Row(
              children: [
                IconButton(
                  tooltip: '添加文件',
                  visualDensity: VisualDensity.compact,
                  onPressed: _sending || _starting ? null : _pickAttachments,
                  icon: const Icon(Icons.add, size: 18),
                ),
                Tooltip(
                  message: _fileAccessTooltip,
                  child: InkWell(
                    onTap: _starting || _sessionId == null
                        ? null
                        : _pickFileAccess,
                    borderRadius: BorderRadius.circular(12),
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 4,
                      ),
                      decoration: BoxDecoration(
                        color: _fileAccessMode == 'off'
                            ? Colors.white10
                            : const Color(0x263FB950),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            _fileAccessMode == 'off'
                                ? Icons.folder_off_outlined
                                : Icons.folder_shared_outlined,
                            size: 11,
                            color: _fileAccessMode == 'off'
                                ? Colors.white54
                                : const Color(0xFF7EE787),
                          ),
                          const SizedBox(width: 3),
                          Text(
                            '文件：$_fileAccessShortLabel',
                            style: TextStyle(
                              fontSize: 10,
                              color: _fileAccessMode == 'off'
                                  ? Colors.white54
                                  : const Color(0xFF7EE787),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                const Spacer(),
                InkWell(
                  onTap: _sending || _starting ? null : _pickChatModel,
                  borderRadius: BorderRadius.circular(12),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 9,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: Colors.white10,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          modelLabel,
                          style: const TextStyle(
                            fontSize: 10,
                            color: Colors.white70,
                          ),
                        ),
                        const SizedBox(width: 3),
                        const Icon(
                          Icons.keyboard_arrow_up,
                          size: 12,
                          color: Colors.white38,
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Tooltip(
                  message: _sending
                      ? '发送中'
                      : _thinking
                      ? (_stopping ? '正在停止' : '停止 AI 工作')
                      : '发送',
                  child: Material(
                    color: _thinking && !_sending
                        ? const Color(0xFF8B3A2E)
                        : const Color(0xFFB45A46),
                    shape: const CircleBorder(),
                    child: InkWell(
                      customBorder: const CircleBorder(),
                      onTap: _starting || _sending || _stopping
                          ? null
                          : _thinking
                          ? _stop
                          : _send,
                      child: SizedBox(
                        width: 32,
                        height: 32,
                        child: Center(
                          child: _sending || (_thinking && _stopping)
                              ? const SizedBox(
                                  width: 14,
                                  height: 14,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                    color: Colors.white,
                                  ),
                                )
                              : Icon(
                                  _thinking
                                      ? Icons.stop_rounded
                                      : Icons.arrow_upward,
                                  size: _thinking ? 19 : 17,
                                  color: Colors.white,
                                ),
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _FileAccessDialog extends StatefulWidget {
  const _FileAccessDialog({
    required this.initialMode,
    required this.initialRoots,
    required this.browseDirectories,
    required this.onSave,
  });

  final String initialMode;
  final List<String> initialRoots;
  final Future<Map<String, dynamic>> Function(String? path) browseDirectories;
  final Future<Map<String, dynamic>> Function(String mode, List<String> roots)
  onSave;

  @override
  State<_FileAccessDialog> createState() => _FileAccessDialogState();
}

class _FileAccessDialogState extends State<_FileAccessDialog> {
  late String _mode;
  late List<String> _roots;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _mode = widget.initialMode == 'scoped' || widget.initialMode == 'all'
        ? widget.initialMode
        : 'off';
    _roots = List<String>.of(widget.initialRoots);
  }

  Future<void> _addRoot() async {
    String? selected;
    var bridgeAvailable = false;
    try {
      final bridge = EditorPlatformBridge.instance;
      bridgeAvailable = await bridge.ensureInitialized();
      if (bridgeAvailable) {
        selected = await bridge.pickDirectory(
          initialPath: _roots.isEmpty ? null : _roots.last,
        );
      }
    } catch (_) {
      bridgeAvailable = false;
      selected = null;
    }
    if (bridgeAvailable) {
      if (selected == null || selected.trim().isEmpty) return;
    } else {
      if (!mounted) return;
      final fallback = await showDialog<String>(
        context: context,
        builder: (context) => _DirectoryPickerDialog(
          browse: widget.browseDirectories,
        ),
      );
      if (fallback == null || fallback.trim().isEmpty || !mounted) return;
      selected = fallback;
    }
    final path = selected.trim();
    if (_roots.any((root) => root.toLowerCase() == path.toLowerCase())) {
      return;
    }
    setState(() {
      _roots = [..._roots, path];
      _error = null;
    });
  }

  Future<void> _save() async {
    final mode = _mode;
    final roots = mode == 'scoped'
        ? _roots
              .map((root) => root.trim())
              .where((root) => root.isNotEmpty)
              .toList()
        : <String>[];
    if (mode == 'scoped' && roots.isEmpty) {
      setState(() => _error = '请至少选择一个要授权读取的文件夹。');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final updated = await widget.onSave(mode, roots);
      if (!mounted) return;
      Navigator.of(context).pop(updated);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = error is ApiException ? error.message : error.toString();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('本地文件读取权限'),
      content: SizedBox(
        width: 540,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                '控制 AI 在本对话中可读取的本地文件范围。AI 只能以只读方式读取文本文件，不能修改、删除或执行文件。',
                style: TextStyle(fontSize: 11, height: 1.5),
              ),
              const SizedBox(height: 8),
              RadioListTile<String>(
                dense: true,
                contentPadding: EdgeInsets.zero,
                value: 'off',
                groupValue: _mode,
                onChanged: _saving
                    ? null
                    : (value) => setState(() => _mode = value ?? 'off'),
                title: const Text('关闭', style: TextStyle(fontSize: 12)),
                subtitle: const Text(
                  'AI 不能读取本地文件。',
                  style: TextStyle(fontSize: 10),
                ),
              ),
              RadioListTile<String>(
                dense: true,
                contentPadding: EdgeInsets.zero,
                value: 'scoped',
                groupValue: _mode,
                onChanged: _saving
                    ? null
                    : (value) => setState(() => _mode = value ?? 'scoped'),
                title: const Text(
                  '仅指定文件夹（只读）',
                  style: TextStyle(fontSize: 12),
                ),
                subtitle: const Text(
                  'AI 只能读取下面列出的文件夹及其子文件夹中的文本文件。',
                  style: TextStyle(fontSize: 10),
                ),
              ),
              RadioListTile<String>(
                dense: true,
                contentPadding: EdgeInsets.zero,
                value: 'all',
                groupValue: _mode,
                onChanged: _saving
                    ? null
                    : (value) => setState(() => _mode = value ?? 'all'),
                title: const Text(
                  '整台电脑（只读）',
                  style: TextStyle(fontSize: 12),
                ),
                subtitle: const Text(
                  'AI 可以读取本机任意文本文件，但不能修改、删除或执行文件。',
                  style: TextStyle(fontSize: 10),
                ),
              ),
              if (_mode == 'scoped') ...[
                const SizedBox(height: 4),
                Row(
                  children: [
                    const Text(
                      '已授权文件夹',
                      style: TextStyle(fontSize: 11, color: Colors.white70),
                    ),
                    const Spacer(),
                    TextButton.icon(
                      onPressed: _saving ? null : _addRoot,
                      icon: const Icon(Icons.add, size: 16),
                      label: const Text(
                        '选择文件夹…',
                        style: TextStyle(fontSize: 11),
                      ),
                    ),
                  ],
                ),
                if (_roots.isEmpty)
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: Colors.white10,
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: const Text(
                      '尚未选择文件夹。点击“选择文件夹…”添加 AI 可读取的目录。',
                      style: TextStyle(fontSize: 11, color: Colors.white54),
                    ),
                  )
                else
                  for (final root in _roots)
                    Container(
                      margin: const EdgeInsets.only(bottom: 4),
                      padding: const EdgeInsets.fromLTRB(8, 4, 2, 4),
                      decoration: BoxDecoration(
                        color: Colors.white10,
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Row(
                        children: [
                          const Icon(
                            Icons.folder_outlined,
                            size: 15,
                            color: Colors.white60,
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              root,
                              style: const TextStyle(fontSize: 11),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          IconButton(
                            tooltip: '移除',
                            visualDensity: VisualDensity.compact,
                            onPressed: _saving
                                ? null
                                : () => setState(
                                    () => _roots = [
                                      for (final item in _roots)
                                        if (item != root) item,
                                    ],
                                  ),
                            icon: const Icon(Icons.close, size: 14),
                          ),
                        ],
                      ),
                    ),
              ],
              if (_error != null) ...[
                const SizedBox(height: 6),
                Text(
                  _error!,
                  style: const TextStyle(
                    fontSize: 11,
                    color: Color(0xFFF85149),
                  ),
                ),
              ],
              if (_saving) ...[
                const SizedBox(height: 8),
                const LinearProgressIndicator(minHeight: 2),
              ],
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: _saving ? null : () => Navigator.of(context).pop(),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: _saving ? null : _save,
          child: const Text('保存'),
        ),
      ],
    );
  }
}

class _DirectoryPickerDialog extends StatefulWidget {
  const _DirectoryPickerDialog({required this.browse});

  final Future<Map<String, dynamic>> Function(String? path) browse;

  @override
  State<_DirectoryPickerDialog> createState() => _DirectoryPickerDialogState();
}

class _DirectoryPickerDialogState extends State<_DirectoryPickerDialog> {
  final TextEditingController _pathInput = TextEditingController();
  bool _loading = true;
  String? _error;
  String _path = '';
  String? _parent;
  String? _home;
  List<Map<String, dynamic>> _directories = const [];

  @override
  void initState() {
    super.initState();
    unawaited(_load(null));
  }

  @override
  void dispose() {
    _pathInput.dispose();
    super.dispose();
  }

  Future<void> _load(String? path) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await widget.browse(path);
      if (!mounted) return;
      final rawDirectories = data['directories'];
      setState(() {
        _path = data['path']?.toString() ?? '';
        _parent = data['parent']?.toString();
        _home = data['home']?.toString();
        _pathInput.text = _path;
        _directories = rawDirectories is List
            ? rawDirectories
                  .whereType<Map>()
                  .map((item) => Map<String, dynamic>.from(item))
                  .toList()
            : const [];
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = error is ApiException ? error.message : error.toString();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('选择文件夹'),
      content: SizedBox(
        width: 560,
        height: 460,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                IconButton(
                  tooltip: '上一级',
                  onPressed: _loading || _parent == null
                      ? null
                      : () => _load(_parent),
                  icon: const Icon(Icons.arrow_upward, size: 18),
                ),
                IconButton(
                  tooltip: '主目录',
                  onPressed: _loading || _home == null
                      ? null
                      : () => _load(_home),
                  icon: const Icon(Icons.home_outlined, size: 18),
                ),
                const SizedBox(width: 4),
                Expanded(
                  child: TextField(
                    controller: _pathInput,
                    enabled: !_loading,
                    style: const TextStyle(fontSize: 11),
                    decoration: const InputDecoration(
                      isDense: true,
                      hintText: '输入文件夹路径后回车',
                      hintStyle: TextStyle(fontSize: 11),
                      border: OutlineInputBorder(),
                      contentPadding: EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 8,
                      ),
                    ),
                    onSubmitted: (value) {
                      final trimmed = value.trim();
                      if (trimmed.isNotEmpty) unawaited(_load(trimmed));
                    },
                  ),
                ),
                IconButton(
                  tooltip: '打开路径',
                  onPressed: _loading
                      ? null
                      : () {
                          final trimmed = _pathInput.text.trim();
                          if (trimmed.isNotEmpty) unawaited(_load(trimmed));
                        },
                  icon: const Icon(Icons.arrow_forward, size: 18),
                ),
              ],
            ),
            const SizedBox(height: 6),
            SelectableText(
              _path,
              style: const TextStyle(fontSize: 10, color: Colors.white54),
              maxLines: 2,
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  _error!,
                  style: const TextStyle(
                    fontSize: 11,
                    color: Color(0xFFF85149),
                  ),
                ),
              ),
            const SizedBox(height: 6),
            Expanded(
              child: _loading
                  ? const Center(
                      child: SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                    )
                  : _directories.isEmpty
                  ? const Center(
                      child: Text(
                        '没有子文件夹',
                        style: TextStyle(fontSize: 11, color: Colors.white38),
                      ),
                    )
                  : ListView(
                      children: [
                        for (final entry in _directories)
                          ListTile(
                            dense: true,
                            contentPadding: const EdgeInsets.symmetric(
                              horizontal: 4,
                            ),
                            leading: const Icon(
                              Icons.folder_outlined,
                              size: 18,
                              color: Color(0xFFE3B341),
                            ),
                            title: Text(
                              entry['name']?.toString() ?? '',
                              style: const TextStyle(fontSize: 12),
                            ),
                            subtitle: Text(
                              entry['path']?.toString() ?? '',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 9),
                            ),
                            onTap: () {
                              final path = entry['path']?.toString();
                              if (path != null && path.isNotEmpty) {
                                unawaited(_load(path));
                              }
                            },
                          ),
                      ],
                    ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: _loading || _path.isEmpty
              ? null
              : () => Navigator.of(context).pop(_path),
          child: const Text('选择当前文件夹'),
        ),
      ],
    );
  }
}
