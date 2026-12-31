import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:web/web.dart' as web;

/// Design reference used by the automatic UI scale.
const double kUiDesignWidth = 1920;
const double kUiDesignHeight = 1080;
const double kUiMinAutoScale = 0.75;
const double kUiMaxAutoScale = 1.0;

const String kUiScaleStorageKey = 'datamarten.uiScale';

const List<double?> kUiScaleOptions = <double?>[
  null, // auto
  0.75,
  0.8,
  0.85,
  0.9,
  1.0,
  1.1,
  1.25,
];

/// Global UI zoom preference. `null` means automatic scaling from the viewport.
class UiScaleController extends ValueNotifier<double?> {
  UiScaleController._() : super(_readStored());

  static final UiScaleController instance = UiScaleController._();

  static double? _readStored() {
    try {
      final raw = web.window.localStorage.getItem(kUiScaleStorageKey);
      if (raw == null || raw.isEmpty || raw == 'auto') return null;
      final value = double.tryParse(raw);
      if (value == null || value < 0.5 || value > 1.5) return null;
      return value;
    } catch (_) {
      return null;
    }
  }

  static double autoScaleFor(Size viewport) {
    if (viewport.width <= 0 || viewport.height <= 0) return 1;
    final ratio = math.min(
      viewport.width / kUiDesignWidth,
      viewport.height / kUiDesignHeight,
    );
    return ratio.clamp(kUiMinAutoScale, kUiMaxAutoScale).toDouble();
  }

  static String labelOf(double? value) {
    if (value == null) return '自动';
    return '${(value * 100).round()}%';
  }

  void setScale(double? value) {
    final normalized =
        value == null ? null : double.parse(value.toStringAsFixed(2));
    try {
      web.window.localStorage.setItem(
        kUiScaleStorageKey,
        normalized == null ? 'auto' : normalized.toString(),
      );
    } catch (_) {
      // Private browsing may reject storage; the in-memory setting still works.
    }
    this.value = normalized;
  }
}

class UiScaleScope extends InheritedWidget {
  const UiScaleScope({
    super.key,
    required this.originalSize,
    required this.scale,
    required super.child,
  });

  final Size originalSize;
  final double scale;

  static UiScaleScope? maybeOf(BuildContext context) {
    return context.dependOnInheritedWidgetOfExactType<UiScaleScope>();
  }

  static UiScaleScope? readOf(BuildContext context) {
    return context.getInheritedWidgetOfExactType<UiScaleScope>();
  }

  @override
  bool updateShouldNotify(UiScaleScope oldWidget) {
    return oldWidget.originalSize != originalSize ||
        oldWidget.scale != scale;
  }
}

/// Apply one consistent scale to the whole editor while keeping pointer hit
/// testing and the logical viewport aligned.
class UiScaleHost extends StatelessWidget {
  const UiScaleHost({
    super.key,
    required this.scaleOverride,
    required this.child,
  });

  final double? scaleOverride;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final original = media.size;
    final scale = scaleOverride ?? UiScaleController.autoScaleFor(original);
    final scaledSize = Size(original.width / scale, original.height / scale);
    return UiScaleScope(
      originalSize: original,
      scale: scale,
      child: MediaQuery(
        data: media.copyWith(size: scaledSize),
        child: ClipRect(
          child: SizedBox(
            width: original.width,
            height: original.height,
            child: OverflowBox(
              alignment: Alignment.topLeft,
              minWidth: scaledSize.width,
              maxWidth: scaledSize.width,
              minHeight: scaledSize.height,
              maxHeight: scaledSize.height,
              child: Transform.scale(
                scale: scale,
                alignment: Alignment.topLeft,
                child: SizedBox(
                  width: scaledSize.width,
                  height: scaledSize.height,
                  child: child,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

Future<void> showUiScaleDialog(BuildContext context) async {
  final controller = UiScaleController.instance;
  final selected = await showDialog<Object>(
    context: context,
    builder: (dialogContext) {
      final current = controller.value;
      return SimpleDialog(
        title: const Text('界面缩放'),
        children: [
          for (final option in kUiScaleOptions)
            SimpleDialogOption(
              onPressed: () => Navigator.of(
                dialogContext,
              ).pop(option ?? 'auto'),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      option == null
                          ? '自动（按窗口尺寸）'
                          : UiScaleController.labelOf(option),
                      style: const TextStyle(fontSize: 12),
                    ),
                  ),
                  if (current == option)
                    const Icon(
                      Icons.check,
                      size: 16,
                      color: Color(0xFF3FB950),
                    ),
                ],
              ),
            ),
        ],
      );
    },
  );
  if (selected == null) return;
  controller.setScale(selected == 'auto' ? null : selected as double);
}

/// Compact toolbar control for choosing the global UI scale.
class UiScaleButton extends StatelessWidget {
  const UiScaleButton({super.key, this.iconSize = 18});

  final double iconSize;

  @override
  Widget build(BuildContext context) {
    final controller = UiScaleController.instance;
    return ValueListenableBuilder<double?>(
      valueListenable: controller,
      builder: (context, value, _) {
        return IconButton(
          tooltip: '界面缩放：${UiScaleController.labelOf(value)}',
          onPressed: () => showUiScaleDialog(context),
          icon: Icon(Icons.fit_screen_outlined, size: iconSize),
        );
      },
    );
  }
}
