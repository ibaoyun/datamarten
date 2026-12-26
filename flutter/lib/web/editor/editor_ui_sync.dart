import 'package:flutter/foundation.dart';

/// Central invalidation hub for editor UI projections.
///
/// Data is the source of truth. Widgets subscribe to a domain revision and
/// reload their projection when it changes; mutation sites only emit intent.
class EditorUiSync extends ChangeNotifier {
  int _dataRevision = 0;
  int _workflowRevision = 0;
  int _taskRevision = 0;

  int get dataRevision => _dataRevision;
  int get workflowRevision => _workflowRevision;
  int get taskRevision => _taskRevision;

  void dataChanged() {
    _dataRevision++;
    notifyListeners();
  }

  void workflowChanged() {
    _workflowRevision++;
    notifyListeners();
  }

  void taskChanged() {
    _taskRevision++;
    notifyListeners();
  }
}
