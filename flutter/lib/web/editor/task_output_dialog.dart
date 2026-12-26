import 'dart:convert';

import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';

/// Read-only output of a task's latest run.
class TaskOutputDialog extends StatefulWidget {
  const TaskOutputDialog({super.key, required this.api, required this.task});

  final DataMartenApi api;
  final TaskSummary task;

  @override
  State<TaskOutputDialog> createState() => _TaskOutputDialogState();
}

class _TaskOutputDialogState extends State<TaskOutputDialog> {
  RunRecordModel? _run;
  WorkflowReadModel? _workflow;
  bool _loading = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final runId = widget.task.lastRunId;
    if (runId == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final run = await widget.api.getRun(runId);
      final workflow = await widget.api.getWorkflow(
        widget.task.id,
        run.workflowId,
      );
      if (!mounted) return;
      setState(() {
        _run = run;
        _workflow = workflow;
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final run = _run;
    return AlertDialog(
      title: Row(
        children: [
          Expanded(child: Text('任务输出 · ${widget.task.name}')),
          IconButton(
            tooltip: '刷新',
            onPressed: _loading ? null : _load,
            icon: const Icon(Icons.refresh, size: 18),
          ),
        ],
      ),
      content: SizedBox(width: 760, height: 540, child: _buildBody(run)),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    );
  }

  Widget _buildBody(RunRecordModel? run) {
    if (_error != null) {
      return Center(
        child: Text(
          _error!,
          style: const TextStyle(fontSize: 12, color: Color(0xFFFF8A80)),
        ),
      );
    }
    if (_loading && run == null) {
      return const Center(
        child: SizedBox(
          width: 20,
          height: 20,
          child: CircularProgressIndicator(strokeWidth: 2),
        ),
      );
    }
    if (run == null) {
      return const Center(
        child: Text(
          '还没有运行记录',
          style: TextStyle(fontSize: 12, color: Colors.white38),
        ),
      );
    }
    final workflow = _workflow;
    final color = _statusColor(run.status);
    final taskOutput = _taskOutput(run, workflow);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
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
                  Text(
                    _statusLabel(run.status),
                    style: TextStyle(
                      fontSize: 13,
                      color: color,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Text(
                    _time(run.startedAt),
                    style: const TextStyle(
                      fontSize: 11,
                      color: Colors.white54,
                      fontFamily: 'monospace',
                    ),
                  ),
                  const Spacer(),
                  Text(
                    run.runId,
                    style: const TextStyle(
                      fontSize: 10,
                      color: Colors.white38,
                      fontFamily: 'monospace',
                    ),
                  ),
                ],
              ),
              if (run.error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Text(
                    run.error!,
                    style: const TextStyle(
                      fontSize: 11,
                      color: Color(0xFFFF8A80),
                    ),
                  ),
                ),
            ],
          ),
        ),
        if (taskOutput != null) ...[
          const SizedBox(height: 8),
          Expanded(
            child: Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: const Color(0xFF0F141B),
                borderRadius: BorderRadius.circular(6),
                border: Border.all(color: const Color(0xFF2B3442)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    '任务输出参数',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: Colors.white70,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Expanded(
                    child: SingleChildScrollView(
                      child: SelectableText(
                        _formatOutput(taskOutput),
                        style: const TextStyle(
                          fontSize: 10,
                          height: 1.4,
                          fontFamily: 'monospace',
                          color: Color(0xFFB8C7DB),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ] else ...[
          const SizedBox(height: 8),
          Expanded(
            child: Center(
              child: Text(
                widget.task.outputParams.isEmpty ? '该任务未定义输出参数' : '暂无任务输出参数结果',
                style: const TextStyle(fontSize: 12, color: Colors.white38),
              ),
            ),
          ),
        ],
      ],
    );
  }

  Map<String, Object?>? _taskOutput(
    RunRecordModel run,
    WorkflowReadModel? workflow,
  ) {
    if (workflow == null || widget.task.outputParams.isEmpty) return null;
    Map<String, Object?>? selected;
    var selectedTime = '';
    for (final node in workflow.nodes) {
      if (node.typeKey != 'flow.output') continue;
      final state = run.nodeState(node.id);
      if (state == null || state.status != 'completed') continue;
      final output = state.output;
      if (output is! Map) continue;
      final finishedAt = state.finishedAt ?? '';
      if (selected == null || finishedAt.compareTo(selectedTime) >= 0) {
        selected = {
          for (final entry in output.entries) entry.key.toString(): entry.value,
        };
        selectedTime = finishedAt;
      }
    }
    if (selected == null) return null;
    final assigned = selected;
    return {
      for (final param in widget.task.outputParams)
        param.name: assigned[param.name],
    };
  }

  static String _formatOutput(Object? value) {
    String text;
    try {
      text = const JsonEncoder.withIndent('  ').convert(value);
    } catch (_) {
      text = value.toString();
    }
    const limit = 3000;
    return text.length > limit ? '${text.substring(0, limit)}\n…（已截断）' : text;
  }

  static String _statusLabel(String status) {
    return switch (status) {
      'running' => '运行中',
      'completed' => '已完成',
      'failed' => '失败',
      'paused' => '暂停',
      'stopped' => '已停止',
      'skipped' => '跳过',
      'pending' => '待执行',
      _ => status,
    };
  }

  static Color _statusColor(String status) {
    return switch (status) {
      'running' => const Color(0xFF4C8DFF),
      'completed' => const Color(0xFF3FB950),
      'failed' => const Color(0xFFFF8A80),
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
