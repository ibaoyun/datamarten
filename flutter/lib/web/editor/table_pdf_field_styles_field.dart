import 'dart:async';

import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';
import 'param_field.dart';

const _pdfFontSizes = <double>[8, 9, 10, 11, 12, 14, 16, 18, 20, 24];
const _pdfColors = <String>[
  '#000000',
  '#333333',
  '#666666',
  '#999999',
  '#d32f2f',
  '#1976d2',
  '#388e3c',
  '#f57c00',
];

/// Field style configurator for the table PDF export node.
class TablePdfFieldStylesField extends StatefulWidget {
  const TablePdfFieldStylesField({
    super.key,
    required this.api,
    required this.taskId,
    required this.tableValue,
    required this.param,
    required this.onChanged,
  });

  final DataMartenApi? api;
  final String? taskId;
  final String tableValue;
  final ParamReadModel param;
  final ValueChanged<List<Map<String, Object?>>> onChanged;

  @override
  State<TablePdfFieldStylesField> createState() =>
      _TablePdfFieldStylesFieldState();
}

class _TablePdfFieldStylesFieldState extends State<TablePdfFieldStylesField> {
  List<Map<String, Object?>> _styles = [];
  List<String> _tableFields = const [];
  bool _loading = false;
  int _revision = 0;

  @override
  void initState() {
    super.initState();
    _loadStylesFromParam();
    _loadTableFields();
  }

