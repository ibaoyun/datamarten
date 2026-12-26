import 'dart:async';

import 'package:flutter/material.dart';

import 'models.dart';
import 'param_field.dart';

const htmlPreserveCommonTags = <String>[
  'div',
  'span',
  'p',
  'a',
  'img',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'em',
  'b',
  'i',
  'br',
  'hr',
  'pre',
  'code',
  'article',
  'section',
  'main',
  'figure',
  'figcaption',
];

/// Comma-separated HTML tag list with common-tag chips and custom input.
class HtmlTagListField extends StatefulWidget {
  const HtmlTagListField({
    super.key,
    required this.param,
    required this.commonTags,
    required this.onChanged,
  });

  final ParamReadModel param;
  final List<String> commonTags;
  final ValueChanged<String> onChanged;

  @override
  State<HtmlTagListField> createState() => _HtmlTagListFieldState();
}

class _HtmlTagListFieldState extends State<HtmlTagListField> {
  late final Set<String> _selected;
  late final TextEditingController _custom;
  final FocusNode _focus = FocusNode();
  Timer? _debounce;

  static List<String> _split(String raw) {
    final seen = <String>{};
    final result = <String>[];
    for (final part in raw.replaceAll('，', ',').split(',')) {
      final tag = part.trim().toLowerCase().replaceAll(RegExp(r'^<|>$'), '');
      if (tag.isNotEmpty && seen.add(tag)) result.add(tag);
    }
    return result;
  }

  @override
  void initState() {
    super.initState();
    final tags = _split(widget.param.value?.toString() ?? '');
    _selected = {
      for (final tag in tags)
        if (widget.commonTags.contains(tag)) tag,
    };
    _custom = TextEditingController(
      text: [
        for (final tag in tags)
          if (!widget.commonTags.contains(tag)) tag,
      ].join(','),
    );
  }

  @override
  void didUpdateWidget(covariant HtmlTagListField oldWidget) {
    super.didUpdateWidget(oldWidget);
    final nextValue = widget.param.value?.toString() ?? '';
    final oldValue = oldWidget.param.value?.toString() ?? '';
    if (nextValue == oldValue || _focus.hasFocus) return;
    final tags = _split(nextValue);
    _selected
      ..clear()
      ..addAll([
        for (final tag in tags)
          if (widget.commonTags.contains(tag)) tag,
      ]);
    final nextCustom = [
      for (final tag in tags)
        if (!widget.commonTags.contains(tag)) tag,
    ].join(',');
    if (nextCustom != _custom.text) {
      _custom.text = nextCustom;
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _custom.dispose();
    _focus.dispose();
    super.dispose();
  }

  List<String> _combinedTags() {
    final seen = <String>{};
    final tags = <String>[];
    for (final tag in widget.commonTags) {
      if (_selected.contains(tag) && seen.add(tag)) tags.add(tag);
    }
    for (final tag in _split(_custom.text)) {
      if (seen.add(tag)) tags.add(tag);
    }
    return tags;
  }

  void _commit() {
    _debounce?.cancel();
    widget.onChanged(_combinedTags().join(','));
  }

  void _scheduleCommit() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), _commit);
  }

  void _toggle(String tag) {
    setState(() {
      if (!_selected.remove(tag)) _selected.add(tag);
    });
    _commit();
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
                : param.name,
            description: param.description,
            required: param.required,
            typeLabel: paramShortType(param.type),
          ),
          const SizedBox(height: 4),
          Wrap(
            spacing: 5,
            runSpacing: 5,
            children: [
              for (final tag in widget.commonTags)
                _tagChip(tag, _selected.contains(tag)),
            ],
          ),
          const SizedBox(height: 6),
          TextField(
            controller: _custom,
            focusNode: _focus,
            style: const TextStyle(fontSize: 11),
            decoration: const InputDecoration(
              isDense: true,
              hintText: '其他标签（逗号分隔）',
              border: OutlineInputBorder(),
            ),
            onChanged: (_) => _scheduleCommit(),
            onSubmitted: (_) => _commit(),
          ),
        ],
      ),
    );
  }

  Widget _tagChip(String tag, bool selected) {
    return InkWell(
      borderRadius: BorderRadius.circular(4),
      onTap: () => _toggle(tag),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
        decoration: BoxDecoration(
          color: selected
              ? const Color(0xFF1F6FEB).withValues(alpha: 0.25)
              : const Color(0xFF141D26),
          borderRadius: BorderRadius.circular(4),
          border: Border.all(
            color: selected
                ? const Color(0xFF58A6FF).withValues(alpha: 0.7)
                : Colors.white12,
          ),
        ),
        child: Text(
          tag,
          style: TextStyle(
            fontSize: 10,
            fontFamily: 'monospace',
            color: selected ? const Color(0xFF9DB7D9) : Colors.white54,
          ),
        ),
      ),
    );
  }
}
