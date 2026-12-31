import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import 'api_client.dart';
import 'feature_library_chat_panel.dart';
import 'file_download.dart';
import 'models.dart';

/// Manage the global SQLite-backed AI feature library.
class FeatureLibraryDialog extends StatefulWidget {
  const FeatureLibraryDialog({super.key, required this.api});

  final DataMartenApi api;

  @override
  State<FeatureLibraryDialog> createState() => _FeatureLibraryDialogState();
}

class _FeatureLibraryDialogState extends State<FeatureLibraryDialog> {
  final _content = TextEditingController();
  List<FeatureRecordModel> _features = const [];
  int _total = 0;
  String? _activeQuery;
  String? _selectedKey;
  String? _selectedUpdatedAt;
  bool _loading = true;
  bool _saving = false;
  bool _dirty = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _content.dispose();
    super.dispose();
  }

  Future<void> _load({
    bool preserveDirty = false,
    String? query,
    bool updateQuery = false,
  }) async {
    if (updateQuery) {
      final trimmed = query?.trim() ?? '';
      _activeQuery = trimmed.isEmpty ? null : trimmed;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final result = await widget.api.listFeatures(query: _activeQuery);
      if (!mounted) return;
      final selected = _selectedKey == null
          ? null
          : result.features.where((item) => item.featureKey == _selectedKey).firstOrNull;
      setState(() {
        _features = result.features;
        _total = result.total;
        if (selected != null) {
          _selectedUpdatedAt = selected.updatedAt;
          if (!preserveDirty || !_dirty) {
            _content.text = selected.content;
            _dirty = false;
          }
        } else if (result.features.isNotEmpty) {
          final first = result.features.first;
          _selectedKey = first.featureKey;
          _selectedUpdatedAt = first.updatedAt;
          _content.text = first.content;
          _dirty = false;
        } else {
          _selectedKey = null;
          _selectedUpdatedAt = null;
          _content.clear();
          _dirty = false;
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

  Future<void> _reloadFromAi() async {
    await _load(preserveDirty: true);
  }

  Future<void> _searchFromAi(String? query) async {
    await _load(query: query, updateQuery: true);
  }

  void _selectFeature(FeatureRecordModel feature) {
    setState(() {
      _selectedKey = feature.featureKey;
      _selectedUpdatedAt = feature.updatedAt;
      _content.text = feature.content;
      _dirty = false;
      _error = null;
    });
  }

  Future<void> _newFeature() async {
    final key = await showDialog<String>(
      context: context,
      builder: (context) => const _FeatureKeyDialog(),
    );
    if (key == null || key.trim().isEmpty || !mounted) return;
    final trimmed = key.trim();
    setState(() {
      _selectedKey = trimmed;
      _selectedUpdatedAt = null;
      _content.text = '{\n  \n}\n';
      _dirty = true;
      _error = null;
    });
  }

  Future<void> _saveFeature() async {
    final key = _selectedKey;
    if (key == null || _saving) return;
    Object? parsed;
    try {
      parsed = jsonDecode(_content.text);
    } catch (_) {
      setState(() => _error = 'content 必须是合法的 JSON 对象文本');
      return;
    }
    if (parsed is! Map) {
      setState(() => _error = 'content 必须是 JSON 对象（不能是数组或普通字符串）');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final saved = await widget.api.saveFeature(key, _content.text);
      if (!mounted) return;
      setState(() {
        _dirty = false;
        _content.text = saved.content;
        _selectedUpdatedAt = saved.updatedAt;
      });
      await _load();
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _deleteFeature() async {
    final key = _selectedKey;
    if (key == null) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除特征'),
        content: Text('确定删除特征 "$key" 吗？删除后只能重新分析或再次导入。'),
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
    if (confirmed != true || !mounted) return;
    try {
      await widget.api.deleteFeature(key);
      if (!mounted) return;
      setState(() {
        _selectedKey = null;
        _selectedUpdatedAt = null;
        _content.clear();
        _dirty = false;
        _error = null;
      });
      await _load();
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  Future<void> _exportDatabase() async {
    try {
      final bytes = await widget.api.exportFeatureDatabase();
      if (!mounted) return;
      downloadBytesFile(
        'datamarten-features.sqlite',
        bytes,
        mimeType: 'application/vnd.sqlite3',
      );
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  Future<void> _importDatabase() async {
    FilePickerResult? picked;
    try {
      picked = await FilePicker.platform.pickFiles(
        withData: true,
        type: FileType.custom,
        allowedExtensions: const ['sqlite', 'db'],
      );
    } catch (error) {
      if (mounted) setState(() => _error = '选择特征库文件失败：$error');
      return;
    }
    if (picked == null || picked.files.isEmpty || !mounted) return;
    final bytes = picked.files.single.bytes;
    if (bytes == null) {
      setState(() => _error = '无法读取所选特征库文件');
      return;
    }
    Uint8List data = bytes;
    try {
      final summary = await widget.api.importFeatureDatabase(data);
      if (!mounted) return;
      final added = summary['added'] ?? 0;
      final updated = summary['updated'] ?? 0;
      final invalid = summary['invalid'] ?? 0;
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              '特征库导入完成：新增 $added 条，更新 $updated 条'
              '${invalid == 0 ? '' : '，无效 $invalid 条'}',
            ),
          ),
        );
      }
      await _load(preserveDirty: true);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final viewport = MediaQuery.sizeOf(context);
    final maxWidth = math.min(1680.0, math.max(720.0, viewport.width - 32));
    final maxHeight = math.min(820.0, math.max(480.0, viewport.height - 32));
    final aiWidth = math.min(520.0, math.max(300.0, maxWidth * 0.34));
    final listWidth = math.min(300.0, math.max(190.0, maxWidth * 0.20));
    return Dialog(
      backgroundColor: const Color(0xFF0D1117),
      insetPadding: const EdgeInsets.all(16),
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: maxWidth, maxHeight: maxHeight),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildHeader(),
            const Divider(height: 1, color: Color(0xFF30363D)),
            Expanded(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(8, 8, 4, 8),
                    child: FeatureLibraryChatPanel(
                      api: widget.api,
                      width: aiWidth,
                      onFeaturesChanged: () => unawaited(_reloadFromAi()),
                      onFeatureSearch: (query) =>
                          unawaited(_searchFromAi(query)),
                    ),
                  ),
                  SizedBox(width: listWidth, child: _buildListPanel()),
                  const VerticalDivider(width: 1, color: Color(0xFF30363D)),
                  Expanded(child: _buildEditorPanel()),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildHeader() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 8, 8),
      child: Row(
        children: [
          const Icon(Icons.menu_book_outlined, size: 18, color: Color(0xFF58A6FF)),
          const SizedBox(width: 8),
          const Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '特征库',
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                    color: Colors.white,
                  ),
                ),
                Text(
                  'AI 使用的网站经验知识库；按 feature_key 唯一定位，content 为 JSON 对象',
                  style: TextStyle(fontSize: 10, color: Colors.white38),
                ),
              ],
            ),
          ),
          TextButton.icon(
            onPressed: _importDatabase,
            icon: const Icon(Icons.file_upload_outlined, size: 16),
            label: const Text('导入数据库'),
          ),
          TextButton.icon(
            onPressed: _exportDatabase,
            icon: const Icon(Icons.file_download_outlined, size: 16),
            label: const Text('导出数据库'),
          ),
          IconButton(
            tooltip: '关闭',
            onPressed: () => Navigator.of(context).pop(),
            icon: const Icon(Icons.close, size: 18),
          ),
        ],
      ),
    );
  }

  Widget _buildListPanel() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 6, 6),
          child: Row(
            children: [
              const Icon(
                Icons.list_alt_outlined,
                size: 16,
                color: Color(0xFF8FA3BF),
              ),
              const SizedBox(width: 6),
              const Text(
                '特征列表',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: Colors.white70,
                ),
              ),
              const Spacer(),
              IconButton(
                tooltip: '新建特征',
                onPressed: _newFeature,
                icon: const Icon(Icons.add, size: 18),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: Text(
            _activeQuery == null
                ? '共 $_total 条${_features.length == _total ? '' : '（当前显示 ${_features.length} 条）'}'
                : 'AI 筛选：$_activeQuery（${_features.length} 条）',
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 10,
              color: _activeQuery == null
                  ? Colors.white38
                  : const Color(0xFF7EE787),
            ),
          ),
        ),
        const SizedBox(height: 4),
        Expanded(
          child: _loading
              ? const Center(
                  child: SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                )
              : _features.isEmpty
                  ? const Center(
                      child: Text(
                        '暂无特征\n可让 AI 搭建流程后自动积累，或导入特征库数据库',
                        textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 11, color: Colors.white38),
                      ),
                    )
                  : ListView.builder(
                      itemCount: _features.length,
                      itemBuilder: (context, index) {
                        final feature = _features[index];
                        final selected = feature.featureKey == _selectedKey;
                        return ListTile(
                          dense: true,
                          selected: selected,
                          title: Text(
                            feature.featureKey,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 11,
                              fontFamily: 'monospace',
                              color: selected ? Colors.white : Colors.white70,
                            ),
                          ),
                          subtitle: Text(
                            feature.updatedAt,
                            style: const TextStyle(
                              fontSize: 9,
                              color: Colors.white38,
                            ),
                          ),
                          onTap: () => _selectFeature(feature),
                        );
                      },
                    ),
        ),
      ],
    );
  }

  Widget _buildEditorPanel() {
    final key = _selectedKey;
    if (key == null) {
      return const Center(
        child: Text(
          '选择左侧特征进行查看和编辑，或点击“新建特征”',
          style: TextStyle(fontSize: 12, color: Colors.white38),
        ),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 10, 10, 6),
          child: Row(
            children: [
              Expanded(
                child: SelectableText(
                  key,
                  style: const TextStyle(
                    fontSize: 12,
                    fontFamily: 'monospace',
                    color: Colors.white,
                  ),
                ),
              ),
              if (_selectedUpdatedAt != null)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: Text(
                    _selectedUpdatedAt!,
                    style: const TextStyle(fontSize: 10, color: Colors.white38),
                  ),
                ),
              FilledButton.icon(
                onPressed: _saving || !_dirty ? null : _saveFeature,
                icon: _saving
                    ? const SizedBox(
                        width: 12,
                        height: 12,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.save_outlined, size: 15),
                label: Text(_dirty ? '保存' : '已保存'),
              ),
              const SizedBox(width: 6),
              IconButton(
                tooltip: '删除特征',
                onPressed: _deleteFeature,
                icon: const Icon(
                  Icons.delete_outline,
                  size: 18,
                  color: Color(0xFFF85149),
                ),
              ),
            ],
          ),
        ),
        if (_error != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 0, 14, 6),
            child: Text(
              _error!,
              style: const TextStyle(fontSize: 11, color: Color(0xFFF85149)),
            ),
          ),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
            child: TextField(
              controller: _content,
              expands: true,
              maxLines: null,
              minLines: null,
              style: const TextStyle(
                fontSize: 12,
                fontFamily: 'monospace',
                color: Colors.white,
                height: 1.45,
              ),
              decoration: InputDecoration(
                filled: true,
                fillColor: const Color(0xFF161B22),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(6),
                  borderSide: const BorderSide(color: Color(0xFF30363D)),
                ),
              ),
              onChanged: (_) {
                if (!_dirty) setState(() => _dirty = true);
              },
            ),
          ),
        ),
      ],
    );
  }
}

class _FeatureKeyDialog extends StatefulWidget {
  const _FeatureKeyDialog();

  @override
  State<_FeatureKeyDialog> createState() => _FeatureKeyDialogState();
}

class _FeatureKeyDialogState extends State<_FeatureKeyDialog> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('新建特征'),
      content: SizedBox(
        width: 480,
        child: TextField(
          controller: _controller,
          autofocus: true,
          style: const TextStyle(fontSize: 12, fontFamily: 'monospace'),
          decoration: const InputDecoration(
            labelText: 'feature_key',
            hintText: '例如 site:example.com|/notices|transition',
          ),
          onSubmitted: (value) => Navigator.pop(context, value),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context, _controller.text),
          child: const Text('创建'),
        ),
      ],
    );
  }
}
