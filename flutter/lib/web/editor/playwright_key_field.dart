import 'package:flutter/material.dart';

import 'models.dart';
import 'param_field.dart';

const playwrightCommonKeys = <String>[
  'Enter',
  'Escape',
  'Tab',
  'Backspace',
  'Delete',
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
  'a',
  'b',
  'c',
  'd',
  'e',
  'f',
  'g',
  'h',
  'i',
  'j',
  'k',
  'l',
  'm',
  'n',
  'o',
  'p',
  'q',
  'r',
  's',
  't',
  'u',
  'v',
  'w',
  'x',
  'y',
  'z',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
];

/// Single-select common key chips for the Playwright keyboard node.
class PlaywrightKeyField extends StatelessWidget {
  const PlaywrightKeyField({
    super.key,
    required this.param,
    required this.onChanged,
  });

  final ParamReadModel param;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final value = param.value?.toString() ?? '';
    final keys = [
      ...playwrightCommonKeys,
      if (value.isNotEmpty && !playwrightCommonKeys.contains(value)) value,
    ];
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ParamTitle(
            label: param.title?.trim().isNotEmpty == true
                ? param.title!
                : '按键名称',
            description: param.description,
            required: param.required,
            typeLabel: paramShortType(param.type),
          ),
          const SizedBox(height: 4),
          Wrap(
            spacing: 5,
            runSpacing: 5,
            children: [for (final key in keys) _keyChip(key, key == value)],
          ),
        ],
      ),
    );
  }

  Widget _keyChip(String key, bool selected) {
    return InkWell(
      borderRadius: BorderRadius.circular(4),
      onTap: () => onChanged(key),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
        decoration: BoxDecoration(
          color: selected
              ? const Color(0xFF1F6FEB).withValues(alpha: 0.25)
              : const Color(0xFF141D26),
          borderRadius: BorderRadius.circular(4),
          border: Border.all(
            color: selected
                ? const Color(0xFF58A6FF).withValues(alpha: 0.7)
                : Colors.white12,
          ),
        ),
        child: Text(
          key,
          style: TextStyle(
            fontSize: 10,
            fontFamily: 'monospace',
            color: selected ? const Color(0xFF9DB7D9) : Colors.white54,
          ),
        ),
      ),
    );
  }
}
