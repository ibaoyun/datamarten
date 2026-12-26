import 'dart:async';

import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';
import 'param_field.dart';

/// Renders the child workflow's start-node parameters as editable inputs.
///
/// Values live under the run node's `variables` ParamNode tree, so each value
/// may be a static value or a reference to an upstream node output.
class SubflowParamsField extends StatefulWidget {
  const SubflowParamsField({
    super.key,
    required this.api,
    required this.taskId,
    required this.workflowId,
    required this.variablesParam,
    required this.referenceNodes,
    required this.taskVariables,
    required this.onPickRef,
    required this.onChanged,
    this.onWorkflowLoaded,
    this.onParentRef,
    this.onClearParentRef,
  });

  final DataMartenApi api;
  final String taskId;
  final String workflowId;
  final ParamReadModel variablesParam;
  final List<NodeReadModel> referenceNodes;
  final List<TaskVariableModel> taskVariables;
  final Future<String?> Function() onPickRef;
  final ValueChanged<List<Map<String, Object?>>> onChanged;
  final Future<void> Function(
    WorkflowReadModel workflow,
    List<Map<String, Object?>>? syncedVariables,
  )?
  onWorkflowLoaded;
  final ValueChanged<String>? onParentRef;
  final VoidCallback? onClearParentRef;

  @override
  State<SubflowParamsField> createState() => _SubflowParamsFieldState();
}

class _SubflowParamRow {
  _SubflowParamRow({
    required this.param,
    required this.valueController,
    this.ref,
  });

  final ParamReadModel param;
  final TextEditingController valueController;
  String? ref;

  void dispose() {
    valueController.dispose();
  }
}

class _SubflowRowDraft {
  const _SubflowRowDraft({required this.ref, required this.text});

  final String? ref;
  final String text;
}

class _SubflowParamsFieldState extends State<SubflowParamsField> {
  List<ParamReadModel> _params = const [];
  final Map<String, _SubflowParamRow> _rows = {};
  bool _loading = true;
  String? _error;
  Timer? _debounce;
  int _loadGeneration = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(SubflowParamsField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.workflowId != widget.workflowId) {
      _disposeRows();
      _load();
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _disposeRows();
    super.dispose();
  }

  void _disposeRows() {
    for (final row in _rows.values) {
      row.dispose();
    }
    _rows.clear();
  }

