import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';
import 'param_field.dart';

/// Table schema manager: create/rename/delete tables and edit fields.
class TaskTableEditorDialog extends StatefulWidget {
  const TaskTableEditorDialog({
    super.key,
    required this.api,
    required this.task,
    this.initialTableId,
    this.onChanged,
  });

  final DataMartenApi api;
  final TaskSummary task;
  final String? initialTableId;
  final VoidCallback? onChanged;

  @override
  State<TaskTableEditorDialog> createState() => _TaskTableEditorDialogState();
}

class _TaskTableEditorDialogState extends State<TaskTableEditorDialog> {
  List<TaskTableInfo> _tables = const [];
  TaskTableInfo? _selected;
  List<TaskTableField> _fields = [];
  List<String> _fieldKeys = [];
  int _fieldKeySeq = 0;
  bool _loading = true;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final tables = await widget.api.listTaskTables(widget.task.id);
      if (!mounted) return;
      final selected = tables
          .where((item) => item.id == widget.initialTableId)
          .firstOrNull;
      setState(() {
        _tables = tables;
        _selected = selected ?? (tables.isEmpty ? null : tables.first);
        _adoptFields(_selected?.fields ?? const []);
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = '操作失败：$error');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _select(TaskTableInfo table) {
    setState(() {
      _selected = table;
      _adoptFields(table.fields);
      _error = null;
    });
  }

  void _adoptFields(Iterable<TaskTableField> fields) {
    _fields = [...fields];
    _fieldKeys = [
      for (var i = 0; i < _fields.length; i++) 'field-${_fieldKeySeq++}',
    ];
  }

  Future<void> _newTable() async {
    final controller = TextEditingController(
      text: 'table_${_tables.length + 1}',
    );
    final id = await _promptText(
      title: '新建数据表',
      label: '表名',
      controller: controller,
    );
    if (id == null || id.trim().isEmpty) return;
    try {
      setState(() => _saving = true);
      final table = await widget.api.createTaskTable(
        widget.task.id,
        id.trim(),
        [
          const TaskTableField(
            name: 'id',
            valueType: 'string',
            isPrimaryKey: true,
          ),
        ],
      );
      if (!mounted) return;
      setState(() {
        _tables = [..._tables, table];
        _selected = table;
        _adoptFields(table.fields);
      });
      widget.onChanged?.call();
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = '操作失败：$error');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _renameTable(TaskTableInfo table) async {
    final controller = TextEditingController(text: table.displayName);
    final next = await _promptText(
      title: '修改表名',
      label: '表名',
      controller: controller,
      hint: '表名可随时修改，不会影响节点引用',
    );
    if (next == null ||
        next.trim().isEmpty ||
        next.trim() == table.displayName) {
      return;
    }
    try {
      setState(() => _saving = true);
      final renamed = await widget.api.renameTaskTableName(
        widget.task.id,
        table.id,
        next.trim(),
      );
      if (!mounted) return;
      setState(() {
        _tables = _tables
            .map((item) => item.id == table.id ? renamed : item)
            .toList();
        if (_selected?.id == table.id) _selected = renamed;
      });
      widget.onChanged?.call();
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = '操作失败：$error');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _deleteTable(TaskTableInfo table) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除数据表'),
        content: Text('确定删除表“${table.displayName}”及全部记录吗？'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    try {
      setState(() => _saving = true);
      await widget.api.deleteTaskTable(widget.task.id, table.id);
      if (!mounted) return;
      setState(() {
        final wasSelected = _selected?.id == table.id;
        _tables = _tables.where((item) => item.id != table.id).toList();
        if (wasSelected || _selected == null) {
          _selected = _tables.isEmpty ? null : _tables.first;
          _adoptFields(_selected?.fields ?? const []);
        }
      });
      widget.onChanged?.call();
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = '操作失败：$error');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<bool> _saveFields() async {
    final table = _selected;
    if (table == null) return false;
    final seen = <String>{};
    for (final field in _fields) {
      final name = field.name.trim();
      if (name.isEmpty) {
        setState(() => _error = '字段名不能为空');
        return false;
      }
      if (!seen.add(name)) {
        setState(() => _error = '字段名重复：$name');
        return false;
      }
    }
    try {
      setState(() {
        _saving = true;
        _error = null;
      });
      final updated = await widget.api.updateTaskTableFields(
        widget.task.id,
        table.id,
        _fields,
      );
      if (!mounted) return false;
      setState(() {
        _tables = _tables
            .map((item) => item.id == table.id ? updated : item)
            .toList();
        _selected = updated;
        _adoptFields(updated.fields);
      });
      widget.onChanged?.call();
      return true;
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
      return false;
    } catch (error) {
      if (mounted) setState(() => _error = '操作失败：$error');
      return false;
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<String?> _promptText({
    required String title,
    required String label,
    required TextEditingController controller,
    String? hint,
  }) {
    return showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: SizedBox(
          width: 360,
          child: TextField(
            controller: controller,
            decoration: InputDecoration(labelText: label, hintText: hint),
            onSubmitted: (value) => Navigator.pop(context, value),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, controller.text),
            child: const Text('确定'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.sizeOf(context);
    final dialogWidth = (media.width - 96).clamp(720.0, 1260.0);
    final dialogHeight = (media.height - 180).clamp(480.0, 780.0);
    return AlertDialog(
      title: Row(
        children: [
          const Expanded(child: Text('数据表管理')),
          IconButton(
            tooltip: '关闭',
            padding: EdgeInsets.zero,
            visualDensity: VisualDensity.compact,
            constraints: const BoxConstraints.tightFor(width: 32, height: 32),
            hoverColor: const Color(0xFFC42B1C),
            onPressed: () => Navigator.pop(context),
            icon: const Icon(Icons.close, size: 16, color: Colors.white70),
          ),
        ],
      ),
      insetPadding: const EdgeInsets.symmetric(horizontal: 32, vertical: 24),
      titlePadding: const EdgeInsets.fromLTRB(20, 8, 16, 0),
      contentPadding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
      content: SizedBox(
        width: dialogWidth,
        height: dialogHeight,
        child: _loading
            ? const Center(child: CircularProgressIndicator(strokeWidth: 2))
            : Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SizedBox(width: 270, child: _tableList()),
                  const VerticalDivider(width: 24),
                  Expanded(child: _fieldEditor()),
                ],
              ),
      ),
      actions: [
        if (_error != null)
          Expanded(
            child: Text(
              _error!,
              style: const TextStyle(fontSize: 11, color: Color(0xFFF85149)),
            ),
          ),
        OutlinedButton(
          onPressed: _saving || _selected == null ? null : _saveFields,
          child: const Text('保存'),
        ),
        FilledButton(
          onPressed: _saving || _selected == null
              ? null
              : () async {
                  final saved = await _saveFields();
                  if (saved && mounted) Navigator.pop(context);
                },
          child: Text(_saving ? '保存中…' : '保存并关闭'),
        ),
      ],
    );
  }

  Widget _tableList() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const Text('表', style: TextStyle(fontWeight: FontWeight.w600)),
            const Spacer(),
            IconButton(
              tooltip: '新建表',
              onPressed: _saving ? null : _newTable,
              icon: const Icon(Icons.add, size: 18),
            ),
          ],
        ),
        Expanded(
          child: ListView(
            children: [
              for (final table in _tables)
                ListTile(
                  dense: true,
                  contentPadding: const EdgeInsets.symmetric(
                    horizontal: 16,
                    vertical: 2,
                  ),
                  minLeadingWidth: 24,
                  horizontalTitleGap: 8,
                  selected: table.id == _selected?.id,
                  leading: const Icon(Icons.table_chart_outlined, size: 16),
                  title: Text(
                    table.displayName,
                    style: const TextStyle(fontSize: 12),
                    overflow: TextOverflow.ellipsis,
                  ),
                  subtitle: Text(
                    '${table.count} 行 · ${table.fields.length} 字段',
                    style: const TextStyle(fontSize: 10),
                  ),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        tooltip: '改表名',
                        visualDensity: VisualDensity.compact,
                        padding: EdgeInsets.zero,
                        constraints: const BoxConstraints(
                          minWidth: 28,
                          minHeight: 28,
                        ),
                        onPressed: _saving ? null : () => _renameTable(table),
                        icon: const Icon(Icons.edit_outlined, size: 16),
                      ),
                      const SizedBox(width: 16),
                      IconButton(
                        tooltip: '删除表',
                        visualDensity: VisualDensity.compact,
                        padding: EdgeInsets.zero,
                        constraints: const BoxConstraints(
                          minWidth: 28,
                          minHeight: 28,
                        ),
                        onPressed: _saving ? null : () => _deleteTable(table),
                        icon: const Icon(Icons.delete_outline, size: 16),
                      ),
                    ],
                  ),
                  onTap: _saving ? null : () => _select(table),
                ),
              if (_tables.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: Text(
                    '还没有数据表',
                    style: TextStyle(fontSize: 11, color: Colors.white38),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _fieldEditor() {
    final table = _selected;
    if (table == null) {
      return const Center(
        child: Text(
          '新建一张数据表开始',
          style: TextStyle(fontSize: 12, color: Colors.white38),
        ),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                table.displayName,
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            Text(
              '${table.count} 行',
              style: const TextStyle(fontSize: 11, color: Colors.white54),
            ),
            const SizedBox(width: 8),
            OutlinedButton.icon(
              onPressed: _saving
                  ? null
                  : () => setState(() {
                      _fields.add(
                        TaskTableField(
                          name: 'field_${_fields.length + 1}',
                          valueType: 'string',
                        ),
                      );
                      _fieldKeys.add('field-${_fieldKeySeq++}');
                    }),
              icon: const Icon(Icons.add, size: 15),
              label: const Text('新增字段'),
            ),
          ],
        ),
        const SizedBox(height: 8),
        const Row(
          children: [
            SizedBox(width: 36),
            SizedBox(width: 260, child: Text('字段名')),
            SizedBox(width: 8),
            Expanded(child: Text('描述')),
            SizedBox(width: 8),
            SizedBox(width: 140, child: Text('类型')),
            SizedBox(width: 8),
            SizedBox(width: 60, child: Text('主键')),
            SizedBox(width: 64, child: SectionTitle(label: '操作')),
          ],
        ),
        const Divider(height: 12),
        Expanded(
          child: ReorderableListView.builder(
            buildDefaultDragHandles: false,
            itemCount: _fields.length,
            onReorder: (oldIndex, newIndex) {
              setState(() {
                if (newIndex > oldIndex) newIndex -= 1;
                final field = _fields.removeAt(oldIndex);
                _fields.insert(newIndex, field);
                final key = _fieldKeys.removeAt(oldIndex);
                _fieldKeys.insert(newIndex, key);
              });
            },
            itemBuilder: (context, index) {
              final field = _fields[index];
              return _fieldRow(field, index);
            },
          ),
        ),
      ],
    );
  }

  Widget _fieldRow(TaskTableField field, int index) {
    return Padding(
      key: ValueKey(_fieldKeys[index]),
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          ReorderableDragStartListener(
            index: index,
            child: const SizedBox(
              width: 36,
              child: Icon(
                Icons.drag_indicator,
                size: 18,
                color: Colors.white38,
              ),
            ),
          ),
          SizedBox(
            width: 260,
            child: TextFormField(
              initialValue: field.name,
              style: const TextStyle(fontSize: 12),
              decoration: _inputDecoration(),
              onChanged: (value) {
                final current = _fields[index];
                _fields[index] = TaskTableField(
                  name: value,
                  valueType: current.valueType,
                  isPrimaryKey: current.isPrimaryKey,
                  description: current.description,
                );
              },
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: TextFormField(
              initialValue: field.description,
              style: const TextStyle(fontSize: 12),
              decoration: _inputDecoration(),
              onChanged: (value) {
                final current = _fields[index];
                _fields[index] = TaskTableField(
                  name: current.name,
                  valueType: current.valueType,
                  isPrimaryKey: current.isPrimaryKey,
                  description: value,
                );
              },
            ),
          ),
          const SizedBox(width: 8),
          SizedBox(
            width: 140,
            child: DropdownButtonFormField<String>(
              initialValue: _types.contains(field.valueType)
                  ? field.valueType
                  : 'string',
              isDense: true,
              decoration: _inputDecoration(),
              style: const TextStyle(fontSize: 12, color: Colors.white),
              dropdownColor: const Color(0xFF1A2028),
              items: [
                for (final type in _types)
                  DropdownMenuItem(
                    value: type,
                    child: Text(
                      type,
                      style: const TextStyle(color: Colors.white),
                    ),
                  ),
              ],
              onChanged: (value) {
                if (value == null) return;
                setState(() {
                  final current = _fields[index];
                  _fields[index] = TaskTableField(
                    name: current.name,
                    valueType: value,
                    isPrimaryKey: current.isPrimaryKey,
                    description: current.description,
                  );
                });
              },
            ),
          ),
          const SizedBox(width: 8),
          SizedBox(
            width: 60,
            child: Checkbox(
              value: field.isPrimaryKey,
              onChanged: (value) {
                setState(() {
                  final current = _fields[index];
                  _fields[index] = TaskTableField(
                    name: current.name,
                    valueType: current.valueType,
                    isPrimaryKey: value ?? false,
                    description: current.description,
                  );
                });
              },
            ),
          ),
          SizedBox(
            width: 48,
            child: IconButton(
              tooltip: '删除字段',
              onPressed: _saving
                  ? null
                  : () => setState(() {
                      _fields.removeAt(index);
                      _fieldKeys.removeAt(index);
                    }),
              icon: const Icon(Icons.delete_outline, size: 16),
            ),
          ),
        ],
      ),
    );
  }

  static const _types = [
    'string',
    'integer',
    'number',
    'boolean',
    'object',
    'array',
    'datetime',
  ];

  InputDecoration _inputDecoration() {
    return const InputDecoration(
      isDense: true,
      contentPadding: EdgeInsets.symmetric(horizontal: 8, vertical: 8),
      border: OutlineInputBorder(),
    );
  }
}
