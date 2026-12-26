import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';

/// Planner-backed natural-language authoring panel.
class AuthoringPanelDialog extends StatefulWidget {
  const AuthoringPanelDialog({
    super.key,
    required this.api,
    required this.task,
    required this.workflow,
    this.onApplied,
  });

  final DataMartenApi api;
  final TaskSummary task;
  final WorkflowReadModel workflow;
  final ValueChanged<int>? onApplied;

  @override
  State<AuthoringPanelDialog> createState() => _AuthoringPanelDialogState();
}

class _AuthoringPanelDialogState extends State<AuthoringPanelDialog> {
  final TextEditingController _goal = TextEditingController();
  AuthoringPlanSessionModel? _plan;
  String? _diffText;
  String? _status;
  String? _error;
  bool _planning = false;
  bool _applying = false;
  bool _undoing = false;
  bool _applied = false;

  @override
  void dispose() {
    _goal.dispose();
    super.dispose();
  }

  Future<void> _generatePlan() async {
    final goal = _goal.text.trim();
    if (goal.isEmpty || _planning) return;
    setState(() {
      _planning = true;
      _error = null;
      _status = null;
      _applied = false;
      _diffText = null;
    });
    try {
      final plan = await widget.api.planAuthoring(
        widget.task.id,
        goal: goal,
        workflowId: widget.workflow.workflowId,
      );
      if (!mounted) return;
      setState(() {
        _plan = plan;
        _status = '计划已生成，尚未写入流程。';
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = _errorMessage(error));
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _planning = false);
    }
  }

  Future<void> _applyPlan() async {
    final plan = _plan;
    if (plan == null || _applying || _applied) return;
    setState(() {
      _applying = true;
      _error = null;
    });
    try {
      final result = await widget.api.applyAuthoring(
        widget.task.id,
        planId: plan.planId,
        expectedRevision: plan.expectedRevision,
      );
      if (!mounted) return;
      setState(() {
        _applied = true;
        _diffText = result.diffText;
        _status = '已应用，流程 revision = ${result.revision}。';
      });
      widget.onApplied?.call(result.revision);
    } on ApiException catch (error) {
      if (mounted) {
        setState(() => _error = _errorMessage(error));
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _applying = false);
    }
  }