  @override
  void didUpdateWidget(covariant TablePdfFieldStylesField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.param.value != widget.param.value &&
        widget.param.value is List) {
      final next = _parseStyles(widget.param.value);
      if (_stylesSignature(next) != _stylesSignature(_styles)) {
        _styles = next;
      }
    }
    if (oldWidget.tableValue != widget.tableValue) {
      _loadTableFields();
    }
  }

  void _loadStylesFromParam() {
    _styles = _parseStyles(widget.param.value);
  }

  List<Map<String, Object?>> _parseStyles(Object? value) {
    if (value is! List) return [];
    final result = <Map<String, Object?>>[];
    for (final item in value) {
      if (item is! Map) continue;
      final record = Map<String, Object?>.from(item);
      final fieldName = record['fieldName']?.toString().trim() ?? '';
      if (fieldName.isEmpty) continue;
      result.add(_normalize(record));
    }
    return result;
  }

  Map<String, Object?> _normalize(Map<String, Object?> record) {
    final fontSize = record['fontSize'] is num
        ? (record['fontSize'] as num).toDouble()
        : 10.0;
    final align =
        const ['left', 'center', 'right'].contains(record['align']?.toString())
        ? record['align'].toString()
        : 'left';
    final color = typeofColor(record['color']) ?? '#000000';
    return {
      'fieldName': record['fieldName']?.toString() ?? '',
      'fontSize': fontSize,
      'bold': record['bold'] == true,
      'align': align,
      'color': color,
      'enabled': record['enabled'] != false,
    };
  }

  String? typeofColor(Object? value) {
    if (value is! String) return null;
    final color = value.trim();
    if (RegExp(
      r'^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$',
    ).hasMatch(color)) {
      return color;
    }
    return null;
  }

  Map<String, Object?> _defaultStyle(String fieldName) => {
    'fieldName': fieldName,
    'fontSize': 10.0,
    'bold': false,
    'align': 'left',
    'color': '#000000',
    'enabled': true,
  };

  String _stylesSignature(List<Map<String, Object?>> styles) => styles
      .map(
        (style) => [
          style['fieldName'],
          style['fontSize'],
          style['bold'],
          style['align'],
          style['color'],
          style['enabled'],
        ].join('|'),
      )
      .join(';');

  Future<void> _loadTableFields() async {
    final api = widget.api;
    final taskId = widget.taskId;
    final tableValue = widget.tableValue.trim();
    if (api == null || taskId == null || tableValue.isEmpty) {
      if (mounted) setState(() => _tableFields = const []);
      return;
    }
    setState(() => _loading = true);
    try {
      final tables = await api.listTaskTables(taskId);
      if (!mounted) return;
      final table = tables
          .where((item) => item.id == tableValue || item.name == tableValue)
          .firstOrNull;
      final fields = [
        for (final field in table?.fields ?? const <TaskTableField>[])
          if (field.name.trim().isNotEmpty) field.name.trim(),
      ];
      setState(() {
        _loading = false;
        _tableFields = fields;
      });
      _ensureStyleFields();
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _ensureStyleFields() {
    if (_tableFields.isEmpty) return;
    final existing = {
      for (final style in _styles) style['fieldName']?.toString() ?? '',
    };
    final next = [
      for (final style in _styles) Map<String, Object?>.from(style),
    ];
    var changed = false;
    for (final field in _tableFields) {
      if (existing.contains(field)) continue;
      next.add(_defaultStyle(field));
      changed = true;
    }
    if (!changed) return;
    _commit(next);
  }

  void _regenerateFromTable() {
    final next = [for (final field in _tableFields) _defaultStyle(field)];
    _commit(next);
  }

  void _commit(List<Map<String, Object?>> next) {
    setState(() {
      _styles = next;
      _revision += 1;
    });
    widget.onChanged([
      for (final style in next) Map<String, Object?>.from(style),
    ]);
  }

  void _updateStyle(int index, Map<String, Object?> style) {
    final next = [
      for (var i = 0; i < _styles.length; i += 1)
        i == index ? style : Map<String, Object?>.from(_styles[i]),
    ];
    _commit(next);
  }

  void _move(int oldIndex, int newIndex) {
    if (oldIndex < 0 ||
        oldIndex >= _styles.length ||
        newIndex < 0 ||
        newIndex >= _styles.length ||
        oldIndex == newIndex) {
      return;
    }
    final next = [
      for (final style in _styles) Map<String, Object?>.from(style),
    ];
    final item = next.removeAt(oldIndex);
    next.insert(newIndex, item);
    _commit(next);
  }

  void _remove(int index) {
    final next = [
      for (var i = 0; i < _styles.length; i += 1)
        if (i != index) Map<String, Object?>.from(_styles[i]),
    ];
    _commit(next);
  }

  @override
  Widget build(BuildContext context) {
    final param = widget.param;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ParamTitle(
            label: param.title?.trim().isNotEmpty == true
                ? param.title!
                : '字段配置',
            description: param.description,
            required: param.required,
            typeLabel: paramShortType(param.type),
          ),
          const SizedBox(height: 4),
          Row(
            children: [
              Expanded(
                child: Text(
                  _loading
                      ? '正在读取数据表字段…'
                      : _tableFields.isEmpty
                      ? '选择数据表后自动生成字段配置'
                      : '字段顺序即导出列顺序',
                  style: const TextStyle(fontSize: 10, color: Colors.white38),
                ),
              ),
              TextButton.icon(
                onPressed: _loading || _tableFields.isEmpty
                    ? null
                    : _regenerateFromTable,
                icon: const Icon(Icons.refresh, size: 14),
                label: const Text('从表字段重新生成', style: TextStyle(fontSize: 10)),
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                ),
              ),
            ],
          ),
          if (_styles.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 6),
              child: Text(
                '暂无字段配置；导出时将按数据表字段默认样式全部导出。',
                style: TextStyle(fontSize: 10, color: Colors.white38),
              ),
            )
          else
            ReorderableListView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              buildDefaultDragHandles: false,
              itemCount: _styles.length,
              onReorderItem: _move,
              itemBuilder: (context, index) {
                final style = _styles[index];
                final fieldName = style['fieldName']?.toString() ?? '';
                return Padding(
                  key: ValueKey('$fieldName:$_revision'),
                  padding: const EdgeInsets.only(bottom: 4),
                  child: _PdfFieldStyleRow(
                    index: index,
                    fieldName: fieldName,
                    fontSizes: _fontSizeOptions(style['fontSize']),
                    colors: _colorOptions(style['color']),
                    fontSize: style['fontSize'] is num
                        ? (style['fontSize'] as num).toDouble()
                        : 10.0,
                    color: style['color']?.toString() ?? '#000000',
                    bold: style['bold'] == true,
                    align: style['align']?.toString() ?? 'left',
                    enabled: style['enabled'] != false,
                    onChanged: (next) => _updateStyle(index, next),
                    onRemove: () => _remove(index),
                  ),
                );
              },
            ),
        ],
      ),
    );
  }

  List<double> _fontSizeOptions(Object? value) {
    final current = value is num ? value.toDouble() : 10.0;
    final values = [..._pdfFontSizes];
    if (!values.contains(current)) values.add(current);
    values.sort();
    return values;
  }

  List<String> _colorOptions(Object? value) {
    final current = value?.toString() ?? '#000000';
    final values = [..._pdfColors];
    if (!values.contains(current.toLowerCase())) values.add(current);
    return values;
  }
}

