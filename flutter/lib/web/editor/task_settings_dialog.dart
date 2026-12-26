import 'dart:async';
import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'api_client.dart';
import 'file_download.dart';
import 'inline_param_tree_editor.dart';
import 'issue_timeline_dialog.dart';
import 'models.dart';
import 'script_migration_draft.dart';

/// dataC-style task settings: basic info, input params and output params.
class TaskSettingsDialog extends StatefulWidget {
  const TaskSettingsDialog({
    super.key,
    required this.api,
    required this.task,
    this.capabilities = const <CapabilitySummary>[],
    this.onChanged,
    this.onRepairNode,
  });

  final DataMartenApi api;
  final TaskSummary task;
  final List<CapabilitySummary> capabilities;
  final ValueChanged<TaskSummary>? onChanged;
  final ValueChanged<String>? onRepairNode;

  @override
  State<TaskSettingsDialog> createState() => _TaskSettingsDialogState();
}

class _TaskSettingsDialogState extends State<TaskSettingsDialog> {
  late TaskSummary _task = widget.task;
  late final TextEditingController _name = TextEditingController(
    text: widget.task.name,
  );
  late final TextEditingController _title = TextEditingController(
    text: widget.task.title ?? '',
  );
  late final TextEditingController _description = TextEditingController(
    text: widget.task.description ?? '',
  );
  late bool _showBrowserWindow = _task.showBrowserWindow;
  late bool _isolatedBrowser = _task.isolatedBrowser;
  bool _saving = false;
  bool _resolvingIssue = false;
  bool _reportCopied = false;
  bool _retryingTables = false;
  int _retryCompleted = 0;
  int _retryTotal = 0;
  int _issuePage = 0;
  static const int _issuePageSize = 10;
  String? _issueWorkflowFilter;
  String? _issueTypeFilter;

  List<TaskImportIssueModel> get _filteredIssues => _task.importIssues
      .where(
        (issue) =>
            (_issueWorkflowFilter == null ||
                issue.workflowName == _issueWorkflowFilter) &&
            (_issueTypeFilter == null || issue.typeKey == _issueTypeFilter),
      )
      .toList();

  int get _issuePageCount {
    final filtered = _filteredIssues;
    if (filtered.isEmpty) return 1;
    return (filtered.length + _issuePageSize - 1) ~/ _issuePageSize;
  }

  int get _issuePageIndex {
    final last = _issuePageCount - 1;
    if (_issuePage < 0) return 0;
    return _issuePage > last ? last : _issuePage;
  }

  List<String> get _issueWorkflows {
    final values = _task.importIssues
        .map((issue) => issue.workflowName)
        .toSet()
        .toList();
    values.sort();
    return values;
  }

  List<String> get _issueTypes {
    final values = _task.importIssues
        .map((issue) => issue.typeKey)
        .toSet()
        .toList();
    values.sort();
    return values;
  }

  List<int> get _filteredIssueIndexes {
    final indexes = _task.importIssues
        .asMap()
        .entries
        .where(
          (entry) =>
              (_issueWorkflowFilter == null ||
                  entry.value.workflowName == _issueWorkflowFilter) &&
              (_issueTypeFilter == null ||
                  entry.value.typeKey == _issueTypeFilter),
        )
        .map((entry) => entry.key)
        .toList()
        .reversed
        .toList();
    return indexes;
  }

  List<MapEntry<int, TaskImportIssueModel>> get _pagedIssues {
    final start = _issuePageIndex * _issuePageSize;
    final filtered = _task.importIssues.asMap().entries.where(
      (entry) =>
          (_issueWorkflowFilter == null ||
              entry.value.workflowName == _issueWorkflowFilter) &&
          (_issueTypeFilter == null || entry.value.typeKey == _issueTypeFilter),
    );
    return filtered.skip(start).take(_issuePageSize).toList();
  }

