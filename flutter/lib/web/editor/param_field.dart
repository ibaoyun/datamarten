import 'dart:convert';

import 'package:flutter/material.dart';

import 'models.dart';

/// Shared parameter title: one place controls the chevron, tooltip and
/// required marker for every property panel field.
class ParamTitle extends StatelessWidget {
  const ParamTitle({
    super.key,
    required this.label,
    this.description,
    this.required = false,
    this.style,
    this.typeLabel,
  });

  final String label;
  final String? description;
  final bool required;
  final TextStyle? style;
  final String? typeLabel;

  @override
  Widget build(BuildContext context) {
    final base =
        style ??
        TextStyle(
          fontSize: 12,
          color: required ? Colors.white : Colors.white70,
        );
    return Tooltip(
      message: description ?? label,
      child: Text.rich(
        TextSpan(
          children: [
            TextSpan(
              text: '»',
              style: base.copyWith(
                fontSize: (base.fontSize ?? 12) + 4,
                fontWeight: FontWeight.w700,
              ),
            ),
            TextSpan(text: ' $label${required ? ' *' : ''}', style: base),
            if (typeLabel != null && typeLabel!.isNotEmpty)
              TextSpan(
                text: '  $typeLabel',
                style: base.copyWith(
                  fontSize: (base.fontSize ?? 12) - 2,
                  color: Colors.white38,
                  fontFamily: 'monospace',
                  fontWeight: FontWeight.normal,
                ),
              ),
          ],
        ),
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
      ),
    );
  }
}

/// Shared block/section title with the same prominent chevron.
class SectionTitle extends StatelessWidget {
  const SectionTitle({super.key, required this.label, this.style});

  final String label;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) {
    final base = style ?? const TextStyle(fontSize: 11, color: Colors.white54);
    return Text.rich(
      TextSpan(
        children: [
          TextSpan(
            text: '»',
            style: base.copyWith(
              fontSize: (base.fontSize ?? 11) + 4,
              fontWeight: FontWeight.w700,
            ),
          ),
          TextSpan(text: ' $label', style: base),
        ],
      ),
    );
  }
}

/// Shared read-only display for a parameter reference chip.
class ParamRefChip extends StatelessWidget {
  const ParamRefChip({
    super.key,
    required this.ref,
    required this.nodes,
    this.variables = const <TaskVariableModel>[],
    this.label,
    this.onEdit,
    this.onClear,
    this.compact = false,
  });

  final String ref;
  final List<NodeReadModel> nodes;
  final List<TaskVariableModel> variables;
  final String? label;
  final VoidCallback? onEdit;
  final VoidCallback? onClear;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final display =
        label ?? paramRefLabel(ref, nodes: nodes, variables: variables);
    return Container(
      padding: EdgeInsets.symmetric(
        horizontal: compact ? 6 : 8,
        vertical: compact ? 5 : 7,
      ),
      decoration: BoxDecoration(
        color: const Color(0xFF1A222C),
        borderRadius: BorderRadius.circular(4),
        border: Border.all(color: const Color(0xFF2B3442)),
      ),
      child: Row(
        children: [
          const Icon(Icons.link, size: 14, color: Color(0xFF79B8FF)),
          const SizedBox(width: 5),
          Expanded(
            child: Tooltip(
              message: ref,
              child: Text(
                display,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 11, color: Color(0xFF9DB7D9)),
              ),
            ),
          ),
          if (onEdit != null)
            IconButton(
              tooltip: '更换引用',
              padding: EdgeInsets.zero,
              visualDensity: VisualDensity.compact,
              constraints: const BoxConstraints.tightFor(width: 26, height: 26),
              onPressed: onEdit,
              icon: const Icon(Icons.link, size: 15),
            ),
          if (onClear != null)
            IconButton(
              tooltip: '清除引用',
              padding: EdgeInsets.zero,
              visualDensity: VisualDensity.compact,
              constraints: const BoxConstraints.tightFor(width: 26, height: 26),
              onPressed: onClear,
              icon: const Icon(Icons.close, size: 14),
            ),
        ],
      ),
    );
  }
}

