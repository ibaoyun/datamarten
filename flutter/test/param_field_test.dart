import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:datamarten_web_editor/web/editor/models.dart';
import 'package:datamarten_web_editor/web/editor/param_field.dart';

ParamReadModel _param(String name, {String type = 'string', String? editor}) {
  return ParamReadModel(
    name: name,
    type: type,
    children: const <ParamReadModel>[],
    editor: editor,
  );
}

NodeReadModel _node(String typeKey) {
  const empty = ParamReadModel(
    name: 'root',
    type: 'object',
    children: <ParamReadModel>[],
  );
  return NodeReadModel(
    id: 'node',
    typeKey: typeKey,
    title: '',
    version: 1,
    input: empty,
    output: empty,
    properties: empty,
    errorAction: 'pause',
    resumeAction: 'rerunCurrent',
  );
}

void main() {
  test('ParamValueCodec parses typed values', () {
    expect(ParamValueCodec.parse('integer', '42'), 42);
    expect(ParamValueCodec.parse('boolean', 'true'), true);
    expect(ParamValueCodec.parse('array', '[1,2]'), [1, 2]);
    expect(ParamValueCodec.parse('string', '42'), '42');
    expect(ParamValueCodec.parse('integer', ''), isNull);
  });

  test('ParamEditorResolver maps node/parameter metadata', () {
    expect(
      ParamEditorResolver.resolve(
        _node('data.table_write'),
        _param('rows', type: 'array'),
      ),
      'table-rows',
    );
    expect(
      ParamEditorResolver.resolve(
        _node('data.table_write'),
        _param('keyFields', type: 'array'),
      ),
      'key-fields',
    );
    expect(
      ParamEditorResolver.resolve(_node('workflow.run'), _param('workflow')),
      'workflow-ref',
    );
    expect(
      ParamEditorResolver.resolve(
        _node('http.request'),
        _param('json', type: 'object'),
      ),
      'json',
    );
    expect(
      ParamEditorResolver.resolve(
        _node('custom.node'),
        _param('value', editor: 'custom-editor'),
      ),
      'custom-editor',
    );
  });

  test('paramRefLabel resolves node titles and field titles', () {
    const output = ParamReadModel(
      name: 'output',
      type: 'object',
      children: <ParamReadModel>[
        ParamReadModel(
          name: 'row',
          title: '数据行',
          type: 'object',
          children: <ParamReadModel>[],
        ),
      ],
    );
    final node = NodeReadModel(
      id: 'read-node',
      typeKey: 'data.table_read',
      title: '读取单条',
      version: 1,
      input: output,
      output: output,
      properties: output,
      errorAction: 'pause',
      resumeAction: 'rerunCurrent',
    );
    expect(
      paramRefLabel('#read-node/output/row', nodes: [node]),
      '读取单条 / row（数据行）',
    );
    expect(
      paramRefLabel(
        '#__vars/start_url',
        nodes: const [],
        variables: const [
          TaskVariableModel(name: 'start_url', valueType: 'string'),
        ],
      ),
      '任务输入参数 / start_url',
    );
  });

  testWidgets('ParamTitle renders chevron, required marker and tooltip', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: ParamTitle(
            label: '目标流程',
            description: '选择目标流程',
            required: true,
          ),
        ),
      ),
    );
    expect(find.text('» 目标流程 *'), findsOneWidget);
    expect(find.byType(Tooltip), findsOneWidget);
  });

  testWidgets('ParamFieldShell renders wrapped value', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 320,
            child: ParamFieldShell(value: Text('10')),
          ),
        ),
      ),
    );
    expect(find.text('10'), findsOneWidget);
  });
}
