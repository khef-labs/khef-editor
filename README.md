# Khef Editor

A standalone, lightweight code editor — VS Code-lite without plugins, marketplace, or an extension host. Built on Electron + Preact + Vite + CodeMirror 6.

This is a **net-new, fully independent app**. It shares no code with [khef](../khef) and imports nothing from it. khef's editor is used only as design reference. See the tech design in khef memory `design-doc-khef-editor` (project `khef-editor`).

## Status

Working editor: file tree, Cmd+P fuzzy finder, tabbed CodeMirror editing with syntax highlighting, color themes + settings, Emacs-style split panes (C-x 3/2/1/0), and project-wide search with search-and-replace. The git source-control panel and polish (app icon, recent folders, persisted layout) are the remaining stories.

Typst `.typ` files support syntax highlighting for markup, code, and math,
automatic indentation, and code folding. The grammar loads when first needed
and works offline. With the local compiler installed (`brew install typst`),
**Open Preview** renders the current buffer as pages and updates after edits.
Use the tab context menu's **Open Preview to the Side** to keep source and preview
visible together. Errors appear above the last successful preview; **Retry** also
recompiles saved imports. Relative imports use the source directory and the open
workspace as project root (or the source directory for a loose file). Imported
files use their saved contents. Rendering uses a temporary sibling source, so
the source directory must be writable; the original file is never overwritten.
Preview is limited to 50 pages, 24 MB of images, and 20 seconds per compilation.
The compiler runs inside a macOS read-access sandbox. PDF export comes separately.

In **Settings → Cursor**, choose a cursor color, toggle its soft glow, or reset
to the cyan default. Cursor settings persist across launches and color themes;
the cursor remains steady without blinking.

## Architecture

- **`electron/main.cjs`** — main process. Owns the window and all filesystem access. Renderer is hardened: `contextIsolation` on, `nodeIntegration` off, `sandbox` on, strict CSP, navigation guards.
- **`electron/workspace.cjs`** — path confinement. Every fs op is confined to the open workspace root, checked on `fs.realpath` (with the nearest-existing-ancestor rule for new files) and `path.relative` containment. This is the core security seam.
- **`electron/fs-ipc.cjs`** — IPC fs handlers (open workspace, read, write, tree, delete), size-capped and ignore-set-aware.
- **`electron/preload.cjs`** — exposes a minimal typed `window.editorApi`. Never exposes `ipcRenderer`/`fs`/`child_process`.
- **`electron/types.d.ts`** — the `editorApi` contract, shared with the renderer.
- **`src/renderer/`** — Preact UI (empty editor shell for now).

## Install

Fresh clone on a new machine — requires **Node ≥ 22** and **npm ≥ 10** (enforced by `engines`; check with `node -v`).

```bash
cd khef-editor
npm install
npm run dev          # Vite dev server + Electron with HMR
```

That's the whole dev loop. No `.env`, no database, no khef dependency — fully standalone.

```bash
npm run typecheck    # tsc --noEmit (optional sanity check)
npm run build        # build renderer to dist/
```

## Shell helper

Install the `ke` alias:

```bash
npm run ke:install
```

Then use it like:

```bash
ke                  # open the current directory in a new Khef Editor window
ke .                # open this directory in a new window
ke src/App.tsx      # open a file in the focused window
ke src/App.tsx:42   # open a file and jump to line 42
```

The canonical helper is `scripts/ke-edit.sh`; `scripts/ke` is a compatibility wrapper.

## Build the Mac app (Spotlight / Cmd+Space launchable)

One command builds, installs to `/Applications`, and launches it:

```bash
npm run install:app
```

It quits any running instance, packages the app, copies it to `/Applications`,
clears the quarantine flag, registers it with Launch Services (so Spotlight finds
it), and relaunches. Works on Apple Silicon (`mac-arm64`) and Intel (`mac`).

To do it by hand instead:

```bash
npm run package      # builds renderer + unsigned .app into dist-app/mac-arm64/
rm -rf "/Applications/Khef Editor.app"
cp -R "dist-app/mac-arm64/Khef Editor.app" /Applications/
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "/Applications/Khef Editor.app"
```

Use `npm run dist` to produce a DMG instead of a raw `.app`.

**Notes**

- The app is **unsigned** (no notarization). On a different Mac, Gatekeeper blocks first launch — right-click → Open, or clear the quarantine flag:
  ```bash
  xattr -dr com.apple.quarantine "/Applications/Khef Editor.app"
  ```
- Output path assumes **Apple Silicon** (`mac-arm64`). On Intel, electron-builder emits `mac` (x64) — adjust the paths above accordingly.

## Repeat characters or text

Press **Ctrl+U** in the editor, or choose **Repeat Character or Text…** from the
command palette. Enter the text and count (100 by default), then press Enter.
Selected text prefills the popup and is replaced with the repeated result. With
multiple cursors, each selection receives the same text. Escape cancels; one Undo
reverts the whole insertion. Shift+Enter adds a newline to the text being repeated.

## Editor rendering recovery

If text, selection, or line numbers render incorrectly, open the command palette
with Cmd+Shift+P and run **Reset Editor Rendering**. This redraws the editor while
preserving unsaved text, undo history, selection, and the visible document position.
Misaligned line numbers are also checked and refreshed automatically after layout
changes.

Run `npm run test:editor-geometry` on macOS to exercise wrapping, document switching,
viewport resizing/scaling, and rendering recovery in a separate Electron test
window. It uses its own profile and scratch files under `shadow/`, then closes the
test process. The regular `npm test` command runs the unit suite without opening a
window.

## Security

See `ctx-security-pre-analysis` (khef memory, project `khef-editor`) for the full threat model. Key invariants enforced in the scaffold:

- Renderer cannot touch Node/`fs`/`child_process` directly.
- All fs paths are confined to the open workspace root, verified on realpath — symlinks cannot escape.
- Strict CSP: no remote script, no eval (prod).

Dependency maintenance requires Node >=22.12.0. The `@electron/asar` override keeps
the packaging tool on a release with patched glob/minimatch dependencies. The
`minimatch` override also covers electron-builder and filelist, whose current
releases still require vulnerable minimatch 10.x. Remove these overrides when
their upstream dependencies adopt the patched versions; verify packaging when
changing them.

As of 2026-12-07, DOMPurify 3.5.1 patches the SAFE_FOR_TEMPLATES bypasses,
and minimatch 11.0.10 patches shared matcher-cache poisoning. The manifest
and packaging override require these patched versions. The lockfile also retains
the Windows command-injection fix in cross-spawn (7.1.2) and the non-finite
PAX size fix in tar (7.5.24).
The full npm audit still reports one high-severity package, tar, through
electron-builder's app-builder-lib and node-gyp. Remaining advisories cover
archive traversal, metadata parsing, and denial of service; production-only
audit reports no known vulnerabilities and does not cover these build tools.

Do not override tar to 8.x without migrating its consumers: its
[new stream API](https://github.com/isaacs/node-tar#readme) is incompatible with
node-gyp's `pipeline(..., tar.extract(options))` download path. Even the current
upstream electron-builder 26.18.0 and node-gyp 13.1.0 still request tar 7.x.
Use trusted build inputs and archive sources; recheck upstream releases for a
compatible migration or maintained 7.x backport, then rerun the full audit and
validate archive extraction and packaging.