/// Short monospace parameter type label used in field titles.
String paramShortType(String? type) {
  return switch (type) {
    'string' => 'str',
    'integer' => 'int',
    'number' => 'num',
    'boolean' => 'bool',
    'object' => 'obj',
    'array' => 'arr',
    'datetime' => 'dt',
    _ => type ?? 'str',
  };
}

/// Layout shell for generated parameter value controls.
class ParamFieldShell extends StatelessWidget {
  const ParamFieldShell({super.key, required this.value, this.trailing});

  final Widget value;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(top: 3),
      decoration: BoxDecoration(
        color: const Color(0xFF0F141B),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: const Color(0xFF2B3442)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          const SizedBox(width: 4),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: value,
            ),
          ),
          if (trailing != null) trailing!,
          const SizedBox(width: 4),
        ],
      ),
    );
  }
}

/// A titled section whose parameter rows are indented underneath the heading.
class ParamSection extends StatelessWidget {
  const ParamSection({
    super.key,
    required this.title,
    required this.children,
    this.titleStyle,
    this.trailing,
    this.indent = 12,
  });

  final String title;
  final List<Widget> children;
  final TextStyle? titleStyle;
  final Widget? trailing;
  final double indent;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: SectionTitle(label: title, style: titleStyle),
            ),
            if (trailing != null) trailing!,
          ],
        ),
        const SizedBox(height: 4),
        Padding(
          padding: EdgeInsets.only(left: indent),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: children,
          ),
        ),
      ],
    );
  }
}

/// Human-readable label for a `$node/path` or `$__vars/name` reference.
String paramRefLabel(
  String ref, {
  required List<NodeReadModel> nodes,
  List<TaskVariableModel> variables = const <TaskVariableModel>[],
}) {
  final variablePrefix = ref.startsWith('\$__vars/')
      ? '\$__vars/'
      : ref.startsWith('#__vars/')
      ? '#__vars/'
      : null;
  if (variablePrefix != null) {
    final path = ref.substring(variablePrefix.length);
    final name = path.split('/').first;
    for (final variable in variables) {
      if (variable.name == path || variable.name == name) {
        final prefix = variable.workflowInput ? '流程输入' : '任务输入参数';
        return '$prefix / $path';
      }
    }
    return '任务输入参数 / $name';
  }
  final match = RegExp(r'^[$#]([^/]+)(?:/(.*))?$').firstMatch(ref);
  if (match == null) return ref;
  NodeReadModel? node;
  for (final item in nodes) {
    if (item.id == match.group(1)) {
      node = item;
      break;
    }
  }
  if (node == null) return ref;
  final rawPath = match.group(2) ?? '';
  final segments = rawPath
      .split('/')
      .where(
        (segment) =>
            segment.isNotEmpty && !RegExp(r'^\[\d+\]$').hasMatch(segment),
      )
      .toList();
  ParamReadModel? current;
  var start = 0;
  if (segments.isNotEmpty) {
    if (segments.first == 'output') {
      current = node.output;
      start = 1;
    } else if (segments.first == 'input') {
      current = node.input;
      start = 1;
    } else if (segments.first == 'properties') {
      current = node.properties;
      start = 1;
    }
  }
  current ??= node.output;
  final labels = <String>[];
  for (var index = start; index < segments.length; index += 1) {
    final child = current?.child(segments[index]);
    if (child == null) {
      labels.add(segments[index]);
      current = null;
      continue;
    }
    final title = child.title?.trim();
    labels.add(
      title == null || title.isEmpty || title == child.name
          ? child.name
          : '${child.name}（$title）',
    );
    current = child;
  }
  return labels.isEmpty ? node.title : '${node.title} / ${labels.join(' / ')}';
}

/// Best-effort element type for an array parameter.
///
/// Prefers known object-array metadata, then declared child types, then the
/// first existing value, and falls back to string for empty arrays.
String paramArrayItemType(ParamReadModel param, {NodeReadModel? node}) {
  if (node != null &&
      _knownObjectArrayParams.contains('${node.typeKey}:${param.name}')) {
    return 'object';
  }
  if (param.children.isNotEmpty) return param.children.first.type;
  final value = param.value;
  if (value is List && value.isNotEmpty) {
    final first = value.first;
    if (first is bool) return 'boolean';
    if (first is int) return 'integer';
    if (first is double) return 'number';
    if (first is Map) return 'object';
    if (first is List) return 'array';
  }
  return 'string';
}

