import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';
import 'param_field.dart';

/// One human-readable choice for a machine parameter value.
class ParamViewOption {
  const ParamViewOption({
    required this.value,
    required this.label,
    this.description,
  });

  final String value;
  final String label;
  final String? description;
}

/// Presentation projection of a ParamNode value.
///
/// ParamNode stores the stable machine value. This object carries what the
/// property panel should show, without writing display text back into storage.
class ParamView {
  const ParamView({
    required this.rawValue,
    required this.options,
    this.displayValue,
    this.error,
    this.helper,
  });

  final String rawValue;
  final String? displayValue;
  final List<ParamViewOption> options;
  final String? error;
  final String? helper;
}

class ParamViewContext {
  const ParamViewContext({
    required this.node,
    required this.param,
    this.task,
    this.workflow,
    this.api,
    this.models = const [],
  });

  final NodeReadModel node;
  final ParamReadModel param;
  final TaskSummary? task;
  final WorkflowReadModel? workflow;
  final DataMartenApi? api;
  final List<ModelOptionModel> models;
}

/// Translates one editor kind between raw ParamNode values and UI labels.
abstract class ParamViewResolver {
  String get editor;

  ParamView? resolve(ParamViewContext context) => null;

  Future<ParamView?> resolveAsync(ParamViewContext context) async {
    return resolve(context);
  }
}

/// Resolves a task variable name to its human description.
class VariableRefParamResolver extends ParamViewResolver {
  @override
  String get editor => 'variable-ref';

  @override
  ParamView? resolve(ParamViewContext context) {
    final task = context.task;
    if (task == null) return null;
    final raw = context.param.value?.toString() ?? '';
    final options = [
      for (final variable in task.variables)
        ParamViewOption(
          value: variable.name,
          label: variable.name,
          description: _variableDescription(variable),
        ),
    ];
    ParamViewOption? match;
    for (final option in options) {
      if (option.value == raw) {
        match = option;
        break;
      }
    }
    return ParamView(
      rawValue: raw,
      options: options,
      error: raw.isNotEmpty && match == null ? '参数不存在' : null,
    );
  }

  String? _variableDescription(TaskVariableModel variable) {
    final description = variable.description?.trim() ?? '';
    if (description.isEmpty || description == variable.name) return null;
    final prefix = '${variable.name} · ';
    if (description.startsWith(prefix)) {
      final rest = description.substring(prefix.length).trim();
      return rest.isEmpty ? null : rest;
    }
    return description;
  }
}

const ifOperatorLabels = <String, String>{
  'equals': '等于',
  'notEquals': '不等于',
  'greaterThan': '大于',
  'greaterThanOrEqual': '大于等于',
  'lessThan': '小于',
  'lessThanOrEqual': '小于等于',
  'contains': '包含',
  'notContains': '不包含',
  'startsWith': '以...开头',
  'endsWith': '以...结尾',
  'in': '在列表中',
  'notIn': '不在列表中',
  'isEmpty': '为空',
  'isNotEmpty': '不为空',
  'isNull': '为空值',
  'isNotNull': '不为空值',
  'isTrue': '为 true',
  'isFalse': '为 false',
  'lengthEquals': '长度等于',
  'lengthNotEquals': '长度不等于',
  'lengthGreaterThan': '长度大于',
  'lengthGreaterThanOrEqual': '长度大于等于',
  'lengthLessThan': '长度小于',
  'lengthLessThanOrEqual': '长度小于等于',
};

String ifOperatorLabel(String operator) =>
    ifOperatorLabels[operator] ?? operator;

bool ifOperatorNeedsRight(String operator) {
  return !const {
    'isEmpty',
    'isNotEmpty',
    'isNull',
    'isNotNull',
    'isTrue',
    'isFalse',
  }.contains(operator);
}

List<String> ifOperatorsForType(String? type) {
  switch (type) {
    case 'string':
      return const [
        'equals',
        'notEquals',
        'contains',
        'notContains',
        'startsWith',
        'endsWith',
        'isEmpty',
        'isNotEmpty',
        'isNull',
        'isNotNull',
      ];
    case 'integer':
    case 'number':
    case 'datetime':
      return const [
        'equals',
        'notEquals',
        'greaterThan',
        'greaterThanOrEqual',
        'lessThan',
        'lessThanOrEqual',
        'isNull',
        'isNotNull',
      ];
    case 'boolean':
      return const ['equals', 'notEquals', 'isNull', 'isNotNull'];
    case 'array':
      return const [
        'isEmpty',
        'isNotEmpty',
        'lengthEquals',
        'lengthNotEquals',
        'lengthGreaterThan',
        'lengthGreaterThanOrEqual',
        'lengthLessThan',
        'lengthLessThanOrEqual',
        'isNull',
        'isNotNull',
      ];
    case 'object':
      return const ['isEmpty', 'isNotEmpty', 'isNull', 'isNotNull'];
    default:
      return const [
        'equals',
        'notEquals',
        'isEmpty',
        'isNotEmpty',
        'isNull',
        'isNotNull',
      ];
  }
}

