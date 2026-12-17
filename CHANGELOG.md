# Changelog

**English** · [中文](CHANGELOG-ch.md)

## 0.4.2

Requires `reactive-md@^0.11.3` and builds the analysis Worker from engine 0.11.3. Initial mount reads the compact frame before attaching CodeMirror and defers narrow-width measurement to the container query and ResizeObserver, and source-coordinate construction skips work for LF-only and CR/CRLF documents.

## 0.4.1

Requires `reactive-md@^0.11.2` and builds the analysis Worker from engine 0.11.2. Native component pickers defer inactive work, and editor updates avoid scanning a component catalog until one is relevant. This release includes the P4 function signatures and authoring actions; see the [engine migration guide](https://github.com/yao1145/ReactiveMD/blob/main/docs/releases/release-0.11.2-en.md).

## 0.4.0 (2026-12-13)

The analysis Worker prefers the Rust/Wasm compiler V3 front end and keeps an
explicit JavaScript fallback. V3 analysis is isolated, and the Worker and
exports are packaged relocatable, so existing editor integrations keep working.
The editor requires the `reactive-md@^0.11.0` engine peer and is verified
against the 0.11.0 candidate. The editor API is unchanged.

## 0.3.1 (2026-12-07)

The editor requires the `reactive-md@^0.10.0` engine peer and is verified
against the 0.10.1 candidate.

### Fixed

- Remove the macro fold gutter so the sidebar matches a plain editor, and keep
  the mapped author highlights while a newer analysis is pending instead of
  blanking the source on every keystroke.
- Map stale author decorations through document edits. Untouched marks follow
  their text, and the edit drops the marks it touches so freshly typed text
  cannot inherit a neighbouring token's class.

## 0.3.0 (2026-12-02)

The editor requires the `reactive-md@^0.10.0` engine peer and is verified
against the 0.10.0 candidate.

### Added

- Schema-driven completion in the source pane. Tag names, attributes and values
  complete from the engine schema, and a tag prefix alone plus Tab inserts its
  full template. The new source assistance UI and styles live in
  `source-assistance.ts` and its stylesheet.
- Component help on hover. Hovering a component name shows its description,
  attributes, types and defaults; Ctrl+K then Ctrl+I opens the same help with
  the caret on the name.
- Show the active theme's font aliases in the `<text>` font suggestions and
  source help.
- Fold analyzed macro bodies without their tags, and list macro definition and
  call sites in macro diagnostic hovers.

### Changed

- Diagnostic hovers use the editor theme and a localized severity label.

### Fixed

- Prioritize required macro parameters and optional output bindings in
  completion sections.
- Run completion queries for documents of 16,000 characters or more in a
  completion Worker. The packed-consumer check verifies that Worker asset.
- Coalesce pending completion queries so a newer query cancels the previous
  one.

## 0.2.1 (2026-11-23)

The editor requires the `reactive-md@^0.9.2` engine peer. This engine patch adds
the `reactive-md/observability` entry and observer support in
`LocalCompileScheduler`.

### Added

- `ReactiveMarkdownCodeEditor` accepts an optional `observer` prop typed as
  `LocalObserver` from `reactive-md/observability`. The private analysis
  scheduler forwards compile diagnostics and Worker trace events to
  `onDiagnostic` and `onTrace`. Replacing the observer recreates the scheduler.

## 0.2.0 (2026-11-20)

The analysis Worker bundles `reactive-md@0.9.0`. The editor supports the 0.9.x
engine series.

### Changed

- Moved every mobile-only feature into `src/mobile/`: toolbar chrome, copy,
  breakpoints, the mobile bar marker and the `mobileBar` prop now sit in one
  layer.
- The shared toolbar in `src/components/` renders the desktop control set and
  takes narrow-screen chrome from the mobile layer as an optional
  `CompactToolbarChrome`; it imports nothing from `mobile/`.
- Moved the `mobileBar` prop out of the shared props interface into the
  mobile-only props interface. The CodeMirror shell still accepts it.
- Collapsed the narrow-screen thresholds into one primary value. A 760px
  editor frame drives the compact toolbar, split collapse, gutter and status
  bar; host-facing chrome such as `MobileDocBar` uses the same number on the
  viewport. 400px remains a density tier and pointer queries cover touch at any
  width. Previously the toolbar switched at 640, split and gutter at 600 and
  the mobile bar at 620, which left a dead zone and made the full toolbar wrap
  onto two rows around a 700px viewport.
- Added `src/mobile/breakpoints.ts` as the single JavaScript source for the
  760px frame threshold, the 760px viewport query and the 400px density tier.
- Removed the standalone Link toolbar button. Link is available in the Insert
  menu only, so the toolbar no longer repeats it.
- Base component stylesheets carry no mobile hooks. `mobile/mobile.css` and
  `mobile/toolbar-compact.css` load after `styles/editor.css`.
- Grouped mobile tests under `tests/mobile/` and added architecture guards for
  the mobile boundary and the shared thresholds.
- Split the native component picker and the authoring binding and selection
  helpers out of the toolbar and authoring panel, into
  `components/native-component-picker.tsx`, `authoring/source-selection.ts`,
  `contracts/authoring.ts` and `localization/source-authoring-copy.ts`. Editing
  behaviour is unchanged.

Package entry paths are unchanged. The root entry and the `./codemirror` entry
now export the `EditorComponentMode` type (`'default' | 'minimal'`).

## 0.1.0 (2026-11-12)

Initial independent editor release, paired with `reactive-md@0.8.0`.

### Added

- Split the CodeMirror 6 editor out of `reactive-md/editor` into the independent
  `reactive-md-editor` package.
- Public entries: `reactive-md-editor`, `reactive-md-editor/codemirror`,
  `reactive-md-editor/commands`, `reactive-md-editor/styles.css` and
  `reactive-md-editor/codemirror/styles.css`.
- Package `dist`, `README.md`, `README-ch.md`, `CHANGELOG.md`,
  `CHANGELOG-ch.md`, `LICENSE` and `THIRD_PARTY_NOTICES.md`.
- Ship analysis as a standalone browser Worker. Its bundle includes the engine
  code it imports; the library entries keep React and `reactive-md` subpaths
  external and bundle CodeMirror into one shared chunk.

### Requirements

- Node 22.12 or newer.
- React `^19.0.0`; `react-dom` `^19.0.0` as an optional peer.
- Engine peer range `^0.8.0`, covering stable 0.8 releases. Development pins
  the published 0.8.0 tarball by its content hash.

### Migration

| Previous import | 0.1.0 import |
| --- | --- |
| `reactive-md/editor` | `reactive-md-editor` |
| `reactive-md/editor/codemirror` | `reactive-md-editor/codemirror` |
| `reactive-md/editor/styles.css` | `reactive-md-editor/styles.css` |

`ReactiveMarkdownEditor` and `ReactiveMarkdownCodeEditor` remain the public
component names and resolve to the same component. `reactive-md-editor/commands`
re-exports the pure commands from `reactive-md/authoring`.
