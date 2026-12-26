import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import 'api_client.dart';
import 'inline_param_tree_editor.dart';
import 'models.dart';

/// Left-side resource panel: task data tables and task input parameters.
class TaskResourcesPanel extends StatefulWidget {
  const TaskResourcesPanel({
    super.key,
    required this.api,
    required this.task,
    this.initialTab = 0,
    required this.onClose,
    this.onTaskChanged,
  });

  final DataMartenApi api;
  final TaskSummary task;
  final int initialTab;
  final VoidCallback onClose;
  final ValueChanged<TaskSummary>? onTaskChanged;

  @override
  State<TaskResourcesPanel> createState() => _TaskResourcesPanelState();
}

class _TaskResourcesPanelState extends State<TaskResourcesPanel> {
  late int _tab = widget.initialTab;
  List<TaskTableInfo> _tables = const [];
  TaskTableInfo? _selectedTable;
  TaskTableRecordPage? _page;
  bool _loadingTables = false;
  bool _loadingRows = false;
  String? _error;
  final TextEditingController _search = TextEditingController();
  Timer? _searchDebounce;
  List<_TableSortRule> _sorts = const [];
  List<_TableFilterRule> _filters = const [];
  int _offset = 0;
  static const int _pageSize = 50;

  @override
  void initState() {
    super.initState();
    _loadTables();
  }

