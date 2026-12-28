import 'package:flutter/material.dart';

import 'models.dart';

const double nodeWidth = 200;
const double nodeHeight = 96;
const double commentNodeWidth = 240;
const double commentNodeHeight = 120;
const double commentMinWidth = 140;
const double commentMinHeight = 72;
const double resultCardGap = 4;
const double resultCollapsedHeight = 38;

Rect resultCardRect(Rect nodeRect) => Rect.fromLTWH(
  nodeRect.left,
  nodeRect.bottom + resultCardGap,
  nodeWidth,
  resultCollapsedHeight,
);

Rect nodeRect(Offset position) =>
    Rect.fromLTWH(position.dx, position.dy, nodeWidth, nodeHeight);

Size nodeSizeFor(NodeReadModel node, Map<String, Size> commentSizes) {
  if (node.typeKey == 'flow.comment') {
    return commentSizes[node.id] ??
        const Size(commentNodeWidth, commentNodeHeight);
  }
  return const Size(nodeWidth, nodeHeight);
}

Rect nodeRectFor(
  NodeReadModel node,
  Offset position,
  Map<String, Size> commentSizes,
) {
  final size = nodeSizeFor(node, commentSizes);
  return Rect.fromLTWH(position.dx, position.dy, size.width, size.height);
}

String commentNodeText(NodeReadModel node) {
  final value =
      node.properties.child('text')?.value ?? node.input.child('text')?.value;
  return value?.toString() ?? '';
}

/// Secondary card label for `workflow.run` nodes: show the target flow name.
String workflowRunSubtitle(
  NodeReadModel node,
  Map<String, String> workflowNames,
) {
  final workflowParam = node.input.child('workflow');
  final value = workflowParam?.value?.toString().trim() ?? '';
  final targetId = value.isNotEmpty
      ? value
      : workflowParam?.ref?.toString().trim() ?? '';
  if (targetId.isEmpty) return '目标流程：未选择';
  final name = workflowNames[targetId]?.trim() ?? '';
  return '目标流程：${name.isEmpty ? targetId : name}';
}

Offset inputSlotAnchor(Rect rect) => Offset(rect.left, rect.center.dy);

Offset outputSlotAnchor(Rect rect, int index, int count) {
  final step = count <= 1 ? 0.0 : 26.0;
  final y = rect.center.dy + (index - (count - 1) / 2) * step;
  return Offset(rect.right, y);
}

String slotDisplayTitle(String title) {
  final normalized = title.trim().toLowerCase();
  if (normalized == 'input' ||
      normalized == 'output' ||
      normalized == '输入' ||
      normalized == '输出') {
    return '';
  }
  return title;
}

List<NodeSlot> nodeInputSlots(
  NodeReadModel node,
  Map<String, CapabilityDetail> details,
) {
  if (node.typeKey == 'flow.comment') return const [];
  return details[node.typeKey]?.inputSlots ??
      const [NodeSlot(id: 'in', title: '输入')];
}

List<NodeSlot> nodeOutputSlots(
  NodeReadModel node,
  Map<String, CapabilityDetail> details,
) {
  if (node.typeKey == 'flow.comment') return const [];
  return details[node.typeKey]?.outputSlots ??
      const [NodeSlot(id: 'out', title: '输出')];
}

/// Build the cubic path for one connection, or undefined if either end is gone.
Path? connectionPath(
  WorkflowReadModel workflow,
  Map<String, Offset> positions,
  Map<String, CapabilityDetail> details,
  ConnectionReadModel connection,
) {
  final fromNode = workflow.node(connection.fromNodeId);
  final toNode = workflow.node(connection.toNodeId);
  if (fromNode == null || toNode == null) return null;
  final fromPosition = positions[fromNode.id];
  final toPosition = positions[toNode.id];
  if (fromPosition == null || toPosition == null) return null;

  final fromSlots = nodeOutputSlots(fromNode, details);
  final matchedIndex = fromSlots.indexWhere(
    (slot) => slot.id == connection.fromSlotId,
  );
  final fromIndex = matchedIndex < 0 ? 0 : matchedIndex;
  final fromAnchor = outputSlotAnchor(
    nodeRect(fromPosition),
    fromIndex,
    fromSlots.length,
  );
  final toAnchor = inputSlotAnchor(nodeRect(toPosition));
  return Path()
    ..moveTo(fromAnchor.dx, fromAnchor.dy)
    ..cubicTo(
      fromAnchor.dx + 80,
      fromAnchor.dy,
      toAnchor.dx - 80,
      toAnchor.dy,
      toAnchor.dx,
      toAnchor.dy,
    );
}

