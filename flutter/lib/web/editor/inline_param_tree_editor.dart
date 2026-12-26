import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import 'models.dart';
import 'param_field.dart';
import 'reference_picker_dialog.dart';

class _OutputParamRow {
  _OutputParamRow({
    required String name,
    required String title,
    required this.valueType,
    required String description,
    List<_OutputParamRow>? children,
    this.ref,
    String defaultValue = '',
    this.original,
  }) : nameController = TextEditingController(text: name),
       titleController = TextEditingController(text: title),
       descriptionController = TextEditingController(text: description),
       defaultValueController = TextEditingController(text: defaultValue),
       children = children ?? [];

  final TextEditingController nameController;
  final TextEditingController titleController;
  final TextEditingController descriptionController;
  final TextEditingController defaultValueController;
  final ParamReadModel? original;
  String valueType;
  String? ref;
  Object? parsedDefaultValue;
  String? defaultValueError;
  final List<_OutputParamRow> children;

  bool get isContainer => valueType == 'object' || valueType == 'array';

  void dispose() {
    nameController.dispose();
    titleController.dispose();
    descriptionController.dispose();
    defaultValueController.dispose();
    for (final child in children) {
      child.dispose();
    }
  }
}

/// Inline parameter tree editor; no dialog.
class InlineParamTreeEditor extends StatefulWidget {
  const InlineParamTreeEditor({
    super.key,
    required this.label,
    required this.emptyText,
    required this.nodeId,
    required this.path,
    required this.children,
    required this.onChanged,
    this.referenceNodes = const <NodeReadModel>[],
    this.taskVariables = const <TaskVariableModel>[],
    this.inputMode = false,
  });

  final String label;
  final String emptyText;
  final String nodeId;
  final String path;
  final List<ParamReadModel> children;
  final ValueChanged<List<Map<String, Object?>>> onChanged;
  final List<NodeReadModel> referenceNodes;
  final List<TaskVariableModel> taskVariables;

  /// Edit and serialize defaults for task input parameters.
  final bool inputMode;

  @override
  State<InlineParamTreeEditor> createState() => InlineParamTreeEditorState();
}

