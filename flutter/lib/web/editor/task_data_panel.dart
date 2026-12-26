import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:excel/excel.dart' as xls;
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import 'api_client.dart';
import 'editor_ui_sync.dart';
import 'file_download.dart';
import 'models.dart';
import 'task_table_editor_dialog.dart';

/// Floating data table browser used inside the workflow editor.
class TaskDataPanel extends StatefulWidget {
  const TaskDataPanel({
    super.key,
    required this.api,
    required this.task,
    required this.onClose,
    required this.uiSync,
  });

  final DataMartenApi api;
  final TaskSummary task;
  final VoidCallback onClose;
  final EditorUiSync uiSync;

  @override
  State<TaskDataPanel> createState() => _TaskDataPanelState();
}

class _TaskDataPanelState extends State<TaskDataPanel> {
  List<TaskTableInfo> _tables = const [];
  TaskTableInfo? _selected;
  TaskTableRecordPage? _page;
  bool _loading = true;
  String? _error;
  int _offset = 0;
  static const _pageSize = 100;
  final Set<int> _selectedRowIds = <int>{};
  final TextEditingController _searchController = TextEditingController();
  String _search = '';
  bool _refreshing = false;
  int _lastDataRevision = -1;

  @override
  void dispose() {
    widget.uiSync.removeListener(_onUiChanged);
    _searchController.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    _lastDataRevision = widget.uiSync.dataRevision;
    widget.uiSync.addListener(_onUiChanged);
    _loadTables();
  }

  void _onUiChanged() {
    final revision = widget.uiSync.dataRevision;
    if (revision == _lastDataRevision) return;
    _lastDataRevision = revision;
    if (_refreshing || _loading) return;
    _refreshing = true;
    unawaited(
      _loadTables(showLoading: false).whenComplete(() {
        _refreshing = false;
      }),
    );
  }

