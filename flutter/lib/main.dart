// DataMarten Web editor entry.
//
// Build from the flutter/ directory:
//   flutter build web --release --pwa-strategy=none --no-wasm-dry-run
//
// Connects to the standalone runtime API from query parameters:
// `?api=http://127.0.0.1:8768&token=...`.
// This entry never imports the desktop app or dart:io.
import 'package:flutter/material.dart';

import 'web/editor/editor_page.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const DataMartenEditorApp());
}