/// Resolves IF comparison operators to Chinese labels.
class IfOperatorParamResolver extends ParamViewResolver {
  static const _labels = <String, String>{
    'equals': '等于',
    'notEquals': '不等于',
    'greaterThan': '大于',
    'greaterThanOrEqual': '大于等于',
    'lessThan': '小于',
    'lessThanOrEqual': '小于等于',
    'contains': '包含',
    'notContains': '不包含',
    'startsWith': '以...开头',
    'endsWith': '以...结尾',
    'in': '在列表中',
    'notIn': '不在列表中',
    'isEmpty': '为空',
    'isNotEmpty': '不为空',
    'isNull': '为空值',
    'isNotNull': '不为空值',
    'isTrue': '为 true',
    'isFalse': '为 false',
  };

  @override
  String get editor => 'if-operator';

  @override
  ParamView? resolve(ParamViewContext context) {
    final raw = context.param.value?.toString() ?? 'equals';
    final options = [
      for (final value in context.param.options)
        ParamViewOption(value: value, label: _labels[value] ?? value),
    ];
    ParamViewOption? match;
    for (final option in options) {
      if (option.value == raw) {
        match = option;
        break;
      }
    }
    return ParamView(
      rawValue: raw,
      displayValue: match?.label,
      options: options,
      helper: '选择比较方式；为空/为空值类判断不需要右值',
    );
  }
}

/// Resolves a provider/model pair to one human-readable choice.
class ModelRefParamResolver extends ParamViewResolver {
  @override
  String get editor => 'model';

  @override
  ParamView? resolve(ParamViewContext context) {
    final model = context.param.value?.toString() ?? '';
    final provider =
        context.node.input.child('provider')?.value?.toString() ?? '';
    final raw = model.isEmpty ? '' : '$provider::$model';
    final options = <ParamViewOption>[
      const ParamViewOption(
        value: '',
        label: '自动选择默认模型',
        description: '使用第一个可用模型',
      ),
      for (final item in context.models)
        ParamViewOption(
          value: '${item.provider}::${item.id}',
          label: item.name,
          description: '${item.provider} / ${item.id}',
        ),
    ];
    ParamViewOption? match;
    for (final option in options) {
      if (option.value == raw) {
        match = option;
        break;
      }
    }
    return ParamView(
      rawValue: raw,
      displayValue: match?.label,
      options: options,
      error: raw.isNotEmpty && match == null && context.models.isNotEmpty
          ? '模型不在当前运行时目录中'
          : null,
      helper: '选择后同时保存 provider 与 model；未选择时自动使用第一个可用模型',
    );
  }
}

/// Resolves a task table id to its display name.
class TableRefParamResolver extends ParamViewResolver {
  @override
  String get editor => 'table';

  @override
  Future<ParamView?> resolveAsync(ParamViewContext context) async {
    final api = context.api;
    final task = context.task;
    if (api == null || task == null) return null;
    final raw = context.param.value?.toString() ?? '';
    final tables = await api.listTaskTables(task.id);
    final options = [
      for (final table in tables)
        ParamViewOption(
          value: table.id,
          label: table.displayName,
          description: '${table.fields.length} 个字段',
        ),
    ];
    ParamViewOption? match;
    for (final option in options) {
      if (option.value == raw) {
        match = option;
        break;
      }
    }
    return ParamView(
      rawValue: raw,
      displayValue: match?.label,
      options: options,
      error: raw.isNotEmpty && match == null ? '数据表不存在' : null,
      helper: '显示表名，保存稳定表 ID',
    );
  }
}

/// Resolves a child workflow reference by stable workflowId.
class WorkflowRefParamResolver extends ParamViewResolver {
  @override
  String get editor => 'workflow-ref';

