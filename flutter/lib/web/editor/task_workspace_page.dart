import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'models.dart';
import 'ui_scale.dart';

/// DataMarten's primary view: task operations, not workflow orchestration.
class TaskWorkspacePage extends StatefulWidget {
  const TaskWorkspacePage({
    super.key,
    required this.tasks,
    required this.partitions,
    this.initialQuery = '',
    this.initialPartition = 'default',
    this.onQueryChanged,
    this.onPartitionChanged,
    required this.busy,
    required this.onRefresh,
    this.onOpenDataDirectory,
    this.onGlobalSettings,
    this.onWebApiManager,
    this.onMcpManager,
    this.onComponentManager,
    this.onFeatureLibrary,
    this.onQuickCreate,
    required this.onCreate,
    required this.onImport,
    required this.onOpen,
    required this.onCopy,
    required this.onMove,
    required this.onTables,
    required this.onVariables,
    required this.onRun,
    required this.onPause,
    required this.onResume,
    required this.onStop,
    required this.onOutput,
    required this.onSettings,
    required this.onExport,
    required this.onCreatePartition,
    required this.onUpdatePartition,
    required this.onDeletePartition,
    required this.onDelete,
    this.onReorder,
  });

  final List<TaskSummary> tasks;
  final List<PartitionSummary> partitions;
  final String initialQuery;
  final String initialPartition;
  final ValueChanged<String>? onQueryChanged;
  final ValueChanged<String>? onPartitionChanged;
  final bool busy;
  final VoidCallback onRefresh;
  final VoidCallback? onOpenDataDirectory;
  final VoidCallback? onGlobalSettings;
  final VoidCallback? onWebApiManager;
  final VoidCallback? onMcpManager;
  final VoidCallback? onComponentManager;
  final VoidCallback? onFeatureLibrary;
  final void Function(String? partitionId, String partitionName)? onQuickCreate;
  final void Function(String? partitionId, String partitionName) onCreate;
  final VoidCallback onImport;
  final ValueChanged<TaskSummary> onOpen;
  final ValueChanged<TaskSummary> onCopy;
  final Future<void> Function(TaskSummary task, String? partitionId) onMove;
  final ValueChanged<TaskSummary> onTables;
  final ValueChanged<TaskSummary> onVariables;
  final ValueChanged<TaskSummary> onRun;
  final ValueChanged<TaskSummary> onPause;
  final ValueChanged<TaskSummary> onResume;
  final ValueChanged<TaskSummary> onStop;
  final ValueChanged<TaskSummary> onOutput;
  final ValueChanged<TaskSummary> onSettings;
  final ValueChanged<TaskSummary> onExport;
  final Future<void> Function(String name, String? description)
  onCreatePartition;
  final Future<void> Function(
    String partitionId,
    String name,
    String? description,
  )
  onUpdatePartition;
  final Future<void> Function(String partitionId) onDeletePartition;
  final ValueChanged<TaskSummary> onDelete;
  final void Function(List<TaskSummary> reordered)? onReorder;

  @override
  State<TaskWorkspacePage> createState() => _TaskWorkspacePageState();
}

class _TaskWorkspacePageState extends State<TaskWorkspacePage> {
  late final TextEditingController _searchController = TextEditingController(
    text: widget.initialQuery,
  );
  late String _query = widget.initialQuery;
  late String _partitionFilter = widget.initialPartition;
  final ScrollController _taskScrollController = ScrollController();
  final GlobalKey _taskListAreaKey = GlobalKey();
  final Map<String, GlobalKey> _taskCardKeys = <String, GlobalKey>{};
  Timer? _taskAutoScrollTimer;
  int _taskAutoScrollDirection = 0;

