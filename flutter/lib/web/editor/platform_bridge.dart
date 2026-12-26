import 'dart:async';
import 'dart:js_interop';

import 'package:web/web.dart' as web;

/// Native bridge exposed by the standalone DataMarten Electron desktop shell.
extension type _DesktopBridge(JSObject _) implements JSObject {
  external JSAny? capabilities();
  external JSPromise<JSAny?> pickFile(JSAny? options);
  external JSPromise<JSAny?> pickFiles(JSAny? options);
  external JSPromise<JSAny?> pickDirectory(JSAny? options);
  external JSPromise<JSAny?> pickOutputFile(JSAny? options);
  external JSPromise<JSAny?> revealPath(JSAny? path);
}

@JS('__DATAMARTEN_DESKTOP__')
external _DesktopBridge? get _desktopBridge;

enum _BridgeMode { none, direct, parent }

/// Platform capabilities provided by the surrounding host shell.
///
/// Supports:
/// - direct Electron preload (`__DATAMARTEN_DESKTOP__`) in the standalone shell;
/// - parent iframe message bridge in Harness Desktop, forwarded by the
///   DataMarten client plugin to Harness's host path/directory APIs.
///
/// In a plain browser no bridge is available and callers fall back to local
/// runtime native dialogs or browser uploads.
class EditorPlatformBridge {
  EditorPlatformBridge._();

  static final EditorPlatformBridge instance = EditorPlatformBridge._();

  static const _requestType = 'datamarten-desktop:request';
  static const _responseType = 'datamarten-desktop:response';

  Future<bool>? _initialization;
  _BridgeMode _mode = _BridgeMode.none;
  bool _supportsReveal = false;
  bool _listening = false;
  int _nextId = 0;
  final Map<String, Completer<Object?>> _pending =
      <String, Completer<Object?>>{};
  late final JSFunction _messageListener = _onMessage.toJS;

  bool get isDesktop => _mode != _BridgeMode.none;

  bool get supportsRevealPath => _mode == _BridgeMode.direct && _supportsReveal;

  Future<bool> ensureInitialized() {
    return _initialization ??= _initialize();
  }

  Future<bool> _initialize() async {
    final direct = _desktopBridge;
    if (direct != null) {
      try {
        final raw = direct.capabilities()?.dartify();
        if (raw is Map &&
            (raw['filePicker'] == true ||
                raw['directoryPicker'] == true ||
                raw['revealPath'] == true)) {
          _mode = _BridgeMode.direct;
          _supportsReveal = raw['revealPath'] == true;
          return true;
        }
      } catch (_) {
        // Fall through to the parent iframe bridge.
      }
    }
    if (!_listening) {
      web.window.addEventListener('message', _messageListener);
      _listening = true;
    }
    try {
      final raw = await _request(
        'capabilities',
        const <String, Object?>{},
        timeout: const Duration(milliseconds: 800),
      );
      if (raw is Map &&
          (raw['filePicker'] == true ||
              raw['directoryPicker'] == true ||
              raw['revealPath'] == true)) {
        _mode = _BridgeMode.parent;
        _supportsReveal = raw['revealPath'] == true;
        return true;
      }
    } catch (_) {
      // No host bridge available.
    }
    _mode = _BridgeMode.none;
    return false;
  }

  Future<Object?> _request(
    String method,
    Map<String, Object?> params, {
    Duration? timeout,
  }) {
    final parent = web.window.parent;
    if (parent == null) return Future<Object?>.value(null);
    final id = 'dm-${DateTime.now().microsecondsSinceEpoch}-${_nextId++}';
    final completer = Completer<Object?>();
    _pending[id] = completer;
    final message = <String, Object?>{
      'type': _requestType,
      'id': id,
      'method': method,
      'params': params,
    };
    try {
      parent.postMessage(message.jsify(), '*'.toJS);
    } catch (error, stackTrace) {
      _pending.remove(id);
      return Future<Object?>.error(error, stackTrace);
    }
    if (timeout != null) {
      Timer(timeout, () {
        final pending = _pending.remove(id);
        if (pending != null && !pending.isCompleted) {
          pending.complete(null);
        }
      });
    }
    return completer.future;
  }

