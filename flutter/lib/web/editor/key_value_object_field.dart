import 'dart:async';

import 'package:flutter/material.dart';

import 'models.dart';
import 'param_field.dart';
import 'reference_picker_dialog.dart';

/// Reusable row editor for free-form object parameters.
///
/// Backed by either `param.value` (a literal object) or `param.children`
/// (rows that may each contain a reference). It always emits child parameter
/// maps so property names stay editable even after references are introduced.
class KeyValueRowsField extends StatefulWidget {
  const KeyValueRowsField({
    super.key,
    required this.param,
    required this.referenceNodes,
    required this.taskVariables,
    required this.onChanged,
    this.typed = false,
    this.keyHint = '属性名',
    this.valueHint = '属性值',
    this.addLabel = '添加属性',
  });

  final ParamReadModel param;
  final List<NodeReadModel> referenceNodes;
  final List<TaskVariableModel> taskVariables;
  final ValueChanged<List<Map<String, Object?>>> onChanged;

  /// When true, values are parsed as JSON/typed values like row metadata
  /// allows. Otherwise values stay as plain text (headers, query, etc.).
  final bool typed;
  final String keyHint;
  final String valueHint;
  final String addLabel;

  @override
  State<KeyValueRowsField> createState() => _KeyValueRowsFieldState();
}

class _KeyValueRowsRow {
  _KeyValueRowsRow({
    required this.id,
    String name = '',
    String value = '',
    this.ref,
    this.template,
  }) : nameController = TextEditingController(text: name),
       valueController = TextEditingController(text: value);

  final String id;
  final Map<String, Object?>? template;
  final TextEditingController nameController;
  final TextEditingController valueController;
  final FocusNode nameFocus = FocusNode();
  final FocusNode valueFocus = FocusNode();
  String? ref;

  void dispose() {
    nameController.dispose();
    valueController.dispose();
    nameFocus.dispose();
    valueFocus.dispose();
  }
}

class _KeyValueRowsFieldState extends State<KeyValueRowsField> {
  late List<_KeyValueRowsRow> _rows;
  late String _signature;
  Timer? _debounce;
  int _sequence = 0;
  String? _error;

  @override
  void initState() {
    super.initState();
    _rows = _parseRows(widget.param);
    _signature = _signatureOf(widget.param);
  }

  @override
  void didUpdateWidget(covariant KeyValueRowsField oldWidget) {
    super.didUpdateWidget(oldWidget);
    final next = _signatureOf(widget.param);
    if (next == _signature) return;
    _signature = next;
    final editing = _rows.any(
      (row) => row.nameFocus.hasFocus || row.valueFocus.hasFocus,
    );
    if (editing) return;
    for (final row in _rows) {
      row.dispose();
    }
    _rows = _parseRows(widget.param);
    _error = null;
  }

  @override
  void dispose() {
    _debounce?.cancel();
    for (final row in _rows) {
      row.dispose();
    }
    super.dispose();
  }

  String _newId() =>
      'row-${DateTime.now().microsecondsSinceEpoch}-${_sequence++}';

