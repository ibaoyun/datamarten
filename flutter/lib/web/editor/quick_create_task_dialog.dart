import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'api_client.dart';
import 'models.dart';

/// Ask for a target URL, let the runtime read its page title, and create a task.
class QuickCreateTaskDialog extends StatefulWidget {
  const QuickCreateTaskDialog({
    super.key,
    required this.api,
    required this.partitionName,
    this.partitionId,
  });

  final DataMartenApi api;
  final String partitionName;
  final String? partitionId;

  @override
  State<QuickCreateTaskDialog> createState() => _QuickCreateTaskDialogState();
}

class _QuickCreateTaskDialogState extends State<QuickCreateTaskDialog> {
  final TextEditingController _urlController = TextEditingController();
  bool _saving = false;
  bool _copied = false;
  String? _error;

  @override
  void dispose() {
    _urlController.dispose();
    super.dispose();
  }

  Future<void> _copyError() async {
    final error = _error;
    if (error == null) return;
    await Clipboard.setData(ClipboardData(text: error));
    if (!mounted) return;
    setState(() => _copied = true);
    await Future<void>.delayed(const Duration(seconds: 2));
    if (mounted) setState(() => _copied = false);
  }

  Future<void> _submit() async {
    if (_saving) return;
    final raw = _urlController.text.trim();
    if (raw.isEmpty) {
      setState(() => _error = '请输入目标页面地址');
      return;
    }
    final normalized = raw.contains('://') ? raw : 'https://$raw';
    final uri = Uri.tryParse(normalized);
    if (uri == null ||
        (uri.scheme != 'http' && uri.scheme != 'https') ||
        uri.host.isEmpty) {
      setState(() => _error = '请输入有效的 http:// 或 https:// 地址');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final task = await widget.api.quickCreateTask(
        normalized,
        partitionId: widget.partitionId,
      );
      if (!mounted) return;
      Navigator.of(context).pop<TaskSummary>(task);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = '创建任务失败：$error');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return AlertDialog(
      scrollable: true,
      title: const Row(
        children: [
          Icon(Icons.auto_awesome, size: 20),
          SizedBox(width: 8),
          Text('AI 快速创建任务'),
        ],
      ),
      content: SizedBox(
        width: 480,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '所属分区：${widget.partitionName}',
              style: const TextStyle(fontSize: 11, color: Colors.white54),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _urlController,
              autofocus: true,
              enabled: !_saving,
              keyboardType: TextInputType.url,
              textInputAction: TextInputAction.done,
              onSubmitted: (_) => _submit(),
              decoration: const InputDecoration(
                labelText: '目标页面地址',
                hintText: 'https://example.com/',
                helperText: 'AI 将打开目标页面，读取 title 信息并自动创建任务',
              ),
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.fromLTRB(10, 6, 6, 10),
                decoration: BoxDecoration(
                  color: colors.errorContainer,
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(
                    color: colors.error.withValues(alpha: 0.6),
                  ),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Icon(
                          Icons.error_outline,
                          size: 16,
                          color: colors.onErrorContainer,
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            '错误信息',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: colors.onErrorContainer,
                            ),
                          ),
                        ),
                        IconButton(
                          tooltip: _copied ? '已复制' : '复制错误信息',
                          onPressed: _copyError,
                          icon: Icon(
                            _copied ? Icons.check : Icons.copy,
                            size: 16,
                            color: colors.onErrorContainer,
                          ),
                          padding: EdgeInsets.zero,
                          constraints: const BoxConstraints(
                            minWidth: 28,
                            minHeight: 28,
                          ),
                          visualDensity: VisualDensity.compact,
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxHeight: 160),
                      child: SingleChildScrollView(
                        child: SelectableText(
                          _error!,
                          style: TextStyle(
                            fontSize: 12,
                            height: 1.4,
                            color: colors.onErrorContainer,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
            if (_saving) ...[
              const SizedBox(height: 16),
              const LinearProgressIndicator(),
              const SizedBox(height: 8),
              const Text(
                '正在打开目标页面并读取标题…',
                style: TextStyle(fontSize: 12, color: Colors.white70),
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _saving ? null : () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton.icon(
          onPressed: _saving ? null : _submit,
          icon: _saving
              ? const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.auto_awesome, size: 17),
          label: Text(_saving ? '创建中…' : '读取并创建'),
        ),
      ],
    );
  }
}
