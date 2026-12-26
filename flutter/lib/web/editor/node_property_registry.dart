import 'package:flutter/widgets.dart';

import 'models.dart';

typedef NodeExtraBuilder = List<Widget> Function(NodeReadModel node);
typedef NodeFieldBuilder = Widget Function(NodeReadModel node);

/// Node-type specific property-panel projection.
class NodePropertyOverride {
  const NodePropertyOverride({
    this.beforeInput,
    this.input,
    this.output,
    this.hideOutput = false,
  });

  /// Extra sections rendered after error/resume actions and before inputs.
  final NodeExtraBuilder? beforeInput;

  /// Replaces the generic input field list.
  final NodeFieldBuilder? input;

  /// Replaces the generic editable output parameter editor.
  final NodeFieldBuilder? output;

  /// Start nodes have no node-level output contract.
  final bool hideOutput;
}

/// Maps node typeKeys to property-panel contributors.
class NodePropertyRegistry {
  final Map<String, NodePropertyOverride> _overrides =
      <String, NodePropertyOverride>{};

  void register(String typeKey, NodePropertyOverride override) {
    _overrides[typeKey] = override;
  }

  NodePropertyOverride? resolve(String typeKey) => _overrides[typeKey];
}
