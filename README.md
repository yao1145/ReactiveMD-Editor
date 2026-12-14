# reactive-md-editor

**English** · [中文](README-ch.md)

CodeMirror 6 source editor for Reactive MD documents. It renders the Markdown
source with syntax highlighting, a formatting toolbar, authoring aids and an
optional preview slot.

`reactive-md-editor@0.4.0` pairs with `reactive-md@0.11.0` and declares
the engine peer `^0.11.0`.

This checkout builds a local 0.4.0 candidate against engine 0.11.1 (peer `^0.11.1`). The npm command below installs the published editor, not these local P4 enhancements.

## Install

Install the editor and its engine together.

```bash
npm install reactive-md-editor@0.4.0 reactive-md@0.11.1 react@^19.0.0 react-dom@^19.0.0
```

In the published 0.4.0 package, the engine peer is `^0.11.0`. React 19 is required, `react-dom` is an optional
peer, and the package requires Node 22.12 or newer.

The editor bundles CodeMirror, so do not add CodeMirror packages separately.

## Support

The engine repository maintains the cross-package
[support matrix](https://github.com/yao1145/ReactiveMD/blob/main/docs/compatibility/support-matrix-en.md)
and its verification commands. This package's checks supply the evidence listed
there, and support status is verified by running them locally.

The engine and editor share a
[stable public API contract](https://github.com/yao1145/ReactiveMD/blob/main/docs/compatibility/api-stability-en.md)
and a [deprecation and migration policy](https://github.com/yao1145/ReactiveMD/blob/main/docs/compatibility/deprecation-en.md).

## Use

```tsx
import { ReactiveMarkdownEditor } from 'reactive-md-editor';
import 'reactive-md-editor/styles.css';

export function Editor({ value, onChange }: { value: string; onChange(value: string): void }) {
  return (
    <ReactiveMarkdownEditor
      value={value}
      onChange={onChange}
      locale="en"
      height={560}
    />
  );
}
```

Pass `preview` to render a document beside the source. The toolbar and
authoring panel follow the same `compileOptions` as the preview, so analysis,
completion and insertion stay consistent.

Type `pl` on a line of its own and press Tab to insert a `<plot>` template.
Type `<pl` to complete just the tag name. Inside a tag, suggestions follow its
schema. Use Ctrl+Space to open suggestions explicitly, the arrow keys to choose
one, and Tab to accept it. Hover over a component name to see its attributes,
types and defaults. With the caret on the name, Ctrl+K then Ctrl+I opens the same
help (Command on macOS).

Use the toolbar's Export action (`onExport`) to open the host's format picker,
including PDF. To offer Default and Minimal component modes in host settings,
pass the selected mode's `compileOptions` to the editor and preview so the
catalog, analysis, rendering, and export use the same registry.

### Entry points

| Specifier | Contents |
| --- | --- |
| `reactive-md-editor` | Editor component and its types |
| `reactive-md-editor/codemirror` | Same component under the migration specifier |
| `reactive-md-editor/commands` | DOM-free Markdown toolbar commands |
| `reactive-md-editor/styles.css` | Component and CodeMirror styles |
| `reactive-md-editor/codemirror/styles.css` | Alias of the same stylesheet |

`reactive-md-editor/commands` re-exports the engine's `reactive-md/authoring`
commands, so hosts can import the pure text transformations without the React
component tree.

## Migrating from `reactive-md/editor`

The editor now lives in its own package. Move the import, install
`reactive-md-editor`, and keep `reactive-md` as the engine dependency.

Hosts on engine 0.9.x keep editor 0.2.x: 0.2.1 for engine 0.9.2 and later,
0.2.0 for 0.9.0 and 0.9.1. Editor 0.3.1 targets engine 0.10.1, editor 0.4.0
targets engine 0.11.0, and the earlier editor 0.1.0 release pairs with engine
0.8.x.

| Previous import | 0.1.0 import |
| --- | --- |
| `reactive-md/editor` | `reactive-md-editor` |
| `reactive-md/editor/codemirror` | `reactive-md-editor/codemirror` |
| `reactive-md/editor/styles.css` | `reactive-md-editor/styles.css` |

`ReactiveMarkdownEditor` and `ReactiveMarkdownCodeEditor` remain the public
component names and resolve to the same component. The new package also exposes
`reactive-md-editor/codemirror/styles.css` as an alias of its stylesheet.

## Analysis Worker

Private analysis prefers V3 with embedded Wasm, including the main-thread path when a Worker cannot start. Set `analysisBackend="v2"` to force JavaScript. Changing backends disposes the previous Worker and reanalyzes the current source. If the browser blocks Wasm, the Worker falls back to V2. A custom `createAnalysisWorker` takes precedence. Hosts that already compile the preview can pass `analysis` directly and use `null` while a result is pending.

The editor runs analysis in a standalone browser Worker, emitted as
`dist/assets/analysis-worker-*.js`. The Worker bundle includes the engine code
it imports. The library entries keep React and every `reactive-md` subpath
external, and CodeMirror is bundled into one shared chunk. The packed-consumer
check fails if the emitted Worker still contains unresolved package imports.

Pass an `observer` from `reactive-md/observability` to receive compile diagnostics
and Worker trace events. The component calls `onDiagnostic` for each delivered
diagnostic and `onTrace` for scheduler and Worker events. Replacing the observer
recreates the analysis scheduler.

### Shared analysis and function signatures

Capture the document key, source revision, raw text and `localCompileOptionsKey(options)` from `reactive-md` **when dispatching**. Increase the revision on edits, undo and document changes. Pass `null` while pending, and only pass diagnostics from the same revision.

```tsx
const request = { documentKey, revision, source, optionsKey: localCompileOptionsKey(options) };
// Capture request when dispatching, then use: result = { ...request, analysis }.
<ReactiveMarkdownEditor
  value={source} onChange={onChange} compileOptions={options}
  documentKey={documentKey} sourceRevision={revision}
  analysis={result} diagnostics={currentDiagnostics}
/>
```

An envelope from another revision or document is ignored, even when the text matches. Hosts omitting both revision fields keep the original text/options check. The private Worker tracks each edit automatically. Source offsets use the original UTF-16 string; a jump inside CRLF or a surrogate pair is rejected.

With the local editor and engine 0.11.1, pass the preview's negotiated `compileOptions.documentExpressionsV2`. Typing `{{ dis` suggests `discount(price: number, rate: number): number` when the host has declared it. Tab places the caret inside the call. The current argument is underlined; the authoring panel shows the host version and every call site. For `discount(price)`, a unique `rate` binding allows a one-step repair. The editor rechecks the diagnostic before applying it. A conflicting name blocks rename. Use the published editor for standard authoring on 0.11.0.

Run `npm run test:package` with `RMD_EDITOR_PEER_ARCHIVE` set to an earlier engine tarball to verify the built editor against that peer.

## Source layout

`src/` groups code by responsibility: `contracts`, `authoring`, `components`,
`mobile`, `localization`, `styles` and `codemirror`. See
[source-layout-en.md](https://github.com/yao1145/ReactiveMD-Editor/blob/main/docs/source-layout-en.md)
for the directory map and import rules, or
[中文](https://github.com/yao1145/ReactiveMD-Editor/blob/main/docs/source-layout-ch.md).

## Development

The development install resolves the engine from the content-addressed
`reactive-md@0.11.1` candidate tarball in `vendor/`. The dependency path includes
the SHA-256 prefix, and `package-lock.json` records the full npm integrity value.
The tarball is a development dependency used to build the Worker and matches the
0.4.0 peer range.

```bash
npm ci --strict-peer-deps
npm run check
```

`check` runs the type checker, the vitest suite, the Vite build and declaration
emit, then packs the package and verifies the packed consumer for SSR, entry
identity, the Worker asset and NodeNext declarations. The package ships `dist`,
the two READMEs, the two changelogs, `LICENSE` and `THIRD_PARTY_NOTICES.md`.

## Release

1. Confirm that the vendor tarball matches the intended `reactive-md` release.
   The 0.4.0 release pairs with `reactive-md@0.11.0`. Update
   `devDependencies.reactive-md` to its content-addressed filename and refresh
   the lockfile when preparing it.
2. Run `npm run notices`. The Worker bundles engine code, so
   `THIRD_PARTY_NOTICES.md` must reflect the stable engine.
3. Run `npm run check` from a clean install. The workflow also runs
   `npm run notices` followed by
   `git diff --exit-code -- THIRD_PARTY_NOTICES.md`, because the release pack
   uses `--ignore-scripts`.
4. Publish the engine from its own repository. To publish the exact tarball
   verified against a committed engine ref, use `use_verified_release` in the
   engine workflow. Compare npm integrity with the pinned tarball. If the hashes
   differ, vendor the published artifact, refresh the lockfile and rerun the
   editor checks.
5. Publish `reactive-md-editor@0.4.0` with the **Publish npm package** workflow and
   `dist_tag=latest` for the stable release. The workflow confirms the pinned
   engine version and verifies that its lockfile integrity matches npm's
   published engine artifact before publishing a new editor version.

Keep `update_latest=false` for candidate trials, so a `next` publish does not
move `latest`. A stable `dist_tag=latest` publish sets the tag directly and does
not use the extra `update_latest` step.

Publishing uses npm trusted publishing (OIDC). The `reactive-md-editor`
package needs its own trusted publisher on npm for this repository and
`publish.yml`; the engine's publisher configuration does not apply. No
`NPM_TOKEN` secret is used. The workflow skips publishing when the version
already exists and only applies the requested dist-tags.

Candidate tarball filenames include a SHA256 prefix. Use the exact vendor
filenames in `package.json`; update those paths and lockfile integrity whenever
package contents change.
