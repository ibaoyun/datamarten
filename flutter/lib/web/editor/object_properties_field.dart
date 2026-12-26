import 'dart:async';

import 'package:flutter/material.dart';

/// Defines object destructuring properties: output name, source path and type.
class ObjectPropertiesField extends StatefulWidget {
  const ObjectPropertiesField({
    super.key,
    required this.value,
    required this.onChanged,
  });

  final Object? value;
  final ValueChanged<List<Map<String, Object?>>> onChanged;

  @override
  State<ObjectPropertiesField> createState() => _ObjectPropertiesFieldState();
}

class _ObjectPropertiesFieldState extends State<ObjectPropertiesField> {
  static const _types = [
    'string',
    'integer',
    'number',
    'boolean',
    'object',
    'array',
    'datetime',
  ];

  static const _typeLabels = <String, String>{
    'string': '字符串',
    'integer': '整数',
    'number': '数字',
    'boolean': '布尔',
    'object': '对象',
    'array': '数组',
    'datetime': '日期时间',
  };

  late final List<_PropertyDraft> _rows = _parse(widget.value);
  Timer? _debounce;

  static List<_PropertyDraft> _parse(Object? value) {
    if (value is! List) return [];
    return [
      for (final item in value)
        if (item is Map)
          _PropertyDraft(
            name: (item['name'] ?? '').toString(),
            valueType: (item['valueType'] ?? 'string').toString(),
          )
        else if (item != null)
          _PropertyDraft(name: item.toString(), valueType: 'string'),
    ];
  }

  @override
  void dispose() {
    _debounce?.cancel();
    for (final row in _rows) {
      row.dispose();
    }
    super.dispose();
  }

  void _schedule() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), _commit);
  }

  void _commit() {
    widget.onChanged([
      for (final row in _rows)
        if (row.name.text.trim().isNotEmpty)
          {'name': row.name.text.trim(), 'valueType': row.valueType},
    ]);
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < _rows.length; index += 1)
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _rows[index].name,
                    style: const TextStyle(fontSize: 11),
                    decoration: const InputDecoration(
                      isDense: true,
                      hintText: '属性名',
                      border: OutlineInputBorder(),
                    ),
                    onChanged: (_) => _schedule(),
                  ),
                ),
                const SizedBox(width: 5),
                SizedBox(
                  width: 120,
                  child: DropdownButtonFormField<String>(
                    key: ObjectKey(_rows[index]),
                    initialValue: _rows[index].valueType,
                    isDense: true,
                    decoration: const InputDecoration(
                      isDense: true,
                      hintText: '类型',
                      contentPadding: EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 8,
                      ),
                      border: OutlineInputBorder(),
                    ),
                    dropdownColor: const Color(0xFF1A2028),
                    style: const TextStyle(fontSize: 11, color: Colors.white),
                    items: [
                      for (final type in _types)
                        DropdownMenuItem(
                          value: type,
                          child: Text(_typeLabels[type] ?? type),
                        ),
                    ],
                    onChanged: (value) {
                      if (value == null) return;
                      setState(() => _rows[index].valueType = value);
                      _schedule();
                    },
                  ),
                ),
                IconButton(
                  tooltip: '删除属性',
                  visualDensity: VisualDensity.compact,
                  onPressed: () {
                    setState(() => _rows.removeAt(index).dispose());
                    _schedule();
                  },
                  icon: const Icon(Icons.delete_outline, size: 16),
                ),
              ],
            ),
          ),
        if (_rows.isEmpty)
          const Text(
            '还没有拆解属性',
            style: TextStyle(fontSize: 10, color: Colors.white38),
          ),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: () {
              setState(() => _rows.add(_PropertyDraft()));
              _schedule();
            },
            icon: const Icon(Icons.add, size: 15),
            label: const Text('添加属性', style: TextStyle(fontSize: 11)),
          ),
        ),
      ],
    );
  }
}

class _PropertyDraft {
  _PropertyDraft({String name = '', this.valueType = 'string'})
    : name = TextEditingController(text: name);

  final TextEditingController name;
  String valueType;

  void dispose() {
    name.dispose();
  }
}