class _PdfFieldStyleRow extends StatelessWidget {
  const _PdfFieldStyleRow({
    required this.index,
    required this.fieldName,
    required this.fontSizes,
    required this.colors,
    required this.fontSize,
    required this.color,
    required this.bold,
    required this.align,
    required this.enabled,
    required this.onChanged,
    required this.onRemove,
  });

  final int index;
  final String fieldName;
  final List<double> fontSizes;
  final List<String> colors;
  final double fontSize;
  final String color;
  final bool bold;
  final String align;
  final bool enabled;
  final ValueChanged<Map<String, Object?>> onChanged;
  final VoidCallback onRemove;

  Map<String, Object?> _next({
    double? fontSize,
    String? color,
    bool? bold,
    String? align,
    bool? enabled,
  }) {
    return {
      'fieldName': fieldName,
      'fontSize': fontSize ?? this.fontSize,
      'bold': bold ?? this.bold,
      'align': align ?? this.align,
      'color': color ?? this.color,
      'enabled': enabled ?? this.enabled,
    };
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 5),
      decoration: BoxDecoration(
        color: const Color(0xFF141D26),
        borderRadius: BorderRadius.circular(5),
        border: Border.all(color: const Color(0xFF2B3442)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              ReorderableDragStartListener(
                index: index,
                child: const Icon(
                  Icons.drag_indicator,
                  size: 16,
                  color: Colors.white38,
                ),
              ),
              Checkbox(
                value: enabled,
                visualDensity: VisualDensity.compact,
                materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                onChanged: (value) => onChanged(_next(enabled: value ?? false)),
              ),
              const Text('输出', style: TextStyle(fontSize: 10)),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  fieldName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 11,
                    color: Color(0xFFC7D3E3),
                  ),
                ),
              ),
              IconButton(
                tooltip: '删除字段配置',
                onPressed: onRemove,
                icon: const Icon(Icons.close, size: 14),
                visualDensity: VisualDensity.compact,
                padding: EdgeInsets.zero,
                constraints: const BoxConstraints.tightFor(
                  width: 24,
                  height: 24,
                ),
              ),
            ],
          ),
          const SizedBox(height: 3),
          Row(
            children: [
              const Text('字号', style: TextStyle(fontSize: 10)),
              const SizedBox(width: 4),
              _CompactDropdown<double>(
                value: fontSize,
                options: fontSizes,
                label: (value) => value == value.roundToDouble()
                    ? value.toInt().toString()
                    : value.toString(),
                onChanged: (value) => onChanged(_next(fontSize: value)),
              ),
              const SizedBox(width: 6),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Checkbox(
                    value: bold,
                    visualDensity: VisualDensity.compact,
                    materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    onChanged: (value) =>
                        onChanged(_next(bold: value ?? false)),
                  ),
                  const Text('加粗', style: TextStyle(fontSize: 10)),
                ],
              ),
              const SizedBox(width: 6),
              _CompactDropdown<String>(
                value: align,
                options: const ['left', 'center', 'right'],
                label: (value) => const {
                  'left': '左对齐',
                  'center': '居中',
                  'right': '右对齐',
                }[value]!,
                onChanged: (value) => onChanged(_next(align: value)),
              ),
              const SizedBox(width: 6),
              _CompactDropdown<String>(
                value: colors.contains(color) ? color : colors.last,
                options: colors,
                label: (value) => value,
                onChanged: (value) => onChanged(_next(color: value)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _CompactDropdown<T> extends StatelessWidget {
  const _CompactDropdown({
    required this.value,
    required this.options,
    required this.label,
    required this.onChanged,
  });

  final T value;
  final List<T> options;
  final String Function(T value) label;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) {
    return DropdownButtonHideUnderline(
      child: DropdownButton<T>(
        value: options.contains(value) ? value : options.first,
        isDense: true,
        dropdownColor: const Color(0xFF1A2028),
        style: const TextStyle(fontSize: 10, color: Color(0xFFC7D3E3)),
        items: [
          for (final option in options)
            DropdownMenuItem<T>(value: option, child: Text(label(option))),
        ],
        onChanged: (next) {
          if (next != null) onChanged(next);
        },
      ),
    );
  }
}
