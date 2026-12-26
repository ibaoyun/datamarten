import 'package:flutter/material.dart';

import 'models.dart';

/// Matches a Markdown-style node mention `[显示名称]($nodeId)` or workflow
/// mention `[流程名称](workflow:<workflowId>)`.
final RegExp mentionPattern = RegExp(
  r'\[([^\]\r\n]+)\]\((\$[^)\s]+|workflow:[^)\s]+)\)',
);

/// Matches a Markdown-style node mention: `[显示名称]($nodeId)`.
final RegExp nodeMentionPattern = RegExp(r'\[([^\]\r\n]+)\]\((\$[^)\s]+)\)');

String _sanitizeMentionLabel(String value) =>
    value.replaceAll(']', '］').replaceAll('\n', ' ');

String nodeMentionLabel(NodeReadModel node) {
  final title = node.title.trim();
  return title.isEmpty ? node.id : title;
}

/// Raw node reference root path used by the workflow runtime.
String nodeMentionPath(NodeReadModel node) => '\$${node.id}';

/// Markdown link inserted into the chat composer for one node.
String nodeMentionMarkdown(NodeReadModel node) {
  final label = _sanitizeMentionLabel(nodeMentionLabel(node));
  return '[$label](${nodeMentionPath(node)})';
}

String workflowMentionLabel(WorkflowSummary workflow) {
  final name = workflow.name.trim();
  return name.isEmpty ? workflow.id : name;
}

/// Internal mention target that identifies a workflow in the same task.
String workflowMentionPath(WorkflowSummary workflow) =>
    'workflow:${workflow.id}';

/// Markdown link inserted into the chat composer for one workflow.
String workflowMentionMarkdown(WorkflowSummary workflow) {
  final label = _sanitizeMentionLabel(workflowMentionLabel(workflow));
  return '[$label](${workflowMentionPath(workflow)})';
}

/// Styles node mentions in the editable composer while preserving every
/// character so cursor positions and IME composition remain aligned.
class NodeMentionEditingController extends TextEditingController {
  NodeMentionEditingController({super.text});

  @override
  TextSpan buildTextSpan({
    required BuildContext context,
    TextStyle? style,
    required bool withComposing,
  }) {
    final base = style ?? const TextStyle();
    final spans = <InlineSpan>[];
    var index = 0;
    for (final match in mentionPattern.allMatches(text)) {
      if (match.start > index) {
        spans.add(TextSpan(text: text.substring(index, match.start)));
      }
      spans.add(
        TextSpan(
          text: match.group(0),
          style: const TextStyle(
            color: Color(0xFF79B8FF),
            decoration: TextDecoration.underline,
          ),
        ),
      );
      index = match.end;
    }
    if (index < text.length) {
      spans.add(TextSpan(text: text.substring(index)));
    }
    return TextSpan(style: base, children: spans);
  }
}

/// Renders a plain-text chat message with node mentions shown as links.
class NodeMentionText extends StatelessWidget {
  const NodeMentionText({super.key, required this.text, this.style});

  final String text;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) {
    final base =
        style ??
        const TextStyle(fontSize: 11, height: 1.45, color: Colors.white);
    final spans = <InlineSpan>[];
    var index = 0;
    for (final match in mentionPattern.allMatches(text)) {
      if (match.start > index) {
        spans.add(TextSpan(text: text.substring(index, match.start)));
      }
      final label = match.group(1)!;
      spans.add(
        TextSpan(
          text: label,
          style: base.copyWith(
            color: const Color(0xFF79B8FF),
            decoration: TextDecoration.underline,
          ),
        ),
      );
      index = match.end;
    }
    if (index < text.length) {
      spans.add(TextSpan(text: text.substring(index)));
    }
    return Text.rich(TextSpan(style: base, children: spans));
  }
}
