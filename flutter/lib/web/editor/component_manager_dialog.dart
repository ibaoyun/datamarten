import 'dart:convert';

import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';

/// Global custom component manager.
class ComponentManagerDialog extends StatefulWidget {
  const ComponentManagerDialog({super.key, required this.api, this.onChanged});

  final DataMartenApi api;
  final VoidCallback? onChanged;

  @override
  State<ComponentManagerDialog> createState() => _ComponentManagerDialogState();
}

class _ComponentManagerDialogState extends State<ComponentManagerDialog> {
  List<ComponentModel> _components = const [];
  String? _selectedId;
  bool _loading = true;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool showLoading = false}) async {
    if (showLoading) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final components = await widget.api.listComponents();
      if (!mounted) return;
      setState(() {
        _components = components;
        if (_selectedId == null ||
            !components.any((item) => item.id == _selectedId)) {
          _selectedId = components.isEmpty ? null : components.first.id;
        }
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  ComponentModel? get _selected {
    for (final component in _components) {
      if (component.id == _selectedId) return component;
    }
    return null;
  }

  Future<void> _editComponent([ComponentModel? summary]) async {
    ComponentModel? initial;
    if (summary != null) {
      setState(() => _busy = true);
      try {
        initial = await widget.api.getComponent(summary.id);
      } on ApiException catch (error) {
        _showError(error.message);
        return;
      } catch (error) {
        _showError(error.toString());
        return;
      } finally {
        if (mounted) setState(() => _busy = false);
      }
    }
    if (!mounted) return;
    final body = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => _ComponentEditorDialog(initial: initial),
    );
    if (body == null || !mounted) return;
    setState(() => _busy = true);
    try {
      final saved = summary == null
          ? await widget.api.createComponent(body)
          : await widget.api.updateComponent(summary.id, body);
      setState(() => _selectedId = saved.id);
      await _load();
      widget.onChanged?.call();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _deleteComponent(ComponentModel component) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除组件'),
        content: Text(
          '确定删除组件「${component.title}」（${component.id}）？删除后流程中使用该组件的节点将无法运行。',
        ),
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
    setState(() => _busy = true);
    try {
      await widget.api.deleteComponent(component.id);
      await _load();
      widget.onChanged?.call();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _refreshComponents() async {
    setState(() => _busy = true);
    try {
      final components = await widget.api.refreshComponents();
      if (!mounted) return;
      setState(() {
        _components = components;
        if (_selectedId == null ||
            !components.any((item) => item.id == _selectedId)) {
          _selectedId = components.isEmpty ? null : components.first.id;
        }
      });
      widget.onChanged?.call();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _showError(String message) {
    if (mounted) setState(() => _error = message);
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.sizeOf(context);
    return AlertDialog(
      title: Row(
        children: [
          const Expanded(child: Text('组件管理')),
          Text(
            _busy ? '处理中…' : '${_components.length} 个组件',
            style: const TextStyle(fontSize: 11, color: Colors.white54),
          ),
          IconButton(
            tooltip: '关闭',
            onPressed: () => Navigator.pop(context),
            icon: const Icon(Icons.close, size: 16),
          ),
        ],
      ),
      insetPadding: const EdgeInsets.symmetric(horizontal: 32, vertical: 24),
      contentPadding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
      content: SizedBox(
        width: (media.width - 96).clamp(760, 1100),
        height: (media.height - 180).clamp(480, 760),
        child: _loading
            ? const Center(child: CircularProgressIndicator(strokeWidth: 2))
            : Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SizedBox(width: 250, child: _componentPane()),
                  const VerticalDivider(width: 20),
                  Expanded(child: _detailPane()),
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
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    );
  }

  Widget _componentPane() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const Expanded(
              child: Text(
                '组件',
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
              ),
            ),
            IconButton(
              tooltip: '重新扫描组件目录',
              onPressed: _busy ? null : _refreshComponents,
              icon: const Icon(Icons.refresh, size: 18),
            ),
            IconButton(
              tooltip: '新建组件',
              onPressed: _busy ? null : () => _editComponent(),
              icon: const Icon(Icons.add, size: 18),
            ),
          ],
        ),
        Expanded(
          child: ListView(
            children: [
              for (final component in _components)
                ListTile(
                  dense: true,
                  selected: component.id == _selectedId,
                  contentPadding: const EdgeInsets.only(left: 4, right: 0),
                  leading: const Icon(
                    Icons.extension_outlined,
                    size: 16,
                    color: Colors.white70,
                  ),
                  title: Text(
                    component.title,
                    style: const TextStyle(fontSize: 12),
                    overflow: TextOverflow.ellipsis,
                  ),
                  subtitle: Text(
                    component.typeKey,
                    style: const TextStyle(
                      fontSize: 9,
                      fontFamily: 'monospace',
                      color: Colors.white38,
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        tooltip: '编辑',
                        padding: EdgeInsets.zero,
                        visualDensity: VisualDensity.compact,
                        constraints: const BoxConstraints.tightFor(
                          width: 28,
                          height: 28,
                        ),
                        onPressed: _busy
                            ? null
                            : () => _editComponent(component),
                        icon: const Icon(Icons.edit_outlined, size: 15),
                      ),
                      IconButton(
                        tooltip: '删除',
                        padding: EdgeInsets.zero,
                        visualDensity: VisualDensity.compact,
                        constraints: const BoxConstraints.tightFor(
                          width: 28,
                          height: 28,
                        ),
                        onPressed: _busy
                            ? null
                            : () => _deleteComponent(component),
                        icon: const Icon(Icons.delete_outline, size: 15),
                      ),
                    ],
                  ),
                  onTap: () => setState(() => _selectedId = component.id),
                ),
              if (_components.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: Text(
                    '还没有组件。点击 + 新建，或在 AI 对话中描述需求生成组件。',
                    style: TextStyle(fontSize: 11, color: Colors.white38),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _detailPane() {
    final component = _selected;
    if (component == null) {
      return const Center(
        child: Text(
          '选择或新建一个组件',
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
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    component.title,
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    component.typeKey,
                    style: const TextStyle(
                      fontSize: 10,
                      fontFamily: 'monospace',
                      color: Colors.white38,
                    ),
                  ),
                ],
              ),
            ),
            OutlinedButton.icon(
              onPressed: _busy ? null : () => _editComponent(component),
              icon: const Icon(Icons.edit_outlined, size: 15),
              label: const Text('编辑'),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Expanded(
          child: ListView(
            children: [
              if (component.description.isNotEmpty)
                Text(
                  component.description,
                  style: const TextStyle(fontSize: 12),
                ),
              if (component.tags.isNotEmpty) ...[
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    for (final tag in component.tags)
                      Chip(
                        label: Text(tag, style: const TextStyle(fontSize: 10)),
                        visualDensity: VisualDensity.compact,
                        materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                  ],
                ),
              ],
              if (component.whenToUse != null) ...[
                const SizedBox(height: 10),
                _detailSection('使用场景', component.whenToUse!),
              ],
              if (component.whenNotToUse != null) ...[
                const SizedBox(height: 8),
                _detailSection('不适用场景', component.whenNotToUse!),
              ],
              const SizedBox(height: 10),
              Text(
                '超时 ${component.timeoutMs}ms · 内存 ${component.memoryMb}MB'
                '${component.filePath == null ? '' : ' · ${component.filePath}'}',
                style: const TextStyle(fontSize: 10, color: Colors.white38),
              ),
              const SizedBox(height: 12),
              _fieldsSection('输入参数', component.inputFields),
              const SizedBox(height: 10),
              _fieldsSection('输出参数', component.outputFields),
              const SizedBox(height: 12),
              const Text(
                '脚本代码',
                style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 4),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: const Color(0xFF0D1117),
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(color: Colors.white12),
                ),
                child: component.script.trim().isEmpty
                    ? const Text(
                        '点击「编辑」查看或填写脚本。',
                        style: TextStyle(fontSize: 11, color: Colors.white38),
                      )
                    : ConstrainedBox(
                        constraints: const BoxConstraints(maxHeight: 260),
                        child: SingleChildScrollView(
                          child: SelectableText(
                            component.script,
                            style: const TextStyle(
                              fontFamily: 'monospace',
                              fontSize: 11,
                              height: 1.4,
                            ),
                          ),
                        ),
                      ),
              ),
              const SizedBox(height: 12),
            ],
          ),
        ),
      ],
    );
  }

  Widget _detailSection(String title, String text) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 2),
        Text(text, style: const TextStyle(fontSize: 11, color: Colors.white70)),
      ],
    );
  }

  Widget _fieldsSection(String title, List<Map<String, dynamic>> fields) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 4),
        if (fields.isEmpty)
          const Text(
            '（未声明）',
            style: TextStyle(fontSize: 10, color: Colors.white38),
          )
        else
          for (final field in fields)
            Padding(
              padding: const EdgeInsets.only(bottom: 3),
              child: Text(
                _fieldSummary(field),
                style: const TextStyle(fontSize: 11, color: Color(0xFF9DB7D9)),
              ),
            ),
      ],
    );
  }

  String _fieldSummary(Map<String, dynamic> field, [int depth = 0]) {
    final name = field['name']?.toString() ?? '';
    final title = field['title']?.toString() ?? '';
    final type = field['valueType']?.toString() ?? 'string';
    final required = field['required'] == true ? ' · 必填' : '';
    final description = field['description']?.toString() ?? '';
    final line =
        '${'  ' * depth}$name${title.isEmpty || title == name ? '' : '（$title）'} · $type$required'
        '${description.isEmpty ? '' : ' · $description'}';
    final children = field['children'];
    if (children is! List || children.isEmpty) return line;
    final nested = [
      for (final child in children)
        if (child is Map)
          _fieldSummary(Map<String, dynamic>.from(child), depth + 1),
    ];
    return [line, ...nested].join('\n');
  }
}