  String _signatureOf(ParamReadModel param) {
    if (param.children.isNotEmpty) {
      return 'children:${param.children.map((child) => '${child.id}|${child.name}|'
          '${child.ref ?? ''}|${child.type}|${child.editor ?? ''}|'
          '${ParamValueCodec.format(child.value)}|'
          '${ParamValueCodec.format(child.defaultValue)}').join(';')}';
    }
    final value = param.value;
    if (value is Map) {
      return 'map:${value.entries.map((entry) => '${entry.key}='
          '${ParamValueCodec.format(entry.value)}').join(';')}';
    }
    return 'empty';
  }

  Map<String, Object?> _childTemplate(ParamReadModel child) {
    return {
      if (child.id != null) 'id': child.id,
      'valueType': child.type,
      if (child.required) 'required': true,
      if (child.sensitive) 'sensitive': true,
      if (child.description != null) 'description': child.description,
      if (child.title != null) 'title': child.title,
      if (child.order != null) 'order': child.order,
      if (child.visible != null) 'visible': child.visible,
      if (child.editor != null) 'editor': child.editor,
      if (child.options.isNotEmpty) 'options': child.options,
      if (child.defaultValue != null) 'defaultValue': child.defaultValue,
    };
  }

  List<_KeyValueRowsRow> _parseRows(ParamReadModel param) {
    if (param.children.isNotEmpty) {
      return [
        for (final child in param.children)
          _KeyValueRowsRow(
            id: child.id ?? _newId(),
            name: child.name,
            value: ParamValueCodec.format(child.value ?? child.defaultValue),
            ref: child.ref,
            template: _childTemplate(child),
          ),
      ];
    }
    final value = param.value;
    if (value is Map) {
      return [
        for (final entry in value.entries)
          _KeyValueRowsRow(
            id: _newId(),
            name: entry.key.toString(),
            value: ParamValueCodec.format(entry.value),
          ),
      ];
    }
    return [];
  }

  Object? _parseRowValue(_KeyValueRowsRow row) {
    final text = row.valueController.text;
    if (!widget.typed) return text;
    final templateType = row.template?['valueType']?.toString();
    final type = templateType == null || templateType.isEmpty
        ? 'object'
        : templateType;
    if (type == 'string') return text;
    if (text.trim().isEmpty) return '';
    return ParamValueCodec.parse(type, text);
  }

  void _scheduleCommit() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 500), _commit);
  }

  void _showError(String? message) {
    if (_error == message) return;
    setState(() => _error = message);
  }

  void _commit() {
    final seen = <String>{};
    String? duplicate;
    final children = <Map<String, Object?>>[];
    for (final row in _rows) {
      final name = row.nameController.text.trim();
      if (name.isEmpty) continue;
      if (!seen.add(name)) {
        duplicate = name;
        break;
      }
      final template = row.template;
      final child = <String, Object?>{
        ...?template,
        'id': row.id,
        'name': name,
        'valueType':
            template?['valueType'] ?? (widget.typed ? 'object' : 'string'),
        'children': <dynamic>[],
      };
      if (widget.typed &&
          child['editor'] == null &&
          (child['valueType'] == 'object' || child['valueType'] == 'array')) {
        child['editor'] = 'value-input';
      }
      child.remove('ref');
      child.remove('value');
      if (row.ref != null) {
        child['ref'] = row.ref;
      } else {
        child['value'] = _parseRowValue(row);
      }
      children.add(child);
    }
    if (duplicate != null) {
      _showError('${widget.keyHint}不能重复：$duplicate');
      return;
    }
    _showError(null);
    widget.onChanged(children);
  }

  void _addRow() {
    final row = _KeyValueRowsRow(id: _newId());
    setState(() => _rows.add(row));
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) row.nameFocus.requestFocus();
    });
  }

  void _removeRow(_KeyValueRowsRow row) {
    setState(() => _rows.remove(row));
    row.dispose();
    _debounce?.cancel();
    _commit();
  }

  Future<void> _pickRowReference(_KeyValueRowsRow row) async {
    if (row.nameController.text.trim().isEmpty) {
      _showError('请先填写${widget.keyHint}，再设置引用。');
      return;
    }
    final ref = await showDialog<String>(
      context: context,
      builder: (context) => ReferencePickerDialog(
        nodes: widget.referenceNodes,
        taskVariables: widget.taskVariables,
      ),
    );
    if (!mounted || ref == null || ref.isEmpty) return;
    setState(() => row.ref = ref);
    _debounce?.cancel();
    _commit();
  }

  void _clearRowRef(_KeyValueRowsRow row) {
    setState(() => row.ref = null);
    _debounce?.cancel();
    _commit();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final row in _rows)
          Padding(
            padding: const EdgeInsets.only(bottom: 5),
            child: Row(
              children: [
                SizedBox(
                  width: 116,
                  child: TextField(
                    controller: row.nameController,
                    focusNode: row.nameFocus,
                    style: const TextStyle(fontSize: 11),
                    decoration: InputDecoration(
                      hintText: widget.keyHint,
                      isDense: true,
                      border: const OutlineInputBorder(),
                    ),
                    onChanged: (_) => _scheduleCommit(),
                    onSubmitted: (_) => _commit(),
                  ),
                ),
                const SizedBox(width: 5),
                Expanded(
                  child: row.ref == null
                      ? TextField(
                          controller: row.valueController,
                          focusNode: row.valueFocus,
                          style: const TextStyle(fontSize: 11),
                          decoration: InputDecoration(
                            hintText: widget.valueHint,
                            isDense: true,
                            border: const OutlineInputBorder(),
                          ),
                          onChanged: (_) => _scheduleCommit(),
                          onSubmitted: (_) => _commit(),
                        )
                      : ParamRefChip(
                          ref: row.ref!,
                          nodes: widget.referenceNodes,
                          variables: widget.taskVariables,
                          compact: true,
                        ),
                ),
                IconButton(
                  tooltip: row.ref == null ? '引用前序节点输出' : '更换引用',
                  onPressed: () => _pickRowReference(row),
                  icon: Icon(
                    row.ref == null ? Icons.link : Icons.link_off,
                    size: 15,
                  ),
                  visualDensity: VisualDensity.compact,
                ),
                if (row.ref != null)
                  IconButton(
                    tooltip: '清除引用',
                    onPressed: () => _clearRowRef(row),
                    icon: const Icon(Icons.close, size: 14),
                    visualDensity: VisualDensity.compact,
                  ),
                IconButton(
                  tooltip: '删除',
                  onPressed: () => _removeRow(row),
                  icon: const Icon(Icons.close, size: 15),
                  visualDensity: VisualDensity.compact,
                ),
              ],
            ),
          ),
        if (_error != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Text(
              _error!,
              style: const TextStyle(fontSize: 10, color: Color(0xFFF85149)),
            ),
          ),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: _addRow,
            icon: const Icon(Icons.add, size: 15),
            label: Text(widget.addLabel, style: const TextStyle(fontSize: 11)),
          ),
        ),
      ],
    );
  }
}
