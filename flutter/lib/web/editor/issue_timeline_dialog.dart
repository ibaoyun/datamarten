import 'package:flutter/material.dart';

import 'models.dart';

/// Chronological view of import-issue operations; returns the backup index
/// to restore, or null when cancelled.
class IssueTimelineDialog extends StatelessWidget {
  const IssueTimelineDialog({super.key, required this.history});

  final List<ImportBackupEntryModel> history;

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text('待修复操作时间线（${history.length} 步）'),
      content: SizedBox(
        width: 620,
        height: 460,
        child: history.isEmpty
            ? const Center(
                child: Text(
                  '还没有可撤销的操作',
                  style: TextStyle(fontSize: 11, color: Colors.white38),
                ),
              )
            : ListView.builder(
                itemCount: history.length,
                itemBuilder: (context, reversedIndex) {
                  final index = history.length - 1 - reversedIndex;
                  final entry = history[index];
                  final isLatest = index == history.length - 1;
                  return IntrinsicHeight(
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        SizedBox(
                          width: 26,
                          child: Column(
                            children: [
                              const SizedBox(height: 6),
                              Container(
                                width: 9,
                                height: 9,
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: isLatest
                                      ? const Color(0xFF4C8DFF)
                                      : const Color(0xFF8FA3BF),
                                ),
                              ),
                              Expanded(
                                child: Container(
                                  width: 1,
                                  color: index == 0
                                      ? Colors.transparent
                                      : Colors.white12,
                                ),
                              ),
                            ],
                          ),
                        ),
                        Expanded(
                          child: Padding(
                            padding: const EdgeInsets.only(
                              left: 8,
                              right: 4,
                              bottom: 12,
                            ),
                            child: Container(
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: const Color(0xFF11161E),
                                borderRadius: BorderRadius.circular(6),
                                border: Border.all(
                                  color: isLatest
                                      ? const Color(0x554C8DFF)
                                      : Colors.white10,
                                ),
                              ),
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          entry.reason,
                                          style: const TextStyle(
                                            fontSize: 11,
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                        const SizedBox(height: 3),
                                        Text(
                                          '第 ${index + 1} 步 · '
                                          '${_formatTime(entry.createdAt)}',
                                          style: const TextStyle(
                                            fontSize: 10,
                                            color: Colors.white38,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  TextButton(
                                    onPressed: () =>
                                        Navigator.pop(context, index),
                                    child: const Text(
                                      '恢复到此操作前',
                                      style: TextStyle(fontSize: 10),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  );
                },
              ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    );
  }

  static String _formatTime(String value) {
    final parsed = DateTime.tryParse(value);
    if (parsed == null) return value;
    final local = parsed.toLocal();
    String two(int number) => number.toString().padLeft(2, '0');
    return '${local.year}-${two(local.month)}-${two(local.day)} '
        '${two(local.hour)}:${two(local.minute)}';
  }
}
