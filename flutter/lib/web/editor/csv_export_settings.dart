import 'dart:convert';

import 'package:web/web.dart' as web;

const String _storageKey = 'datamarten.csv-export-settings';
const int _maxEntries = 100;

class CsvExportSettings {
  const CsvExportSettings({required this.fields, required this.includeExtra});

  final List<String> fields;
  final bool includeExtra;
}

String _settingsKey(String taskId, String tableId) =>
    '${taskId.length}:$taskId:${tableId.length}:$tableId';

Map<String, dynamic> _loadAll() {
  try {
    final raw = web.window.localStorage.getItem(_storageKey);
    if (raw == null || raw.isEmpty) return {};
    final decoded = jsonDecode(raw);
    if (decoded is! Map) return {};
    return Map<String, dynamic>.from(decoded);
  } catch (_) {
    return {};
  }
}

CsvExportSettings? loadCsvExportSettings(String taskId, String tableId) {
  final raw = _loadAll()[_settingsKey(taskId, tableId)];
  if (raw is! Map) return null;
  final fields = (raw['fields'] as List?)?.map((item) => '$item').toList();
  if (fields == null) return null;
  return CsvExportSettings(
    fields: fields,
    includeExtra: raw['includeExtra'] != false,
  );
}

void saveCsvExportSettings(
  String taskId,
  String tableId,
  CsvExportSettings settings,
) {
  try {
    final all = _loadAll();
    all[_settingsKey(taskId, tableId)] = {
      'fields': settings.fields,
      'includeExtra': settings.includeExtra,
    };
    final keys = all.keys.toList();
    if (keys.length > _maxEntries) {
      for (final key in keys.take(keys.length - _maxEntries)) {
        all.remove(key);
      }
    }
    web.window.localStorage.setItem(_storageKey, jsonEncode(all));
  } catch (_) {
    // Remembering export settings is best-effort.
  }
}