  @override
  void didUpdateWidget(covariant TaskWorkspacePage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialPartition != oldWidget.initialPartition &&
        widget.initialPartition != _partitionFilter) {
      _partitionFilter = widget.initialPartition;
    }
  }

  @override
  void dispose() {
    _stopTaskAutoScroll();
    _taskScrollController.dispose();
    _searchController.dispose();
    super.dispose();
  }

  List<PartitionSummary> get _partitions => widget.partitions.isEmpty
      ? const <PartitionSummary>[
          PartitionSummary(id: 'default', name: '默认分区'),
        ]
      : widget.partitions;

  String get _activePartitionFilter {
    if (_partitions.any((item) => item.id == _partitionFilter)) {
      return _partitionFilter;
    }
    return _partitions.first.id;
  }

  List<TaskSummary> get _filtered {
    final query = _query.trim().toLowerCase();
    final partitionFilter = _activePartitionFilter;
    return widget.tasks.where((task) {
      final partition = task.partitionId ?? 'default';
      if (partition != partitionFilter) return false;
      if (query.isEmpty) return true;
      return task.name.toLowerCase().contains(query) ||
          task.displayName.toLowerCase().contains(query) ||
          (task.description ?? '').toLowerCase().contains(query);
    }).toList();
  }

  void _moveVisibleTask(
    List<TaskSummary> visible,
    int oldIndex,
    int targetIndex,
  ) {
    if (oldIndex < 0 || oldIndex >= visible.length) return;
    if (targetIndex < 0 || targetIndex >= visible.length) return;
    if (oldIndex == targetIndex) return;
    final visibleIds = visible.map((task) => task.id).toSet();
    final reorderedVisible = List<TaskSummary>.from(visible);
    final moved = reorderedVisible.removeAt(oldIndex);
    final insertIndex = targetIndex.clamp(0, reorderedVisible.length);
    reorderedVisible.insert(insertIndex, moved);
    final hidden = widget.tasks
        .where((task) => !visibleIds.contains(task.id))
        .toList();
    widget.onReorder?.call([...reorderedVisible, ...hidden]);
  }

  GlobalKey _taskCardKey(TaskSummary task) =>
      _taskCardKeys.putIfAbsent(task.id, () => GlobalKey());

  void _updateTaskAutoScroll(Offset globalPosition) {
    final renderObject = _taskListAreaKey.currentContext?.findRenderObject();
    if (renderObject is! RenderBox) return;
    final local = renderObject.globalToLocal(globalPosition);
    final int direction;
    if (local.dy < 56) {
      direction = -1;
    } else if (local.dy > renderObject.size.height - 56) {
      direction = 1;
    } else {
      direction = 0;
    }
    _taskAutoScrollDirection = direction;
    if (direction == 0) {
      _stopTaskAutoScroll();
      return;
    }
    _taskAutoScrollTimer ??= Timer.periodic(
      const Duration(milliseconds: 16),
      (_) {
        if (!_taskScrollController.hasClients ||
            _taskAutoScrollDirection == 0) {
          return;
        }
        final position = _taskScrollController.position;
        final next = (position.pixels + _taskAutoScrollDirection * 10)
            .clamp(position.minScrollExtent, position.maxScrollExtent)
            .toDouble();
        if (next != position.pixels) {
          _taskScrollController.jumpTo(next);
        }
      },
    );
  }

  void _stopTaskAutoScroll() {
    _taskAutoScrollTimer?.cancel();
    _taskAutoScrollTimer = null;
    _taskAutoScrollDirection = 0;
  }

  String _partitionName(TaskSummary task) {
    final id = task.partitionId ?? 'default';
    for (final partition in _partitions) {
      if (partition.id == id) return partition.name;
    }
    return '默认分区';
  }

  @override
  Widget build(BuildContext context) {
    final tasks = _filtered;
    final reorderable =
        _query.trim().isEmpty && widget.onReorder != null;
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Text(
                '任务列表',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
              ),
              const SizedBox(width: 16),
              _partitionSelector(),
              IconButton(
                tooltip: '管理分区',
                onPressed: widget.busy ? null : _managePartitions,
                icon: const Icon(Icons.settings_outlined, size: 18),
              ),
              const Spacer(),
              SizedBox(
                width: 220,
                height: 36,
                child: TextField(
                  controller: _searchController,
                  style: const TextStyle(fontSize: 13),
                  decoration: const InputDecoration(
                    isDense: true,
                    prefixIcon: Icon(Icons.search, size: 18),
                    hintText: '搜索任务',
                    border: OutlineInputBorder(),
                  ),
                  onChanged: (value) {
                    setState(() => _query = value);
                    widget.onQueryChanged?.call(value);
                  },
                ),
              ),
              const SizedBox(width: 8),
              IconButton(
                tooltip: '刷新任务',
                onPressed: widget.busy ? null : widget.onRefresh,
                icon: const Icon(Icons.refresh, size: 20),
              ),
              const UiScaleButton(iconSize: 20),
              IconButton(
                tooltip: '打开数据目录',
                onPressed: widget.busy ? null : widget.onOpenDataDirectory,
                icon: const Icon(Icons.folder_open_outlined, size: 20),
              ),
              IconButton(
                tooltip: '全局任务设置',
                onPressed: widget.busy ? null : widget.onGlobalSettings,
                icon: const Icon(Icons.settings_suggest_outlined, size: 20),
              ),
              IconButton(
                tooltip: 'WebAPI 管理',
                onPressed: widget.busy ? null : widget.onWebApiManager,
                icon: const Icon(Icons.api, size: 20),
              ),
              IconButton(
                tooltip: 'MCP 管理',
                onPressed: widget.busy ? null : widget.onMcpManager,
                icon: const Icon(Icons.cable, size: 20),
              ),
              IconButton(
                tooltip: '组件管理',
                onPressed: widget.busy ? null : widget.onComponentManager,
                icon: const Icon(Icons.extension_outlined, size: 20),
              ),
              IconButton(
                tooltip: '特征库',
                onPressed: widget.busy ? null : widget.onFeatureLibrary,
                icon: const Icon(Icons.menu_book_outlined, size: 20),
              ),
              const SizedBox(width: 8),
              if (widget.onQuickCreate != null) ...[
                OutlinedButton.icon(
                  onPressed: widget.busy
                      ? null
                      : () {
                          final active = _activePartitionFilter;
                          final partition = _partitions
                              .where((item) => item.id == active)
                              .firstOrNull;
                          widget.onQuickCreate!(
                            active == 'default' ? null : active,
                            partition?.name ?? '默认分区',
                          );
                        },
                  icon: const Icon(Icons.auto_awesome, size: 17),
                  label: const Text('AI 快速创建'),
                ),
                const SizedBox(width: 8),
              ],
              OutlinedButton.icon(
                onPressed: widget.busy ? null : widget.onImport,
                icon: const Icon(Icons.upload_file, size: 17),
                label: const Text('导入'),
              ),
              const SizedBox(width: 8),
              FilledButton.icon(
                onPressed: widget.busy
                    ? null
                    : () {
                        final active = _activePartitionFilter;
                        final partition = _partitions
                            .where((item) => item.id == active)
                            .firstOrNull;
                        widget.onCreate(
                          active == 'default' ? null : active,
                          partition?.name ?? '默认分区',
                        );
                      },
                icon: const Icon(Icons.add, size: 18),
                label: const Text('新建任务'),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Expanded(
            child: KeyedSubtree(
              key: _taskListAreaKey,
              child: tasks.isEmpty
                  ? _EmptyTasks(searching: _query.trim().isNotEmpty)
                  : ListView.builder(
                      controller: _taskScrollController,
                      padding: EdgeInsets.zero,
                      itemCount: tasks.length + (reorderable ? 1 : 0),
                      itemBuilder: (context, index) {
                        if (index >= tasks.length) {
                          return _buildTrailingDropTarget(tasks);
                        }
                        return _buildTaskCard(
                          tasks[index],
                          index,
                          reorderable: reorderable,
                        );
                      },
                    ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _partitionSelector() {
    final active = _activePartitionFilter;
    final current = _partitions.where((p) => p.id == active).firstOrNull;
    final label = current?.name ?? '默认分区';
    return PopupMenuButton<String>(
      tooltip: '切换分区',
      position: PopupMenuPosition.under,
      color: const Color(0xFF1E252F),
      onSelected: (value) {
        setState(() => _partitionFilter = value);
        widget.onPartitionChanged?.call(value);
      },
      itemBuilder: (context) => [
        for (final partition in _partitions)
          PopupMenuItem(
            value: partition.id,
            height: 38,
            child: Text(
              partition.name,
              style: TextStyle(
                fontSize: 13,
                color: partition.id == active
                    ? const Color(0xFF3FB950)
                    : Colors.white,
                fontWeight: partition.id == active
                    ? FontWeight.bold
                    : FontWeight.normal,
              ),
            ),
          ),
      ],
      child: Container(
        height: 36,
        padding: const EdgeInsets.symmetric(horizontal: 10),
        decoration: BoxDecoration(
          border: Border.all(color: Colors.white24),
          borderRadius: BorderRadius.circular(4),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.folder, color: Color(0xFF3FB950), size: 18),
            const SizedBox(width: 8),
            Text('分区: $label', style: const TextStyle(fontSize: 13)),
            const SizedBox(width: 6),
            const Icon(Icons.arrow_drop_down, size: 18),
          ],
        ),
      ),
    );
  }

  Widget _buildTaskCard(
    TaskSummary task,
    int index, {
    bool reorderable = false,
  }) {
    if (!reorderable) {
      return KeyedSubtree(
        key: _taskCardKey(task),
        child: _buildTaskCardSurface(task, index),
      );
    }
    return DragTarget<int>(
      key: ValueKey('task-${task.id}'),
      onWillAcceptWithDetails: (details) => details.data != index,
      onAcceptWithDetails: (details) =>
          _moveVisibleTask(_filtered, details.data, index),
      builder: (context, candidateData, rejectedData) => KeyedSubtree(
        key: _taskCardKey(task),
        child: _buildTaskCardSurface(
          task,
          index,
          reorderable: true,
          dropHighlighted: candidateData.isNotEmpty,
        ),
      ),
    );
  }

  Widget _buildTaskCardSurface(
    TaskSummary task,
    int index, {
    bool reorderable = false,
    bool dropHighlighted = false,
  }) {
    final running = task.lastRunStatus == 'running';
    final paused = task.lastRunStatus == 'paused';
    final highlight = running || paused;
    return LayoutBuilder(
      builder: (context, constraints) {
        final width = constraints.maxWidth;
        return Container(
          margin: const EdgeInsets.only(bottom: 8),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            color: dropHighlighted
                ? const Color(0x334C8DFF)
                : highlight
                ? (running
                      ? const Color(0x1A4C8DFF)
                      : const Color(0x1AE3B341))
                : const Color(0xFF141A22),
            borderRadius: BorderRadius.circular(8),
            border: Border.all(
              width: dropHighlighted ? 1.5 : 1,
              color: dropHighlighted
                  ? const Color(0xFF4C8DFF)
                  : running
                  ? const Color(0xFF4C8DFF)
                  : paused
                  ? const Color(0xFFE3B341)
                  : Colors.white12,
            ),
          ),
          child: Row(
            children: [
              if (reorderable) ...[
                _buildDragHandle(task, index, width),
                const SizedBox(width: 4),
              ],
          Container(
            width: 28,
            height: 28,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: const Color(0x263FB950),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: const Color(0xFF3FB950)),
            ),
            child: Text(
              '${index + 1}',
              style: const TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.bold,
                color: Color(0xFF3FB950),
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: InkWell(
              onTap: () => widget.onOpen(task),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 2),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            task.cardTitle,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                        if (task.description != null &&
                            task.description!.isNotEmpty) ...[
                          const SizedBox(width: 10),
                          Flexible(
                            child: Text(
                              task.description!,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 11,
                                color: Colors.white54,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 5),
                    Row(
                      children: [
                        _taskMeta(_partitionName(task)),
                        const SizedBox(width: 12),
                        _taskMeta(
                          '${_activeWorkflowName(task)} · r${_activeRevision(task)}',
                        ),
                        const SizedBox(width: 12),
                        Expanded(child: _LastRunLabel(task: task)),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(width: 12),
          if (task.lastRunStatus == 'running')
            _cardAction(
              icon: Icons.pause_circle_outline,
              tooltip: '暂停任务',
              color: const Color(0xFFE3B341),
              onPressed: widget.busy ? null : () => widget.onPause(task),
            )
          else if (task.lastRunStatus == 'paused')
            _cardAction(
              icon: Icons.play_circle_outline,
              tooltip: '继续任务',
              color: const Color(0xFF3FB950),
              onPressed: widget.busy ? null : () => widget.onResume(task),
            )
          else
            _cardAction(
              icon: Icons.play_arrow,
              tooltip: '直接运行任务',
              color: const Color(0xFF4C8DFF),
              onPressed: widget.busy || task.workflows.isEmpty
                  ? null
                  : () => widget.onRun(task),
            ),
          if (task.lastRunStatus == 'running' || task.lastRunStatus == 'paused')
            _cardAction(
              icon: Icons.stop_circle_outlined,
              tooltip: '停止任务',
              color: const Color(0xFFF85149),
              onPressed: widget.busy ? null : () => widget.onStop(task),
            ),
          if (task.lastRunId != null)
            _cardAction(
              icon: Icons.output,
              tooltip: '查看任务输出',
              color: const Color(0xFF3FB950),
              onPressed: widget.busy ? null : () => widget.onOutput(task),
            ),
          _cardAction(
            icon: Icons.edit_note,
            tooltip: '编辑任务流程',
            color: const Color(0xFF3FB950),
            onPressed: widget.busy ? null : () => widget.onOpen(task),
          ),
          _cardAction(
            icon: Icons.table_chart_outlined,
            tooltip: '数据表管理',
            color: const Color(0xFF2AA198),
            onPressed: widget.busy ? null : () => widget.onTables(task),
          ),
          _cardAction(
            icon: Icons.data_object,
            tooltip: '任务变量',
            color: const Color(0xFF4C8DFF),
            onPressed: widget.busy ? null : () => widget.onVariables(task),
          ),
          _cardAction(
            icon: Icons.copy,
            tooltip: '复制任务',
            color: const Color(0xFF7C8CFF),
            onPressed: widget.busy ? null : () => widget.onCopy(task),
          ),
          _cardAction(
            icon: Icons.drive_file_move,
            tooltip: '移动到分区',
            color: const Color(0xFFB07CFF),
            onPressed: widget.busy ? null : () => _moveTask(task),
          ),
          _cardAction(
            icon: Icons.save_alt,
            tooltip: '导出任务',
            color: const Color(0xFF9AA4B2),
            onPressed: widget.busy ? null : () => widget.onExport(task),
          ),
          _cardAction(
            icon: Icons.settings,
            tooltip: '任务设置',
            color: const Color(0xFF9AA4B2),
            onPressed: widget.busy ? null : () => widget.onSettings(task),
          ),
          _cardAction(
            icon: Icons.remove_circle_outline_sharp,
            tooltip: '删除任务',
            color: Colors.grey,
            onPressed: widget.busy ? null : () => widget.onDelete(task),
          ),
            ],
          ),
        );
      },
    );
  }

  Widget _buildDragHandle(TaskSummary task, int index, double width) {
    final handle = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 2),
      child: Icon(
        Icons.drag_indicator,
        size: 20,
        color: widget.busy ? Colors.white24 : Colors.white38,
      ),
    );
    return Tooltip(
      message: '拖拽排序',
      child: MouseRegion(
        cursor: widget.busy
            ? SystemMouseCursors.basic
            : SystemMouseCursors.grab,
        child: Draggable<int>(
          data: index,
          maxSimultaneousDrags: widget.busy ? 0 : 1,
          feedback: _buildTaskDragFeedback(task, index, width),
          dragAnchorStrategy: (draggable, context, position) {
            final renderObject = _taskCardKeys[task.id]?.currentContext
                ?.findRenderObject();
            if (renderObject is! RenderBox) {
              return childDragAnchorStrategy(draggable, context, position);
            }
            final local = renderObject.globalToLocal(position);
            return Offset(
              local.dx.clamp(0.0, renderObject.size.width).toDouble(),
              local.dy.clamp(0.0, renderObject.size.height).toDouble(),
            );
          },
          onDragUpdate: (details) =>
              _updateTaskAutoScroll(details.globalPosition),
          onDragEnd: (_) => _stopTaskAutoScroll(),
          onDraggableCanceled: (_, __) => _stopTaskAutoScroll(),
          onDragCompleted: _stopTaskAutoScroll,
          childWhenDragging: Opacity(opacity: 0.3, child: handle),
          child: handle,
        ),
      ),
    );
  }

  Widget _buildTaskDragFeedback(
    TaskSummary task,
    int index,
    double width,
  ) {
    return Material(
      color: Colors.transparent,
      child: SizedBox(
        width: width,
        child: Opacity(
          opacity: 0.88,
          child: _buildTaskCardSurface(task, index),
        ),
      ),
    );
  }

  Widget _buildTrailingDropTarget(List<TaskSummary> visible) {
    return DragTarget<int>(
      onWillAcceptWithDetails: (details) =>
          details.data >= 0 && details.data != visible.length - 1,
      onAcceptWithDetails: (details) =>
          _moveVisibleTask(visible, details.data, visible.length - 1),
      builder: (context, candidateData, rejectedData) {
        final hovering = candidateData.isNotEmpty;
        return Container(
          height: 32,
          margin: const EdgeInsets.only(top: 2),
          alignment: Alignment.center,
          decoration: hovering
              ? BoxDecoration(
                  color: const Color(0x1A4C8DFF),
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(color: const Color(0xFF4C8DFF)),
                )
              : null,
          child: hovering
              ? const Text(
                  '放到末尾',
                  style: TextStyle(
                    fontSize: 11,
                    color: Color(0xFF4C8DFF),
                  ),
                )
              : const SizedBox.shrink(),
        );
      },
    );
  }

  Widget _taskMeta(String text) {
    return Text(
      text,
      style: const TextStyle(fontSize: 11, color: Colors.white54),
    );
  }

  Widget _cardAction({
    required IconData icon,
    required String tooltip,
    required Color color,
    required VoidCallback? onPressed,
  }) {
    return IconButtonTheme(
      data: IconButtonThemeData(
        style: IconButton.styleFrom(
          minimumSize: const Size(36, 36),
          padding: EdgeInsets.zero,
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        ),
      ),
      child: IconButton(
        tooltip: tooltip,
        iconSize: 20,
        color: color,
        onPressed: onPressed,
        icon: Icon(icon),
      ),
    );
  }

  Future<void> _moveTask(TaskSummary task) async {
    var selected = task.partitionId ?? 'default';
    final result = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('移动任务「${task.name}」到分区'),
        content: StatefulBuilder(
          builder: (context, setDialogState) => DropdownButtonFormField<String>(
            key: ValueKey(selected),
            initialValue: selected,
            decoration: const InputDecoration(labelText: '目标分区'),
            items: [
              for (final partition in widget.partitions)
                DropdownMenuItem(
                  value: partition.id,
                  child: Text(partition.name),
                ),
            ],
            onChanged: (value) {
              if (value != null) setDialogState(() => selected = value);
            },
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, selected),
            child: const Text('移动'),
          ),
        ],
      ),
    );
    if (result == null) return;
    await widget.onMove(task, result == 'default' ? null : result);
  }

  Future<void> _managePartitions() async {
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('管理分区'),
        content: SizedBox(
          width: 360,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final partition in widget.partitions)
                ListTile(
                  dense: true,
                  leading: Icon(
                    partition.id == 'default'
                        ? Icons.home_outlined
                        : Icons.folder_outlined,
                    size: 18,
                  ),
                  title: Text(partition.name),
                  subtitle: partition.description == null
                      ? null
                      : Text(
                          partition.description!,
                          style: const TextStyle(fontSize: 11),
                        ),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        tooltip: '重命名分区',
                        icon: const Icon(Icons.edit_outlined, size: 16),
                        onPressed: () async {
                          Navigator.pop(context);
                          await _editPartitionDialog(partition);
                        },
                      ),
                      if (partition.id != 'default')
                        IconButton(
                          tooltip: '删除分区',
                          icon: const Icon(Icons.delete_outline, size: 16),
                          onPressed: () async {
                            final confirmed = await showDialog<bool>(
                              context: context,
                              builder: (context) => AlertDialog(
                                title: const Text('删除分区'),
                                content: Text(
                                  '删除分区「${partition.name}」后，其中任务将回到默认分区。',
                                ),
                                actions: [
                                  TextButton(
                                    onPressed: () =>
                                        Navigator.pop(context, false),
                                    child: const Text('取消'),
                                  ),
                                  FilledButton(
                                    onPressed: () =>
                                        Navigator.pop(context, true),
                                    child: const Text('删除'),
                                  ),
                                ],
                              ),
                            );
                            if (confirmed != true) return;
                            await widget.onDeletePartition(partition.id);
                            if (context.mounted) Navigator.pop(context);
                          },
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
            child: const Text('关闭'),
          ),
          FilledButton.icon(
            onPressed: () async {
              Navigator.pop(context);
              await _createPartitionDialog();
            },
            icon: const Icon(Icons.add, size: 16),
            label: const Text('新建分区'),
          ),
        ],
      ),
    );
  }

  Future<void> _createPartitionDialog() async {
    final nameController = TextEditingController();
    final descriptionController = TextEditingController();
    final result = await showDialog<List<String?>>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('新建分区'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: nameController,
              autofocus: true,
              decoration: const InputDecoration(labelText: '分区名称'),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: descriptionController,
              decoration: const InputDecoration(labelText: '说明（可选）'),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, [
              nameController.text,
              descriptionController.text,
            ]),
            child: const Text('创建'),
          ),
        ],
      ),
    );
    nameController.dispose();
    descriptionController.dispose();
    final name = result?[0]?.trim();
    if (name == null || name.isEmpty) return;
    await widget.onCreatePartition(
      name,
      result?[1]?.trim().isEmpty == true ? null : result?[1]?.trim(),
    );
  }

  Future<void> _editPartitionDialog(PartitionSummary partition) async {
    final nameController = TextEditingController(text: partition.name);
    final descriptionController = TextEditingController(
      text: partition.description ?? '',
    );
    final result = await showDialog<List<String?>>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('重命名分区'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: nameController,
              autofocus: true,
              decoration: const InputDecoration(labelText: '分区名称'),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: descriptionController,
              decoration: const InputDecoration(labelText: '说明（可选）'),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, [
              nameController.text,
              descriptionController.text,
            ]),
            child: const Text('保存'),
          ),
        ],
      ),
    );
    nameController.dispose();
    descriptionController.dispose();
    final name = result?[0]?.trim();
    if (name == null || name.isEmpty) return;
    await widget.onUpdatePartition(
      partition.id,
      name,
      result?[1]?.trim() ?? '',
    );
  }

  static WorkflowSummary? _activeWorkflow(TaskSummary task) {
    for (final workflow in task.workflows) {
      if (workflow.id == task.activeWorkflowId) return workflow;
    }
    return task.workflows.isEmpty ? null : task.workflows.first;
  }

  static String _activeWorkflowName(TaskSummary task) {
    return _activeWorkflow(task)?.name ?? '-';
  }

  static String _activeRevision(TaskSummary task) {
    final workflow = _activeWorkflow(task);
    return workflow == null ? '-' : '${workflow.revision}';
  }
}