  @override
  void didUpdateWidget(covariant TaskResourcesPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialTab != oldWidget.initialTab) {
      setState(() => _tab = widget.initialTab);
    }
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _loadTables() async {
    setState(() {
      _loadingTables = true;
      _error = null;
    });
    try {
      final tables = await widget.api.listTaskTables(widget.task.id);
      if (!mounted) return;
      final keep = _selectedTable == null
          ? null
          : tables.where((item) => item.id == _selectedTable!.id).firstOrNull;
      final selected = keep ?? (tables.isEmpty ? null : tables.first);
      setState(() {
        _tables = tables;
        _selectedTable = selected;
      });
      if (selected != null) await _loadRows(selected);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loadingTables = false);
    }
  }

  Future<void> _loadRows(
    TaskTableInfo table, {
    bool resetOffset = false,
  }) async {
    if (resetOffset) _offset = 0;
    setState(() {
      _selectedTable = table;
      _loadingRows = true;
      _error = null;
    });
    try {
      final page = await widget.api.getTaskTableRecords(
        widget.task.id,
        table.id,
        limit: _pageSize,
        offset: _offset,
        search: _search.text.trim().isEmpty ? null : _search.text.trim(),
        sort: _sorts.isEmpty
            ? null
            : _sorts
                  .map(
                    (rule) =>
                        '${rule.field}:${rule.descending ? 'desc' : 'asc'}',
                  )
                  .join(','),
        filters: _filters
            .where(
              (rule) =>
                  rule.operator == 'empty' ||
                  rule.operator == 'notEmpty' ||
                  rule.value.trim().isNotEmpty,
            )
            .map(
              (rule) => {
                'field': rule.field,
                'value': rule.value.trim(),
                'operator': rule.operator,
              },
            )
            .toList(),
      );
      if (!mounted) return;
      setState(() => _page = page);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loadingRows = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 6, 4, 0),
          child: Row(
            children: [
              _tabButton('数据表', 0),
              const SizedBox(width: 4),
              _tabButton('输入参数', 1),
              const Spacer(),
              IconButton(
                tooltip: '关闭资源面板',
                onPressed: widget.onClose,
                icon: const Icon(Icons.close, size: 16),
              ),
            ],
          ),
        ),
        const Divider(height: 1),
        Expanded(child: _tab == 0 ? _buildTables() : _buildVariables()),
      ],
    );
  }

  Widget _tabButton(String label, int index) {
    final active = _tab == index;
    return TextButton(
      onPressed: () => setState(() => _tab = index),
      style: TextButton.styleFrom(
        visualDensity: VisualDensity.compact,
        foregroundColor: active ? const Color(0xFF3FB950) : Colors.white54,
        textStyle: const TextStyle(fontSize: 13),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(label),
          const SizedBox(height: 2),
          Container(
            height: 2,
            width: 28,
            color: active ? const Color(0xFF3FB950) : Colors.transparent,
          ),
        ],
      ),
    );
  }

  Widget _buildTables() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 4, 4),
          child: Row(
            children: [
              Text(
                _tables.isEmpty ? '暂无数据表' : '${_tables.length} 张表',
                style: const TextStyle(fontSize: 11, color: Colors.white54),
              ),
              const Spacer(),
              IconButton(
                tooltip: '刷新数据表',
                onPressed: _loadingTables ? null : _loadTables,
                icon: const Icon(Icons.refresh, size: 16),
              ),
            ],
          ),
        ),
        if (_tables.isNotEmpty)
          SizedBox(
            height: 32,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              itemCount: _tables.length,
              separatorBuilder: (_, __) => const SizedBox(width: 6),
              itemBuilder: (context, index) {
                final table = _tables[index];
                final selected = table.id == _selectedTable?.id;
                return ChoiceChip(
                  label: Text(
                    '${table.displayName} (${table.count})',
                    style: const TextStyle(fontSize: 11),
                  ),
                  selected: selected,
                  visualDensity: VisualDensity.compact,
                  onSelected: (_) {
                    _search.clear();
                    _sorts = const [];
                    _filters = const [];
                    _loadRows(table, resetOffset: true);
                  },
                );
              },
            ),
          ),
        const SizedBox(height: 4),
        Expanded(child: _buildRecords()),
      ],
    );
  }

  Widget _buildRecords() {
    if (_error != null) {
      return Padding(
        padding: const EdgeInsets.all(12),
        child: Text(
          _error!,
          style: const TextStyle(fontSize: 11, color: Color(0xFFFF8A80)),
        ),
      );
    }
    final table = _selectedTable;
    final page = _page;
    if (table == null) {
      if (_loadingTables) {
        return const Center(
          child: SizedBox(
            width: 18,
            height: 18,
            child: CircularProgressIndicator(strokeWidth: 2),
          ),
        );
      }
      return const Center(
        child: Text(
          '该任务还没有数据表',
          style: TextStyle(fontSize: 12, color: Colors.white38),
        ),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _buildQueryBar(table),
        _buildQueryChips(table),
        Expanded(child: _buildRecordList(table, page)),
        if (page != null) _buildPager(page),
      ],
    );
  }

  Widget _buildQueryBar(TaskTableInfo table) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 4, 4, 4),
      child: Row(
        children: [
          SizedBox(
            width: 150,
            height: 30,
            child: TextField(
              controller: _search,
              style: const TextStyle(fontSize: 11),
              decoration: InputDecoration(
                isDense: true,
                hintText: '搜索记录',
                prefixIcon: const Icon(Icons.search, size: 14),
                suffixIcon: _search.text.isEmpty
                    ? null
                    : IconButton(
                        icon: const Icon(Icons.close, size: 12),
                        onPressed: () {
                          _search.clear();
                          _loadRows(table, resetOffset: true);
                        },
                      ),
                border: const OutlineInputBorder(),
                contentPadding: EdgeInsets.zero,
              ),
              onChanged: (_) {
                setState(() {});
                _searchDebounce?.cancel();
                _searchDebounce = Timer(
                  const Duration(milliseconds: 350),
                  () => _loadRows(table, resetOffset: true),
                );
              },
            ),
          ),
          const SizedBox(width: 4),
          IconButton(
            tooltip: _sorts.isEmpty ? '多字段排序' : '排序：${_sorts.length} 个字段',
            onPressed: () => _editSorts(table),
            icon: const Icon(Icons.sort, size: 16),
            color: _sorts.isEmpty ? Colors.white54 : const Color(0xFF3FB950),
          ),
          IconButton(
            tooltip: _filters.isEmpty ? '字段过滤' : '过滤：${_filters.length} 个条件',
            onPressed: () => _editFilters(table),
            icon: const Icon(Icons.filter_alt_outlined, size: 16),
            color: _filters.isEmpty ? Colors.white54 : const Color(0xFF3FB950),
          ),
          if (_sorts.isNotEmpty || _filters.isNotEmpty)
            IconButton(
              tooltip: '清除排序与过滤',
              onPressed: () {
                setState(() {
                  _sorts = const [];
                  _filters = const [];
                });
                _loadRows(table, resetOffset: true);
              },
              icon: const Icon(Icons.filter_alt_off_outlined, size: 16),
            ),
        ],
      ),
    );
  }

  Widget _buildQueryChips(TaskTableInfo table) {
    if (_sorts.isEmpty && _filters.isEmpty) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 0, 12, 4),
      child: Wrap(
        spacing: 4,
        runSpacing: 2,
        children: [
          for (var index = 0; index < _sorts.length; index += 1)
            InputChip(
              visualDensity: VisualDensity.compact,
              label: Text(
                '${_sorts[index].field} '
                '${_sorts[index].descending ? '↓' : '↑'}',
                style: const TextStyle(fontSize: 10),
              ),
              onDeleted: () {
                setState(() {
                  _sorts = [..._sorts]..removeAt(index);
                });
                _loadRows(table, resetOffset: true);
              },
            ),
          for (var index = 0; index < _filters.length; index += 1)
            InputChip(
              visualDensity: VisualDensity.compact,
              label: Text(
                '${_filters[index].field} '
                '${_operatorLabel(_filters[index].operator)}'
                '${_filters[index].operator == 'empty' || _filters[index].operator == 'notEmpty' ? '' : ' ${_filters[index].value}'}',
                style: const TextStyle(fontSize: 10),
              ),
              onDeleted: () {
                setState(() {
                  _filters = [..._filters]..removeAt(index);
                });
                _loadRows(table, resetOffset: true);
              },
            ),
        ],
      ),
    );
  }

  static String _operatorLabel(String operator) {
    return switch (operator) {
      'equals' => '=',
      'notEquals' => '≠',
      'gt' => '>',
      'gte' => '≥',
      'lt' => '<',
      'lte' => '≤',
      'empty' => '为空',
      'notEmpty' => '非空',
      _ => '包含',
    };
  }

  Future<void> _editSorts(TaskTableInfo table) async {
    final draft = [
      for (final rule in _sorts) _SortDraft(rule.field, rule.descending),
    ];
    final result = await showDialog<List<_TableSortRule>>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) {
          final used = draft.map((item) => item.field).toSet();
          final available = table.fields
              .where((field) => !used.contains(field.name))
              .toList();
          return AlertDialog(
            title: const Text('多字段排序'),
            content: SizedBox(
              width: 460,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (draft.isEmpty)
                    const Text(
                      '还没有排序字段',
                      style: TextStyle(fontSize: 11, color: Colors.white38),
                    ),
                  for (var index = 0; index < draft.length; index += 1)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: Row(
                        children: [
                          Expanded(
                            child: DropdownButtonFormField<String>(
                              key: ValueKey('$index-${draft[index].field}'),
                              initialValue: draft[index].field,
                              isDense: true,
                              items: [
                                for (final field in table.fields)
                                  DropdownMenuItem(
                                    value: field.name,
                                    child: Text(field.name),
                                  ),
                              ],
                              onChanged: (value) {
                                if (value != null) {
                                  setDialogState(
                                    () => draft[index].field = value,
                                  );
                                }
                              },
                            ),
                          ),
                          const SizedBox(width: 4),
                          TextButton(
                            onPressed: () => setDialogState(
                              () => draft[index].descending =
                                  !draft[index].descending,
                            ),
                            child: Text(
                              draft[index].descending ? '降序' : '升序',
                              style: const TextStyle(fontSize: 11),
                            ),
                          ),
                          IconButton(
                            tooltip: '上移',
                            onPressed: index == 0
                                ? null
                                : () => setDialogState(() {
                                    final item = draft.removeAt(index);
                                    draft.insert(index - 1, item);
                                  }),
                            icon: const Icon(Icons.arrow_upward, size: 14),
                          ),
                          IconButton(
                            tooltip: '删除',
                            onPressed: () =>
                                setDialogState(() => draft.removeAt(index)),
                            icon: const Icon(Icons.close, size: 14),
                          ),
                        ],
                      ),
                    ),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton.icon(
                      onPressed: available.isEmpty
                          ? null
                          : () => setDialogState(
                              () => draft.add(
                                _SortDraft(available.first.name, false),
                              ),
                            ),
                      icon: const Icon(Icons.add, size: 14),
                      label: const Text('添加排序字段'),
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
                onPressed: () => Navigator.pop(context, [
                  for (final item in draft)
                    _TableSortRule(item.field, item.descending),
                ]),
                child: const Text('应用'),
              ),
            ],
          );
        },
      ),
    );
    if (result == null) return;
    setState(() => _sorts = result);
    await _loadRows(table, resetOffset: true);
  }

  Future<void> _editFilters(TaskTableInfo table) async {
    final draft = [
      for (final rule in _filters)
        _FilterDraft(
          rule.field,
          TextEditingController(text: rule.value),
          operator: rule.operator,
        ),
    ];
    final result = await showDialog<List<_TableFilterRule>>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) {
          return AlertDialog(
            title: const Text('字段过滤'),
            content: SizedBox(
              width: 620,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (draft.isEmpty)
                    const Text(
                      '还没有过滤条件',
                      style: TextStyle(fontSize: 11, color: Colors.white38),
                    ),
                  for (var index = 0; index < draft.length; index += 1)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: Row(
                        children: [
                          SizedBox(
                            width: 110,
                            child: DropdownButtonFormField<String>(
                              key: ValueKey('$index-${draft[index].field}'),
                              initialValue: draft[index].field,
                              isDense: true,
                              items: [
                                for (final field in table.fields)
                                  DropdownMenuItem(
                                    value: field.name,
                                    child: Text(field.name),
                                  ),
                              ],
                              onChanged: (value) {
                                if (value != null) {
                                  setDialogState(
                                    () => draft[index].field = value,
                                  );
                                }
                              },
                            ),
                          ),
                          const SizedBox(width: 6),
                          SizedBox(
                            width: 120,
                            child: DropdownButtonFormField<String>(
                              key: ValueKey(
                                'filter-op-$index-${draft[index].operator}',
                              ),
                              initialValue: draft[index].operator,
                              isDense: true,
                              items: const [
                                DropdownMenuItem(
                                  value: 'contains',
                                  child: Text('包含'),
                                ),
                                DropdownMenuItem(
                                  value: 'equals',
                                  child: Text('等于'),
                                ),
                                DropdownMenuItem(
                                  value: 'notEquals',
                                  child: Text('不等于'),
                                ),
                                DropdownMenuItem(
                                  value: 'gt',
                                  child: Text('大于'),
                                ),
                                DropdownMenuItem(
                                  value: 'gte',
                                  child: Text('大于等于'),
                                ),
                                DropdownMenuItem(
                                  value: 'lt',
                                  child: Text('小于'),
                                ),
                                DropdownMenuItem(
                                  value: 'lte',
                                  child: Text('小于等于'),
                                ),
                                DropdownMenuItem(
                                  value: 'empty',
                                  child: Text('为空'),
                                ),
                                DropdownMenuItem(
                                  value: 'notEmpty',
                                  child: Text('非空'),
                                ),
                              ],
                              onChanged: (value) {
                                if (value != null) {
                                  setDialogState(
                                    () => draft[index].operator = value,
                                  );
                                }
                              },
                            ),
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: TextField(
                              controller: draft[index].value,
                              enabled:
                                  draft[index].operator != 'empty' &&
                                  draft[index].operator != 'notEmpty',
                              style: const TextStyle(fontSize: 12),
                              decoration: const InputDecoration(
                                isDense: true,
                                hintText: '值',
                                border: OutlineInputBorder(),
                              ),
                            ),
                          ),
                          IconButton(
                            tooltip: '删除',
                            onPressed: () => setDialogState(() {
                              final removed = draft.removeAt(index);
                              removed.value.dispose();
                            }),
                            icon: const Icon(Icons.close, size: 14),
                          ),
                        ],
                      ),
                    ),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton.icon(
                      onPressed: table.fields.isEmpty
                          ? null
                          : () => setDialogState(
                              () => draft.add(
                                _FilterDraft(
                                  table.fields.first.name,
                                  TextEditingController(),
                                ),
                              ),
                            ),
                      icon: const Icon(Icons.add, size: 14),
                      label: const Text('添加过滤条件'),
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
                onPressed: () => Navigator.pop(context, [
                  for (final item in draft)
                    _TableFilterRule(
                      item.field,
                      item.value.text,
                      item.operator,
                    ),
                ]),
                child: const Text('应用'),
              ),
            ],
          );
        },
      ),
    );
    for (final item in draft) {
      item.value.dispose();
    }
    if (result == null) return;
    setState(() => _filters = result);
    await _loadRows(table, resetOffset: true);
  }

  Widget _buildRecordList(TaskTableInfo table, TaskTableRecordPage? page) {
    if (_loadingRows) {
      return const Center(
        child: SizedBox(
          width: 18,
          height: 18,
          child: CircularProgressIndicator(strokeWidth: 2),
        ),
      );
    }
    if (page == null || page.rows.isEmpty) {
      return Center(
        child: Text(
          _search.text.trim().isEmpty ? '表中还没有记录' : '没有匹配的记录',
          style: const TextStyle(fontSize: 12, color: Colors.white38),
        ),
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(12, 0, 12, 6),
      itemCount: page.rows.length,
      separatorBuilder: (_, __) => const SizedBox(height: 6),
      itemBuilder: (context, index) =>
          _buildRecord(table, page.rows[index], _offset + index),
    );
  }

  Widget _buildPager(TaskTableRecordPage page) {
    final totalPages = (page.total / _pageSize).ceil().clamp(1, 1000000);
    final currentPage = (_offset ~/ _pageSize + 1).clamp(1, totalPages);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: const BoxDecoration(
        border: Border(top: BorderSide(color: Colors.white10)),
      ),
      child: Row(
        children: [
          Text(
            '显示 ${page.rows.length} / ${page.total} 条',
            style: const TextStyle(fontSize: 10, color: Colors.white38),
          ),
          const Spacer(),
          IconButton(
            tooltip: '上一页',
            onPressed: _offset == 0 || _loadingRows
                ? null
                : () {
                    _offset = (_offset - _pageSize).clamp(0, 1 << 30).toInt();
                    _loadRows(_selectedTable!);
                  },
            icon: const Icon(Icons.chevron_left, size: 16),
          ),
          Text(
            '$currentPage / $totalPages',
            style: const TextStyle(fontSize: 10, color: Colors.white54),
          ),
          IconButton(
            tooltip: '下一页',
            onPressed: _offset + _pageSize >= page.total || _loadingRows
                ? null
                : () {
                    _offset += _pageSize;
                    _loadRows(_selectedTable!);
                  },
            icon: const Icon(Icons.chevron_right, size: 16),
          ),
        ],
      ),
    );
  }

  Widget _buildRecord(
    TaskTableInfo table,
    Map<String, dynamic> row,
    int index,
  ) {
    return Container(
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(
        color: const Color(0xFF0F141B),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: Colors.white10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            '#${index + 1}',
            style: const TextStyle(fontSize: 10, color: Colors.white38),
          ),
          const SizedBox(height: 4),
          for (final field in table.fields)
            Padding(
              padding: const EdgeInsets.only(bottom: 3),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 90,
                    child: Text(
                      '${field.name}${field.isPrimaryKey ? ' *' : ''}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 10,
                        color: Colors.white54,
                        fontFamily: 'monospace',
                      ),
                    ),
                  ),
                  Expanded(
                    child: Text(
                      _valueText(row[field.name]),
                      maxLines: 3,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 10,
                        color: Color(0xFFB8C7DB),
                        fontFamily: 'monospace',
                      ),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildVariables() {
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(8, 8, 16, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            '输入参数在每次运行开始时注入运行上下文。',
            style: TextStyle(fontSize: 10, color: Colors.white38),
          ),
          const SizedBox(height: 8),
          InlineParamTreeEditor(
            key: ValueKey(
              '${widget.task.id}:resourceInputParams:${widget.task.inputParams.length}',
            ),
            label: '输入参数',
            emptyText: '还没有输入参数',
            nodeId: widget.task.id,
            path: 'inputParams',
            children: widget.task.inputParams,
            inputMode: true,
            onChanged: (children) => unawaited(_saveInputParams(children)),
          ),
        ],
      ),
    );
  }

  Future<void> _saveInputParams(List<Map<String, Object?>> inputParams) async {
    try {
      final task = await widget.api.setTaskInputParams(
        widget.task.id,
        inputParams,
      );
      if (!mounted) return;
      widget.onTaskChanged?.call(task);
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.message)));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(error.toString())));
      }
    }
  }

  static String _valueText(Object? value) {
    if (value == null) return '';
    if (value is String) return value;
    try {
      return jsonEncode(value);
    } catch (_) {
      return value.toString();
    }
  }
}

class _TableSortRule {
  const _TableSortRule(this.field, this.descending);

  final String field;
  final bool descending;
}

class _TableFilterRule {
  const _TableFilterRule(this.field, this.value, this.operator);

  final String field;
  final String value;
  final String operator;
}

class _SortDraft {
  _SortDraft(this.field, this.descending);

  String field;
  bool descending;
}

class _FilterDraft {
  _FilterDraft(this.field, this.value, {this.operator = 'contains'});

  String field;
  final TextEditingController value;
  String operator;
}