class InlineParamTreeEditorState extends State<InlineParamTreeEditor> {
  static const _types = [
    'string',
    'integer',
    'number',
    'boolean',
    'datetime',
    'object',
    'array',
  ];
  late final List<_OutputParamRow> _rows;
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _rows = [for (final child in widget.children) _fromModel(child)];
  }

  _OutputParamRow _fromModel(ParamReadModel child) {
    return _OutputParamRow(
      name: child.name,
      title: child.title ?? '',
      valueType: _types.contains(child.type) ? child.type : 'string',
      description: child.description ?? '',
      children: [for (final item in child.children) _fromModel(item)],
      ref: child.ref,
      defaultValue: widget.inputMode
          ? _formatValue(child.value ?? child.defaultValue)
          : '',
      original: child,
    );
  }

  static String _formatValue(Object? value) {
    if (value == null) return '';
    if (value is String) return value;
    try {
      return jsonEncode(value);
    } catch (_) {
      return value.toString();
    }
  }

  static ({Object? value, String? error}) _parseValue(
    String type,
    String text,
  ) {
    final trimmed = text.trim();
    if (trimmed.isEmpty) return (value: null, error: null);
    switch (type) {
      case 'integer':
        final value = int.tryParse(trimmed);
        return value == null
            ? (value: null, error: '需要整数')
            : (value: value, error: null);
      case 'number':
        final value = double.tryParse(trimmed);
        return value == null
            ? (value: null, error: '需要数字')
            : (value: value, error: null);
      case 'boolean':
        if (trimmed == 'true') return (value: true, error: null);
        if (trimmed == 'false') return (value: false, error: null);
        return (value: null, error: '需要 true 或 false');
      case 'object':
      case 'array':
        try {
          return (value: jsonDecode(trimmed), error: null);
        } catch (_) {
          return (value: null, error: '需要合法 JSON');
        }
      default:
        return (value: text, error: null);
    }
  }

  bool _validateRows(List<_OutputParamRow> rows) {
    var valid = true;
    for (final row in rows) {
      if (widget.inputMode) {
        final defaultValue = _parseValue(
          row.valueType,
          row.defaultValueController.text,
        );
        row.parsedDefaultValue = defaultValue.value;
        row.defaultValueError = defaultValue.error;
        if (defaultValue.error != null) valid = false;
      }
      if (!_validateRows(row.children)) valid = false;
    }
    return valid;
  }

  @override
  void dispose() {
    _debounce?.cancel();
    for (final row in _rows) {
      row.dispose();
    }
    super.dispose();
  }

  void _scheduleCommit() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), _commit);
  }

  Map<String, Object?>? _rowMap(_OutputParamRow row, String path) {
    final name = row.nameController.text.trim();
    if (name.isEmpty) return null;
    final childPath = '$path/$name';
    final original = row.original;
    return {
      'id': '${widget.nodeId}/${widget.path}/$childPath',
      'name': name,
      'valueType': row.valueType,
      'children': [
        for (var index = 0; index < row.children.length; index += 1)
          if (_rowMap(row.children[index], '$childPath/$index')
              case final child?)
            child,
      ],
      if (row.descriptionController.text.trim().isNotEmpty)
        'description': row.descriptionController.text.trim(),
      if (row.ref != null) 'ref': row.ref,
      if (widget.inputMode && row.parsedDefaultValue != null)
        'defaultValue': row.parsedDefaultValue,
      if (original?.required == true) 'required': true,
      if (original?.sensitive == true) 'sensitive': true,
      if (row.titleController.text.trim().isNotEmpty)
        'title': row.titleController.text.trim(),
      if (original?.order != null) 'order': original!.order,
      if (original?.visible != null) 'visible': original!.visible,
      if (original?.editor != null) 'editor': original!.editor,
      if (original != null && original.options.isNotEmpty)
        'options': original.options,
    };
  }

  void _commit() {
    if (widget.inputMode) {
      final valid = _validateRows(_rows);
      if (!valid) {
        setState(() {});
        return;
      }
      setState(() {});
    }
    final children = <Map<String, Object?>>[];
    for (var index = 0; index < _rows.length; index += 1) {
      final item = _rowMap(_rows[index], '$index');
      if (item != null) children.add(item);
    }
    widget.onChanged(children);
  }

  Future<void> _pickRowRef(_OutputParamRow row) async {
    final ref = await showDialog<String>(
      context: context,
      builder: (context) => ReferencePickerDialog(
        nodes: widget.referenceNodes,
        taskVariables: widget.taskVariables,
      ),
    );
    if (ref == null || ref.isEmpty) return;
    setState(() => row.ref = ref);
    _commit();
  }

  void _addRow([_OutputParamRow? parent]) {
    setState(() {
      final row = _OutputParamRow(
        name: '',
        title: '',
        valueType: 'string',
        description: '',
      );
      if (parent == null) {
        _rows.add(row);
      } else {
        parent.children.add(row);
      }
    });
  }

  void _removeRow(List<_OutputParamRow> siblings, _OutputParamRow row) {
    setState(() => siblings.remove(row));
    row.dispose();
    _commit();
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: ParamTitle(
                  label: widget.label,
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: Colors.white,
                  ),
                ),
              ),
              TextButton.icon(
                onPressed: () => _addRow(),
                icon: const Icon(Icons.add, size: 15),
                label: const Text('添加', style: TextStyle(fontSize: 11)),
              ),
            ],
          ),
          for (final row in _rows) ..._buildRow(row, _rows, 0),
          if (_rows.isEmpty)
            Text(
              widget.emptyText,
              style: const TextStyle(fontSize: 10, color: Colors.white38),
            ),
        ],
      ),
    );
  }

  InputDecoration _fieldDecoration({
    required String label,
    String? hintText,
    String? errorText,
  }) {
    return InputDecoration(
      labelText: label,
      hintText: hintText,
      errorText: errorText,
      errorStyle: const TextStyle(fontSize: 9),
      floatingLabelBehavior: FloatingLabelBehavior.always,
      floatingLabelStyle: const TextStyle(
        fontSize: 10,
        color: Color(0xFF9DB7D9),
      ),
      hintStyle: const TextStyle(fontSize: 10, color: Colors.white30),
      isDense: true,
      contentPadding: const EdgeInsets.fromLTRB(8, 14, 8, 8),
      border: const OutlineInputBorder(),
    );
  }

  Widget _rowAction({
    required String tooltip,
    required VoidCallback onPressed,
    required IconData icon,
    Color? color,
  }) {
    return IconButton(
      tooltip: tooltip,
      onPressed: onPressed,
      constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
      padding: EdgeInsets.zero,
      visualDensity: VisualDensity.compact,
      icon: Icon(icon, size: 14, color: color),
    );
  }

  List<Widget> _buildRow(
    _OutputParamRow row,
    List<_OutputParamRow> siblings,
    int depth,
  ) {
    final defaultValueIsJson =
        row.valueType == 'object' || row.valueType == 'array';
    final nameLabel =
        widget.inputMode || widget.path.toLowerCase().contains('params')
        ? '参数名'
        : '字段名';
    return [
      Padding(
        padding: EdgeInsets.only(left: depth * 14.0, bottom: 8),
        child: Container(
          padding: const EdgeInsets.fromLTRB(8, 6, 6, 8),
          decoration: BoxDecoration(
            color: const Color(0xFF151C25),
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: const Color(0xFF2B3442)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  if (row.isContainer)
                    const Padding(
                      padding: EdgeInsets.only(right: 4),
                      child: Icon(
                        Icons.account_tree_outlined,
                        size: 13,
                        color: Colors.white38,
                      ),
                    ),
                  Expanded(
                    child: TextFormField(
                      controller: row.nameController,
                      style: const TextStyle(fontSize: 11),
                      decoration: _fieldDecoration(label: nameLabel),
                      onChanged: (_) => _scheduleCommit(),
                    ),
                  ),
                  const SizedBox(width: 6),
                  SizedBox(
                    width: 108,
                    child: DropdownButtonFormField<String>(
                      initialValue: row.valueType,
                      isExpanded: true,
                      isDense: true,
                      decoration: _fieldDecoration(label: '类型'),
                      style: const TextStyle(fontSize: 11, color: Colors.white),
                      dropdownColor: const Color(0xFF1A2028),
                      items: [
                        for (final type in _types)
                          DropdownMenuItem(value: type, child: Text(type)),
                      ],
                      onChanged: (value) {
                        if (value == null) return;
                        setState(() => row.valueType = value);
                        _scheduleCommit();
                      },
                    ),
                  ),
                  if (widget.referenceNodes.isNotEmpty)
                    _rowAction(
                      tooltip: row.ref == null ? '引用节点输出' : '更换引用',
                      onPressed: () => _pickRowRef(row),
                      icon: row.ref == null ? Icons.link : Icons.link_off,
                      color: row.ref == null
                          ? Colors.white54
                          : const Color(0xFF79B8FF),
                    ),
                  if (row.isContainer)
                    _rowAction(
                      tooltip: '添加下级参数',
                      onPressed: () => _addRow(row),
                      icon: Icons.add,
                      color: Colors.white54,
                    ),
                  _rowAction(
                    tooltip: '删除',
                    onPressed: () => _removeRow(siblings, row),
                    icon: Icons.close,
                    color: Colors.white54,
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Row(
                children: [
                  Expanded(
                    flex: 3,
                    child: TextFormField(
                      controller: row.titleController,
                      style: const TextStyle(fontSize: 11),
                      decoration: _fieldDecoration(
                        label: '标题',
                        hintText: '可选，用于界面显示',
                      ),
                      onChanged: (_) => _scheduleCommit(),
                    ),
                  ),
                  const SizedBox(width: 6),
                  if (widget.inputMode)
                    Expanded(
                      flex: 4,
                      child: TextFormField(
                        controller: row.defaultValueController,
                        style: const TextStyle(fontSize: 11),
                        decoration: _fieldDecoration(
                          label: '默认值',
                          hintText: defaultValueIsJson ? 'JSON，可留空' : '可留空',
                          errorText: row.defaultValueError,
                        ),
                        onChanged: (_) => _scheduleCommit(),
                      ),
                    )
                  else
                    Expanded(
                      flex: 4,
                      child: TextFormField(
                        controller: row.descriptionController,
                        style: const TextStyle(fontSize: 11),
                        decoration: _fieldDecoration(label: '描述'),
                        onChanged: (_) => _scheduleCommit(),
                      ),
                    ),
                ],
              ),
              if (widget.inputMode) ...[
                const SizedBox(height: 6),
                TextFormField(
                  controller: row.descriptionController,
                  style: const TextStyle(fontSize: 11),
                  decoration: _fieldDecoration(label: '描述'),
                  onChanged: (_) => _scheduleCommit(),
                ),
              ],
            ],
          ),
        ),
      ),
      for (final child in row.children)
        ..._buildRow(child, row.children, depth + 1),
    ];
  }
}
