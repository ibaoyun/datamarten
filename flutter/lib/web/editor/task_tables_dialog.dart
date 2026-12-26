import 'dart:convert';

import 'package:flutter/material.dart';

import 'api_client.dart';
import 'csv_export_settings.dart';
import 'file_download.dart';
import 'models.dart';

/// Read-only task dataset table browser.
class TaskTablesDialog extends StatefulWidget {
  const TaskTablesDialog({super.key, required this.api, required this.task});

  final DataMartenApi api;
  final TaskSummary task;

  @override
  State<TaskTablesDialog> createState() => _TaskTablesDialogState();
}

class _TaskTablesDialogState extends State<TaskTablesDialog> {
  List<TaskTableInfo> _tables = const [];
  TaskTableInfo? _selected;
  TaskTableRecordPage? _page;
  bool _loading = true;
  bool _clearing = false;
  bool _exporting = false;
  final ScrollController _horizontalScrollController = ScrollController();
  final ScrollController _verticalScrollController = ScrollController();
  bool _cancelExport = false;
  int _exportDone = 0;
  int _exportTotal = 0;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadTables();
  }

  @override
  void dispose() {
    _horizontalScrollController.dispose();
    _verticalScrollController.dispose();
    super.dispose();
  }

  Future<void> _loadTables() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final tables = await widget.api.listTaskTables(widget.task.id);
      if (!mounted) return;
      setState(() {
        _tables = tables;
        _selected = tables.isEmpty ? null : tables.first;
      });
      if (_selected != null) await _loadRecords(_selected!);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadRecords(TaskTableInfo table) async {
    setState(() {
      _selected = table;
      _page = null;
      _loading = true;
      _error = null;
    });
    try {
      final page = await widget.api.getTaskTableRecords(
        widget.task.id,
        table.id,
      );
      if (!mounted) return;
      setState(() => _page = page);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
    if (mounted) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (_horizontalScrollController.hasClients) {
          _horizontalScrollController.jumpTo(0);
        }
        if (_verticalScrollController.hasClients) {
          _verticalScrollController.jumpTo(0);
        }
      });
    }
  }

  Future<void> _clearData() async {
    final selected = _selected;
    if (selected == null || _clearing || _exporting) return;
    final totalRows = _tables.fold<int>(
      0,
      (total, table) => total + table.count,
    );
    final choice = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('清空数据'),
        content: Text(
          '清空后记录不可恢复，数据表结构会保留。\n\n'
          '当前表「${selected.displayName}」：${selected.count} 行\n'
          '全部数据表：${_tables.length} 张，共 $totalRows 行',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: selected.count <= 0
                ? null
                : () => Navigator.pop(context, 'table'),
            child: const Text('清空当前表'),
          ),
          FilledButton(
            onPressed: totalRows <= 0
                ? null
                : () => Navigator.pop(context, 'all'),
            child: const Text('清空全部数据'),
          ),
        ],
      ),
    );
    if (choice == null || !mounted) return;
    setState(() {
      _clearing = true;
      _error = null;
    });
    try {
      final targets = choice == 'all' ? _tables : <TaskTableInfo>[selected];
      for (final table in targets) {
        if (table.count == 0) continue;
        await widget.api.clearTaskTable(widget.task.id, table.id);
      }
      if (!mounted) return;
      setState(() => _clearing = false);
      await _loadTables();
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _clearing = false;
          _error = error.message;
        });
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _clearing = false;
          _error = error.toString();
        });
      }
    }
  }

  Future<({List<String> fields, bool includeExtra})?> _showExportOptions(
    TaskTableInfo table,
  ) async {
    final fieldNames = table.fields.map((field) => field.name).toList();
    final saved = loadCsvExportSettings(widget.task.id, table.id);
    final savedOrder = saved == null
        ? const <String>[]
        : saved.fields.where(fieldNames.contains).toList();
    final fieldOrder = <String>[
      ...savedOrder,
      for (final name in fieldNames)
        if (!savedOrder.contains(name)) name,
    ];
    final selectedFields = saved == null
        ? fieldNames.toSet()
        : saved.fields.where(fieldNames.contains).toSet();
    var includeExtra = saved?.includeExtra ?? true;
    return showDialog<({List<String> fields, bool includeExtra})>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) {
          final allSelected =
              table.fields.isNotEmpty &&
              selectedFields.length == table.fields.length;
          final typeGroups = <String, List<TaskTableField>>{};
          for (final field in table.fields) {
            final key = field.valueType.isEmpty ? '其他' : field.valueType;
            (typeGroups[key] ??= <TaskTableField>[]).add(field);
          }
          return AlertDialog(
            title: Text('导出 CSV · ${table.displayName}'),
            content: SizedBox(
              width: 480,
              height: 440,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Text(
                        '${selectedFields.length} / ${table.fields.length} 个字段',
                        style: const TextStyle(fontSize: 10),
                      ),
                      const Spacer(),
                      TextButton(
                        onPressed: () => setDialogState(() {
                          if (allSelected) {
                            selectedFields.clear();
                          } else {
                            selectedFields
                              ..clear()
                              ..addAll(table.fields.map((field) => field.name));
                          }
                        }),
                        child: Text(
                          allSelected ? '取消全选' : '全选',
                          style: const TextStyle(fontSize: 10),
                        ),
                      ),
                    ],
                  ),
                  SizedBox(
                    height: 34,
                    child: SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        children: [
                          PopupMenuButton<String>(
                            tooltip: '仅选某个分组',
                            onSelected: (type) => setDialogState(() {
                              selectedFields
                                ..clear()
                                ..addAll(
                                  typeGroups[type]!.map((field) => field.name),
                                );
                            }),
                            itemBuilder: (context) => [
                              for (final entry in typeGroups.entries)
                                PopupMenuItem(
                                  value: entry.key,
                                  child: Text(
                                    '仅选 ${entry.key}'
                                    '（${entry.value.length}）',
                                    style: const TextStyle(fontSize: 11),
                                  ),
                                ),
                            ],
                            child: const Padding(
                              padding: EdgeInsets.only(
                                right: 8,
                                top: 6,
                                bottom: 6,
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(Icons.filter_alt_outlined, size: 14),
                                  SizedBox(width: 3),
                                  Text('仅选分组', style: TextStyle(fontSize: 9)),
                                ],
                              ),
                            ),
                          ),
                          PopupMenuButton<String>(
                            tooltip: '排除某个分组',
                            onSelected: (type) => setDialogState(() {
                              for (final field in typeGroups[type]!) {
                                selectedFields.remove(field.name);
                              }
                            }),
                            itemBuilder: (context) => [
                              for (final entry in typeGroups.entries)
                                PopupMenuItem(
                                  value: entry.key,
                                  child: Text(
                                    '排除 ${entry.key}'
                                    '（${entry.value.length}）',
                                    style: const TextStyle(fontSize: 11),
                                  ),
                                ),
                            ],
                            child: const Padding(
                              padding: EdgeInsets.only(
                                right: 8,
                                top: 6,
                                bottom: 6,
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(Icons.remove_circle_outline, size: 14),
                                  SizedBox(width: 3),
                                  Text('排除分组', style: TextStyle(fontSize: 9)),
                                ],
                              ),
                            ),
                          ),
                          PopupMenuButton<String>(
                            tooltip: '仅排除某个分组',
                            onSelected: (type) => setDialogState(() {
                              final excluded = typeGroups[type]!
                                  .map((field) => field.name)
                                  .toSet();
                              selectedFields
                                ..clear()
                                ..addAll([
                                  for (final field in table.fields)
                                    if (!excluded.contains(field.name))
                                      field.name,
                                ]);
                            }),
                            itemBuilder: (context) => [
                              for (final entry in typeGroups.entries)
                                PopupMenuItem(
                                  value: entry.key,
                                  child: Text(
                                    '仅排除 ${entry.key}'
                                    '（${entry.value.length}）',
                                    style: const TextStyle(fontSize: 11),
                                  ),
                                ),
                            ],
                            child: const Padding(
                              padding: EdgeInsets.only(
                                right: 8,
                                top: 6,
                                bottom: 6,
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(Icons.filter_alt_off, size: 14),
                                  SizedBox(width: 3),
                                  Text('仅排除分组', style: TextStyle(fontSize: 9)),
                                ],
                              ),
                            ),
                          ),
                          for (final entry in typeGroups.entries)
                            Builder(
                              builder: (context) {
                                final groupSelected = entry.value
                                    .where(
                                      (field) =>
                                          selectedFields.contains(field.name),
                                    )
                                    .length;
                                final allGroupSelected =
                                    groupSelected == entry.value.length;
                                return Padding(
                                  padding: const EdgeInsets.only(right: 6),
                                  child: FilterChip(
                                    label: Text(
                                      '${entry.key} '
                                      '$groupSelected/${entry.value.length}',
                                      style: const TextStyle(fontSize: 9),
                                    ),
                                    selected: allGroupSelected,
                                    visualDensity: VisualDensity.compact,
                                    onSelected: (_) => setDialogState(() {
                                      if (allGroupSelected) {
                                        for (final field in entry.value) {
                                          selectedFields.remove(field.name);
                                        }
                                      } else {
                                        for (final field in entry.value) {
                                          selectedFields.add(field.name);
                                        }
                                      }
                                    }),
                                  ),
                                );
                              },
                            ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 4),
                  Expanded(
                    child: ReorderableListView.builder(
                      buildDefaultDragHandles: false,
                      itemCount: fieldOrder.length,
                      onReorderItem: (oldIndex, newIndex) {
                        setDialogState(() {
                          final name = fieldOrder.removeAt(oldIndex);
                          fieldOrder.insert(newIndex, name);
                        });
                      },
                      itemBuilder: (context, index) {
                        final name = fieldOrder[index];
                        final field = table.fields.firstWhere(
                          (item) => item.name == name,
                        );
                        return CheckboxListTile(
                          key: ValueKey(name),
                          dense: true,
                          value: selectedFields.contains(name),
                          onChanged: (value) => setDialogState(() {
                            if (value == true) {
                              selectedFields.add(name);
                            } else {
                              selectedFields.remove(name);
                            }
                          }),
                          title: Text(
                            name,
                            style: const TextStyle(fontSize: 11),
                          ),
                          subtitle: Text(
                            field.isPrimaryKey
                                ? '${field.valueType} · 主键'
                                : field.valueType,
                            style: const TextStyle(fontSize: 9),
                          ),
                          controlAffinity: ListTileControlAffinity.leading,
                          secondary: ReorderableDragStartListener(
                            index: index,
                            child: const Padding(
                              padding: EdgeInsets.symmetric(horizontal: 4),
                              child: Icon(Icons.drag_handle, size: 16),
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                  CheckboxListTile(
                    dense: true,
                    value: includeExtra,
                    onChanged: (value) =>
                        setDialogState(() => includeExtra = value == true),
                    title: const Text(
                      '包含记录中的额外字段',
                      style: TextStyle(fontSize: 11),
                    ),
                    controlAffinity: ListTileControlAffinity.leading,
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
                onPressed: selectedFields.isEmpty && !includeExtra
                    ? null
                    : () {
                        final fields = [
                          for (final name in fieldOrder)
                            if (selectedFields.contains(name)) name,
                        ];
                        saveCsvExportSettings(
                          widget.task.id,
                          table.id,
                          CsvExportSettings(
                            fields: fields,
                            includeExtra: includeExtra,
                          ),
                        );
                        Navigator.pop(context, (
                          fields: fields,
                          includeExtra: includeExtra,
                        ));
                      },
                child: const Text('开始导出'),
              ),
            ],
          );
        },
      ),
    );
  }

  Future<void> _exportCsv({
    required List<String> fields,
    required bool includeExtra,
  }) async {
    final table = _selected;
    if (table == null || _exporting) return;
    setState(() {
      _exporting = true;
      _cancelExport = false;
      _exportDone = 0;
      _exportTotal = table.count;
    });
    try {
      final rows = <Map<String, dynamic>>[];
      var offset = 0;
      while (offset < table.count) {
        if (_cancelExport) break;
        final page = await widget.api.getTaskTableRecords(
          widget.task.id,
          table.id,
          limit: 1000,
          offset: offset,
        );
        if (_cancelExport) break;
        if (page.rows.isEmpty) break;
        rows.addAll(page.rows);
        offset += page.rows.length;
        if (mounted) setState(() => _exportDone = rows.length);
      }
      if (_cancelExport) {
        if (mounted) {
          ScaffoldMessenger.of(context)
            ..hideCurrentSnackBar()
            ..showSnackBar(const SnackBar(content: Text('已取消导出，未生成文件')));
        }
        return;
      }
      final headers = <String>[...fields];
      if (includeExtra) {
        for (final row in rows) {
          for (final key in row.keys) {
            if (!headers.contains(key)) headers.add(key);
          }
        }
      }
      final buffer = StringBuffer()..writeln(headers.map(_csvCell).join(','));
      for (final row in rows) {
        buffer.writeln(
          headers.map((header) => _csvCell(row[header])).join(','),
        );
      }
      final safeTask = widget.task.name
          .replaceAll(RegExp(r'[^\w一-龥-]+'), '-')
          .replaceAll(RegExp('-+'), '-');
      final safeTable = table.id
          .replaceAll(RegExp(r'[^\w一-龥-]+'), '-')
          .replaceAll(RegExp('-+'), '-');
      downloadTextFile(
        '${safeTask.isEmpty ? 'task' : safeTask}.'
            '${safeTable.isEmpty ? 'table' : safeTable}.csv',
        // UTF-8 BOM keeps Excel from garbling Chinese headers.
        '﻿${buffer.toString()}',
        mimeType: 'text/csv',
      );
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text('导出 CSV 失败：$error')));
      }
    } finally {
      if (mounted) {
        setState(() {
          _exporting = false;
          _cancelExport = false;
          _exportDone = 0;
          _exportTotal = 0;
        });
      }
    }
  }

  static String _csvCell(Object? value) {
    final text = switch (value) {
      null => '',
      String() => value,
      num() || bool() => '$value',
      _ => jsonEncode(value),
    };
    return '"${text.replaceAll('"', '""')}"';
  }

  @override
  Widget build(BuildContext context) {
    final selected = _selected;
    return AlertDialog(
      title: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('数据表管理 · ${widget.task.name}'),
          if (_exporting) ...[
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: Text(
                    _cancelExport
                        ? '正在取消导出…'
                        : '正在导出 CSV $_exportDone / $_exportTotal 行',
                    style: const TextStyle(fontSize: 10, color: Colors.white54),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 4),
            LinearProgressIndicator(
              value: _exportTotal > 0
                  ? (_exportDone / _exportTotal).clamp(0.0, 1.0)
                  : null,
              minHeight: 3,
            ),
          ],
        ],
      ),
      content: SizedBox(
        width: 980,
        height: 560,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              width: 240,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
                    child: Text(
                      '${_tables.length} 张表',
                      style: const TextStyle(
                        fontSize: 11,
                        color: Colors.white38,
                      ),
                    ),
                  ),
                  Expanded(
                    child: _tables.isEmpty
                        ? const Center(
                            child: Text(
                              '还没有数据表',
                              style: TextStyle(color: Colors.white54),
                            ),
                          )
                        : ListView(
                            children: [
                              for (final table in _tables)
                                ListTile(
                                  dense: true,
                                  selected: table.id == selected?.id,
                                  leading: const Icon(
                                    Icons.table_chart_outlined,
                                    size: 18,
                                  ),
                                  title: Text(
                                    table.displayName,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontSize: 12),
                                  ),
                                  subtitle: Text(
                                    '${table.count} 行 · ${table.fields.length} 字段',
                                    style: const TextStyle(fontSize: 10),
                                  ),
                                  onTap: _exporting
                                      ? null
                                      : () => _loadRecords(table),
                                ),
                            ],
                          ),
                  ),
                ],
              ),
            ),
            const VerticalDivider(width: 1),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.only(left: 12),
                child: _buildRecords(selected),
              ),
            ),
          ],
        ),
      ),
      actions: [
        if (_exporting)
          TextButton(
            onPressed: _cancelExport
                ? null
                : () => setState(() => _cancelExport = true),
            child: Text(_cancelExport ? '正在取消…' : '取消导出'),
          )
        else ...[
          TextButton.icon(
            onPressed: selected == null || _loading || _clearing
                ? null
                : _clearData,
            style: TextButton.styleFrom(
              foregroundColor: const Color(0xFFF85149),
            ),
            icon: const Icon(Icons.delete_sweep_outlined, size: 16),
            label: Text(_clearing ? '清空中…' : '清空数据'),
          ),
          TextButton.icon(
            onPressed: selected == null
                ? null
                : () async {
                    final options = await _showExportOptions(selected);
                    if (options == null || !mounted) return;
                    await _exportCsv(
                      fields: options.fields,
                      includeExtra: options.includeExtra,
                    );
                  },
            icon: const Icon(Icons.download, size: 16),
            label: const Text('导出 CSV'),
          ),
        ],
        TextButton(
          onPressed: _loading || _exporting || _clearing ? null : _loadTables,
          child: const Text('刷新'),
        ),
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    );
  }

  Widget _buildRecords(TaskTableInfo? table) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) {
      return Center(
        child: Text(_error!, style: const TextStyle(color: Colors.redAccent)),
      );
    }
    if (table == null) return const SizedBox.shrink();
    final page = _page;
    if (page == null) return const SizedBox.shrink();
    if (page.rows.isEmpty) {
      return const Center(
        child: Text('该表还没有记录', style: TextStyle(color: Colors.white54)),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                table.id,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            Text(
              '${page.total} 行 · 显示 ${page.count}',
              style: const TextStyle(fontSize: 11, color: Colors.white54),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Expanded(
          child: Card(
            clipBehavior: Clip.antiAlias,
            child: Scrollbar(
              controller: _horizontalScrollController,
              thumbVisibility: true,
              trackVisibility: true,
              interactive: true,
              scrollbarOrientation: ScrollbarOrientation.bottom,
              child: SingleChildScrollView(
                controller: _horizontalScrollController,
                scrollDirection: Axis.horizontal,
                child: Scrollbar(
                  controller: _verticalScrollController,
                  thumbVisibility: true,
                  interactive: true,
                  child: SingleChildScrollView(
                    controller: _verticalScrollController,
                    child: DataTable(
                      columnSpacing: 24,
                      horizontalMargin: 16,
                      columns: [
                        for (final field in table.fields)
                          DataColumn(
                            label: Text(
                              field.isPrimaryKey
                                  ? '${field.name} *'
                                  : field.name,
                              style: const TextStyle(fontSize: 11),
                            ),
                          ),
                      ],
                      rows: [
                        for (final row in page.rows)
                          DataRow(
                            cells: [
                              for (final field in table.fields)
                                DataCell(
                                  ConstrainedBox(
                                    constraints: const BoxConstraints(
                                      maxWidth: 260,
                                    ),
                                    child: Text(
                                      _display(row[field.name]),
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontSize: 11,
                                        fontFamily: 'monospace',
                                      ),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }

  static String _display(Object? value) {
    if (value == null) return '';
    if (value is String) return value;
    try {
      return jsonEncode(value);
    } catch (_) {
      return value.toString();
    }
  }
}