  @override
  void dispose() {
    _name.dispose();
    _title.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _saveTaskParams({
    List<Map<String, Object?>>? inputParams,
    List<Map<String, Object?>>? outputParams,
  }) async {
    try {
      final updated = await widget.api.updateTask(
        _task.id,
        inputParams: inputParams,
        outputParams: outputParams,
      );
      if (!mounted) return;
      setState(() => _task = updated);
      widget.onChanged?.call(updated);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.sizeOf(context);
    final contentWidth = (media.width - 120).clamp(600.0, 820.0).toDouble();
    final contentHeight = (media.height - 180).clamp(480.0, 600.0).toDouble();
    return AlertDialog(
      title: const Row(
        children: [
          Icon(Icons.settings, size: 20),
          SizedBox(width: 8),
          Text('任务设置'),
        ],
      ),
      content: SizedBox(
        width: contentWidth,
        height: contentHeight,
        child: SingleChildScrollView(
          padding: const EdgeInsets.only(right: 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const _SectionTitle('基本信息'),
              TextField(
                controller: _name,
                decoration: const InputDecoration(
                  labelText: '标识名称',
                  helperText: '用于 CLI 和 API 定位任务，建议使用英文/拼音',
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _title,
                decoration: const InputDecoration(
                  labelText: '显示标题（可选）',
                  helperText: '仅用于界面展示，不改变 CLI 标识名称',
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _description,
                maxLines: 2,
                decoration: const InputDecoration(
                  labelText: '任务描述（可选）',
                  helperText: '简要说明任务用途，便于在任务列表中识别',
                ),
              ),
              const SizedBox(height: 18),
              const Divider(height: 1),
              const SizedBox(height: 12),
              const _SectionTitle('Playwright 浏览器'),
              SwitchListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: const Text('显示浏览器窗口'),
                subtitle: const Text('关闭后所有 Playwright 节点以无头模式运行'),
                value: _showBrowserWindow,
                onChanged: (value) =>
                    setState(() => _showBrowserWindow = value),
              ),
              SwitchListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: const Text('隔离的会话'),
                subtitle: const Text('为当前任务使用独立浏览器 profile 目录'),
                value: _isolatedBrowser,
                onChanged: (value) => setState(() => _isolatedBrowser = value),
              ),
              const SizedBox(height: 12),
              const Divider(height: 1),
              const SizedBox(height: 12),
              InlineParamTreeEditor(
                key: ValueKey(
                  '${_task.id}:taskInputParams:${_task.inputParams.length}',
                ),
                label: '任务输入参数',
                emptyText: '暂无任务输入参数；运行开始时按这里的默认值注入上下文。',
                nodeId: _task.id,
                path: 'inputParams',
                children: _task.inputParams,
                inputMode: true,
                onChanged: (children) =>
                    unawaited(_saveTaskParams(inputParams: children)),
              ),
              const SizedBox(height: 14),
              InlineParamTreeEditor(
                key: ValueKey(
                  '${_task.id}:taskOutputParams:${_task.outputParams.length}',
                ),
                label: '任务输出参数',
                emptyText: '暂无任务输出参数；输出节点按这里赋值。',
                nodeId: _task.id,
                path: 'outputParams',
                children: _task.outputParams,
                onChanged: (children) =>
                    unawaited(_saveTaskParams(outputParams: children)),
              ),
              if (_task.importReport != null) ...[
                const SizedBox(height: 18),
                const Divider(height: 1),
                const SizedBox(height: 12),
                const _SectionTitle('导入报告'),
                Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: const Color(0xFF0F141B),
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: Colors.white10),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '来源 ${_task.importReport!.sourceName} · '
                        '${_task.importReport!.workflowCount} 个流程 · '
                        '${_task.importReport!.nodeCount} 个节点',
                        style: const TextStyle(
                          fontSize: 11,
                          color: Colors.white70,
                        ),
                      ),
                      if (_task.importReport!.skippedNodes.isNotEmpty)
                        Text(
                          '跳过 ${_task.importReport!.skippedNodes.length} 个节点',
                          style: const TextStyle(
                            fontSize: 10,
                            color: Color(0xFFE3B341),
                          ),
                        ),
                      if (_task.importReport!.tables.isNotEmpty)
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                '导入 ${_task.importReport!.tables.length} 张表，'
                                '共 ${_task.importReport!.tables.fold<int>(0, (sum, table) => sum + table.rows)} 条记录',
                                style: const TextStyle(
                                  fontSize: 10,
                                  color: Colors.white54,
                                ),
                              ),
                            ),
                            TextButton(
                              onPressed: _showTableValidation,
                              child: Text(
                                _task.importReport!.tables.every(
                                      (table) =>
                                          table.rowCountMatches &&
                                          table.schemaMatch,
                                    )
                                    ? '校验通过'
                                    : '校验有差异',
                                style: TextStyle(
                                  fontSize: 10,
                                  color:
                                      _task.importReport!.tables.every(
                                        (table) =>
                                            table.rowCountMatches &&
                                            table.schemaMatch,
                                      )
                                      ? const Color(0xFF3FB950)
                                      : const Color(0xFFE3B341),
                                ),
                              ),
                            ),
                          ],
                        ),
                      const SizedBox(height: 6),
                      Row(
                        children: [
                          TextButton.icon(
                            onPressed: _copyImportReport,
                            icon: Icon(
                              _reportCopied ? Icons.check : Icons.copy,
                              size: 14,
                            ),
                            label: Text(
                              _reportCopied ? '已复制' : '复制报告',
                              style: const TextStyle(fontSize: 10),
                            ),
                          ),
                          PopupMenuButton<String>(
                            tooltip: '导出报告',
                            onSelected: (value) {
                              if (value == 'json') {
                                _downloadImportReport();
                              } else if (value == 'html') {
                                _exportImportHtml();
                              } else if (value == 'print') {
                                _printImportReport();
                              }
                            },
                            itemBuilder: (context) => const [
                              PopupMenuItem(
                                value: 'json',
                                child: Text('下载 JSON'),
                              ),
                              PopupMenuItem(
                                value: 'html',
                                child: Text('下载 HTML'),
                              ),
                              PopupMenuItem(
                                value: 'print',
                                child: Text('打印 / 保存为 PDF'),
                              ),
                            ],
                            child: const Padding(
                              padding: EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 8,
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(Icons.download, size: 14),
                                  SizedBox(width: 4),
                                  Text('导出报告', style: TextStyle(fontSize: 10)),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                      if (_task.importReport!.tableDefinitions.isNotEmpty)
                        Align(
                          alignment: Alignment.centerLeft,
                          child: TextButton.icon(
                            onPressed: _retryingTables
                                ? null
                                : _retryTableImport,
                            icon: Icon(
                              _retryingTables
                                  ? Icons.hourglass_top
                                  : Icons.upload_file,
                              size: 14,
                            ),
                            label: Text(
                              _retryingTables
                                  ? '导入中 '
                                        '$_retryCompleted / $_retryTotal'
                                  : '重新导入数据表',
                              style: const TextStyle(fontSize: 10),
                            ),
                          ),
                        ),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: TextButton.icon(
                          onPressed: _resolvingIssue ? null : _updateFromImport,
                          icon: const Icon(Icons.sync, size: 14),
                          label: const Text(
                            '更新导入内容',
                            style: TextStyle(fontSize: 10),
                          ),
                        ),
                      ),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: TextButton.icon(
                          onPressed: _resolvingIssue
                              ? null
                              : _showSourceComparison,
                          icon: const Icon(Icons.compare_arrows, size: 14),
                          label: const Text(
                            '来源对比',
                            style: TextStyle(fontSize: 10),
                          ),
                        ),
                      ),
                      if (_task.canUndoImport)
                        Align(
                          alignment: Alignment.centerLeft,
                          child: Wrap(
                            spacing: 4,
                            children: [
                              TextButton.icon(
                                onPressed: _resolvingIssue
                                    ? null
                                    : _undoImportUpdate,
                                icon: const Icon(Icons.undo, size: 14),
                                label: Text(
                                  '撤销上次更新'
                                  '${_task.importBackupCount > 1 ? '（${_task.importBackupCount} 步）' : ''}'
                                  '${_task.importBackupAt == null ? '' : ' · ${_formatBackupTime(_task.importBackupAt!)}'}',
                                  style: const TextStyle(fontSize: 10),
                                ),
                              ),
                              TextButton.icon(
                                onPressed: _resolvingIssue
                                    ? null
                                    : _showUndoHistory,
                                icon: const Icon(Icons.history, size: 14),
                                label: const Text(
                                  '撤销历史',
                                  style: TextStyle(fontSize: 10),
                                ),
                              ),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
              ],
              if (_task.importIssues.isNotEmpty) ...[
                const SizedBox(height: 18),
                const Divider(height: 1),
                const SizedBox(height: 12),
                Row(
                  children: [
                    const Expanded(child: _SectionTitle('导入待修复')),
                    if (_task.canUndoImportIssue)
                      PopupMenuButton<String>(
                        tooltip: '撤销待修复操作',
                        enabled: !_resolvingIssue,
                        onSelected: (value) {
                          if (value == 'latest') {
                            _undoIssueOperation();
                          } else if (value == 'batch') {
                            _showBatchUndoIssue();
                          } else if (value.startsWith('i:')) {
                            _undoIssueOperation(
                              index: int.tryParse(value.substring(2)),
                            );
                          }
                        },
                        itemBuilder: (context) => [
                          PopupMenuItem(
                            value: 'latest',
                            child: Text(
                              _task.importIssueBackupHistory.isEmpty
                                  ? '撤销最近一次'
                                  : '撤销最近一次 · '
                                        '${_task.importIssueBackupHistory.last.reason}',
                            ),
                          ),
                          if (_task.importIssueBackupHistory.length > 1) ...[
                            const PopupMenuItem(
                              value: 'batch',
                              child: Text('批量撤销最近多步…'),
                            ),
                            const PopupMenuDivider(),
                            for (
                              var index =
                                  _task.importIssueBackupHistory.length - 1;
                              index >= 0;
                              index -= 1
                            )
                              PopupMenuItem(
                                value: 'i:$index',
                                child: Text(
                                  '${_formatBackupTime(_task.importIssueBackupHistory[index].createdAt)} · '
                                  '${_task.importIssueBackupHistory[index].reason}',
                                ),
                              ),
                          ],
                        ],
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 8,
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(Icons.undo, size: 14),
                              const SizedBox(width: 4),
                              Text(
                                _task.importIssueBackupCount > 1
                                    ? '撤销操作'
                                          '（${_task.importIssueBackupCount}）'
                                    : '撤销操作',
                                style: const TextStyle(fontSize: 10),
                              ),
                            ],
                          ),
                        ),
                      ),
                    if (_task.canUndoImportIssue)
                      IconButton(
                        tooltip: '操作时间线',
                        visualDensity: VisualDensity.compact,
                        onPressed: _resolvingIssue ? null : _showIssueTimeline,
                        icon: const Icon(Icons.history, size: 16),
                      ),
                    PopupMenuButton<String>(
                      tooltip: '批量处理',
                      enabled: !_resolvingIssue,
                      onSelected: (value) {
                        if (value == 'placeholder') {
                          _createAllPlaceholders();
                        } else if (value == 'clear') {
                          _clearIssues();
                        } else if (value == 'placeholder-filtered') {
                          _createFilteredPlaceholders();
                        } else if (value == 'clear-filtered') {
                          _dismissFilteredIssues();
                        }
                      },
                      itemBuilder: (context) => [
                        if (_issueWorkflowFilter != null ||
                            _issueTypeFilter != null) ...[
                          PopupMenuItem(
                            value: 'placeholder-filtered',
                            enabled:
                                !_resolvingIssue && _filteredIssues.isNotEmpty,
                            child: Text(
                              '创建筛选结果占位节点'
                              '（${_filteredIssues.length}）',
                            ),
                          ),
                          PopupMenuItem(
                            value: 'clear-filtered',
                            enabled:
                                !_resolvingIssue && _filteredIssues.isNotEmpty,
                            child: Text(
                              '标记筛选结果已处理'
                              '（${_filteredIssues.length}）',
                            ),
                          ),
                          const PopupMenuDivider(),
                        ],
                        const PopupMenuItem(
                          value: 'placeholder',
                          child: Text('全部创建占位节点'),
                        ),
                        const PopupMenuItem(
                          value: 'clear',
                          child: Text('全部标记已处理'),
                        ),
                      ],
                      child: const Padding(
                        padding: EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 6,
                        ),
                        child: Text('批量处理', style: TextStyle(fontSize: 10)),
                      ),
                    ),
                  ],
                ),
                const Text(
                  '以下节点在旧版导入时没有对应能力，需要手工重建：',
                  style: TextStyle(fontSize: 11, color: Colors.white54),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    SizedBox(
                      width: 180,
                      child: DropdownButtonFormField<String>(
                        key: ValueKey('issue-wf:${_issueWorkflowFilter ?? ''}'),
                        initialValue: _issueWorkflowFilter ?? '',
                        isDense: true,
                        decoration: const InputDecoration(
                          labelText: '流程',
                          isDense: true,
                          border: OutlineInputBorder(),
                        ),
                        items: [
                          const DropdownMenuItem(
                            value: '',
                            child: Text('全部流程'),
                          ),
                          for (final workflow in _issueWorkflows)
                            DropdownMenuItem(
                              value: workflow,
                              child: Text(
                                workflow,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                        ],
                        onChanged: (value) => setState(() {
                          _issueWorkflowFilter = value == null || value.isEmpty
                              ? null
                              : value;
                          _issuePage = 0;
                        }),
                      ),
                    ),
                    SizedBox(
                      width: 240,
                      child: DropdownButtonFormField<String>(
                        key: ValueKey('issue-type:${_issueTypeFilter ?? ''}'),
                        initialValue: _issueTypeFilter ?? '',
                        isDense: true,
                        decoration: const InputDecoration(
                          labelText: '类型',
                          isDense: true,
                          border: OutlineInputBorder(),
                        ),
                        items: [
                          const DropdownMenuItem(
                            value: '',
                            child: Text('全部类型'),
                          ),
                          for (final type in _issueTypes)
                            DropdownMenuItem(
                              value: type,
                              child: Text(
                                type,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontSize: 10,
                                  fontFamily: 'monospace',
                                ),
                              ),
                            ),
                        ],
                        onChanged: (value) => setState(() {
                          _issueTypeFilter = value == null || value.isEmpty
                              ? null
                              : value;
                          _issuePage = 0;
                        }),
                      ),
                    ),
                    Text(
                      '匹配 ${_filteredIssues.length} 条',
                      style: const TextStyle(
                        fontSize: 10,
                        color: Colors.white38,
                      ),
                    ),
                    if (_issueWorkflowFilter != null ||
                        _issueTypeFilter != null)
                      TextButton(
                        onPressed: () => setState(() {
                          _issueWorkflowFilter = null;
                          _issueTypeFilter = null;
                          _issuePage = 0;
                        }),
                        child: const Text(
                          '清除筛选',
                          style: TextStyle(fontSize: 10),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 6),
                Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: const Color(0xFF0F141B),
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: const Color(0x55E3B341)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (_filteredIssues.isEmpty)
                        const Padding(
                          padding: EdgeInsets.all(4),
                          child: Text(
                            '没有匹配的待修复记录',
                            style: TextStyle(
                              fontSize: 10,
                              color: Colors.white38,
                            ),
                          ),
                        ),
                      for (final entry in _pagedIssues)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 2),
                          child: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  '${entry.value.workflowName} / '
                                  '${entry.value.nodeName}'
                                  ' · ${entry.value.typeKey}',
                                  style: const TextStyle(
                                    fontSize: 10,
                                    color: Color(0xFFE3B341),
                                  ),
                                ),
                              ),
                              if (entry.value.details != null)
                                IconButton(
                                  tooltip: '查看旧节点信息',
                                  visualDensity: VisualDensity.compact,
                                  onPressed: () => _showIssueDetails(
                                    entry.value.details!,
                                    index: entry.key,
                                    typeKey: entry.value.typeKey,
                                    nodeName: entry.value.nodeName,
                                  ),
                                  icon: const Icon(
                                    Icons.info_outline,
                                    size: 14,
                                  ),
                                ),
                              IconButton(
                                tooltip: '选择能力创建占位节点',
                                visualDensity: VisualDensity.compact,
                                onPressed: _resolvingIssue
                                    ? null
                                    : () => _choosePlaceholder(entry.key),
                                icon: const Icon(
                                  Icons.add_box_outlined,
                                  size: 14,
                                ),
                              ),
                              IconButton(
                                tooltip: '标记已处理',
                                visualDensity: VisualDensity.compact,
                                onPressed: _resolvingIssue
                                    ? null
                                    : () => _resolveIssue(entry.key, 'dismiss'),
                                icon: const Icon(Icons.check, size: 14),
                              ),
                            ],
                          ),
                        ),
                      if (_filteredIssues.length > _issuePageSize)
                        Row(
                          children: [
                            Text(
                              '第 ${_issuePageIndex + 1} / '
                              '$_issuePageCount 页 · '
                              '共 ${_filteredIssues.length} 条',
                              style: const TextStyle(
                                fontSize: 10,
                                color: Colors.white38,
                              ),
                            ),
                            const Spacer(),
                            IconButton(
                              tooltip: '上一页',
                              visualDensity: VisualDensity.compact,
                              onPressed: _issuePageIndex == 0
                                  ? null
                                  : () => setState(
                                      () => _issuePage = _issuePageIndex - 1,
                                    ),
                              icon: const Icon(Icons.chevron_left, size: 16),
                            ),
                            IconButton(
                              tooltip: '下一页',
                              visualDensity: VisualDensity.compact,
                              onPressed: _issuePageIndex >= _issuePageCount - 1
                                  ? null
                                  : () => setState(
                                      () => _issuePage = _issuePageIndex + 1,
                                    ),
                              icon: const Icon(Icons.chevron_right, size: 16),
                            ),
                          ],
                        ),
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: _saving ? null : () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: _saving ? null : _save,
          child: Text(_saving ? '保存中…' : '保存'),
        ),
      ],
    );
  }

  Future<void> _showIssueDetails(
    String details, {
    required int index,
    required String typeKey,
    required String nodeName,
  }) async {
    final migrate = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('旧节点信息'),
        content: SizedBox(
          width: 560,
          height: 360,
          child: SingleChildScrollView(
            child: SelectableText(
              details,
              style: const TextStyle(
                fontSize: 11,
                height: 1.5,
                fontFamily: 'monospace',
                color: Color(0xFFB8C7DB),
              ),
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('关闭'),
          ),
          if (typeKey == 's1c2r3i4-p5t6e-7x8e-9c0u-t1e0r2u3n4e5')
            TextButton.icon(
              onPressed: () => _downloadLegacyScript(details),
              icon: const Icon(Icons.download, size: 16),
              label: const Text('下载原始脚本'),
            ),
          if (typeKey == 's1c2r3i4-p5t6e-7x8e-9c0u-t1e0r2u3n4e5')
            FilledButton.icon(
              onPressed: () => Navigator.pop(context, true),
              icon: const Icon(Icons.code, size: 16),
              label: const Text('迁移为脚本节点'),
            ),
        ],
      ),
    );
    if (migrate == true && mounted) {
      await _showScriptMigration(index, details, nodeName: nodeName);
    }
  }

  ({String? type, String? path, String? content}) _parseLegacyScript(
    String details,
  ) {
    String? type;
    String? path;
    String? content;
    final lines = details.split('\n');
    for (var index = 0; index < lines.length; index += 1) {
      final line = lines[index];
      if (line.startsWith('脚本类型: ')) type = line.substring(6).trim();
      if (line.startsWith('脚本路径: ')) path = line.substring(6).trim();
      if (line.trim() == '脚本内容:') {
        final buffer = <String>[];
        for (var next = index + 1; next < lines.length; next += 1) {
          if (lines[next].startsWith('脚本输入:')) break;
          buffer.add(lines[next]);
        }
        content = buffer.join('\n').trim();
        break;
      }
    }
    return (type: type, path: path, content: content);
  }

  String _convertLegacyScriptLine(String line) {
    var text = line;
    text = text.replaceAll(RegExp(r'\bTrue\b'), 'true');
    text = text.replaceAll(RegExp(r'\bFalse\b'), 'false');
    text = text.replaceAll(RegExp(r'\bNone\b'), 'null');
    text = text.replaceAll(RegExp(r'\bprint\('), 'console.log(');
    text = text.replaceAll('json.loads(', 'JSON.parse(');
    text = text.replaceAll('json.dumps(', 'JSON.stringify(');
    text = text.replaceAll('.append(', '.push(');
    text = text.replaceAllMapped(
      RegExp(r'\blen\(([^()]+)\)'),
      (match) => '${match[1]}.length',
    );
    text = text.replaceAllMapped(RegExp(r'\.strip\(\)'), (match) => '.trim()');
    text = text.replaceAll('.lower()', '.toLowerCase()');
    text = text.replaceAll('.upper()', '.toUpperCase()');
    return text;
  }

  List<({int line, String original, String suggestion})> _scriptSuggestions(
    String content,
  ) {
    final suggestions = <({int line, String original, String suggestion})>[];
    final lines = content.split('\n');
    for (var index = 0; index < lines.length; index += 1) {
      final original = lines[index];
      final suggestion = _convertLegacyScriptLine(original);
      if (suggestion != original) {
        suggestions.add((
          line: index + 1,
          original: original.trim(),
          suggestion: suggestion.trim(),
        ));
      }
    }
    return suggestions;
  }

  List<({int line, String original, String suggestion})>
  _scriptStructureSuggestions(String content) {
    final suggestions = <({int line, String original, String suggestion})>[];
    final lines = content.split('\n');
    for (var index = 0; index < lines.length; index += 1) {
      final original = lines[index];
      final trimmed = original.trimLeft();
      final indent = original.substring(0, original.length - trimmed.length);
      String? suggestion;
      final function = RegExp(
        r'^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\((.*)\)\s*:$',
      ).firstMatch(trimmed);
      final forLoop = RegExp(
        r'^for\s+([A-Za-z_]\w*)\s+in\s+(.+)\s*:$',
      ).firstMatch(trimmed);
      final whileLoop = RegExp(r'^while\s+(.+)\s*:$').firstMatch(trimmed);
      final ifLine = RegExp(r'^if\s+(.+)\s*:$').firstMatch(trimmed);
      final elifLine = RegExp(r'^elif\s+(.+)\s*:$').firstMatch(trimmed);
      final exceptLine = RegExp(
        r'^except(?:\s+([^:]+))?\s*:$',
      ).firstMatch(trimmed);
      final classLine = RegExp(
        r'^class\s+([A-Za-z_]\w*)\s*(?:\([^)]*\))?\s*:$',
      ).firstMatch(trimmed);
      if (function != null) {
        suggestion = '$indent async function ${function[1]}(${function[2]}) {';
      } else if (forLoop != null) {
        suggestion = '$indent for (const ${forLoop[1]} of ${forLoop[2]}) {';
      } else if (whileLoop != null) {
        suggestion = '$indent while (${whileLoop[1]}) {';
      } else if (ifLine != null) {
        suggestion = '$indent if (${ifLine[1]}) {';
      } else if (elifLine != null) {
        suggestion = '$indent } else if (${elifLine[1]}) {';
      } else if (exceptLine != null) {
        suggestion = '$indent } catch (error) {';
      } else if (trimmed == 'else:') {
        suggestion = '$indent} else {';
      } else if (trimmed == 'try:') {
        suggestion = '$indent try {';
      } else if (classLine != null) {
        suggestion = '$indent class ${classLine[1]} {';
      } else if (trimmed.startsWith('import ') || trimmed.startsWith('from ')) {
        suggestion = '$indent// $trimmed // 改为 ESM import 或 Node API';
      }
      if (suggestion != null && suggestion != original) {
        suggestions.add((
          line: index + 1,
          original: trimmed,
          suggestion: suggestion.trim(),
        ));
      }
    }
    return suggestions;
  }

  String _buildJsSkeleton(String content) {
    ({String js, bool block, bool continuation})? structural(String text) {
      final function = RegExp(
        r'^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\((.*)\)\s*:$',
      ).firstMatch(text);
      if (function != null) {
        return (
          js: 'async function ${function[1]}(${function[2]}) {',
          block: true,
          continuation: false,
        );
      }
      final forLoop = RegExp(
        r'^for\s+([A-Za-z_]\w*)\s+in\s+(.+)\s*:$',
      ).firstMatch(text);
      if (forLoop != null) {
        return (
          js: 'for (const ${forLoop[1]} of ${forLoop[2]}) {',
          block: true,
          continuation: false,
        );
      }
      final whileLoop = RegExp(r'^while\s+(.+)\s*:$').firstMatch(text);
      if (whileLoop != null) {
        return (
          js: 'while (${whileLoop[1]}) {',
          block: true,
          continuation: false,
        );
      }
      final ifLine = RegExp(r'^if\s+(.+)\s*:$').firstMatch(text);
      if (ifLine != null) {
        return (js: 'if (${ifLine[1]}) {', block: true, continuation: false);
      }
      final elifLine = RegExp(r'^elif\s+(.+)\s*:$').firstMatch(text);
      if (elifLine != null) {
        return (
          js: '} else if (${elifLine[1]}) {',
          block: true,
          continuation: true,
        );
      }
      if (text == 'else:') {
        return (js: '} else {', block: true, continuation: true);
      }
      if (text == 'try:') {
        return (js: 'try {', block: true, continuation: false);
      }
      if (text == 'finally:') {
        return (js: '} finally {', block: true, continuation: true);
      }
      final exceptLine = RegExp(
        r'^except(?:\s+([^:]+))?\s*:$',
      ).firstMatch(text);
      if (exceptLine != null) {
        return (js: '} catch (error) {', block: true, continuation: true);
      }
      final classLine = RegExp(
        r'^class\s+([A-Za-z_]\w*)\s*(?:\([^)]*\))?\s*:$',
      ).firstMatch(text);
      if (classLine != null) {
        return (
          js: 'class ${classLine[1]} {',
          block: true,
          continuation: false,
        );
      }
      if (text.startsWith('import ') || text.startsWith('from ')) {
        return (
          js: '// $text // TODO: 改为 ESM import 或 Node API',
          block: false,
          continuation: false,
        );
      }
      return null;
    }

    String pad(int depth) => '  ' * depth;
    String statement(String text) {
      if (text.startsWith('#')) {
        return '//${text.substring(1)}';
      }
      if (text.startsWith('"""') || text.startsWith("'''")) {
        return '// TODO: Python 文档字符串';
      }
      var js = _convertLegacyScriptLine(text);
      if (js.endsWith(';') || js.endsWith('{') || js.endsWith('}')) {
        return js;
      }
      if (js.endsWith(':')) {
        return '// TODO: 手工迁移此代码块：$js';
      }
      return '$js;';
    }

    final output = <String>[];
    final indents = <int>[];
    for (final rawLine in content.split('\n')) {
      if (rawLine.trim().isEmpty) {
        output.add('');
        continue;
      }
      final trimmed = rawLine.trimLeft();
      final leading = rawLine.length - trimmed.length;
      final indent = rawLine
          .substring(0, leading)
          .replaceAll('\t', '    ')
          .length;
      final mapped = structural(trimmed);
      final isContinuation = mapped?.continuation == true;
      final poppedDepths = <int>[];
      while (indents.isNotEmpty && indent <= indents.last) {
        indents.removeLast();
        poppedDepths.add(indents.length);
      }
      if (isContinuation && poppedDepths.isNotEmpty) {
        for (var i = 0; i < poppedDepths.length - 1; i += 1) {
          output.add('${pad(poppedDepths[i])}}');
        }
      } else {
        for (final poppedDepth in poppedDepths) {
          output.add('${pad(poppedDepth)}}');
        }
      }
      final depth = indents.length;
      if (mapped != null) {
        output.add('${pad(depth)}${mapped.js}');
        if (mapped.block) indents.add(indent);
      } else {
        output.add('${pad(depth)}${statement(trimmed)}');
      }
    }
    while (indents.isNotEmpty) {
      indents.removeLast();
      output.add('${pad(indents.length)}}');
    }
    return output.join('\n');
  }

  ({
    List<({int? number, String text, bool highlight})> left,
    List<({int? number, String text, bool highlight})> right,
  })
  _diffScriptLines(List<String> before, List<String> after) {
    final left = <({int? number, String text, bool highlight})>[];
    final right = <({int? number, String text, bool highlight})>[];
    final rows = before.length * after.length;
    if (rows > 2_000_000) {
      final count = before.length > after.length ? before.length : after.length;
      for (var index = 0; index < count; index += 1) {
        final a = index < before.length ? before[index] : null;
        final b = index < after.length ? after[index] : null;
        final same = a != null && b != null && a.trim() == b.trim();
        left.add((
          number: a == null ? null : index + 1,
          text: a ?? '',
          highlight: a != null && !same,
        ));
        right.add((
          number: b == null ? null : index + 1,
          text: b ?? '',
          highlight: b != null && !same,
        ));
      }
      return (left: left, right: right);
    }
    final matrix = List.generate(
      before.length + 1,
      (_) => List<int>.filled(after.length + 1, 0),
    );
    for (var i = before.length - 1; i >= 0; i -= 1) {
      for (var j = after.length - 1; j >= 0; j -= 1) {
        if (before[i].trim() == after[j].trim()) {
          matrix[i][j] = matrix[i + 1][j + 1] + 1;
        } else {
          matrix[i][j] = matrix[i + 1][j] >= matrix[i][j + 1]
              ? matrix[i + 1][j]
              : matrix[i][j + 1];
        }
      }
    }
    var i = 0;
    var j = 0;
    while (i < before.length && j < after.length) {
      if (before[i].trim() == after[j].trim()) {
        left.add((number: i + 1, text: before[i], highlight: false));
        right.add((number: j + 1, text: after[j], highlight: false));
        i += 1;
        j += 1;
      } else if (matrix[i + 1][j] >= matrix[i][j + 1]) {
        left.add((number: i + 1, text: before[i], highlight: true));
        right.add((number: null, text: '', highlight: false));
        i += 1;
      } else {
        left.add((number: null, text: '', highlight: false));
        right.add((number: j + 1, text: after[j], highlight: true));
        j += 1;
      }
    }
    while (i < before.length) {
      left.add((number: i + 1, text: before[i], highlight: true));
      right.add((number: null, text: '', highlight: false));
      i += 1;
    }
    while (j < after.length) {
      left.add((number: null, text: '', highlight: false));
      right.add((number: j + 1, text: after[j], highlight: true));
      j += 1;
    }
    return (left: left, right: right);
  }

  Widget _buildScriptPreview(
    List<({int? number, String text, bool highlight})> rows,
    Color highlightColor,
  ) {
    return SingleChildScrollView(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final row in rows)
            Container(
              color: row.highlight ? highlightColor : Colors.transparent,
              padding: const EdgeInsets.symmetric(vertical: 1),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 34,
                    child: Text(
                      row.number?.toString() ?? '',
                      textAlign: TextAlign.right,
                      style: const TextStyle(
                        fontSize: 9,
                        height: 1.4,
                        fontFamily: 'monospace',
                        color: Colors.white30,
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      row.text.isEmpty ? ' ' : row.text,
                      style: const TextStyle(
                        fontSize: 10,
                        height: 1.4,
                        fontFamily: 'monospace',
                        color: Color(0xFFB8C7DB),
                      ),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  String _applySimpleScriptConversions(String source) {
    return source.split('\n').map(_convertLegacyScriptLine).join('\n');
  }

  void _downloadLegacyScript(String details) {
    final parsed = _parseLegacyScript(details);
    final type = parsed.type;
    final path = parsed.path;
    final content = parsed.content;
    final extension = switch (type?.toLowerCase()) {
      'python' || 'py' => 'py',
      'javascript' || 'js' => 'js',
      'typescript' || 'ts' => 'ts',
      'powershell' || 'ps1' => 'ps1',
      'shell' || 'bash' => 'sh',
      _ => 'txt',
    };
    final rawBase = path == null
        ? '${_task.name}-legacy-script'
        : path.split(RegExp(r'[\\/]')).last;
    final base = rawBase
        .replaceAll(RegExp(r'\.[^.]+$'), '')
        .replaceAll(RegExp(r'[^\w一-龥-]+'), '-');
    final safeBase = base.isEmpty ? 'legacy-script' : base;
    if (content != null && content.isNotEmpty) {
      downloadTextFile('$safeBase.$extension', content, mimeType: 'text/plain');
    } else {
      downloadTextFile(
        '$safeBase.legacy-info.txt',
        details,
        mimeType: 'text/plain',
      );
    }
  }

  Future<void> _showScriptMigration(
    int index,
    String details, {
    String? nodeName,
  }) async {
    final comment = details
        .split('\n')
        .take(40)
        .map((line) => '// $line')
        .join('\n');
    final defaultText =
        '// TODO: 将旧版脚本重写为 DataMarten Node ESM。\n'
        '$comment\n'
        "console.log('TODO: migrate legacy script');";
    final draft = loadScriptMigrationDraft(_task.id, index);
    final controller = TextEditingController(text: draft?.text ?? defaultText);
    var hasDraft = draft != null;
    Timer? draftTimer;
    controller.addListener(() {
      draftTimer?.cancel();
      draftTimer = Timer(const Duration(milliseconds: 600), () {
        if (controller.text.trim().isEmpty) return;
        saveScriptMigrationDraft(
          _task.id,
          index,
          controller.text,
          taskName: _task.name,
          nodeName: nodeName,
        );
      });
    });
    final parsedScript = _parseLegacyScript(details);
    final legacyContent = parsedScript.content ?? '';
    final rawFileName = parsedScript.path?.split(RegExp(r'[\\/]')).last;
    final extension = switch (parsedScript.type?.toLowerCase()) {
      'python' || 'py' => '.py',
      'javascript' || 'js' => '.js',
      'typescript' || 'ts' => '.ts',
      'powershell' || 'ps1' => '.ps1',
      'shell' || 'bash' => '.sh',
      _ => '.txt',
    };
    final originalFileName = rawFileName == null || rawFileName.isEmpty
        ? '${nodeName ?? 'legacy-script'}$extension'
        : rawFileName;
    final originalPath =
        parsedScript.path != null && parsedScript.path!.trim().isNotEmpty
        ? parsedScript.path!.trim().replaceAll('\\', '/')
        : originalFileName;
    final lastSlash = originalPath.lastIndexOf('/');
    final lastDot = originalPath.lastIndexOf('.');
    final jsPath = lastDot > lastSlash
        ? '${originalPath.substring(0, lastDot)}.mjs'
        : '$originalPath.mjs';
    var suggestions = _scriptSuggestions(legacyContent);
    var structureSuggestions = _scriptStructureSuggestions(legacyContent);
    final script = await showDialog<String>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setScriptState) => AlertDialog(
          title: const Text('迁移旧脚本'),
          content: SizedBox(
            width: 720,
            height: 560,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text(
                  '编辑 Node ESM 脚本后创建 script.run 节点；旧脚本来源会作为注释保留。',
                  style: TextStyle(fontSize: 11, color: Colors.white54),
                ),
                Row(
                  children: [
                    const Text(
                      '草稿自动保存',
                      style: TextStyle(fontSize: 9, color: Colors.white38),
                    ),
                    const Spacer(),
                    if (hasDraft)
                      TextButton(
                        onPressed: () {
                          clearScriptMigrationDraft(_task.id, index);
                          controller.text = defaultText;
                          setScriptState(() => hasDraft = false);
                        },
                        child: const Text(
                          '清除草稿',
                          style: TextStyle(fontSize: 9),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 8),
                if (legacyContent.isEmpty)
                  const Text(
                    '旧脚本为文件引用，没有内嵌内容；可先下载原始脚本后手工改写。',
                    style: TextStyle(fontSize: 10, color: Color(0xFFE3B341)),
                  )
                else
                  Container(
                    height: 160,
                    margin: const EdgeInsets.only(bottom: 8),
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: const Color(0xFF0F141B),
                      borderRadius: BorderRadius.circular(6),
                      border: Border.all(color: const Color(0x55E3B341)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            Text(
                              '行级转换建议（${suggestions.length}）',
                              style: const TextStyle(
                                fontSize: 10,
                                color: Color(0xFFE3B341),
                              ),
                            ),
                            const Spacer(),
                            TextButton(
                              onPressed: suggestions.isEmpty
                                  ? null
                                  : () {
                                      controller.text =
                                          _applySimpleScriptConversions(
                                            controller.text,
                                          );
                                      setScriptState(
                                        () => suggestions = const [],
                                      );
                                    },
                              child: const Text(
                                '应用简单替换',
                                style: TextStyle(fontSize: 10),
                              ),
                            ),
                            TextButton(
                              onPressed: () async {
                                final skeleton = _buildJsSkeleton(
                                  legacyContent,
                                );
                                final diff = _diffScriptLines(
                                  legacyContent.split('\n'),
                                  skeleton.split('\n'),
                                );
                                var showOnlyDiff = false;
                                var copiedDiff = false;
                                final confirmed = await showDialog<bool>(
                                  context: context,
                                  builder: (context) => StatefulBuilder(
                                    builder: (context, setPreviewState) {
                                      final visibleIndexes = [
                                        for (
                                          var index = 0;
                                          index < diff.left.length;
                                          index += 1
                                        )
                                          if (!showOnlyDiff ||
                                              diff.left[index].highlight ||
                                              diff.right[index].highlight)
                                            index,
                                      ];
                                      final leftRows = [
                                        for (final index in visibleIndexes)
                                          diff.left[index],
                                      ];
                                      final rightRows = [
                                        for (final index in visibleIndexes)
                                          diff.right[index],
                                      ];
                                      final removedCount = diff.left
                                          .where((row) => row.highlight)
                                          .length;
                                      final addedCount = diff.right
                                          .where((row) => row.highlight)
                                          .length;
                                      final copyIndexSet = <int>{};
                                      for (
                                        var index = 0;
                                        index < diff.left.length;
                                        index += 1
                                      ) {
                                        if (!diff.left[index].highlight &&
                                            !diff.right[index].highlight) {
                                          continue;
                                        }
                                        for (
                                          var row = index - 3;
                                          row <= index + 3;
                                          row += 1
                                        ) {
                                          if (row >= 0 &&
                                              row < diff.left.length) {
                                            copyIndexSet.add(row);
                                          }
                                        }
                                      }
                                      final copyIndexes = copyIndexSet.toList()
                                        ..sort();
                                      final diffText = StringBuffer(
                                        '--- a/$originalPath\n'
                                        '+++ b/$jsPath\n',
                                      );
                                      var hunk = <int>[];
                                      void writeHunk() {
                                        if (hunk.isEmpty) return;
                                        var oldStart = 0;
                                        var newStart = 0;
                                        var oldCount = 0;
                                        var newCount = 0;
                                        for (final index in hunk) {
                                          final left = diff.left[index];
                                          final right = diff.right[index];
                                          if (left.number != null) {
                                            if (oldCount == 0) {
                                              oldStart = left.number!;
                                            }
                                            oldCount += 1;
                                          }
                                          if (right.number != null) {
                                            if (newCount == 0) {
                                              newStart = right.number!;
                                            }
                                            newCount += 1;
                                          }
                                        }
                                        diffText.writeln(
                                          '@@ -$oldStart,$oldCount '
                                          '+$newStart,$newCount @@',
                                        );
                                        for (final index in hunk) {
                                          final left = diff.left[index];
                                          final right = diff.right[index];
                                          if (left.highlight) {
                                            diffText.writeln('- ${left.text}');
                                          } else if (right.highlight) {
                                            diffText.writeln('+ ${right.text}');
                                          } else {
                                            diffText.writeln('  ${left.text}');
                                          }
                                        }
                                        hunk = <int>[];
                                      }

                                      for (final index in copyIndexes) {
                                        if (hunk.isNotEmpty &&
                                            index != hunk.last + 1) {
                                          writeHunk();
                                        }
                                        hunk.add(index);
                                      }
                                      writeHunk();
                                      return AlertDialog(
                                        title: Row(
                                          children: [
                                            const Text('JS 骨架预览'),
                                            const SizedBox(width: 10),
                                            Text(
                                              '- $removedCount',
                                              style: const TextStyle(
                                                fontSize: 11,
                                                color: Color(0xFFF85149),
                                              ),
                                            ),
                                            const SizedBox(width: 8),
                                            Text(
                                              '+ $addedCount',
                                              style: const TextStyle(
                                                fontSize: 11,
                                                color: Color(0xFF3FB950),
                                              ),
                                            ),
                                            const Spacer(),
                                            TextButton.icon(
                                              onPressed: () {
                                                Clipboard.setData(
                                                  ClipboardData(
                                                    text: diffText.toString(),
                                                  ),
                                                );
                                                setPreviewState(
                                                  () => copiedDiff = true,
                                                );
                                              },
                                              icon: const Icon(
                                                Icons.copy,
                                                size: 14,
                                              ),
                                              label: Text(
                                                copiedDiff ? '已复制' : '复制差异',
                                                style: const TextStyle(
                                                  fontSize: 10,
                                                ),
                                              ),
                                            ),
                                            FilterChip(
                                              label: Text(
                                                '仅显示差异'
                                                '（$removedCount 删 / '
                                                '$addedCount 增）',
                                                style: const TextStyle(
                                                  fontSize: 10,
                                                ),
                                              ),
                                              selected: showOnlyDiff,
                                              visualDensity:
                                                  VisualDensity.compact,
                                              onSelected: (value) =>
                                                  setPreviewState(
                                                    () => showOnlyDiff = value,
                                                  ),
                                            ),
                                          ],
                                        ),
                                        content: SizedBox(
                                          width: 880,
                                          height: 560,
                                          child: Row(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.stretch,
                                            children: [
                                              Expanded(
                                                child: Column(
                                                  crossAxisAlignment:
                                                      CrossAxisAlignment.start,
                                                  children: [
                                                    const Text(
                                                      '原始 Python',
                                                      style: TextStyle(
                                                        fontSize: 11,
                                                        fontWeight:
                                                            FontWeight.w600,
                                                      ),
                                                    ),
                                                    const Text(
                                                      '红色：未直接保留的原始行',
                                                      style: TextStyle(
                                                        fontSize: 9,
                                                        color: Color(
                                                          0xFFF85149,
                                                        ),
                                                      ),
                                                    ),
                                                    const SizedBox(height: 6),
                                                    Expanded(
                                                      child: leftRows.isEmpty
                                                          ? const Center(
                                                              child: Text(
                                                                '没有差异',
                                                                style: TextStyle(
                                                                  fontSize: 10,
                                                                  color: Colors
                                                                      .white38,
                                                                ),
                                                              ),
                                                            )
                                                          : _buildScriptPreview(
                                                              leftRows,
                                                              const Color(
                                                                0x22F85149,
                                                              ),
                                                            ),
                                                    ),
                                                  ],
                                                ),
                                              ),
                                              const VerticalDivider(width: 20),
                                              Expanded(
                                                child: Column(
                                                  crossAxisAlignment:
                                                      CrossAxisAlignment.start,
                                                  children: [
                                                    const Text(
                                                      '生成 JS 骨架',
                                                      style: TextStyle(
                                                        fontSize: 11,
                                                        fontWeight:
                                                            FontWeight.w600,
                                                        color: Color(
                                                          0xFF3FB950,
                                                        ),
                                                      ),
                                                    ),
                                                    const Text(
                                                      '绿色：骨架新增或改写的行',
                                                      style: TextStyle(
                                                        fontSize: 9,
                                                        color: Color(
                                                          0xFF3FB950,
                                                        ),
                                                      ),
                                                    ),
                                                    const SizedBox(height: 6),
                                                    Expanded(
                                                      child: rightRows.isEmpty
                                                          ? const Center(
                                                              child: Text(
                                                                '没有差异',
                                                                style: TextStyle(
                                                                  fontSize: 10,
                                                                  color: Colors
                                                                      .white38,
                                                                ),
                                                              ),
                                                            )
                                                          : _buildScriptPreview(
                                                              rightRows,
                                                              const Color(
                                                                0x223FB950,
                                                              ),
                                                            ),
                                                    ),
                                                  ],
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                        actions: [
                                          TextButton(
                                            onPressed: () =>
                                                Navigator.pop(context, false),
                                            child: const Text('取消'),
                                          ),
                                          FilledButton(
                                            onPressed: () =>
                                                Navigator.pop(context, true),
                                            child: const Text('应用替换'),
                                          ),
                                        ],
                                      );
                                    },
                                  ),
                                );
                                if (confirmed != true) return;
                                controller.text = skeleton;
                                setScriptState(() {
                                  suggestions = const [];
                                  structureSuggestions = const [];
                                });
                              },
                              child: const Text(
                                '生成 JS 骨架',
                                style: TextStyle(fontSize: 10),
                              ),
                            ),
                          ],
                        ),
                        Expanded(
                          child:
                              suggestions.isEmpty &&
                                  structureSuggestions.isEmpty
                              ? const Align(
                                  alignment: Alignment.centerLeft,
                                  child: Text(
                                    '没有可识别的转换建议，请手工迁移。',
                                    style: TextStyle(
                                      fontSize: 10,
                                      color: Colors.white38,
                                    ),
                                  ),
                                )
                              : ListView(
                                  children: [
                                    for (final item in suggestions.take(20))
                                      Text(
                                        '第 ${item.line} 行: '
                                        '${item.original} → ${item.suggestion}',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 9,
                                          fontFamily: 'monospace',
                                          color: Color(0xFFB8C7DB),
                                        ),
                                      ),
                                    if (structureSuggestions.isNotEmpty)
                                      Padding(
                                        padding: const EdgeInsets.only(
                                          top: 6,
                                          bottom: 3,
                                        ),
                                        child: Text(
                                          '结构提示（${structureSuggestions.length}）'
                                          ' · 需手工调整缩进与闭合括号',
                                          style: const TextStyle(
                                            fontSize: 9,
                                            color: Color(0xFFE3B341),
                                          ),
                                        ),
                                      ),
                                    for (final item
                                        in structureSuggestions.take(20))
                                      Text(
                                        '第 ${item.line} 行: '
                                        '${item.original} → ${item.suggestion}',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 9,
                                          fontFamily: 'monospace',
                                          color: Color(0xFF8FA3BF),
                                        ),
                                      ),
                                  ],
                                ),
                        ),
                      ],
                    ),
                  ),
                Expanded(
                  child: TextField(
                    controller: controller,
                    maxLines: null,
                    expands: true,
                    style: const TextStyle(
                      fontSize: 11,
                      height: 1.4,
                      fontFamily: 'monospace',
                    ),
                    decoration: const InputDecoration(
                      border: OutlineInputBorder(),
                      alignLabelWithHint: true,
                    ),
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
            FilledButton.icon(
              onPressed: () => Navigator.pop(context, controller.text),
              icon: const Icon(Icons.play_arrow, size: 16),
              label: const Text('创建并打开'),
            ),
          ],
        ),
      ),
    );
    draftTimer?.cancel();
    if (controller.text.trim().isNotEmpty) {
      saveScriptMigrationDraft(
        _task.id,
        index,
        controller.text,
        taskName: _task.name,
        nodeName: nodeName,
      );
    }
    controller.dispose();
    if (script == null || script.trim().isEmpty) return;
    await _resolveIssue(
      index,
      'placeholder',
      typeKey: 'script.run',
      script: script,
    );
  }

  Future<void> _choosePlaceholder(int index) async {
    final capability = await _pickCapability();
    if (capability == null) return;
    await _resolveIssue(index, 'placeholder', typeKey: capability.typeKey);
  }

  Future<CapabilitySummary?> _pickCapability() {
    final search = TextEditingController();
    String query = '';
    return showDialog<CapabilitySummary>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) {
          final visible = widget.capabilities.where((capability) {
            final lower = query.trim().toLowerCase();
            if (lower.isEmpty) return true;
            return capability.title.toLowerCase().contains(lower) ||
                capability.typeKey.toLowerCase().contains(lower);
          }).toList();
          return AlertDialog(
            title: const Text('选择占位节点能力'),
            content: SizedBox(
              width: 560,
              height: 460,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SizedBox(
                    height: 36,
                    child: TextField(
                      controller: search,
                      autofocus: true,
                      style: const TextStyle(fontSize: 12),
                      decoration: const InputDecoration(
                        isDense: true,
                        prefixIcon: Icon(Icons.search, size: 16),
                        hintText: '搜索能力',
                        border: OutlineInputBorder(),
                      ),
                      onChanged: (value) => setDialogState(() => query = value),
                    ),
                  ),
                  const SizedBox(height: 8),
                  Expanded(
                    child: visible.isEmpty
                        ? const Center(
                            child: Text(
                              '没有匹配的能力',
                              style: TextStyle(
                                fontSize: 12,
                                color: Colors.white38,
                              ),
                            ),
                          )
                        : ListView(
                            children: [
                              for (final capability in visible)
                                ListTile(
                                  dense: true,
                                  title: Text(
                                    capability.title,
                                    style: const TextStyle(fontSize: 12),
                                  ),
                                  subtitle: Text(
                                    capability.typeKey,
                                    style: const TextStyle(
                                      fontSize: 10,
                                      fontFamily: 'monospace',
                                    ),
                                  ),
                                  onTap: () =>
                                      Navigator.pop(context, capability),
                                ),
                            ],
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
            ],
          );
        },
      ),
    ).whenComplete(search.dispose);
  }

  String _importReportHtml({bool print = false}) {
    final report = _task.importReport;
    if (report == null) return '';
    String escape(Object? value) => '$value'
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
    final tableRows = report.tables
        .map(
          (table) =>
              '''
<tr>
  <td>${escape(table.id)}</td>
  <td>${table.rows}</td>
  <td>${table.expectedRows ?? table.rows}</td>
  <td class="${table.rowCountMatches ? 'ok' : 'warn'}">
    ${table.rowCountMatches ? '一致' : '不一致'}
  </td>
  <td class="${table.schemaMatch ? 'ok' : 'warn'}">
    ${table.schemaMatch ? '一致' : escape(table.fieldDiff.join('; '))}
  </td>
</tr>''',
        )
        .join();
    final skipped = report.skippedNodes
        .map(
          (issue) =>
              '<li>${escape(issue.workflowName)} / '
              '${escape(issue.nodeName)} '
              '<code>${escape(issue.typeKey)}</code></li>',
        )
        .join();
    final warnings = report.warnings
        .map((warning) => '<li>${escape(warning)}</li>')
        .join();
    return '''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>导入报告 - ${escape(_task.name)}</title>
<style>
body { font-family: "Microsoft YaHei", "PingFang SC", sans-serif;
  color: #1f2933; margin: 32px; }
h1 { font-size: 22px; margin-bottom: 4px; }
h2 { font-size: 15px; margin-top: 22px; border-bottom: 1px solid #d6dde6;
  padding-bottom: 4px; }
.meta { color: #66788a; font-size: 12px; }
table { border-collapse: collapse; width: 100%; font-size: 12px; }
th, td { border: 1px solid #d6dde6; padding: 6px 8px; text-align: left; }
th { background: #f3f6fa; }
.ok { color: #1b7f3a; }
.warn { color: #a86a00; }
code { font-family: Consolas, monospace; font-size: 11px; }
ul { font-size: 12px; }
@media print { body { margin: 12mm; } }
</style>
${print ? '<script>window.onload = () => window.print()</script>' : ''}
</head>
<body>
<h1>导入报告 - ${escape(_task.name)}</h1>
<div class="meta">
来源：${escape(report.sourceName)} ·
${report.workflowCount} 个流程 / ${report.nodeCount} 个节点 ·
导入时间：${escape(report.importedAt)}
</div>
<h2>转换警告</h2>
<ul>$warnings</ul>
<h2>跳过节点（${report.skippedNodes.length}）</h2>
<ul>$skipped</ul>
<h2>数据表校验</h2>
<table>
<thead><tr><th>表</th><th>实际行数</th><th>预期行数</th><th>行数</th><th>字段</th></tr></thead>
<tbody>$tableRows</tbody>
</table>
</body>
</html>''';
  }

  String _importReportJson() {
    final report = _task.importReport;
    if (report == null) return '{}';
    return const JsonEncoder.withIndent(
      '  ',
    ).convert({'taskId': _task.id, 'taskName': _task.name, ...report.toJson()});
  }

  Future<void> _copyImportReport() async {
    await Clipboard.setData(ClipboardData(text: _importReportJson()));
    if (!mounted) return;
    setState(() => _reportCopied = true);
    await Future<void>.delayed(const Duration(seconds: 2));
    if (mounted) setState(() => _reportCopied = false);
  }

  String _formatBackupTime(String value) {
    final parsed = DateTime.tryParse(value);
    if (parsed == null) return value;
    final local = parsed.toLocal();
    String two(int number) => number.toString().padLeft(2, '0');
    return '${two(local.month)}-${two(local.day)} '
        '${two(local.hour)}:${two(local.minute)}';
  }

  Map<String, dynamic> _tableValidationJson(List<TaskImportTableModel> tables) {
    final report = _task.importReport;
    return {
      'task': _task.name,
      'sourceName': report?.sourceName,
      'importedAt': report?.importedAt,
      'summary': {
        'total': tables.length,
        'rowCountMismatch': tables
            .where((table) => !table.rowCountMatches)
            .length,
        'schemaMismatch': tables.where((table) => !table.schemaMatch).length,
      },
      'tables': [
        for (final table in tables)
          {
            'id': table.id,
            'rows': table.rows,
            'expectedRows': table.expectedRows ?? table.rows,
            'rowCountMatches': table.rowCountMatches,
            'schemaMatch': table.schemaMatch,
            'fieldDiff': table.fieldDiff,
          },
      ],
    };
  }

  String _tableValidationHtml(List<TaskImportTableModel> tables) {
    String escape(Object? value) => '$value'
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
    final report = _task.importReport;
    final rows = tables.map((table) {
      return '<tr>'
          '<td>${escape(table.id)}</td>'
          '<td>${table.rows}</td>'
          '<td>${table.expectedRows ?? table.rows}</td>'
          '<td class="${table.rowCountMatches ? 'ok' : 'warn'}">'
          '${table.rowCountMatches ? '一致' : '不一致'}</td>'
          '<td class="${table.schemaMatch ? 'ok' : 'warn'}">'
          '${table.schemaMatch ? '一致' : '不一致'}</td>'
          '<td>${escape(table.fieldDiff.join('; '))}</td>'
          '</tr>';
    }).join();
    return '''<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>数据表校验 - ${escape(_task.name)}</title>
<style>
body { font-family: "Microsoft YaHei", sans-serif; color: #1f2933; margin: 32px; }
h1 { font-size: 22px; }
.meta { color: #66788a; font-size: 12px; }
table { border-collapse: collapse; width: 100%; font-size: 12px; }
th, td { border: 1px solid #d6dde6; padding: 6px 8px; text-align: left; }
th { background: #f3f6fa; }
.ok { color: #1b7f3a; } .warn { color: #a86a00; }
</style></head><body>
<h1>数据表校验 - ${escape(_task.name)}</h1>
<p class="meta">来源：${escape(report?.sourceName ?? '')} ·
导入时间：${escape(report?.importedAt ?? '')} ·
共 ${tables.length} 张表</p>
<table>
<thead><tr><th>表</th><th>实际行数</th><th>预期行数</th>
<th>行数</th><th>字段</th><th>字段差异</th></tr></thead>
<tbody>$rows</tbody>
</table>
</body></html>''';
  }

  void _exportTableValidation(
    List<TaskImportTableModel> tables,
    String format,
  ) {
    final safe = _task.name
        .replaceAll(RegExp(r'[^\w一-龥-]+'), '-')
        .replaceAll(RegExp('-+'), '-');
    final base = safe.isEmpty ? 'task' : safe;
    if (format == 'html') {
      downloadTextFile(
        '$base.import-validation.html',
        _tableValidationHtml(tables),
        mimeType: 'text/html',
      );
    } else {
      downloadTextFile(
        '$base.import-validation.json',
        const JsonEncoder.withIndent(
          '  ',
        ).convert(_tableValidationJson(tables)),
      );
    }
  }

  Future<void> _showTableValidation() async {
    final tables = _task.importReport?.tables ?? const <TaskImportTableModel>[];
    const pageSize = 8;
    var page = 0;
    var onlyIssues = false;
    var query = '';
    final search = TextEditingController();
    await showDialog<void>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setValidationState) {
          final filtered = tables
              .where(
                (table) =>
                    (!onlyIssues ||
                        !table.rowCountMatches ||
                        !table.schemaMatch) &&
                    (query.isEmpty ||
                        table.id.toLowerCase().contains(query.toLowerCase())),
              )
              .toList();
          final pageCount = filtered.isEmpty
              ? 1
              : (filtered.length + pageSize - 1) ~/ pageSize;
          final currentPage = page < pageCount ? page : pageCount - 1;
          final slice = filtered
              .skip(currentPage * pageSize)
              .take(pageSize)
              .toList();
          return AlertDialog(
            title: Text(
              tables.every(
                    (table) => table.rowCountMatches && table.schemaMatch,
                  )
                  ? '数据表校验通过'
                  : '数据表校验差异',
            ),
            content: SizedBox(
              width: 640,
              height: 500,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      FilterChip(
                        label: Text(
                          '全部（${tables.length}）',
                          style: const TextStyle(fontSize: 10),
                        ),
                        selected: !onlyIssues,
                        onSelected: (_) => setValidationState(() {
                          onlyIssues = false;
                          page = 0;
                        }),
                      ),
                      const SizedBox(width: 6),
                      FilterChip(
                        label: Text(
                          '仅差异（${tables.where((table) => !table.rowCountMatches || !table.schemaMatch).length}）',
                          style: const TextStyle(fontSize: 10),
                        ),
                        selected: onlyIssues,
                        onSelected: (_) => setValidationState(() {
                          onlyIssues = true;
                          page = 0;
                        }),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: TextField(
                          controller: search,
                          decoration: const InputDecoration(
                            isDense: true,
                            hintText: '搜索表 id',
                            border: OutlineInputBorder(),
                            prefixIcon: Icon(Icons.search, size: 16),
                          ),
                          style: const TextStyle(fontSize: 11),
                          onChanged: (value) => setValidationState(() {
                            query = value.trim();
                            page = 0;
                          }),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Expanded(
                    child: slice.isEmpty
                        ? const Center(
                            child: Text(
                              '没有匹配的数据表',
                              style: TextStyle(
                                fontSize: 11,
                                color: Colors.white38,
                              ),
                            ),
                          )
                        : ListView.separated(
                            itemCount: slice.length,
                            separatorBuilder: (_, __) =>
                                const Divider(height: 1),
                            itemBuilder: (context, index) {
                              final table = slice[index];
                              final ok =
                                  table.rowCountMatches && table.schemaMatch;
                              return Padding(
                                padding: const EdgeInsets.symmetric(
                                  vertical: 8,
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        Icon(
                                          ok
                                              ? Icons.check_circle_outline
                                              : Icons.warning_amber,
                                          size: 15,
                                          color: ok
                                              ? const Color(0xFF3FB950)
                                              : const Color(0xFFE3B341),
                                        ),
                                        const SizedBox(width: 6),
                                        Expanded(
                                          child: Text(
                                            table.id,
                                            style: const TextStyle(
                                              fontSize: 12,
                                              fontFamily: 'monospace',
                                            ),
                                          ),
                                        ),
                                        Text(
                                          '${table.rows} / '
                                          '${table.expectedRows ?? table.rows}'
                                          ' 行',
                                          style: TextStyle(
                                            fontSize: 10,
                                            color: table.rowCountMatches
                                                ? Colors.white54
                                                : const Color(0xFFE3B341),
                                          ),
                                        ),
                                      ],
                                    ),
                                    if (!table.schemaMatch ||
                                        table.fieldDiff.isNotEmpty)
                                      Padding(
                                        padding: const EdgeInsets.only(
                                          left: 21,
                                          top: 4,
                                        ),
                                        child: Text(
                                          table.fieldDiff.isEmpty
                                              ? '字段结构不一致'
                                              : table.fieldDiff.join('\n'),
                                          style: const TextStyle(
                                            fontSize: 10,
                                            color: Color(0xFFE3B341),
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                              );
                            },
                          ),
                  ),
                  if (filtered.length > pageSize)
                    Row(
                      children: [
                        Text(
                          '第 ${currentPage + 1} / $pageCount 页 · '
                          '共 ${filtered.length} 张表',
                          style: const TextStyle(
                            fontSize: 10,
                            color: Colors.white38,
                          ),
                        ),
                        const Spacer(),
                        IconButton(
                          tooltip: '上一页',
                          visualDensity: VisualDensity.compact,
                          onPressed: currentPage == 0
                              ? null
                              : () => setValidationState(
                                  () => page = currentPage - 1,
                                ),
                          icon: const Icon(Icons.chevron_left, size: 16),
                        ),
                        IconButton(
                          tooltip: '下一页',
                          visualDensity: VisualDensity.compact,
                          onPressed: currentPage >= pageCount - 1
                              ? null
                              : () => setValidationState(
                                  () => page = currentPage + 1,
                                ),
                          icon: const Icon(Icons.chevron_right, size: 16),
                        ),
                      ],
                    ),
                ],
              ),
            ),
            actions: [
              PopupMenuButton<String>(
                tooltip: '导出校验结果',
                onSelected: (format) =>
                    _exportTableValidation(filtered, format),
                itemBuilder: (context) => const [
                  PopupMenuItem(value: 'json', child: Text('导出校验 JSON')),
                  PopupMenuItem(value: 'html', child: Text('导出校验 HTML')),
                ],
                child: const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.download, size: 14),
                      SizedBox(width: 4),
                      Text('导出校验', style: TextStyle(fontSize: 11)),
                    ],
                  ),
                ),
              ),
              TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('关闭'),
              ),
            ],
          );
        },
      ),
    );
    search.dispose();
  }

  Future<void> _showSourceComparison() async {
    final report = _task.importReport;
    if (report == null) return;
    List<TaskSummary> tasks;
    try {
      tasks = await widget.api.listTasks();
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
      return;
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
      return;
    }
    final others = tasks
        .where(
          (task) =>
              task.id != _task.id &&
              task.importReport?.sourceName == report.sourceName,
        )
        .toList();
    if (!mounted) return;
    if (others.isEmpty) {
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('来源对比'),
          content: Text('没有其他来自「${report.sourceName}」的导入任务。'),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('关闭'),
            ),
          ],
        ),
      );
      return;
    }
    final other = await showDialog<TaskSummary>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('来源：${report.sourceName}'),
        content: SizedBox(
          width: 560,
          height: 420,
          child: ListView.separated(
            itemCount: others.length,
            separatorBuilder: (_, __) => const Divider(height: 1),
            itemBuilder: (context, index) {
              final task = others[index];
              final taskReport = task.importReport;
              return ListTile(
                dense: true,
                title: Text(task.name, style: const TextStyle(fontSize: 12)),
                subtitle: Text(
                  taskReport == null
                      ? ''
                      : '${taskReport.workflowCount} 个流程 / '
                            '${taskReport.nodeCount} 个节点 · '
                            '${_formatBackupTime(taskReport.importedAt)}',
                  style: const TextStyle(fontSize: 10),
                ),
                trailing: const Text('与当前任务对比', style: TextStyle(fontSize: 10)),
                onTap: () => Navigator.pop(context, task),
              );
            },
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
    if (other == null || !mounted) return;
    setState(() => _resolvingIssue = true);
    try {
      final document = await widget.api.exportTask(other.id);
      final preview = await widget.api.previewReplaceImportedTask(
        _task.id,
        document,
      );
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('来源对比：${_task.name} vs ${other.name}'),
          content: SizedBox(
            width: 760,
            height: 560,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '当前：${preview.currentWorkflowCount} 个流程 / '
                  '${preview.currentNodeCount} 个节点',
                  style: const TextStyle(fontSize: 11),
                ),
                Text(
                  '对比：${preview.incomingWorkflowCount} 个流程 / '
                  '${preview.incomingNodeCount} 个节点',
                  style: const TextStyle(fontSize: 11),
                ),
                const Divider(height: 16),
                Expanded(
                  child: ListView.separated(
                    itemCount: preview.workflows.length,
                    separatorBuilder: (_, __) => const Divider(height: 1),
                    itemBuilder: (context, index) =>
                        _buildReplaceWorkflow(preview.workflows[index]),
                  ),
                ),
              ],
            ),
          ),
          actions: [
            PopupMenuButton<String>(
              tooltip: '导出差异',
              onSelected: (format) => _exportReplacePreview(preview, format),
              itemBuilder: (context) => const [
                PopupMenuItem(value: 'json', child: Text('导出差异 JSON')),
                PopupMenuItem(value: 'html', child: Text('导出差异 HTML')),
              ],
              child: const Padding(
                padding: EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.download, size: 14),
                    SizedBox(width: 4),
                    Text('导出差异', style: TextStyle(fontSize: 11)),
                  ],
                ),
              ),
            ),
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('关闭'),
            ),
          ],
        ),
      );
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _resolvingIssue = false);
    }
  }

  Future<void> _showUndoHistory() async {
    final entries = _task.importBackupHistory;
    if (entries.isEmpty) return;
    final index = await showDialog<int>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('撤销历史'),
        content: SizedBox(
          width: 520,
          height: 400,
          child: ListView.builder(
            itemCount: entries.length,
            itemBuilder: (context, row) {
              final index = entries.length - 1 - row;
              final entry = entries[index];
              return ListTile(
                dense: true,
                leading: const Icon(Icons.history, size: 16),
                title: Text(
                  _formatBackupTime(entry.createdAt),
                  style: const TextStyle(fontSize: 12),
                ),
                subtitle: Text(
                  entry.reason == 'replace-import' ? '导入更新前' : entry.reason,
                  style: const TextStyle(fontSize: 10),
                ),
                trailing: const Text('恢复到此版本', style: TextStyle(fontSize: 10)),
                onTap: () => Navigator.pop(context, index),
              );
            },
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('关闭'),
          ),
        ],
      ),
    );
    if (index != null) await _undoToIndex(index);
  }

  Future<void> _undoToIndex(int index) async {
    final impact = await _inspectUndoImpact(index);
    if (impact == null || !mounted) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('恢复历史版本'),
        content: _undoConfirmContent(impact),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('恢复'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() => _resolvingIssue = true);
    try {
      final updated = await widget.api.undoImportedTaskUpdate(
        _task.id,
        index: index,
      );
      if (!mounted) return;
      setState(() => _task = updated);
      widget.onChanged?.call(updated);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _resolvingIssue = false);
    }
  }

  Future<ImportUndoImpactModel?> _inspectUndoImpact(int? index) async {
    try {
      return await widget.api.inspectImportedTaskUndo(_task.id, index: index);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    }
    return null;
  }

  Widget _undoConfirmContent(ImportUndoImpactModel impact) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          '将恢复备份前的流程、节点与导入报告。'
          '任务 id、名称、分区和数据表保持不变。',
          style: TextStyle(fontSize: 11),
        ),
        if (impact.hasChanges) ...[
          const SizedBox(height: 10),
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
                const Text(
                  '备份之后检测到修改，撤销会丢弃这些修改：',
                  style: TextStyle(fontSize: 11, color: Color(0xFFE3B341)),
                ),
                if (impact.changedWorkflows.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      '流程：${impact.changedWorkflows.join('、')}',
                      style: const TextStyle(
                        fontSize: 10,
                        color: Color(0xFFE3B341),
                      ),
                    ),
                  ),
                if (impact.taskMetadataChanged)
                  const Padding(
                    padding: EdgeInsets.only(top: 4),
                    child: Text(
                      '任务名称/描述/输入参数等元数据已修改',
                      style: TextStyle(fontSize: 10, color: Color(0xFFE3B341)),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ],
    );
  }

  Future<void> _undoImportUpdate() async {
    final impact = await _inspectUndoImpact(null);
    if (impact == null || !mounted) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('撤销上次更新'),
        content: _undoConfirmContent(impact),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('撤销'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() => _resolvingIssue = true);
    try {
      final updated = await widget.api.undoImportedTaskUpdate(_task.id);
      if (!mounted) return;
      setState(() => _task = updated);
      widget.onChanged?.call(updated);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _resolvingIssue = false);
    }
  }

  Future<void> _updateFromImport() async {
    final report = _task.importReport;
    if (report == null) return;
    FilePickerResult? picked;
    try {
      picked = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: const ['tsk', 'json'],
        withData: true,
      );
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
      return;
    }
    final bytes = picked?.files.firstOrNull?.bytes;
    if (bytes == null || !mounted) return;
    Map<String, dynamic> document;
    ImportReplacePreviewModel preview;
    try {
      final decoded = jsonDecode(utf8.decode(bytes));
      if (decoded is! Map) throw const FormatException('不是有效的任务文件');
      document = Map<String, dynamic>.from(decoded);
      preview = await widget.api.previewReplaceImportedTask(_task.id, document);
    } on FormatException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
      return;
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
      return;
    }
    if (!mounted) return;
    final selectedWorkflows = <String>{
      for (final workflow in preview.workflows)
        if (workflow.status != 'unchanged') workflow.id,
    };
    final selectedNodes = <String, Set<String>>{
      for (final workflow in preview.workflows)
        if (workflow.status != 'unchanged')
          workflow.id: {
            for (final node in [
              ...workflow.addedNodes,
              ...workflow.removedNodes,
              ...workflow.changedNodes,
            ])
              node.id,
          },
    };
    final selectedConnections = <String, Set<String>>{
      for (final workflow in preview.workflows)
        if (workflow.status != 'unchanged')
          workflow.id: {
            for (final connection in [
              ...workflow.addedConnections,
              ...workflow.removedConnections,
              ...workflow.changedConnections,
            ])
              connection.id,
          },
    };
    final chosen =
        await showDialog<
          ({
            List<String> workflowIds,
            List<Map<String, dynamic>> nodeSelections,
            List<Map<String, dynamic>> connectionSelections,
          })
        >(
          context: context,
          builder: (context) => StatefulBuilder(
            builder: (context, setDialogState) {
              int selectedCount() {
                var count = selectedWorkflows.length;
                for (final entry in selectedNodes.entries) {
                  if (!selectedWorkflows.contains(entry.key)) {
                    count += entry.value.length;
                  }
                }
                for (final entry in selectedConnections.entries) {
                  if (!selectedWorkflows.contains(entry.key)) {
                    count += entry.value.length;
                  }
                }
                return count;
              }

              return AlertDialog(
                title: const Text('更新导入内容'),
                content: SizedBox(
                  width: 760,
                  height: 560,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        '当前：${preview.currentWorkflowCount} 个流程 / '
                        '${preview.currentNodeCount} 个节点',
                        style: const TextStyle(fontSize: 11),
                      ),
                      Text(
                        '新文件：${preview.incomingWorkflowCount} 个流程 / '
                        '${preview.incomingNodeCount} 个节点',
                        style: const TextStyle(fontSize: 11),
                      ),
                      const SizedBox(height: 6),
                      const Text(
                        '勾选流程会整流程应用；取消流程勾选后可按节点合并。'
                        '任务 id、名称、分区和数据表保留。',
                        style: TextStyle(fontSize: 11, color: Colors.white54),
                      ),
                      const Divider(height: 16),
                      Expanded(
                        child:
                            preview.workflows.every(
                              (workflow) => workflow.status == 'unchanged',
                            )
                            ? const Center(
                                child: Text(
                                  '内容没有变化',
                                  style: TextStyle(
                                    fontSize: 12,
                                    color: Colors.white38,
                                  ),
                                ),
                              )
                            : ListView.separated(
                                itemCount: preview.workflows.length,
                                separatorBuilder: (_, __) =>
                                    const Divider(height: 1),
                                itemBuilder: (context, index) {
                                  final workflow = preview.workflows[index];
                                  final selectable =
                                      workflow.status != 'unchanged';
                                  final wholeSelected = selectedWorkflows
                                      .contains(workflow.id);
                                  return Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.stretch,
                                    children: [
                                      Row(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Checkbox(
                                            value: selectable && wholeSelected,
                                            onChanged: selectable
                                                ? (value) => setDialogState(() {
                                                    if (value == true) {
                                                      selectedWorkflows.add(
                                                        workflow.id,
                                                      );
                                                    } else {
                                                      selectedWorkflows.remove(
                                                        workflow.id,
                                                      );
                                                    }
                                                  })
                                                : null,
                                          ),
                                          Expanded(
                                            child: _buildReplaceWorkflow(
                                              workflow,
                                            ),
                                          ),
                                        ],
                                      ),
                                      if (selectable && !wholeSelected)
                                        Padding(
                                          padding: const EdgeInsets.only(
                                            left: 40,
                                            bottom: 6,
                                          ),
                                          child: Wrap(
                                            spacing: 6,
                                            runSpacing: 4,
                                            children: [
                                              for (final node
                                                  in workflow.addedNodes)
                                                _nodeSelectionChip(
                                                  workflow.id,
                                                  node,
                                                  '+ ${node.name}',
                                                  const Color(0xFF3FB950),
                                                  selectedNodes,
                                                  setDialogState,
                                                ),
                                              for (final node
                                                  in workflow.removedNodes)
                                                _nodeSelectionChip(
                                                  workflow.id,
                                                  node,
                                                  '- ${node.name}',
                                                  const Color(0xFFF85149),
                                                  selectedNodes,
                                                  setDialogState,
                                                ),
                                              for (final node
                                                  in workflow.changedNodes)
                                                _nodeSelectionChip(
                                                  workflow.id,
                                                  node,
                                                  '~ ${node.name}',
                                                  const Color(0xFFE3B341),
                                                  selectedNodes,
                                                  setDialogState,
                                                ),
                                              for (final connection
                                                  in workflow.addedConnections)
                                                _connectionSelectionChip(
                                                  workflow.id,
                                                  connection,
                                                  '+ ${connection.sourceId}'
                                                  ' → ${connection.targetId}',
                                                  const Color(0xFF3FB950),
                                                  selectedConnections,
                                                  setDialogState,
                                                ),
                                              for (final connection
                                                  in workflow
                                                      .removedConnections)
                                                _connectionSelectionChip(
                                                  workflow.id,
                                                  connection,
                                                  '- ${connection.sourceId}'
                                                  ' → ${connection.targetId}',
                                                  const Color(0xFFF85149),
                                                  selectedConnections,
                                                  setDialogState,
                                                ),
                                              for (final connection
                                                  in workflow
                                                      .changedConnections)
                                                _connectionSelectionChip(
                                                  workflow.id,
                                                  connection,
                                                  '~ ${connection.sourceId}'
                                                  ' → ${connection.targetId}',
                                                  const Color(0xFFE3B341),
                                                  selectedConnections,
                                                  setDialogState,
                                                ),
                                            ],
                                          ),
                                        ),
                                    ],
                                  );
                                },
                              ),
                      ),
                    ],
                  ),
                ),
                actions: [
                  PopupMenuButton<String>(
                    tooltip: '导出差异',
                    onSelected: (format) =>
                        _exportReplacePreview(preview, format),
                    itemBuilder: (context) => const [
                      PopupMenuItem(value: 'json', child: Text('导出差异 JSON')),
                      PopupMenuItem(value: 'html', child: Text('导出差异 HTML')),
                    ],
                    child: const Padding(
                      padding: EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(Icons.download, size: 14),
                          SizedBox(width: 4),
                          Text('导出差异', style: TextStyle(fontSize: 11)),
                        ],
                      ),
                    ),
                  ),
                  TextButton(
                    onPressed: () => Navigator.pop(context),
                    child: const Text('取消'),
                  ),
                  FilledButton(
                    onPressed: selectedCount() == 0
                        ? null
                        : () => Navigator.pop(context, (
                            workflowIds: selectedWorkflows.toList(),
                            nodeSelections: [
                              for (final entry in selectedNodes.entries)
                                if (!selectedWorkflows.contains(entry.key) &&
                                    entry.value.isNotEmpty)
                                  {
                                    'workflowId': entry.key,
                                    'nodeIds': entry.value.toList(),
                                  },
                            ],
                            connectionSelections: [
                              for (final entry in selectedConnections.entries)
                                if (!selectedWorkflows.contains(entry.key) &&
                                    entry.value.isNotEmpty)
                                  {
                                    'workflowId': entry.key,
                                    'connectionIds': entry.value.toList(),
                                  },
                            ],
                          )),
                    child: Text('应用选中（${selectedCount()}）'),
                  ),
                ],
              );
            },
          ),
        );
    if (chosen == null ||
        (chosen.workflowIds.isEmpty &&
            chosen.nodeSelections.isEmpty &&
            chosen.connectionSelections.isEmpty)) {
      return;
    }
    setState(() => _resolvingIssue = true);
    try {
      final updated = await widget.api.replaceTaskFromImport(
        _task.id,
        document,
        name: _task.name,
        workflowIds: chosen.workflowIds,
        nodeSelections: chosen.nodeSelections,
        connectionSelections: chosen.connectionSelections,
      );
      if (!mounted) return;
      setState(() => _task = updated);
      widget.onChanged?.call(updated);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _resolvingIssue = false);
    }
  }

  Widget _nodeSelectionChip(
    String workflowId,
    ImportReplaceNodeModel node,
    String label,
    Color color,
    Map<String, Set<String>> selectedNodes,
    StateSetter setDialogState,
  ) {
    final selected = selectedNodes[workflowId] ?? <String>{};
    return FilterChip(
      label: Text(label, style: TextStyle(fontSize: 10, color: color)),
      selected: selected.contains(node.id),
      visualDensity: VisualDensity.compact,
      selectedColor: color.withValues(alpha: 0.18),
      checkmarkColor: color,
      side: BorderSide(color: color.withValues(alpha: 0.35)),
      onSelected: (value) => setDialogState(() {
        if (value) {
          selected.add(node.id);
        } else {
          selected.remove(node.id);
        }
      }),
    );
  }

  Widget _connectionSelectionChip(
    String workflowId,
    ImportReplaceConnectionModel connection,
    String label,
    Color color,
    Map<String, Set<String>> selectedConnections,
    StateSetter setDialogState,
  ) {
    final selected = selectedConnections[workflowId] ?? <String>{};
    return FilterChip(
      label: Text(label, style: TextStyle(fontSize: 10, color: color)),
      selected: selected.contains(connection.id),
      visualDensity: VisualDensity.compact,
      selectedColor: color.withValues(alpha: 0.18),
      checkmarkColor: color,
      side: BorderSide(color: color.withValues(alpha: 0.35)),
      onSelected: (value) => setDialogState(() {
        if (value) {
          selected.add(connection.id);
        } else {
          selected.remove(connection.id);
        }
      }),
    );
  }

  Widget _buildReplaceWorkflow(ImportReplaceWorkflowModel workflow) {
    final (label, color, icon) = switch (workflow.status) {
      'added' => ('新流程', const Color(0xFF3FB950), Icons.add_circle_outline),
      'removed' => (
        '删除流程',
        const Color(0xFFF85149),
        Icons.remove_circle_outline,
      ),
      'changed' => (
        '有变化',
        const Color(0xFFE3B341),
        Icons.change_circle_outlined,
      ),
      _ => ('无变化', Colors.white38, Icons.check_circle_outline),
    };
    final name = workflow.incomingName ?? workflow.currentName ?? workflow.id;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(icon, size: 15, color: color),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  name,
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              Text(label, style: TextStyle(fontSize: 10, color: color)),
            ],
          ),
          if (workflow.status == 'changed' &&
              workflow.currentName != null &&
              workflow.incomingName != null &&
              workflow.currentName != workflow.incomingName)
            Padding(
              padding: const EdgeInsets.only(left: 21, top: 2),
              child: Text(
                '${workflow.currentName} → ${workflow.incomingName}',
                style: const TextStyle(fontSize: 10, color: Colors.white54),
              ),
            ),
          if (workflow.addedNodes.isNotEmpty ||
              workflow.removedNodes.isNotEmpty ||
              workflow.changedNodes.isNotEmpty ||
              workflow.unchangedNodes > 0)
            Padding(
              padding: const EdgeInsets.only(left: 21, top: 4),
              child: Wrap(
                spacing: 6,
                runSpacing: 3,
                children: [
                  for (final node in workflow.addedNodes)
                    _replaceNodeChip('+ ${node.name}', const Color(0xFF3FB950)),
                  for (final node in workflow.removedNodes)
                    _replaceNodeChip('- ${node.name}', const Color(0xFFF85149)),
                  for (final node in workflow.changedNodes)
                    _replaceNodeChip('~ ${node.name}', const Color(0xFFE3B341)),
                  if (workflow.unchangedNodes > 0)
                    _replaceNodeChip(
                      '= ${workflow.unchangedNodes} 个未变',
                      Colors.white38,
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _replaceNodeChip(String text, Color color) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(4),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Text(text, style: TextStyle(fontSize: 10, color: color)),
    );
  }

  Future<void> _retryTableImport() async {
    final report = _task.importReport;
    if (report == null || report.tableDefinitions.isEmpty) return;
    FilePickerResult? picked;
    try {
      picked = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: const ['db'],
        withData: true,
      );
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
      return;
    }
    final bytes = picked?.files.firstOrNull?.bytes;
    if (bytes == null) return;
    setState(() {
      _retryingTables = true;
      _retryCompleted = 0;
      _retryTotal = report.tableDefinitions.length;
    });
    try {
      await widget.api.importTaskTablesStreamed(
        _task.id,
        [for (final table in report.tableDefinitions) table.toJson()],
        databaseBase64: base64Encode(bytes),
        replace: true,
        onProgress: (completed, total, _) {
          if (!mounted) return;
          setState(() {
            _retryCompleted = completed;
            _retryTotal = total;
          });
        },
      );
      final updated = await widget.api.getTask(_task.id);
      if (!mounted) return;
      setState(() {
        _task = updated;
      });
      widget.onChanged?.call(updated);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _retryingTables = false);
    }
  }

  Map<String, dynamic> _replacePreviewJson(ImportReplacePreviewModel preview) {
    List<Map<String, dynamic>> nodes(List<ImportReplaceNodeModel> items) => [
      for (final node in items)
        {'id': node.id, 'name': node.name, 'typeKey': node.typeKey},
    ];
    List<Map<String, dynamic>> connections(
      List<ImportReplaceConnectionModel> items,
    ) => [
      for (final connection in items)
        {
          'id': connection.id,
          'sourceId': connection.sourceId,
          'targetId': connection.targetId,
        },
    ];
    return {
      'task': _task.name,
      'sourceName': preview.sourceName,
      'current': {
        'workflowCount': preview.currentWorkflowCount,
        'nodeCount': preview.currentNodeCount,
      },
      'incoming': {
        'workflowCount': preview.incomingWorkflowCount,
        'nodeCount': preview.incomingNodeCount,
      },
      'workflows': [
        for (final workflow in preview.workflows)
          {
            'id': workflow.id,
            'status': workflow.status,
            if (workflow.currentName != null)
              'currentName': workflow.currentName,
            if (workflow.incomingName != null)
              'incomingName': workflow.incomingName,
            'addedNodes': nodes(workflow.addedNodes),
            'removedNodes': nodes(workflow.removedNodes),
            'changedNodes': nodes(workflow.changedNodes),
            'unchangedNodes': workflow.unchangedNodes,
            'addedConnections': connections(workflow.addedConnections),
            'removedConnections': connections(workflow.removedConnections),
            'changedConnections': connections(workflow.changedConnections),
            'unchangedConnections': workflow.unchangedConnections,
          },
      ],
    };
  }

  String _replacePreviewHtml(ImportReplacePreviewModel preview) {
    String escape(Object? value) => '$value'
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
    final workflows = preview.workflows.map((workflow) {
      final nodeLines = [
        for (final node in workflow.addedNodes)
          '<li class="add">+ ${escape(node.name)} '
              '<code>${escape(node.typeKey)}</code></li>',
        for (final node in workflow.removedNodes)
          '<li class="remove">- ${escape(node.name)} '
              '<code>${escape(node.typeKey)}</code></li>',
        for (final node in workflow.changedNodes)
          '<li class="change">~ ${escape(node.name)} '
              '<code>${escape(node.typeKey)}</code></li>',
        if (workflow.unchangedNodes > 0)
          '<li class="same">= ${workflow.unchangedNodes} 个节点未变</li>',
      ].join();
      final connectionLines = [
        for (final connection in workflow.addedConnections)
          '<li class="add">+ ${escape(connection.sourceId)} → '
              '${escape(connection.targetId)}</li>',
        for (final connection in workflow.removedConnections)
          '<li class="remove">- ${escape(connection.sourceId)} → '
              '${escape(connection.targetId)}</li>',
        for (final connection in workflow.changedConnections)
          '<li class="change">~ ${escape(connection.sourceId)} → '
              '${escape(connection.targetId)}</li>',
        if (workflow.unchangedConnections > 0)
          '<li class="same">= ${workflow.unchangedConnections} 个连接未变</li>',
      ].join();
      final name = workflow.incomingName ?? workflow.currentName ?? workflow.id;
      return '''
<section>
  <h2>${escape(name)} <small>${escape(workflow.status)}</small></h2>
  <ul>$nodeLines</ul>
  <ul>$connectionLines</ul>
</section>''';
    }).join();
    return '''<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>导入差异 - ${escape(_task.name)}</title>
<style>
body { font-family: "Microsoft YaHei", sans-serif; color: #1f2933; margin: 32px; }
h1 { font-size: 22px; }
h2 { font-size: 15px; margin-top: 20px; border-bottom: 1px solid #d6dde6; }
small { color: #66788a; font-weight: normal; }
ul { font-family: Consolas, monospace; font-size: 12px; }
.add { color: #1b7f3a; } .remove { color: #b42318; }
.change { color: #a86a00; } .same { color: #66788a; }
code { font-size: 11px; }
</style></head><body>
<h1>导入差异 - ${escape(_task.name)}</h1>
<p>来源：${escape(preview.sourceName)}<br>
当前：${preview.currentWorkflowCount} 个流程 / ${preview.currentNodeCount} 个节点<br>
对比：${preview.incomingWorkflowCount} 个流程 / ${preview.incomingNodeCount} 个节点</p>
$workflows
</body></html>''';
  }

  void _exportReplacePreview(ImportReplacePreviewModel preview, String format) {
    final safe = _task.name
        .replaceAll(RegExp(r'[^\w一-龥-]+'), '-')
        .replaceAll(RegExp('-+'), '-');
    final base = safe.isEmpty ? 'task' : safe;
    if (format == 'html') {
      downloadTextFile(
        '$base.import-diff.html',
        _replacePreviewHtml(preview),
        mimeType: 'text/html',
      );
    } else {
      downloadTextFile(
        '$base.import-diff.json',
        const JsonEncoder.withIndent(
          '  ',
        ).convert(_replacePreviewJson(preview)),
      );
    }
  }

  String _reportFileName(String extension) {
    final safe = _task.name
        .replaceAll(RegExp(r'[^\w一-龥-]+'), '-')
        .replaceAll(RegExp('-+'), '-');
    return '${safe.isEmpty ? 'task' : safe}.import-report.$extension';
  }

  void _downloadImportReport() {
    downloadTextFile(_reportFileName('json'), _importReportJson());
  }

  void _exportImportHtml() {
    downloadTextFile(
      _reportFileName('html'),
      _importReportHtml(),
      mimeType: 'text/html',
    );
  }

  void _printImportReport() {
    openPrintableHtml(_importReportHtml(print: true));
  }

  Future<void> _createAllPlaceholders() async {
    final capability = await _pickCapability();
    if (capability == null || !mounted) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('全部创建占位节点'),
        content: Text(
          '将为 ${_task.importIssues.length} 个待修复节点创建 '
          '「${capability.title}」占位节点，完成后清单清空。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('创建'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() => _resolvingIssue = true);
    try {
      final updated = await widget.api.createPlaceholdersForIssues(
        _task.id,
        typeKey: capability.typeKey,
      );
      if (!mounted) return;
      setState(() => _task = updated);
      widget.onChanged?.call(updated);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _resolvingIssue = false);
    }
  }

  Future<void> _clearIssues() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('全部标记已处理'),
        content: Text('将清除 ${_task.importIssues.length} 条待修复记录，不会创建任何节点。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('清除'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() => _resolvingIssue = true);
    try {
      final updated = await widget.api.clearImportIssues(_task.id);
      if (!mounted) return;
      setState(() => _task = updated);
      widget.onChanged?.call(updated);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _resolvingIssue = false);
    }
  }

  Future<void> _showIssueTimeline() async {
    final index = await showDialog<int>(
      context: context,
      builder: (context) =>
          IssueTimelineDialog(history: _task.importIssueBackupHistory),
    );
    if (index == null || !mounted) return;
    await _undoIssueOperation(index: index);
  }

  Future<void> _showBatchUndoIssue() async {
    final maxSteps = _task.importIssueBackupHistory.length;
    if (maxSteps < 2) return;
    var count = 2;
    final selected = await showDialog<int>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          title: const Text('批量撤销待修复操作'),
          content: SizedBox(
            width: 360,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '当前有 $maxSteps 步可撤销。',
                  style: const TextStyle(fontSize: 11),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<int>(
                  key: ValueKey(count),
                  initialValue: count,
                  decoration: const InputDecoration(labelText: '撤销最近步数'),
                  items: [
                    for (var steps = 2; steps <= maxSteps; steps += 1)
                      DropdownMenuItem(value: steps, child: Text('$steps 步')),
                  ],
                  onChanged: (value) {
                    if (value != null) {
                      setDialogState(() => count = value);
                    }
                  },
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
              onPressed: () => Navigator.pop(context, count),
              child: const Text('撤销'),
            ),
          ],
        ),
      ),
    );
    if (selected == null || !mounted) return;
    await _undoIssueOperation(count: selected);
  }

  Future<void> _undoIssueOperation({int? index, int? count}) async {
    final steps = count ?? _task.importIssueBackupHistory.length;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('撤销待修复操作'),
        content: Text(
          count != null
              ? '将撤销最近 ${steps.clamp(1, _task.importIssueBackupHistory.length)} 步操作，'
                    '恢复到这些操作之前的流程与待修复清单。'
                    '任务名称、分区和数据表保持不变。'
              : index == null
              ? '将恢复最近一次占位创建、单条处理或批量处理前的流程与待修复清单。'
                    '任务名称、分区和数据表保持不变。'
              : '将恢复到所选快照；该快照之后的操作记录会被丢弃。'
                    '任务名称、分区和数据表保持不变。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('撤销'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() => _resolvingIssue = true);
    try {
      final updated = await widget.api.undoImportIssue(
        _task.id,
        index: index,
        count: count,
      );
      if (!mounted) return;
      setState(() => _task = updated);
      widget.onChanged?.call(updated);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _resolvingIssue = false);
    }
  }

  Future<void> _createFilteredPlaceholders() async {
    final indexes = _filteredIssueIndexes;
    if (indexes.isEmpty || _resolvingIssue) return;
    final capability = await _pickCapability();
    if (capability == null || !mounted) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('创建筛选结果占位节点'),
        content: Text(
          '将为 ${indexes.length} 条匹配记录创建'
          '「${capability.title}」占位节点。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('创建'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() => _resolvingIssue = true);
    try {
      final updated = await widget.api.createPlaceholdersForIssues(
        _task.id,
        typeKey: capability.typeKey,
        indexes: indexes,
      );
      if (!mounted) return;
      setState(() => _task = updated);
      widget.onChanged?.call(updated);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _resolvingIssue = false);
    }
  }

  Future<void> _dismissFilteredIssues() async {
    final indexes = _filteredIssueIndexes;
    if (indexes.isEmpty || _resolvingIssue) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('标记筛选结果已处理'),
        content: Text('将清除 ${indexes.length} 条匹配的待修复记录，不会创建任何节点。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('标记'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() => _resolvingIssue = true);
    try {
      final updated = await widget.api.clearImportIssues(
        _task.id,
        indexes: indexes,
      );
      if (!mounted) return;
      setState(() => _task = updated);
      widget.onChanged?.call(updated);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _resolvingIssue = false);
    }
  }

  Future<void> _resolveIssue(
    int index,
    String action, {
    String? typeKey,
    String? script,
  }) async {
    setState(() => _resolvingIssue = true);
    try {
      final result = await widget.api.resolveImportIssue(
        _task.id,
        index,
        action: action,
        typeKey: typeKey,
        script: script,
      );
      if (!mounted) return;
      setState(() => _task = result.task);
      widget.onChanged?.call(result.task);
      final nodeId = result.nodeId;
      if (nodeId != null) {
        widget.onRepairNode?.call(nodeId);
        Navigator.pop(context, result.task);
      }
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _resolvingIssue = false);
    }
  }

  Future<void> _save() async {
    final name = _name.text.trim();
    if (name.isEmpty) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(const SnackBar(content: Text('任务名称不能为空')));
      return;
    }
    setState(() => _saving = true);
    try {
      final title = _title.text.trim();
      final description = _description.text.trim();
      await widget.api.updateTask(
        _task.id,
        name: name,
        title: title.isEmpty ? null : title,
        clearTitle: title.isEmpty,
        description: description.isEmpty ? null : description,
        clearDescription: description.isEmpty,
      );
      final updated = await widget.api.updateBrowserSettings(
        _task.id,
        showBrowserWindow: _showBrowserWindow,
        isolatedBrowser: _isolatedBrowser,
      );
      if (!mounted) return;
      widget.onChanged?.call(updated);
      Navigator.pop(context, updated);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Text(
        text,
        style: const TextStyle(
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: Color(0xFFB8C7DB),
        ),
      ),
    );
  }
}
