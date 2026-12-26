import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';
import 'param_field.dart';

/// Excel worksheet selector populated from the selected workbook.
class ExcelSheetField extends StatefulWidget {
  const ExcelSheetField({
    super.key,
    required this.api,
    required this.path,
    required this.param,
    required this.onChanged,
    this.cachedPath = '',
    this.cachedSheets = const [],
    this.onSheetsCached,
  });

  final DataMartenApi api;
  final String path;
  final ParamReadModel param;
  final ValueChanged<String> onChanged;
  final String cachedPath;
  final List<String> cachedSheets;
  final Future<void> Function(String path, List<String> sheets)? onSheetsCached;

  @override
  State<ExcelSheetField> createState() => _ExcelSheetFieldState();
}

class _ExcelSheetFieldState extends State<ExcelSheetField> {
  bool _loading = false;
  String? _error;
  List<String> _sheets = const [];

  @override
  void initState() {
    super.initState();
    if (!_restoreCachedSheets()) _loadSheets();
  }

  @override
  void didUpdateWidget(covariant ExcelSheetField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.path != widget.path) {
      if (!_restoreCachedSheets()) _loadSheets();
      return;
    }
    if (oldWidget.cachedPath != widget.cachedPath ||
        oldWidget.cachedSheets.join('\u0000') !=
            widget.cachedSheets.join('\u0000')) {
      _restoreCachedSheets();
    }
  }

  bool _restoreCachedSheets() {
    final path = widget.path.trim();
    if (path.isEmpty) {
      _loading = false;
      _error = null;
      _sheets = const [];
      return false;
    }
    final cachedPath = widget.cachedPath.trim();
    if (cachedPath != path || widget.cachedSheets.isEmpty) return false;
    final sheets = widget.cachedSheets
        .map((item) => item.trim())
        .where((item) => item.isNotEmpty)
        .toList(growable: false);
    if (sheets.isEmpty) return false;
    _loading = false;
    _error = null;
    _sheets = sheets;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _ensureSheetSelected();
    });
    return true;
  }

  void _ensureSheetSelected() {
    final current = widget.param.value?.toString() ?? '';
    if (_sheets.isNotEmpty && !_sheets.contains(current)) {
      widget.onChanged(_sheets.first);
    }
  }

  Future<void> _loadSheets() async {
    final path = widget.path.trim();
    if (path.isEmpty) {
      setState(() {
        _loading = false;
        _error = null;
        _sheets = const [];
      });
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final sheets = await widget.api.listExcelSheets(path);
      if (!mounted) return;
      setState(() {
        _loading = false;
        _sheets = sheets;
      });
      if (widget.onSheetsCached != null) {
        await widget.onSheetsCached!(path, sheets);
      } else {
        _ensureSheetSelected();
      }
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _sheets = const [];
        _error = error.message;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _sheets = const [];
        _error = error.toString();
      });
    }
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
                : '工作表名称',
            description: param.description,
            required: param.required,
            typeLabel: paramShortType(param.type),
          ),
          const SizedBox(height: 4),
          if (widget.path.trim().isEmpty)
            const Text(
              '请先选择 Excel 文件，选择后将自动解析工作表列表。',
              style: TextStyle(fontSize: 11, color: Colors.white38),
            )
          else if (_loading)
            Container(
              height: 38,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              decoration: BoxDecoration(
                color: const Color(0xFF141D26),
                borderRadius: BorderRadius.circular(6),
                border: Border.all(color: const Color(0xFF2B3442)),
              ),
              child: const Row(
                children: [
                  SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                  SizedBox(width: 8),
                  Text(
                    '正在解析工作表…',
                    style: TextStyle(fontSize: 11, color: Colors.white60),
                  ),
                ],
              ),
            )
          else if (_error != null)
            Row(
              children: [
                Expanded(
                  child: Text(
                    _error!,
                    style: const TextStyle(
                      fontSize: 10,
                      color: Color(0xFFF85149),
                    ),
                  ),
                ),
                IconButton(
                  tooltip: '重新解析工作表',
                  onPressed: _loadSheets,
                  icon: const Icon(Icons.refresh, size: 16),
                  visualDensity: VisualDensity.compact,
                ),
              ],
            )
          else if (_sheets.isEmpty)
            Row(
              children: [
                const Expanded(
                  child: Text(
                    '该工作簿中没有工作表。',
                    style: TextStyle(fontSize: 11, color: Colors.white38),
                  ),
                ),
                IconButton(
                  tooltip: '重新解析工作表',
                  onPressed: _loadSheets,
                  icon: const Icon(Icons.refresh, size: 16),
                  visualDensity: VisualDensity.compact,
                ),
              ],
            )
          else
            Row(
              children: [
                Expanded(
                  child: DropdownButtonFormField<String>(
                    key: ValueKey('${_sheets.join('|')}:${param.value}'),
                    initialValue: _sheets.contains(param.value?.toString())
                        ? param.value!.toString()
                        : _sheets.first,
                    isDense: true,
                    dropdownColor: const Color(0xFF1A2028),
                    style: const TextStyle(fontSize: 12, color: Colors.white),
                    decoration: const InputDecoration(
                      isDense: true,
                      border: OutlineInputBorder(),
                    ),
                    items: [
                      for (final sheet in _sheets)
                        DropdownMenuItem<String>(
                          value: sheet,
                          child: Text(sheet),
                        ),
                    ],
                    onChanged: (value) {
                      if (value != null) widget.onChanged(value);
                    },
                  ),
                ),
                IconButton(
                  tooltip: '重新解析工作表',
                  onPressed: _loadSheets,
                  icon: const Icon(Icons.refresh, size: 16),
                  visualDensity: VisualDensity.compact,
                ),
              ],
            ),
        ],
      ),
    );
  }
}
