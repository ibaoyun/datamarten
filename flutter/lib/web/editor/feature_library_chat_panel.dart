import 'dart:async';

import 'package:flutter/material.dart';

import 'api_client.dart';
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
  Timer? _poller;
  String? _sessionId;
  int _after = 0;
  bool _starting = true;
  bool _polling = false;
  bool _running = false;
  bool _stopping = false;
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
      if (text.isEmpty) return;
      _entries.add(
        _FeatureChatEntry(
          kind: 'message',
          role: role,
          text: text,
          isError: event['isError'] == true,
        ),
      );
      return;
    }
    if (type == 'tool_call') {
      _entries.add(
        _FeatureChatEntry(
          kind: 'tool',
          text: '调用 ${event['name']}',
        ),
      );
      return;
    }
    if (type == 'tool_result') {
      final isError = event['isError'] == true;
      final text = _compactToolResult(event['text']?.toString() ?? '');
      _entries.add(
        _FeatureChatEntry(
          kind: 'tool',
          text: isError ? '工具失败：$text' : '工具结果：$text',
          isError: isError,
        ),
      );
      return;
    }
    if (type == 'status') {
      final state = event['state']?.toString();
      if (state == 'running') {
        _running = true;
        _stopping = false;
      } else if (state == 'idle') {
        _running = false;
        _stopping = false;
      }
    }
  }

  String _compactToolResult(String text) {
    final single = text.replaceAll(RegExp(r'\s+'), ' ').trim();
    return single.length <= 160 ? single : '${single.substring(0, 160)}…';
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
    if (sessionId == null || text.isEmpty || _running || _starting) return;
    _input.clear();
    setState(() {
      _error = null;
      _entries.add(
        _FeatureChatEntry(kind: 'message', role: 'user', text: text),
      );
      _running = true;
    });
    _scrollToBottom();
    try {
      await widget.api.sendFeatureChat(sessionId, text);
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _running = false;
          _error = error.message;
        });
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _running = false;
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
      _after = 0;
      _running = false;
      _error = null;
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

  String get _modelLabel {
    final selection = _selection;
    if (selection == null) return '选择模型';
    final model = selection['model']?.toString() ?? '';
    return model.isEmpty ? '选择模型' : model;
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 360,
      decoration: const BoxDecoration(
        color: Color(0xFF161B22),
        border: Border(left: BorderSide(color: Color(0xFF30363D))),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 4, 8),
            child: Row(
              children: [
                const Icon(
                  Icons.auto_awesome,
                  size: 16,
                  color: Color(0xFF58A6FF),
                ),
                const SizedBox(width: 6),
                const Expanded(
                  child: Text(
                    'AI 管理特征库',
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: Colors.white,
                    ),
                  ),
                ),
                TextButton(
                  onPressed: _pickModel,
                  child: Text(
                    _modelLabel,
                    style: const TextStyle(fontSize: 10),
                  ),
                ),
                IconButton(
                  tooltip: '新会话',
                  onPressed: _starting ? null : _newSession,
                  icon: const Icon(Icons.add_comment_outlined, size: 16),
                ),
                if (widget.onClose != null)
                  IconButton(
                    tooltip: '关闭 AI 管理',
                    onPressed: widget.onClose,
                    icon: const Icon(Icons.close, size: 16),
                  ),
              ],
            ),
          ),
          const Divider(height: 1, color: Color(0xFF30363D)),
          Expanded(
            child: _starting
                ? const Center(
                    child: SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                  )
                : ListView.builder(
                    controller: _scroll,
                    padding: const EdgeInsets.all(10),
                    itemCount: _entries.isEmpty ? 1 : _entries.length,
                    itemBuilder: (context, index) {
                      if (_entries.isEmpty) {
                        return const Padding(
                          padding: EdgeInsets.symmetric(vertical: 24),
                          child: Text(
                            '可以直接让 AI 查询、新增、修改、删除特征。\n'
                            '例如：“查看 example.com 的特征并修正列表选择器”。',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 11,
                              color: Colors.white38,
                              height: 1.5,
                            ),
                          ),
                        );
                      }
                      final entry = _entries[index];
                      if (entry.kind == 'tool') {
                        return Padding(
                          padding: const EdgeInsets.symmetric(vertical: 2),
                          child: Text(
                            entry.text ?? '',
                            style: TextStyle(
                              fontSize: 10,
                              color: entry.isError
                                  ? const Color(0xFFF85149)
                                  : Colors.white38,
                              fontFamily: 'monospace',
                            ),
                          ),
                        );
                      }
                      final isUser = entry.role == 'user';
                      return Align(
                        alignment: isUser
                            ? Alignment.centerRight
                            : Alignment.centerLeft,
                        child: Container(
                          margin: const EdgeInsets.symmetric(vertical: 4),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 7,
                          ),
                          constraints: const BoxConstraints(maxWidth: 290),
                          decoration: BoxDecoration(
                            color: isUser
                                ? const Color(0xFF1F6FEB)
                                : const Color(0xFF21262D),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: SelectableText(
                            entry.text ?? '',
                            style: TextStyle(
                              fontSize: 12,
                              color: entry.isError
                                  ? const Color(0xFFF85149)
                                  : Colors.white,
                              height: 1.45,
                            ),
                          ),
                        ),
                      );
                    },
                  ),
          ),
          if (_running)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 4),
              child: Row(
                children: [
                  const SizedBox(
                    width: 12,
                    height: 12,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                  const SizedBox(width: 8),
                  const Expanded(
                    child: Text(
                      'AI 正在处理…',
                      style: TextStyle(fontSize: 10, color: Colors.white38),
                    ),
                  ),
                  TextButton(
                    onPressed: _stopping ? null : _stop,
                    child: const Text('停止', style: TextStyle(fontSize: 10)),
                  ),
                ],
              ),
            ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 6),
              child: Text(
                _error!,
                style: const TextStyle(fontSize: 10, color: Color(0xFFF85149)),
              ),
            ),
          Container(
            padding: const EdgeInsets.fromLTRB(8, 8, 8, 10),
            decoration: const BoxDecoration(
              border: Border(top: BorderSide(color: Color(0xFF30363D))),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: TextField(
                    controller: _input,
                    minLines: 1,
                    maxLines: 4,
                    style: const TextStyle(fontSize: 12, color: Colors.white),
                    decoration: InputDecoration(
                      hintText: '描述要如何管理特征库…',
                      hintStyle: const TextStyle(
                        fontSize: 11,
                        color: Colors.white30,
                      ),
                      isDense: true,
                      filled: true,
                      fillColor: const Color(0xFF0D1117),
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(6),
                        borderSide: const BorderSide(color: Color(0xFF30363D)),
                      ),
                    ),
                    onSubmitted: (_) => unawaited(_send()),
                  ),
                ),
                const SizedBox(width: 6),
                IconButton(
                  tooltip: '发送',
                  onPressed: _running || _starting ? null : _send,
                  icon: const Icon(Icons.send, size: 18),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
