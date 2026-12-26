import 'dart:async';

import 'package:flutter/material.dart';

import 'models.dart';
import 'param_field.dart';

/// Editable task variable name with a picker for defined variables.
class TaskVariableNameField extends StatefulWidget {
  const TaskVariableNameField({
    super.key,
    required this.param,
    required this.variables,
    required this.onChanged,
  });

  final ParamReadModel param;
  final List<TaskVariableModel> variables;
  final ValueChanged<String> onChanged;

  @override
  State<TaskVariableNameField> createState() => _TaskVariableNameFieldState();
}

class _TaskVariableNameFieldState extends State<TaskVariableNameField> {
  late final TextEditingController _controller;
  final FocusNode _focus = FocusNode();
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: _displayValue());
  }

  String _displayValue() => widget.param.value?.toString() ?? '';

  @override
  void didUpdateWidget(covariant TaskVariableNameField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_focus.hasFocus && oldWidget.param.value != widget.param.value) {
      final next = _displayValue();
      if (next != _controller.text) {
        _controller
          ..text = next
          ..selection = TextSelection.collapsed(offset: next.length);
      }
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _controller.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _commit() {
    _debounce?.cancel();
    widget.onChanged(_controller.text.trim());
  }

  void _scheduleCommit() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 450), _commit);
  }

  Future<void> _pickVariable() async {
    final selected = await showDialog<String>(
      context: context,
      builder: (context) =>
          _TaskVariablePickerDialog(variables: widget.variables),
    );
    if (selected == null || selected.isEmpty) return;
    _debounce?.cancel();
    _controller
      ..text = selected
      ..selection = TextSelection.collapsed(offset: selected.length);
    widget.onChanged(selected);
  }

  @override
  Widget build(BuildContext context) {
    final param = widget.param;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ParamTitle(
          label: param.title?.trim().isNotEmpty == true ? param.title! : '参数名',
          description: param.description,
          required: param.required,
          typeLabel: paramShortType(param.type),
        ),
        const SizedBox(height: 4),
        Row(
          children: [
            Expanded(
              child: TextField(
                controller: _controller,
                focusNode: _focus,
                style: const TextStyle(fontSize: 12, fontFamily: 'monospace'),
                decoration: const InputDecoration(
                  isDense: true,
                  hintText: '输入参数名称',
                  border: OutlineInputBorder(),
                ),
                onChanged: (_) => _scheduleCommit(),
                onSubmitted: (_) => _commit(),
              ),
            ),
            IconButton(
              tooltip: '从任务输入参数中选择',
              visualDensity: VisualDensity.compact,
              onPressed: _pickVariable,
              icon: const Icon(Icons.format_list_bulleted, size: 16),
            ),
          ],
        ),
      ],
    );
  }
}

class _TaskVariablePickerDialog extends StatelessWidget {
  const _TaskVariablePickerDialog({required this.variables});

  final List<TaskVariableModel> variables;

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('选择任务输入参数'),
      content: SizedBox(
        width: 420,
        height: 360,
        child: variables.isEmpty
            ? const Center(
                child: Text(
                  '暂无任务输入参数；可直接输入名称，写入时会自动创建。',
                  style: TextStyle(fontSize: 12, color: Colors.white54),
                ),
              )
            : ListView.builder(
                itemCount: variables.length,
                itemBuilder: (context, index) {
                  final variable = variables[index];
                  final description = variable.description?.trim() ?? '';
                  return ListTile(
                    dense: true,
                    contentPadding: const EdgeInsets.symmetric(horizontal: 4),
                    title: Text(
                      variable.name,
                      style: const TextStyle(
                        fontSize: 12,
                        fontFamily: 'monospace',
                      ),
                    ),
                    subtitle: Text(
                      description.isEmpty
                          ? variable.valueType
                          : '${variable.valueType} · $description',
                      style: const TextStyle(
                        fontSize: 10,
                        color: Colors.white54,
                      ),
                    ),
                    onTap: () => Navigator.pop(context, variable.name),
                  );
                },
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
}