class _LastRunLabel extends StatelessWidget {
  const _LastRunLabel({required this.task});

  final TaskSummary task;

  @override
  Widget build(BuildContext context) {
    final status = task.lastRunStatus;
    final lastNode = task.lastNode;
    if (status == null && lastNode == null) {
      return const Text(
        '未运行',
        style: TextStyle(fontSize: 12, color: Colors.white38),
      );
    }
    final displayStatus = status ?? lastNode!.status;
    final color = switch (displayStatus) {
      'completed' => const Color(0xFF3FB950),
      'failed' => const Color(0xFFF85149),
      'paused' => const Color(0xFFE3B341),
      'running' => const Color(0xFF4C8DFF),
      'skipped' => const Color(0xFFE3B341),
      _ => const Color(0xFF9AA4B2),
    };
    final label = switch (displayStatus) {
      'completed' => '已完成',
      'failed' => '失败',
      'paused' => '暂停',
      'running' => '运行中',
      'stopped' => '已停止',
      'skipped' => '已跳过',
      'pending' => '待执行',
      _ => displayStatus,
    };
    final time = _formatTime(task.lastRunAt);
    final error = lastNode?.error?.trim();
    final hasError = error != null && error.isNotEmpty;
    final nodePath =
        lastNode?.displayPath ??
        (task.lastRunPath != null && task.lastRunPath!.isNotEmpty
            ? task.lastRunPath
            : task.lastRunNodeName != null
            ? [
                if (task.lastRunWorkflowName != null &&
                    task.lastRunWorkflowName!.isNotEmpty)
                  task.lastRunWorkflowName!,
                task.lastRunNodeName!,
              ].join(' / ')
            : null);
    final statusContent = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 6,
          height: 6,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
        const SizedBox(width: 6),
        Text(label, style: TextStyle(fontSize: 12, color: color)),
        if (hasError) ...[
          const SizedBox(width: 4),
          Icon(Icons.error_outline, size: 12, color: color),
        ],
      ],
    );
    final statusWidget = hasError
        ? Tooltip(
            message: error,
            waitDuration: const Duration(milliseconds: 250),
            child: MouseRegion(
              cursor: SystemMouseCursors.click,
              child: InkWell(
                borderRadius: BorderRadius.circular(4),
                onTap: () => showDialog<void>(
                  context: context,
                  builder: (_) => _RunErrorDialog(
                    taskTitle: task.cardTitle,
                    nodePath: nodePath,
                    error: error,
                  ),
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 2,
                    vertical: 1,
                  ),
                  child: statusContent,
                ),
              ),
            ),
          )
        : statusContent;
    return Row(
      mainAxisSize: MainAxisSize.max,
      children: [
        statusWidget,
        if (time != null) ...[
          const SizedBox(width: 6),
          Text(
            time,
            style: const TextStyle(
              fontSize: 11,
              color: Colors.white38,
              fontFamily: 'monospace',
            ),
          ),
        ],
        if (nodePath != null && nodePath.isNotEmpty) ...[
          const SizedBox(width: 6),
          Flexible(
            child: Tooltip(
              message: nodePath,
              child: Text(
                nodePath,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 11, color: Color(0xFF79B8FF)),
              ),
            ),
          ),
        ],
      ],
    );
  }

  static String? _formatTime(String? value) {
    if (value == null || value.isEmpty) return null;
    final parsed = DateTime.tryParse(value);
    if (parsed == null) return null;
    final local = parsed.toLocal();
    String two(int number) => number.toString().padLeft(2, '0');
    return '${two(local.month)}-${two(local.day)} '
        '${two(local.hour)}:${two(local.minute)}';
  }
}