  @override
  ParamView? resolve(ParamViewContext context) {
    final task = context.task;
    final workflow = context.workflow;
    if (task == null || workflow == null) return null;
    final raw = context.param.value?.toString() ?? '';
    final options = [
      for (final item in task.workflows)
        if (item.id != workflow.workflowId)
          ParamViewOption(value: item.id, label: item.name),
    ];
    ParamViewOption? match;
    for (final option in options) {
      if (option.value == raw) {
        match = option;
        break;
      }
    }
    String? error;
    if (raw.isNotEmpty && match == null) {
      error = raw == workflow.workflowId ? '当前流程不能作为子流程' : '引用的流程不存在';
    }
    return ParamView(
      rawValue: raw,
      displayValue: match?.label,
      options: options,
      error: error,
      helper: '显示流程名称，保存稳定 workflowId',
    );
  }
}

/// Registry keeps the property panel independent of concrete node types.
class ParamViewRegistry {
  static final List<ParamViewResolver> _resolvers = [
    WorkflowRefParamResolver(),
    VariableRefParamResolver(),
    TableRefParamResolver(),
    ModelRefParamResolver(),
    IfOperatorParamResolver(),
  ];

  static ParamView? resolve({
    required String editor,
    required NodeReadModel node,
    required ParamReadModel param,
    TaskSummary? task,
    WorkflowReadModel? workflow,
    DataMartenApi? api,
    List<ModelOptionModel> models = const [],
  }) {
    final context = ParamViewContext(
      node: node,
      param: param,
      task: task,
      workflow: workflow,
      api: api,
      models: models,
    );
    for (final resolver in _resolvers) {
      if (resolver.editor != editor) continue;
      return resolver.resolve(context);
    }
    return null;
  }

  static Future<ParamView?> resolveAsync({
    required String editor,
    required NodeReadModel node,
    required ParamReadModel param,
    TaskSummary? task,
    WorkflowReadModel? workflow,
    DataMartenApi? api,
    List<ModelOptionModel> models = const [],
  }) async {
    final context = ParamViewContext(
      node: node,
      param: param,
      task: task,
      workflow: workflow,
      api: api,
      models: models,
    );
    for (final resolver in _resolvers) {
      if (resolver.editor != editor) continue;
      return resolver.resolveAsync(context);
    }
    return null;
  }
}

/// Property-panel control driven entirely by a [ParamView].
class ParamViewSelect extends StatelessWidget {
  const ParamViewSelect({
    super.key,
    required this.label,
    required this.view,
    required this.onChanged,
    this.required = false,
    this.typeLabel,
    this.trailing,
  });

  final String label;
  final ParamView view;
  final ValueChanged<String> onChanged;
  final bool required;
  final String? typeLabel;
  final Widget? trailing;

  String _optionText(ParamViewOption option) {
    final description = option.description?.trim() ?? '';
    if (description.isEmpty || description == option.label) {
      return option.label;
    }
    if (description.startsWith('${option.label} · ')) return description;
    return '${option.label} · $description';
  }

  @override
  Widget build(BuildContext context) {
    final selected = view.options.any((option) => option.value == view.rawValue)
        ? view.rawValue
        : null;
    final content = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ParamTitle(
          label: label,
          description: view.helper,
          required: required,
          typeLabel: typeLabel,
        ),
        const SizedBox(height: 3),
        ParamFieldShell(
          trailing: trailing,
          value: DropdownButtonFormField<String>(
            initialValue: selected,
            isExpanded: true,
            decoration: const InputDecoration(
              isDense: true,
              border: InputBorder.none,
              contentPadding: EdgeInsets.symmetric(horizontal: 4, vertical: 8),
            ),
            style: const TextStyle(fontSize: 12, color: Colors.white),
            dropdownColor: const Color(0xFF1A2028),
            hint: const Text(
              '请选择',
              style: TextStyle(fontSize: 11, color: Colors.white38),
            ),
            items: [
              for (final option in view.options)
                DropdownMenuItem(
                  value: option.value,
                  child: Text(
                    _optionText(option),
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 11, color: Colors.white),
                  ),
                ),
            ],
            onChanged: (value) {
              if (value != null) onChanged(value);
            },
          ),
        ),
        if (view.displayValue != null)
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(
              '当前：${view.displayValue}',
              style: const TextStyle(fontSize: 9, color: Colors.white54),
            ),
          ),
        if (view.helper != null)
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(
              view.helper!,
              style: const TextStyle(fontSize: 9, color: Colors.white38),
            ),
          ),
        if (view.error != null)
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(
              view.error!,
              style: const TextStyle(fontSize: 9, color: Color(0xFFF85149)),
            ),
          ),
      ],
    );
    return Padding(padding: const EdgeInsets.only(bottom: 8), child: content);
  }
}