  Future<void> _load() async {
    final generation = ++_loadGeneration;
    final drafts = {
      for (final entry in _rows.entries)
        entry.key: _SubflowRowDraft(
          ref: entry.value.ref,
          text: entry.value.valueController.text,
        ),
    };
    _debounce?.cancel();
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final workflow = await widget.api.getWorkflow(
        widget.taskId,
        widget.workflowId,
        fresh: true,
      );
      final start = workflow.nodes.where(
        (node) => node.typeKey == 'flow.start',
      );
      final params = workflow.inputParams.isNotEmpty
          ? workflow.inputParams
          : start.isEmpty
          ? const <ParamReadModel>[]
          : start.first.input.children;
      if (!mounted || generation != _loadGeneration) return;
      setState(() {
        _params = params;
        _disposeRows();
        _buildRows(drafts);
        _loading = false;
      });
      final syncedVariables = _needsSync() ? _buildChildren() : null;
      await widget.onWorkflowLoaded?.call(workflow, syncedVariables);
    } catch (error) {
      if (!mounted || generation != _loadGeneration) return;
      setState(() {
        _error = error.toString();
        _loading = false;
      });
    }
  }

  void _buildRows([Map<String, _SubflowRowDraft> drafts = const {}]) {
    final existingChildren = {
      for (final child in widget.variablesParam.children) child.name: child,
    };
    final rawValue = widget.variablesParam.value;
    final values = rawValue is Map ? rawValue : const <String, dynamic>{};
    for (final param in _params) {
      final draft = drafts[param.name];
      final child = existingChildren[param.name];
      final value = child?.value ?? values[param.name] ?? param.defaultValue;
      _rows[param.name] = _SubflowParamRow(
        param: param,
        valueController: TextEditingController(
          text: draft?.text ?? ParamValueCodec.format(value),
        ),
        ref: draft?.ref ?? child?.ref,
      );
    }
  }

  bool _needsSync() {
    if (widget.variablesParam.ref != null) return false;
    final existing = widget.variablesParam.children;
    final rawValue = widget.variablesParam.value;
    // Object/array children are authoritative over a legacy root literal.
    if (rawValue is Map || rawValue is List) return true;
    if (existing.length != _params.length) return true;
    for (var index = 0; index < _params.length; index += 1) {
      final child = existing[index];
      final param = _params[index];
      if (child.name != param.name ||
          child.type != param.type ||
          child.required != param.required ||
          (child.title ?? '') != (param.title ?? '') ||
          (child.description ?? '') != (param.description ?? '')) {
        return true;
      }
    }
    return false;
  }

  Object? _parse(ParamReadModel param, String text) {
    return ParamValueCodec.parse(param.type, text);
  }

  void _scheduleCommit() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), _commit);
  }

  List<Map<String, Object?>> _buildChildren() {
    final existingIds = {
      for (final child in widget.variablesParam.children)
        if (child.id != null) child.name: child.id!,
    };
    final children = <Map<String, Object?>>[];
    for (final param in _params) {
      final row = _rows[param.name];
      if (row == null) continue;
      children.add({
        'id':
            existingIds[param.name] ?? '${widget.workflowId}-var-${param.name}',
        'name': param.name,
        'valueType': param.type,
        if (param.title != null) 'title': param.title,
        if (param.description != null) 'description': param.description,
        if (param.required) 'required': true,
        if (param.defaultValue != null) 'defaultValue': param.defaultValue,
        'children': <Object?>[],
        if (row.ref != null)
          'ref': row.ref
        else
          'value': _parse(param, row.valueController.text),
      });
    }
    return children;
  }

  void _commit() {
    widget.onChanged(_buildChildren());
  }

  Future<void> _pickRef(_SubflowParamRow row) async {
    final ref = await widget.onPickRef();
    if (ref == null || ref.isEmpty) return;
    setState(() => row.ref = ref);
    _commit();
  }

  Future<void> _pickParentRef() async {
    final ref = await widget.onPickRef();
    if (ref == null || ref.isEmpty) return;
    widget.onParentRef?.call(ref);
  }

  void _clearRef(_SubflowParamRow row) {
    setState(() => row.ref = null);
    _commit();
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Padding(
        padding: EdgeInsets.only(bottom: 8),
        child: Text(
          '加载子流程参数…',
          style: TextStyle(fontSize: 10, color: Colors.white38),
        ),
      );
    }
    final canParentRef =
        widget.variablesParam.ref == null &&
        _rows.values.every(
          (row) => row.ref == null && row.valueController.text.trim().isEmpty,
        );
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: ParamTitle(
                  label: '流程参数',
                  typeLabel: paramShortType('object'),
                  style: const TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: Colors.white,
                  ),
                ),
              ),
              IconButton(
                tooltip: '刷新流程参数',
                visualDensity: VisualDensity.compact,
                onPressed: () => unawaited(_load()),
                icon: const Icon(Icons.refresh, size: 16),
              ),
              if (canParentRef)
                IconButton(
                  tooltip: '引用整个流程参数对象',
                  visualDensity: VisualDensity.compact,
                  onPressed: _pickParentRef,
                  icon: const Icon(Icons.link, size: 16),
                ),
            ],
          ),
          Padding(
            padding: const EdgeInsets.only(left: 12),
            child: _error != null
                ? Text(
                    _error!,
                    style: const TextStyle(
                      fontSize: 10,
                      color: Color(0xFFF85149),
                    ),
                  )
                : _params.isEmpty
                ? const Text(
                    '目标流程未定义输入参数；请到该流程属性中配置。',
                    style: TextStyle(fontSize: 10, color: Colors.white38),
                  )
                : widget.variablesParam.ref != null
                ? _buildParentRef(widget.variablesParam.ref!)
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      for (final param in _params)
                        Padding(
                          padding: const EdgeInsets.only(top: 6),
                          child: _buildField(param),
                        ),
                    ],
                  ),
          ),
        ],
      ),
    );
  }

  Widget _buildParentRef(String ref) {
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: ParamRefChip(
        ref: ref,
        nodes: widget.referenceNodes,
        variables: widget.taskVariables,
        onEdit: _pickParentRef,
        onClear: widget.onClearParentRef,
      ),
    );
  }

  Widget _buildField(ParamReadModel param) {
    final row = _rows[param.name];
    if (row == null) return const SizedBox.shrink();
    final title = param.title?.trim();
    final label = title != null && title.isNotEmpty ? title : param.name;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ParamTitle(
          label: label,
          description: param.description,
          required: param.required,
          typeLabel: paramShortType(param.type),
          style: const TextStyle(fontSize: 10, color: Colors.white70),
        ),
        const SizedBox(height: 2),
        Row(
          children: [
            Expanded(
              child: row.ref == null
                  ? TextFormField(
                      key: ValueKey('${widget.workflowId}:${param.name}'),
                      controller: row.valueController,
                      style: const TextStyle(fontSize: 11),
                      decoration: InputDecoration(
                        isDense: true,
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 7,
                        ),
                        border: const OutlineInputBorder(),
                        hintText: param.description,
                        hintStyle: const TextStyle(
                          fontSize: 10,
                          color: Colors.white30,
                        ),
                      ),
                      onChanged: (_) => _scheduleCommit(),
                    )
                  : ParamRefChip(
                      ref: row.ref!,
                      nodes: widget.referenceNodes,
                      variables: widget.taskVariables,
                      compact: true,
                    ),
            ),
            IconButton(
              tooltip: row.ref == null ? '引用前序节点输出' : '更换引用',
              onPressed: () => _pickRef(row),
              icon: Icon(
                row.ref == null ? Icons.link : Icons.link_off,
                size: 15,
              ),
              visualDensity: VisualDensity.compact,
            ),
            if (row.ref != null)
              IconButton(
                tooltip: '清除引用',
                onPressed: () => _clearRef(row),
                icon: const Icon(Icons.close, size: 14),
                visualDensity: VisualDensity.compact,
              ),
          ],
        ),
      ],
    );
  }
}
