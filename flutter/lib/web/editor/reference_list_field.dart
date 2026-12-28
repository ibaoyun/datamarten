import 'dart:async';
import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import 'models.dart';
import 'param_field.dart';
import 'reference_picker_dialog.dart';

/// A string array whose items may each reference an upstream output.
class ReferenceListField extends StatefulWidget {
  const ReferenceListField({
    super.key,
    required this.param,
    required this.referenceNodes,
    required this.taskVariables,
    required this.onChanged,
    this.itemType = 'string',
    this.pickFiles = false,
    this.onPickFiles,
  });

  final ParamReadModel param;
  final List<NodeReadModel> referenceNodes;
  final List<TaskVariableModel> taskVariables;
  final ValueChanged<List<Map<String, Object?>>> onChanged;
  final String itemType;
  final bool pickFiles;
  final Future<List<String>> Function()? onPickFiles;

  @override
  State<ReferenceListField> createState() => _ReferenceListFieldState();
}

class _ReferenceListFieldState extends State<ReferenceListField> {
  late final List<_ListItem> _items = _parse(widget.param);
  Timer? _debounce;

  List<_ListItem> _parse(ParamReadModel param) {
    if (param.children.isNotEmpty) {
      return [
        for (final child in param.children)
          _ListItem(
            value: _formatValue(child.value),
            ref: child.ref,
            type: child.type,
            editor: child.editor ?? (child.ref != null ? 'value-input' : null),
          ),
      ];
    }
    final value = param.value;
    if (value is! List) return [];
    return [
      for (final item in value.where((item) => item != null))
        _listItemFromValue(item),
    ];
  }

  _ListItem _listItemFromValue(Object? item) {
    if (item is Map && item.length == 1) {
      final rawRef = item['ref'];
      if (rawRef is String) {
        final trimmed = rawRef.trim();
        if (RegExp(r'^[$#][^/\s]+(?:/[^\s/]+)*$').hasMatch(trimmed)) {
          final normalized = trimmed.startsWith('#')
              ? '\$${trimmed.substring(1)}'
              : trimmed;
          return _ListItem(
            ref: normalized,
            type: widget.itemType,
            editor: 'value-input',
          );
        }
      }
    }
    return _ListItem(value: _formatValue(item), type: widget.itemType);
  }

  String _formatValue(Object? value) {
    if (value is Map || value is List) return jsonEncode(value);
    return value?.toString() ?? '';
  }

  Object? _parseValue(_ListItem item) {
    final text = item.controller.text.trim();
    if (item.type == 'integer') return int.tryParse(text) ?? text;
    if (item.type == 'number') return double.tryParse(text) ?? text;
    if (item.type == 'boolean') {
      if (text == 'true') return true;
      if (text == 'false') return false;
      return text;
    }
    if (item.type == 'object' || item.type == 'array') {
      try {
        return jsonDecode(text);
      } catch (_) {
        return text;
      }
    }
    return text;
  }

  @override
  void dispose() {
    _debounce?.cancel();
    for (final item in _items) {
      item.dispose();
    }
    super.dispose();
  }

