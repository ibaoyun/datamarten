import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// Large read-only viewer for one node's run output or error.
class NodeResultDialog extends StatelessWidget {
  const NodeResultDialog({
    super.key,
    required this.title,
    required this.status,
    required this.text,
  });

  final String title;
  final String status;
  final String text;

  static Future<void> show(
    BuildContext context, {
    required String title,
    required String status,
    required String text,
  }) {
    return showDialog<void>(
      context: context,
      builder: (context) =>
          NodeResultDialog(title: title, status: status, text: text),
    );
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.sizeOf(context);
    final width = (media.width * 0.82).clamp(640.0, 1200.0);
    final height = (media.height * 0.76).clamp(420.0, 820.0);
    final failed = status == 'failed';
    final skipped = status == 'skipped';
    return AlertDialog(
      title: Row(
        children: [
          Expanded(
            child: Text(
              title,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 15),
            ),
          ),
          Text(
            failed
                ? '运行失败'
                : skipped
                ? '已跳过'
                : '运行结果',
            style: TextStyle(
              fontSize: 11,
              color: failed
                  ? const Color(0xFFF85149)
                  : skipped
                  ? const Color(0xFF8FA3BF)
                  : Colors.white54,
            ),
          ),
          const SizedBox(width: 8),
          IconButton(
            tooltip: '关闭',
            padding: EdgeInsets.zero,
            visualDensity: VisualDensity.compact,
            onPressed: () => Navigator.pop(context),
            icon: const Icon(Icons.close, size: 16, color: Colors.white70),
          ),
        ],
      ),
      insetPadding: const EdgeInsets.symmetric(horizontal: 32, vertical: 24),
      titlePadding: const EdgeInsets.fromLTRB(20, 10, 12, 0),
      contentPadding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
      content: SizedBox(
        width: width,
        height: height,
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: const Color(0xFF0F141B),
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: const Color(0xFF2B3442)),
          ),
          child: SingleChildScrollView(
            child: SelectableText(
              text.isEmpty ? (skipped ? '上游分支条件未满足，节点未执行。' : '（无结果数据）') : text,
              style: TextStyle(
                fontSize: 12,
                height: 1.5,
                fontFamily: 'monospace',
                color: failed
                    ? const Color(0xFFFFB4AB)
                    : const Color(0xFFC7D3E3),
              ),
            ),
          ),
        ),
      ),
      actions: [
        OutlinedButton.icon(
          onPressed: text.isEmpty
              ? null
              : () async {
                  await Clipboard.setData(ClipboardData(text: text));
                  if (!context.mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text('已复制节点结果'),
                      duration: Duration(milliseconds: 900),
                    ),
                  );
                },
          icon: const Icon(Icons.copy_outlined, size: 16),
          label: const Text('复制'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    );
  }
}