  void _onMessage(web.Event event) {
    final message = event as web.MessageEvent;
    final raw = message.data?.dartify();
    if (raw is! Map) return;
    if (raw['type'] != _responseType) return;
    final id = raw['id'];
    if (id is! String) return;
    final pending = _pending.remove(id);
    if (pending == null || pending.isCompleted) return;
    if (raw['ok'] == true) {
      pending.complete(raw['result']);
    } else {
      pending.completeError(
        StateError(raw['error']?.toString() ?? 'desktop bridge error'),
      );
    }
  }

  _DesktopBridge? get _directBridge {
    if (_mode != _BridgeMode.direct) return null;
    return _desktopBridge;
  }

  Future<String?> pickFile({
    String? initialPath,
    List<String>? extensions,
  }) async {
    await ensureInitialized();
    final options = <String, Object?>{
      if (initialPath != null && initialPath.trim().isNotEmpty)
        'initialPath': initialPath.trim(),
      if (extensions != null && extensions.isNotEmpty) 'extensions': extensions,
    };
    final direct = _directBridge;
    if (direct != null) {
      final result = (await direct.pickFile(options.jsify()).toDart)?.dartify();
      return result is String && result.isNotEmpty ? result : null;
    }
    if (_mode != _BridgeMode.parent) return null;
    final result = await _request(
      'pickFile',
      options,
      timeout: const Duration(minutes: 10),
    );
    return result is String && result.isNotEmpty ? result : null;
  }

  Future<List<String>> pickFiles({
    String? initialPath,
    List<String>? extensions,
  }) async {
    await ensureInitialized();
    final options = <String, Object?>{
      if (initialPath != null && initialPath.trim().isNotEmpty)
        'initialPath': initialPath.trim(),
      if (extensions != null && extensions.isNotEmpty) 'extensions': extensions,
    };
    final direct = _directBridge;
    if (direct != null) {
      final result = (await direct.pickFiles(options.jsify()).toDart)
          ?.dartify();
      if (result is! List) return const [];
      return [
        for (final item in result)
          if (item is String && item.isNotEmpty) item,
      ];
    }
    if (_mode != _BridgeMode.parent) return const [];
    final result = await _request(
      'pickFiles',
      options,
      timeout: const Duration(minutes: 10),
    );
    if (result is! List) return const [];
    return [
      for (final item in result)
        if (item is String && item.isNotEmpty) item,
    ];
  }

  Future<String?> pickDirectory({String? initialPath}) async {
    await ensureInitialized();
    final options = <String, Object?>{
      if (initialPath != null && initialPath.trim().isNotEmpty)
        'initialPath': initialPath.trim(),
    };
    final direct = _directBridge;
    if (direct != null) {
      final result = (await direct.pickDirectory(options.jsify()).toDart)
          ?.dartify();
      return result is String && result.isNotEmpty ? result : null;
    }
    if (_mode != _BridgeMode.parent) return null;
    final result = await _request(
      'pickDirectory',
      options,
      timeout: const Duration(minutes: 10),
    );
    return result is String && result.isNotEmpty ? result : null;
  }

  Future<String?> pickOutputFile({
    String? initialPath,
    String? suggestedName,
    List<String>? extensions,
  }) async {
    await ensureInitialized();
    final options = <String, Object?>{
      if (initialPath != null && initialPath.trim().isNotEmpty)
        'initialPath': initialPath.trim(),
      if (suggestedName != null && suggestedName.trim().isNotEmpty)
        'suggestedName': suggestedName.trim(),
      if (extensions != null && extensions.isNotEmpty) 'extensions': extensions,
    };
    final direct = _directBridge;
    if (direct != null) {
      final result = (await direct.pickOutputFile(options.jsify()).toDart)
          ?.dartify();
      return result is String && result.isNotEmpty ? result : null;
    }
    if (_mode != _BridgeMode.parent) return null;
    final result = await _request(
      'pickOutputFile',
      options,
      timeout: const Duration(minutes: 10),
    );
    return result is String && result.isNotEmpty ? result : null;
  }

  Future<bool> revealPath(String path) async {
    await ensureInitialized();
    final direct = _directBridge;
    if (direct == null || !_supportsReveal) return false;
    final result = (await direct.revealPath(path.toJS).toDart)?.dartify();
    return result == true;
  }
}
