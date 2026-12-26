import 'package:flutter/material.dart';

import 'api_client.dart';
import 'models.dart';

/// Task-wide browser debugging switches applied across every task.
class GlobalTaskSettingsDialog extends StatefulWidget {
  const GlobalTaskSettingsDialog({
    super.key,
    required this.api,
    required this.initial,
  });

  final DataMartenApi api;
  final GlobalTaskSettingsModel initial;

  @override
  State<GlobalTaskSettingsDialog> createState() =>
      _GlobalTaskSettingsDialogState();
}

class _GlobalTaskSettingsDialogState extends State<GlobalTaskSettingsDialog> {
  late bool _override = widget.initial.browserOverrideEnabled;
  late bool _showWindow = widget.initial.showBrowserWindow;
  late bool _isolated = widget.initial.isolatedBrowser;
  bool _saving = false;
  String? _error;

  Future<void> _save() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.updateGlobalTaskSettings(
        browserOverrideEnabled: _override,
        showBrowserWindow: _showWindow,
        isolatedBrowser: _isolated,
      );
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('全局任务设置'),
      content: SizedBox(
        width: 480,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              '浏览器设置',
              style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 4),
            SwitchListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: const Text('全局设置开关', style: TextStyle(fontSize: 12)),
              subtitle: const Text(
                '开启后使用下面的全局浏览器设置；关闭后各任务使用自己的设置',
                style: TextStyle(fontSize: 10),
              ),
              value: _override,
              onChanged: _saving
                  ? null
                  : (value) => setState(() => _override = value),
            ),
            SwitchListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: const Text('显示浏览器窗口', style: TextStyle(fontSize: 12)),
              subtitle: const Text(
                '关闭后所有 Playwright 节点以无头模式运行',
                style: TextStyle(fontSize: 10),
              ),
              value: _showWindow,
              onChanged: _saving || !_override
                  ? null
                  : (value) => setState(() => _showWindow = value),
            ),
            SwitchListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: const Text('隔离的浏览器会话', style: TextStyle(fontSize: 12)),
              subtitle: const Text(
                '每个任务使用独立的浏览器 profile',
                style: TextStyle(fontSize: 10),
              ),
              value: _isolated,
              onChanged: _saving || !_override
                  ? null
                  : (value) => setState(() => _isolated = value),
            ),
            const SizedBox(height: 4),
            const Text(
              '修改只影响之后启动的运行，不改变各任务已保存的设置。',
              style: TextStyle(fontSize: 10, color: Colors.white38),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(
                  _error!,
                  style: const TextStyle(
                    fontSize: 11,
                    color: Color(0xFFF85149),
                  ),
                ),
              ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _saving ? null : () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: _saving ? null : _save,
          child: Text(_saving ? '保存中…' : '保存'),
        ),
      ],
    );
  }
}
