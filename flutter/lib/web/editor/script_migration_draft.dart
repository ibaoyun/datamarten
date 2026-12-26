import 'dart:convert';

import 'package:web/web.dart' as web;

const String _storageKey = 'datamarten.script-migration-drafts';
const int _maxDrafts = 50;

class ScriptMigrationDraft {
  const ScriptMigrationDraft({required this.text, required this.savedAt});

  final String text;
  final String savedAt;
}

class ScriptMigrationDraftEntry {
  const ScriptMigrationDraftEntry({
    required this.taskId,
    required this.index,
    required this.taskName,
    required this.nodeName,
    required this.text,
    required this.savedAt,
  });

  final String taskId;
  final int index;
  final String taskName;
  final String nodeName;
  final String text;
  final String savedAt;
}

List<ScriptMigrationDraftEntry> loadScriptMigrationDrafts() {
  final entries = <ScriptMigrationDraftEntry>[];
  for (final entry in _loadAll().entries) {
    final raw = entry.value;
    if (raw is! Map || raw['text'] is! String) continue;
    final separator = entry.key.lastIndexOf(':');
    if (separator <= 0) continue;
    final taskId = entry.key.substring(0, separator);
    final index = int.tryParse(entry.key.substring(separator + 1));
    if (index == null) continue;
    entries.add(
      ScriptMigrationDraftEntry(
        taskId: taskId,
        index: index,
        taskName: '${raw['taskName'] ?? taskId}',
        nodeName: '${raw['nodeName'] ?? '待修复 #$index'}',
        text: raw['text'] as String,
        savedAt: '${raw['savedAt'] ?? ''}',
      ),
    );
  }
  entries.sort((a, b) => b.savedAt.compareTo(a.savedAt));
  return entries;
}

String _draftKey(String taskId, int index) => '$taskId:$index';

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

ScriptMigrationDraft? loadScriptMigrationDraft(String taskId, int index) {
  final raw = _loadAll()[_draftKey(taskId, index)];
  if (raw is! Map || raw['text'] is! String) return null;
  return ScriptMigrationDraft(
    text: raw['text'] as String,
    savedAt: '${raw['savedAt'] ?? ''}',
  );
}

void saveScriptMigrationDraft(
  String taskId,
  int index,
  String text, {
  String? taskName,
  String? nodeName,
}) {
  try {
    final key = _draftKey(taskId, index);
    final all = _loadAll();
    final existing = all[key];
    final existingMap = existing is Map
        ? Map<String, dynamic>.from(existing)
        : <String, dynamic>{};
    all[key] = {
      'text': text,
      'savedAt': DateTime.now().toUtc().toIso8601String(),
      if (taskName != null)
        'taskName': taskName
      else if (existingMap['taskName'] != null)
        'taskName': existingMap['taskName'],
      if (nodeName != null)
        'nodeName': nodeName
      else if (existingMap['nodeName'] != null)
        'nodeName': existingMap['nodeName'],
    };
    final keys = all.keys.toList();
    if (keys.length > _maxDrafts) {
      for (final key in keys.take(keys.length - _maxDrafts)) {
        all.remove(key);
      }
    }
    web.window.localStorage.setItem(_storageKey, jsonEncode(all));
  } catch (_) {
    // Draft saving is best-effort.
  }
}

void clearAllScriptMigrationDrafts() {
  try {
    web.window.localStorage.removeItem(_storageKey);
  } catch (_) {
    // Ignore storage failures.
  }
}

void clearScriptMigrationDraft(String taskId, int index) {
  try {
    final all = _loadAll();
    all.remove(_draftKey(taskId, index));
    if (all.isEmpty) {
      web.window.localStorage.removeItem(_storageKey);
    } else {
      web.window.localStorage.setItem(_storageKey, jsonEncode(all));
    }
  } catch (_) {
    // Ignore storage failures.
  }
}
