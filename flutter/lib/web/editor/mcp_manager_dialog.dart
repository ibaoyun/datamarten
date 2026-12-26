import 'dart:convert';

import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';

/// Global MCP connector manager.
class McpManagerDialog extends StatefulWidget {
  const McpManagerDialog({super.key, required this.api});

  final DataMartenApi api;

  @override
  State<McpManagerDialog> createState() => _McpManagerDialogState();
}

class _McpManagerDialogState extends State<McpManagerDialog> {
  McpDocumentModel _document = const McpDocumentModel();
  String? _serverId;
  bool _loading = true;
  bool _busy = false;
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
      final document = await widget.api.getMcpDocument();
      if (!mounted) return;
      setState(() {
        _document = document;
        if (_serverId == null ||
            !document.servers.any((server) => server.id == _serverId)) {
          _serverId = document.servers.isEmpty
              ? null
              : document.servers.first.id;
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

  McpServerModel? get _server {
    for (final server in _document.servers) {
      if (server.id == _serverId) return server;
    }
    return null;
  }

  Future<void> _editServer([McpServerModel? server]) async {
    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => _McpServerEditor(initial: server),
    );
    if (result == null || !mounted) return;
    setState(() => _busy = true);
    try {
      final saved = server == null
          ? await widget.api.createMcpServer(result)
          : await widget.api.updateMcpServer(server.id, result);
      setState(() => _serverId = saved.id);
      await _load();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _deleteServer(McpServerModel server) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除 MCP 服务'),
        content: Text('确定删除「${server.name}」及其工具缓存？'),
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
      await widget.api.deleteMcpServer(server.id);
      await _load();
    } on ApiException catch (error) {
      _showError(error.message);
    } catch (error) {
      _showError(error.toString());
    }
  }

  Future<void> _refreshTools() async {
    final server = _server;
    if (server == null) return;
    setState(() => _busy = true);
    try {
      await widget.api.refreshMcpTools(server.id);
      await _load();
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
          const Expanded(child: Text('MCP 管理')),
          Text(
            _busy ? '处理中…' : '${_document.servers.length} 个连接器',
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
                  SizedBox(width: 240, child: _serverPane()),
                  const VerticalDivider(width: 20),
                  Expanded(child: _toolPane()),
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

  Widget _serverPane() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const Expanded(
              child: Text(
                'MCP 服务',
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
              ),
            ),
            IconButton(
              tooltip: '新增服务',
              onPressed: _busy ? null : () => _editServer(),
              icon: const Icon(Icons.add, size: 18),
            ),
          ],
        ),
        Expanded(
          child: ListView(
            children: [
              for (final server in _document.servers)
                ListTile(
                  dense: true,
                  selected: server.id == _serverId,
                  contentPadding: const EdgeInsets.only(left: 4, right: 0),
                  leading: Icon(
                    server.enabled ? Icons.cable : Icons.cable_outlined,
                    size: 16,
                    color: server.enabled ? Colors.white70 : Colors.white24,
                  ),
                  title: Text(
                    server.name,
                    style: const TextStyle(fontSize: 12),
                    overflow: TextOverflow.ellipsis,
                  ),
                  subtitle: Text(
                    server.transport == 'stdio'
                        ? (server.command ?? 'stdio')
                        : (server.url ?? server.transport),
                    style: const TextStyle(fontSize: 10),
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
                        onPressed: _busy ? null : () => _editServer(server),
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
                        onPressed: _busy ? null : () => _deleteServer(server),
                        icon: const Icon(Icons.delete_outline, size: 15),
                      ),
                    ],
                  ),
                  onTap: () => setState(() => _serverId = server.id),
                ),
              if (_document.servers.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: Text(
                    '还没有 MCP 服务',
                    style: TextStyle(fontSize: 11, color: Colors.white38),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _toolPane() {
    final server = _server;
    if (server == null) {
      return const Center(
        child: Text(
          '先新增一个 MCP 服务',
          style: TextStyle(fontSize: 12, color: Colors.white38),
        ),
      );
    }
    final tools = _document.toolsFor(server.id);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                server.name,
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            OutlinedButton.icon(
              onPressed: _busy ? null : _refreshTools,
              icon: const Icon(Icons.refresh, size: 16),
              label: const Text('连接并刷新工具'),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Expanded(
          child: ListView(
            children: [
              for (final tool in tools)
                ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.build_outlined, size: 16),
                  title: Text(
                    tool.displayName,
                    style: const TextStyle(fontSize: 12),
                  ),
                  subtitle: Text(
                    [
                      tool.name,
                      if (tool.description != null &&
                          tool.description!.isNotEmpty)
                        tool.description!,
                    ].join(' · '),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 10),
                  ),
                ),
              if (tools.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: Text(
                    '还没有工具缓存；点击“连接并刷新工具”。',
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

class _McpServerEditor extends StatefulWidget {
  const _McpServerEditor({this.initial});

  final McpServerModel? initial;

  @override
  State<_McpServerEditor> createState() => _McpServerEditorState();
}

class _McpServerEditorState extends State<_McpServerEditor> {
  late final TextEditingController _name = TextEditingController(
    text: widget.initial?.name ?? '',
  );
  late final TextEditingController _description = TextEditingController(
    text: widget.initial?.description ?? '',
  );
  late final TextEditingController _command = TextEditingController(
    text: widget.initial?.command ?? '',
  );
  late final TextEditingController _args = TextEditingController(
    text: (widget.initial?.args ?? const []).join(' '),
  );
  late final TextEditingController _url = TextEditingController(
    text: widget.initial?.url ?? '',
  );
  late final TextEditingController _env = TextEditingController(
    text: _formatJson(widget.initial?.env ?? const {}),
  );
  late final TextEditingController _headers = TextEditingController(
    text: _formatJson(widget.initial?.headers ?? const {}),
  );
  late final TextEditingController _timeout = TextEditingController(
    text: '${widget.initial?.timeoutMs ?? 30000}',
  );
  late final TextEditingController _allowlist = TextEditingController(
    text: (widget.initial?.toolAllowlist ?? const []).join(', '),
  );
  late String _transport = widget.initial?.transport ?? 'stdio';
  late bool _enabled = widget.initial?.enabled ?? true;
  String? _error;

  @override
  void dispose() {
    for (final controller in [
      _name,
      _description,
      _command,
      _args,
      _url,
      _env,
      _headers,
      _timeout,
      _allowlist,
    ]) {
      controller.dispose();
    }
    super.dispose();
  }

  Map<String, String> _parseMap(String label, String text) {
    final parsed = jsonDecode(text.trim().isEmpty ? '{}' : text);
    if (parsed is! Map) throw FormatException('$label 必须是 JSON 对象');
    return {
      for (final entry in parsed.entries)
        entry.key.toString(): entry.value.toString(),
    };
  }

  void _save() {
    final name = _name.text.trim();
    if (name.isEmpty) {
      setState(() => _error = '名称不能为空');
      return;
    }
    if (_transport != 'stdio' && _url.text.trim().isEmpty) {
      setState(() => _error = 'HTTP/SSE 需要填写 URL');
      return;
    }
    try {
      Navigator.pop(context, <String, dynamic>{
        if (widget.initial != null) 'id': widget.initial!.id,
        'name': name,
        if (_description.text.trim().isNotEmpty)
          'description': _description.text.trim(),
        'transport': _transport,
        if (_command.text.trim().isNotEmpty) 'command': _command.text.trim(),
        'args': _args.text
            .trim()
            .split(RegExp(r'\s+'))
            .where((item) => item.isNotEmpty)
            .toList(),
        if (_url.text.trim().isNotEmpty) 'url': _url.text.trim(),
        'env': _parseMap('环境变量', _env.text),
        'headers': _parseMap('请求头', _headers.text),
        'enabled': _enabled,
        'timeoutMs': int.tryParse(_timeout.text.trim()) ?? 30000,
        'toolAllowlist': _allowlist.text
            .split(',')
            .map((item) => item.trim())
            .where((item) => item.isNotEmpty)
            .toList(),
      });
    } catch (error) {
      setState(() => _error = error.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.initial == null ? '新增 MCP 服务' : '编辑 MCP 服务'),
      content: SizedBox(
        width: 600,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: _name,
                decoration: const InputDecoration(labelText: '名称'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _description,
                decoration: const InputDecoration(labelText: '描述'),
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: _transport,
                decoration: const InputDecoration(labelText: '传输方式'),
                items: const [
                  DropdownMenuItem(value: 'stdio', child: Text('stdio')),
                  DropdownMenuItem(value: 'http', child: Text('HTTP')),
                  DropdownMenuItem(value: 'sse', child: Text('SSE')),
                ],
                onChanged: (value) {
                  if (value != null) setState(() => _transport = value);
                },
              ),
              const SizedBox(height: 10),
              if (_transport == 'stdio') ...[
                TextField(
                  controller: _command,
                  decoration: const InputDecoration(
                    labelText: '命令',
                    hintText: 'npx',
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _args,
                  decoration: const InputDecoration(
                    labelText: '参数',
                    hintText: '-y @example/mcp-server',
                  ),
                ),
                const Padding(
                  padding: EdgeInsets.only(top: 4),
                  child: Text(
                    'stdio 会在本机启动命令，使用当前用户权限运行，请确认命令来源可信。',
                    style: TextStyle(fontSize: 10, color: Color(0xFFE3B341)),
                  ),
                ),
              ] else
                TextField(
                  controller: _url,
                  decoration: const InputDecoration(
                    labelText: 'URL',
                    hintText: 'https://example.com/mcp',
                  ),
                ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _timeout,
                      decoration: const InputDecoration(labelText: '超时（毫秒）'),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextField(
                      controller: _allowlist,
                      decoration: const InputDecoration(
                        labelText: '工具白名单',
                        hintText: '逗号分隔；留空表示全部',
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _env,
                minLines: 2,
                maxLines: 5,
                style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
                decoration: const InputDecoration(labelText: '环境变量（JSON）'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _headers,
                minLines: 2,
                maxLines: 5,
                style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
                decoration: const InputDecoration(labelText: '请求头（JSON）'),
              ),
              SwitchListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: const Text('启用', style: TextStyle(fontSize: 12)),
                value: _enabled,
                onChanged: (value) => setState(() => _enabled = value),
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

String _formatJson(Object value) {
  try {
    return const JsonEncoder.withIndent('  ').convert(value);
  } catch (_) {
    return '{}';
  }
}
