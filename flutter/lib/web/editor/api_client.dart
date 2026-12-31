import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:math';
import 'dart:typed_data';

import 'package:http/http.dart' as http;
import 'package:web/web.dart' as web;

import 'models.dart';

class ApiException implements Exception {
  ApiException(this.status, this.code, this.message, [this.issues]);

  final int status;
  final String code;
  final String message;
  final List<dynamic>? issues;

  @override
  String toString() => message;
}

class ApplyResult {
  const ApplyResult({
    required this.workflow,
    required this.revision,
    required this.inverse,
  });

  final WorkflowReadModel workflow;
  final int revision;
  final List<dynamic> inverse;
}

class DataMartenApi {
  DataMartenApi({
    required String baseUrl,
    required this.token,
    http.Client? client,
  }) : _base = baseUrl.replaceAll(RegExp(r'/+$'), ''),
       _client = client ?? http.Client();

  final String _base;
  final String token;
  final http.Client _client;

  /// Identifies this editor instance so it can ignore its own SSE edits.
  final String clientId =
      'client-${DateTime.now().microsecondsSinceEpoch}-'
      '${Random().nextInt(0x7fffffff).toRadixString(16)}';

  Uri _uri(String path) => Uri.parse('$_base$path');

  /// Server-sent domain events. The caller reconnects with the last seq.
  Stream<DomainEventModel> events({int after = 0, String? taskId}) {
    final query = <String, String>{'after': '$after', 'token': token};
    if (taskId != null) query['taskId'] = taskId;
    final source = web.EventSource(
      _uri('/v1/events').replace(queryParameters: query).toString(),
    );
    late final StreamController<DomainEventModel> controller;
    void onMessage(web.Event event) {
      final raw = (event as web.MessageEvent).data?.dartify();
      if (raw is! String) return;
      try {
        final json = jsonDecode(raw);
        if (json is Map) {
          controller.add(
            DomainEventModel.fromJson(Map<String, dynamic>.from(json)),
          );
        }
      } catch (_) {
        // Ignore malformed events and keep the connection alive.
      }
    }

    void onError(web.Event event) {
      source.close();
      if (!controller.isClosed) unawaited(controller.close());
    }

    final messageListener = onMessage.toJS;
    final errorListener = onError.toJS;
    controller = StreamController<DomainEventModel>(
      onListen: () {
        source.addEventListener('message', messageListener);
        source.addEventListener('error', errorListener);
      },
      onCancel: () {
        source.removeEventListener('message', messageListener);
        source.removeEventListener('error', errorListener);
        source.close();
      },
    );
    return controller.stream;
  }

