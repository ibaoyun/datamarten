import 'package:flutter_test/flutter_test.dart';
import 'package:datamarten_web_editor/web/editor/canvas.dart';
import 'package:datamarten_web_editor/web/editor/models.dart';

NodeReadModel _workflowRun({String? workflowId, String? ref}) {
  final workflow = ParamReadModel(
    name: 'workflow',
    type: 'string',
    value: workflowId,
    ref: ref,
    children: const <ParamReadModel>[],
  );
  final input = ParamReadModel(
    name: 'input',
    type: 'object',
    children: <ParamReadModel>[workflow],
  );
  const empty = ParamReadModel(
    name: 'empty',
    type: 'object',
    children: <ParamReadModel>[],
  );
  return NodeReadModel(
    id: 'node-run',
    typeKey: 'workflow.run',
    title: '运行流程',
    version: 1,
    input: input,
    output: empty,
    properties: empty,
    errorAction: 'pause',
    resumeAction: 'rerunCurrent',
  );
}

void main() {
  test('workflowRunSubtitle shows target workflow name', () {
    const names = <String, String>{
      'wf-detail': '详情流程',
      'wf-list': '列表流程',
    };
    expect(
      workflowRunSubtitle(_workflowRun(workflowId: 'wf-detail'), names),
      '目标流程：详情流程',
    );
    expect(
      workflowRunSubtitle(_workflowRun(ref: 'wf-list'), names),
      '目标流程：列表流程',
    );
  });

  test('workflowRunSubtitle falls back to id or unselected label', () {
    const names = <String, String>{'wf-detail': '详情流程'};
    expect(
      workflowRunSubtitle(_workflowRun(workflowId: 'wf-missing'), names),
      '目标流程：wf-missing',
    );
    expect(workflowRunSubtitle(_workflowRun(), names), '目标流程：未选择');
  });
}
