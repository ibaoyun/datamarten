import 'dart:convert';

import 'package:flutter/material.dart';

import 'models.dart';

/// Call stack of workflows invoked through `workflow.run`.
class NestedRunDialog extends StatelessWidget {
  const NestedRunDialog({super.key, required this.run, this.onOpenWorkflow});

  final RunRecordModel run;
  final void Function(String workflowId, String? nodeId)? onOpenWorkflow;

  @override
  Widget build(BuildContext context) {
    final nested = run.nestedRuns;
    return AlertDialog(
      title: const Text('子流程调用栈'),
      content: SizedBox(
        width: 720,
        height: 520,
        child: nested.isEmpty
            ? const Center(
                child: Text(
                  '本次运行没有子流程',
                  style: TextStyle(fontSize: 12, color: Colors.white38),
                ),
              )
            : ListView(
                children: [for (final info in nested) _buildNested(info, 0)],
              ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    );
  }

  Widget _buildNested(NestedRunInfo info, int depth) {
    final total = info.nodeStates.length;
    final completed = info.countStatus('completed');
    final failed = info.countStatus('failed');
    final paused = info.countStatus('paused');
    final running = info.countStatus('running');
    final color = info.error != null || failed > 0
        ? const Color(0xFFF85149)
        : paused > 0
        ? const Color(0xFFE3B341)
        : running > 0
        ? const Color(0xFF4C8DFF)
        : const Color(0xFF3FB950);
    return Container(
      margin: EdgeInsets.only(left: depth * 16.0, bottom: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: const Color(0xFF11161E),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(Icons.account_tree_outlined, size: 15, color: color),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  info.workflowName,
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              Text(
                '节点 $total · 完成 $completed'
                '${failed > 0 ? ' · 失败 $failed' : ''}'
                '${paused > 0 ? ' · 暂停 $paused' : ''}'
                '${running > 0 ? ' · 运行中 $running' : ''}',
                style: TextStyle(fontSize: 10, color: color),
              ),
              if (onOpenWorkflow != null) ...[
                const SizedBox(width: 8),
                TextButton(
                  onPressed: () =>
                      onOpenWorkflow!(info.workflowId, _focusNodeId(info)),
                  style: TextButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    textStyle: const TextStyle(fontSize: 10),
                  ),
                  child: Text(_focusNodeId(info) == null ? '打开流程' : '打开节点'),
                ),
              ],
            ],
          ),
          if (info.error != null) ...[
            const SizedBox(height: 6),
            Text(
              info.error!,
              style: const TextStyle(fontSize: 10, color: Color(0xFFF85149)),
            ),
          ],
          const SizedBox(height: 6),
          for (final entry in info.nodeStates.entries)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 100,
                    child: Text(
                      entry.key,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 10,
                        fontFamily: 'monospace',
                        color: Colors.white54,
                      ),
                    ),
                  ),
                  SizedBox(
                    width: 64,
                    child: Text(
                      _statusLabel(entry.value.status),
                      style: TextStyle(
                        fontSize: 10,
                        color: _statusColor(entry.value.status),
                      ),
                    ),
                  ),
                  Expanded(
                    child: Text(
                      _preview(entry.value.output),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 10,
                        fontFamily: 'monospace',
                        color: Color(0xFFB8C7DB),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          for (final child in info.nestedRuns) _buildNested(child, depth + 1),
        ],
      ),
    );
  }

  static String? _focusNodeId(NestedRunInfo info) {
    for (final status in ['failed', 'paused', 'running']) {
      for (final entry in info.nodeStates.entries) {
        if (entry.value.status == status) return entry.key;
      }
    }
    return null;
  }

  static String _preview(Object? value) {
    if (value == null) return '';
    if (value is String) return value;
    try {
      final text = jsonEncode(value);
      return text.length > 160 ? '${text.substring(0, 160)}…' : text;
    } catch (_) {
      return value.toString();
    }
  }

  static String _statusLabel(String status) {
    return switch (status) {
      'running' => '运行中',
      'completed' => '已完成',
      'failed' => '失败',
      'skipped' => '跳过',
      'pending' => '待执行',
      _ => status,
    };
  }

  static Color _statusColor(String status) {
    return switch (status) {
      'running' => const Color(0xFF4C8DFF),
      'completed' => const Color(0xFF3FB950),
      'failed' => const Color(0xFFF85149),
      'skipped' => const Color(0xFFE3B341),
      _ => const Color(0xFF8FA3BF),
    };
  }
}