class _ComponentEditorDialog extends StatefulWidget {
  const _ComponentEditorDialog({this.initial});

  final ComponentModel? initial;

  @override
  State<_ComponentEditorDialog> createState() => _ComponentEditorDialogState();
}

class _ComponentEditorDialogState extends State<_ComponentEditorDialog> {
  late final TextEditingController _id;
  late final TextEditingController _title;
  late final TextEditingController _description;
  late final TextEditingController _tags;
  late final TextEditingController _script;
  late final TextEditingController _inputFields;
  late final TextEditingController _outputFields;
  late final TextEditingController _whenToUse;
  late final TextEditingController _whenNotToUse;
  late final TextEditingController _timeout;
  late final TextEditingController _memory;
  late bool _idempotent;
  late bool _retryable;
  String? _error;

  bool get _isEdit => widget.initial != null;

  @override
  void initState() {
    super.initState();
    final initial = widget.initial;
    _id = TextEditingController(text: initial?.id ?? '');
    _title = TextEditingController(text: initial?.title ?? '');
    _description = TextEditingController(text: initial?.description ?? '');
    _tags = TextEditingController(text: (initial?.tags ?? const []).join(', '));
    _script = TextEditingController(text: initial?.script ?? '');
    _inputFields = TextEditingController(text: _prettyTree(initial?.input));
    _outputFields = TextEditingController(text: _prettyTree(initial?.output));
    _whenToUse = TextEditingController(text: initial?.whenToUse ?? '');
    _whenNotToUse = TextEditingController(text: initial?.whenNotToUse ?? '');
    _timeout = TextEditingController(text: '${initial?.timeoutMs ?? 60000}');
    _memory = TextEditingController(text: '${initial?.memoryMb ?? 128}');
    _idempotent = initial?.idempotent ?? true;
    _retryable = initial?.retryable ?? false;
  }