class _RunErrorDialog extends StatefulWidget {
  const _RunErrorDialog({
    required this.taskTitle,
    required this.nodePath,
    required this.error,
  });

  final String taskTitle;
  final String? nodePath;
  final String error;

  @override
  State<_RunErrorDialog> createState() => _RunErrorDialogState();
}

class _RunErrorDialogState extends State<_RunErrorDialog> {
  bool _copied = false;

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Row(
        children: [
          const Icon(Icons.error_outline, size: 20, color: Color(0xFFF85149)),
          const SizedBox(width: 8),
          Expanded(child: Text('运行错误 · ${widget.taskTitle}')),
        ],
      ),
      content: SizedBox(
        width: 560,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              if (widget.nodePath != null &&
                  widget.nodePath!.trim().isNotEmpty) ...[
                Text(
                  '节点：${widget.nodePath}',
                  style: const TextStyle(
                    fontSize: 11,
                    color: Color(0xFF79B8FF),
                  ),
                ),
                const SizedBox(height: 10),
              ],
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: const Color(0xFF11161E),
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(color: Colors.white12),
                ),
                child: SelectableText(
                  widget.error,
                  style: const TextStyle(
                    fontSize: 12,
                    height: 1.45,
                    color: Colors.white70,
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
          child: const Text('关闭'),
        ),
        FilledButton.icon(
          onPressed: () async {
            await Clipboard.setData(ClipboardData(text: widget.error));
            if (!mounted) return;
            setState(() => _copied = true);
          },
          icon: Icon(_copied ? Icons.check : Icons.copy, size: 16),
          label: Text(_copied ? '已复制' : '复制错误'),
        ),
      ],
    );
  }
}

class _EmptyTasks extends StatelessWidget {
  const _EmptyTasks({this.searching = false});

  final bool searching;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            searching ? Icons.search_off : Icons.folder_open,
            size: 42,
            color: Colors.white24,
          ),
          const SizedBox(height: 12),
          Text(
            searching ? '没有匹配的任务' : '还没有任务',
            style: const TextStyle(fontSize: 16, color: Colors.white54),
          ),
          const SizedBox(height: 4),
          Text(
            searching ? '换个关键词试试' : '点击右上角「新建任务」开始',
            style: const TextStyle(fontSize: 12, color: Colors.white38),
          ),
        ],
      ),
    );
  }
}