  void _schedule() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), _commit);
  }

  void _commit() {
    widget.onChanged([
      for (var index = 0; index < _items.length; index += 1)
        if (_items[index].ref != null ||
            _items[index].controller.text.trim().isNotEmpty)
          {
            'id': _items[index].id,
            'name': '[$index]',
            'valueType': _items[index].type,
            'children': <dynamic>[],
            if (_items[index].ref != null)
              'editor': _items[index].editor ?? 'value-input',
            if (_items[index].ref == null &&
                _items[index].editor != null)
              'editor': _items[index].editor,
            if (_items[index].ref != null) 'ref': _items[index].ref,
            if (_items[index].ref == null) 'value': _parseValue(_items[index]),
          },
    ]);
  }

  Future<void> _pickFiles() async {
    final picker = widget.onPickFiles;
    final List<String> picked;
    if (picker != null) {
      picked = await picker();
    } else {
      final result = await FilePicker.platform.pickFiles(allowMultiple: true);
      if (result == null) return;
      picked = [
        for (final file in result.files)
          if (file.path != null && file.path!.isNotEmpty) file.path!,
      ];
    }
    final existing = {
      for (final item in _items)
        if (item.ref == null) item.controller.text.trim(),
    };
    final paths = [
      for (final path in picked)
        if (path.isNotEmpty && !existing.contains(path)) path,
    ];
    if (paths.isEmpty) return;
    setState(() {
      for (final path in paths) {
        _items.add(_ListItem(value: path, type: 'string'));
      }
    });
    _commit();
  }

  Future<void> _pickRef(_ListItem item) async {
    final ref = await showDialog<String>(
      context: context,
      builder: (context) => ReferencePickerDialog(
        nodes: widget.referenceNodes,
        taskVariables: widget.taskVariables,
      ),
    );
    if (ref == null || ref.isEmpty) return;
    setState(() {
      item.ref = ref;
      item.editor = 'value-input';
    });
    _commit();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < _items.length; index += 1)
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Row(
              children: [
                Expanded(
                  child: _items[index].ref != null
                      ? ParamRefChip(
                          ref: _items[index].ref!,
                          nodes: widget.referenceNodes,
                          variables: widget.taskVariables,
                          compact: true,
                        )
                      : TextField(
                          controller: _items[index].controller,
                          style: const TextStyle(fontSize: 12),
                          minLines: 1,
                          maxLines:
                              _items[index].type == 'object' ||
                                  _items[index].type == 'array'
                              ? 4
                              : 1,
                          decoration: InputDecoration(
                            isDense: true,
                            border: const OutlineInputBorder(),
                            hintText: _items[index].type == 'object'
                                ? 'JSON 对象'
                                : _items[index].type == 'array'
                                ? 'JSON 数组'
                                : null,
                          ),
                          onChanged: (_) => _schedule(),
                        ),
                ),
                IconButton(
                  tooltip: _items[index].ref == null ? '引用节点输出' : '更换引用',
                  padding: EdgeInsets.zero,
                  visualDensity: VisualDensity.compact,
                  constraints: const BoxConstraints.tightFor(
                    width: 32,
                    height: 32,
                  ),
                  onPressed: () => _pickRef(_items[index]),
                  icon: const Icon(Icons.link, size: 16),
                ),
                if (_items[index].ref != null)
                  IconButton(
                    tooltip: '清除引用',
                    padding: EdgeInsets.zero,
                    visualDensity: VisualDensity.compact,
                    constraints: const BoxConstraints.tightFor(
                      width: 32,
                      height: 32,
                    ),
                    onPressed: () {
                      setState(() => _items[index].ref = null);
                      _commit();
                    },
                    icon: const Icon(Icons.close, size: 15),
                  ),
                IconButton(
                  tooltip: '删除此项',
                  padding: EdgeInsets.zero,
                  visualDensity: VisualDensity.compact,
                  constraints: const BoxConstraints.tightFor(
                    width: 32,
                    height: 32,
                  ),
                  onPressed: () {
                    setState(() => _items.removeAt(index).dispose());
                    _commit();
                  },
                  icon: const Icon(Icons.delete_outline, size: 16),
                ),
              ],
            ),
          ),
        Wrap(
          spacing: 6,
          runSpacing: 2,
          children: [
            TextButton.icon(
              onPressed: () {
                setState(() => _items.add(_ListItem(type: widget.itemType)));
                _commit();
              },
              icon: const Icon(Icons.add, size: 15),
              label: const Text('添加一项', style: TextStyle(fontSize: 11)),
            ),
            if (widget.pickFiles)
              TextButton.icon(
                onPressed: _pickFiles,
                icon: const Icon(Icons.upload_file, size: 15),
                label: const Text('选择文件', style: TextStyle(fontSize: 11)),
              ),
          ],
        ),
      ],
    );
  }
}

class _ListItem {
  _ListItem({
    String value = '',
    this.ref,
    this.type = 'string',
    this.editor,
  }) : id = 'item-${DateTime.now().microsecondsSinceEpoch}-${_sequence++}',
       controller = TextEditingController(text: value);

  static int _sequence = 0;

  final String id;
  final TextEditingController controller;
  final String type;
  String? ref;
  String? editor;

  void dispose() {
    controller.dispose();
  }
}
