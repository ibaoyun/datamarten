import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'api_client.dart';
import 'authoring_markdown.dart';
import 'model_picker_dialog.dart';
import 'models.dart';

class _FeatureChatEntry {
  _FeatureChatEntry({
    required this.kind,
    this.role,
    this.text,
    this.isError = false,
  });

  final String kind;
  final String? role;
  final String? text;
  final bool isError;
}

/// Dedicated AI chat for managing the global site feature library.
///
/// Position and visual style match the workflow authoring chat panel.
class FeatureLibraryChatPanel extends StatefulWidget {
  const FeatureLibraryChatPanel({
    super.key,
    required this.api,
    required this.onFeaturesChanged,
    this.onFeatureSearch,
    this.width = 520,
  });

  final DataMartenApi api;
  final VoidCallback onFeaturesChanged;
  final ValueChanged<String?>? onFeatureSearch;
  final double width;

  @override
  State<FeatureLibraryChatPanel> createState() =>
      _FeatureLibraryChatPanelState();
}

class _FeatureLibraryChatPanelState extends State<FeatureLibraryChatPanel> {
  final _scroll = ScrollController();
  final _input = TextEditingController();
  final List<_FeatureChatEntry> _entries = [];
  final Map<String, String> _toolNames = {};
  Timer? _poller;
  String? _sessionId;
  int _after = 0;
  bool _starting = true;
  bool _polling = false;
  bool _running = false;
  bool _sending = false;
  bool _stopping = false;
  String _statusText = 'AI 正在处理…';
  String _fileAccessMode = 'read';
  String? _error;
  List<ModelOptionModel> _models = const [];
  Map<String, dynamic>? _selection;

  @override
  void initState() {
    super.initState();
    unawaited(_start());
  }

  @override
  void dispose() {
    _poller?.cancel();
    _scroll.dispose();
    _input.dispose();
    super.dispose();
  }

  Future<void> _start() async {
    setState(() {
      _starting = true;
      _error = null;
    });
    try {
      final sessionId = await widget.api.createFeatureChatSession();
      if (!mounted) return;
      setState(() {
        _sessionId = sessionId;
        _starting = false;
      });
      _beginPolling();
      await _loadModelState(sessionId);
      await _loadFileAccessState(sessionId);
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _starting = false;
          _error = error.message;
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

  void _beginPolling() {
    _poller?.cancel();
    _poller = Timer.periodic(const Duration(milliseconds: 700), (_) {
      unawaited(_poll());
    });
    unawaited(_poll());
  }

  Future<void> _poll() async {
    final sessionId = _sessionId;
    if (sessionId == null || _polling) return;
    _polling = true;
    try {
      final events = await widget.api.pollFeatureChat(
        sessionId,
        after: _after,
      );
      if (!mounted || events.isEmpty) return;
      var featuresChanged = false;
      var hasFeatureSearch = false;
      String? featureSearchQuery;
      setState(() {
        for (final event in events) {
          final seq = event['seq'];
          if (seq is int) {
            _after = seq > _after ? seq : _after;
          }
          _applyEvent(event);
          if (event['type'] == 'feature_changed') {
            featuresChanged = true;
          }
          if (event['type'] == 'feature_list') {
            hasFeatureSearch = true;
            featureSearchQuery = event['query']?.toString();
          }
        }
      });
      if (featuresChanged) {
        widget.onFeaturesChanged();
      }
      if (hasFeatureSearch) {
        widget.onFeatureSearch?.call(featureSearchQuery);
      }
      _scrollToBottom();
    } catch (_) {
      // Transient poll failures are retried by the timer.
    } finally {
      _polling = false;
    }
  }

  void _applyEvent(Map<String, dynamic> event) {
    final type = event['type'];
    if (type == 'file_access') {
      _applyFileAccess(event['fileAccess']);
      return;
    }
    if (type == 'message') {
      final role = event['role']?.toString() ?? 'assistant';
      final text = event['text']?.toString() ?? '';
      if (text.trim().isEmpty) return;
      if (role == 'user' &&
          _entries.isNotEmpty &&
          _entries.last.kind == 'message' &&
          _entries.last.role == 'user' &&
          _entries.last.text == text) {
        return;
      }
      if (role == 'assistant' &&
          _entries.isNotEmpty &&
          _entries.last.kind == 'message' &&
          _entries.last.role == 'assistant') {
        _entries.last = _FeatureChatEntry(
          kind: 'message',
          role: 'assistant',
          text: '${_entries.last.text ?? ''}\n\n$text'.trim(),
          isError: event['isError'] == true,
        );
      } else {
        _entries.add(
          _FeatureChatEntry(
            kind: 'message',
            role: role,
            text: text,
            isError: event['isError'] == true,
          ),
        );
      }
      if (role == 'assistant') {
        _running = false;
        _sending = false;
      }
      return;
    }
    if (type == 'tool_call') {
      final callId = event['callId']?.toString();
      final name = event['name']?.toString() ?? '工具';
      if (callId != null) _toolNames[callId] = name;
      _running = true;
      _statusText = '正在执行 $name…';
      return;
    }
    if (type == 'tool_result') {
      final callId = event['callId']?.toString();
      final name = callId == null ? '工具' : _toolNames[callId] ?? '工具';
      final isError = event['isError'] == true;
      _running = true;
      _statusText = isError ? '$name 执行失败，正在处理…' : '$name 已完成，继续处理…';
      return;
    }
    if (type == 'status') {
      final state = event['state']?.toString();
      if (state == 'running') {
        _running = true;
        _stopping = false;
        _statusText = 'AI 正在处理…';
      } else if (state == 'idle') {
        _running = false;
        _sending = false;
        _stopping = false;
        _statusText = 'AI 正在处理…';
      }
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scroll.hasClients) return;
      _scroll.animateTo(
        _scroll.position.maxScrollExtent,
        duration: const Duration(milliseconds: 160),
        curve: Curves.easeOut,
      );
    });
  }