  Future<void> _undoRound() async {
    if (_undoing) return;
    setState(() {
      _undoing = true;
      _error = null;
    });
    try {
      final result = await widget.api.undoAuthoring(
        widget.task.id,
        workflowId: widget.workflow.workflowId,
      );
      if (!mounted) return;
      setState(() {
        _applied = false;
        _plan = null;
        _diffText = result.diffText;
        _status = '已撤销上一轮，流程 revision = ${result.revision}。';
      });
      widget.onApplied?.call(result.revision);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = _errorMessage(error));
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _undoing = false);
    }
  }

  String _errorMessage(ApiException error) {
    return switch (error.code) {
      'authoring-not-configured' =>
        '当前 DataMarten 服务没有注入 LLM runtime。请通过 Harness adapter '
            '的 editor API 使用 AI 编排，或为独立 serve 注入 AgentRuntime。',
      'revision-conflict' => '流程在生成计划后已被修改。请重新生成计划，再应用。',
      'authoring-no-round' => '当前没有可撤销的 AI 操作轮次。',
      'plan-repair-failed' => '计划未能通过校验/修复：${error.message}',
      _ => error.message,
    };
  }

  @override
  Widget build(BuildContext context) {
    final busy = _planning || _applying || _undoing;
    return AlertDialog(
      title: Row(
        children: [
          const Icon(Icons.auto_awesome, size: 20),
          const SizedBox(width: 8),
          Expanded(child: Text('AI 编排 · ${widget.task.name}')),
          Text(
            widget.workflow.name,
            style: const TextStyle(fontSize: 11, color: Colors.white38),
          ),
        ],
      ),
      content: SizedBox(
        width: 840,
        height: 620,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            TextField(
              controller: _goal,
              maxLines: 3,
              minLines: 2,
              enabled: !busy,
              decoration: const InputDecoration(
                labelText: '描述目标',
                hintText: '例如：请求接口，把返回内容写入 result 表',
                border: OutlineInputBorder(),
                alignLabelWithHint: true,
              ),
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                FilledButton.icon(
                  onPressed: busy ? null : _generatePlan,
                  icon: _planning
                      ? const SizedBox(
                          width: 14,
                          height: 14,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.auto_awesome, size: 16),
                  label: Text(_planning ? '规划中…' : '生成计划'),
                ),
                const SizedBox(width: 8),
                OutlinedButton.icon(
                  onPressed: busy ? null : _undoRound,
                  icon: const Icon(Icons.undo, size: 16),
                  label: Text(_undoing ? '撤销中…' : '撤销最近一轮'),
                ),
                const Spacer(),
                if (_status != null)
                  Flexible(
                    child: Text(
                      _status!,
                      textAlign: TextAlign.right,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 10,
                        color: Colors.white54,
                      ),
                    ),
                  ),
              ],
            ),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.all(8),
                decoration: BoxDecoration(
                  color: const Color(0x1AF85149),
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(color: const Color(0x55F85149)),
                ),
                child: Text(
                  _error!,
                  style: const TextStyle(
                    fontSize: 10,
                    color: Color(0xFFF85149),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 10),
            Expanded(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(child: _buildPlanPane()),
                  const VerticalDivider(width: 16),
                  Expanded(child: _buildDiffPane()),
                ],
              ),
            ),
          ],
        ),
      ),
      actions: [
        if (_plan != null && !_applied)
          FilledButton.icon(
            onPressed: busy ? null : _applyPlan,
            icon: _applying
                ? const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.play_arrow, size: 16),
            label: Text(_applying ? '应用中…' : '应用计划'),
          ),
        TextButton(
          onPressed: busy ? null : () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    );
  }

  Widget _buildPlanPane() {
    final plan = _plan;
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: const Color(0xFF0F141B),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: Colors.white10),
      ),
      child: plan == null
          ? const Center(
              child: Text(
                '生成计划后会在这里显示步骤；此阶段不会写入流程。',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 11, color: Colors.white38),
              ),
            )
          : ListView(
              children: [
                Text(
                  plan.plan.summary,
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  '${plan.plan.steps.length} 步 · '
                  '${plan.commandCount} 条命令 · '
                  '预计 revision ${plan.expectedRevision} → '
                  '${plan.expectedRevision + 1}',
                  style: const TextStyle(fontSize: 10, color: Colors.white38),
                ),
                if (plan.attempts > 1)
                  Text(
                    '规划/修复轮次：${plan.attempts}',
                    style: const TextStyle(
                      fontSize: 10,
                      color: Color(0xFFE3B341),
                    ),
                  ),
                const Divider(height: 16),
                for (var index = 0; index < plan.plan.steps.length; index += 1)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${index + 1}. ${plan.plan.steps[index].title}',
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        Text(
                          plan.plan.steps[index].typeKey,
                          style: const TextStyle(
                            fontSize: 9,
                            fontFamily: 'monospace',
                            color: Color(0xFF4C8DFF),
                          ),
                        ),
                        Text(
                          plan.plan.steps[index].reason,
                          style: const TextStyle(
                            fontSize: 10,
                            color: Colors.white54,
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
    );
  }

  Widget _buildDiffPane() {
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: const Color(0xFF0F141B),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: Colors.white10),
      ),
      child: _diffText == null || _diffText!.isEmpty
          ? Center(
              child: Text(
                _plan == null
                    ? 'diff 预览会随计划显示。'
                    : _plan!.previewDiffText.isEmpty
                    ? '计划不包含可见变更。'
                    : _plan!.previewDiffText,
                style: const TextStyle(
                  fontSize: 10,
                  fontFamily: 'monospace',
                  color: Colors.white54,
                ),
              ),
            )
          : SingleChildScrollView(
              child: SelectableText(
                _diffText!,
                style: const TextStyle(
                  fontSize: 10,
                  height: 1.4,
                  fontFamily: 'monospace',
                  color: Color(0xFFB8C7DB),
                ),
              ),
            ),
    );
  }
}
