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
    this.onClose,
  });

  final DataMartenApi api;
  final VoidCallback onFeaturesChanged;
  final VoidCallback? onClose;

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
        }
      });
      if (featuresChanged) {
        widget.onFeaturesChanged();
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
    if (type == 'message') {
      final role = event['role']?.toString() ?? 'assistant';
      final text = event['text']?.toString() ?? '';
      if (text.trim().isEmpty) return;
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
      _entries.add(
        _FeatureChatEntry(kind: 'message', role: 'user', text: text),
      );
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
      width: 520,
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
                                '描述你想如何管理特征库。\n'
                                '例如：“查看 example.com 的特征并修正列表选择器”。',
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
          if (widget.onClose != null)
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
                hintText: '描述如何管理特征库（例如：查看 example.com 的特征）',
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
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: const Color(0x263FB950),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: const Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.menu_book_outlined,
                        size: 11,
                        color: Color(0xFF7EE787),
                      ),
                      SizedBox(width: 3),
                      Text(
                        '仅特征库',
                        style: TextStyle(
                          fontSize: 10,
                          color: Color(0xFF7EE787),
                        ),
                      ),
                    ],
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
