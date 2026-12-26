import 'dart:convert';
import 'dart:typed_data';

import 'package:web/web.dart' as web;

/// Downloads text content as a file in the browser.
void downloadTextFile(
  String filename,
  String content, {
  String mimeType = 'application/json',
}) {
  final url = 'data:$mimeType;charset=utf-8,${Uri.encodeComponent(content)}';
  final anchor = web.HTMLAnchorElement()
    ..href = url
    ..download = filename
    ..style.display = 'none';
  web.document.body?.append(anchor);
  anchor.click();
  anchor.remove();
}

/// Downloads binary content (for example xlsx) as a file in the browser.
void downloadBytesFile(
  String filename,
  Uint8List bytes, {
  String mimeType = 'application/octet-stream',
}) {
  final url = 'data:$mimeType;base64,${base64Encode(bytes)}';
  final anchor = web.HTMLAnchorElement()
    ..href = url
    ..download = filename
    ..style.display = 'none';
  web.document.body?.append(anchor);
  anchor.click();
  anchor.remove();
}

/// Opens printable HTML in a new tab (browser print dialog can save as PDF).
void openPrintableHtml(String html) {
  final url = 'data:text/html;charset=utf-8,${Uri.encodeComponent(html)}';
  web.window.open(url, '_blank');
}