  @override
  void dispose() {
    for (final controller in [
      _id,
      _title,
      _description,
      _tags,
      _script,
      _inputFields,
      _outputFields,
      _whenToUse,
      _whenNotToUse,
      _timeout,
      _memory,
    ]) {
      controller.dispose();
    }
    super.dispose();
  }

  Object? _parseTree(String text, String label) {
    final trimmed = text.trim();
    if (trimmed.isEmpty) return <String, dynamic>{'fields': <dynamic>[]};
    final parsed = jsonDecode(trimmed);
    if (parsed is Map) return Map<String, dynamic>.from(parsed);
    if (parsed is List) return <String, dynamic>{'fields': parsed};
    throw FormatException('$label 必须是 JSON 对象（{"fields": [...]}）或字段数组');
  }

  void _save() {
    final id = _id.text.trim();
    final title = _title.text.trim();
    final description = _description.text.trim();
    final script = _script.text;
    if (!_isEdit && !RegExp(r'^[a-z][a-z0-9_]*$').hasMatch(id)) {
      setState(() => _error = '组件 ID 只能使用小写字母、数字和下划线，且以字母开头');
      return;
    }
    if (title.isEmpty) {
      setState(() => _error = '标题不能为空');
      return;
    }
    if (script.trim().isEmpty) {
      setState(() => _error = '脚本代码不能为空');
      return;
    }
    try {
      final input = _parseTree(_inputFields.text, '输入参数');
      final output = _parseTree(_outputFields.text, '输出参数');
      Navigator.pop(context, <String, dynamic>{
        if (!_isEdit) 'id': id,
        'title': title,
        if (description.isNotEmpty) 'description': description,
        'script': script,
        'tags': _tags.text
            .split(',')
            .map((item) => item.trim())
            .where((item) => item.isNotEmpty)
            .toList(),
        'input': input,
        'output': output,
        if (_whenToUse.text.trim().isNotEmpty)
          'whenToUse': _whenToUse.text.trim(),
        if (_whenNotToUse.text.trim().isNotEmpty)
          'whenNotToUse': _whenNotToUse.text.trim(),
        'timeoutMs': int.tryParse(_timeout.text.trim()) ?? 60000,
        'memoryMb': int.tryParse(_memory.text.trim()) ?? 128,
        'idempotent': _idempotent,
        'retryable': _retryable,
      });
    } catch (error) {
      setState(() => _error = error.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(_isEdit ? '编辑组件' : '新建组件'),
      content: SizedBox(
        width: 760,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: TextField(
                      controller: _id,
                      readOnly: _isEdit,
                      decoration: const InputDecoration(
                        labelText: '组件 ID',
                        hintText: 'price_extract',
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    flex: 2,
                    child: TextField(
                      controller: _title,
                      decoration: const InputDecoration(labelText: '标题'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 2),
              Text(
                _isEdit ? '组件 ID 不可修改' : '组件 ID 使用小写字母、数字和下划线，以字母开头',
                style: const TextStyle(fontSize: 10, color: Colors.white38),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _description,
                decoration: const InputDecoration(labelText: '说明'),
              ),
              const SizedBox(height: 10),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    flex: 2,
                    child: TextField(
                      controller: _tags,
                      decoration: const InputDecoration(
                        labelText: '标签',
                        hintText: '逗号分隔，例如 text, clean',
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextField(
                      controller: _timeout,
                      decoration: const InputDecoration(labelText: '超时（毫秒）'),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextField(
                      controller: _memory,
                      decoration: const InputDecoration(labelText: '内存（MB）'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _whenToUse,
                decoration: const InputDecoration(labelText: '使用场景（可选）'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _whenNotToUse,
                decoration: const InputDecoration(labelText: '不适用场景（可选）'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _script,
                minLines: 12,
                maxLines: 22,
                style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
                decoration: const InputDecoration(
                  labelText: '脚本代码（Node.js ESM）',
                  hintText:
                      "const args = JSON.parse(process.env.DATAMARTEN_ARGS ?? '{}')\nconsole.log(JSON.stringify({ result: args.value }))",
                  alignLabelWithHint: true,
                ),
              ),
              const SizedBox(height: 10),
              const Text(
                '脚本通过 process.env.DATAMARTEN_ARGS 或 stdin 读取 JSON 参数，必须向 stdout 输出一个 JSON 对象；stderr 可写日志。',
                style: TextStyle(fontSize: 10, color: Colors.white54),
              ),
              const SizedBox(height: 10),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: TextField(
                      controller: _inputFields,
                      minLines: 6,
                      maxLines: 12,
                      style: const TextStyle(
                        fontFamily: 'monospace',
                        fontSize: 11,
                      ),
                      decoration: const InputDecoration(
                        labelText: '输入字段（JSON）',
                        hintText:
                            '{"fields": [{"name": "raw", "valueType": "string", "title": "原始文本"}]}',
                        alignLabelWithHint: true,
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextField(
                      controller: _outputFields,
                      minLines: 6,
                      maxLines: 12,
                      style: const TextStyle(
                        fontFamily: 'monospace',
                        fontSize: 11,
                      ),
                      decoration: const InputDecoration(
                        labelText: '输出字段（JSON）',
                        hintText:
                            '{"fields": [{"name": "result", "valueType": "string"}]}',
                        alignLabelWithHint: true,
                      ),
                    ),
                  ),
                ],
              ),
              Row(
                children: [
                  Expanded(
                    child: SwitchListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: const Text('幂等', style: TextStyle(fontSize: 12)),
                      value: _idempotent,
                      onChanged: (value) => setState(() => _idempotent = value),
                    ),
                  ),
                  Expanded(
                    child: SwitchListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: const Text('可重试', style: TextStyle(fontSize: 12)),
                      value: _retryable,
                      onChanged: (value) => setState(() => _retryable = value),
                    ),
                  ),
                ],
              ),
              if (_error != null)
                Text(
                  _error!,
                  style: const TextStyle(
                    fontSize: 11,
                    color: Color(0xFFF85149),
                  ),
                ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton(onPressed: _save, child: const Text('保存')),
      ],
    );
  }
}

String _prettyTree(Map<String, dynamic>? tree) {
  try {
    return const JsonEncoder.withIndent(
      '  ',
    ).convert(tree ?? <String, dynamic>{'fields': <dynamic>[]});
  } catch (_) {
    return '{\n  "fields": []\n}';
  }
}
