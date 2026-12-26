import 'dart:convert';

import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';

/// Global WebAPI provider/method manager.
class WebApiManagerDialog extends StatefulWidget {
  const WebApiManagerDialog({super.key, required this.api});

  final DataMartenApi api;

  @override
  State<WebApiManagerDialog> createState() => _WebApiManagerDialogState();
}

class _WebApiManagerDialogState extends State<WebApiManagerDialog> {
  WebApiDocumentModel _document = const WebApiDocumentModel();
  String? _providerId;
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
      final document = await widget.api.getWebApis();
      if (!mounted) return;
      setState(() {
        _document = document;
        if (_providerId == null ||
            !document.providers.any((item) => item.id == _providerId)) {
          _providerId = document.providers.isEmpty
              ? null
              : document.providers.first.id;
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

  WebApiProviderModel? get _provider {
    for (final item in _document.providers) {
      if (item.id == _providerId) return item;
    }
    return null;
  }

  List<WebApiMethodModel> get _methods => _document.methods
      .where((method) => method.providerId == _providerId)
      .toList();

  Future<void> _editProvider([WebApiProviderModel? provider]) async {
    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => _ProviderEditor(initial: provider),
    );
    if (result == null || !mounted) return;
    setState(() => _saving = true);
    try {
      final saved = provider == null
          ? await widget.api.createWebApiProvider(result)
          : await widget.api.updateWebApiProvider(provider.id, result);
      setState(() => _providerId = saved.id);
      await _load();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _deleteProvider(WebApiProviderModel provider) async {
    final confirmed = await _confirm('删除 WebAPI 服务', '将同时删除该服务下的所有接口方法。');
    if (!confirmed) return;
    try {
      await widget.api.deleteWebApiProvider(provider.id);
      await _load();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    }
  }

  Future<void> _editMethod([WebApiMethodModel? method]) async {
    final provider = _provider;
    if (provider == null) return;
    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) =>
          _MethodEditor(initial: method, providerId: provider.id),
    );
    if (result == null || !mounted) return;
    setState(() => _saving = true);
    try {
      if (method == null) {
        await widget.api.createWebApiMethod(result);
      } else {
        await widget.api.updateWebApiMethod(method.id, result);
      }
      await _load();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _deleteMethod(WebApiMethodModel method) async {
    final confirmed = await _confirm('删除接口方法', '确定删除「${method.displayName}」？');
    if (!confirmed) return;
    try {
      await widget.api.deleteWebApiMethod(method.id);
      await _load();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    }
  }

  Future<bool> _confirm(String title, String content) async {
    final result = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: Text(content),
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
    return result == true;
  }

  void _showError(String message) {
    if (!mounted) return;
    setState(() => _error = message);
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.sizeOf(context);
    return AlertDialog(
      title: Row(
        children: [
          const Expanded(child: Text('WebAPI 管理')),
          Text(
            _saving ? '保存中…' : '${_document.methods.length} 个接口',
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
                  SizedBox(width: 240, child: _providerPane()),
                  const VerticalDivider(width: 20),
                  Expanded(child: _methodPane()),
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

  Widget _providerPane() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const Expanded(
              child: Text(
                'WebAPI 服务',
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
              ),
            ),
            IconButton(
              tooltip: '新增服务',
              onPressed: _saving ? null : () => _editProvider(),
              icon: const Icon(Icons.add, size: 18),
            ),
          ],
        ),
        const SizedBox(height: 4),
        Expanded(
          child: ListView(
            children: [
              for (final provider in _document.providers)
                ListTile(
                  dense: true,
                  selected: provider.id == _providerId,
                  contentPadding: const EdgeInsets.only(left: 4, right: 0),
                  leading: const Icon(Icons.api, size: 16),
                  title: Text(
                    provider.name,
                    style: const TextStyle(fontSize: 12),
                    overflow: TextOverflow.ellipsis,
                  ),
                  subtitle: Text(
                    provider.baseUrl ?? '未设置 Base URL',
                    style: const TextStyle(fontSize: 10),
                    overflow: TextOverflow.ellipsis,
                  ),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        tooltip: '编辑服务',
                        padding: EdgeInsets.zero,
                        visualDensity: VisualDensity.compact,
                        constraints: const BoxConstraints.tightFor(
                          width: 28,
                          height: 28,
                        ),
                        onPressed: _saving
                            ? null
                            : () => _editProvider(provider),
                        icon: const Icon(Icons.edit_outlined, size: 15),
                      ),
                      IconButton(
                        tooltip: '删除服务',
                        padding: EdgeInsets.zero,
                        visualDensity: VisualDensity.compact,
                        constraints: const BoxConstraints.tightFor(
                          width: 28,
                          height: 28,
                        ),
                        onPressed: _saving
                            ? null
                            : () => _deleteProvider(provider),
                        icon: const Icon(Icons.delete_outline, size: 15),
                      ),
                    ],
                  ),
                  onTap: () => setState(() => _providerId = provider.id),
                ),
              if (_document.providers.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: Text(
                    '还没有 WebAPI 服务',
                    style: TextStyle(fontSize: 11, color: Colors.white38),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _methodPane() {
    final provider = _provider;
    if (provider == null) {
      return const Center(
        child: Text(
          '先新建一个 WebAPI 服务',
          style: TextStyle(fontSize: 12, color: Colors.white38),
        ),
      );
    }
    final methods = _methods;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                provider.name,
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            FilledButton.icon(
              onPressed: _saving ? null : () => _editMethod(),
              icon: const Icon(Icons.add, size: 16),
              label: const Text('新增方法'),
            ),
          ],
        ),
        const SizedBox(height: 8),
        const Row(
          children: [
            SizedBox(width: 70, child: Text('请求方法')),
            SizedBox(width: 8),
            Expanded(child: Text('路径')),
            SizedBox(width: 8),
            SizedBox(width: 200, child: Text('方法名称')),
            SizedBox(width: 60, child: Text('参数')),
            SizedBox(width: 64),
          ],
        ),
        const Divider(height: 12),
        Expanded(
          child: ListView(
            children: [
              for (final method in methods)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Row(
                    children: [
                      SizedBox(
                        width: 70,
                        child: Text(
                          method.httpMethod,
                          style: const TextStyle(
                            fontSize: 11,
                            fontFamily: 'monospace',
                            color: Color(0xFF79B8FF),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          method.path,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 11,
                            fontFamily: 'monospace',
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      SizedBox(
                        width: 200,
                        child: Text(
                          method.displayName,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 12),
                        ),
                      ),
                      SizedBox(
                        width: 60,
                        child: Text(
                          '${method.inputParams.length}',
                          style: const TextStyle(
                            fontSize: 11,
                            color: Colors.white54,
                          ),
                        ),
                      ),
                      SizedBox(
                        width: 64,
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            IconButton(
                              tooltip: '编辑方法',
                              padding: EdgeInsets.zero,
                              visualDensity: VisualDensity.compact,
                              constraints: const BoxConstraints.tightFor(
                                width: 30,
                                height: 30,
                              ),
                              onPressed: _saving
                                  ? null
                                  : () => _editMethod(method),
                              icon: const Icon(Icons.edit_outlined, size: 16),
                            ),
                            IconButton(
                              tooltip: '删除方法',
                              padding: EdgeInsets.zero,
                              visualDensity: VisualDensity.compact,
                              constraints: const BoxConstraints.tightFor(
                                width: 30,
                                height: 30,
                              ),
                              onPressed: _saving
                                  ? null
                                  : () => _deleteMethod(method),
                              icon: const Icon(Icons.delete_outline, size: 16),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              if (methods.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: Text(
                    '该服务还没有接口方法',
                    style: TextStyle(fontSize: 11, color: Colors.white38),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

class _ProviderEditor extends StatefulWidget {
  const _ProviderEditor({this.initial});

  final WebApiProviderModel? initial;

  @override
  State<_ProviderEditor> createState() => _ProviderEditorState();
}

class _ProviderEditorState extends State<_ProviderEditor> {
  late final TextEditingController _name = TextEditingController(
    text: widget.initial?.name ?? '',
  );
  late final TextEditingController _baseUrl = TextEditingController(
    text: widget.initial?.baseUrl ?? '',
  );
  late final TextEditingController _description = TextEditingController(
    text: widget.initial?.description ?? '',
  );
  late final TextEditingController _headers = TextEditingController(
    text: _formatJson(widget.initial?.headers ?? const {}),
  );
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _baseUrl.dispose();
    _description.dispose();
    _headers.dispose();
    super.dispose();
  }

  void _save() {
    final name = _name.text.trim();
    if (name.isEmpty) {
      setState(() => _error = '名称不能为空');
      return;
    }
    Map<String, String> headers;
    try {
      final parsed = jsonDecode(
        _headers.text.trim().isEmpty ? '{}' : _headers.text,
      );
      if (parsed is! Map) throw const FormatException();
      headers = {
        for (final entry in parsed.entries)
          entry.key.toString(): entry.value.toString(),
      };
    } catch (_) {
      setState(() => _error = '请求头必须是 JSON 对象');
      return;
    }
    Navigator.pop(context, <String, dynamic>{
      if (widget.initial != null) 'id': widget.initial!.id,
      'name': name,
      if (_baseUrl.text.trim().isNotEmpty) 'baseUrl': _baseUrl.text.trim(),
      if (_description.text.trim().isNotEmpty)
        'description': _description.text.trim(),
      'headers': headers,
    });
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.initial == null ? '新增 WebAPI 服务' : '编辑 WebAPI 服务'),
      content: SizedBox(
        width: 520,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: _name,
              autofocus: true,
              decoration: const InputDecoration(labelText: '名称'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _baseUrl,
              decoration: const InputDecoration(
                labelText: 'Base URL',
                hintText: 'https://api.example.com',
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _description,
              decoration: const InputDecoration(labelText: '描述'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _headers,
              minLines: 3,
              maxLines: 6,
              style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
              decoration: const InputDecoration(
                labelText: '公共请求头（JSON）',
                hintText: '{"Authorization":"Bearer ..."}',
              ),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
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
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton(onPressed: _save, child: const Text('保存')),
      ],
    );
  }
}

class _ParamDraft {
  _ParamDraft({
    required this.id,
    required this.name,
    required this.title,
    required this.valueType,
    required this.location,
    required this.required,
    this.description = '',
    this.defaultValue,
    this.children = const <_ParamDraft>[],
  });

  factory _ParamDraft.fromModel(WebApiParamModel model, {bool input = true}) {
    return _ParamDraft(
      id: model.id,
      name: model.name,
      title: model.title ?? '',
      valueType: model.valueType,
      location: input ? (model.location ?? 'query') : 'body',
      required: model.required,
      description: model.description ?? '',
      defaultValue: model.defaultValue,
      children: [
        for (final child in model.children)
          _ParamDraft.fromModel(child, input: input),
      ],
    );
  }

  factory _ParamDraft.empty({bool input = true}) => _ParamDraft(
    id: _nextId(),
    name: '',
    title: '',
    valueType: 'string',
    location: input ? 'query' : 'body',
    required: false,
    children: <_ParamDraft>[],
  );

  final String id;
  String name;
  String title;
  String valueType;
  String location;
  bool required;
  String description;
  Object? defaultValue;
  List<_ParamDraft> children;
  bool expanded = true;

  Map<String, dynamic> toJson({required bool input}) => {
    'id': id,
    'name': name,
    'valueType': valueType,
    if (title.trim().isNotEmpty) 'title': title.trim(),
    if (input) 'location': location,
    if (required) 'required': true,
    if (description.trim().isNotEmpty) 'description': description.trim(),
    if (defaultValue != null) 'defaultValue': defaultValue,
    'children': [for (final child in children) child.toJson(input: input)],
  };
}

class _MethodEditor extends StatefulWidget {
  const _MethodEditor({this.initial, required this.providerId});

  final WebApiMethodModel? initial;
  final String providerId;

  @override
  State<_MethodEditor> createState() => _MethodEditorState();
}

class _MethodEditorState extends State<_MethodEditor> {
  static const _types = [
    'string',
    'integer',
    'number',
    'boolean',
    'object',
    'array',
    'datetime',
  ];
  static const _locations = ['query', 'header', 'path', 'body'];

  late final TextEditingController _name = TextEditingController(
    text: widget.initial?.name ?? '',
  );
  late final TextEditingController _title = TextEditingController(
    text: widget.initial?.title ?? '',
  );
  late final TextEditingController _path = TextEditingController(
    text: widget.initial?.path ?? '',
  );
  late final TextEditingController _contentType = TextEditingController(
    text: widget.initial?.contentType ?? 'application/json',
  );
  late String _httpMethod = widget.initial?.httpMethod ?? 'GET';
  late final List<_ParamDraft> _inputs = [
    for (final param in widget.initial?.inputParams ?? const [])
      _ParamDraft.fromModel(param),
  ];
  late final List<_ParamDraft> _outputs = [
    for (final param in widget.initial?.outputParams ?? const [])
      _ParamDraft.fromModel(param, input: false),
  ];
  bool _inputsExpanded = true;
  bool _outputsExpanded = true;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _title.dispose();
    _path.dispose();
    _contentType.dispose();
    super.dispose();
  }

  void _save() {
    final name = _name.text.trim();
    if (name.isEmpty) {
      setState(() => _error = '方法名称不能为空');
      return;
    }
    if (_inputs.any((param) => param.name.trim().isEmpty)) {
      setState(() => _error = '输入参数名称不能为空');
      return;
    }
    if (_outputs.any((param) => param.name.trim().isEmpty)) {
      setState(() => _error = '输出参数名称不能为空');
      return;
    }
    if (_inputs.any(
      (param) => param.name == 'method' || param.name == 'timeoutSeconds',
    )) {
      setState(() => _error = '输入参数名 method / timeoutSeconds 为系统保留字段');
      return;
    }
    if (_outputs.any((param) => param.name == 'response')) {
      setState(() => _error = '输出参数名 response 为系统保留字段');
      return;
    }
    Navigator.pop(context, <String, dynamic>{
      if (widget.initial != null) 'id': widget.initial!.id,
      'providerId': widget.providerId,
      'name': name,
      if (_title.text.trim().isNotEmpty) 'title': _title.text.trim(),
      'httpMethod': _httpMethod,
      'path': _path.text.trim(),
      'contentType': _contentType.text.trim().isEmpty
          ? 'application/json'
          : _contentType.text.trim(),
      'inputParams': [for (final param in _inputs) param.toJson(input: true)],
      'outputParams': [
        for (final param in _outputs) param.toJson(input: false),
      ],
    });
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.sizeOf(context);
    return AlertDialog(
      title: Text(widget.initial == null ? '新增接口方法' : '编辑接口方法'),
      insetPadding: const EdgeInsets.symmetric(horizontal: 32, vertical: 24),
      content: SizedBox(
        width: (media.width - 120).clamp(700, 980),
        height: (media.height - 200).clamp(460, 720),
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  SizedBox(
                    width: 120,
                    child: DropdownButtonFormField<String>(
                      initialValue: _httpMethod,
                      decoration: const InputDecoration(labelText: '请求方法'),
                      items: [
                        for (final method in [
                          'GET',
                          'POST',
                          'PUT',
                          'PATCH',
                          'DELETE',
                          'HEAD',
                          'OPTIONS',
                        ])
                          DropdownMenuItem(value: method, child: Text(method)),
                      ],
                      onChanged: (value) {
                        if (value != null) setState(() => _httpMethod = value);
                      },
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextField(
                      controller: _name,
                      decoration: const InputDecoration(
                        labelText: '方法名称（唯一标识）',
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextField(
                      controller: _title,
                      decoration: const InputDecoration(labelText: '中文标题'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _path,
                style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
                decoration: const InputDecoration(
                  labelText: '路径',
                  hintText: '/notices/{id}',
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _contentType,
                decoration: const InputDecoration(labelText: 'Content-Type'),
              ),
              const SizedBox(height: 14),
              _paramSection(title: '输入参数', input: true, params: _inputs),
              const SizedBox(height: 14),
              _paramSection(title: '输出参数', input: false, params: _outputs),
              const Padding(
                padding: EdgeInsets.only(top: 2),
                child: Text(
                  '方法调用节点还会自动包含系统输出：response.status / response.ok / response.body / response.headers。',
                  style: TextStyle(fontSize: 9, color: Colors.white38),
                ),
              ),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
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

  Widget _paramSection({
    required String title,
    required bool input,
    required List<_ParamDraft> params,
  }) {
    final expanded = input ? _inputsExpanded : _outputsExpanded;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            InkWell(
              onTap: () => setState(() {
                if (input) {
                  _inputsExpanded = !_inputsExpanded;
                } else {
                  _outputsExpanded = !_outputsExpanded;
                }
              }),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    expanded
                        ? Icons.keyboard_arrow_down
                        : Icons.keyboard_arrow_right,
                    size: 18,
                    color: Colors.white54,
                  ),
                  const SizedBox(width: 2),
                  Text(
                    title,
                    style: const TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    '${params.length}',
                    style: const TextStyle(fontSize: 10, color: Colors.white38),
                  ),
                ],
              ),
            ),
            const Spacer(),
            TextButton.icon(
              onPressed: () => setState(() {
                params.add(_ParamDraft.empty(input: input));
                if (input) {
                  _inputsExpanded = true;
                } else {
                  _outputsExpanded = true;
                }
              }),
              icon: const Icon(Icons.add, size: 16),
              label: const Text('新增参数'),
            ),
          ],
        ),
        if (expanded) ...[
          ..._paramRows(params, 0, input),
          if (params.isEmpty)
            const Text(
              '暂无参数',
              style: TextStyle(fontSize: 10, color: Colors.white38),
            ),
        ],
      ],
    );
  }

  List<Widget> _paramRows(List<_ParamDraft> params, int depth, bool input) {
    final rows = <Widget>[];
    for (var index = 0; index < params.length; index += 1) {
      final param = params[index];
      rows.add(
        Padding(
          padding: EdgeInsets.only(left: depth * 14.0, top: 3, bottom: 3),
          child: Row(
            children: [
              SizedBox(
                width: 22,
                child: param.children.isEmpty
                    ? null
                    : IconButton(
                        tooltip: param.expanded ? '折叠子参数' : '展开子参数',
                        padding: EdgeInsets.zero,
                        visualDensity: VisualDensity.compact,
                        constraints: const BoxConstraints.tightFor(
                          width: 22,
                          height: 22,
                        ),
                        onPressed: () =>
                            setState(() => param.expanded = !param.expanded),
                        icon: Icon(
                          param.expanded
                              ? Icons.keyboard_arrow_down
                              : Icons.keyboard_arrow_right,
                          size: 15,
                          color: Colors.white54,
                        ),
                      ),
              ),
              Expanded(
                flex: 2,
                child: TextFormField(
                  initialValue: param.name,
                  decoration: const InputDecoration(
                    isDense: true,
                    labelText: '名称',
                  ),
                  onChanged: (value) => param.name = value,
                ),
              ),
              const SizedBox(width: 6),
              Expanded(
                flex: 2,
                child: TextFormField(
                  initialValue: param.title,
                  decoration: const InputDecoration(
                    isDense: true,
                    labelText: '标题',
                  ),
                  onChanged: (value) => param.title = value,
                ),
              ),
              const SizedBox(width: 6),
              SizedBox(
                width: 120,
                child: DropdownButtonFormField<String>(
                  initialValue: _types.contains(param.valueType)
                      ? param.valueType
                      : 'string',
                  isDense: true,
                  decoration: const InputDecoration(
                    isDense: true,
                    labelText: '类型',
                  ),
                  items: [
                    for (final type in _types)
                      DropdownMenuItem(value: type, child: Text(type)),
                  ],
                  onChanged: (value) {
                    if (value != null) {
                      param.valueType = value;
                    }
                  },
                ),
              ),
              if (input) ...[
                const SizedBox(width: 6),
                SizedBox(
                  width: 100,
                  child: DropdownButtonFormField<String>(
                    initialValue: _locations.contains(param.location)
                        ? param.location
                        : 'query',
                    isDense: true,
                    decoration: const InputDecoration(
                      isDense: true,
                      labelText: '位置',
                    ),
                    items: [
                      for (final location in _locations)
                        DropdownMenuItem(
                          value: location,
                          child: Text(location),
                        ),
                    ],
                    onChanged: (value) {
                      if (value != null) {
                        param.location = value;
                      }
                    },
                  ),
                ),
                const SizedBox(width: 4),
                SizedBox(
                  width: 72,
                  child: CheckboxListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    title: const Text('必填', style: TextStyle(fontSize: 10)),
                    value: param.required,
                    onChanged: (value) =>
                        setState(() => param.required = value == true),
                  ),
                ),
              ],
              SizedBox(
                width: 32,
                child: IconButton(
                  tooltip: '添加子参数',
                  padding: EdgeInsets.zero,
                  visualDensity: VisualDensity.compact,
                  constraints: const BoxConstraints.tightFor(
                    width: 30,
                    height: 30,
                  ),
                  onPressed: () => setState(() {
                    param.children.add(_ParamDraft.empty(input: input));
                    param.expanded = true;
                  }),
                  icon: const Icon(Icons.subdirectory_arrow_right, size: 16),
                ),
              ),
              SizedBox(
                width: 32,
                child: IconButton(
                  tooltip: '删除参数',
                  padding: EdgeInsets.zero,
                  visualDensity: VisualDensity.compact,
                  constraints: const BoxConstraints.tightFor(
                    width: 30,
                    height: 30,
                  ),
                  onPressed: () => setState(() => params.removeAt(index)),
                  icon: const Icon(Icons.delete_outline, size: 16),
                ),
              ),
            ],
          ),
        ),
      );
      if (param.children.isNotEmpty && param.expanded) {
        rows.addAll(_paramRows(param.children, depth + 1, input));
      }
    }
    return rows;
  }
}

String _formatJson(Object value) {
  try {
    return const JsonEncoder.withIndent('  ').convert(value);
  } catch (_) {
    return '{}';
  }
}

int _idSequence = 0;

String _nextId() =>
    'wp-${DateTime.now().microsecondsSinceEpoch}-${_idSequence++}';