  Future<void> _loadTables({bool showLoading = true}) async {
    if (showLoading) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final tables = await widget.api.listTaskTables(widget.task.id);
      if (!mounted) return;
      final selected = _selected == null
          ? (tables.isEmpty ? null : tables.first)
          : tables.where((item) => item.id == _selected!.id).firstOrNull;
      setState(() {
        _tables = tables;
        _selected = selected;
      });
      if (selected != null) {
        await _loadRecords(selected, showLoading: showLoading);
      }
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted && showLoading) setState(() => _loading = false);
    }
  }

  Future<void> _loadRecords(
    TaskTableInfo table, {
    int? offset,
    bool showLoading = true,
  }) async {
    if (offset != null) _offset = offset;
    setState(() {
      _selected = table;
      if (showLoading) _page = null;
      if (showLoading) {
        _loading = true;
        _error = null;
        _selectedRowIds.clear();
      }
    });
    try {
      final page = await widget.api.getTaskTableRecords(
        widget.task.id,
        table.id,
        limit: _pageSize,
        offset: _offset,
        search: _search.isEmpty ? null : _search,
      );
      if (mounted) {
        setState(() {
          _page = page;
          final updated = TaskTableInfo(
            id: table.id,
            name: table.name,
            count: page.total,
            fields: table.fields,
            cursorRowId: table.cursorRowId,
            cursorPosition: table.cursorPosition,
          );
          _selected = updated;
          _tables = [
            for (final item in _tables) item.id == table.id ? updated : item,
          ];
        });
      }
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted && showLoading) setState(() => _loading = false);
    }
  }

  Future<void> _clear() async {
    final table = _selected;
    if (table == null) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('清空数据'),
        content: Text('确定清空表“${table.displayName}”的全部记录吗？'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('清空'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    try {
      await widget.api.clearTaskTable(widget.task.id, table.id);
      if (mounted) await _loadRecords(table);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  List<String> _keyFields(TaskTableInfo table) => [
    for (final field in table.fields)
      if (field.isPrimaryKey) field.name,
  ];

  Future<void> _addRecord() async {
    final table = _selected;
    if (table == null) return;
    final row = await _recordDialog(table: table);
    if (row == null) return;
    try {
      await widget.api.writeTaskTableRecords(widget.task.id, table.id, [
        row,
      ], keyFields: _keyFields(table));
      if (mounted) await _loadRecords(table);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  Future<void> _editField(
    TaskTableInfo table,
    Map<String, dynamic> row,
    int? rowId,
    TaskTableField field,
  ) async {
    if (rowId == null) return;
    final controller = TextEditingController(text: _cell(row[field.name]));
    final value = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('${field.name} · ${field.valueType}'),
        content: SizedBox(
          width: 420,
          child: TextField(
            controller: controller,
            autofocus: true,
            maxLines: null,
            style: const TextStyle(fontSize: 12),
            decoration: InputDecoration(
              hintText: field.description.isEmpty ? null : field.description,
              border: const OutlineInputBorder(),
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
            onPressed: () => Navigator.pop(context, controller.text),
            child: const Text('保存'),
          ),
        ],
      ),
    );
    controller.dispose();
    if (value == null) return;
    final next = Map<String, dynamic>.from(row);
    next[field.name] = _coerce(value, field.valueType);
    try {
      await widget.api.updateTaskTableRow(
        widget.task.id,
        table.id,
        rowId,
        next,
      );
      if (mounted) await _loadRecords(table, offset: _offset);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  Future<void> _deleteRecord(Map<String, dynamic> row, {int? rowId}) async {
    final table = _selected;
    if (table == null) return;
    final keys = _keyFields(table);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除记录'),
        content: Text(
          keys.isEmpty
              ? '删除这条记录吗？'
              : '按主键删除这条记录吗？\n${keys.map((key) => '$key=${row[key]}').join('，')}',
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
    try {
      if (rowId != null) {
        await widget.api.deleteTaskTableRows(widget.task.id, table.id, [rowId]);
      } else if (keys.isNotEmpty) {
        await widget.api.deleteTaskTableRecords(widget.task.id, table.id, [
          for (final key in keys) {key: row[key]},
        ], keys);
      } else {
        return;
      }
      if (mounted) await _loadRecords(table);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  Future<void> _setCursor(TaskTableInfo table, int rowId) async {
    try {
      final updated = await widget.api.setTaskTableCursor(
        widget.task.id,
        table.id,
        rowId,
      );
      if (!mounted) return;
      setState(() {
        _selected = updated;
        _tables = [
          for (final item in _tables) item.id == table.id ? updated : item,
        ];
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  Future<void> _deleteSelected() async {
    final table = _selected;
    if (table == null || _selectedRowIds.isEmpty) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('批量删除'),
        content: Text('删除已选中的 ${_selectedRowIds.length} 条记录吗？'),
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
      final deleted = await widget.api.deleteTaskTableRows(
        widget.task.id,
        table.id,
        _selectedRowIds.toList(),
      );
      if (!mounted) return;
      final nextOffset =
          _page != null && deleted >= _page!.rows.length && _offset > 0
          ? (_offset - _pageSize).clamp(0, 1 << 30).toInt()
          : _offset;
      await _loadRecords(table, offset: nextOffset);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  Future<Map<String, dynamic>?> _recordDialog({
    required TaskTableInfo table,
    Map<String, dynamic>? initial,
  }) async {
    final controllers = <String, TextEditingController>{
      for (final field in table.fields)
        field.name: TextEditingController(text: _cell(initial?[field.name])),
    };
    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(initial == null ? '新增记录' : '编辑记录'),
        content: SizedBox(
          width: 520,
          height: 420,
          child: ListView(
            children: [
              for (final field in table.fields)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: TextField(
                    controller: controllers[field.name],
                    style: const TextStyle(fontSize: 12),
                    decoration: InputDecoration(
                      labelText:
                          '${field.name} · ${field.valueType}'
                          '${field.isPrimaryKey ? ' · 主键' : ''}',
                      hintText: field.description.isEmpty
                          ? null
                          : field.description,
                      isDense: true,
                      border: const OutlineInputBorder(),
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
          FilledButton(
            onPressed: () {
              Navigator.pop(context, <String, dynamic>{
                for (final field in table.fields)
                  field.name: _coerce(
                    controllers[field.name]!.text,
                    field.valueType,
                  ),
              });
            },
            child: const Text('保存'),
          ),
        ],
      ),
    );
    for (final controller in controllers.values) {
      controller.dispose();
    }
    return result;
  }

  Object? _coerce(String text, String type) {
    if (type == 'integer') return int.tryParse(text) ?? text;
    if (type == 'number') return num.tryParse(text) ?? text;
    if (type == 'boolean') {
      if (text == 'true') return true;
      if (text == 'false') return false;
      return text;
    }
    if (type == 'object' || type == 'array') {
      try {
        return jsonDecode(text);
      } catch (_) {
        return text;
      }
    }
    return text;
  }

  Future<void> _openEditor() async {
    await showDialog<void>(
      context: context,
      builder: (context) => TaskTableEditorDialog(
        api: widget.api,
        task: widget.task,
        initialTableId: _selected?.id,
        onChanged: _loadTables,
      ),
    );
    if (mounted) await _loadTables();
  }

  Future<void> _exportCsv() async {
    final table = _selected;
    if (table == null) return;
    try {
      final page = await widget.api.getTaskTableRecords(
        widget.task.id,
        table.id,
        limit: 1000,
      );
      final buffer = StringBuffer();
      buffer.writeln(
        table.fields.map((field) => _csvCell(field.name)).join(','),
      );
      for (final row in page.rows) {
        buffer.writeln(
          table.fields
              .map((field) => _csvCell(_cell(row[field.name])))
              .join(','),
        );
      }
      downloadTextFile(
        '${_safeName(table.displayName)}.csv',
        buffer.toString(),
        mimeType: 'text/csv',
      );
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  Future<void> _importCsv() async {
    final table = _selected;
    if (table == null) return;
    final picked = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: const ['csv'],
      withData: true,
    );
    final bytes = picked?.files.single.bytes;
    if (bytes == null) return;
    try {
      final text = utf8.decode(bytes);
      final rows = _parseCsv(text);
      if (rows.isEmpty) return;
      await _importRows(table, rows.first, rows.skip(1));
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = 'CSV 解析失败：$error');
    }
  }

  Future<void> _exportExcel() async {
    final table = _selected;
    if (table == null) return;
    try {
      final page = await widget.api.getTaskTableRecords(
        widget.task.id,
        table.id,
        limit: 1000,
      );
      final excel = xls.Excel.createExcel();
      final sheet = excel['数据'];
      for (var column = 0; column < table.fields.length; column++) {
        sheet
            .cell(
              xls.CellIndex.indexByColumnRow(columnIndex: column, rowIndex: 0),
            )
            .value = xls.TextCellValue(
          table.fields[column].name,
        );
      }
      for (var row = 0; row < page.rows.length; row++) {
        for (var column = 0; column < table.fields.length; column++) {
          sheet
              .cell(
                xls.CellIndex.indexByColumnRow(
                  columnIndex: column,
                  rowIndex: row + 1,
                ),
              )
              .value = xls.TextCellValue(
            _cell(page.rows[row][table.fields[column].name]),
          );
        }
      }
      final bytes = excel.encode();
      if (bytes == null) throw const FormatException('Excel 编码失败');
      downloadBytesFile(
        '${_safeName(table.displayName)}.xlsx',
        Uint8List.fromList(bytes),
        mimeType:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = 'Excel 导出失败：$error');
    }
  }

  Future<void> _importExcel() async {
    final table = _selected;
    if (table == null) return;
    final picked = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: const ['xlsx'],
      withData: true,
    );
    final bytes = picked?.files.single.bytes;
    if (bytes == null) return;
    try {
      final excel = xls.Excel.decodeBytes(bytes);
      final sheet = excel.tables.values
          .where((item) => item.maxRows > 0)
          .firstOrNull;
      if (sheet == null) throw const FormatException('工作表为空');
      final rows = sheet.rows;
      if (rows.isEmpty) return;
      final headers = [for (final cell in rows.first) _cellValue(cell?.value)];
      await _importRows(
        table,
        headers,
        rows
            .skip(1)
            .map((row) => [for (final cell in row) _cellValue(cell?.value)]),
      );
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = 'Excel 导入失败：$error');
    }
  }

  Future<void> _importRows(
    TaskTableInfo table,
    List<String> headers,
    Iterable<List<String>> sourceRows,
  ) async {
    final rows = sourceRows
        .where((cells) => cells.any((cell) => cell.trim().isNotEmpty))
        .toList();
    if (rows.isEmpty) return;
    final mapping = await _showImportMapping(table, headers, rows);
    if (mapping == null) return;
    final records = <Map<String, dynamic>>[];
    for (final cells in rows) {
      final record = <String, dynamic>{};
      for (final field in table.fields) {
        final header = mapping[field.name];
        if (header == null) continue;
        final index = headers.indexOf(header);
        if (index < 0 || index >= cells.length) continue;
        record[field.name] = _coerce(cells[index], field.valueType);
      }
      if (record.isNotEmpty) records.add(record);
    }
    if (records.isEmpty) return;
    await widget.api.writeTaskTableRecords(
      widget.task.id,
      table.id,
      records,
      keyFields: _keyFields(table),
    );
    if (mounted) {
      await _loadRecords(table);
      setState(() => _error = null);
    }
  }

  Future<Map<String, String>?> _showImportMapping(
    TaskTableInfo table,
    List<String> headers,
    List<List<String>> rows,
  ) async {
    final uniqueHeaders = <String>{
      for (final header in headers)
        if (header.trim().isNotEmpty) header,
    }.toList();
    final mapping = <String, String>{
      for (final field in table.fields)
        if (uniqueHeaders.contains(field.name)) field.name: field.name,
    };
    final keys = _keyFields(table);
    var existing = <String>{};
    var compared = 0;
    if (keys.isNotEmpty) {
      try {
        final page = await widget.api.getTaskTableRecords(
          widget.task.id,
          table.id,
          limit: 1000,
        );
        compared = page.total;
        existing = {for (final row in page.rows) _keySignature(row, keys)};
      } catch (_) {
        // Preview is best effort.
      }
    }
    if (!mounted) return null;
    return showDialog<Map<String, String>>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) {
          var updates = 0;
          for (final cells in rows) {
            final record = <String, dynamic>{};
            for (final field in table.fields) {
              final header = mapping[field.name];
              if (header == null) continue;
              final index = headers.indexOf(header);
              if (index >= 0 && index < cells.length) {
                record[field.name] = cells[index];
              }
            }
            if (keys.isNotEmpty &&
                existing.contains(_keySignature(record, keys))) {
              updates++;
            }
          }
          return AlertDialog(
            title: const Text('导入字段映射'),
            content: SizedBox(
              width: 620,
              height: 460,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    keys.isEmpty
                        ? '共 ${rows.length} 行；该表没有主键，导入将追加记录。'
                        : '共 ${rows.length} 行；预计新增 ${rows.length - updates}，更新 $updates。'
                              '${compared > 1000 ? '（仅对比前 1000 行）' : ''}',
                    style: const TextStyle(fontSize: 11, color: Colors.white54),
                  ),
                  const SizedBox(height: 8),
                  Expanded(
                    child: ListView(
                      children: [
                        for (final field in table.fields)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 8),
                            child: Row(
                              children: [
                                SizedBox(
                                  width: 220,
                                  child: Text(
                                    '${field.name} · ${field.valueType}',
                                    style: const TextStyle(
                                      fontSize: 12,
                                      fontFamily: 'monospace',
                                    ),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: DropdownButtonFormField<String>(
                                    initialValue:
                                        mapping[field.name] ?? '__ignore__',
                                    isDense: true,
                                    decoration: const InputDecoration(
                                      isDense: true,
                                      contentPadding: EdgeInsets.symmetric(
                                        horizontal: 8,
                                        vertical: 8,
                                      ),
                                      border: OutlineInputBorder(),
                                    ),
                                    style: const TextStyle(
                                      fontSize: 12,
                                      color: Colors.white,
                                    ),
                                    dropdownColor: const Color(0xFF1A2028),
                                    items: [
                                      const DropdownMenuItem<String>(
                                        value: '__ignore__',
                                        child: Text(
                                          '忽略',
                                          style: TextStyle(color: Colors.white),
                                        ),
                                      ),
                                      for (final header in uniqueHeaders)
                                        DropdownMenuItem<String>(
                                          value: header,
                                          child: Text(
                                            header,
                                            style: const TextStyle(
                                              color: Colors.white,
                                            ),
                                          ),
                                        ),
                                    ],
                                    onChanged: (value) {
                                      setDialogState(() {
                                        if (value == null ||
                                            value == '__ignore__') {
                                          mapping.remove(field.name);
                                        } else {
                                          mapping[field.name] = value;
                                        }
                                      });
                                    },
                                  ),
                                ),
                              ],
                            ),
                          ),
                      ],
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
              FilledButton(
                onPressed: () => Navigator.pop(context, Map.of(mapping)),
                child: const Text('导入'),
              ),
            ],
          );
        },
      ),
    );
  }

  String _keySignature(Map<String, dynamic> row, List<String> keys) {
    return jsonEncode([for (final key in keys) row[key]]);
  }

  String _cellValue(xls.CellValue? value) {
    if (value == null) return '';
    if (value is xls.TextCellValue) return value.value.text ?? '';
    if (value is xls.IntCellValue) return '${value.value}';
    if (value is xls.DoubleCellValue) return '${value.value}';
    if (value is xls.BoolCellValue) return '${value.value}';
    return value.toString();
  }

  Future<void> _exportSchema() async {
    final table = _selected;
    if (table == null) return;
    final document = {
      'version': 1,
      'name': table.displayName,
      'fields': table.fields.map((field) => field.toJson()).toList(),
    };
    downloadTextFile(
      '${_safeName(table.displayName)}.table.json',
      const JsonEncoder.withIndent('  ').convert(document),
    );
  }

  Future<void> _importSchema() async {
    final picked = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: const ['json'],
      withData: true,
    );
    final bytes = picked?.files.single.bytes;
    if (bytes == null) return;
    try {
      final decoded = jsonDecode(utf8.decode(bytes));
      if (decoded is! Map) throw const FormatException('JSON 根节点必须是对象');
      final fields = (decoded['fields'] as List? ?? const [])
          .whereType<Map>()
          .map(
            (item) => TaskTableField.fromJson(Map<String, dynamic>.from(item)),
          )
          .toList();
      if (fields.isEmpty) throw const FormatException('缺少 fields');
      final name = (decoded['name'] as String?)?.trim().isNotEmpty == true
          ? decoded['name'] as String
          : (decoded['id'] as String?)?.trim().isNotEmpty == true
          ? decoded['id'] as String
          : _safeName(picked!.files.single.name).replaceAll('.table', '');
      final existing = _tables
          .where((item) => item.displayName == name)
          .firstOrNull;
      if (existing == null) {
        await widget.api.createTaskTable(widget.task.id, name, fields);
      } else {
        await widget.api.updateTaskTableFields(
          widget.task.id,
          existing.id,
          fields,
        );
      }
      if (mounted) {
        await _loadTables();
        setState(() => _error = null);
      }
    } catch (error) {
      if (mounted) setState(() => _error = '表结构导入失败：$error');
    }
  }

  String _csvCell(String value) {
    if (value.contains(',') || value.contains('"') || value.contains('\n')) {
      return '"${value.replaceAll('"', '""')}"';
    }
    return value;
  }

  List<List<String>> _parseCsv(String input) {
    final rows = <List<String>>[];
    var row = <String>[];
    final cell = StringBuffer();
    var quoted = false;
    for (var i = 0; i < input.length; i++) {
      final char = input[i];
      if (quoted) {
        if (char == '"') {
          if (i + 1 < input.length && input[i + 1] == '"') {
            cell.write('"');
            i++;
          } else {
            quoted = false;
          }
        } else {
          cell.write(char);
        }
      } else if (char == '"') {
        quoted = true;
      } else if (char == ',') {
        row.add(cell.toString());
        cell.clear();
      } else if (char == '\n') {
        row.add(cell.toString());
        cell.clear();
        rows.add(row);
        row = <String>[];
      } else if (char != '\r') {
        cell.write(char);
      }
    }
    if (cell.isNotEmpty || row.isNotEmpty) {
      row.add(cell.toString());
      rows.add(row);
    }
    return rows;
  }

  String _safeName(String value) {
    final safe = value
        .replaceAll(RegExp(r'[^\w一-龥-]+'), '-')
        .replaceAll(RegExp('-+'), '-');
    return safe.isEmpty ? 'table' : safe;
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _header(),
        const Divider(height: 1),
        Expanded(child: _body()),
      ],
    );
  }

  Widget _header() {
    return Container(
      height: 44,
      padding: const EdgeInsets.only(left: 12, right: 4),
      color: const Color(0xFF151B23),
      child: Row(
        children: [
          const Icon(Icons.table_chart_outlined, size: 17),
          const SizedBox(width: 8),
          Expanded(
            child: DropdownButtonHideUnderline(
              child: DropdownButton<String>(
                value: _selected?.id,
                isExpanded: true,
                dropdownColor: const Color(0xFF1A2028),
                style: const TextStyle(fontSize: 12, color: Colors.white),
                hint: const Text('选择数据表'),
                items: [
                  for (final table in _tables)
                    DropdownMenuItem(
                      value: table.id,
                      child: Text(
                        '${table.displayName} · ${table.count} 行',
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
                onChanged: (value) {
                  final table = _tables
                      .where((item) => item.id == value)
                      .firstOrNull;
                  if (table != null && table.id != _selected?.id) {
                    _loadRecords(table, offset: 0);
                  }
                },
              ),
            ),
          ),
          IconButton(
            tooltip: '新增记录',
            onPressed: _selected == null || _loading ? null : _addRecord,
            icon: const Icon(Icons.add, size: 18),
          ),
          PopupMenuButton<String>(
            tooltip: '更多操作',
            enabled: !_loading,
            onSelected: (value) {
              switch (value) {
                case 'manage':
                  _openEditor();
                case 'deleteSelected':
                  _deleteSelected();
                case 'clear':
                  _clear();
                case 'exportCsv':
                  _exportCsv();
                case 'importCsv':
                  _importCsv();
                case 'exportExcel':
                  _exportExcel();
                case 'importExcel':
                  _importExcel();
                case 'exportSchema':
                  _exportSchema();
                case 'importSchema':
                  _importSchema();
              }
            },
            itemBuilder: (context) => [
              PopupMenuItem(
                value: 'manage',
                enabled: !_loading,
                child: const Text('管理数据表'),
              ),
              PopupMenuDivider(),
              PopupMenuItem(
                value: 'deleteSelected',
                enabled: _selectedRowIds.isNotEmpty && !_loading,
                child: Text('删除已选 (${_selectedRowIds.length})'),
              ),
              PopupMenuItem(
                value: 'clear',
                enabled: _selected != null && !_loading,
                child: const Text('清空数据'),
              ),
              const PopupMenuDivider(),
              PopupMenuItem(
                value: 'exportCsv',
                enabled: _selected != null,
                child: const Text('导出 CSV'),
              ),
              PopupMenuItem(
                value: 'importCsv',
                enabled: _selected != null,
                child: const Text('导入 CSV'),
              ),
              PopupMenuItem(
                value: 'exportExcel',
                enabled: _selected != null,
                child: const Text('导出 Excel'),
              ),
              PopupMenuItem(
                value: 'importExcel',
                enabled: _selected != null,
                child: const Text('导入 Excel'),
              ),
              const PopupMenuDivider(),
              PopupMenuItem(
                value: 'exportSchema',
                enabled: _selected != null,
                child: const Text('导出表结构 JSON'),
              ),
              const PopupMenuItem(
                value: 'importSchema',
                child: Text('导入表结构 JSON'),
              ),
            ],
            icon: const Icon(Icons.more_horiz, size: 18),
          ),
          IconButton(
            tooltip: '刷新',
            onPressed: _loading ? null : _loadTables,
            icon: const Icon(Icons.refresh, size: 17),
          ),
          IconButton(
            tooltip: '关闭',
            onPressed: widget.onClose,
            icon: const Icon(Icons.close, size: 17),
          ),
        ],
      ),
    );
  }

  Widget _body() {
    if (_loading) {
      return const Center(child: CircularProgressIndicator(strokeWidth: 2));
    }
    if (_error != null) {
      return Center(
        child: Text(
          _error!,
          style: const TextStyle(fontSize: 11, color: Color(0xFFF85149)),
        ),
      );
    }
    final table = _selected;
    final page = _page;
    if (table == null) {
      return const Center(
        child: Text(
          '当前任务还没有数据表',
          style: TextStyle(fontSize: 12, color: Colors.white38),
        ),
      );
    }
    if (page == null || page.rows.isEmpty) {
      return const Center(
        child: Text(
          '这张表还没有记录',
          style: TextStyle(fontSize: 12, color: Colors.white38),
        ),
      );
    }
    final keys = _keyFields(table);
    final canOperate = keys.isNotEmpty || page.rowIds.isNotEmpty;
    final first = page.rows.isEmpty ? 0 : _offset + 1;
    final last = _offset + page.rows.length;
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 4, 8, 0),
          child: Row(
            children: [
              Text(
                '共 ${page.total} 行 · $first-$last',
                style: const TextStyle(fontSize: 11, color: Colors.white54),
              ),
              if (_selectedRowIds.isNotEmpty) ...[
                const SizedBox(width: 12),
                Text(
                  '已选 ${_selectedRowIds.length}',
                  style: const TextStyle(
                    fontSize: 11,
                    color: Color(0xFF3FB950),
                  ),
                ),
              ],
              const Spacer(),
              SizedBox(
                width: 180,
                child: TextField(
                  controller: _searchController,
                  style: const TextStyle(fontSize: 11),
                  decoration: InputDecoration(
                    isDense: true,
                    hintText: '搜索记录',
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 6,
                    ),
                    prefixIcon: const Icon(Icons.search, size: 14),
                    suffixIcon: _search.isEmpty
                        ? null
                        : IconButton(
                            tooltip: '清空搜索',
                            onPressed: () {
                              _searchController.clear();
                              setState(() => _search = '');
                              _loadRecords(table, offset: 0);
                            },
                            icon: const Icon(Icons.close, size: 14),
                          ),
                    border: const OutlineInputBorder(),
                  ),
                  onSubmitted: (value) {
                    setState(() => _search = value.trim());
                    _loadRecords(table, offset: 0);
                  },
                ),
              ),
              const SizedBox(width: 4),
              IconButton(
                tooltip: '上一页',
                onPressed: _offset > 0
                    ? () => _loadRecords(table, offset: _offset - _pageSize)
                    : null,
                icon: const Icon(Icons.chevron_left, size: 18),
              ),
              IconButton(
                tooltip: '下一页',
                onPressed: _offset + _pageSize < page.total
                    ? () => _loadRecords(table, offset: _offset + _pageSize)
                    : null,
                icon: const Icon(Icons.chevron_right, size: 18),
              ),
            ],
          ),
        ),
        Expanded(child: _buildDataTable(table, page, canOperate)),
        _buildCursorBar(table, page),
      ],
    );
  }

  Widget _buildCursorBar(TaskTableInfo table, TaskTableRecordPage page) {
    final position = table.cursorPosition;
    final total = page.total;
    return Container(
      height: 30,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: const BoxDecoration(
        color: Color(0xFF11161E),
        border: Border(top: BorderSide(color: Color(0xFF26303B))),
      ),
      child: Row(
        children: [
          const Icon(Icons.my_location, size: 13, color: Color(0xFF79B8FF)),
          const SizedBox(width: 6),
          Text(
            position > 0 ? '游标 $position / $total' : '游标未设置',
            style: TextStyle(
              fontSize: 11,
              color: position > 0 ? const Color(0xFF9DB7D9) : Colors.white38,
            ),
          ),
          if (position > 0) ...[
            const SizedBox(width: 10),
            Text(
              table.cursorRowId == null ? '' : '行 ID ${table.cursorRowId}',
              style: const TextStyle(fontSize: 10, color: Colors.white38),
            ),
          ],
          const Spacer(),
          Text(
            '共 $total 行',
            style: const TextStyle(fontSize: 10, color: Colors.white38),
          ),
        ],
      ),
    );
  }

  Widget _buildDataTable(
    TaskTableInfo table,
    TaskTableRecordPage page,
    bool canOperate,
  ) {
    return ListView.builder(
      padding: const EdgeInsets.fromLTRB(8, 4, 8, 8),
      itemCount: page.rows.length,
      itemBuilder: (context, index) {
        final row = page.rows[index];
        final rowId = index < page.rowIds.length ? page.rowIds[index] : null;
        final selected = rowId != null && _selectedRowIds.contains(rowId);
        final isCursor = rowId != null && table.cursorRowId == rowId;
        final fields = [
          for (final field in table.fields)
            if (row.containsKey(field.name)) field,
        ];
        return Container(
          margin: const EdgeInsets.only(bottom: 6),
          decoration: BoxDecoration(
            color: selected
                ? const Color(0xFF1E3A2B)
                : isCursor
                ? const Color(0xFF17291F)
                : const Color(0xFF121A22),
            borderRadius: BorderRadius.circular(6),
            border: Border.all(
              color: selected || isCursor
                  ? const Color(0xFF3FB950)
                  : const Color(0xFF2A3541),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                height: 38,
                padding: const EdgeInsets.only(left: 10, right: 8),
                decoration: const BoxDecoration(
                  border: Border(bottom: BorderSide(color: Color(0xFF2A3541))),
                ),
                child: Row(
                  children: [
                    Text(
                      '【${_offset + index}】',
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: Colors.white,
                      ),
                    ),
                    if (rowId != null) ...[
                      const SizedBox(width: 4),
                      SizedBox(
                        width: 28,
                        height: 28,
                        child: Checkbox(
                          value: selected,
                          visualDensity: VisualDensity.compact,
                          onChanged: (value) {
                            setState(() {
                              if (value == true) {
                                _selectedRowIds.add(rowId);
                              } else {
                                _selectedRowIds.remove(rowId);
                              }
                            });
                          },
                        ),
                      ),
                    ],
                    if (rowId != null) ...[
                      const SizedBox(width: 6),
                      IconButton(
                        tooltip: '将游标指向该记录',
                        visualDensity: VisualDensity.compact,
                        padding: EdgeInsets.zero,
                        constraints: const BoxConstraints(
                          minWidth: 28,
                          minHeight: 28,
                        ),
                        onPressed: () => _setCursor(table, rowId),
                        icon: Icon(
                          Icons.my_location,
                          size: 15,
                          color: isCursor
                              ? const Color(0xFF3FB950)
                              : Colors.white38,
                        ),
                      ),
                    ],
                    if (isCursor)
                      const Padding(
                        padding: EdgeInsets.only(left: 2),
                        child: Icon(
                          Icons.lightbulb,
                          size: 14,
                          color: Color(0xFF3FB950),
                        ),
                      ),
                    const Spacer(),
                    if (canOperate) ...[
                      const SizedBox(width: 8),
                      IconButton(
                        tooltip: '删除',
                        visualDensity: VisualDensity.compact,
                        padding: EdgeInsets.zero,
                        constraints: const BoxConstraints(
                          minWidth: 28,
                          minHeight: 28,
                        ),
                        onPressed: () => _deleteRecord(row, rowId: rowId),
                        icon: const Icon(Icons.delete_outline, size: 15),
                      ),
                    ],
                  ],
                ),
              ),
              if (fields.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(10),
                  child: Text(
                    '（空记录）',
                    style: TextStyle(fontSize: 11, color: Colors.white38),
                  ),
                ),
              for (final field in fields)
                InkWell(
                  onTap: rowId == null
                      ? null
                      : () => _editField(table, row, rowId, field),
                  hoverColor: const Color(0x14FFFFFF),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 5,
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SizedBox(
                          width: 160,
                          child: Text(
                            '【${field.name}】',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 11,
                              color: Color(0xFF58A6FF),
                            ),
                          ),
                        ),
                        Expanded(
                          child: Text(
                            _cell(row[field.name]),
                            style: const TextStyle(
                              fontSize: 11,
                              color: Colors.white70,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }

  String _cell(Object? value) {
    if (value == null) return '';
    if (value is String) return value;
    return value.toString();
  }
}