const _knownObjectArrayParams = {
  'data.table_define:fields',
  'data.object_merge:objects',
  'office.excel_write:rows',
  'browser.playwright.cookie:cookies',
};

/// Central mapping from node/parameter metadata to a parameter editor kind.
///
/// New node types should set `editor` metadata instead of adding branches to
/// the property panel.
class ParamEditorResolver {
  const ParamEditorResolver._();

  static String? resolve(NodeReadModel node, ParamReadModel param) {
    if (node.typeKey == 'data.table_define' && param.name == 'table') {
      return null;
    }
    if (node.typeKey == 'data.object_destruct') {
      if (param.name == 'source') return 'object-input';
      if (param.name == 'properties' || param.name == 'keys') {
        return 'object-properties';
      }
    }
    if (node.typeKey == 'flow.counter_reset' &&
        (param.name == 'targetCounter' || param.name == 'name')) {
      return 'counter-ref';
    }
    if (param.editor != null &&
        param.editor != 'key-value-ref' &&
        param.editor != 'key-value-typed') {
      return param.editor;
    }
    if (param.name == 'workflow' && node.typeKey.startsWith('workflow.run')) {
      return 'workflow-ref';
    }
    if (node.typeKey == 'data.table_write' && param.name == 'keyFields') {
      return 'key-fields';
    }
    if (node.typeKey == 'data.table_write' && param.name == 'rows') {
      return 'table-rows';
    }
    if (param.name == 'table' &&
        node.typeKey.startsWith('data.table_') &&
        node.typeKey != 'data.table_define') {
      return 'table';
    }
    if (param.name == 'model' && node.typeKey == 'llm.complete') {
      return 'model';
    }
    if (node.typeKey == 'http.request' && param.name == 'json') {
      return 'json';
    }
    if (param.name == 'script' ||
        param.name == 'body' ||
        (node.typeKey == 'llm.complete' &&
            (param.name == 'prompt' || param.name == 'system'))) {
      return 'textarea';
    }
    if (param.type == 'array' &&
        !(param.name == 'args' && node.typeKey == 'browser.playwright.open')) {
      return 'reference-list';
    }
    return null;
  }
}

class ParamEditorContext {
  const ParamEditorContext({
    required this.node,
    required this.param,
    required this.path,
    required this.label,
  });

  final NodeReadModel node;
  final ParamReadModel param;
  final String path;
  final String label;
}

typedef ParamEditorBuilder = Widget Function(ParamEditorContext context);

/// Strategy registry for `editor` kinds. The property panel delegates here
/// instead of branching on node types and parameter names.
class ParamEditorRegistry {
  final Map<String, ParamEditorBuilder> _builders =
      <String, ParamEditorBuilder>{};

  void register(String editor, ParamEditorBuilder builder) {
    _builders[editor] = builder;
  }

  Widget? build(String? editor, ParamEditorContext context) {
    if (editor == null) return null;
    return _builders[editor]?.call(context);
  }
}

/// Type-aware conversion used by every generated parameter input.
class ParamValueCodec {
  const ParamValueCodec._();

  static Object? parse(String type, String text) {
    final trimmed = text.trim();
    if (trimmed.isEmpty) return null;
    switch (type) {
      case 'integer':
        return int.tryParse(trimmed) ?? trimmed;
      case 'number':
        return num.tryParse(trimmed) ?? trimmed;
      case 'boolean':
        return trimmed.toLowerCase() == 'true';
      case 'object':
      case 'array':
        try {
          return jsonDecode(text);
        } catch (_) {
          return text;
        }
      default:
        return text;
    }
  }

  static String format(Object? value) {
    if (value == null) return '';
    if (value is String) return value;
    try {
      return jsonEncode(value);
    } catch (_) {
      return value.toString();
    }
  }
}
