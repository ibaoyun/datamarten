/// Read-model types for the DataMarten Web editor.
///
/// These mirror the JSON returned by the runtime `/v1` API. They intentionally
/// contain no Flutter dependency so parsing stays easy to test and reuse.
library;

Map<String, dynamic> _map(Object? value) =>
    value is Map<String, dynamic> ? value : <String, dynamic>{};

List<dynamic> _list(Object? value) =>
    value is List<dynamic> ? value : const <dynamic>[];

String _str(Object? value) => value is String ? value : '';
String? _maybeStr(Object? value) =>
    value is String && value.isNotEmpty ? value : null;
int _int(Object? value) => value is num ? value.toInt() : 0;
bool _bool(Object? value) => value == true;

/// One domain event delivered by the backend SSE stream.
class DomainEventModel {
  const DomainEventModel({
    required this.seq,
    required this.type,
    required this.version,
    required this.payload,
    this.taskId,
    this.workflowId,
    this.tableId,
    this.at,
  });

  final int seq;
  final String type;
  final int version;
  final Map<String, dynamic> payload;
  final String? taskId;
  final String? workflowId;
  final String? tableId;
  final String? at;

  factory DomainEventModel.fromJson(Map<String, dynamic> json) {
    return DomainEventModel(
      seq: _int(json['seq']),
      type: _str(json['type']),
      version: _int(json['version']),
      payload: _map(json['payload']),
      taskId: _maybeStr(json['taskId']),
      workflowId: _maybeStr(json['workflowId']),
      tableId: _maybeStr(json['tableId']),
      at: _maybeStr(json['at']),
    );
  }
}

class WorkflowSummary {
  const WorkflowSummary({
    required this.id,
    required this.name,
    required this.revision,
    this.description,
  });

  final String id;
  final String name;
  final int revision;
  final String? description;

  factory WorkflowSummary.fromJson(Map<String, dynamic> json) {
    return WorkflowSummary(
      id: _str(json['id']),
      name: _str(json['name']),
      revision: _int(json['revision']),
      description: _maybeStr(json['description']),
    );
  }
}

class TaskVariableModel {
  const TaskVariableModel({
    required this.name,
    required this.valueType,
    this.title,
    this.value,
    this.defaultValue,
    this.description,
    this.workflowInput = false,
  });

  final String name;
  final String valueType;
  final String? title;
  final Object? value;
  final Object? defaultValue;
  final String? description;
  final bool workflowInput;

  String get displayName {
    final label = title?.trim();
    return label == null || label.isEmpty ? name : label;
  }

  Map<String, dynamic> toJson() => {
    'name': name,
    'valueType': valueType,
    if (title != null && title!.isNotEmpty) 'title': title,
    if (value != null) 'value': value,
    if (defaultValue != null) 'defaultValue': defaultValue,
    if (description != null && description!.isNotEmpty)
      'description': description,
  };

  factory TaskVariableModel.fromJson(Map<String, dynamic> json) {
    return TaskVariableModel(
      name: _str(json['name']),
      valueType: _str(json['valueType']).isEmpty
          ? 'string'
          : _str(json['valueType']),
      title: _maybeStr(json['title']),
      value: json['value'],
      defaultValue: json['defaultValue'],
      description: _maybeStr(json['description']),
    );
  }
}

class TaskImportIssueModel {
  const TaskImportIssueModel({
    required this.workflowName,
    required this.nodeName,
    required this.typeKey,
    this.details,
  });

  final String workflowName;
  final String nodeName;
  final String typeKey;
  final String? details;

  factory TaskImportIssueModel.fromJson(Map<String, dynamic> json) {
    return TaskImportIssueModel(
      workflowName: _str(json['workflowName']),
      nodeName: _str(json['nodeName']),
      typeKey: _str(json['typeKey']),
      details: _maybeStr(json['details']),
    );
  }
}

class ImportBackupEntryModel {
  const ImportBackupEntryModel({required this.createdAt, required this.reason});

  final String createdAt;
  final String reason;

  factory ImportBackupEntryModel.fromJson(Map<String, dynamic> json) {
    return ImportBackupEntryModel(
      createdAt: _str(json['createdAt']),
      reason: _str(json['reason']),
    );
  }
}

class TaskImportTableModel {
  const TaskImportTableModel({
    required this.id,
    required this.rows,
    required this.fields,
    this.expectedRows,
    this.rowCountMatches = true,
    this.schemaMatch = true,
    this.fieldDiff = const <String>[],
  });

  final String id;
  final int rows;
  final int fields;
  final int? expectedRows;
  final bool rowCountMatches;
  final bool schemaMatch;
  final List<String> fieldDiff;

  factory TaskImportTableModel.fromJson(Map<String, dynamic> json) {
    return TaskImportTableModel(
      id: _str(json['id']),
      rows: _int(json['rows']),
      fields: _int(json['fields']),
      expectedRows: json['expectedRows'] is num
          ? (json['expectedRows'] as num).toInt()
          : null,
      rowCountMatches: json['rowCountMatches'] != false,
      schemaMatch: json['schemaMatch'] != false,
      fieldDiff: _list(json['fieldDiff']).map((item) => '$item').toList(),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'rows': rows,
    'fields': fields,
    if (expectedRows != null) 'expectedRows': expectedRows,
    'rowCountMatches': rowCountMatches,
    'schemaMatch': schemaMatch,
    'fieldDiff': fieldDiff,
  };
}

class TaskImportTableFieldModel {
  const TaskImportTableFieldModel({
    required this.name,
    this.dataType,
    this.isPrimaryKey = false,
  });

  final String name;
  final String? dataType;
  final bool isPrimaryKey;

  factory TaskImportTableFieldModel.fromJson(Map<String, dynamic> json) {
    return TaskImportTableFieldModel(
      name: _str(json['name']),
      dataType: _maybeStr(json['dataType']),
      isPrimaryKey: json['isPrimaryKey'] == true,
    );
  }

  Map<String, dynamic> toJson() => {
    'name': name,
    if (dataType != null) 'dataType': dataType,
    if (isPrimaryKey) 'isPrimaryKey': true,
  };
}

class TaskImportTableDefinitionModel {
  const TaskImportTableDefinitionModel({
    required this.id,
    required this.name,
    required this.fields,
  });

  final String id;
  final String name;
  final List<TaskImportTableFieldModel> fields;

