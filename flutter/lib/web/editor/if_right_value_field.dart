import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import 'param_field.dart';

class IfRightValueField extends StatefulWidget {
  const IfRightValueField({
    super.key,
    required this.type,
    required this.value,
    required this.onChanged,
    required this.onInvalid,
    this.reference,
    this.referenceLabel,
    this.referenceType,
    this.onPickReference,
    this.onClearReference,
  });

  final String type;
  final Object? value;
  final ValueChanged<Object?> onChanged;
  final ValueChanged<String> onInvalid;
  final String? reference;
  final String? referenceLabel;
  final String? referenceType;
  final VoidCallback? onPickReference;
  final VoidCallback? onClearReference;

  @override
  State<IfRightValueField> createState() => IfRightValueFieldState();
}

class IfRightValueFieldState extends State<IfRightValueField> {
  late final TextEditingController _controller;
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: _text(widget.value));
  }

  @override
  void didUpdateWidget(covariant IfRightValueField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.value != oldWidget.value) {
      final next = _text(widget.value);
      if (next != _controller.text) _controller.text = next;
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _controller.dispose();
    super.dispose();
  }

  static String _text(Object? value) {
    if (value == null) return '';
    if (value is String) return value;
    try {
      return jsonEncode(value);
    } catch (_) {
      return value.toString();
    }
  }

  void _schedule() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), _commit);
  }

  void _commit() {
    final text = _controller.text;
    switch (widget.type) {
      case 'integer':
        final value = int.tryParse(text.trim());
        if (value == null) {
          widget.onInvalid('右值需要整数');
          return;
        }
        widget.onChanged(value);
      case 'number':
        final value = num.tryParse(text.trim());
        if (value == null) {
          widget.onInvalid('右值需要数字');
          return;
        }
        widget.onChanged(value);
      case 'array':
        try {
          final value = jsonDecode(text);
          if (value is! List) {
            widget.onInvalid('右值需要 JSON 数组，例如 ["A","B"]');
            return;
          }
          widget.onChanged(value);
        } catch (_) {
          widget.onInvalid('右值需要 JSON 数组，例如 ["A","B"]');
        }
      case 'object':
        try {
          final value = jsonDecode(text);
          if (value is! Map) {
            widget.onInvalid('右值需要 JSON 对象');
            return;
          }
          widget.onChanged(value);
        } catch (_) {
          widget.onInvalid('右值需要 JSON 对象');
        }
      default:
        widget.onChanged(text);
    }
  }

  Widget _header() {
    return Row(
      children: [
        const Expanded(
          child: ParamTitle(
            label: '右值',
            style: TextStyle(fontSize: 12, color: Colors.white70),
          ),
        ),
        if (widget.onPickReference != null)
          IconButton(
            tooltip: widget.reference == null ? '引用前序节点输出' : '更换右值引用',
            onPressed: widget.onPickReference,
            icon: const Icon(Icons.link, size: 15),
            visualDensity: VisualDensity.compact,
          ),
        if (widget.reference != null && widget.onClearReference != null)
          IconButton(
            tooltip: '清除引用',
            onPressed: widget.onClearReference,
            icon: const Icon(Icons.close, size: 14),
            visualDensity: VisualDensity.compact,
          ),
      ],
    );
  }

  Widget _referenceBox() {
    final type = widget.referenceType;
    return ParamRefChip(
      ref: widget.reference!,
      nodes: const [],
      label:
          '${widget.referenceLabel ?? widget.reference}'
          '${type == null ? '' : '  ·  $type'}',
      compact: true,
    );
  }

  @override
  Widget build(BuildContext context) {
    if (widget.reference != null && widget.reference!.isNotEmpty) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [_header(), const SizedBox(height: 3), _referenceBox()],
      );
    }
    if (widget.type == 'boolean') {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _header(),
          const SizedBox(height: 3),
          DropdownButtonFormField<bool>(
            initialValue: widget.value == true,
            isDense: true,
            decoration: const InputDecoration(
              isDense: true,
              border: OutlineInputBorder(),
            ),
            style: const TextStyle(fontSize: 12, color: Colors.white),
            dropdownColor: const Color(0xFF1A2028),
            items: const [
              DropdownMenuItem(value: true, child: Text('true')),
              DropdownMenuItem(value: false, child: Text('false')),
            ],
            onChanged: widget.onChanged,
          ),
        ],
      );
    }
    final hint = switch (widget.type) {
      'integer' => '整数',
      'number' => '数字',
      'array' => 'JSON 数组，例如 ["A","B"]',
      'object' => 'JSON 对象',
      'datetime' => '日期时间',
      _ => '文本',
    };
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _header(),
        const SizedBox(height: 3),
        TextField(
          controller: _controller,
          minLines: widget.type == 'array' || widget.type == 'object' ? 2 : 1,
          maxLines: widget.type == 'array' || widget.type == 'object' ? 6 : 1,
          style: TextStyle(
            fontSize: 12,
            fontFamily: widget.type == 'array' || widget.type == 'object'
                ? 'monospace'
                : null,
          ),
          decoration: InputDecoration(
            isDense: true,
            hintText: hint,
            border: const OutlineInputBorder(),
          ),
          onChanged: (_) => _schedule(),
          onSubmitted: (_) => _commit(),
        ),
      ],
    );
  }
}
