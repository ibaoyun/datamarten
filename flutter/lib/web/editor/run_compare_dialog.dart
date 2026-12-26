import 'dart:convert';

import 'package:flutter/material.dart';

import 'models.dart';

/// Compare two runs of the same workflow: status, errors, and outputs per node.
class RunCompareDialog extends StatefulWidget {
  const RunCompareDialog({
    super.key,
    required this.current,
    required this.previous,
    required this.workflow,
  });

  final RunRecordModel current;
  final RunRecordModel previous;
  final WorkflowReadModel workflow;

  @override
  State<RunCompareDialog> createState() => _RunCompareDialogState();
}

class _RunCompareDialogState extends State<RunCompareDialog> {
  bool _onlyChanged = true;

  @override
  Widget build(BuildContext context) {
    final rows = widget.workflow.nodes
        .map(
          (node) => _NodeCompare(
            node: node,
            current: widget.current.nodeState(node.id),
            previous: widget.previous.nodeState(node.id),
          ),
        )
        .toList();
    final changed = rows.where((row) => row.changed).toList();
    final visible = _onlyChanged ? changed : rows;

    return AlertDialog(
      title: const Text('运行对比'),
      content: SizedBox(
        width: 860,
        height: 560,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildRunHeader('上次', widget.previous, const Color(0xFF8FA3BF)),
            const SizedBox(height: 6),
            _buildRunHeader(
              '本次',
              widget.current,
              _statusColor(widget.current.status),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Text(
                  changed.isEmpty ? '两次运行没有差异' : '${changed.length} 个节点有差异',
                  style: const TextStyle(fontSize: 12),
                ),
                const Spacer(),
                Checkbox(
                  value: _onlyChanged,
                  onChanged: (value) =>
                      setState(() => _onlyChanged = value ?? false),
                ),
                const Text('仅显示差异', style: TextStyle(fontSize: 11)),
              ],
            ),
            const Divider(height: 12),
            Expanded(
              child: visible.isEmpty
                  ? const Center(
                      child: Text(
                        '没有可显示的差异',
                        style: TextStyle(color: Colors.white54),
                      ),
                    )
                  : ListView.separated(
                      itemCount: visible.length,
                      separatorBuilder: (_, __) => const Divider(height: 1),
                      itemBuilder: (context, index) =>
                          _buildNodeRow(visible[index]),
                    ),
            ),
          ],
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

  Widget _buildRunHeader(String label, RunRecordModel run, Color color) {
    return Row(
      children: [
        SizedBox(
          width: 36,
          child: Text(
            label,
            style: const TextStyle(fontSize: 11, color: Colors.white54),
          ),
        ),
        Text(
          _statusLabel(run.status),
          style: TextStyle(
            fontSize: 12,
            color: color,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(width: 10),
        Text(
          _time(run.startedAt),
          style: const TextStyle(
            fontSize: 11,
            color: Colors.white54,
            fontFamily: 'monospace',
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            run.runId,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontSize: 10,
              color: Colors.white38,
              fontFamily: 'monospace',
            ),
          ),
        ),
        if (run.error != null)
          Flexible(
            child: Text(
              run.error!,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 10, color: Color(0xFFFF8A80)),
            ),
          ),
      ],
    );
  }

  Widget _buildNodeRow(_NodeCompare row) {
    final currentColor = _statusColor(row.current?.status);
    final previousColor = _statusColor(row.previous?.status);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(
                row.changed ? Icons.change_circle_outlined : Icons.check,
                size: 15,
                color: row.changed
                    ? const Color(0xFFE3B341)
                    : const Color(0xFF3FB950),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  row.node.title.isEmpty ? row.node.typeKey : row.node.title,
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              Text(
                row.node.typeKey,
                style: const TextStyle(
                  fontSize: 10,
                  color: Colors.white38,
                  fontFamily: 'monospace',
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: _buildSide('上次', row.previous, previousColor)),
              const SizedBox(width: 12),
              Expanded(child: _buildSide('本次', row.current, currentColor)),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildSide(String label, NodeRunStateModel? state, Color color) {
    final output = state?.output;
    return Container(
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(
        color: const Color(0xFF11161E),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: color.withValues(alpha: 0.25)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text(
                label,
                style: const TextStyle(fontSize: 10, color: Colors.white38),
              ),
              const Spacer(),
              Text(
                state == null ? '未包含' : _statusLabel(state.status),
                style: TextStyle(fontSize: 11, color: color),
              ),
            ],
          ),
          if (state?.error != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                state!.error!,
                style: const TextStyle(fontSize: 10, color: Color(0xFFFF8A80)),
              ),
            ),
          if (output != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                _preview(output),
                maxLines: 4,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 10,
                  fontFamily: 'monospace',
                  color: Color(0xFFB8C7DB),
                ),
              ),
            )
          else
            const Padding(
              padding: EdgeInsets.only(top: 6),
              child: Text(
                '无输出',
                style: TextStyle(fontSize: 10, color: Colors.white24),
              ),
            ),
        ],
      ),
    );
  }

  static String _preview(Object? value) {
    if (value == null) return '';
    if (value is String) return value;
    try {
      return jsonEncode(value);
    } catch (_) {
      return value.toString();
    }
  }

  static String _statusLabel(String? status) {
    return switch (status) {
      'running' => '运行中',
      'completed' => '已完成',
      'failed' => '失败',
      'skipped' => '跳过',
      'pending' => '待执行',
      'paused' => '暂停',
      'stopped' => '已停止',
      null => '未包含',
      _ => status,
    };
  }

  static Color _statusColor(String? status) {
    return switch (status) {
      'running' => const Color(0xFF4C8DFF),
      'completed' => const Color(0xFF3FB950),
      'failed' => const Color(0xFFF85149),
      'skipped' => const Color(0xFFE3B341),
      'paused' => const Color(0xFFE3B341),
      'stopped' => const Color(0xFF9AA4B2),
      _ => const Color(0xFF8FA3BF),
    };
  }

  static String _time(String value) {
    final parsed = DateTime.tryParse(value);
    if (parsed == null) return value;
    final local = parsed.toLocal();
    String two(int number) => number.toString().padLeft(2, '0');
    return '${two(local.month)}-${two(local.day)} '
        '${two(local.hour)}:${two(local.minute)}:${two(local.second)}';
  }
}

class _NodeCompare {
  const _NodeCompare({
    required this.node,
    required this.current,
    required this.previous,
  });

  final NodeReadModel node;
  final NodeRunStateModel? current;
  final NodeRunStateModel? previous;

  bool get changed =>
      current?.status != previous?.status ||
      current?.error != previous?.error ||
      _canonical(current?.output) != _canonical(previous?.output);

  static String _canonical(Object? value) {
    if (value == null) return '';
    if (value is String) return value;
    try {
      return const JsonEncoder.withIndent('').convert(value);
    } catch (_) {
      return value.toString();
    }
  }
}
