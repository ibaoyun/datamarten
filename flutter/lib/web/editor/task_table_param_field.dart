import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';
import 'param_view.dart';
import 'task_table_editor_dialog.dart';

/// Dropdown for selecting a task table in a node parameter.
class TaskTableParamField extends StatefulWidget {
  const TaskTableParamField({
    super.key,
    required this.api,
    required this.task,
    required this.value,
    required this.onChanged,
  });

  final DataMartenApi api;
  final TaskSummary task;
  final String value;
  final ValueChanged<String> onChanged;

  @override
  State<TaskTableParamField> createState() => _TaskTableParamFieldState();
}

class _TaskTableParamFieldState extends State<TaskTableParamField> {
  List<TaskTableInfo> _tables = const [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final tables = await widget.api.listTaskTables(widget.task.id);
      if (mounted) setState(() => _tables = tables);
    } catch (_) {
      // Keep the current value editable through the text fallback.
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _manage() async {
    await showDialog<void>(
      context: context,
      builder: (context) => TaskTableEditorDialog(
        api: widget.api,
        task: widget.task,
        initialTableId: widget.value,
      ),
    );
    if (mounted) await _load();
  }

  Future<void> _pickCursor() async {
    final tableId = widget.value;
    final table = _tables.where((item) => item.id == tableId).firstOrNull;
    if (tableId.isEmpty || table == null) return;
    try {
      final page = await widget.api.getTaskTableRecords(
        widget.task.id,
        tableId,
        limit: 200,
      );
      if (!mounted) return;
      final selected = await showDialog<int>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('设置游标 · ${table.displayName}'),
          content: SizedBox(
            width: 620,
            height: 460,
            child: ListView.builder(
              itemCount: page.rows.length,
              itemBuilder: (context, index) {
                final row = page.rows[index];
                final rowId = index < page.rowIds.length
                    ? page.rowIds[index]
                    : null;
                final preview = table.fields
                    .take(4)
                    .map((field) => '${field.name}=${row[field.name] ?? ''}')
                    .join('，');
                return ListTile(
                  dense: true,
                  enabled: rowId != null,
                  selected: rowId != null && rowId == table.cursorRowId,
                  leading: Text(
                    '${index + 1}',
                    style: const TextStyle(fontSize: 11),
                  ),
                  title: Text(
                    preview,
                    style: const TextStyle(fontSize: 11),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  onTap: rowId == null
                      ? null
                      : () => Navigator.pop(context, rowId),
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
      if (selected == null) return;
      await widget.api.setTaskTableCursor(widget.task.id, tableId, selected);
      if (mounted) await _load();
    } catch (error) {
      // Keep the parameter editable; a transient cursor failure is not fatal.
    }
  }

  @override
  Widget build(BuildContext context) {
    final match = _tables
        .where((table) => table.id == widget.value)
        .firstOrNull;
    final view = ParamView(
      rawValue: widget.value,
      displayValue: match?.displayName,
      options: [
        for (final table in _tables)
          ParamViewOption(
            value: table.id,
            label: table.displayName,
            description: '${table.fields.length} 个字段',
          ),
      ],
      error: !_loading && widget.value.isNotEmpty && match == null
          ? '数据表不存在'
          : null,
      helper: '显示表名，保存稳定表 ID',
    );
    return Row(
      children: [
        Expanded(
          child: ParamViewSelect(
            key: ValueKey('${widget.value}-${_tables.length}'),
            label: '数据表',
            view: view,
            onChanged: widget.onChanged,
            required: true,
          ),
        ),
        IconButton(
          tooltip: '设置游标',
          onPressed: _loading || widget.value.isEmpty ? null : _pickCursor,
          icon: const Icon(Icons.my_location, size: 16),
        ),
        IconButton(
          tooltip: '管理数据表',
          onPressed: _loading ? null : _manage,
          icon: const Icon(Icons.table_chart_outlined, size: 16),
        ),
      ],
    );
  }
}
