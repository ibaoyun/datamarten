import 'dart:convert';

import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';
import 'param_field.dart';

/// Task-level variable editor.
class TaskVariablesDialog extends StatefulWidget {
  const TaskVariablesDialog({super.key, required this.api, required this.task});

  final DataMartenApi api;
  final TaskSummary task;

  @override
  State<TaskVariablesDialog> createState() => _TaskVariablesDialogState();
}

class _TaskVariablesDialogState extends State<TaskVariablesDialog> {
  late final List<_VariableDraft> _drafts = widget.task.variables
      .where((variable) => !variable.name.startsWith('__'))
      .map(_VariableDraft.fromModel)
      .toList();
  bool _saving = false;
  String? _error;

  static const _types = [
    'string',
    'integer',
    'number',
    'boolean',
    'datetime',
    'object',
    'array',
  ];

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.sizeOf(context);
    final dialogWidth = (media.width - 96).clamp(720.0, 1260.0);
    final dialogHeight = (media.height - 180).clamp(480.0, 780.0);
    return AlertDialog(
      title: Row(
        children: [
          Expanded(
            child: Text(
              '任务变量 · ${widget.task.name}',
              overflow: TextOverflow.ellipsis,
            ),
          ),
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
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Expanded(
                  child: Text(
                    '变量在每次运行开始时注入运行上下文；当前值为空时使用默认值，手动运行参数可覆盖同名变量。任务变量节点写入后会回写当前值。',
                    style: TextStyle(fontSize: 11, color: Colors.white54),
                  ),
                ),
                TextButton.icon(
                  onPressed: _saving
                      ? null
                      : () =>
                            setState(() => _drafts.add(_VariableDraft.empty())),
                  icon: const Icon(Icons.add, size: 16),
                  label: const Text('新增变量'),
                  style: TextButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    textStyle: const TextStyle(fontSize: 12),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            _header(),
            const SizedBox(height: 4),
            Expanded(
              child: _drafts.isEmpty
                  ? const Center(
                      child: Text(
                        '还没有变量',
                        style: TextStyle(color: Colors.white54),
                      ),
                    )
                  : ListView.builder(
                      itemCount: _drafts.length,
                      itemBuilder: (context, index) => _row(index),
                    ),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  _error!,
                  style: const TextStyle(
                    fontSize: 11,
                    color: Color(0xFFF85149),
                  ),
                ),
              ),
          ],
        ),
      ),
      actions: [
        OutlinedButton(
          onPressed: _saving ? null : _save,
          child: const Text('保存'),
        ),
        FilledButton(
          onPressed: _saving
              ? null
              : () async {
                  final saved = await _save();
                  if (saved && mounted) Navigator.pop(context, true);
                },
          child: Text(_saving ? '保存中…' : '保存并关闭'),
        ),
      ],
    );
  }

  Widget _header() {
    const style = TextStyle(
      fontSize: 11,
      fontWeight: FontWeight.w600,
      color: Colors.white,
    );
    return Container(
      height: 36,
      padding: const EdgeInsets.symmetric(horizontal: 8),
      decoration: const BoxDecoration(
        color: Color(0xFF1B2430),
        border: Border(bottom: BorderSide(color: Color(0xFF354150))),
      ),
      child: const Row(
        children: [
          SizedBox(width: 170, child: Text('变量名', style: style)),
          SizedBox(width: 8),
          Expanded(flex: 2, child: Text('变量值', style: style)),
          SizedBox(width: 8),
          Expanded(flex: 2, child: Text('描述', style: style)),
          SizedBox(width: 8),
          SizedBox(width: 110, child: Text('类型', style: style)),
          SizedBox(width: 8),
          Expanded(flex: 2, child: Text('默认值', style: style)),
          SizedBox(
            width: 64,
            child: SectionTitle(label: '操作', style: style),
          ),
        ],
      ),
    );
  }

  Widget _row(int index) {
    final draft = _drafts[index];
    return Container(
      key: ValueKey('variable-$index'),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: index.isEven ? const Color(0xFF111820) : const Color(0xFF141D26),
        border: const Border(bottom: BorderSide(color: Color(0xFF26303B))),
      ),
      child: Row(
        children: [
          SizedBox(
            width: 170,
            child: TextFormField(
              initialValue: draft.name,
              style: const TextStyle(fontSize: 12, fontFamily: 'monospace'),
              decoration: _decoration('name'),
              onChanged: (value) => draft.name = value,
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            flex: 2,
            child: TextFormField(
              initialValue: draft.value,
              style: const TextStyle(fontSize: 12),
              decoration: _decoration('value'),
              onChanged: (value) => draft.value = value,
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            flex: 2,
            child: TextFormField(
              initialValue: draft.description,
              style: const TextStyle(fontSize: 12),
              decoration: _decoration('description'),
              onChanged: (value) => draft.description = value,
            ),
          ),
          const SizedBox(width: 8),
          SizedBox(
            width: 110,
            child: DropdownButtonFormField<String>(
              initialValue: _types.contains(draft.valueType)
                  ? draft.valueType
                  : 'string',
              isDense: true,
              decoration: _decoration('type'),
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
                setState(() => draft.valueType = value);
              },
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            flex: 2,
            child: TextFormField(
              initialValue: draft.defaultValue,
              style: const TextStyle(fontSize: 12),
              decoration: _decoration('default'),
              onChanged: (value) => draft.defaultValue = value,
            ),
          ),
          SizedBox(
            width: 44,
            child: IconButton(
              tooltip: '删除',
              onPressed: _saving
                  ? null
                  : () => setState(() => _drafts.removeAt(index)),
              icon: const Icon(Icons.delete_outline, size: 16),
            ),
          ),
        ],
      ),
    );
  }

  InputDecoration _decoration(String suffix) {
    return InputDecoration(
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
      border: const OutlineInputBorder(),
      hintText: suffix == 'default' ? '可空' : null,
    );
  }

  Future<bool> _save() async {
    final names = <String>{};
    final variables = <TaskVariableModel>[];
    for (final draft in _drafts) {
      final name = draft.name.trim();
      if (name.isEmpty) {
        setState(() => _error = '变量名不能为空');
        return false;
      }
      if (name.startsWith('__')) {
        setState(() => _error = '变量名不能以 __ 开头：$name');
        return false;
      }
      if (!names.add(name)) {
        setState(() => _error = '变量名重复：$name');
        return false;
      }
      final value = _parse(draft.valueType, draft.value, '变量值');
      if (value.error != null) {
        setState(() => _error = '$name：${value.error}');
        return false;
      }
      final defaultValue = _parse(draft.valueType, draft.defaultValue, '默认值');
      if (defaultValue.error != null) {
        setState(() => _error = '$name：${defaultValue.error}');
        return false;
      }
      variables.add(
        TaskVariableModel(
          name: name,
          valueType: draft.valueType,
          value: value.value,
          defaultValue: defaultValue.value,
          description: draft.description.trim().isEmpty
              ? null
              : draft.description.trim(),
        ),
      );
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.setTaskVariables(widget.task.id, variables);
      return true;
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
      return false;
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
      return false;
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  static ({Object? value, String? error}) _parse(
    String type,
    String text,
    String label,
  ) {
    final trimmed = text.trim();
    if (trimmed.isEmpty) return (value: null, error: null);
    switch (type) {
      case 'integer':
        final value = int.tryParse(trimmed);
        return value == null
            ? (value: null, error: '$label 需要整数')
            : (value: value, error: null);
      case 'number':
        final value = double.tryParse(trimmed);
        return value == null
            ? (value: null, error: '$label 需要数字')
            : (value: value, error: null);
      case 'boolean':
        if (trimmed == 'true') return (value: true, error: null);
        if (trimmed == 'false') return (value: false, error: null);
        return (value: null, error: '$label 需要 true 或 false');
      case 'object':
      case 'array':
        try {
          return (value: jsonDecode(trimmed), error: null);
        } catch (_) {
          return (value: null, error: '$label 需要合法 JSON');
        }
      default:
        return (value: text, error: null);
    }
  }
}

class _VariableDraft {
  _VariableDraft({
    required this.name,
    required this.valueType,
    required this.value,
    required this.defaultValue,
    required this.description,
  });

  factory _VariableDraft.empty() => _VariableDraft(
    name: '',
    valueType: 'string',
    value: '',
    defaultValue: '',
    description: '',
  );

  factory _VariableDraft.fromModel(TaskVariableModel model) => _VariableDraft(
    name: model.name,
    valueType: model.valueType,
    value: _text(model.value),
    defaultValue: _text(model.defaultValue),
    description: model.description ?? '',
  );

  String name;
  String valueType;
  String value;
  String defaultValue;
  String description;

  static String _text(Object? value) {
    if (value == null) return '';
    if (value is String) return value;
    try {
      return jsonEncode(value);
    } catch (_) {
      return value.toString();
    }
  }
}

class VariableEditDialog extends StatefulWidget {
  const VariableEditDialog({
    super.key,
    required this.initial,
    required this.existingNames,
  });

  final TaskVariableModel? initial;
  final Set<String> existingNames;

  @override
  State<VariableEditDialog> createState() => VariableEditDialogState();
}

class VariableEditDialogState extends State<VariableEditDialog> {
  late final TextEditingController _name = TextEditingController(
    text: widget.initial?.name ?? '',
  );
  late final TextEditingController _value = TextEditingController(
    text: _initialValue(),
  );
  late final TextEditingController _description = TextEditingController(
    text: widget.initial?.description ?? '',
  );
  late String _type = widget.initial?.valueType ?? 'string';
  String? _error;

  String _initialValue() {
    final value = widget.initial?.value;
    if (value == null) return '';
    if (value is String) return value;
    try {
      return jsonEncode(value);
    } catch (_) {
      return value.toString();
    }
  }

  @override
  void dispose() {
    _name.dispose();
    _value.dispose();
    _description.dispose();
    super.dispose();
  }

  void _submit() {
    final name = _name.text.trim();
    if (name.isEmpty) {
      setState(() => _error = '变量名不能为空');
      return;
    }
    if (widget.existingNames.contains(name)) {
      setState(() => _error = '变量名已存在');
      return;
    }
    final parsed = _parseValue(_type, _value.text);
    if (parsed.error != null) {
      setState(() => _error = parsed.error);
      return;
    }
    Navigator.pop(
      context,
      TaskVariableModel(
        name: name,
        valueType: _type,
        value: parsed.value,
        description: _description.text.trim().isEmpty
            ? null
            : _description.text.trim(),
      ),
    );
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

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.initial == null ? '新增变量' : '编辑变量'),
      content: SizedBox(
        width: 460,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: _name,
              autofocus: true,
              decoration: const InputDecoration(labelText: '变量名'),
            ),
            const SizedBox(height: 10),
            DropdownButtonFormField<String>(
              initialValue: _type,
              decoration: const InputDecoration(labelText: '类型'),
              style: const TextStyle(fontSize: 12, color: Colors.white),
              dropdownColor: const Color(0xFF1A2028),
              items: const [
                DropdownMenuItem(value: 'string', child: Text('string')),
                DropdownMenuItem(value: 'integer', child: Text('integer')),
                DropdownMenuItem(value: 'number', child: Text('number')),
                DropdownMenuItem(value: 'boolean', child: Text('boolean')),
                DropdownMenuItem(value: 'datetime', child: Text('datetime')),
                DropdownMenuItem(value: 'object', child: Text('object')),
                DropdownMenuItem(value: 'array', child: Text('array')),
              ],
              onChanged: (value) {
                if (value != null) setState(() => _type = value);
              },
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _value,
              decoration: InputDecoration(
                labelText: _type == 'object' || _type == 'array'
                    ? '值（JSON）'
                    : '值',
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _description,
              decoration: const InputDecoration(labelText: '说明（可选）'),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(
                  _error!,
                  style: const TextStyle(color: Colors.redAccent, fontSize: 12),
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
        FilledButton(onPressed: _submit, child: const Text('确定')),
      ],
    );
  }
}
