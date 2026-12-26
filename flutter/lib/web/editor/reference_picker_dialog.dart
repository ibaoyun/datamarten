import 'package:flutter/material.dart';

import 'models.dart';

class ReferencePickerDialog extends StatelessWidget {
  const ReferencePickerDialog({
    super.key,
    required this.nodes,
    this.taskVariables = const <TaskVariableModel>[],
  });

  final List<NodeReadModel> nodes;
  final List<TaskVariableModel> taskVariables;

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('选择引用'),
      content: SizedBox(
        width: 560,
        height: 520,
        child: nodes.isEmpty && taskVariables.isEmpty
            ? const Center(
                child: Text(
                  '没有可引用的前置节点或任务输入参数。',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 12, color: Colors.white54),
                ),
              )
            : Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    '仅显示当前节点的上游节点；选择输出字段后写入引用路径。',
                    style: TextStyle(fontSize: 10, color: Colors.white38),
                  ),
                  const SizedBox(height: 6),
                  Expanded(
                    child: ListView(
                      children: [
                        if (taskVariables.any(
                          (variable) => variable.workflowInput,
                        ))
                          _workflowInputsTile(context),
                        if (taskVariables.any(
                          (variable) => !variable.workflowInput,
                        ))
                          _taskVariablesTile(context),
                        for (final node in nodes) _nodeTile(context, node),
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
      ],
    );
  }

  Widget _taskVariablesTile(BuildContext context) {
    return ExpansionTile(
      leading: const Icon(Icons.data_object, size: 16),
      title: const Text(
        '任务输入参数',
        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
      ),
      subtitle: const Text(
        '全部任务级输入参数',
        style: TextStyle(fontSize: 9, color: Colors.white38),
      ),
      children: [
        for (final variable in taskVariables)
          if (!variable.workflowInput) _variableTile(context, variable),
      ],
    );
  }

  Widget _workflowInputsTile(BuildContext context) {
    return ExpansionTile(
      leading: const Icon(Icons.login, size: 16),
      title: const Text(
        '流程输入参数',
        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
      ),
      subtitle: const Text(
        '当前流程的输入参数',
        style: TextStyle(fontSize: 9, color: Colors.white38),
      ),
      children: [
        for (final variable in taskVariables)
          if (variable.workflowInput) _variableTile(context, variable),
      ],
    );
  }

  Widget _variableTile(BuildContext context, TaskVariableModel variable) {
    final display = variable.displayName;
    return ListTile(
      dense: true,
      contentPadding: const EdgeInsets.only(left: 40, right: 12),
      title: Text(
        '$display  ·  ${variable.valueType}',
        style: const TextStyle(fontSize: 11),
      ),
      subtitle: display == variable.name
          ? null
          : Text(
              variable.name,
              style: const TextStyle(
                fontSize: 9,
                fontFamily: 'monospace',
                color: Colors.white38,
              ),
            ),
      trailing: const Icon(Icons.chevron_right, size: 14),
      onTap: () => Navigator.pop(context, '\$__vars/${variable.name}'),
    );
  }

  Widget _nodeTile(BuildContext context, NodeReadModel node) {
    final output = node.output;
    final title = node.title.isEmpty ? node.typeKey : node.title;
    return ExpansionTile(
      initiallyExpanded: nodes.length == 1,
      leading: const Icon(Icons.account_tree_outlined, size: 16),
      title: Text(
        title,
        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
      ),
      subtitle: Text(
        '${node.typeKey} · ${node.id}',
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: const TextStyle(
          fontSize: 9,
          color: Colors.white38,
          fontFamily: 'monospace',
        ),
      ),
      children: output.children.isEmpty
          ? [
              ListTile(
                dense: true,
                contentPadding: const EdgeInsets.only(left: 40, right: 12),
                title: const Text('整个输出', style: TextStyle(fontSize: 11)),
                onTap: () => Navigator.pop(context, '\$${node.id}'),
              ),
            ]
          : _paramTiles(context, output, '\$${node.id}', 1),
    );
  }

  List<Widget> _paramTiles(
    BuildContext context,
    ParamReadModel parent,
    String basePath,
    int depth, {
    bool skipArrayWrapper = false,
  }) {
    final children = <Widget>[];
    if (!skipArrayWrapper &&
        parent.type == 'array' &&
        parent.children.isNotEmpty &&
        !RegExp(r'^\[\d+\]$').hasMatch(parent.children.first.name)) {
      final path = '$basePath/[0]';
      return [
        ExpansionTile(
          tilePadding: EdgeInsets.only(left: 24.0 + depth * 14),
          childrenPadding: EdgeInsets.zero,
          title: const Text(
            '[0]  ·  array',
            style: TextStyle(fontSize: 11, fontFamily: 'monospace'),
          ),
          children: [
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.only(
                left: 38.0 + depth * 14,
                right: 12,
              ),
              title: const Text(
                '整个 [0]',
                style: TextStyle(fontSize: 10, color: Colors.white54),
              ),
              onTap: () => Navigator.pop(context, path),
            ),
            ..._paramTiles(
              context,
              parent,
              path,
              depth + 1,
              skipArrayWrapper: true,
            ),
          ],
        ),
      ];
    }
    for (final param in parent.children) {
      if (param.name.isEmpty) continue;
      final path = '$basePath/${param.name}';
      final padding = EdgeInsets.only(left: 24.0 + depth * 14);
      final title = param.title?.trim();
      final titleSuffix =
          title != null && title.isNotEmpty && title != param.name
          ? '  ·  $title'
          : '';
      final label = Text(
        '${param.name}  ·  ${param.type}$titleSuffix',
        style: const TextStyle(fontSize: 11),
      );
      if (param.children.isEmpty) {
        children.add(
          ListTile(
            dense: true,
            contentPadding: padding.add(const EdgeInsets.only(right: 12)),
            title: label,
            trailing: const Icon(Icons.chevron_right, size: 14),
            onTap: () => Navigator.pop(context, path),
          ),
        );
      } else {
        children.add(
          ExpansionTile(
            tilePadding: padding.add(const EdgeInsets.only(right: 12)),
            childrenPadding: EdgeInsets.zero,
            title: label,
            children: [
              ListTile(
                dense: true,
                contentPadding: padding.add(
                  const EdgeInsets.only(left: 14, right: 12),
                ),
                title: Text(
                  '整个 ${param.name}',
                  style: const TextStyle(fontSize: 10, color: Colors.white54),
                ),
                onTap: () => Navigator.pop(context, path),
              ),
              ..._paramTiles(context, param, path, depth + 1),
            ],
          ),
        );
      }
    }
    return children;
  }
}

/// Multi-line parameter editor that commits on focus loss.
