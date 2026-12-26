import 'package:flutter/material.dart';

import 'models.dart';

/// Read-only capability browser for the global toolbar entries.
class CapabilityCatalogDialog extends StatefulWidget {
  const CapabilityCatalogDialog({
    super.key,
    required this.capabilities,
    required this.title,
    this.filter,
  });

  final List<CapabilitySummary> capabilities;
  final String title;

  /// Optional predicate to narrow the catalog (e.g. only LLM nodes).
  final bool Function(CapabilitySummary capability)? filter;

  @override
  State<CapabilityCatalogDialog> createState() =>
      _CapabilityCatalogDialogState();
}

class _CapabilityCatalogDialogState extends State<CapabilityCatalogDialog> {
  String _query = '';

  List<CapabilitySummary> get _visible {
    final query = _query.trim().toLowerCase();
    return widget.capabilities.where((capability) {
      if (widget.filter != null && !widget.filter!(capability)) return false;
      if (query.isEmpty) return true;
      return capability.title.toLowerCase().contains(query) ||
          capability.typeKey.toLowerCase().contains(query) ||
          capability.description.toLowerCase().contains(query);
    }).toList();
  }

  String _categoryLabel(String? category) {
    return switch (category) {
      'flow' => '流程控制',
      'browser' => 'Playwright',
      'data' => '数据处理',
      'system' => '系统数据',
      'network' => '网络请求',
      'office' => 'Office 与文档',
      'media' => '音视频',
      'ai' => 'AI 与 Agent',
      'io' => '文件与输入',
      'security' => '安全与签名',
      'encoding' => '编码转换',
      'extension' => '扩展',
      'document' => '文档处理',
      _ => category ?? '其他',
    };
  }

  @override
  Widget build(BuildContext context) {
    final capabilities = _visible;
    final grouped = <String, List<CapabilitySummary>>{};
    for (final capability in capabilities) {
      grouped
          .putIfAbsent(_categoryLabel(capability.category), () => [])
          .add(capability);
    }
    final categories = grouped.keys.toList()..sort();

    return AlertDialog(
      title: Row(
        children: [
          Expanded(child: Text(widget.title)),
          Text(
            '${capabilities.length} 项',
            style: const TextStyle(fontSize: 11, color: Colors.white38),
          ),
        ],
      ),
      content: SizedBox(
        width: 720,
        height: 540,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              height: 36,
              child: TextField(
                autofocus: true,
                style: const TextStyle(fontSize: 12),
                decoration: const InputDecoration(
                  isDense: true,
                  prefixIcon: Icon(Icons.search, size: 16),
                  hintText: '搜索名称、类型或说明',
                  border: OutlineInputBorder(),
                ),
                onChanged: (value) => setState(() => _query = value),
              ),
            ),
            const SizedBox(height: 8),
            Expanded(
              child: capabilities.isEmpty
                  ? const Center(
                      child: Text(
                        '没有匹配的能力',
                        style: TextStyle(fontSize: 12, color: Colors.white38),
                      ),
                    )
                  : ListView(
                      children: [
                        for (final category in categories) ...[
                          Padding(
                            padding: const EdgeInsets.fromLTRB(4, 10, 4, 4),
                            child: Text(
                              category,
                              style: const TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w600,
                                color: Color(0xFF8FA3BF),
                              ),
                            ),
                          ),
                          for (final capability in grouped[category]!)
                            _buildCapability(capability),
                        ],
                      ],
                    ),
            ),
          ],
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

  Widget _buildCapability(CapabilitySummary capability) {
    return Container(
      margin: const EdgeInsets.only(bottom: 4),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: const Color(0xFF11161E),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: Colors.white10),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  capability.title,
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  capability.typeKey,
                  style: const TextStyle(
                    fontSize: 10,
                    fontFamily: 'monospace',
                    color: Color(0xFF8FA3BF),
                  ),
                ),
                if (capability.description.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 3),
                    child: Text(
                      capability.description,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 10,
                        color: Colors.white54,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