  Future<String> uploadTempFile(String name, List<int> bytes) async {
    final request = http.Request('POST', _uri('/v1/fs/upload-temp'));
    request.headers['authorization'] = 'Bearer $token';
    request.headers['accept'] = 'application/json';
    request.headers['x-datamarten-client'] = clientId;
    request.headers['x-file-name'] = Uri.encodeComponent(name);
    request.headers['content-type'] = 'application/octet-stream';
    request.bodyBytes = bytes;
    final streamed = await _client
        .send(request)
        .timeout(const Duration(seconds: 180));
    final response = await http.Response.fromStream(
      streamed,
    ).timeout(const Duration(seconds: 180));
    final decoded = response.body.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(response.body);
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        decoded is! Map ||
        decoded['ok'] != true) {
      final error = decoded is Map ? decoded['error'] : null;
      final errorMap = error is Map ? error : <String, dynamic>{};
      throw ApiException(
        response.statusCode,
        errorMap['code']?.toString() ?? 'http_error',
        errorMap['message']?.toString() ?? '上传文件失败',
      );
    }
    final path = decoded['path'];
    if (path is! String || path.isEmpty) {
      throw ApiException(500, 'upload-failed', '上传文件失败：未返回路径');
    }
    return path;
  }

  Future<String?> pickFile([
    String? initialPath,
    List<String>? extensions,
  ]) async {
    final trimmed = initialPath?.trim() ?? '';
    final data = await _send(
      'POST',
      '/v1/fs/pick-file',
      body: <String, dynamic>{
        if (trimmed.isNotEmpty) 'initialPath': trimmed,
        if (extensions != null && extensions.isNotEmpty)
          'extensions': extensions,
      },
    );
    final path = data['path'];
    return path is String && path.isNotEmpty ? path : null;
  }

  Future<List<String>> pickFiles([
    String? initialPath,
    List<String>? extensions,
  ]) async {
    final trimmed = initialPath?.trim() ?? '';
    final data = await _send(
      'POST',
      '/v1/fs/pick-file',
      body: <String, dynamic>{
        if (trimmed.isNotEmpty) 'initialPath': trimmed,
        if (extensions != null && extensions.isNotEmpty)
          'extensions': extensions,
        'multiple': true,
      },
    );
    final paths = data['paths'];
    return paths is List
        ? [
            for (final item in paths)
              if (item is String && item.isNotEmpty) item,
          ]
        : <String>[];
  }

  Future<List<String>> listExcelSheets(String path) async {
    final data = await _send(
      'POST',
      '/v1/fs/excel-sheets',
      body: <String, dynamic>{'path': path},
    );
    final sheets = data['sheets'];
    return sheets is List
        ? [
            for (final sheet in sheets)
              if (sheet is String && sheet.isNotEmpty) sheet,
          ]
        : const [];
  }

  Future<List<String>> listTables(String taskId) async {
    final json = await _send(
      'GET',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables',
    );
    final tables = json['tables'];
    if (tables is! List) return const [];
    return [
      for (final table in tables)
        if (table is Map && table['id'] is String) table['id'] as String,
    ];
  }

  Future<Map<String, dynamic>> _send(
    String method,
    String path, {
    Object? body,
  }) async {
    final request = http.Request(method, _uri(path));
    request.headers['authorization'] = 'Bearer $token';
    request.headers['accept'] = 'application/json';
    request.headers['x-datamarten-client'] = clientId;
    if (body != null) {
      request.headers['content-type'] = 'application/json';
      request.body = jsonEncode(body);
    }

    final streamed = await _client
        .send(request)
        .timeout(const Duration(seconds: 60));
    final response = await http.Response.fromStream(
      streamed,
    ).timeout(const Duration(seconds: 60));
    final decoded = response.body.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(response.body);

    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        decoded is! Map ||
        decoded['ok'] != true) {
      final error = decoded is Map ? decoded['error'] : null;
      final errorMap = error is Map ? error : <String, dynamic>{};
      throw ApiException(
        response.statusCode,
        errorMap['code']?.toString() ?? 'http_error',
        errorMap['message']?.toString() ?? '请求失败',
        errorMap['issues'] is List ? errorMap['issues'] as List : null,
      );
    }
    return Map<String, dynamic>.from(decoded);
  }

  Future<List<TaskSummary>> listTasks() async {
    final data = await _send('GET', '/v1/tasks');
    final tasks = data['tasks'];
    return tasks is List
        ? tasks
              .whereType<Map>()
              .map(
                (item) => TaskSummary.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : <TaskSummary>[];
  }

  Future<String> getDataDirectory() async {
    final data = await _send('GET', '/v1/system/data-directory');
    final path = data['path'];
    if (path is String && path.trim().isNotEmpty) return path;
    throw ApiException(500, 'data-directory-unavailable', '未返回数据目录路径');
  }

  Future<String> openDataDirectory() async {
    final data = await _send(
      'POST',
      '/v1/system/open-data-directory',
      body: const <String, dynamic>{},
    );
    final path = data['path'];
    return path is String ? path : '';
  }

  Future<TaskSummary> createTask(
    String name, {
    String? title,
    String? description,
    String? partitionId,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks',
      body: <String, dynamic>{
        'name': name,
        if (title != null && title.trim().isNotEmpty) 'title': title.trim(),
        if (description != null && description.trim().isNotEmpty)
          'description': description.trim(),
        if (partitionId != null && partitionId != 'default')
          'partitionId': partitionId,
      },
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<TaskSummary> quickCreateTask(
    String url, {
    String? partitionId,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/quick-create',
      body: <String, dynamic>{
        'url': url.trim(),
        if (partitionId != null && partitionId != 'default')
          'partitionId': partitionId,
      },
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<TaskSummary> getTask(String taskId) async {
    final data = await _send('GET', '/v1/tasks/${Uri.encodeComponent(taskId)}');
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<WorkflowReadModel> getWorkflow(
    String taskId,
    String workflowId, {
    bool fresh = false,
  }) async {
    final path =
        '/v1/tasks/${Uri.encodeComponent(taskId)}/workflows/'
        '${Uri.encodeComponent(workflowId)}';
    final data = await _send(
      'GET',
      fresh ? '$path?_fresh=${DateTime.now().microsecondsSinceEpoch}' : path,
    );
    return WorkflowReadModel.fromJson(
      Map<String, dynamic>.from(data['workflow'] as Map),
    );
  }

  Future<List<TaskImportTableModel>> importTaskTablesStreamed(
    String taskId,
    List<dynamic> tables, {
    String? databaseBase64,
    bool replace = false,
    required void Function(int completed, int total, String tableId) onProgress,
  }) async {
    final request = http.Request(
      'POST',
      _uri(
        '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/import-legacy/stream',
      ),
    );
    request.headers['authorization'] = 'Bearer $token';
    request.headers['content-type'] = 'application/json';
    request.body = jsonEncode(<String, dynamic>{
      'tables': tables,
      if (databaseBase64 != null) 'databaseBase64': databaseBase64,
      if (replace) 'replace': true,
    });

    final streamed = await _client.send(request);
    if (streamed.statusCode < 200 || streamed.statusCode >= 300) {
      final body = await http.Response.fromStream(streamed);
      throw ApiException(
        streamed.statusCode,
        'table-import-failed',
        body.body.isEmpty ? '数据表导入失败' : body.body,
      );
    }
    var done = false;
    var result = <TaskImportTableModel>[];
    await for (final line
        in streamed.stream
            .transform(utf8.decoder)
            .transform(const LineSplitter())) {
      if (line.trim().isEmpty) continue;
      final decoded = jsonDecode(line);
      if (decoded is! Map) continue;
      final type = decoded['type'];
      if (type == 'table') {
        final index = (decoded['index'] as num?)?.toInt() ?? 0;
        final total = (decoded['total'] as num?)?.toInt() ?? tables.length;
        onProgress(index + 1, total, '${decoded['id'] ?? ''}');
      } else if (type == 'error') {
        throw ApiException(
          500,
          'table-import-failed',
          '${decoded['message'] ?? '数据表导入失败'}',
        );
      } else if (type == 'done') {
        done = true;
        final rawTables = decoded['tables'];
        if (rawTables is List) {
          result = rawTables
              .whereType<Map>()
              .map(
                (item) => TaskImportTableModel.fromJson(
                  Map<String, dynamic>.from(item),
                ),
              )
              .toList();
        }
      }
    }
    if (!done) {
      throw ApiException(500, 'table-import-failed', '数据表导入中断');
    }
    return result;
  }

  Future<void> restoreTaskTables(String taskId, List<dynamic> tables) async {
    await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/restore',
      body: <String, dynamic>{'tables': tables},
    );
  }

  Future<void> syncTaskTables(
    String taskId,
    List<dynamic> tables, {
    required bool overwriteRecords,
  }) async {
    await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/sync',
      body: <String, dynamic>{
        'tables': tables,
        if (overwriteRecords) 'overwriteRecords': true,
      },
    );
  }

  Future<void> importTaskTables(
    String taskId,
    List<dynamic> tables, {
    String? databaseBase64,
  }) async {
    await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/import-legacy',
      body: <String, dynamic>{
        'tables': tables,
        if (databaseBase64 != null) 'databaseBase64': databaseBase64,
      },
    );
  }

  Future<ImportPreviewModel> previewImport(
    Map<String, dynamic> document,
  ) async {
    final data = await _send(
      'POST',
      '/v1/tasks/import/preview',
      body: <String, dynamic>{'document': document},
    );
    return ImportPreviewModel.fromJson(
      Map<String, dynamic>.from(data['preview'] as Map),
    );
  }

  Future<ImportUndoImpactModel> inspectImportedTaskUndo(
    String taskId, {
    int? index,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/import/undo/preview',
      body: <String, dynamic>{if (index != null) 'index': index},
    );
    return ImportUndoImpactModel.fromJson(
      Map<String, dynamic>.from(data['impact'] as Map),
    );
  }

  Future<TaskSummary> undoImportedTaskUpdate(
    String taskId, {
    int? index,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/import/undo',
      body: <String, dynamic>{if (index != null) 'index': index},
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<ImportReplacePreviewModel> previewReplaceImportedTask(
    String taskId,
    Map<String, dynamic> document,
  ) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/import/preview',
      body: <String, dynamic>{'document': document},
    );
    return ImportReplacePreviewModel.fromJson(
      Map<String, dynamic>.from(data['preview'] as Map),
    );
  }

  Future<TaskSummary> replaceTaskFromImport(
    String taskId,
    Map<String, dynamic> document, {
    String? name,
    String resourceMode = 'merge',
    List<String>? workflowIds,
    List<Map<String, dynamic>>? nodeSelections,
    List<Map<String, dynamic>>? connectionSelections,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/import',
      body: <String, dynamic>{
        'document': document,
        if (name != null && name.isNotEmpty) 'name': name,
        if (resourceMode != 'merge') 'resourceMode': resourceMode,
        if (workflowIds != null) 'workflowIds': workflowIds,
        if (nodeSelections != null) 'nodeSelections': nodeSelections,
        if (connectionSelections != null)
          'connectionSelections': connectionSelections,
      },
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<TaskSummary> importTask(
    Map<String, dynamic> document, {
    String? id,
    String? name,
    String? partitionId,
    String resourceMode = 'merge',
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/import',
      body: <String, dynamic>{
        'document': document,
        if (id != null && id.isNotEmpty) 'id': id,
        if (name != null && name.isNotEmpty) 'name': name,
        if (partitionId != null && partitionId != 'default')
          'partitionId': partitionId,
        if (resourceMode != 'merge') 'resourceMode': resourceMode,
      },
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<({TaskSummary task, String? nodeId})> resolveImportIssue(
    String taskId,
    int index, {
    required String action,
    String? typeKey,
    String? script,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/import-issues/$index',
      body: <String, dynamic>{
        'action': action,
        if (typeKey != null && typeKey.isNotEmpty) 'typeKey': typeKey,
        if (script != null) 'script': script,
      },
    );
    return (
      task: TaskSummary.fromJson(
        Map<String, dynamic>.from(data['task'] as Map),
      ),
      nodeId: data['nodeId'] is String ? data['nodeId'] as String : null,
    );
  }

  Future<TaskSummary> createPlaceholdersForIssues(
    String taskId, {
    String? typeKey,
    List<int>? indexes,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/import-issues/placeholder-all',
      body: <String, dynamic>{
        if (typeKey != null && typeKey.isNotEmpty) 'typeKey': typeKey,
        if (indexes != null) 'indexes': indexes,
      },
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<TaskSummary> clearImportIssues(
    String taskId, {
    List<int>? indexes,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/import-issues/clear',
      body: <String, dynamic>{if (indexes != null) 'indexes': indexes},
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<TaskSummary> undoImportIssue(
    String taskId, {
    int? index,
    int? count,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/import-issues/undo',
      body: <String, dynamic>{
        if (index != null) 'index': index,
        if (count != null) 'count': count,
      },
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<AuthoringPlanSessionModel> planAuthoring(
    String taskId, {
    required String goal,
    String? workflowId,
    String? provider,
    String? model,
    List<String> issues = const [],
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/plan',
      body: <String, dynamic>{
        'goal': goal,
        if (workflowId != null) 'workflowId': workflowId,
        if (provider != null) 'provider': provider,
        if (model != null) 'model': model,
        if (issues.isNotEmpty) 'issues': issues,
      },
    );
    return AuthoringPlanSessionModel.fromJson(
      Map<String, dynamic>.from(data['plan'] as Map),
    );
  }

  Future<AuthoringMutationResultModel> applyAuthoring(
    String taskId, {
    required String planId,
    required int expectedRevision,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/apply',
      body: <String, dynamic>{
        'planId': planId,
        'expectedRevision': expectedRevision,
      },
    );
    return AuthoringMutationResultModel.fromJson(
      Map<String, dynamic>.from(data),
    );
  }

  Future<AuthoringMutationResultModel> undoAuthoring(
    String taskId, {
    String? workflowId,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/undo',
      body: <String, dynamic>{if (workflowId != null) 'workflowId': workflowId},
    );
    return AuthoringMutationResultModel.fromJson(
      Map<String, dynamic>.from(data),
    );
  }

  Future<String> createAuthoringChat(
    String taskId, {
    required String workflowId,
    bool fresh = false,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/chat/sessions',
      body: <String, dynamic>{
        'workflowId': workflowId,
        if (fresh) 'fresh': true,
      },
    );
    return data['sessionId'] as String;
  }

  Future<void> sendAuthoringChat(
    String taskId,
    String sessionId,
    String text, {
    List<Map<String, dynamic>> attachments = const [],
    Map<String, dynamic>? context,
  }) async {
    await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/chat/sessions/'
          '${Uri.encodeComponent(sessionId)}/messages',
      body: <String, dynamic>{
        'text': text,
        if (attachments.isNotEmpty) 'attachments': attachments,
        if (context != null) 'context': context,
      },
    );
  }

  Future<void> stopAuthoringChat(String taskId, String sessionId) async {
    await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/chat/sessions/'
          '${Uri.encodeComponent(sessionId)}/stop',
      body: const <String, dynamic>{},
    );
  }

  Future<Map<String, dynamic>?> getAuthoringChatModel(
    String taskId,
    String sessionId,
  ) async {
    final data = await _send(
      'GET',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/chat/sessions/'
          '${Uri.encodeComponent(sessionId)}/model',
    );
    final selection = data['selection'];
    return selection is Map ? Map<String, dynamic>.from(selection) : null;
  }

  Future<Map<String, dynamic>> selectAuthoringChatModel(
    String taskId,
    String sessionId, {
    required String provider,
    required String model,
    String? reasoningEffort,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/chat/sessions/'
          '${Uri.encodeComponent(sessionId)}/model',
      body: <String, dynamic>{
        'provider': provider,
        'model': model,
        if (reasoningEffort != null) 'reasoningEffort': reasoningEffort,
      },
    );
    return Map<String, dynamic>.from(data['selection'] as Map);
  }

  Future<Map<String, dynamic>> getAuthoringChatFileAccess(
    String taskId,
    String sessionId,
  ) async {
    final data = await _send(
      'GET',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/chat/sessions/'
          '${Uri.encodeComponent(sessionId)}/file-access',
    );
    final access = data['fileAccess'];
    return access is Map
        ? Map<String, dynamic>.from(access)
        : <String, dynamic>{'mode': 'read'};
  }

  Future<Map<String, dynamic>> setAuthoringChatFileAccess(
    String taskId,
    String sessionId, {
    required String mode,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/chat/sessions/'
          '${Uri.encodeComponent(sessionId)}/file-access',
      body: <String, dynamic>{'mode': mode},
    );
    final access = data['fileAccess'];
    return access is Map
        ? Map<String, dynamic>.from(access)
        : <String, dynamic>{'mode': 'read'};
  }

  Future<List<Map<String, dynamic>>> pollAuthoringChat(
    String taskId,
    String sessionId, {
    required int after,
  }) async {
    final data = await _send(
      'GET',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/chat/sessions/'
          '${Uri.encodeComponent(sessionId)}/events/poll?after=$after',
    );
    final events = data['events'];
    return events is List
        ? events
              .whereType<Map>()
              .map((event) => Map<String, dynamic>.from(event))
              .toList()
        : const <Map<String, dynamic>>[];
  }

  Future<void> closeAuthoringChat(String taskId, String sessionId) async {
    await _send(
      'DELETE',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/authoring/chat/sessions/'
          '${Uri.encodeComponent(sessionId)}',
    );
  }

  Future<Map<String, dynamic>> exportTask(String taskId) async {
    final data = await _send(
      'GET',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/export',
    );
    return Map<String, dynamic>.from(data['document'] as Map);
  }

  Future<TaskSummary> updateTask(
    String taskId, {
    String? name,
    String? title,
    String? description,
    bool clearTitle = false,
    bool clearDescription = false,
    List<Map<String, Object?>>? inputParams,
    List<Map<String, Object?>>? outputParams,
  }) async {
    final data = await _send(
      'PATCH',
      '/v1/tasks/${Uri.encodeComponent(taskId)}',
      body: <String, dynamic>{
        if (name != null) 'name': name,
        if (clearTitle) 'title': null else if (title != null) 'title': title,
        if (clearDescription)
          'description': null
        else if (description != null)
          'description': description,
        if (inputParams != null) 'inputParams': inputParams,
        if (outputParams != null) 'outputParams': outputParams,
      },
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<TaskSummary> updateBrowserSettings(
    String taskId, {
    required bool showBrowserWindow,
    required bool isolatedBrowser,
  }) async {
    final data = await _send(
      'PATCH',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/browser-settings',
      body: <String, dynamic>{
        'showBrowserWindow': showBrowserWindow,
        'isolatedBrowser': isolatedBrowser,
      },
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<GlobalTaskSettingsModel> getGlobalTaskSettings() async {
    final data = await _send('GET', '/v1/settings/task');
    return GlobalTaskSettingsModel.fromJson(
      Map<String, dynamic>.from(data['settings'] as Map),
    );
  }

  Future<GlobalTaskSettingsModel> updateGlobalTaskSettings({
    required bool browserOverrideEnabled,
    required bool showBrowserWindow,
    required bool isolatedBrowser,
  }) async {
    final data = await _send(
      'PUT',
      '/v1/settings/task',
      body: <String, dynamic>{
        'browserOverrideEnabled': browserOverrideEnabled,
        'showBrowserWindow': showBrowserWindow,
        'isolatedBrowser': isolatedBrowser,
      },
    );
    return GlobalTaskSettingsModel.fromJson(
      Map<String, dynamic>.from(data['settings'] as Map),
    );
  }

  Future<McpDocumentModel> getMcpDocument() async {
    final data = await _send('GET', '/v1/mcp');
    return McpDocumentModel.fromJson(data);
  }

  Future<McpServerModel> createMcpServer(Map<String, dynamic> body) async {
    final data = await _send('POST', '/v1/mcp/servers', body: body);
    return McpServerModel.fromJson(
      Map<String, dynamic>.from(data['server'] as Map),
    );
  }

  Future<McpServerModel> updateMcpServer(
    String id,
    Map<String, dynamic> body,
  ) async {
    final data = await _send(
      'PUT',
      '/v1/mcp/servers/${Uri.encodeComponent(id)}',
      body: body,
    );
    return McpServerModel.fromJson(
      Map<String, dynamic>.from(data['server'] as Map),
    );
  }

  Future<bool> deleteMcpServer(String id) async {
    final data = await _send(
      'DELETE',
      '/v1/mcp/servers/${Uri.encodeComponent(id)}',
    );
    return data['deleted'] == true;
  }

  Future<List<McpToolModel>> refreshMcpTools(String serverId) async {
    final data = await _send(
      'POST',
      '/v1/mcp/servers/${Uri.encodeComponent(serverId)}/refresh',
      body: const <String, dynamic>{},
    );
    final tools = data['tools'];
    return tools is List
        ? tools
              .whereType<Map>()
              .map(
                (item) =>
                    McpToolModel.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : <McpToolModel>[];
  }

  Future<List<ComponentModel>> listComponents() async {
    final data = await _send('GET', '/v1/components');
    final items = data['components'];
    return items is List
        ? items
              .whereType<Map>()
              .map(
                (item) =>
                    ComponentModel.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : <ComponentModel>[];
  }

  Future<ComponentModel> getComponent(String id) async {
    final data = await _send(
      'GET',
      '/v1/components/${Uri.encodeComponent(id)}',
    );
    return ComponentModel.fromJson(
      Map<String, dynamic>.from(data['component'] as Map),
    );
  }

  Future<ComponentModel> createComponent(Map<String, dynamic> body) async {
    final data = await _send('POST', '/v1/components', body: body);
    return ComponentModel.fromJson(
      Map<String, dynamic>.from(data['component'] as Map),
    );
  }

  Future<ComponentModel> updateComponent(
    String id,
    Map<String, dynamic> body,
  ) async {
    final data = await _send(
      'PUT',
      '/v1/components/${Uri.encodeComponent(id)}',
      body: body,
    );
    return ComponentModel.fromJson(
      Map<String, dynamic>.from(data['component'] as Map),
    );
  }

  Future<bool> deleteComponent(String id) async {
    final data = await _send(
      'DELETE',
      '/v1/components/${Uri.encodeComponent(id)}',
    );
    return data['ok'] == true || data['deleted'] == true;
  }

  Future<List<ComponentModel>> refreshComponents() async {
    final data = await _send(
      'POST',
      '/v1/components/refresh',
      body: const <String, dynamic>{},
    );
    final items = data['components'];
    return items is List
        ? items
              .whereType<Map>()
              .map(
                (item) =>
                    ComponentModel.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : <ComponentModel>[];
  }

  Future<List<McpToolModel>> listMcpTools(String serverId) async {
    final data = await _send(
      'GET',
      '/v1/mcp/servers/${Uri.encodeComponent(serverId)}/tools',
    );
    final tools = data['tools'];
    return tools is List
        ? tools
              .whereType<Map>()
              .map(
                (item) =>
                    McpToolModel.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : <McpToolModel>[];
  }

  Future<WebApiDocumentModel> getWebApis() async {
    final data = await _send('GET', '/v1/webapis');
    return WebApiDocumentModel.fromJson(data);
  }

  Future<WebApiProviderModel> createWebApiProvider(
    Map<String, dynamic> body,
  ) async {
    final data = await _send('POST', '/v1/webapis/providers', body: body);
    return WebApiProviderModel.fromJson(
      Map<String, dynamic>.from(data['provider'] as Map),
    );
  }

  Future<WebApiProviderModel> updateWebApiProvider(
    String id,
    Map<String, dynamic> body,
  ) async {
    final data = await _send(
      'PUT',
      '/v1/webapis/providers/${Uri.encodeComponent(id)}',
      body: body,
    );
    return WebApiProviderModel.fromJson(
      Map<String, dynamic>.from(data['provider'] as Map),
    );
  }

  Future<bool> deleteWebApiProvider(String id) async {
    final data = await _send(
      'DELETE',
      '/v1/webapis/providers/${Uri.encodeComponent(id)}',
    );
    return data['deleted'] == true;
  }

  Future<WebApiMethodModel> createWebApiMethod(
    Map<String, dynamic> body,
  ) async {
    final data = await _send('POST', '/v1/webapis/methods', body: body);
    return WebApiMethodModel.fromJson(
      Map<String, dynamic>.from(data['method'] as Map),
    );
  }

  Future<WebApiMethodModel> updateWebApiMethod(
    String id,
    Map<String, dynamic> body,
  ) async {
    final data = await _send(
      'PUT',
      '/v1/webapis/methods/${Uri.encodeComponent(id)}',
      body: body,
    );
    return WebApiMethodModel.fromJson(
      Map<String, dynamic>.from(data['method'] as Map),
    );
  }

  Future<bool> deleteWebApiMethod(String id) async {
    final data = await _send(
      'DELETE',
      '/v1/webapis/methods/${Uri.encodeComponent(id)}',
    );
    return data['deleted'] == true;
  }

  Future<TaskSummary> setActiveWorkflow(
    String taskId,
    String workflowId,
  ) async {
    final data = await _send(
      'PUT',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/active-workflow',
      body: <String, dynamic>{'workflowId': workflowId},
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<bool> resetCounter(
    String taskId, {
    required String runId,
    required String nodeId,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/counters/reset',
      body: <String, dynamic>{'runId': runId, 'nodeId': nodeId},
    );
    return data['reset'] == true;
  }

  Future<List<TaskSummary>> reorderTasks(List<String> taskIds) async {
    final data = await _send(
      'POST',
      '/v1/tasks/order',
      body: <String, dynamic>{'taskIds': taskIds},
    );
    final tasks = data['tasks'];
    return tasks is List
        ? tasks
              .whereType<Map>()
              .map(
                (item) => TaskSummary.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : const <TaskSummary>[];
  }

  Future<TaskSummary> setTaskInputParams(
    String taskId,
    List<Map<String, Object?>> inputParams,
  ) async {
    final data = await _send(
      'PUT',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/input-params',
      body: <String, dynamic>{'inputParams': inputParams},
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<TaskSummary> setTaskVariables(
    String taskId,
    List<TaskVariableModel> variables,
  ) async {
    final data = await _send(
      'PUT',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/variables',
      body: <String, dynamic>{
        'variables': variables.map((item) => item.toJson()).toList(),
      },
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<List<TaskTableInfo>> listTaskTables(String taskId) async {
    final data = await _send(
      'GET',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables',
    );
    final tables = data['tables'];
    return tables is List
        ? tables
              .whereType<Map>()
              .map(
                (item) =>
                    TaskTableInfo.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : <TaskTableInfo>[];
  }

  Future<void> clearTaskTable(String taskId, String tableId) async {
    await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/'
          '${Uri.encodeComponent(tableId)}/clear',
      body: const <String, dynamic>{},
    );
  }

  Future<TaskTableInfo> createTaskTable(
    String taskId,
    String name,
    List<TaskTableField> fields,
  ) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables',
      body: {
        'name': name,
        'fields': fields.map((field) => field.toJson()).toList(),
      },
    );
    return TaskTableInfo.fromJson(
      Map<String, dynamic>.from(data['table'] as Map),
    );
  }

  Future<TaskTableInfo> renameTaskTableName(
    String taskId,
    String tableId,
    String name,
  ) async {
    final data = await _send(
      'PATCH',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/'
          '${Uri.encodeComponent(tableId)}',
      body: {'name': name},
    );
    return TaskTableInfo.fromJson(
      Map<String, dynamic>.from(data['table'] as Map),
    );
  }

  Future<TaskTableInfo> setTaskTableCursor(
    String taskId,
    String tableId,
    int? rowId,
  ) async {
    final data = rowId == null
        ? await _send(
            'DELETE',
            '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/'
                '${Uri.encodeComponent(tableId)}/cursor',
          )
        : await _send(
            'POST',
            '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/'
                '${Uri.encodeComponent(tableId)}/cursor',
            body: {'rowId': rowId},
          );
    return TaskTableInfo.fromJson(
      Map<String, dynamic>.from(data['table'] as Map),
    );
  }

  Future<void> deleteTaskTable(String taskId, String tableId) async {
    await _send(
      'DELETE',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/'
          '${Uri.encodeComponent(tableId)}',
    );
  }

  Future<TaskTableInfo> updateTaskTableFields(
    String taskId,
    String tableId,
    List<TaskTableField> fields,
  ) async {
    final data = await _send(
      'PUT',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/'
          '${Uri.encodeComponent(tableId)}/fields',
      body: {'fields': fields.map((field) => field.toJson()).toList()},
    );
    return TaskTableInfo.fromJson(
      Map<String, dynamic>.from(data['table'] as Map),
    );
  }

  Future<int> writeTaskTableRecords(
    String taskId,
    String tableId,
    List<Map<String, dynamic>> rows, {
    List<String> keyFields = const [],
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/'
          '${Uri.encodeComponent(tableId)}/records',
      body: {'rows': rows, 'keyFields': keyFields},
    );
    return (data['written'] as num?)?.toInt() ?? 0;
  }

  Future<int> deleteTaskTableRecords(
    String taskId,
    String tableId,
    List<Map<String, dynamic>> keys,
    List<String> keyFields,
  ) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/'
          '${Uri.encodeComponent(tableId)}/records/delete',
      body: {'keys': keys, 'keyFields': keyFields},
    );
    return (data['deleted'] as num?)?.toInt() ?? 0;
  }

  Future<void> updateTaskTableRow(
    String taskId,
    String tableId,
    int rowId,
    Map<String, dynamic> row,
  ) async {
    await _send(
      'PATCH',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/'
          '${Uri.encodeComponent(tableId)}/rows/$rowId',
      body: {'row': row},
    );
  }

  Future<int> deleteTaskTableRows(
    String taskId,
    String tableId,
    List<int> rowIds,
  ) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/'
          '${Uri.encodeComponent(tableId)}/rows/delete',
      body: {'rowIds': rowIds},
    );
    return (data['deleted'] as num?)?.toInt() ?? 0;
  }

  Future<TaskTableRecordPage> getTaskTableRecords(
    String taskId,
    String tableId, {
    int limit = 100,
    int offset = 0,
    String? search,
    String? sort,
    String? direction,
    List<Map<String, String>>? filters,
  }) async {
    final query = <String, String>{
      'limit': '$limit',
      'offset': '$offset',
      if (search != null && search.isNotEmpty) 'q': search,
      if (sort != null && sort.isNotEmpty) 'sort': sort,
      if (direction != null && direction.isNotEmpty) 'direction': direction,
      if (filters != null && filters.isNotEmpty) 'filters': jsonEncode(filters),
    };
    final queryString = query.entries
        .map(
          (entry) =>
              '${Uri.encodeQueryComponent(entry.key)}='
              '${Uri.encodeQueryComponent(entry.value)}',
        )
        .join('&');
    final data = await _send(
      'GET',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/tables/'
          '${Uri.encodeComponent(tableId)}/records?$queryString',
    );
    return TaskTableRecordPage.fromJson(data);
  }

  Future<List<PartitionSummary>> listPartitions() async {
    final data = await _send('GET', '/v1/partitions');
    final partitions = data['partitions'];
    return partitions is List
        ? partitions
              .whereType<Map>()
              .map(
                (item) =>
                    PartitionSummary.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : <PartitionSummary>[];
  }

  Future<String> getActivePartitionId() async {
    final data = await _send('GET', '/v1/ui-state');
    final value = data['activePartitionId'];
    return value is String && value.isNotEmpty ? value : 'default';
  }

  Future<String> setActivePartitionId(String partitionId) async {
    final data = await _send(
      'PUT',
      '/v1/ui-state',
      body: <String, dynamic>{'activePartitionId': partitionId},
    );
    final value = data['activePartitionId'];
    return value is String && value.isNotEmpty ? value : 'default';
  }

  Future<PartitionSummary> createPartition(
    String name, {
    String? description,
  }) async {
    final data = await _send(
      'POST',
      '/v1/partitions',
      body: <String, dynamic>{
        'name': name,
        if (description != null && description.trim().isNotEmpty)
          'description': description.trim(),
      },
    );
    return PartitionSummary.fromJson(
      Map<String, dynamic>.from(data['partition'] as Map),
    );
  }

  Future<PartitionSummary> updatePartition(
    String partitionId, {
    String? name,
    String? description,
  }) async {
    final data = await _send(
      'PATCH',
      '/v1/partitions/${Uri.encodeComponent(partitionId)}',
      body: <String, dynamic>{
        if (name != null && name.trim().isNotEmpty) 'name': name.trim(),
        if (description != null) 'description': description,
      },
    );
    return PartitionSummary.fromJson(
      Map<String, dynamic>.from(data['partition'] as Map),
    );
  }

  Future<bool> deletePartition(String partitionId) async {
    final data = await _send(
      'DELETE',
      '/v1/partitions/${Uri.encodeComponent(partitionId)}',
    );
    return data['deleted'] == true;
  }

  Future<TaskSummary> moveTask(String taskId, {String? partitionId}) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/move',
      body: <String, dynamic>{
        if (partitionId != null) 'partitionId': partitionId,
      },
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<TaskSummary> duplicateTask(String taskId, {String? name}) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/duplicate',
      body: <String, dynamic>{
        if (name != null && name.trim().isNotEmpty) 'name': name.trim(),
      },
    );
    return TaskSummary.fromJson(Map<String, dynamic>.from(data['task'] as Map));
  }

  Future<void> deleteTask(String taskId) async {
    await _send('DELETE', '/v1/tasks/${Uri.encodeComponent(taskId)}');
  }

  Future<WorkflowReadModel> createWorkflow(String taskId, String name) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/workflows',
      body: {'name': name},
    );
    return WorkflowReadModel.fromJson(
      Map<String, dynamic>.from(data['workflow'] as Map),
    );
  }

  Future<WorkflowReadModel> renameWorkflow(
    String taskId,
    String workflowId,
    String name, {
    String? description,
  }) async {
    final data = await _send(
      'PATCH',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/workflows/'
          '${Uri.encodeComponent(workflowId)}',
      body: {'name': name, if (description != null) 'description': description},
    );
    return WorkflowReadModel.fromJson(
      Map<String, dynamic>.from(data['workflow'] as Map),
    );
  }

  Future<List<WorkflowSummary>> reorderWorkflows(
    String taskId,
    List<String> workflowIds,
  ) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/workflows/reorder',
      body: {'workflowIds': workflowIds},
    );
    return (data['workflows'] as List)
        .whereType<Map>()
        .map(
          (item) => WorkflowSummary.fromJson(Map<String, dynamic>.from(item)),
        )
        .toList();
  }

  Future<WorkflowReadModel> duplicateWorkflow(
    String taskId,
    String workflowId, {
    String? name,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/workflows/'
          '${Uri.encodeComponent(workflowId)}/duplicate',
      body: {if (name != null) 'name': name},
    );
    return WorkflowReadModel.fromJson(
      Map<String, dynamic>.from(data['workflow'] as Map),
    );
  }

  Future<String?> deleteWorkflow(String taskId, String workflowId) async {
    final data = await _send(
      'DELETE',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/workflows/'
          '${Uri.encodeComponent(workflowId)}',
    );
    final active = data['activeWorkflowId'];
    return active is String ? active : null;
  }

  Future<List<ModelOptionModel>> listModels() async {
    final data = await _send('GET', '/v1/models');
    final items = data['models'];
    return items is List
        ? items
              .whereType<Map>()
              .map(
                (item) =>
                    ModelOptionModel.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : const <ModelOptionModel>[];
  }

  Future<List<CapabilitySummary>> listCapabilities() async {
    final data = await _send('GET', '/v1/catalog');
    final items = data['capabilities'];
    return items is List
        ? items
              .whereType<Map>()
              .map(
                (item) =>
                    CapabilitySummary.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : <CapabilitySummary>[];
  }

  Future<CapabilityDetail> getCapability(String typeKey) async {
    final data = await _send(
      'GET',
      '/v1/catalog/${Uri.encodeComponent(typeKey)}',
    );
    return CapabilityDetail.fromJson(
      Map<String, dynamic>.from(data['capability'] as Map),
    );
  }

  Future<Map<String, dynamic>> createNode(String typeKey) async {
    final data = await _send(
      'POST',
      '/v1/catalog/${Uri.encodeComponent(typeKey)}/instances',
      body: const <String, dynamic>{},
    );
    return Map<String, dynamic>.from(data['node'] as Map);
  }

  Future<RunRecordModel> startRun(
    String taskId,
    String workflowId, {
    String? trigger,
  }) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/workflows/'
          '${Uri.encodeComponent(workflowId)}/run',
      body: <String, dynamic>{if (trigger != null) 'trigger': trigger},
    );
    return RunRecordModel.fromJson(
      Map<String, dynamic>.from(data['run'] as Map),
    );
  }

  Future<RunRecordModel> runNode(
    String taskId,
    String workflowId,
    String nodeId,
  ) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/workflows/'
          '${Uri.encodeComponent(workflowId)}/nodes/'
          '${Uri.encodeComponent(nodeId)}/run',
      body: const <String, dynamic>{},
    );
    return RunRecordModel.fromJson(
      Map<String, dynamic>.from(data['run'] as Map),
    );
  }

  Future<void> stopNodeRun(
    String taskId,
    String workflowId,
    String nodeId,
  ) async {
    await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/workflows/'
          '${Uri.encodeComponent(workflowId)}/nodes/'
          '${Uri.encodeComponent(nodeId)}/stop',
      body: const <String, dynamic>{},
    );
  }

  Future<RunRecordModel> getRun(String runId) async {
    final data = await _send('GET', '/v1/runs/${Uri.encodeComponent(runId)}');
    return RunRecordModel.fromJson(
      Map<String, dynamic>.from(data['run'] as Map),
    );
  }

  Future<List<RunRecordModel>> listRuns(
    String taskId,
    String workflowId,
  ) async {
    final data = await _send(
      'GET',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/workflows/'
          '${Uri.encodeComponent(workflowId)}/runs',
    );
    final runs = data['runs'];
    return runs is List
        ? runs
              .whereType<Map>()
              .map(
                (item) =>
                    RunRecordModel.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : <RunRecordModel>[];
  }

  Future<bool> pauseRun(String runId) async {
    final data = await _send(
      'POST',
      '/v1/runs/${Uri.encodeComponent(runId)}/pause',
      body: const <String, dynamic>{},
    );
    return data['paused'] == true;
  }

  Future<RunRecordModel> resumeRun(String runId, {String? action}) async {
    final data = await _send(
      'POST',
      '/v1/runs/${Uri.encodeComponent(runId)}/resume',
      body: action == null
          ? const <String, dynamic>{}
          : <String, dynamic>{'action': action},
    );
    return RunRecordModel.fromJson(
      Map<String, dynamic>.from(data['run'] as Map),
    );
  }

  Future<bool> cancelRun(String runId) async {
    final data = await _send(
      'POST',
      '/v1/runs/${Uri.encodeComponent(runId)}/cancel',
      body: const <String, dynamic>{},
    );
    return data['cancelled'] == true;
  }

  Future<ApplyResult> apply(
    String taskId,
    String workflowId,
    int expectedRevision,
    List<dynamic> commands,
  ) async {
    final data = await _send(
      'POST',
      '/v1/tasks/${Uri.encodeComponent(taskId)}/workflows/'
          '${Uri.encodeComponent(workflowId)}/apply',
      body: {'expectedRevision': expectedRevision, 'commands': commands},
    );
    return ApplyResult(
      workflow: WorkflowReadModel.fromJson(
        Map<String, dynamic>.from(data['workflow'] as Map),
      ),
      revision: data['revision'] is num ? (data['revision'] as num).toInt() : 0,
      inverse: data['inverse'] is List ? data['inverse'] as List : const [],
    );
  }

  Future<FeatureLibraryListModel> listFeatures({
    String? query,
    int limit = 200,
    int offset = 0,
  }) async {
    final params = <String, String>{
      'limit': '$limit',
      'offset': '$offset',
      if (query != null && query.trim().isNotEmpty) 'query': query.trim(),
    };
    final data = await _send(
      'GET',
      '/v1/features?${Uri(queryParameters: params).query}',
    );
    final features = data['features'];
    return FeatureLibraryListModel(
      features: features is List
          ? features
                .whereType<Map>()
                .map(
                  (item) =>
                      FeatureRecordModel.fromJson(Map<String, dynamic>.from(item)),
                )
                .toList()
          : <FeatureRecordModel>[],
      total: data['total'] is num ? (data['total'] as num).toInt() : 0,
    );
  }

  Future<FeatureRecordModel> saveFeature(
    String featureKey,
    String content, {
    bool replace = false,
  }) async {
    final data = await _send(
      'PUT',
      '/v1/features/${Uri.encodeComponent(featureKey)}',
      body: <String, dynamic>{
        'content': content,
        if (replace) 'replace': true,
      },
    );
    return FeatureRecordModel.fromJson(
      Map<String, dynamic>.from(data['feature'] as Map),
    );
  }

  Future<void> deleteFeature(String featureKey) async {
    await _send(
      'DELETE',
      '/v1/features/${Uri.encodeComponent(featureKey)}',
    );
  }

  Future<Uint8List> exportFeatureDatabase() async {
    final request = http.Request('GET', _uri('/v1/features/export'));
    request.headers['authorization'] = 'Bearer $token';
    request.headers['accept'] = 'application/vnd.sqlite3';
    final streamed = await _client
        .send(request)
        .timeout(const Duration(seconds: 120));
    final response = await http.Response.fromStream(
      streamed,
    ).timeout(const Duration(seconds: 120));
    if (response.statusCode < 200 || response.statusCode >= 300) {
      Map<String, dynamic> decoded = <String, dynamic>{};
      try {
        final parsed = jsonDecode(response.body);
        if (parsed is Map) decoded = Map<String, dynamic>.from(parsed);
      } catch (_) {
        // Ignore non-JSON error bodies.
      }
      final error = decoded['error'];
      final errorMap = error is Map ? error : <String, dynamic>{};
      throw ApiException(
        response.statusCode,
        errorMap['code']?.toString() ?? 'http_error',
        errorMap['message']?.toString() ?? '导出特征库失败',
      );
    }
    return response.bodyBytes;
  }

  Future<Map<String, dynamic>> importFeatureDatabase(Uint8List bytes) async {
    final request = http.Request('POST', _uri('/v1/features/import'));
    request.headers['authorization'] = 'Bearer $token';
    request.headers['accept'] = 'application/json';
    request.headers['content-type'] = 'application/vnd.sqlite3';
    request.bodyBytes = bytes;
    final streamed = await _client
        .send(request)
        .timeout(const Duration(seconds: 120));
    final response = await http.Response.fromStream(
      streamed,
    ).timeout(const Duration(seconds: 120));
    final decoded = response.body.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(response.body);
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        decoded is! Map ||
        decoded['ok'] != true) {
      final error = decoded is Map ? decoded['error'] : null;
      final errorMap = error is Map ? error : <String, dynamic>{};
      throw ApiException(
        response.statusCode,
        errorMap['code']?.toString() ?? 'http_error',
        errorMap['message']?.toString() ?? '导入特征库失败',
      );
    }
    final summary = decoded['summary'];
    return summary is Map ? Map<String, dynamic>.from(summary) : <String, dynamic>{};
  }

  Future<String> createFeatureChatSession({bool fresh = false}) async {
    final data = await _send(
      'POST',
      '/v1/features/chat/sessions',
      body: <String, dynamic>{if (fresh) 'fresh': true},
    );
    return data['sessionId'] as String;
  }

  Future<void> sendFeatureChat(String sessionId, String text) async {
    await _send(
      'POST',
      '/v1/features/chat/sessions/${Uri.encodeComponent(sessionId)}/messages',
      body: <String, dynamic>{'text': text},
    );
  }

  Future<void> stopFeatureChat(String sessionId) async {
    await _send(
      'POST',
      '/v1/features/chat/sessions/${Uri.encodeComponent(sessionId)}/stop',
      body: const <String, dynamic>{},
    );
  }

  Future<Map<String, dynamic>?> getFeatureChatModel(String sessionId) async {
    final data = await _send(
      'GET',
      '/v1/features/chat/sessions/${Uri.encodeComponent(sessionId)}/model',
    );
    final selection = data['selection'];
    return selection is Map ? Map<String, dynamic>.from(selection) : null;
  }

  Future<Map<String, dynamic>> selectFeatureChatModel(
    String sessionId, {
    required String provider,
    required String model,
    String? reasoningEffort,
  }) async {
    final data = await _send(
      'POST',
      '/v1/features/chat/sessions/${Uri.encodeComponent(sessionId)}/model',
      body: <String, dynamic>{
        'provider': provider,
        'model': model,
        if (reasoningEffort != null) 'reasoningEffort': reasoningEffort,
      },
    );
    return Map<String, dynamic>.from(data['selection'] as Map);
  }

  Future<Map<String, dynamic>> getFeatureChatFileAccess(
    String sessionId,
  ) async {
    final data = await _send(
      'GET',
      '/v1/features/chat/sessions/${Uri.encodeComponent(sessionId)}/file-access',
    );
    final access = data['fileAccess'];
    return access is Map
        ? Map<String, dynamic>.from(access)
        : <String, dynamic>{'mode': 'read'};
  }

  Future<Map<String, dynamic>> setFeatureChatFileAccess(
    String sessionId, {
    required String mode,
  }) async {
    final data = await _send(
      'POST',
      '/v1/features/chat/sessions/${Uri.encodeComponent(sessionId)}/file-access',
      body: <String, dynamic>{'mode': mode},
    );
    final access = data['fileAccess'];
    return access is Map
        ? Map<String, dynamic>.from(access)
        : <String, dynamic>{'mode': 'read'};
  }

  Future<List<Map<String, dynamic>>> pollFeatureChat(
    String sessionId, {
    required int after,
  }) async {
    final data = await _send(
      'GET',
      '/v1/features/chat/sessions/${Uri.encodeComponent(sessionId)}/events/poll?after=$after',
    );
    final events = data['events'];
    return events is List
        ? events
              .whereType<Map>()
              .map((event) => Map<String, dynamic>.from(event))
              .toList()
        : const <Map<String, dynamic>>[];
  }

  Future<void> closeFeatureChat(String sessionId) async {
    await _send(
      'DELETE',
      '/v1/features/chat/sessions/${Uri.encodeComponent(sessionId)}',
    );
  }
}
