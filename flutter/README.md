# DataMarten Flutter Web Editor

Independent Flutter Web project for the DataMarten task list, workflow editor,
AI authoring chat and related dialogs.

## Build

Run from this directory:

```bash
flutter pub get
flutter build web --release --pwa-strategy=none --no-wasm-dry-run
```

The build output is written to `build/web/`. The plugin packaging scripts read
this directory automatically.

## Test

```bash
flutter test
```

## Notes

- This project contains only the Web editor entry and UI source.
- Flutter and pub packages are declared in `pubspec.yaml`; their licenses are
  not copied into this repository.