/// Find the connection nearest to one world-space point.
String? hitConnection(
  WorkflowReadModel workflow,
  Map<String, Offset> positions,
  Map<String, CapabilityDetail> details,
  Offset world, {
  double tolerance = 8,
}) {
  for (final connection in workflow.connections.reversed) {
    final path = connectionPath(workflow, positions, details, connection);
    if (path == null) continue;
    for (final metric in path.computeMetrics()) {
      final steps = (metric.length / 12).ceil().clamp(2, 200);
      for (var step = 0; step <= steps; step += 1) {
        final distance = metric.length * step / steps;
        final point = metric.getTangentForOffset(distance)?.position;
        if (point != null && (point - world).distance <= tolerance) {
          return connection.id;
        }
      }
    }
  }
  return null;
}

class NodeCanvasPainter extends CustomPainter {
  NodeCanvasPainter({
    required this.workflow,
    required this.positions,
    required this.details,
    this.commentSizes = const <String, Size>{},
    this.workflowNames = const <String, String>{},
    required this.runStates,
    required this.pan,
    required this.scale,
    required this.selectedNodeId,
    this.selectedNodeIds = const <String>{},
    required this.selectedConnectionId,
    required this.hoveredConnectionId,
    required this.pendingSourceNodeId,
    required this.pendingSourceSlotId,
    this.pendingCursor,
    this.runningNodeId,
    this.pausedNodeId,
    this.selectionRect,
    this.planHighlightNodeIds = const <String>{},
    this.planHighlightConnectionIds = const <String>{},
  });

