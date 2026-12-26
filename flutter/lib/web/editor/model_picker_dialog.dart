import 'package:flutter/material.dart';

import 'models.dart';

/// Provider/model picker backed by the runtime model catalog.
class ModelPickerDialog extends StatelessWidget {
  const ModelPickerDialog({super.key, required this.models});

  final List<ModelOptionModel> models;

  @override
  Widget build(BuildContext context) {
    final grouped = <String, List<ModelOptionModel>>{};
    for (final model in models) {
      grouped.putIfAbsent(model.provider, () => []).add(model);
    }
    return AlertDialog(
      title: const Text('选择模型'),
      content: SizedBox(
        width: 520,
        height: 500,
        child: ListView(
          children: [
            for (final entry in grouped.entries)
              ExpansionTile(
                initiallyExpanded: grouped.length == 1,
                leading: const Icon(Icons.dns_outlined, size: 16),
                title: Text(
                  entry.key,
                  style: const TextStyle(fontSize: 12, fontFamily: 'monospace'),
                ),
                subtitle: Text(
                  '${entry.value.length} 个模型',
                  style: const TextStyle(fontSize: 9, color: Colors.white38),
                ),
                children: [
                  for (final model in entry.value)
                    ListTile(
                      dense: true,
                      contentPadding: const EdgeInsets.only(
                        left: 40,
                        right: 12,
                      ),
                      title: Text(
                        model.name.isEmpty ? model.id : model.name,
                        style: const TextStyle(fontSize: 11),
                      ),
                      subtitle: Text(
                        model.id,
                        style: const TextStyle(
                          fontSize: 9,
                          color: Colors.white38,
                          fontFamily: 'monospace',
                        ),
                      ),
                      trailing: model.description == null
                          ? null
                          : Tooltip(
                              message: model.description!,
                              child: const Icon(
                                Icons.info_outline,
                                size: 14,
                                color: Colors.white38,
                              ),
                            ),
                      onTap: () => Navigator.pop(context, model),
                    ),
                ],
              ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
      ],
    );
  }
}