  factory TaskImportTableDefinitionModel.fromJson(Map<String, dynamic> json) {
    return TaskImportTableDefinitionModel(
      id: _str(json['id']),
      name: _str(json['name']),
      fields: _list(json['fields'])
          .map(
            (item) => TaskImportTableFieldModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'fields': [for (final field in fields) field.toJson()],
  };
}

class TaskImportReportModel {
  const TaskImportReportModel({
    required this.importedAt,
    required this.sourceName,
    required this.workflowCount,
    required this.nodeCount,
    this.warnings = const <String>[],
    this.skippedNodes = const <TaskImportIssueModel>[],
    this.tables = const <TaskImportTableModel>[],
    this.tableDefinitions = const <TaskImportTableDefinitionModel>[],
  });

  final String importedAt;
  final String sourceName;
  final int workflowCount;
  final int nodeCount;
  final List<String> warnings;
  final List<TaskImportIssueModel> skippedNodes;
  final List<TaskImportTableModel> tables;
  final List<TaskImportTableDefinitionModel> tableDefinitions;

  factory TaskImportReportModel.fromJson(Map<String, dynamic> json) {
    return TaskImportReportModel(
      importedAt: _str(json['importedAt']),
      sourceName: _str(json['sourceName']),
      workflowCount: _int(json['workflowCount']),
      nodeCount: _int(json['nodeCount']),
      warnings: _list(json['warnings']).map((item) => '$item').toList(),
      skippedNodes: _list(json['skippedNodes'])
          .map(
            (item) => TaskImportIssueModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
      tables: _list(json['tables'])
          .map(
            (item) => TaskImportTableModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
      tableDefinitions: _list(json['tableDefinitions'])
          .map(
            (item) => TaskImportTableDefinitionModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
    );
  }

  Map<String, dynamic> toJson() => {
    'importedAt': importedAt,
    'sourceName': sourceName,
    'workflowCount': workflowCount,
    'nodeCount': nodeCount,
    'warnings': warnings,
    'skippedNodes': [
      for (final issue in skippedNodes)
        {
          'workflowName': issue.workflowName,
          'nodeName': issue.nodeName,
          'typeKey': issue.typeKey,
          if (issue.details != null) 'details': issue.details,
        },
    ],
    'tables': [for (final table in tables) table.toJson()],
    if (tableDefinitions.isNotEmpty)
      'tableDefinitions': [
        for (final table in tableDefinitions) table.toJson(),
      ],
  };
}

class ImportSkippedNodeModel {
  const ImportSkippedNodeModel({
    required this.workflowName,
    required this.nodeName,
    required this.typeKey,
  });

  final String workflowName;
  final String nodeName;
  final String typeKey;

  factory ImportSkippedNodeModel.fromJson(Map<String, dynamic> json) {
    return ImportSkippedNodeModel(
      workflowName: _str(json['workflowName']),
      nodeName: _str(json['nodeName']),
      typeKey: _str(json['typeKey']),
    );
  }
}

class ImportPreviewModel {
  const ImportPreviewModel({
    required this.kind,
    required this.taskName,
    required this.sourceName,
    required this.workflowCount,
    required this.nodeCount,
    this.skippedNodes = const <ImportSkippedNodeModel>[],
    this.warnings = const <String>[],
  });

  final String kind;
  final String taskName;
  final String sourceName;
  final int workflowCount;
  final int nodeCount;
  final List<ImportSkippedNodeModel> skippedNodes;
  final List<String> warnings;

  factory ImportPreviewModel.fromJson(Map<String, dynamic> json) {
    final taskName = _str(json['taskName']);
    return ImportPreviewModel(
      kind: _str(json['kind']),
      taskName: taskName,
      sourceName: _maybeStr(json['sourceName']) ?? taskName,
      workflowCount: _int(json['workflowCount']),
      nodeCount: _int(json['nodeCount']),
      skippedNodes: _list(json['skippedNodes'])
          .map(
            (item) => ImportSkippedNodeModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
      warnings: _list(json['warnings']).map((item) => '$item').toList(),
    );
  }
}

class ImportUndoImpactModel {
  const ImportUndoImpactModel({
    required this.backupAt,
    required this.changedWorkflows,
    required this.taskMetadataChanged,
  });

  final String backupAt;
  final List<String> changedWorkflows;
  final bool taskMetadataChanged;

  bool get hasChanges => changedWorkflows.isNotEmpty || taskMetadataChanged;

  factory ImportUndoImpactModel.fromJson(Map<String, dynamic> json) {
    return ImportUndoImpactModel(
      backupAt: _str(json['backupAt']),
      changedWorkflows: _list(
        json['changedWorkflows'],
      ).map((item) => '$item').toList(),
      taskMetadataChanged: json['taskMetadataChanged'] == true,
    );
  }
}

class ImportReplaceNodeModel {
  const ImportReplaceNodeModel({
    required this.id,
    required this.name,
    required this.typeKey,
  });

  final String id;
  final String name;
  final String typeKey;

  factory ImportReplaceNodeModel.fromJson(Map<String, dynamic> json) {
    return ImportReplaceNodeModel(
      id: _str(json['id']),
      name: _str(json['name']),
      typeKey: _str(json['typeKey']),
    );
  }
}

class ImportReplaceConnectionModel {
  const ImportReplaceConnectionModel({
    required this.id,
    required this.sourceId,
    required this.targetId,
  });

  final String id;
  final String sourceId;
  final String targetId;

  factory ImportReplaceConnectionModel.fromJson(Map<String, dynamic> json) {
    return ImportReplaceConnectionModel(
      id: _str(json['id']),
      sourceId: _str(json['sourceId']),
      targetId: _str(json['targetId']),
    );
  }
}

class ImportReplaceWorkflowModel {
  const ImportReplaceWorkflowModel({
    required this.id,
    required this.status,
    required this.addedNodes,
    required this.removedNodes,
    required this.changedNodes,
    required this.unchangedNodes,
    this.addedConnections = const <ImportReplaceConnectionModel>[],
    this.removedConnections = const <ImportReplaceConnectionModel>[],
    this.changedConnections = const <ImportReplaceConnectionModel>[],
    this.unchangedConnections = 0,
    this.currentName,
    this.incomingName,
  });

  final String id;
  final String status;
  final String? currentName;
  final String? incomingName;
  final List<ImportReplaceNodeModel> addedNodes;
  final List<ImportReplaceNodeModel> removedNodes;
  final List<ImportReplaceNodeModel> changedNodes;
  final int unchangedNodes;
  final List<ImportReplaceConnectionModel> addedConnections;
  final List<ImportReplaceConnectionModel> removedConnections;
  final List<ImportReplaceConnectionModel> changedConnections;
  final int unchangedConnections;

  factory ImportReplaceWorkflowModel.fromJson(Map<String, dynamic> json) {
    List<ImportReplaceNodeModel> nodes(String key) => _list(json[key])
        .map(
          (item) => ImportReplaceNodeModel.fromJson(
            Map<String, dynamic>.from(_map(item)),
          ),
        )
        .toList();
    List<ImportReplaceConnectionModel> connections(String key) =>
        _list(json[key])
            .map(
              (item) => ImportReplaceConnectionModel.fromJson(
                Map<String, dynamic>.from(_map(item)),
              ),
            )
            .toList();
    return ImportReplaceWorkflowModel(
      id: _str(json['id']),
      status: _str(json['status']),
      currentName: _maybeStr(json['currentName']),
      incomingName: _maybeStr(json['incomingName']),
      addedNodes: nodes('addedNodes'),
      removedNodes: nodes('removedNodes'),
      changedNodes: nodes('changedNodes'),
      unchangedNodes: _int(json['unchangedNodes']),
      addedConnections: connections('addedConnections'),
      removedConnections: connections('removedConnections'),
      changedConnections: connections('changedConnections'),
      unchangedConnections: _int(json['unchangedConnections']),
    );
  }
}

class ImportReplacePreviewModel {
  const ImportReplacePreviewModel({
    required this.kind,
    required this.sourceName,
    required this.currentWorkflowCount,
    required this.currentNodeCount,
    required this.incomingWorkflowCount,
    required this.incomingNodeCount,
    required this.workflows,
  });

  final String kind;
  final String sourceName;
  final int currentWorkflowCount;
  final int currentNodeCount;
  final int incomingWorkflowCount;
  final int incomingNodeCount;
  final List<ImportReplaceWorkflowModel> workflows;

  factory ImportReplacePreviewModel.fromJson(Map<String, dynamic> json) {
    return ImportReplacePreviewModel(
      kind: _str(json['kind']),
      sourceName: _str(json['sourceName']),
      currentWorkflowCount: _int(json['currentWorkflowCount']),
      currentNodeCount: _int(json['currentNodeCount']),
      incomingWorkflowCount: _int(json['incomingWorkflowCount']),
      incomingNodeCount: _int(json['incomingNodeCount']),
      workflows: _list(json['workflows'])
          .map(
            (item) => ImportReplaceWorkflowModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
    );
  }
}

class TaskTableField {
  const TaskTableField({
    required this.name,
    required this.valueType,
    this.isPrimaryKey = false,
    this.description = '',
  });

  final String name;
  final String valueType;
  final bool isPrimaryKey;
  final String description;

  factory TaskTableField.fromJson(Map<String, dynamic> json) {
    return TaskTableField(
      name: _str(json['name']),
      valueType: _str(json['valueType']),
      isPrimaryKey: _bool(json['isPrimaryKey']),
      description: _str(json['description']),
    );
  }

  Map<String, dynamic> toJson() => {
    'name': name,
    'valueType': valueType,
    if (isPrimaryKey) 'isPrimaryKey': true,
    if (description.isNotEmpty) 'description': description,
  };
}

class TaskTableInfo {
  const TaskTableInfo({
    required this.id,
    required this.name,
    required this.count,
    required this.fields,
    this.cursorRowId,
    this.cursorPosition = 0,
  });

  final String id;
  final String name;
  final int count;
  final List<TaskTableField> fields;
  final int? cursorRowId;
  final int cursorPosition;

  String get displayName => name.isEmpty ? id : name;

  factory TaskTableInfo.fromJson(Map<String, dynamic> json) {
    return TaskTableInfo(
      id: _str(json['id']),
      name: _str(json['name']),
      count: _int(json['count']),
      cursorRowId: json['cursorRowId'] is num
          ? (json['cursorRowId'] as num).toInt()
          : null,
      cursorPosition: _int(json['cursorPosition']),
      fields: _list(
        json['fields'],
      ).map((item) => TaskTableField.fromJson(_map(item))).toList(),
    );
  }
}

class TaskTableRecordPage {
  const TaskTableRecordPage({
    required this.rows,
    required this.count,
    required this.total,
    this.rowIds = const [],
  });

  final List<Map<String, dynamic>> rows;
  final List<int> rowIds;
  final int count;
  final int total;

  factory TaskTableRecordPage.fromJson(Map<String, dynamic> json) {
    return TaskTableRecordPage(
      rowIds: _list(
        json['rowIds'],
      ).map((item) => _int(item)).where((item) => item > 0).toList(),
      rows: _list(
        json['rows'],
      ).map((item) => Map<String, dynamic>.from(_map(item))).toList(),
      count: _int(json['count']),
      total: _int(json['total']),
    );
  }
}

class PartitionSummary {
  const PartitionSummary({
    required this.id,
    required this.name,
    this.description,
  });

  final String id;
  final String name;
  final String? description;

  factory PartitionSummary.fromJson(Map<String, dynamic> json) {
    return PartitionSummary(
      id: _str(json['id']),
      name: _str(json['name']),
      description: _maybeStr(json['description']),
    );
  }
}

class McpServerModel {
  const McpServerModel({
    required this.id,
    required this.name,
    this.description,
    this.transport = 'stdio',
    this.command,
    this.args = const <String>[],
    this.cwd,
    this.env = const <String, String>{},
    this.url,
    this.headers = const <String, String>{},
    this.enabled = true,
    this.timeoutMs = 30000,
    this.toolAllowlist = const <String>[],
  });

  final String id;
  final String name;
  final String? description;
  final String transport;
  final String? command;
  final List<String> args;
  final String? cwd;
  final Map<String, String> env;
  final String? url;
  final Map<String, String> headers;
  final bool enabled;
  final int timeoutMs;
  final List<String> toolAllowlist;

  factory McpServerModel.fromJson(Map<String, dynamic> json) {
    return McpServerModel(
      id: _str(json['id']),
      name: _str(json['name']),
      description: _maybeStr(json['description']),
      transport: _str(json['transport']).isEmpty
          ? 'stdio'
          : _str(json['transport']),
      command: _maybeStr(json['command']),
      args: _list(json['args']).map((item) => item.toString()).toList(),
      cwd: _maybeStr(json['cwd']),
      env: {
        for (final entry in _map(json['env']).entries)
          entry.key: entry.value.toString(),
      },
      url: _maybeStr(json['url']),
      headers: {
        for (final entry in _map(json['headers']).entries)
          entry.key: entry.value.toString(),
      },
      enabled: json['enabled'] != false,
      timeoutMs: json['timeoutMs'] is num
          ? (json['timeoutMs'] as num).toInt()
          : 30000,
      toolAllowlist: _list(
        json['toolAllowlist'],
      ).map((item) => item.toString()).toList(),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    if (description != null) 'description': description,
    'transport': transport,
    if (command != null) 'command': command,
    'args': args,
    if (cwd != null) 'cwd': cwd,
    'env': env,
    if (url != null) 'url': url,
    'headers': headers,
    'enabled': enabled,
    'timeoutMs': timeoutMs,
    'toolAllowlist': toolAllowlist,
  };
}

class McpToolModel {
  const McpToolModel({
    required this.serverId,
    required this.name,
    this.title,
    this.description,
    this.inputSchema = const <String, dynamic>{},
    this.outputSchema = const <String, dynamic>{},
    this.destructive = false,
    this.readOnly = false,
  });

  final String serverId;
  final String name;
  final String? title;
  final String? description;
  final Map<String, dynamic> inputSchema;
  final Map<String, dynamic> outputSchema;
  final bool destructive;
  final bool readOnly;

  String get displayName =>
      title != null && title!.trim().isNotEmpty ? title! : name;

  factory McpToolModel.fromJson(Map<String, dynamic> json) {
    return McpToolModel(
      serverId: _str(json['serverId']),
      name: _str(json['name']),
      title: _maybeStr(json['title']),
      description: _maybeStr(json['description']),
      inputSchema: _map(json['inputSchema']),
      outputSchema: _map(json['outputSchema']),
      destructive: _map(json['annotations'])['destructiveHint'] == true,
      readOnly: _map(json['annotations'])['readOnlyHint'] == true,
    );
  }
}

class McpDocumentModel {
  const McpDocumentModel({
    this.servers = const <McpServerModel>[],
    this.tools = const <McpToolModel>[],
  });

  final List<McpServerModel> servers;
  final List<McpToolModel> tools;

  List<McpToolModel> toolsFor(String serverId) =>
      tools.where((tool) => tool.serverId == serverId).toList();

  factory McpDocumentModel.fromJson(Map<String, dynamic> json) {
    return McpDocumentModel(
      servers: _list(json['servers'])
          .map(
            (item) =>
                McpServerModel.fromJson(Map<String, dynamic>.from(_map(item))),
          )
          .toList(),
      tools: _list(json['tools'])
          .map(
            (item) =>
                McpToolModel.fromJson(Map<String, dynamic>.from(_map(item))),
          )
          .toList(),
    );
  }
}

class WebApiParamModel {
  const WebApiParamModel({
    required this.id,
    required this.name,
    required this.valueType,
    this.title,
    this.location,
    this.required = false,
    this.description,
    this.defaultValue,
    this.children = const <WebApiParamModel>[],
  });

  final String id;
  final String name;
  final String valueType;
  final String? title;
  final String? location;
  final bool required;
  final String? description;
  final Object? defaultValue;
  final List<WebApiParamModel> children;

  factory WebApiParamModel.fromJson(Map<String, dynamic> json) {
    return WebApiParamModel(
      id: _str(json['id']),
      name: _str(json['name']),
      valueType: _str(json['valueType']),
      title: _maybeStr(json['title']),
      location: _maybeStr(json['location']),
      required: json['required'] == true,
      description: _maybeStr(json['description']),
      defaultValue: json['defaultValue'],
      children: _list(json['children'])
          .map(
            (item) => WebApiParamModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'valueType': valueType,
    if (title != null) 'title': title,
    if (location != null) 'location': location,
    if (required) 'required': true,
    if (description != null) 'description': description,
    if (defaultValue != null) 'defaultValue': defaultValue,
    'children': [for (final child in children) child.toJson()],
  };
}

class WebApiProviderModel {
  const WebApiProviderModel({
    required this.id,
    required this.name,
    this.baseUrl,
    this.description,
    this.headers = const <String, String>{},
  });

  final String id;
  final String name;
  final String? baseUrl;
  final String? description;
  final Map<String, String> headers;

  factory WebApiProviderModel.fromJson(Map<String, dynamic> json) {
    return WebApiProviderModel(
      id: _str(json['id']),
      name: _str(json['name']),
      baseUrl: _maybeStr(json['baseUrl']),
      description: _maybeStr(json['description']),
      headers: {
        for (final entry in _map(json['headers']).entries)
          entry.key: entry.value.toString(),
      },
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    if (baseUrl != null) 'baseUrl': baseUrl,
    if (description != null) 'description': description,
    'headers': headers,
  };
}

class WebApiMethodModel {
  const WebApiMethodModel({
    required this.id,
    required this.providerId,
    required this.name,
    this.title,
    this.description,
    this.httpMethod = 'GET',
    this.path = '',
    this.contentType = 'application/json',
    this.inputParams = const <WebApiParamModel>[],
    this.outputParams = const <WebApiParamModel>[],
  });

  final String id;
  final String providerId;
  final String name;
  final String? title;
  final String? description;
  final String httpMethod;
  final String path;
  final String contentType;
  final List<WebApiParamModel> inputParams;
  final List<WebApiParamModel> outputParams;

  String get displayName =>
      title != null && title!.trim().isNotEmpty ? title! : name;

  factory WebApiMethodModel.fromJson(Map<String, dynamic> json) {
    return WebApiMethodModel(
      id: _str(json['id']),
      providerId: _str(json['providerId']),
      name: _str(json['name']),
      title: _maybeStr(json['title']),
      description: _maybeStr(json['description']),
      httpMethod: _str(json['httpMethod']).isEmpty
          ? 'GET'
          : _str(json['httpMethod']),
      path: _str(json['path']),
      contentType: _str(json['contentType']).isEmpty
          ? 'application/json'
          : _str(json['contentType']),
      inputParams: _list(json['inputParams'])
          .map(
            (item) => WebApiParamModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
      outputParams: _list(json['outputParams'])
          .map(
            (item) => WebApiParamModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'providerId': providerId,
    'name': name,
    if (title != null) 'title': title,
    if (description != null) 'description': description,
    'httpMethod': httpMethod,
    'path': path,
    'contentType': contentType,
    'inputParams': [for (final param in inputParams) param.toJson()],
    'outputParams': [for (final param in outputParams) param.toJson()],
  };
}

class WebApiDocumentModel {
  const WebApiDocumentModel({
    this.providers = const <WebApiProviderModel>[],
    this.methods = const <WebApiMethodModel>[],
  });

  final List<WebApiProviderModel> providers;
  final List<WebApiMethodModel> methods;

  factory WebApiDocumentModel.fromJson(Map<String, dynamic> json) {
    return WebApiDocumentModel(
      providers: _list(json['providers'])
          .map(
            (item) => WebApiProviderModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
      methods: _list(json['methods'])
          .map(
            (item) => WebApiMethodModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
    );
  }
}

class GlobalTaskSettingsModel {
  const GlobalTaskSettingsModel({
    this.browserOverrideEnabled = false,
    this.showBrowserWindow = false,
    this.isolatedBrowser = true,
  });

  final bool browserOverrideEnabled;
  final bool showBrowserWindow;
  final bool isolatedBrowser;

  factory GlobalTaskSettingsModel.fromJson(Map<String, dynamic> json) {
    return GlobalTaskSettingsModel(
      browserOverrideEnabled: json['browserOverrideEnabled'] == true,
      showBrowserWindow: json['showBrowserWindow'] == true,
      isolatedBrowser: json['isolatedBrowser'] != false,
    );
  }
}

class TaskLastNodeModel {
  const TaskLastNodeModel({
    required this.workflowId,
    required this.workflowName,
    required this.nodeId,
    required this.nodeName,
    required this.path,
    required this.status,
    required this.updatedAt,
    this.startedAt,
    this.finishedAt,
    this.error,
  });

  final String workflowId;
  final String workflowName;
  final String nodeId;
  final String nodeName;
  final List<String> path;
  final String status;
  final String updatedAt;
  final String? startedAt;
  final String? finishedAt;
  final String? error;

  String get displayPath =>
      path.isNotEmpty ? path.join(' / ') : '$workflowName / $nodeName';

  factory TaskLastNodeModel.fromJson(Map<String, dynamic> json) {
    return TaskLastNodeModel(
      workflowId: _str(json['workflowId']),
      workflowName: _str(json['workflowName']),
      nodeId: _str(json['nodeId']),
      nodeName: _str(json['nodeName']),
      path: _list(json['path']).map((item) => item.toString()).toList(),
      status: _str(json['status']),
      updatedAt: _str(json['updatedAt']),
      startedAt: _maybeStr(json['startedAt']),
      finishedAt: _maybeStr(json['finishedAt']),
      error: _maybeStr(json['error']),
    );
  }
}

class TaskSummary {
  const TaskSummary({
    required this.id,
    required this.name,
    required this.workflows,
    this.title,
    this.description,
    this.activeWorkflowId,
    this.partitionId,
    this.lastRunAt,
    this.lastRunStatus,
    this.lastRunId,
    this.lastRunWorkflowName,
    this.lastRunNodeId,
    this.lastRunNodeName,
    this.lastRunPath,
    this.lastNode,
    this.runCount = 0,
    this.variables = const <TaskVariableModel>[],
    this.inputParams = const <ParamReadModel>[],
    this.outputParams = const <ParamReadModel>[],
    this.showBrowserWindow = true,
    this.isolatedBrowser = true,
    this.importIssues = const <TaskImportIssueModel>[],
    this.importReport,
    this.canUndoImport = false,
    this.importBackupAt,
    this.importBackupCount = 0,
    this.importBackupHistory = const <ImportBackupEntryModel>[],
    this.canUndoImportIssue = false,
    this.importIssueBackupAt,
    this.importIssueBackupCount = 0,
    this.importIssueBackupHistory = const <ImportBackupEntryModel>[],
    this.migrationWarnings = const <TaskMigrationWarningModel>[],
    this.order,
  });

  final String id;
  final String name;
  final String? title;
  final String? description;
  final String? activeWorkflowId;

  /// Human-facing label; `name` stays the CLI reference.
  String get displayName =>
      title != null && title!.trim().isNotEmpty ? title! : name;

  /// Workspace card title: `[name]title`.
  String get cardTitle {
    final value = title?.trim();
    return value == null || value.isEmpty ? '[$name]' : '[$name]$value';
  }

  TaskSummary copyWith({
    String? lastRunAt,
    String? lastRunStatus,
    String? lastRunId,
    String? lastRunWorkflowName,
    String? lastRunNodeId,
    String? lastRunNodeName,
    String? lastRunPath,
    TaskLastNodeModel? lastNode,
    bool clearRunNode = false,
  }) {
    return TaskSummary(
      id: id,
      name: name,
      title: title,
      description: description,
      activeWorkflowId: activeWorkflowId,
      partitionId: partitionId,
      workflows: workflows,
      lastRunAt: lastRunAt ?? this.lastRunAt,
      lastRunStatus: lastRunStatus ?? this.lastRunStatus,
      lastRunId: lastRunId ?? this.lastRunId,
      lastRunWorkflowName: clearRunNode
          ? null
          : lastRunWorkflowName ?? this.lastRunWorkflowName,
      lastRunNodeId: clearRunNode ? null : lastRunNodeId ?? this.lastRunNodeId,
      lastRunNodeName: clearRunNode
          ? null
          : lastRunNodeName ?? this.lastRunNodeName,
      lastRunPath: clearRunNode ? null : lastRunPath ?? this.lastRunPath,
      lastNode: clearRunNode ? null : lastNode ?? this.lastNode,
      runCount: runCount,
      variables: variables,
      inputParams: inputParams,
      outputParams: outputParams,
      showBrowserWindow: showBrowserWindow,
      isolatedBrowser: isolatedBrowser,
      importIssues: importIssues,
      importReport: importReport,
      canUndoImport: canUndoImport,
      importBackupAt: importBackupAt,
      importBackupCount: importBackupCount,
      importBackupHistory: importBackupHistory,
      canUndoImportIssue: canUndoImportIssue,
      importIssueBackupAt: importIssueBackupAt,
      importIssueBackupCount: importIssueBackupCount,
      importIssueBackupHistory: importIssueBackupHistory,
      migrationWarnings: migrationWarnings,
      order: order,
    );
  }

  final String? partitionId;
  final List<WorkflowSummary> workflows;
  final String? lastRunAt;
  final String? lastRunStatus;
  final String? lastRunId;
  final String? lastRunWorkflowName;
  final String? lastRunNodeId;
  final String? lastRunNodeName;
  final String? lastRunPath;
  final TaskLastNodeModel? lastNode;
  final int runCount;
  final List<TaskVariableModel> variables;
  final List<ParamReadModel> inputParams;
  final List<ParamReadModel> outputParams;
  final bool showBrowserWindow;
  final bool isolatedBrowser;
  final List<TaskImportIssueModel> importIssues;
  final TaskImportReportModel? importReport;
  final bool canUndoImport;
  final String? importBackupAt;
  final int importBackupCount;
  final List<ImportBackupEntryModel> importBackupHistory;
  final bool canUndoImportIssue;
  final String? importIssueBackupAt;
  final int importIssueBackupCount;
  final List<ImportBackupEntryModel> importIssueBackupHistory;
  final List<TaskMigrationWarningModel> migrationWarnings;
  final int? order;

  factory TaskSummary.fromJson(Map<String, dynamic> json) {
    return TaskSummary(
      id: _str(json['id']),
      name: _str(json['name']),
      title: _maybeStr(json['title']),
      description: _maybeStr(json['description']),
      activeWorkflowId: _maybeStr(json['activeWorkflowId']),
      partitionId: _maybeStr(json['partitionId']),
      lastRunAt: _maybeStr(json['lastRunAt']),
      lastRunStatus: _maybeStr(json['lastRunStatus']),
      lastRunId: _maybeStr(json['lastRunId']),
      lastRunWorkflowName: _maybeStr(json['lastRunWorkflowName']),
      lastRunNodeId: _maybeStr(json['lastRunNodeId']),
      lastRunNodeName: _maybeStr(json['lastRunNodeName']),
      lastRunPath: _maybeStr(json['lastRunPath']),
      lastNode: json['lastNode'] is Map
          ? TaskLastNodeModel.fromJson(
              Map<String, dynamic>.from(json['lastNode'] as Map),
            )
          : null,
      runCount: _int(json['runCount']),
      variables: _list(json['variables'])
          .map(
            (item) => TaskVariableModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
      inputParams: _list(
        json['inputParams'],
      ).map((item) => ParamReadModel.fromJson(_map(item))).toList(),
      outputParams: _list(
        json['outputParams'],
      ).map((item) => ParamReadModel.fromJson(_map(item))).toList(),
      showBrowserWindow:
          _map(json['browserSettings'])['showBrowserWindow'] != false,
      isolatedBrowser:
          _map(json['browserSettings'])['isolatedBrowser'] != false,
      importIssues: _list(json['importIssues'])
          .map(
            (item) => TaskImportIssueModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
      importReport: json['importReport'] is Map
          ? TaskImportReportModel.fromJson(
              Map<String, dynamic>.from(json['importReport'] as Map),
            )
          : null,
      canUndoImport: json['canUndoImport'] == true,
      importBackupAt: _maybeStr(json['importBackupAt']),
      importBackupCount: _int(json['importBackupCount']),
      importBackupHistory: _list(json['importBackupHistory'])
          .map(
            (item) => ImportBackupEntryModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
      canUndoImportIssue: json['canUndoImportIssue'] == true,
      importIssueBackupAt: _maybeStr(json['importIssueBackupAt']),
      importIssueBackupCount: _int(json['importIssueBackupCount']),
      importIssueBackupHistory: _list(json['importIssueBackupHistory'])
          .map(
            (item) => ImportBackupEntryModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
      migrationWarnings: _list(json['migrationWarnings'])
          .whereType<Map>()
          .map(
            (item) => TaskMigrationWarningModel.fromJson(
              Map<String, dynamic>.from(item),
            ),
          )
          .toList(),
      order: json['order'] is num ? (json['order'] as num).toInt() : null,
      workflows: _list(json['workflows'])
          .map((item) => WorkflowSummary.fromJson(_map(item)))
          .where((item) => item.id.isNotEmpty)
          .toList(),
    );
  }
}

class ParamReadModel {
  const ParamReadModel({
    required this.name,
    required this.type,
    required this.children,
    this.id,
    this.required = false,
    this.sensitive = false,
    this.masked = false,
    this.value,
    this.ref,
    this.defaultValue,
    this.description,
    this.title,
    this.order,
    this.visible,
    this.editor,
    this.options = const [],
  });

  final String name;
  final String type;
  final String? id;
  final bool required;
  final bool sensitive;
  final bool masked;
  final Object? value;
  final String? ref;
  final Object? defaultValue;
  final String? description;
  final String? title;
  final int? order;
  final bool? visible;
  final String? editor;
  final List<String> options;
  final List<ParamReadModel> children;

  ParamReadModel? child(String name) {
    for (final item in children) {
      if (item.name == name) return item;
    }
    return null;
  }

  factory ParamReadModel.fromJson(Map<String, dynamic> json) {
    final type = _str(json['type']);
    return ParamReadModel(
      name: _str(json['name']),
      type: type.isEmpty ? _str(json['valueType']) : type,
      id: _maybeStr(json['id']),
      required: _bool(json['required']),
      sensitive: _bool(json['sensitive']),
      masked: _bool(json['masked']),
      value: json['value'],
      ref: _maybeStr(json['ref']),
      defaultValue: json['defaultValue'],
      description: _maybeStr(json['description']),
      title: _maybeStr(json['title']),
      order: json['order'] is num ? (json['order'] as num).toInt() : null,
      visible: json['visible'] is bool ? json['visible'] as bool : null,
      editor: _maybeStr(json['editor']),
      options: _list(json['options']).map((item) => item.toString()).toList(),
      children: _list(
        json['children'],
      ).map((item) => ParamReadModel.fromJson(_map(item))).toList(),
    );
  }
}

class NodeReadModel {
  const NodeReadModel({
    required this.id,
    required this.typeKey,
    required this.title,
    required this.version,
    required this.input,
    required this.output,
    required this.properties,
    required this.errorAction,
    required this.resumeAction,
    this.description,
    this.errorJumpNodeId,
    this.resumeJumpNodeId,
  });

  final String id;
  final String typeKey;
  final String title;
  final int version;
  final String? description;
  final ParamReadModel input;
  final ParamReadModel output;
  final ParamReadModel properties;
  final String errorAction;
  final String resumeAction;
  final String? errorJumpNodeId;
  final String? resumeJumpNodeId;

  factory NodeReadModel.fromJson(Map<String, dynamic> json) {
    final empty = ParamReadModel.fromJson({
      'name': 'root',
      'type': 'object',
      'children': const <dynamic>[],
    });
    return NodeReadModel(
      id: _str(json['id']),
      typeKey: _str(json['typeKey']),
      title: _str(json['title']),
      version: _int(json['version']),
      description: _maybeStr(json['description']),
      input: json['input'] == null
          ? empty
          : ParamReadModel.fromJson(_map(json['input'])),
      output: json['output'] == null
          ? empty
          : ParamReadModel.fromJson(_map(json['output'])),
      properties: json['properties'] == null
          ? empty
          : ParamReadModel.fromJson(_map(json['properties'])),
      errorAction: _str(json['errorAction']),
      resumeAction: _str(json['resumeAction']),
      errorJumpNodeId: _maybeStr(json['errorJumpNodeId']),
      resumeJumpNodeId: _maybeStr(json['resumeJumpNodeId']),
    );
  }
}

class ConnectionReadModel {
  const ConnectionReadModel({
    required this.id,
    required this.fromNodeId,
    required this.fromSlotId,
    required this.toNodeId,
    required this.toSlotId,
  });

  final String id;
  final String fromNodeId;
  final String fromSlotId;
  final String toNodeId;
  final String toSlotId;

  factory ConnectionReadModel.fromJson(Map<String, dynamic> json) {
    final from = _map(json['from']);
    final to = _map(json['to']);
    return ConnectionReadModel(
      id: _str(json['id']),
      fromNodeId: _str(from['nodeId']),
      fromSlotId: _str(from['slotId']),
      toNodeId: _str(to['nodeId']),
      toSlotId: _str(to['slotId']),
    );
  }
}

class NodeRunStateModel {
  const NodeRunStateModel({
    required this.nodeId,
    required this.status,
    this.startedAt,
    this.finishedAt,
    this.error,
    this.output,
  });

  final String nodeId;
  final String status;
  final String? startedAt;
  final String? finishedAt;
  final String? error;
  final Object? output;

  bool get isActive => status == 'running';
  bool get isDone => status == 'completed';
  bool get isFailed => status == 'failed';

  factory NodeRunStateModel.fromJson(Map<String, dynamic> json) {
    return NodeRunStateModel(
      nodeId: _str(json['nodeId']),
      status: _str(json['status']),
      startedAt: _maybeStr(json['startedAt']),
      finishedAt: _maybeStr(json['finishedAt']),
      error: _maybeStr(json['error']),
      output: json['output'],
    );
  }
}

class AuthoringStepModel {
  const AuthoringStepModel({
    required this.id,
    required this.title,
    required this.typeKey,
    required this.reason,
  });

  final String id;
  final String title;
  final String typeKey;
  final String reason;

  factory AuthoringStepModel.fromJson(Map<String, dynamic> json) {
    return AuthoringStepModel(
      id: _str(json['id']),
      title: _str(json['title']),
      typeKey: _str(json['typeKey']),
      reason: _str(json['reason']),
    );
  }
}

class AuthoringPlanModel {
  const AuthoringPlanModel({
    required this.goal,
    required this.summary,
    required this.steps,
  });

  final String goal;
  final String summary;
  final List<AuthoringStepModel> steps;

  factory AuthoringPlanModel.fromJson(Map<String, dynamic> json) {
    return AuthoringPlanModel(
      goal: _str(json['goal']),
      summary: _str(json['summary']),
      steps: _list(json['steps'])
          .map(
            (item) => AuthoringStepModel.fromJson(
              Map<String, dynamic>.from(_map(item)),
            ),
          )
          .toList(),
    );
  }
}

class AuthoringPlanSessionModel {
  const AuthoringPlanSessionModel({
    required this.planId,
    required this.taskId,
    required this.workflowId,
    required this.expectedRevision,
    required this.plan,
    required this.commandCount,
    required this.previewDiffText,
    required this.attempts,
  });

  final String planId;
  final String taskId;
  final String workflowId;
  final int expectedRevision;
  final AuthoringPlanModel plan;
  final int commandCount;
  final String previewDiffText;
  final int attempts;

  factory AuthoringPlanSessionModel.fromJson(Map<String, dynamic> json) {
    final rawPlan = json['plan'];
    final batch = json['batch'];
    return AuthoringPlanSessionModel(
      planId: _str(json['planId']),
      taskId: _str(json['taskId']),
      workflowId: _str(json['workflowId']),
      expectedRevision: _int(json['expectedRevision']),
      plan: AuthoringPlanModel.fromJson(
        rawPlan is Map ? Map<String, dynamic>.from(rawPlan) : const {},
      ),
      commandCount: batch is Map && batch['commands'] is List
          ? (batch['commands'] as List).length
          : 0,
      previewDiffText: _str(json['previewDiffText']),
      attempts: _list(json['attempts']).length,
    );
  }
}

class AuthoringMutationResultModel {
  const AuthoringMutationResultModel({
    required this.revision,
    required this.diffText,
    this.focusNodeIds = const <String>[],
    this.focusConnectionId,
  });

  final int revision;
  final String diffText;

  /// Added or parameter-changed nodes; removed nodes are excluded.
  final List<String> focusNodeIds;

  /// Added connection to highlight after apply.
  final String? focusConnectionId;

  factory AuthoringMutationResultModel.fromJson(Map<String, dynamic> json) {
    final focus = <String>[];
    String? focusConnectionId;
    final diff = json['diff'];
    if (diff is Map) {
      for (final node in _list(diff['nodesAdded'])) {
        final id = _map(node)['id'];
        if (id is String && id.isNotEmpty) focus.add(id);
      }
      for (final change in _list(diff['paramsChanged'])) {
        final id = _map(change)['nodeId'];
        if (id is String && id.isNotEmpty && !focus.contains(id)) {
          focus.add(id);
        }
      }
      for (final change in [
        ..._list(diff['connectionsAdded']),
        ..._list(diff['connectionsRemoved']),
      ]) {
        final map = _map(change);
        final id = map['id'];
        if (focusConnectionId == null && id is String && id.isNotEmpty) {
          focusConnectionId = id;
        }
        for (final endpoint in [map['from'], map['to']]) {
          if (endpoint is! String) continue;
          final dot = endpoint.lastIndexOf('.');
          final nodeId = dot < 0 ? endpoint : endpoint.substring(0, dot);
          if (nodeId.isNotEmpty && !focus.contains(nodeId)) {
            focus.add(nodeId);
          }
        }
      }
    }
    return AuthoringMutationResultModel(
      revision: _int(json['revision']),
      diffText: _str(json['diffText']),
      focusNodeIds: focus,
      focusConnectionId: focusConnectionId,
    );
  }
}

class NestedRunInfo {
  const NestedRunInfo({
    required this.nodeId,
    required this.workflowId,
    required this.workflowName,
    required this.nodeStates,
    this.error,
  });

  final String nodeId;
  final String workflowId;
  final String workflowName;
  final Map<String, NodeRunStateModel> nodeStates;
  final String? error;

  int countStatus(String status) =>
      nodeStates.values.where((state) => state.status == status).length;

  List<NestedRunInfo> get nestedRuns {
    final runs = <NestedRunInfo>[];
    for (final entry in nodeStates.entries) {
      runs.addAll(NestedRunInfo.fromOutputs(entry.key, entry.value.output));
    }
    return runs;
  }

  static List<NestedRunInfo> fromOutputs(String nodeId, Object? output) {
    if (output is! Map) return const [];
    final batch = output['runs'];
    if (batch is List && batch.isNotEmpty) {
      final runs = <NestedRunInfo>[];
      for (var index = 0; index < batch.length; index++) {
        final item = NestedRunInfo.fromOutput('$nodeId#$index', batch[index]);
        if (item != null) runs.add(item);
      }
      return runs;
    }
    final single = NestedRunInfo.fromOutput(nodeId, output);
    return single == null ? const [] : [single];
  }

  static NestedRunInfo? fromOutput(String nodeId, Object? output) {
    if (output is! Map) return null;
    final workflowId = output['workflowId'];
    final rawStates = output['nodeStates'];
    if (workflowId is! String || rawStates is! Map) return null;
    final states = <String, NodeRunStateModel>{};
    for (final entry in rawStates.entries) {
      final value = entry.value;
      if (value is Map) {
        states['${entry.key}'] = NodeRunStateModel.fromJson(
          Map<String, dynamic>.from(value),
        );
      }
    }
    return NestedRunInfo(
      nodeId: nodeId,
      workflowId: workflowId,
      workflowName: output['workflowName'] is String
          ? output['workflowName'] as String
          : workflowId,
      nodeStates: states,
      error: output['error'] is String ? output['error'] as String : null,
    );
  }
}

class RunRecordModel {
  const RunRecordModel({
    required this.runId,
    required this.taskId,
    required this.workflowId,
    required this.status,
    required this.startedAt,
    required this.nodeStates,
    this.finishedAt,
    this.error,
    this.pausedNodeId,
    this.failedNodeId,
    this.runKind,
    this.focusedNodeId,
    this.manualNodeIds = const <String>[],
    this.variables = const <String, dynamic>{},
    this.parentRunId,
    this.parentNodeId,
  });

  final String runId;
  final String taskId;
  final String workflowId;
  final String status;
  final String startedAt;
  final String? finishedAt;
  final String? error;
  final String? pausedNodeId;
  final String? failedNodeId;
  final String? runKind;
  final String? focusedNodeId;
  final List<String> manualNodeIds;
  final Map<String, NodeRunStateModel> nodeStates;
  final Map<String, dynamic> variables;
  final String? parentRunId;
  final String? parentNodeId;

  /// For independent node runs show every manually run node in this workflow.
  Map<String, NodeRunStateModel> get displayNodeStates {
    if (manualNodeIds.isNotEmpty) {
      final ids = manualNodeIds.toSet();
      return {
        for (final entry in nodeStates.entries)
          if (ids.contains(entry.key)) entry.key: entry.value,
      };
    }
    if (focusedNodeId == null) return nodeStates;
    final state = nodeStates[focusedNodeId!];
    return state == null
        ? const <String, NodeRunStateModel>{}
        : <String, NodeRunStateModel>{focusedNodeId!: state};
  }

  bool get isRunning => status == 'running';
  bool get isPaused => status == 'paused';
  bool get isActive => isRunning || isPaused;

  NodeRunStateModel? nodeState(String nodeId) => nodeStates[nodeId];

  RunRecordModel copyWith({
    String? status,
    String? finishedAt,
    String? error,
    String? pausedNodeId,
    String? failedNodeId,
    Map<String, NodeRunStateModel>? nodeStates,
    bool clearFinishedAt = false,
    bool clearError = false,
    bool clearPausedNode = false,
    bool clearFailedNode = false,
  }) {
    return RunRecordModel(
      runId: runId,
      taskId: taskId,
      workflowId: workflowId,
      status: status ?? this.status,
      startedAt: startedAt,
      finishedAt: clearFinishedAt ? null : finishedAt ?? this.finishedAt,
      error: clearError ? null : error ?? this.error,
      pausedNodeId: clearPausedNode ? null : pausedNodeId ?? this.pausedNodeId,
      failedNodeId: clearFailedNode ? null : failedNodeId ?? this.failedNodeId,
      runKind: runKind,
      focusedNodeId: focusedNodeId,
      manualNodeIds: manualNodeIds,
      nodeStates: nodeStates ?? this.nodeStates,
      variables: variables,
      parentRunId: parentRunId,
      parentNodeId: parentNodeId,
    );
  }

  List<NestedRunInfo> get nestedRuns {
    final runs = <NestedRunInfo>[];
    for (final entry in nodeStates.entries) {
      runs.addAll(NestedRunInfo.fromOutputs(entry.key, entry.value.output));
    }
    return runs;
  }

  factory RunRecordModel.fromJson(Map<String, dynamic> json) {
    final states = <String, NodeRunStateModel>{};
    final rawStates = _map(json['nodeStates']);
    for (final entry in rawStates.entries) {
      final state = NodeRunStateModel.fromJson(_map(entry.value));
      states[entry.key] = state;
    }
    return RunRecordModel(
      runId: _str(json['runId']),
      taskId: _str(json['taskId']),
      workflowId: _str(json['workflowId']),
      status: _str(json['status']),
      startedAt: _str(json['startedAt']),
      finishedAt: _maybeStr(json['finishedAt']),
      error: _maybeStr(json['error']),
      pausedNodeId: _maybeStr(json['pausedNodeId']),
      failedNodeId: _maybeStr(json['failedNodeId']),
      runKind: _maybeStr(json['runKind']),
      focusedNodeId: _maybeStr(json['focusedNodeId']),
      manualNodeIds: _list(
        json['manualNodeIds'],
      ).map((item) => item.toString()).toList(),
      nodeStates: states,
      variables: _map(json['variables']),
      parentRunId: _maybeStr(json['parentRunId']),
      parentNodeId: _maybeStr(json['parentNodeId']),
    );
  }
}

class WorkflowReadModel {
  const WorkflowReadModel({
    required this.workflowId,
    required this.name,
    required this.schemaVersion,
    required this.revision,
    required this.nodes,
    required this.connections,
    this.inputParams = const <ParamReadModel>[],
    this.outputParams = const <ParamReadModel>[],
    this.description,
  });

  final String workflowId;
  final String name;
  final String? description;
  final int schemaVersion;
  final int revision;
  final List<NodeReadModel> nodes;
  final List<ConnectionReadModel> connections;
  final List<ParamReadModel> inputParams;
  final List<ParamReadModel> outputParams;

  NodeReadModel? node(String id) {
    for (final item in nodes) {
      if (item.id == id) return item;
    }
    return null;
  }

  factory WorkflowReadModel.fromJson(Map<String, dynamic> json) {
    return WorkflowReadModel(
      workflowId: _str(json['workflowId']),
      name: _str(json['name']),
      description: _maybeStr(json['description']),
      schemaVersion: _int(json['schemaVersion']),
      revision: _int(json['revision']),
      nodes: _list(
        json['nodes'],
      ).map((item) => NodeReadModel.fromJson(_map(item))).toList(),
      connections: _list(
        json['connections'],
      ).map((item) => ConnectionReadModel.fromJson(_map(item))).toList(),
      inputParams: _list(
        json['inputParams'],
      ).map((item) => ParamReadModel.fromJson(_map(item))).toList(),
      outputParams: _list(
        json['outputParams'],
      ).map((item) => ParamReadModel.fromJson(_map(item))).toList(),
    );
  }
}

class NodeSlot {
  const NodeSlot({required this.id, required this.title});

  final String id;
  final String title;

  factory NodeSlot.fromJson(Map<String, dynamic> json) {
    return NodeSlot(id: _str(json['id']), title: _str(json['title']));
  }
}

class ParamFieldSpec {
  const ParamFieldSpec({
    required this.name,
    required this.type,
    required this.children,
    this.required = false,
    this.description,
    this.editor,
  });

  final String name;
  final String type;
  final bool required;
  final String? description;
  final String? editor;
  final List<ParamFieldSpec> children;

  factory ParamFieldSpec.fromJson(Map<String, dynamic> json) {
    return ParamFieldSpec(
      name: _str(json['name']),
      type: _str(json['valueType']),
      required: _bool(json['required']),
      description: _maybeStr(json['description']),
      editor: _maybeStr(json['editor']),
      children: _list(
        json['children'],
      ).map((item) => ParamFieldSpec.fromJson(_map(item))).toList(),
    );
  }
}

class CapabilitySummary {
  const CapabilitySummary({
    required this.typeKey,
    required this.title,
    required this.description,
    required this.version,
    required this.tags,
    this.category,
    this.subcategory,
    this.deprecated = false,
  });

  final String typeKey;
  final String title;
  final String description;
  final int version;
  final List<String> tags;
  final String? category;
  final String? subcategory;
  final bool deprecated;

  factory CapabilitySummary.fromJson(Map<String, dynamic> json) {
    return CapabilitySummary(
      typeKey: _str(json['typeKey']),
      title: _str(json['title']),
      description: _str(json['description']),
      version: _int(json['version']),
      category: _maybeStr(json['category']),
      subcategory: _maybeStr(json['subcategory']),
      deprecated: _bool(json['deprecated']),
      tags: _list(json['tags']).map((item) => item.toString()).toList(),
    );
  }
}

class CapabilityDetail extends CapabilitySummary {
  const CapabilityDetail({
    required super.typeKey,
    required super.title,
    required super.description,
    required super.version,
    required super.tags,
    required this.inputSlots,
    required this.outputSlots,
    required this.inputFields,
    required this.outputFields,
    required this.propertiesFields,
    super.category,
    super.subcategory,
    super.deprecated,
    this.whenToUse,
    this.whenNotToUse,
  });

  final List<NodeSlot> inputSlots;
  final List<NodeSlot> outputSlots;
  final List<ParamFieldSpec> inputFields;
  final List<ParamFieldSpec> outputFields;
  final List<ParamFieldSpec> propertiesFields;
  final String? whenToUse;
  final String? whenNotToUse;

  factory CapabilityDetail.fromJson(Map<String, dynamic> json) {
    List<NodeSlot> slots(
      Object? value,
      String fallbackId,
      String fallbackTitle,
    ) {
      if (value is List && value.isEmpty) return const [];
      final items = _list(value)
          .map((item) => NodeSlot.fromJson(_map(item)))
          .where((item) => item.id.isNotEmpty)
          .toList();
      if (items.isNotEmpty) return items;
      return [NodeSlot(id: fallbackId, title: fallbackTitle)];
    }

    List<ParamFieldSpec> fields(Object? value) {
      return _list(
        _map(value)['fields'],
      ).map((item) => ParamFieldSpec.fromJson(_map(item))).toList();
    }

    return CapabilityDetail(
      typeKey: _str(json['typeKey']),
      title: _str(json['title']),
      description: _str(json['description']),
      version: _int(json['version']),
      category: _maybeStr(json['category']),
      subcategory: _maybeStr(json['subcategory']),
      deprecated: _bool(json['deprecated']),
      tags: _list(json['tags']).map((item) => item.toString()).toList(),
      whenToUse: _maybeStr(json['whenToUse']),
      whenNotToUse: _maybeStr(json['whenNotToUse']),
      inputSlots: slots(json['inputSlots'], 'in', '输入'),
      outputSlots: slots(json['outputSlots'], 'out', '输出'),
      inputFields: fields(json['input']),
      outputFields: fields(json['output']),
      propertiesFields: fields(json['properties']),
    );
  }
}

class ModelReasoningEffortModel {
  const ModelReasoningEffortModel({
    required this.id,
    required this.name,
    this.description,
  });

  final String id;
  final String name;
  final String? description;

  factory ModelReasoningEffortModel.fromJson(Map<String, dynamic> json) {
    return ModelReasoningEffortModel(
      id: _str(json['id']),
      name: _str(json['name']),
      description: _maybeStr(json['description']),
    );
  }
}

class ModelOptionModel {
  const ModelOptionModel({
    required this.provider,
    required this.id,
    required this.name,
    this.description,
    this.inputModalities = const [],
    this.reasoningEfforts = const [],
    this.defaultReasoningEffort,
  });

  final String provider;
  final String id;
  final String name;
  final String? description;
  final List<String> inputModalities;
  final List<ModelReasoningEffortModel> reasoningEfforts;
  final String? defaultReasoningEffort;

  bool get supportsImages => inputModalities.contains('image');

  factory ModelOptionModel.fromJson(Map<String, dynamic> json) {
    return ModelOptionModel(
      provider: _str(json['provider']),
      id: _str(json['id']),
      name: _str(json['name']),
      description: _maybeStr(json['description']),
      inputModalities: _list(
        json['inputModalities'],
      ).map((item) => item.toString()).toList(),
      reasoningEfforts: _list(
        json['reasoningEfforts'],
      ).map((item) => ModelReasoningEffortModel.fromJson(_map(item))).toList(),
      defaultReasoningEffort: _maybeStr(json['defaultReasoningEffort']),
    );
  }
}

/// One script-backed component from the components directory.
class ComponentModel {
  const ComponentModel({
    required this.id,
    required this.typeKey,
    required this.title,
    required this.description,
    this.version = 1,
    this.tags = const [],
    this.input = const {'fields': []},
    this.output = const {'fields': []},
    this.whenToUse,
    this.whenNotToUse,
    this.timeoutMs = 60000,
    this.memoryMb = 128,
    this.idempotent = true,
    this.retryable = false,
    this.script = '',
    this.filePath,
  });

  final String id;
  final String typeKey;
  final String title;
  final String description;
  final int version;
  final List<String> tags;
  final Map<String, dynamic> input;
  final Map<String, dynamic> output;
  final String? whenToUse;
  final String? whenNotToUse;
  final int timeoutMs;
  final int memoryMb;
  final bool idempotent;
  final bool retryable;
  final String script;
  final String? filePath;

  List<Map<String, dynamic>> get inputFields => _fieldsOf(input);
  List<Map<String, dynamic>> get outputFields => _fieldsOf(output);

  factory ComponentModel.fromJson(Map<String, dynamic> json) {
    Map<String, dynamic> paramTree(Object? value, Object? fallbackFields) {
      if (value is Map) {
        return Map<String, dynamic>.from(value);
      }
      if (fallbackFields is List) {
        return <String, dynamic>{'fields': fallbackFields};
      }
      return <String, dynamic>{'fields': <dynamic>[]};
    }

    return ComponentModel(
      id: _str(json['id']),
      typeKey: _str(json['typeKey']),
      title: _str(json['title']),
      description: _str(json['description']),
      version: _int(json['version']) == 0 ? 1 : _int(json['version']),
      tags: _list(json['tags']).map((item) => item.toString()).toList(),
      input: paramTree(json['input'], json['inputFields']),
      output: paramTree(json['output'], json['outputFields']),
      whenToUse: _maybeStr(json['whenToUse']),
      whenNotToUse: _maybeStr(json['whenNotToUse']),
      timeoutMs: json['timeoutMs'] is num
          ? (json['timeoutMs'] as num).toInt()
          : 60000,
      memoryMb: json['memoryMb'] is num
          ? (json['memoryMb'] as num).toInt()
          : 128,
      idempotent: json['idempotent'] != false,
      retryable: json['retryable'] == true,
      script: _str(json['script']),
      filePath: _maybeStr(json['filePath']),
    );
  }

  static List<Map<String, dynamic>> _fieldsOf(Map<String, dynamic> tree) {
    final fields = tree['fields'];
    if (fields is! List) return const [];
    return [
      for (final item in fields)
        if (item is Map) Map<String, dynamic>.from(item),
    ];
  }
}

/// One node upgrade issue reported while loading a task.
class TaskMigrationWarningModel {
  const TaskMigrationWarningModel({
    required this.workflowId,
    required this.nodeId,
    required this.typeKey,
    required this.code,
    required this.message,
  });

  final String workflowId;
  final String nodeId;
  final String typeKey;
  final String code;
  final String message;

  factory TaskMigrationWarningModel.fromJson(Map<String, dynamic> json) {
    return TaskMigrationWarningModel(
      workflowId: _str(json['workflowId']),
      nodeId: _str(json['nodeId']),
      typeKey: _str(json['typeKey']),
      code: _str(json['code']),
      message: _str(json['message']),
    );
  }
}

/// One global site feature-library entry.
class FeatureRecordModel {
  const FeatureRecordModel({
    required this.featureKey,
    required this.content,
    required this.updatedAt,
  });

  final String featureKey;
  final String content;
  final String updatedAt;

  factory FeatureRecordModel.fromJson(Map<String, dynamic> json) {
    return FeatureRecordModel(
      featureKey: _str(json['featureKey']),
      content: _str(json['content']),
      updatedAt: _str(json['updatedAt']),
    );
  }
}

/// Feature-library list response.
class FeatureLibraryListModel {
  const FeatureLibraryListModel({
    required this.features,
    required this.total,
  });

  final List<FeatureRecordModel> features;
  final int total;
}