  void _applyFileAccess(Object? raw) {
    if (raw is! Map) {
      _fileAccessMode = 'read';
      return;
    }
    _fileAccessMode = raw['mode']?.toString() == 'full' ? 'full' : 'read';
  }

  Future<void> _loadFileAccessState(String sessionId) async {
    try {
      final access = await widget.api.getFeatureChatFileAccess(sessionId);
      if (!mounted || _sessionId != sessionId) return;
      setState(() => _applyFileAccess(access));
    } catch (_) {
      // File access defaults to whole-computer read when unavailable.
    }
  }

  String get _fileAccessShortLabel =>
      _fileAccessMode == 'full' ? '完全控制' : '只读';

  String get _fileAccessTooltip {
    if (_fileAccessMode == 'full') {
      return '本地文件权限：完全控制（可读取、创建、修改、删除本机文件，DataMarten 内部数据与 Harness 会话目录除外）';
    }
    return '本地文件权限：本机所有文件（只读，默认）';
  }

  Future<void> _pickFileAccess() async {
    final sessionId = _sessionId;
    if (sessionId == null || _starting) return;
    final updated = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (dialogContext) => _FileAccessDialog(
        initialMode: _fileAccessMode,
        onSave: (mode) => widget.api.setFeatureChatFileAccess(
          sessionId,
          mode: mode,
        ),
      ),
    );
    if (updated == null || !mounted) return;
    setState(() => _applyFileAccess(updated));
  }

  Future<void> _loadModelState(String sessionId) async {
    try {
      final models = await widget.api.listModels();
      Map<String, dynamic>? selection;
      try {
        selection = await widget.api.getFeatureChatModel(sessionId);
      } catch (_) {
        selection = null;
      }
      if (!mounted) return;
      setState(() {
        _models = models;
        _selection = selection;
      });
    } catch (_) {
      // Model picker is optional.
    }
  }

  Future<void> _pickModel() async {
    final sessionId = _sessionId;
    if (sessionId == null) return;
    var models = _models;
    if (models.isEmpty) {
      try {
        models = await widget.api.listModels();
      } catch (_) {
        return;
      }
    }
    if (!mounted || models.isEmpty) return;
    final chosen = await showDialog<ModelOptionModel>(
      context: context,
      builder: (context) => ModelPickerDialog(models: models),
    );
    if (chosen == null || !mounted) return;
    try {
      final updated = await widget.api.selectFeatureChatModel(
        sessionId,
        provider: chosen.provider,
        model: chosen.id,
      );
      if (!mounted) return;
      setState(() {
        _models = models;
        _selection = updated;
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  Future<void> _send() async {
    final sessionId = _sessionId;
    final text = _input.text.trim();
    if (sessionId == null || text.isEmpty || _running || _sending || _starting) {
      return;
    }
    _input.clear();
    setState(() {
      _error = null;
      _running = true;
      _sending = true;
      _statusText = 'AI 正在处理…';
    });
    _scrollToBottom();
    try {
      await widget.api.sendFeatureChat(sessionId, text);
      if (mounted) {
        setState(() => _sending = false);
      }
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _running = false;
          _sending = false;
          _error = error.message;
        });
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _running = false;
          _sending = false;
          _error = error.toString();
        });
      }
    }
  }

  Future<void> _stop() async {
    final sessionId = _sessionId;
    if (sessionId == null || _stopping) return;
    setState(() => _stopping = true);
    try {
      await widget.api.stopFeatureChat(sessionId);
    } catch (_) {
      // Ignore stop failures.
    } finally {
      if (mounted) {
        setState(() {
          _stopping = false;
          _running = false;
          _sending = false;
        });
      }
    }
  }

  Future<void> _newSession() async {
    if (_starting) return;
    _poller?.cancel();
    setState(() {
      _sessionId = null;
      _entries.clear();
      _toolNames.clear();
      _after = 0;
      _running = false;
      _sending = false;
      _stopping = false;
      _error = null;
      _statusText = 'AI 正在处理…';
      _fileAccessMode = 'read';
      _starting = true;
    });
    try {
      final sessionId = await widget.api.createFeatureChatSession(fresh: true);
      if (!mounted) return;
      setState(() {
        _sessionId = sessionId;
        _starting = false;
      });
      _beginPolling();
      await _loadModelState(sessionId);
      await _loadFileAccessState(sessionId);
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _starting = false;
          _error = error.message;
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

  Future<void> _copyMessage(String text) async {
    try {
      await Clipboard.setData(ClipboardData(text: text));
    } catch (_) {
      // Ignore clipboard failures.
    }
  }

  String get _modelLabel {
    final selection = _selection;
    if (selection == null) return '默认模型';
    final model = selection['model']?.toString() ?? '';
    return model.isEmpty ? '默认模型' : model;
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: widget.width,
      child: Material(
        color: const Color(0xF2141A22),
        elevation: 10,
        borderRadius: BorderRadius.circular(8),
        clipBehavior: Clip.antiAlias,
        child: Container(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: Colors.white12),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _buildHeader(),
              const Divider(height: 1, color: Colors.white12),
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
                                '描述你想如何管理特征库，或直接发送 URL 让 AI 抽取页面特征。\n'
                                '例如：“分析 https://example.com/notices 并保存列表页特征”。',
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  fontSize: 11,
                                  color: Colors.white38,
                                  height: 1.5,
                                ),
                              ),
                            ),
                          for (final entry in _entries) _buildEntry(entry),
                          if (_running)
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
              _buildComposer(),
            ],
          ),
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
            'AI 管理',
            style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
          ),
          const SizedBox(width: 8),
          const Expanded(
            child: Text(
              '特征库',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 10, color: Colors.white38),
            ),
          ),
          IconButton(
            tooltip: '新建会话',
            onPressed: _starting ? null : _newSession,
            icon: const Icon(Icons.add_comment_outlined, size: 16),
            visualDensity: VisualDensity.compact,
          ),
        ],
      ),
    );
  }

  Widget _buildEntry(_FeatureChatEntry entry) {
    if (entry.kind == 'error') {
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Text(
          entry.text ?? 'AI 管理失败',
          style: const TextStyle(fontSize: 10, color: Color(0xFFF85149)),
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
                    ? SelectableText(
                        entry.text ?? '',
                        style: const TextStyle(
                          fontSize: 11,
                          height: 1.45,
                          color: Colors.white,
                        ),
                      )
                    : AuthoringMarkdown(text: entry.text ?? ''),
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

  Widget _buildComposer() {
    final stopping = _running && !_sending;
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
            TextField(
              controller: _input,
              minLines: 1,
              maxLines: 4,
              enabled: !_starting,
              textInputAction: TextInputAction.send,
              style: const TextStyle(fontSize: 12),
              decoration: const InputDecoration(
                hintText: '描述如何管理特征库，或发送 URL 抽取特征…',
                hintStyle: TextStyle(fontSize: 11, color: Colors.white38),
                isDense: true,
                border: InputBorder.none,
                contentPadding: EdgeInsets.symmetric(
                  horizontal: 2,
                  vertical: 6,
                ),
              ),
              onSubmitted: (_) => unawaited(_send()),
            ),
            const SizedBox(height: 4),
            Row(
              children: [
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
                        color: _fileAccessMode == 'full'
                            ? const Color(0x26E3B341)
                            : const Color(0x263FB950),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            _fileAccessMode == 'full'
                                ? Icons.folder_special_outlined
                                : Icons.folder_shared_outlined,
                            size: 11,
                            color: _fileAccessMode == 'full'
                                ? const Color(0xFFE3B341)
                                : const Color(0xFF7EE787),
                          ),
                          const SizedBox(width: 3),
                          Text(
                            '文件：$_fileAccessShortLabel',
                            style: TextStyle(
                              fontSize: 10,
                              color: _fileAccessMode == 'full'
                                  ? const Color(0xFFE3B341)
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
                  onTap: _starting || _sending ? null : _pickModel,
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
                          _modelLabel,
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
                  message: _running
                      ? (_stopping ? '正在停止' : '停止 AI 工作')
                      : '发送',
                  child: Material(
                    color: stopping
                        ? const Color(0xFF8B3A2E)
                        : const Color(0xFFB45A46),
                    shape: const CircleBorder(),
                    child: InkWell(
                      customBorder: const CircleBorder(),
                      onTap: _starting || _sending || _stopping
                          ? null
                          : _running
                          ? _stop
                          : _send,
                      child: SizedBox(
                        width: 32,
                        height: 32,
                        child: Center(
                          child: _sending || (_running && _stopping)
                              ? const SizedBox(
                                  width: 14,
                                  height: 14,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                    color: Colors.white,
                                  ),
                                )
                              : Icon(
                                  _running
                                      ? Icons.stop_rounded
                                      : Icons.arrow_upward,
                                  size: _running ? 19 : 17,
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
    required this.onSave,
  });

  final String initialMode;
  final Future<Map<String, dynamic>> Function(String mode) onSave;

  @override
  State<_FileAccessDialog> createState() => _FileAccessDialogState();
}

class _FileAccessDialogState extends State<_FileAccessDialog> {
  late String _mode;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _mode = widget.initialMode == 'full' ? 'full' : 'read';
  }

  Future<void> _save() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final updated = await widget.onSave(_mode);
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
      title: const Text('本地文件权限'),
      content: SizedBox(
        width: 520,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                '控制 AI 在本对话中对本地文件的访问权限。',
                style: TextStyle(fontSize: 11, height: 1.5),
              ),
              const SizedBox(height: 8),
              RadioListTile<String>(
                dense: true,
                contentPadding: EdgeInsets.zero,
                value: 'read',
                groupValue: _mode,
                onChanged: _saving
                    ? null
                    : (value) => setState(() => _mode = value ?? 'read'),
                title: const Row(
                  children: [
                    Text(
                      '本机所有文件（只读）',
                      style: TextStyle(fontSize: 12),
                    ),
                    SizedBox(width: 6),
                    Text(
                      '默认',
                      style: TextStyle(fontSize: 10, color: Color(0xFF7EE787)),
                    ),
                  ],
                ),
                subtitle: const Text(
                  'AI 可读取本机任意文本文件，不能修改、删除或执行文件。',
                  style: TextStyle(fontSize: 10),
                ),
              ),
              RadioListTile<String>(
                dense: true,
                contentPadding: EdgeInsets.zero,
                value: 'full',
                groupValue: _mode,
                onChanged: _saving
                    ? null
                    : (value) => setState(() => _mode = value ?? 'full'),
                title: const Text(
                  '完全控制',
                  style: TextStyle(fontSize: 12, color: Color(0xFFE3B341)),
                ),
                subtitle: const Text(
                  '允许 AI 创建、修改和删除本机文件。请仅在信任当前任务并确有必要时开启。',
                  style: TextStyle(fontSize: 10),
                ),
              ),
              if (_mode == 'full')
                Container(
                  margin: const EdgeInsets.only(top: 6),
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: const Color(0x1AE3B341),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: const Text(
                    '完全控制模式下，AI 可以写入或删除与任务相关的本地文件；DataMarten 内部数据目录和 Harness 会话目录始终受保护。',
                    style: TextStyle(
                      fontSize: 10,
                      color: Color(0xFFE3B341),
                      height: 1.5,
                    ),
                  ),
                ),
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
