import 'package:flutter/material.dart';

/// Small Markdown renderer for assistant prose: headings, lists, code fences,
/// tables and inline bold/code. Avoids adding a full Markdown dependency.
class AuthoringMarkdown extends StatelessWidget {
  const AuthoringMarkdown({super.key, required this.text});

  final String text;

  static final RegExp _inlinePattern = RegExp(
    r'(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))',
  );

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: _blocks(),
    );
  }

  List<Widget> _blocks() {
    final lines = text.replaceAll('\r\n', '\n').split('\n');
    final result = <Widget>[];
    final code = StringBuffer();
    var inCode = false;
    void flushCode() {
      final source = code.toString().trimRight();
      code.clear();
      if (source.isEmpty) return;
      result.add(
        Container(
          width: double.infinity,
          margin: const EdgeInsets.only(bottom: 5),
          padding: const EdgeInsets.all(7),
          decoration: BoxDecoration(
            color: const Color(0xFF0B0F14),
            borderRadius: BorderRadius.circular(5),
            border: Border.all(color: Colors.white10),
          ),
          child: Text(
            source,
            style: const TextStyle(
              fontSize: 9,
              height: 1.35,
              fontFamily: 'monospace',
              color: Color(0xFF9CDCFE),
            ),
          ),
        ),
      );
    }

    for (final raw in lines) {
      final line = raw.trimRight();
      if (line.trimLeft().startsWith('```')) {
        if (inCode) flushCode();
        inCode = !inCode;
        continue;
      }
      if (inCode) {
        code.writeln(line);
        continue;
      }
      if (line.trim().isEmpty) {
        result.add(const SizedBox(height: 3));
        continue;
      }
      final heading = RegExp(r'^(#{1,3})\s+(.*)$').firstMatch(line);
      if (heading != null) {
        final level = heading.group(1)!.length;
        result.add(
          Padding(
            padding: const EdgeInsets.only(bottom: 3),
            child: Text(
              heading.group(2)!,
              style: TextStyle(
                fontSize: level == 1 ? 13 : (level == 2 ? 12 : 11),
                fontWeight: FontWeight.w600,
                color: Colors.white,
              ),
            ),
          ),
        );
        continue;
      }
      if (line.trimLeft().startsWith('|')) {
        result.add(
          Padding(
            padding: const EdgeInsets.only(bottom: 1),
            child: Text(
              line,
              style: const TextStyle(
                fontSize: 9,
                height: 1.3,
                fontFamily: 'monospace',
                color: Colors.white54,
              ),
            ),
          ),
        );
        continue;
      }
      final bullet = RegExp(r'^\s*[-*]\s+(.*)$').firstMatch(line);
      if (bullet != null) {
        result.add(_bullet(bullet.group(1)!));
        continue;
      }
      final numbered = RegExp(r'^\s*(\d+)\.\s+(.*)$').firstMatch(line);
      if (numbered != null) {
        result.add(_bullet('${numbered.group(1)}. ${numbered.group(2)}'));
        continue;
      }
      result.add(
        Padding(
          padding: const EdgeInsets.only(bottom: 2),
          child: SelectableText.rich(
            TextSpan(children: _inline(line)),
            style: const TextStyle(
              fontSize: 11,
              height: 1.45,
              color: Colors.white70,
            ),
          ),
        ),
      );
    }
    if (inCode) flushCode();
    return result;
  }

  Widget _bullet(String value) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 2, left: 2),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            '• ',
            style: TextStyle(fontSize: 11, color: Colors.white38),
          ),
          Expanded(
            child: SelectableText.rich(
              TextSpan(children: _inline(value)),
              style: const TextStyle(
                fontSize: 11,
                height: 1.4,
                color: Colors.white70,
              ),
            ),
          ),
        ],
      ),
    );
  }

  List<InlineSpan> _inline(String value) {
    final spans = <InlineSpan>[];
    var index = 0;
    for (final match in _inlinePattern.allMatches(value)) {
      if (match.start > index) {
        spans.add(TextSpan(text: value.substring(index, match.start)));
      }
      final token = match.group(0)!;
      if (token.startsWith('**') && token.endsWith('**')) {
        spans.add(
          TextSpan(
            text: token.substring(2, token.length - 2),
            style: const TextStyle(
              fontWeight: FontWeight.w600,
              color: Colors.white,
            ),
          ),
        );
      } else if (token.startsWith('`') && token.endsWith('`')) {
        spans.add(
          TextSpan(
            text: token.substring(1, token.length - 1),
            style: const TextStyle(
              fontFamily: 'monospace',
              color: Color(0xFF9CDCFE),
              backgroundColor: Color(0x1AFFFFFF),
            ),
          ),
        );
      } else {
        final link = RegExp(r'^\[([^\]]+)\]\(([^)]+)\)$').firstMatch(token);
        spans.add(
          TextSpan(
            text: link?.group(1) ?? token,
            style: link == null
                ? null
                : const TextStyle(
                    color: Color(0xFF79B8FF),
                    decoration: TextDecoration.underline,
                  ),
          ),
        );
      }
      index = match.end;
    }
    if (index < value.length) {
      spans.add(TextSpan(text: value.substring(index)));
    }
    return spans;
  }
}