  final WorkflowReadModel workflow;
  final Map<String, Offset> positions;
  final Map<String, CapabilityDetail> details;
  final Map<String, Size> commentSizes;
  final Map<String, String> workflowNames;
  final Map<String, NodeRunStateModel> runStates;
  final Offset pan;
  final double scale;
  final String? selectedNodeId;
  final Set<String> selectedNodeIds;
  final String? selectedConnectionId;
  final String? hoveredConnectionId;
  final String? pendingSourceNodeId;
  final String? pendingSourceSlotId;
  final Offset? pendingCursor;
  final String? runningNodeId;
  final String? pausedNodeId;
  final Rect? selectionRect;
  final Set<String> planHighlightNodeIds;
  final Set<String> planHighlightConnectionIds;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(
      Offset.zero & size,
      Paint()..color = const Color(0xFF0E1116),
    );
    canvas.save();
    canvas.translate(pan.dx, pan.dy);
    canvas.scale(scale);
    _paintGrid(canvas, size);
    final box = selectionRect;
    if (box != null) {
      canvas.drawRect(box, Paint()..color = const Color(0x1A4C8DFF));
      canvas.drawRect(
        box,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1
          ..color = const Color(0xAA4C8DFF),
      );
    }
    _paintConnections(canvas);
    _paintNodes(canvas);
    // Keep the connection being dragged above nodes so it is never occluded.
    _paintPendingConnection(canvas);
    canvas.restore();
  }

  void _paintGrid(Canvas canvas, Size size) {
    final inverse = 1 / scale;
    final paint = Paint()
      ..color = const Color(0x14FFFFFF)
      ..strokeWidth = 1 / scale;
    final left = -pan.dx * inverse;
    final top = -pan.dy * inverse;
    final right = left + size.width * inverse;
    final bottom = top + size.height * inverse;
    const step = 40.0;
    for (var x = (left / step).floor() * step; x <= right; x += step) {
      canvas.drawLine(Offset(x, top), Offset(x, bottom), paint);
    }
    for (var y = (top / step).floor() * step; y <= bottom; y += step) {
      canvas.drawLine(Offset(left, y), Offset(right, y), paint);
    }
  }

  void _paintConnections(Canvas canvas) {
    for (final connection in workflow.connections) {
      final path = connectionPath(workflow, positions, details, connection);
      if (path == null) continue;
      final selected = connection.id == selectedConnectionId;
      final hovered = connection.id == hoveredConnectionId;
      final planned = planHighlightConnectionIds.contains(connection.id);
      final paint = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth =
            (selected || planned
                ? 3
                : hovered
                ? 2.5
                : 2) /
            scale
        ..color = selected
            ? const Color(0xFFFFC857)
            : planned
            ? const Color(0xFF3FB950)
            : hovered
            ? const Color(0xCC9DB7D9)
            : const Color(0xAA4C8DFF);
      canvas.drawPath(path, paint);
    }
  }

  void _paintPendingConnection(Canvas canvas) {
    final nodeId = pendingSourceNodeId;
    final slotId = pendingSourceSlotId;
    final cursor = pendingCursor;
    if (nodeId == null || slotId == null || cursor == null) return;
    final node = workflow.node(nodeId);
    final position = positions[nodeId];
    if (node == null || position == null) return;
    final outputs = nodeOutputSlots(node, details);
    final index = outputs.indexWhere((slot) => slot.id == slotId);
    final anchor = outputSlotAnchor(
      nodeRect(position),
      index < 0 ? 0 : index,
      outputs.isEmpty ? 1 : outputs.length,
    );
    final paint = Paint()
      ..color = const Color(0xFF4C8DFF)
      ..strokeWidth = 1.6
      ..style = PaintingStyle.stroke;
    canvas.drawLine(anchor, cursor, paint);
    canvas.drawCircle(cursor, 3, Paint()..color = const Color(0xFF4C8DFF));
  }

  void _paintNodes(Canvas canvas) {
    for (final node in workflow.nodes) {
      final position = positions[node.id];
      if (position == null) continue;
      if (node.typeKey == 'flow.comment') {
        _paintCommentNode(canvas, node, position);
        continue;
      }
      final rect = nodeRectFor(node, position, commentSizes);
      final selected =
          node.id == selectedNodeId || selectedNodeIds.contains(node.id);
      final planned = planHighlightNodeIds.contains(node.id);
      final paused = node.id == pausedNodeId;
      final state = runStates[node.id];
      final statusColor = _runColor(state?.status);
      final fillColor = selected
          ? const Color(0xFF20314D)
          : planned
          ? const Color(0xFF17281C)
          : state?.status == 'completed'
          ? const Color(0xFF14241A)
          : state?.status == 'failed'
          ? const Color(0xFF2A1618)
          : state?.status == 'running'
          ? const Color(0xFF16233A)
          : const Color(0xFF171C25);
      final fill = Paint()..color = fillColor;
      final border = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth =
            (selected || planned || paused
                ? 2.5
                : statusColor != null
                ? 2
                : 1.5) /
            scale
        ..color = selected
            ? const Color(0xFF6EA8FF)
            : planned
            ? const Color(0xFF3FB950)
            : paused
            ? const Color(0xFFE3B341)
            : statusColor ?? const Color(0xFF394253);
      final rrect = RRect.fromRectAndRadius(rect, const Radius.circular(12));
      canvas.drawRRect(rrect, fill);
      canvas.drawRRect(rrect, border);

      _paintText(
        canvas,
        node.title.isEmpty ? node.typeKey : node.title,
        Offset(rect.left + 14, rect.top + 14),
        const TextStyle(
          color: Colors.white,
          fontSize: 14,
          fontWeight: FontWeight.w600,
        ),
        130,
      );
      final typeTitle = details[node.typeKey]?.title ?? node.typeKey;
      final isWorkflowRun = node.typeKey == 'workflow.run';
      _paintText(
        canvas,
        isWorkflowRun
            ? workflowRunSubtitle(node, workflowNames)
            : '类型：$typeTitle',
        Offset(rect.left + 14, rect.top + 42),
        TextStyle(
          color: isWorkflowRun
              ? const Color(0xFF9DB7D9)
              : const Color(0xFF8FA3BF),
          fontSize: 11,
        ),
        170,
      );
      _paintNodeActions(
        canvas,
        rect,
        node.typeKey == 'flow.start',
        node.id == runningNodeId,
      );

      final inputSlots = nodeInputSlots(node, details);
      if (inputSlots.isNotEmpty) {
        _paintSlot(
          canvas,
          inputSlotAnchor(rect),
          slotDisplayTitle(inputSlots.first.title),
        );
      }

      final outputSlots = nodeOutputSlots(node, details);
      for (var index = 0; index < outputSlots.length; index += 1) {
        final anchor = outputSlotAnchor(rect, index, outputSlots.length);
        final pending =
            node.id == pendingSourceNodeId &&
            outputSlots[index].id == pendingSourceSlotId;
        _paintSlot(
          canvas,
          anchor,
          slotDisplayTitle(outputSlots[index].title),
          active: pending,
        );
      }

      if (state != null) {
        _paintStatusPill(canvas, rect, state.status);
        if (state.status != 'pending') {
          _paintResultCard(canvas, rect, node.id, state);
        }
      }
    }
  }

  void _paintCommentNode(Canvas canvas, NodeReadModel node, Offset position) {
    final rect = nodeRectFor(node, position, commentSizes);
    final selected =
        node.id == selectedNodeId || selectedNodeIds.contains(node.id);
    final planned = planHighlightNodeIds.contains(node.id);
    final rrect = RRect.fromRectAndRadius(rect, const Radius.circular(8));
    canvas.drawRRect(
      rrect,
      Paint()
        ..color = selected ? const Color(0xFF1C2A3D) : const Color(0xFF151B23),
    );
    canvas.drawRRect(
      rrect,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = selected ? 2 / scale : 1.2 / scale
        ..color = selected
            ? const Color(0xFF6EA8FF)
            : planned
            ? const Color(0xFF3FB950)
            : const Color(0xFF3D4A5C),
    );

    final text = commentNodeText(node);
    final painter = TextPainter(
      text: TextSpan(
        text: text.isEmpty ? '（空注释）' : text,
        style: TextStyle(
          color: text.isEmpty ? Colors.white30 : Colors.white70,
          fontSize: 12,
          height: 1.35,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout(maxWidth: rect.width - 20);
    canvas.save();
    canvas.clipRRect(rrect);
    painter.paint(canvas, Offset(rect.left + 10, rect.top + 10));
    canvas.restore();

    // Resize handle at the bottom-right corner.
    final handle = Offset(rect.right - 10, rect.bottom - 10);
    final handlePaint = Paint()
      ..color = selected ? const Color(0xFF6EA8FF) : const Color(0xFF6B7A90)
      ..strokeWidth = 1.4 / scale
      ..strokeCap = StrokeCap.round;
    for (var index = 0; index < 3; index += 1) {
      final offset = index * 3.0;
      canvas.drawLine(
        handle + Offset(-offset, 0),
        handle + Offset(0, -offset),
        handlePaint,
      );
    }
  }

  void _paintResultCard(
    Canvas canvas,
    Rect nodeArea,
    String nodeId,
    NodeRunStateModel state,
  ) {
    final rect = resultCardRect(nodeArea);
    final failed = state.status == 'failed';
    final running = state.status == 'running';
    final skipped = state.status == 'skipped';
    final accent = failed
        ? const Color(0xFFF85149)
        : running
        ? const Color(0xFF4C8DFF)
        : skipped
        ? const Color(0xFF8FA3BF)
        : const Color(0xFF3FB950);
    canvas.drawRRect(
      RRect.fromRectAndRadius(rect, const Radius.circular(9)),
      Paint()..color = const Color(0xFF10161E),
    );
    canvas.drawRRect(
      RRect.fromRectAndRadius(rect, const Radius.circular(9)),
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1
        ..color = accent.withValues(alpha: 0.55),
    );
    canvas.drawCircle(
      Offset(rect.left + 12, rect.top + 16),
      3.5,
      Paint()..color = accent,
    );
    _paintText(
      canvas,
      running
          ? '正在运行'
          : failed
          ? '运行失败'
          : skipped
          ? '已跳过 · 分支未命中'
          : '运行成功',
      Offset(rect.left + 22, rect.top + 9),
      TextStyle(fontSize: 11, color: accent),
      rect.width - 78,
    );
    final viewCenter = Offset(rect.right - 46, rect.top + 16);
    canvas.drawCircle(
      viewCenter.translate(-1.5, -1.5),
      4,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1
        ..color = const Color(0xFF8FA3BF),
    );
    canvas.drawLine(
      viewCenter.translate(1.5, 1.5),
      viewCenter.translate(5, 5),
      Paint()
        ..color = const Color(0xFF8FA3BF)
        ..strokeWidth = 1,
    );
    final copyCenter = Offset(rect.right - 22, rect.top + 16);
    final copyRect = Rect.fromCenter(center: copyCenter, width: 14, height: 14);
    canvas.drawRRect(
      RRect.fromRectAndRadius(copyRect, const Radius.circular(2)),
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1
        ..color = const Color(0xFF8FA3BF),
    );
    canvas.drawLine(
      Offset(copyCenter.dx - 3, copyCenter.dy - 1),
      Offset(copyCenter.dx + 1, copyCenter.dy - 5),
      Paint()
        ..color = const Color(0xFF8FA3BF)
        ..strokeWidth = 1,
    );
  }

  void _paintNodeActions(
    Canvas canvas,
    Rect rect,
    bool hideMenu,
    bool running,
  ) {
    final playCenter = Offset(rect.right - 48, rect.top + 16);
    final playPaint = Paint()
      ..color = running ? const Color(0xFFF85149) : const Color(0xFFB9C7DA)
      ..style = PaintingStyle.fill;
    if (running) {
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromCenter(center: playCenter, width: 9, height: 9),
          const Radius.circular(2),
        ),
        playPaint,
      );
    } else {
      final path = Path()
        ..moveTo(playCenter.dx - 3, playCenter.dy - 5)
        ..lineTo(playCenter.dx + 5, playCenter.dy)
        ..lineTo(playCenter.dx - 3, playCenter.dy + 5)
        ..close();
      canvas.drawPath(path, playPaint);
    }
    if (hideMenu) return;
    final dotPaint = Paint()..color = const Color(0xFFB9C7DA);
    final menuCenter = Offset(rect.right - 22, rect.top + 16);
    for (var i = -1; i <= 1; i++) {
      canvas.drawCircle(
        Offset(menuCenter.dx + i * 4, menuCenter.dy),
        1.5,
        dotPaint,
      );
    }
  }

  Color? _runColor(String? status) {
    switch (status) {
      case 'running':
        return const Color(0xFF4C8DFF);
      case 'completed':
        return const Color(0xFF3FB950);
      case 'failed':
        return const Color(0xFFF85149);
      case 'skipped':
        return const Color(0xFFE3B341);
      default:
        return null;
    }
  }

  String _runLabel(String status) {
    switch (status) {
      case 'running':
        return '执行中';
      case 'completed':
        return '完成';
      case 'failed':
        return '失败';
      case 'skipped':
        return '跳过';
      default:
        return '待执行';
    }
  }

  void _paintStatusPill(Canvas canvas, Rect rect, String status) {
    final color = _runColor(status) ?? const Color(0xFF8FA3BF);
    final text = TextPainter(
      text: TextSpan(
        text: _runLabel(status),
        style: TextStyle(
          color: color,
          fontSize: 10,
          fontWeight: FontWeight.w600,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    const padding = 6.0;
    final width = text.width + padding * 2 + 10;
    final pill = Rect.fromLTWH(
      rect.right - 10 - width,
      rect.bottom - 24,
      width,
      16,
    );
    canvas.drawRRect(
      RRect.fromRectAndRadius(pill, const Radius.circular(8)),
      Paint()..color = color.withValues(alpha: 0.16),
    );
    canvas.drawCircle(
      Offset(pill.left + padding, pill.center.dy),
      3,
      Paint()..color = color,
    );
    text.paint(
      canvas,
      Offset(pill.left + padding + 8, pill.center.dy - text.height / 2),
    );
  }

  void _paintSlot(
    Canvas canvas,
    Offset anchor,
    String label, {
    bool active = false,
  }) {
    const radius = 7.0;
    final paint = Paint()
      ..color = active ? const Color(0xFFFFB74D) : const Color(0xFF6EA8FF);
    canvas.drawCircle(anchor, radius, paint);
    final text = TextPainter(
      text: TextSpan(
        text: label,
        style: TextStyle(
          color: active ? const Color(0xFFFFB74D) : const Color(0xFF9DB7D9),
          fontSize: 10,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    final x = anchor.dx - radius - 6 - text.width;
    text.paint(canvas, Offset(x, anchor.dy - text.height / 2));
  }

  void _paintText(
    Canvas canvas,
    String text,
    Offset offset,
    TextStyle style,
    double maxWidth,
  ) {
    final painter = TextPainter(
      text: TextSpan(text: text, style: style),
      textDirection: TextDirection.ltr,
      maxLines: 1,
      ellipsis: '…',
    )..layout(maxWidth: maxWidth);
    painter.paint(canvas, offset);
  }

  @override
  bool shouldRepaint(covariant NodeCanvasPainter oldDelegate) => true;
}
