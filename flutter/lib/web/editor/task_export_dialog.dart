import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';

/// Export a task document as portable JSON without exposing the raw payload.
class TaskExportDialog extends StatefulWidget {
  const TaskExportDialog({super.key, required this.api, required this.task});

  final DataMartenApi api;
  final TaskSummary task;

  @override
  State<TaskExportDialog> createState() => _TaskExportDialogState();
}

class _TaskExportDialogState extends State<TaskExportDialog> {
  Map<String, dynamic>? _document;
  String? _pretty;
  String? _error;
  String? _tableError;
  String? _progress;
  List<TaskTableInfo> _tables = const [];
  bool _loading = false;
  bool _saving = false;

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
      final document = await widget.api.exportTask(widget.task.id);
      if (!mounted) return;
      setState(() {
        _document = document;
        _pretty = const JsonEncoder.withIndent('  ').convert(document);
      });
      try {
        final tables = await widget.api.listTaskTables(widget.task.id);
        if (mounted) setState(() => _tables = tables);
      } on ApiException catch (error) {
        if (mounted) setState(() => _tableError = error.message);
      } catch (error) {
        if (mounted) setState(() => _tableError = error.toString());
      }
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  String get _filename {
    final safe = widget.task.displayName
        .replaceAll(RegExp(r'[^\w一-龥-]+'), '-')
        .replaceAll(RegExp('-+'), '-');
    return '${safe.isEmpty ? 'task' : safe}.datamarten.zip';
  }

  Future<void> _save() async {
    final pretty = _pretty;
    if (pretty == null || _saving || _tableError != null) return;
    setState(() {
      _saving = true;
      _error = null;
      _progress = '正在读取数据表…';
    });
    try {
      final tables = <Map<String, dynamic>>[];
      for (var index = 0; index < _tables.length; index += 1) {
        final info = _tables[index];
        final rows = <Map<String, dynamic>>[];
        var offset = 0;
        while (offset < info.count) {
          final page = await widget.api.getTaskTableRecords(
            widget.task.id,
            info.id,
            limit: 500,
            offset: offset,
          );
          if (page.rows.isEmpty) break;
          rows.addAll(page.rows);
          offset += page.rows.length;
          if (mounted) {
            setState(
              () => _progress =
                  '正在读取数据表 ${index + 1}/${_tables.length} · ${rows.length} 行',
            );
          }
        }
        tables.add({
          'id': info.id,
          'name': info.name,
          'fields': [
            for (final field in info.fields)
              {
                'name': field.name,
                'valueType': field.valueType,
                if (field.isPrimaryKey == true) 'isPrimaryKey': true,
              },
          ],
          'rows': rows,
          if (info.cursorRowId != null) 'cursorRowId': info.cursorRowId,
        });
      }
      final manifest = {
        'format': 'datamarten-task-bundle',
        'version': 1,
        'exportedAt': DateTime.now().toUtc().toIso8601String(),
        'taskId': widget.task.id,
        'taskName': widget.task.name,
        'tableCount': tables.length,
      };
      ArchiveFile textArchiveFile(String name, String content) {
        final data = Uint8List.fromList(utf8.encode(content));
        return ArchiveFile(name, data.length, data);
      }

      final archive = Archive()
        ..addFile(textArchiveFile('manifest.json', jsonEncode(manifest)))
        ..addFile(textArchiveFile('task.json', pretty))
        ..addFile(textArchiveFile('tables.json', jsonEncode(tables)));
      final bytes = ZipEncoder().encode(archive) ?? const <int>[];
      if (mounted) setState(() => _progress = '正在保存文件…');
      await FilePicker.platform.saveFile(
        dialogTitle: '导出任务包',
        fileName: _filename,
        type: FileType.custom,
        allowedExtensions: const ['zip'],
        bytes: Uint8List.fromList(bytes),
      );
      if (mounted) Navigator.pop(context);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) {
        setState(() {
          _saving = false;
          _progress = null;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Row(
        children: [
          const Icon(Icons.save_alt, size: 20),
          const SizedBox(width: 8),
          Expanded(child: Text('导出任务 · ${widget.task.name}')),
        ],
      ),
      content: SizedBox(width: 460, child: _buildBody()),
      actions: [
        TextButton(
          onPressed: _saving ? null : () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton.icon(
          onPressed:
              _pretty == null || _loading || _saving || _tableError != null
              ? null
              : _save,
          icon: _saving
              ? const SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.save_alt, size: 16),
          label: Text(_saving ? (_progress ?? '正在导出…') : '选择位置并导出'),
        ),
      ],
    );
  }

  Widget _buildBody() {
    if (_error != null) {
      return Text(
        _error!,
        style: const TextStyle(fontSize: 12, color: Color(0xFFFF8A80)),
      );
    }
    if (_loading || _pretty == null) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 24),
        child: Center(
          child: SizedBox(
            width: 20,
            height: 20,
            child: CircularProgressIndicator(strokeWidth: 2),
          ),
        ),
      );
    }
    final document = _document!;
    final task = document['task'];
    final workflows = task is Map && task['workflows'] is List
        ? (task['workflows'] as List).length
        : 0;
    final resources = document['resources'];
    int resourceCount(String group, String list) {
      if (resources is! Map) return 0;
      final value = resources[group];
      if (value is! Map) return 0;
      final items = value[list];
      return items is List ? items.length : 0;
    }

    final webApiMethods = resourceCount('webApis', 'methods');
    final mcpServers = resourceCount('mcp', 'servers');
    final hasResources = webApiMethods > 0 || mcpServers > 0;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          _filename,
          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 6),
        Text(
          '包含 $workflows 个流程'
          '${_tables.isNotEmpty ? ' · ${_tables.length} 张数据表' : ''}'
          '${webApiMethods > 0 ? ' · $webApiMethods 个 WebAPI 方法' : ''}'
          '${mcpServers > 0 ? ' · $mcpServers 个 MCP 服务' : ''}。',
          style: const TextStyle(fontSize: 11, color: Colors.white54),
        ),
        if (_tableError != null) ...[
          const SizedBox(height: 8),
          Text(
            '数据表读取失败，无法导出完整任务包：$_tableError',
            style: const TextStyle(fontSize: 10, color: Color(0xFFFF8A80)),
          ),
        ],
        if (hasResources) ...[
          const SizedBox(height: 8),
          const Text(
            '文件包含任务引用的全局 WebAPI/MCP 配置，其中可能有请求头、环境变量等敏感信息，请妥善保管。',
            style: TextStyle(fontSize: 10, color: Color(0xFFE3B341)),
          ),
          const SizedBox(height: 4),
          const Text(
            '导入时会自动合并；若目标环境已有同 ID 但内容不同的配置，会创建新副本并重写节点引用。',
            style: TextStyle(fontSize: 10, color: Colors.white38),
          ),
        ],
        const SizedBox(height: 8),
        const Text(
          '导出为 zip 包，包含任务配置、数据表记录和引用的全局资源；导入时可一次还原。',
          style: TextStyle(fontSize: 10, color: Colors.white38),
        ),
        const SizedBox(height: 10),
        const Text(
          '点击「选择位置并导出」后，选择保存位置；数据只保存到本地。',
          style: TextStyle(fontSize: 10, color: Colors.white38),
        ),
      ],
    );
  }
}
