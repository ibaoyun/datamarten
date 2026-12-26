import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';
import 'param_field.dart';

/// Selects primary-key fields from the target table schema.
class TableKeyFieldsParamField extends StatefulWidget {
  const TableKeyFieldsParamField({
    super.key,
    required this.api,
    required this.taskId,
    required this.tableRef,
    required this.values,
    required this.onChanged,
  });

  final DataMartenApi api;
  final String taskId;
  final String tableRef;
  final List<String> values;
  final ValueChanged<List<String>> onChanged;

  @override
  State<TableKeyFieldsParamField> createState() =>
      _TableKeyFieldsParamFieldState();
}

class _TableKeyFieldsParamFieldState extends State<TableKeyFieldsParamField> {
  List<TaskTableField> _fields = const [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(TableKeyFieldsParamField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.tableRef != widget.tableRef) _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final tables = await widget.api.listTaskTables(widget.taskId);
      final table = tables
          .where(
            (item) =>
                item.id == widget.tableRef || item.name == widget.tableRef,
          )
          .firstOrNull;
      if (!mounted) return;
      setState(() {
        _fields = table?.fields ?? const [];
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _add(String name) {
    if (widget.values.contains(name)) return;
    widget.onChanged([...widget.values, name]);
  }

  void _remove(String name) {
    widget.onChanged([
      for (final value in widget.values)
        if (value != name) value,
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final available = [
      for (final field in _fields)
        if (!widget.values.contains(field.name)) field,
    ];
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: ParamTitle(
                  label: '主键字段',
                  typeLabel: paramShortType('array'),
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: Colors.white,
                  ),
                ),
              ),
              PopupMenuButton<String>(
                enabled: !_loading && available.isNotEmpty,
                tooltip: '添加主键字段',
                onSelected: _add,
                itemBuilder: (context) => [
                  for (final field in available)
                    PopupMenuItem(
                      value: field.name,
                      child: Text(
                        field.name,
                        style: const TextStyle(fontSize: 12),
                      ),
                    ),
                ],
                child: const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.add, size: 15),
                      SizedBox(width: 3),
                      Text('添加字段', style: TextStyle(fontSize: 11)),
                    ],
                  ),
                ),
              ),
            ],
          ),
          if (widget.tableRef.isEmpty)
            const Text(
              '请先选择数据表。',
              style: TextStyle(fontSize: 10, color: Colors.white38),
            )
          else if (_loading)
            const Text(
              '加载字段…',
              style: TextStyle(fontSize: 10, color: Colors.white38),
            )
          else if (widget.values.isEmpty)
            const Text(
              '未设置主键字段；写入时不会按主键去重。',
              style: TextStyle(fontSize: 10, color: Colors.white38),
            )
          else
            Wrap(
              spacing: 6,
              runSpacing: 4,
              children: [
                for (final name in widget.values)
                  InputChip(
                    label: Text(name, style: const TextStyle(fontSize: 10)),
                    visualDensity: VisualDensity.compact,
                    onDeleted: () => _remove(name),
                    deleteIcon: const Icon(Icons.close, size: 13),
                  ),
              ],
            ),
        ],
      ),
    );
  }
}
