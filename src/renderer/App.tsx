import { useEffect, useState, useCallback, useRef, useMemo } from 'preact/hooks'
import { Files, Search as SearchIcon, GitBranch, Settings, FilePlus, FolderPlus, RefreshCw, CopyMinus, CopyPlus, Play, Square, RedoDot, ArrowDownToDot, ArrowUpFromDot, BugPlay } from 'lucide-preact'
import type { FsTreeEntry, FileListEntry, LaunchOpenRequest, GitBlameRun } from '../../electron/types'
import { FileTree, NewEntryRow } from './components/FileTree'
import { QuickOpen } from './components/QuickOpen'
import { CommandPalette, type PaletteCommand } from './components/CommandPalette'
import { SettingsPanel } from './components/SettingsPanel'
import { DEFAULT_CURSOR, cursorShadow, type CursorAppearance } from './lib/cursorAppearance'
import { SearchPanel } from './components/SearchPanel'
import { PaneTree } from './components/PaneTree'
import { OpenEditors } from './components/OpenEditors'
import { SourceControlPanel } from './components/SourceControlPanel'
import { DebugPanel } from './components/DebugPanel'
import type { ConsoleChunk } from './components/ConsolePane'
import { parseNoteRef } from './lib/reviewNotes'
import { reviewNotesStore } from './lib/reviewNotesStore'

// The one Debug Console tab per window (synthetic path, kind 'console').
const CONSOLE_PATH = 'debug-console://main'
import { ContextMenu, type MenuEntry } from './components/ContextMenu'
import { selectAllInActiveEditor, setSelectionStatusListener, searchSeedFromActiveEditor, resetActiveEditorRendering, repeatInActiveEditor } from './components/CodeEditor'
import { themeById, applyTheme } from './lib/themes'
import { windowTitle } from './lib/windowTitle'
import { setPathOpener } from './lib/linkClick'
import { moveTab, nextTabIndex } from './lib/tabOrder'
import { isPytestFile } from './lib/pytest'
import { parsePytestOutput } from './lib/pytestResults'
import type { TabDragSource } from './lib/tabDrag'
import { installTooltips } from './lib/tooltip'
import { isPreviewable, canPreviewTab } from './lib/preview'
import {
  makeLeaf, leaves, findLeaf, updateLeaf, mapLeaves, splitLeaf, splitLeafWithTab, removeLeaf, soloLeaf, setSplitSizes, moveTabAcrossLeaves,
  type LayoutNode, type OpenTab,
} from './lib/layout'

export function App() {
  const [root, setRoot] = useState<string | null>(null)
  const [rootName, setRootName] = useState<string>('')
  const [entries, setEntries] = useState<FsTreeEntry[]>([])
  const [tree, setTree] = useState<LayoutNode>(() => makeLeaf())
  const [activeLeafId, setActiveLeafId] = useState<string>(() => '')
  const [error, setError] = useState<string | null>(null)
  const [quickOpen, setQuickOpen] = useState(false)
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [formatChoice, setFormatChoice] = useState<{ leafId: string; path: string } | null>(null)
  const [formatRequest, setFormatRequest] = useState<{ leafId: string; path: string; kind: 'json' | 'jsonc'; token: number } | null>(null)
  const formatSeq = useRef(0)
  const [sidebarView, setSidebarView] = useState<'explorer' | 'search' | 'scm' | 'debug'>('explorer')
  const [scmRefresh, setScmRefresh] = useState(0)
  const [recentFolders, setRecentFolders] = useState<string[]>([])
  const [recentFiles, setRecentFiles] = useState<string[]>([])
  const [sidebarWidth, setSidebarWidth] = useState(300)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true)
  const [treeRefreshToken, setTreeRefreshToken] = useState(0)
  // Explorer folder expansion, controlled here so the header button can collapse or
  // expand everything at once. Holds absolute dir paths.
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set())
  // Last-clicked Explorer row. New File / New Folder create inside this folder (or the
  // selected file's parent folder), like VS Code.
  const [treeSelected, setTreeSelected] = useState<{ path: string; type: 'file' | 'directory' } | null>(null)
  // Inline "New File" / "New Folder" input: kind + the absolute dir it creates in.
  const [newEntry, setNewEntry] = useState<{ kind: 'file' | 'dir'; dir: string } | null>(null)
  // Explorer right-click menu target + position.
  const [treeMenu, setTreeMenu] = useState<{ entry: FsTreeEntry; x: number; y: number } | null>(null)
  // Row being renamed inline in the Explorer.
  const [renameTarget, setRenameTarget] = useState<{ path: string; type: 'file' | 'directory' } | null>(null)
  // "Reveal in Explorer" target: the row scrolls itself into view when it mounts or the
  // token bumps (ancestor dirs may still be lazy-loading when the reveal starts).
  const [revealTarget, setRevealTarget] = useState<{ path: string; token: number } | null>(null)
  const [pendingJump, setPendingJump] = useState<{ path: string; line: number; token: number } | null>(null)
  const jumpTokenRef = useRef(0)
  const [themeId, setThemeId] = useState<string>('dark-plus')
  const [cursorAppearance, setCursorAppearance] = useState<CursorAppearance>(DEFAULT_CURSOR)
  const [cursorError, setCursorError] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Status-bar selection label ("3 selections" / "12 selected"), fed by the active editor.
  const [selStatus, setSelStatus] = useState('')
  // Tab context menu (right-click a tab): which tab, and where to render the menu.
  const [tabMenu, setTabMenu] = useState<{ leafId: string; path: string; x: number; y: number } | null>(null)
  const rootRef = useRef<string | null>(null)
  rootRef.current = root

  useEffect(() => {
    setSelectionStatusListener(setSelStatus)
    return () => setSelectionStatusListener(null)
  }, [])

  // Focus the initial leaf on mount.
  useEffect(() => {
    setActiveLeafId(leaves(tree)[0].id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Load persisted settings + apply theme.
  useEffect(() => {
    window.editorApi.getSettings().then((s) => {
      const t = themeById(s.theme)
      setThemeId(t.id)
      applyTheme(t)
      setCursorAppearance({ color: s.cursorColor ?? DEFAULT_CURSOR.color, glow: s.cursorGlow ?? DEFAULT_CURSOR.glow })
      if (s.blameEnabled) setBlameEnabled(true)
      if (typeof s.sidebarWidth === 'number' && s.sidebarWidth > 0) {
        setSidebarWidth(Math.max(180, Math.min(s.sidebarWidth, 700)))
      }
    }).catch(() => { applyTheme(themeById('dark-plus')) })
    void window.editorApi.recentFolders().then(setRecentFolders)
    void window.editorApi.recentFiles().then(setRecentFiles)
  }, [])

  // Sidebar resize drag. Dragging clamps width to [MIN_W, MAX_W] and NEVER fully closes the
  // sidebar (a click on the border used to collapse it — that was the bug). Full close is
  // Cmd+B only. A sub-threshold move is treated as a click and does nothing.
  const MIN_W = 170
  const MAX_W = 700
  const DRAG_THRESHOLD = 4 // px of movement before a click counts as a drag
  const startSidebarDrag = useCallback((e: PointerEvent) => {
    e.preventDefault()
    const handle = e.currentTarget as HTMLElement
    handle.setPointerCapture(e.pointerId)
    const startX = e.clientX
    // When collapsed, dragging the (0-width) border re-opens the sidebar from MIN_W.
    const startW = sidebarCollapsed ? MIN_W : sidebarWidth
    let width = startW
    let dragging = false
    const onMove = (ev: PointerEvent) => {
      // Ignore sub-threshold movement so a plain click on the border does nothing (it used
      // to collapse the sidebar). Dragging NEVER fully closes it — width is clamped to
      // [MIN_W, MAX_W]; full close is Cmd+B only (VS Code behavior).
      if (!dragging) {
        if (Math.abs(ev.clientX - startX) < DRAG_THRESHOLD) return
        dragging = true
        handle.classList.add('dragging')
        if (sidebarCollapsed) setSidebarCollapsed(false) // a real drag re-opens a closed sidebar
      }
      const raw = startW + (ev.clientX - startX)
      width = Math.max(MIN_W, Math.min(MAX_W, raw))
      setSidebarWidth(width)
    }
    const onUp = (ev: PointerEvent) => {
      handle.releasePointerCapture(ev.pointerId)
      handle.classList.remove('dragging')
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      // Persist only if an actual drag happened (a bare click leaves state untouched).
      if (dragging) void window.editorApi.setSettings({ sidebarWidth: Math.round(width) })
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
  }, [sidebarWidth, sidebarCollapsed])

  // Clicking an activity-bar view icon: open that view, or toggle collapse if it's the
  // already-active view (VS Code behavior).
  const selectView = useCallback((view: 'explorer' | 'search' | 'scm' | 'debug') => {
    setSettingsOpen(false)
    if (!sidebarCollapsed && sidebarView === view) {
      setSidebarCollapsed(true)
    } else {
      setSidebarCollapsed(false)
      setSidebarView(view)
      if (view === 'scm') setScmRefresh((n) => n + 1) // refresh git state on open
    }
  }, [sidebarCollapsed, sidebarView])

  // Cmd+B: toggle the sidebar open/closed (VS Code behavior).
  const toggleSidebar = useCallback(() => {
    setSettingsOpen(false)
    setSidebarCollapsed((v) => !v)
  }, [])

  // Cmd+Shift+F: open the Search view, seed the query from the editor's selection (or
  // word under the cursor), and focus the input (VS Code behavior).
  const [searchFocusToken, setSearchFocusToken] = useState(0)
  const [searchSeed, setSearchSeed] = useState('')
  const openSearchView = useCallback(() => {
    setSettingsOpen(false)
    setSidebarCollapsed(false)
    setSidebarView('search')
    setSearchSeed(searchSeedFromActiveEditor())
    setSearchFocusToken((n) => n + 1)
  }, [])

  const selectTheme = useCallback((id: string) => {
    const t = themeById(id)
    setThemeId(t.id)
    applyTheme(t)
    void window.editorApi.setSettings({ theme: t.id })
  }, [])

  useEffect(() => {
    document.documentElement.style.setProperty('--editor-cursor-color', cursorAppearance.color)
    document.documentElement.style.setProperty('--editor-cursor-shadow', cursorShadow(cursorAppearance))
  }, [cursorAppearance])

  const selectCursor = useCallback((next: CursorAppearance) => {
    setCursorAppearance(next)
    setCursorError('')
    void window.editorApi.setSettings({ cursorColor: next.color, cursorGlow: next.glow })
      .catch(() => setCursorError('Could not save cursor settings. Please try again.'))
  }, [])

  const loadWorkspaceTree = useCallback(async (rootPath: string, revealExplorer: boolean) => {
    const t = await window.editorApi.tree(rootPath, 1)
    if (rootPath !== rootRef.current) { setExpandedDirs(new Set()); setTreeSelected(null); setNewEntry(null); setTreeMenu(null); setRenameTarget(null) } // new workspace → fresh tree state
    setRoot(rootPath)
    setRootName(rootPath.split('/').filter(Boolean).pop() ?? rootPath)
    setEntries(t.entries)
    setTreeRefreshToken((n) => n + 1)
    if (revealExplorer) {
      setSidebarView('explorer')
      setSidebarCollapsed(false)
    }
  }, [])

  useEffect(() => {
    document.title = windowTitle(rootName)
  }, [rootName])

  // One custom-tooltip layer per window (elements opt in via data-tooltip).
  useEffect(() => installTooltips(), [])

  const toggleDir = useCallback((path: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }, [])

  const selectTreeEntry = useCallback((entry: FsTreeEntry) => {
    setTreeSelected({ path: entry.path, type: entry.type === 'directory' ? 'directory' : 'file' })
  }, [])

  // "Reveal in Explorer": open the Explorer view, expand every ancestor folder of the
  // file, select its row, and scroll it into view (rows lazy-load, so the scroll is
  // driven by the row itself via revealTarget).
  const revealTokenRef = useRef(0)
  const revealInExplorer = useCallback((absPath: string) => {
    const rootPath = rootRef.current
    if (!rootPath || !absPath.startsWith(rootPath + '/')) return
    const parts = absPath.slice(rootPath.length + 1).split('/')
    const dirs: string[] = []
    let cur = rootPath
    for (let i = 0; i < parts.length - 1; i++) { cur = `${cur}/${parts[i]}`; dirs.push(cur) }
    setExpandedDirs((prev) => {
      if (dirs.every((d) => prev.has(d))) return prev
      const next = new Set(prev)
      for (const d of dirs) next.add(d)
      return next
    })
    setTreeSelected({ path: absPath, type: 'file' })
    setSettingsOpen(false)
    setSidebarCollapsed(false)
    setSidebarView('explorer')
    setRevealTarget({ path: absPath, token: ++revealTokenRef.current })
  }, [])

  // Start inline creation. Target dir: the selected folder, or the selected file's
  // parent folder, or the workspace root. The target folder is expanded so the input
  // row (rendered as its first child) is visible.
  const startNewEntry = useCallback((kind: 'file' | 'dir') => {
    const rootPath = rootRef.current
    if (!rootPath) return
    const sel = treeSelected
    let dir = rootPath
    if (sel) {
      dir = sel.type === 'directory' ? sel.path : sel.path.slice(0, sel.path.lastIndexOf('/'))
      if (!dir.startsWith(rootPath)) dir = rootPath
    }
    if (dir !== rootPath) setExpandedDirs((prev) => (prev.has(dir) ? prev : new Set(prev).add(dir)))
    setNewEntry({ kind, dir })
  }, [treeSelected])

  // Explorer header collapse/expand toggle: anything expanded → collapse all; fully
  // collapsed → expand all. Expand walks a bounded-depth tree fetch for dir paths; each
  // expanded node then lazy-loads its children through the normal confined tree IPC.
  const collapseOrExpandAll = useCallback(async () => {
    if (!rootRef.current) return
    if (expandedDirs.size > 0) {
      setExpandedDirs(new Set())
      return
    }
    try {
      const deep = await window.editorApi.tree(rootRef.current, 32)
      const dirs = new Set<string>()
      const walk = (list: FsTreeEntry[]) => {
        for (const e of list) {
          if (e.type === 'directory') {
            dirs.add(e.path)
            if (e.children) walk(e.children)
          }
        }
      }
      walk(deep.entries)
      setExpandedDirs(dirs)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [expandedDirs])

  // Cmd+R reloads only the renderer; the main process still owns this window's workspace
  // root. Rehydrate the Explorer from that per-window root so reload does not blank the app.
  useEffect(() => {
    let cancelled = false
    window.editorApi.currentWorkspace().then((current) => {
      if (!cancelled && current.root && !rootRef.current) {
        void loadWorkspaceTree(current.root, true)
      }
    }).catch(() => {})
    return () => { cancelled = true }
  }, [loadWorkspaceTree])

  // External filesystem changes should appear in the Explorer without requiring a manual
  // reload. Main owns the watcher and only sends a debounced notification; all reads still
  // go through the normal confined tree IPC.
  useEffect(() => {
    return window.editorApi.onWorkspaceChanged((payload) => {
      if (payload.root && payload.root === rootRef.current) {
        void loadWorkspaceTree(payload.root, false)
      }
    })
  }, [loadWorkspaceTree])

  // Open a folder. With no path, shows the picker; with a path (recent folder), opens it.
  const openFolder = useCallback(async (dirPath?: string) => {
    setError(null)
    try {
      const res = await window.editorApi.openWorkspace(dirPath ?? null)
      if (!res) return
      await loadWorkspaceTree(res.root, true)
      void window.editorApi.recentFolders().then(setRecentFolders)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [loadWorkspaceTree])

  // Open a file into the focused leaf (or activate it there if already open). When
  // `preloaded` is given (loose file already read in main), skip the confined read.
  //
  // `ephemeral` requests VS Code "preview tab" behavior: the file soft-opens in an
  // ephemeral tab, and a subsequent ephemeral open in the same leaf REPLACES it in place
  // (at most one ephemeral tab per leaf) instead of adding a tab.
  //
  // Async-safety: the target leaf is captured from a ref (focus can move while a read is in
  // flight), and each open bumps a per-leaf request token. After the async read, the
  // functional setTree aborts if a newer open for that leaf has superseded this one — so
  // rapid single-clicks and click→double-click races can't let a stale read clobber the tab.
  const openPath = useCallback(async (
    filePath: string,
    name: string,
    preloaded?: { content: string; loose?: boolean },
    opts?: { ephemeral?: boolean },
  ) => {
    setError(null)
    const leafId = activeLeafIdRef.current
    const ephemeral = !!opts?.ephemeral
    const token = (openTokens.current.get(leafId) ?? 0) + 1
    openTokens.current.set(leafId, token)

    const leaf = findLeaf(treeRef.current, leafId)
    const already = leaf?.tabs.find((t) => t.path === filePath)
    if (already) {
      // Already open in this leaf → just activate. A permanent tab is NOT demoted to
      // ephemeral; an existing ephemeral tab for this exact file stays as-is.
      setTree((prev) => updateLeaf(prev, leafId, (l) => ({ ...l, activePath: filePath })))
      return
    }
    let content: string
    if (preloaded) {
      content = preloaded.content
    } else {
      try {
        const res = await window.editorApi.readFile(filePath)
        content = res.content
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        return
      }
    }
    setTree((prev) => {
      // Superseded by a newer open for this leaf while the read was in flight → drop.
      if (openTokens.current.get(leafId) !== token) return prev
      return updateLeaf(prev, leafId, (l) => {
        // Re-check inside the latest state: if the file is now open, just activate it.
        if (l.tabs.some((t) => t.path === filePath)) {
          return { ...l, activePath: filePath }
        }
        const tab: OpenTab = { path: filePath, name, content, savedContent: content, loose: preloaded?.loose, ephemeral: ephemeral || undefined }
        if (ephemeral) {
          // Replace the pane's existing ephemeral tab in place, preserving position. The
          // slot is shared by editor, diff, and review tabs (one per pane, like VS Code).
          const idx = l.tabs.findIndex((t) => t.ephemeral)
          if (idx >= 0) {
            const tabs = [...l.tabs]
            tabs[idx] = tab
            return { ...l, tabs, activePath: filePath }
          }
        }
        return { ...l, tabs: [...l.tabs, tab], activePath: filePath }
      })
    })
  }, [])

  // Explorer single-click → soft-open (ephemeral). Double-click promotes (see openFilePermanent).
  const openFile = useCallback((entry: FsTreeEntry) => {
    if (entry.type !== 'file') return
    void openPath(entry.path, entry.name, undefined, { ephemeral: true })
  }, [openPath])

  // Explorer double-click → open permanently (never ephemeral). If the file is already the
  // ephemeral tab, promote it in place.
  const openFilePermanent = useCallback((entry: FsTreeEntry) => {
    if (entry.type !== 'file') return
    const leafId = activeLeafIdRef.current
    // Bump the token so any in-flight ephemeral read for this leaf is invalidated.
    openTokens.current.set(leafId, (openTokens.current.get(leafId) ?? 0) + 1)
    const leaf = findLeaf(treeRef.current, leafId)
    if (leaf?.tabs.some((t) => t.path === entry.path)) {
      // Already open → promote to permanent + activate.
      setTree((prev) => updateLeaf(prev, leafId, (l) => ({
        ...l,
        tabs: l.tabs.map((t) => (t.path === entry.path ? { ...t, ephemeral: undefined } : t)),
        activePath: entry.path,
      })))
      return
    }
    void openPath(entry.path, entry.name)
  }, [openPath])

  // Create the file/folder named in the Explorer's inline input, inside newEntry.dir.
  // Nested names ("a/b.ts") work — fs:write and fs:mkdir both create intermediate
  // directories, and both are confined to the workspace root by the main process.
  const submitNewEntry = useCallback(async (rawName: string) => {
    const pending = newEntry
    setNewEntry(null)
    const name = rawName.trim().replace(/^\/+|\/+$/g, '')
    const rootPath = rootRef.current
    if (!pending || !name || !rootPath) return
    setError(null)
    const target = `${pending.dir}/${name}`
    try {
      if (pending.kind === 'dir') {
        await window.editorApi.createDir(target)
      } else {
        // Never truncate an existing file: if it reads, it exists — just open it.
        const exists = await window.editorApi.readFile(target).then(() => true, () => false)
        if (!exists) await window.editorApi.writeFile(target, '')
        openFilePermanent({ name: name.split('/').pop() ?? name, path: target, type: 'file' })
      }
      await loadWorkspaceTree(rootPath, false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [newEntry, openFilePermanent, loadWorkspaceTree])

  // "Open to the Side" from the Explorer menu: the file opens in a new pane to the
  // right. If it's already open in some pane, clone that tab (keeps unsaved content);
  // otherwise read it from disk.
  const openTreeFileToSide = useCallback(async (entry: FsTreeEntry) => {
    setError(null)
    try {
      let tab: OpenTab | null = null
      for (const l of leaves(treeRef.current)) {
        const t = l.tabs.find((x) => x.path === entry.path && (x.kind === undefined || x.kind === 'editor'))
        if (t) { tab = { ...t, ephemeral: undefined }; break }
      }
      if (!tab) {
        const f = await window.editorApi.readFile(entry.path)
        tab = { path: entry.path, name: entry.name, content: f.content, savedContent: f.content }
      }
      setTree((prev) => {
        const res = splitLeafWithTab(prev, activeLeafIdRef.current, 'row', tab as OpenTab)
        if (!res) return prev
        setActiveLeafId(res.newLeafId)
        return res.tree
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  // "Open Preview" from the Explorer menu. A preview never floats alone: if the file
  // isn't open anywhere, open it in the focused pane first, then add the preview as a
  // tab in that same group (same result Cmd+Shift+V produces). If a preview of the file
  // is already open, just focus it.
  const openTreeFilePreview = useCallback(async (entry: FsTreeEntry) => {
    setError(null)
    const previewPath = `preview://${entry.path}`
    for (const l of leaves(treeRef.current)) {
      if (l.tabs.some((t) => t.path === previewPath)) {
        setActiveLeafId(l.id)
        setTree((prev) => updateLeaf(prev, l.id, (x) => ({ ...x, activePath: previewPath })))
        return
      }
    }
    try {
      let content: string | null = null
      for (const l of leaves(treeRef.current)) {
        const t = l.tabs.find((x) => x.path === entry.path && (x.kind === undefined || x.kind === 'editor'))
        if (t) { content = t.content; break }
      }
      if (content == null) {
        // Not open anywhere: open the source file in the focused pane first, so the
        // preview sits next to a real editor for the same file.
        const f = await window.editorApi.readFile(entry.path)
        content = f.content
        const fileTab: OpenTab = { path: entry.path, name: entry.name, content: f.content, savedContent: f.content }
        setTree((prev) => updateLeaf(prev, activeLeafIdRef.current, (l) => ({
          ...l,
          tabs: l.tabs.some((t) => t.path === entry.path) ? l.tabs : [...l.tabs, fileTab],
          activePath: entry.path,
        })))
      }
      const previewTab: OpenTab = {
        path: previewPath,
        name: `Preview ${entry.name}`,
        content,
        savedContent: content,
        kind: 'preview',
        sourcePath: entry.path,
      }
      setTree((prev) => updateLeaf(prev, activeLeafIdRef.current, (l) => ({
        ...l,
        tabs: [...l.tabs, previewTab],
        activePath: previewPath,
      })))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  // Rewrite tab/leaf paths after a rename so open editors follow the file (and, for a
  // folder rename, everything under it — including previews via sourcePath).
  const rewritePathsAfterRename = useCallback((oldPath: string, newPath: string, isDir: boolean) => {
    const mapPath = (p: string): string => {
      if (p.startsWith('preview://')) {
        const src = p.slice('preview://'.length)
        return `preview://${mapPath(src)}`
      }
      if (p === oldPath || (isDir && p.startsWith(oldPath + '/'))) return newPath + p.slice(oldPath.length)
      return p
    }
    setTree((prev) => mapLeaves(prev, (l) => {
      let changed = false
      const tabs = l.tabs.map((t) => {
        const np = mapPath(t.path)
        const nsp = t.sourcePath ? mapPath(t.sourcePath) : t.sourcePath
        if (np === t.path && nsp === t.sourcePath) return t
        changed = true
        const base = (nsp ?? np).split('/').pop() ?? t.name
        return { ...t, path: np, sourcePath: nsp, name: t.kind === 'preview' ? `Preview ${base}` : base }
      })
      const activePath = l.activePath ? mapPath(l.activePath) : l.activePath
      return changed || activePath !== l.activePath ? { ...l, tabs, activePath } : l
    }))
    if (isDir) {
      setExpandedDirs((prev) => {
        const next = new Set<string>()
        for (const p of prev) next.add(p === oldPath || p.startsWith(oldPath + '/') ? newPath + p.slice(oldPath.length) : p)
        return next
      })
    }
    setTreeSelected((prev) => (prev && (prev.path === oldPath || (isDir && prev.path.startsWith(oldPath + '/')))
      ? { ...prev, path: newPath + prev.path.slice(oldPath.length) }
      : prev))
  }, [])

  const submitRename = useCallback(async (rawName: string) => {
    const target = renameTarget
    setRenameTarget(null)
    const name = rawName.trim()
    const rootPath = rootRef.current
    if (!target || !name || !rootPath || name.includes('/')) return
    const parent = target.path.slice(0, target.path.lastIndexOf('/'))
    const newPath = `${parent}/${name}`
    if (newPath === target.path) return
    setError(null)
    try {
      await window.editorApi.renamePath(target.path, newPath)
      rewritePathsAfterRename(target.path, newPath, target.type === 'directory')
      await loadWorkspaceTree(rootPath, false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [renameTarget, rewritePathsAfterRename, loadWorkspaceTree])

  // Delete (move to Trash) from the Explorer menu, closing any tabs it invalidates.
  const deleteTreeEntry = useCallback(async (entry: FsTreeEntry) => {
    const isDir = entry.type === 'directory'
    if (!window.confirm(`Move "${entry.name}" to the Trash?`)) return
    setError(null)
    try {
      await window.editorApi.deletePath(entry.path)
      const gone = (p: string | undefined | null): boolean =>
        !!p && (p === entry.path || (isDir && p.startsWith(entry.path + '/')) || p === `preview://${entry.path}` ||
          (isDir && p.startsWith(`preview://${entry.path}/`)))
      setTree((prev) => mapLeaves(prev, (l) => {
        const keep = l.tabs.filter((t) => !gone(t.path) && !gone(t.sourcePath))
        if (keep.length === l.tabs.length) return l
        const activePath = keep.some((t) => t.path === l.activePath) ? l.activePath : (keep[keep.length - 1]?.path ?? null)
        return { ...l, tabs: keep, activePath }
      }))
      setTreeSelected((prev) => (prev && gone(prev.path) ? null : prev))
      if (rootRef.current) await loadWorkspaceTree(rootRef.current, false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [loadWorkspaceTree])

  // Promote a tab to permanent (double-click the tab, or "Keep Open"). Only editor, diff,
  // and review tabs are ever ephemeral; clearing the flag on any other tab is a no-op.
  const promoteTab = useCallback((leafId: string, path: string) => {
    const tab = findLeaf(treeRef.current, leafId)?.tabs.find((t) => t.path === path)
    if (!tab?.ephemeral) return
    setTree((prev) => updateLeaf(prev, leafId, (l) => ({
      ...l,
      tabs: l.tabs.map((t) => (t.path === path ? { ...t, ephemeral: undefined } : t)),
    })))
  }, [])

  // Open a synchronous (no disk read) tab such as a diff or review page in the focused
  // leaf, with the same soft-open rules as openPath:
  // - already open here → activate it; a permanent open also promotes an ephemeral tab
  // - ephemeral → replace the pane's ephemeral slot in place (any kind), else append
  // Bumping the leaf's open token cancels an in-flight ephemeral file read, so a slow
  // read from an earlier Explorer click can't land on top of this tab afterwards.
  const openSyncTab = useCallback((tab: OpenTab, opts?: { ephemeral?: boolean }) => {
    const ephemeral = !!opts?.ephemeral
    const leafId = activeLeafIdRef.current
    openTokens.current.set(leafId, (openTokens.current.get(leafId) ?? 0) + 1)
    setTree((prev) => updateLeaf(prev, leafId, (l) => {
      if (l.tabs.some((t) => t.path === tab.path)) {
        const tabs = ephemeral ? l.tabs : l.tabs.map((t) => (t.path === tab.path && t.ephemeral ? { ...t, ephemeral: undefined } : t))
        return { ...l, tabs, activePath: tab.path }
      }
      const next: OpenTab = { ...tab, ephemeral: ephemeral || undefined }
      if (ephemeral) {
        const idx = l.tabs.findIndex((t) => t.ephemeral)
        if (idx >= 0) {
          const tabs = [...l.tabs]
          tabs[idx] = next
          return { ...l, tabs, activePath: next.path }
        }
      }
      return { ...l, tabs: [...l.tabs, next], activePath: next.path }
    }))
  }, [])

  // A tab was dropped on a tab bar: same pane → reorder in place; different pane → move
  // it there (dup-merge, source-collapse — see moveTabAcrossLeaves) and focus the
  // destination, like VS Code.
  const dropTab = useCallback((leafId: string, from: TabDragSource, toGap: number) => {
    if (from.leafId === leafId) {
      setTree((prev) => updateLeaf(prev, leafId, (l) => {
        const tabs = moveTab(l.tabs, from.path, toGap)
        return tabs === l.tabs ? l : { ...l, tabs }
      }))
      return
    }
    setTree((prev) => {
      const res = moveTabAcrossLeaves(prev, from.leafId, from.path, leafId, toGap)
      if (!res) return prev
      setActiveLeafId(res.focusId)
      return res.tree
    })
  }, [])

  // Cmd+N — a new empty Untitled-N buffer in the focused leaf. Editable immediately; first
  // Save opens a native Save dialog (see saveTab) and the tab adopts the chosen path.
  const newUntitled = useCallback(() => {
    const leafId = activeLeafIdRef.current
    const n = ++untitledSeq.current
    const tab: OpenTab = {
      path: `untitled:${n}`,
      name: `Untitled-${n}`,
      content: '',
      savedContent: '',
      untitled: true,
    }
    setTree((prev) => updateLeaf(prev, leafId, (l) => ({ ...l, tabs: [...l.tabs, tab], activePath: tab.path })))
  }, [])

  // Open a single file via native dialog as a loose tab — does NOT change the workspace
  // root or the tree. The file is read in main (it may live outside any root) and opens
  // as a detached tab that saves back through the per-file loose-write gate.
  const openFileViaDialog = useCallback(async () => {
    setError(null)
    try {
      const res = await window.editorApi.openLooseFile()
      if (!res) return
      const name = res.path.split('/').pop() ?? res.path
      await openPath(res.path, name, { content: res.content, loose: true })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [openPath])

  const pickQuickOpen = useCallback((entry: FileListEntry) => {
    setQuickOpen(false)
    void openPath(entry.path, entry.name)
  }, [openPath])

  // Open a read-only git diff as a tab in the focused leaf (or focus it if already open).
  // Source Control single-clicks pass ephemeral (soft-open); double-clicks keep it.
  const openDiff = useCallback((spec: { mode: 'working' | 'staged' | 'commit' | 'range'; file: string; hash?: string }, title: string, opts?: { ephemeral?: boolean }) => {
    const diffPath = `diff://${spec.mode}/${spec.hash ?? 'wt'}/${spec.file}`
    openSyncTab({ path: diffPath, name: title, content: '', savedContent: '', kind: 'diff', diff: spec }, opts)
  }, [openSyncTab])

  // Open (or reveal) a review page in the focused leaf.
  const openReviewTab = useCallback((reviewPath: string, name: string, review: NonNullable<OpenTab['review']>, opts?: { ephemeral?: boolean }) => {
    openSyncTab({ path: reviewPath, name, content: '', savedContent: '', kind: 'review', review }, opts)
  }, [openSyncTab])
  // A commit as a review page (all its files stacked). Ephemeral from a Source Control
  // single-click; permanent from a double-click or a menu.
  const openReview = useCallback((commit: { hash: string; short: string; subject: string }, opts?: { ephemeral?: boolean }) => {
    openReviewTab(`review://commit/${commit.hash}`, `Review ${commit.short}`, { kind: 'commit', hash: commit.hash, title: `${commit.short} ${commit.subject}` }, opts)
  }, [openReviewTab])
  // The current branch's changes since it diverged from `base`.
  const openBranchReview = useCallback((base: string) => {
    openReviewTab(`review://range/${base}`, `Branch vs ${base}`, { kind: 'range', base, title: `Changes on HEAD since ${base}` })
  }, [openReviewTab])

  // A file's commit history (follows renames) as a tab.
  const openFileHistory = useCallback((rel: string) => {
    const histPath = `history://${rel}`
    const leafId = activeLeafIdRef.current
    const leaf = findLeaf(treeRef.current, leafId)
    if (leaf?.tabs.some((t) => t.path === histPath)) {
      setTree((prev) => updateLeaf(prev, leafId, (l) => ({ ...l, activePath: histPath })))
      return
    }
    setTree((prev) => updateLeaf(prev, leafId, (l) => {
      const tab: OpenTab = { path: histPath, name: `History ${rel.split('/').pop() ?? rel}`, content: '', savedContent: '', kind: 'history', history: { file: rel } }
      return { ...l, tabs: [...l.tabs, tab], activePath: histPath }
    }))
  }, [])

  const jumpToLine = useCallback((filePath: string, line?: number) => {
    if (typeof line !== 'number' || !Number.isFinite(line) || line <= 0) return
    jumpTokenRef.current += 1
    setPendingJump({ path: filePath, line, token: jumpTokenRef.current })
  }, [])

  const openMatch = useCallback((filePath: string, fileName: string, line: number) => {
    void openPath(filePath, fileName).then(() => {
      jumpToLine(filePath, line)
    })
  }, [jumpToLine, openPath])

  // Cmd+click on a file path in an editor (lib/linkClick.ts). Main resolves the raw path:
  // a workspace file opens like any other, a workspace folder is revealed in the Explorer,
  // and a file outside the workspace opens as a loose tab.
  useEffect(() => {
    setPathOpener((rawPath, line) => {
      setError(null)
      window.editorApi.openLinkedPath(rawPath).then((res) => {
        if (res.kind === 'dir') { revealInExplorer(res.path); return }
        const filePath = res.kind === 'loose' ? res.file.path : res.path
        const name = filePath.split('/').pop() ?? filePath
        const preloaded = res.kind === 'loose' ? { content: res.file.content, loose: true } : undefined
        void openPath(filePath, name, preloaded).then(() => jumpToLine(filePath, line))
      }).catch((e: unknown) => {
        const raw = e instanceof Error ? e.message : String(e)
        setError(raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
      })
    })
    return () => setPathOpener(null)
  }, [jumpToLine, openPath, revealInExplorer])

  // ---------- Python debugging (breakpoints + one DAP session per window) ----------
  const [breakpoints, setBreakpointsState] = useState<Map<string, number[]>>(new Map())
  const [debugStatus, setDebugStatus] = useState<'idle' | 'starting' | 'running' | 'stopped'>('idle')
  const [debugStopped, setDebugStopped] = useState<{ path: string; line: number } | null>(null)
  // Bumped per stopped event so the Run and Debug panel refetches even on a same-line stop.
  const [debugStoppedToken, setDebugStoppedToken] = useState(0)
  const debugStatusRef = useRef(debugStatus)
  debugStatusRef.current = debugStatus
  const breakpointsRef = useRef(breakpoints)

  // View → Toggle Blame. Blame runs are fetched for the ACTIVE editor tab only (per file,
  // keyed by absolute path) and refreshed when the file is saved or source control refreshes.
  const [blameEnabled, setBlameEnabled] = useState(false)
  const [blames, setBlames] = useState<Map<string, GitBlameRun[]>>(new Map())
  const toggleBlame = useCallback(() => {
    setBlameEnabled((v) => {
      void window.editorApi.setSettings({ blameEnabled: !v }).catch(() => {})
      return !v
    })
  }, [])
  const activeEditorPath = (() => {
    const leaf = findLeaf(tree, activeLeafId)
    const tab = leaf?.tabs.find((x) => x.path === leaf.activePath)
    return tab && (tab.kind === undefined || tab.kind === 'editor') && !tab.untitled && !tab.loose ? tab.path : null
  })()
  // Review notes for the open repository → the shared store (persisted on every change).
  useEffect(() => {
    let cancelled = false
    if (!root) { reviewNotesStore.load(null, []); return }
    window.editorApi.getSettings().then((s) => {
      if (!cancelled) reviewNotesStore.load(root, s.reviewNotes?.[root] ?? [])
    }).catch(() => { if (!cancelled) reviewNotesStore.load(root, []) })
    return () => { cancelled = true }
  }, [root])

  useEffect(() => {
    if (!blameEnabled) { setBlames(new Map()); return }
    if (!root || !activeEditorPath || !activeEditorPath.startsWith(root + '/')) return
    const rel = activeEditorPath.slice(root.length + 1)
    let cancelled = false
    window.editorApi.git.blame(rel).then((r) => {
      if (cancelled) return
      setBlames((prev) => { const next = new Map(prev); next.set(activeEditorPath, r.runs); return next })
    }).catch(() => {
      // Not in git (untracked/new file, or not a repo): clear so the gutter hides.
      if (!cancelled) setBlames((prev) => { if (!prev.has(activeEditorPath)) return prev; const next = new Map(prev); next.delete(activeEditorPath); return next })
    })
    return () => { cancelled = true }
  }, [blameEnabled, activeEditorPath, root, scmRefresh])
  breakpointsRef.current = breakpoints

  // Debug Console: program output as append-only chunks (App state, not tab content —
  // stderr keeps its channel for coloring). Capped so a chatty program can't grow
  // memory without bound. One console tab per window, identified by CONSOLE_PATH.
  const [consoleChunks, setConsoleChunks] = useState<ConsoleChunk[]>([])
  // True while the current/last session was a pytest run, so the Test Results panel shows
  // only for test runs (not plain script debugging). Set in startTests, cleared elsewhere.
  const [isPytestRun, setIsPytestRun] = useState(false)
  // Imperative mirror, set synchronously in startTests. The 'started' event can arrive
  // before the setIsPytestRun re-render commits, so the event handler must read the ref,
  // not the state (same reason noDebugRunRef is a ref).
  const isPytestRunRef = useRef(false)
  const appendConsole = useCallback((chunk: ConsoleChunk) => {
    setConsoleChunks((prev) => {
      const next = prev.length >= 5000 ? [...prev.slice(-4000), chunk] : [...prev, chunk]
      return next
    })
  }, [])

  // Open (or reveal) the Debug Console tab in the focused leaf. `activate` foregrounds
  // it — used for plain runs, where the output IS the result; a debug session adds the
  // tab in the background so the stopped file stays visible.
  const openConsoleTab = useCallback((activate: boolean) => {
    const leafId = activeLeafIdRef.current
    setTree((prev) => {
      const leaf = findLeaf(prev, leafId)
      const existsIn = leaves(prev).find((l) => l.tabs.some((t) => t.path === CONSOLE_PATH))
      if (existsIn) {
        return activate ? updateLeaf(prev, existsIn.id, (l) => ({ ...l, activePath: CONSOLE_PATH })) : prev
      }
      if (!leaf) return prev
      const tab: OpenTab = { path: CONSOLE_PATH, name: 'Debug Console', content: '', savedContent: '', kind: 'console' }
      return updateLeaf(prev, leafId, (l) => ({
        ...l,
        tabs: [...l.tabs, tab],
        activePath: activate ? CONSOLE_PATH : l.activePath,
      }))
    })
  }, [])

  // Strip Electron's IPC-error wrapper so the user sees the real message (e.g. the
  // debugpy install hint), not "Error invoking remote method …".
  const debugError = useCallback((e: unknown) => {
    const raw = e instanceof Error ? e.message : String(e)
    setError(raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
  }, [])

  const toggleBreakpoint = useCallback((path: string, line: number) => {
    setBreakpointsState((prev) => {
      const next = new Map(prev)
      const cur = next.get(path) ?? []
      const lines = cur.includes(line) ? cur.filter((n) => n !== line) : [...cur, line].sort((a, b) => a - b)
      if (lines.length === 0) next.delete(path)
      else next.set(path, lines)
      // Live-sync into a running session; a no-op when idle.
      void window.editorApi.debug.setBreakpoints(path, lines).catch(() => {})
      return next
    })
  }, [])

  // Debuggable file extensions (from the main-process adapter registry), fetched once.
  // Empty until loaded — gating tolerates that (treats nothing as debuggable yet).
  const [debugExtensions, setDebugExtensions] = useState<string[]>([])
  const debugExtRef = useRef<string[]>([])
  debugExtRef.current = debugExtensions
  useEffect(() => {
    void window.editorApi.debug.adapters().then((list) => setDebugExtensions(list.flatMap((a) => a.extensions)))
  }, [])

  // The focused tab, when it's a saved file a debug adapter supports; else reports why not.
  const focusedDebuggableTab = useCallback((): OpenTab | null => {
    const leaf = findLeaf(treeRef.current, activeLeafIdRef.current)
    const tab = leaf?.tabs.find((t) => t.path === leaf.activePath)
    const exts = debugExtRef.current
    const ext = tab ? tab.path.slice(tab.path.lastIndexOf('.')).toLowerCase() : ''
    if (!tab || (tab.kind !== undefined && tab.kind !== 'editor') || tab.untitled || !exts.includes(ext)) {
      const list = exts.length ? exts.join(', ') : 'a supported language'
      setError(`Focus a saved file the debugger supports (${list})`)
      return null
    }
    return tab
  }, [])

  // Whether the running session is a plain run (Ctrl+F5) rather than a debug session —
  // decides if the Debug Console foregrounds on start.
  const noDebugRunRef = useRef(false)

  // Belt-and-suspenders: even if the 'ended' event is ever lost, a resolved stop —
  // or any command answered by a session that no longer exists ({ok:false}) — resets
  // the renderer to idle so the UI can never wedge in debug mode.
  const stopDebug = useCallback(() => {
    window.editorApi.debug.stop().then(
      () => { setDebugStatus('idle'); setDebugStopped(null) },
      () => { setDebugStatus('idle'); setDebugStopped(null) },
    )
  }, [])
  const debugStep = useCallback((command: 'continue' | 'stepOver' | 'stepIn' | 'stepOut') => {
    if (debugStatusRef.current !== 'stopped') return
    window.editorApi.debug.command(command).then(
      (r) => { if (!r.ok) { setDebugStatus('idle'); setDebugStopped(null) } },
      (e) => debugError(e),
    )
  }, [debugError])

  // F5: start a session on the focused Python file, or continue when stopped.
  const startOrContinueDebug = useCallback(() => {
    const status = debugStatusRef.current
    if (status === 'stopped') { debugStep('continue'); return }
    if (status !== 'idle') return
    const tab = focusedDebuggableTab()
    if (!tab) return
    setDebugStatus('starting')
    noDebugRunRef.current = false
    isPytestRunRef.current = false; setIsPytestRun(false)
    setConsoleChunks([])
    const bps = [...breakpointsRef.current.entries()].map(([path, lines]) => ({ path, lines }))
    window.editorApi.debug.start(tab.path, bps).catch((e) => {
      setDebugStatus('idle')
      debugError(e)
    })
  }, [debugError, focusedDebuggableTab, debugStep])

  // Ctrl+F5: run the focused Python file plainly — no debugpy, breakpoints ignored,
  // output in the (foregrounded) Debug Console.
  const runPythonFile = useCallback(() => {
    if (debugStatusRef.current !== 'idle') return
    const tab = focusedDebuggableTab()
    if (!tab) return
    setDebugStatus('starting')
    noDebugRunRef.current = true
    isPytestRunRef.current = false; setIsPytestRun(false)
    setConsoleChunks([])
    window.editorApi.debug.start(tab.path, [], { noDebug: true }).catch((e) => {
      setDebugStatus('idle')
      debugError(e)
    })
  }, [debugError, focusedDebuggableTab])

  // pytest: F6 family. scope 'file' targets the focused pytest file (gated by name);
  // scope 'all' passes no target so pytest collects from the workspace root. noDebug
  // runs plainly (console foregrounds); debug honors gutter breakpoints in tests and
  // code under test. Mirrors runPythonFile/startOrContinueDebug: idle-guard, console
  // reset, and noDebugRunRef drives the console-vs-sidebar behavior on 'started'.
  const startTests = useCallback((scope: 'file' | 'all', noDebug: boolean) => {
    if (debugStatusRef.current !== 'idle') return
    let target: string | null = null
    if (scope === 'file') {
      const leaf = findLeaf(treeRef.current, activeLeafIdRef.current)
      const tab = leaf?.tabs.find((t) => t.path === leaf.activePath)
      if (!tab || (tab.kind !== undefined && tab.kind !== 'editor') || tab.untitled || !isPytestFile(tab.path)) {
        setError('Focus a pytest file (test_*.py or *_test.py) first')
        return
      }
      target = tab.path
    }
    setDebugStatus('starting')
    noDebugRunRef.current = noDebug
    isPytestRunRef.current = true
    setIsPytestRun(true)
    setConsoleChunks([])
    const bps = noDebug ? [] : [...breakpointsRef.current.entries()].map(([path, lines]) => ({ path, lines }))
    window.editorApi.debug.start(target, bps, { noDebug, mode: 'pytest' }).catch((e) => {
      setDebugStatus('idle')
      debugError(e)
    })
  }, [debugError])

  // Session events from main. On a stop, reveal the stopped file/line (opens the tab if
  // needed) — the highlight itself is driven by debugStopped through the pane tree.
  useEffect(() => {
    return window.editorApi.debug.onEvent((ev) => {
      if (ev.kind === 'started') {
        setDebugStatus('running')
        setDebugStopped(null)
        // A plain run foregrounds the console (the output IS the result); a debug session
        // adds it in the background. Either way, a pytest run also opens the Run and Debug
        // view so its Test Results panel is visible — otherwise a Run leaves the results
        // hidden behind the console and looks like nothing happened.
        openConsoleTab(noDebugRunRef.current)
        if (!noDebugRunRef.current || isPytestRunRef.current) {
          setSidebarView('debug')
          setSidebarCollapsed(false)
        }
      }
      else if (ev.kind === 'output') { appendConsole({ channel: ev.channel, text: ev.text }) }
      else if (ev.kind === 'continued') { setDebugStatus('running'); setDebugStopped(null) }
      else if (ev.kind === 'ended') {
        setDebugStatus('idle')
        setDebugStopped(null)
        appendConsole({ channel: 'status', text: `\n[process exited${ev.code != null ? ` with code ${ev.code}` : ''}]\n` })
      }
      else if (ev.kind === 'stopped') {
        setDebugStatus('stopped')
        setDebugStoppedToken((n) => n + 1)
        if (ev.path && ev.line) {
          setDebugStopped({ path: ev.path, line: ev.line })
          openMatch(ev.path, ev.path.split('/').pop() ?? ev.path, ev.line)
        }
      }
    })
  }, [openMatch, openConsoleTab, appendConsole])

  const activateTab = useCallback((leafId: string, path: string) => {
    setActiveLeafId(leafId)
    setTree((prev) => updateLeaf(prev, leafId, (l) => ({ ...l, activePath: path })))
  }, [])

  // Cmd+Opt+Left/Right: move the active tab within the FOCUSED pane by `dir` (-1/+1),
  // wrapping at the ends (VS Code cycles). No-op with 0/1 tabs.
  const cycleFocusedTab = useCallback((dir: 1 | -1) => {
    setTree((prev) => {
      const leaf = findLeaf(prev, activeLeafIdRef.current)
      if (!leaf) return prev
      const idx = leaf.tabs.findIndex((t) => t.path === leaf.activePath)
      const next = nextTabIndex(leaf.tabs.length, idx, dir)
      if (next < 0) return prev
      return updateLeaf(prev, leaf.id, (l) => ({ ...l, activePath: l.tabs[next].path }))
    })
  }, [])

  const changeContent = useCallback((_leafId: string, path: string, content: string) => {
    // Update the tab in EVERY leaf showing this file, not just the one being typed in —
    // split views of the same file must stay in sync (save and revert already map across
    // all leaves; Split Right from the tab menu makes same-file splits routine).
    setTree((prev) => mapLeaves(prev, (l) => {
      let changed = false
      const tabs = l.tabs.map((t) => {
        if (t.path === path) return t.content === content ? t : { ...t, content }
        // Live-update any preview tab sourced from this file, across all panes. Keep
        // savedContent in sync so a preview never renders as dirty.
        if (t.kind === 'preview' && t.sourcePath === path) {
          return t.content === content && t.savedContent === content ? t : { ...t, content, savedContent: content }
        }
        return t
      })
      for (let i = 0; i < tabs.length; i += 1) {
        if (tabs[i] !== l.tabs[i]) { changed = true; break }
      }
      return changed ? { ...l, tabs } : l
    }))
  }, [])

  // A genuine USER edit in a tab promotes it from ephemeral (preview) to permanent, like
  // VS Code. Fired via CodeEditor's onUserEdit — NOT on programmatic doc replacement, so
  // swapping the previewed file doesn't self-promote. Also bump the leaf's open token so an
  // in-flight ephemeral read can't re-mark this now-permanent tab.
  const editTab = useCallback((leafId: string, path: string) => {
    openTokens.current.set(leafId, (openTokens.current.get(leafId) ?? 0) + 1)
    const tab = findLeaf(treeRef.current, leafId)?.tabs.find((t) => t.path === path)
    if (!tab?.ephemeral) return
    setTree((prev) => updateLeaf(prev, leafId, (l) => {
      return { ...l, tabs: l.tabs.map((t) => (t.path === path ? { ...t, ephemeral: undefined } : t)) }
    }))
  }, [])

  const saveTab = useCallback(async (leafId: string, path: string, contentOverride?: string) => {
    const leaf = findLeaf(treeRef.current, leafId)
    const tab = leaf?.tabs.find((t) => t.path === path)
    if (!tab) return
    if (tab.kind !== undefined && tab.kind !== 'editor') return // read-only / synthetic tabs
    const currentContent = contentOverride ?? tab.content

    // Untitled buffer → Save-As. Main owns the dialog + the confined/loose write decision;
    // the renderer never supplies the final path.
    if (tab.untitled) {
      const writtenContent = currentContent // exactly what we send to disk
      try {
        const res = await window.editorApi.saveAs(writtenContent, tab.name)
        if (!res) return // user canceled → stays untitled
        setTree((prev) => {
          // Re-find the untitled tab by its synthetic path; it may have been closed.
          const target = findLeaf(prev, leafId)?.tabs.find((t) => t.path === path)
          if (!target) return prev
          // If the chosen path is ALREADY open in this leaf, merge: drop the untitled tab
          // and activate the existing one (avoid two tabs sharing one path identity).
          const dup = findLeaf(prev, leafId)?.tabs.find((t) => t.path === res.path && t.path !== path)
          if (dup) {
            let next = updateLeaf(prev, leafId, (l) => ({
              ...l, tabs: l.tabs.filter((t) => t.path !== path), activePath: res.path,
            }))
            // Update the existing tab's content everywhere to the just-written content.
            next = mapLeaves(next, (l) => ({
              ...l, tabs: l.tabs.map((t) => (t.path === res.path ? { ...t, content: writtenContent, savedContent: writtenContent } : t)),
            }))
            return next
          }
          // Adopt the real path in place. If the user typed during the dialog, keep their
          // current content and leave the tab dirty (savedContent = what was written).
          const adopted = updateLeaf(prev, leafId, (l) => ({
            ...l,
            tabs: l.tabs.map((t) => (t.path === path
              ? { ...t, path: res.path, name: res.name, content: currentContent, untitled: undefined, loose: res.loose || undefined, savedContent: writtenContent }
              : t)),
            activePath: l.activePath === path ? res.path : l.activePath,
          }))
          // A preview of the untitled buffer (in any pane) follows it to the real path.
          const oldPreview = `preview://${path}`, newPreview = `preview://${res.path}`
          return mapLeaves(adopted, (l) => {
            if (!l.tabs.some((t) => t.path === oldPreview)) return l
            return {
              ...l,
              tabs: l.tabs.map((t) => (t.path === oldPreview ? { ...t, path: newPreview, sourcePath: res.path, name: `Preview ${res.name}` } : t)),
              activePath: l.activePath === oldPreview ? newPreview : l.activePath,
            }
          })
        })
        setScmRefresh((n) => n + 1)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
      return
    }

    try {
      if (tab.loose) {
        await window.editorApi.writeLooseFile(tab.path, currentContent)
      } else {
        await window.editorApi.writeFile(tab.path, currentContent)
      }
      // Mark saved in EVERY leaf showing this file (split views stay in sync).
      setTree((prev) => mapLeaves(prev, (l) => ({
        ...l, tabs: l.tabs.map((t) => (t.path === path ? { ...t, content: currentContent, savedContent: currentContent } : t)),
      })))
      setScmRefresh((n) => n + 1) // working-tree changed → refresh source control
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  // Close a tab in a leaf. Closing the LAST tab removes the pane (collapses the split),
  // like VS Code — except the final remaining pane is kept (empty). Never closes the
  // window.
  const closeTab = useCallback((leafId: string, path: string) => {
    setTree((prev) => {
      const leaf = findLeaf(prev, leafId)
      if (!leaf) return prev
      const remaining = leaf.tabs.filter((t) => t.path !== path)
      // Last tab in this pane → remove the pane entirely.
      if (remaining.length === 0) {
        const res = removeLeaf(prev, leafId)
        if (!res) {
          // This was the only pane — keep it, emptied.
          return updateLeaf(prev, leafId, (l) => ({ ...l, tabs: [], activePath: null }))
        }
        setActiveLeafId(res.focusId)
        return res.tree
      }
      // Otherwise just drop the tab and pick a fallback active tab.
      return updateLeaf(prev, leafId, (l) => {
        const idx = l.tabs.findIndex((t) => t.path === path)
        const tabs = l.tabs.filter((t) => t.path !== path)
        let activePath = l.activePath
        if (path === l.activePath) {
          const fallback = tabs[idx] ?? tabs[idx - 1] ?? null
          activePath = fallback ? fallback.path : null
        }
        return { ...l, tabs, activePath }
      })
    })
  }, [])

  // Bulk-close for the tab context menu: keep only tabs passing `keep`; collapse the pane
  // when nothing remains (same last-tab semantics as closeTab above). If the active tab
  // closes, `fallbackPath` (when given) becomes active, otherwise the last tab left.
  const closeTabsWhere = useCallback((leafId: string, keep: (t: OpenTab, i: number) => boolean, fallbackPath?: string) => {
    setTree((prev) => {
      const leaf = findLeaf(prev, leafId)
      if (!leaf) return prev
      const remaining = leaf.tabs.filter((t, i) => keep(t, i))
      if (remaining.length === 0) {
        const res = removeLeaf(prev, leafId)
        if (!res) return updateLeaf(prev, leafId, (l) => ({ ...l, tabs: [], activePath: null }))
        setActiveLeafId(res.focusId)
        return res.tree
      }
      return updateLeaf(prev, leafId, (l) => {
        const tabs = l.tabs.filter((t, i) => keep(t, i))
        const activePath = tabs.some((t) => t.path === l.activePath)
          ? l.activePath
          : fallbackPath && tabs.some((t) => t.path === fallbackPath)
            ? fallbackPath
            : (tabs[tabs.length - 1]?.path ?? null)
        return { ...l, tabs, activePath }
      })
    })
  }, [])

  const closeOthers = useCallback((leafId: string, path: string) => {
    closeTabsWhere(leafId, (t) => t.path === path)
  }, [closeTabsWhere])

  const closeToTheRight = useCallback((leafId: string, path: string) => {
    const leaf = findLeaf(treeRef.current, leafId)
    const idx = leaf?.tabs.findIndex((t) => t.path === path) ?? -1
    if (idx < 0) return
    closeTabsWhere(leafId, (_t, i) => i <= idx)
  }, [closeTabsWhere])

  const closeToTheLeft = useCallback((leafId: string, path: string) => {
    const leaf = findLeaf(treeRef.current, leafId)
    const idx = leaf?.tabs.findIndex((t) => t.path === path) ?? -1
    if (idx < 0) return
    closeTabsWhere(leafId, (_t, i) => i >= idx, path)
  }, [closeTabsWhere])

  // Close every tab whose content matches disk (VS Code "Close Saved"). Untitled buffers
  // count as unsaved; preview/diff tabs are read-only and always "saved".
  const closeSaved = useCallback((leafId: string) => {
    closeTabsWhere(leafId, (t) => t.content !== t.savedContent || !!t.untitled)
  }, [closeTabsWhere])

  const closeAll = useCallback((leafId: string) => {
    closeTabsWhere(leafId, () => false)
  }, [closeTabsWhere])

  // Refs so once-subscribed handlers (menu events, key chords) always read current
  // focus/tree without re-subscribing. Declared before the pane ops that close over them.
  const activeLeafIdRef = useRef('')
  activeLeafIdRef.current = activeLeafId
  const treeRef = useRef(tree)
  treeRef.current = tree
  // Per-leaf open request token (leafId → counter). Bumped on every file open; a pending
  // async read aborts if its token is superseded, preventing stale reads from clobbering
  // the tab during rapid single-clicks or click→double-click races.
  const openTokens = useRef<Map<string, number>>(new Map())
  // Monotonic counter for Untitled-N buffer names/paths (per window — each renderer has its
  // own instance). Keyed off the counter, not the visible name, so closed untitled tabs
  // never cause synthetic-path collisions.
  const untitledSeq = useRef(0)

  // --- Pane operations (Emacs chords) ---

  const splitById = useCallback((leafId: string, orientation: 'row' | 'column') => {
    setTree((prev) => {
      const res = splitLeaf(prev, leafId, orientation)
      if (!res) return prev
      setActiveLeafId(res.newLeafId)
      return res.tree
    })
  }, [])

  const splitFocused = useCallback((orientation: 'row' | 'column') => {
    splitById(activeLeafIdRef.current, orientation)
  }, [splitById])

  // "Split Right" from the tab context menu: open THIS tab in a new pane to the right.
  // The clone drops `ephemeral` — a deliberately split-out editor is a kept editor.
  // Content stays in sync across the panes via changeContent's map-all-leaves update.
  const splitRightWithTab = useCallback((leafId: string, path: string) => {
    setTree((prev) => {
      const leaf = findLeaf(prev, leafId)
      const tab = leaf?.tabs.find((t) => t.path === path)
      if (!leaf || !tab) return prev
      const res = splitLeafWithTab(prev, leafId, 'row', { ...tab, ephemeral: undefined })
      if (!res) return prev
      setActiveLeafId(res.newLeafId)
      return res.tree
    })
  }, [])

  // Open a rendered Markdown/Mermaid preview of a tab. Defaults to the SAME tab group
  // (VS Code's Cmd+K V); pass toSide to split it into a pane beside the source instead
  // (VS Code's Cmd+Shift+V). If a preview of this file is already open, just focus it.
  const openPreviewForTab = useCallback((leafId: string, path: string, toSide = false) => {
    const leaf = findLeaf(treeRef.current, leafId)
    const src = leaf?.tabs.find((t) => t.path === path)
    if (!src || (src.kind !== undefined && src.kind !== 'editor') || !canPreviewTab(src)) return
    const previewPath = `preview://${src.path}`
    // Already open somewhere? Focus that pane/tab.
    for (const l of leaves(treeRef.current)) {
      if (l.tabs.some((t) => t.path === previewPath)) {
        setActiveLeafId(l.id)
        setTree((prev) => updateLeaf(prev, l.id, (x) => ({ ...x, activePath: previewPath })))
        return
      }
    }
    const previewTab: OpenTab = {
      path: previewPath,
      name: `Preview ${src.name}`,
      content: src.content,
      savedContent: src.content,
      kind: 'preview',
      sourcePath: src.path,
    }
    if (!toSide) {
      // Same group: append the preview beside its source tab and focus it.
      setActiveLeafId(leafId)
      setTree((prev) => updateLeaf(prev, leafId, (l) => ({
        ...l,
        tabs: [...l.tabs, previewTab],
        activePath: previewPath,
      })))
      return
    }
    setTree((prev) => {
      const res = splitLeafWithTab(prev, leafId, 'row', previewTab)
      if (!res) return prev
      setActiveLeafId(res.newLeafId)
      return res.tree
    })
  }, [])

  // Keyboard entry point (Cmd+Shift+V): preview the focused pane's active tab, in the
  // same group. The tab context menu offers the to-the-side variant.
  const openPreviewToSide = useCallback((toSide = false) => {
    const leaf = findLeaf(treeRef.current, activeLeafIdRef.current)
    if (leaf?.activePath) openPreviewForTab(leaf.id, leaf.activePath, toSide)
  }, [openPreviewForTab])

  const closeFocusedPane = useCallback(() => {
    setTree((prev) => {
      const res = removeLeaf(prev, activeLeafIdRef.current)
      if (!res) return prev // was the only (root) pane → keep it
      setActiveLeafId(res.focusId)
      return res.tree
    })
  }, [])

  const soloFocusedPane = useCallback(() => {
    setTree((prev) => soloLeaf(prev, activeLeafIdRef.current))
  }, [])

  const resizeSplit = useCallback((splitId: string, sizes: number[]) => {
    setTree((prev) => setSplitSizes(prev, splitId, sizes))
  }, [])

  const saveFocused = useCallback(() => {
    const leaf = findLeaf(treeRef.current, activeLeafIdRef.current)
    if (leaf?.activePath) void saveTab(leaf.id, leaf.activePath)
  }, [saveTab])

  const formatFocused = useCallback(() => {
    const leaf = findLeaf(treeRef.current, activeLeafIdRef.current)
    const tab = leaf?.tabs.find((t) => t.path === leaf.activePath)
    if (!leaf || !tab || (tab.kind && tab.kind !== 'editor')) return
    if (tab.untitled) {
      setFormatChoice({ leafId: leaf.id, path: tab.path })
      return
    }
    if (!/\.jsonc?$/i.test(tab.name)) return
    setError(null)
    setFormatRequest({ leafId: leaf.id, path: tab.path, kind: /\.jsonc$/i.test(tab.name) ? 'jsonc' : 'json', token: ++formatSeq.current })
  }, [])

  const formatUntitled = useCallback((kind: 'json' | 'jsonc') => {
    const target = formatChoice
    if (!target) return
    setFormatChoice(null)
    const leaf = findLeaf(treeRef.current, target.leafId)
    const tab = leaf?.tabs.find((t) => t.path === target.path)
    if (!tab?.untitled || leaf?.activePath !== target.path) return
    setError(null)
    setFormatRequest({ ...target, kind, token: ++formatSeq.current })
  }, [formatChoice])

  const closeFocusedTab = useCallback(() => {
    const leaf = findLeaf(treeRef.current, activeLeafIdRef.current)
    if (leaf?.activePath) closeTab(leaf.id, leaf.activePath)
  }, [closeTab])

  // Reload the focused tab from disk (Ctrl+9). Covers both revert cases: discards unsaved
  // edits AND picks up external changes (the app has no file watcher, so this is the manual
  // refresh). Untitled buffers have no disk file — fall back to the in-memory revert.
  const revertFocusedTab = useCallback(async () => {
    const leaf = findLeaf(treeRef.current, activeLeafIdRef.current)
    const tab = leaf?.tabs.find((t) => t.path === leaf.activePath)
    if (!leaf || !tab || (tab.kind !== undefined && tab.kind !== 'editor')) return
    if (tab.untitled) {
      if (tab.content === tab.savedContent) return
      setTree((prev) => mapLeaves(prev, (l) => ({
        ...l, tabs: l.tabs.map((t) => (t.path === tab.path ? { ...t, content: t.savedContent } : t)),
      })))
      return
    }
    try {
      const res = tab.loose
        ? await window.editorApi.readLooseFile(tab.path)
        : await window.editorApi.readFile(tab.path)
      // Fresh disk content becomes both content and savedContent, in every pane showing
      // this file (split views stay in sync); the tab reads as clean afterwards.
      setTree((prev) => mapLeaves(prev, (l) => ({
        ...l, tabs: l.tabs.map((t) => (t.path === tab.path ? { ...t, content: res.content, savedContent: res.content } : t)),
      })))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  // A file the OS asked us to open (Finder double-click / "Open With"), already read in
  // main as a loose file. Open it as a detached (loose) tab — it may live outside any
  // workspace root — and save back through the per-file loose-write gate.
  const openLoosePayload = useCallback((payload: { path: string; content: string } | undefined) => {
    if (!payload || typeof payload.path !== 'string') return
    const name = payload.path.split('/').pop() ?? payload.path
    void openPath(payload.path, name, { content: payload.content, loose: true })
  }, [openPath])

  const openLaunchRequest = useCallback((request: LaunchOpenRequest | undefined) => {
    if (!request || typeof request !== 'object') return
    if (request.kind === 'workspace') {
      if (typeof request.path === 'string') void openFolder(request.path)
      return
    }
    if (request.kind === 'file' && request.file && typeof request.file.path === 'string') {
      const name = request.file.path.split('/').pop() ?? request.file.path
      void openPath(request.file.path, name, { content: request.file.content, loose: true }).then(() => {
        jumpToLine(request.file.path, request.line)
      })
    }
  }, [jumpToLine, openFolder, openPath])

  // Menu wiring (open-file / open-folder / save / close-tab / quick-open / settings / split).
  useEffect(() => {
    const offOpenFile = window.editorApi.onMenu('menu:open-file', () => void openFileViaDialog())
    const offNewFile = window.editorApi.onMenu('menu:new-file', () => newUntitled())
    const offOpenLoose = window.editorApi.onMenu('menu:open-loose', (payload) => openLoosePayload(payload))
    const offOpenLaunch = window.editorApi.onMenu('menu:open-launch', (request) => openLaunchRequest(request))
    const offOpen = window.editorApi.onMenu('menu:open-folder', () => void openFolder())
    const offSave = window.editorApi.onMenu('menu:save', () => saveFocused())
    const offQuick = window.editorApi.onMenu('menu:quick-open', () => { setCommandPaletteOpen(false); if (rootRef.current) setQuickOpen((v) => !v) })
    const offCommands = window.editorApi.onMenu('menu:command-palette', () => { setQuickOpen(false); setCommandPaletteOpen((v) => !v) })
    const offFormat = window.editorApi.onMenu('menu:format-document', formatFocused)
    const offSettings = window.editorApi.onMenu('menu:settings', () => setSettingsOpen((v) => !v))
    const offCloseTab = window.editorApi.onMenu('menu:close-tab', () => closeFocusedTab())
    const offSplit = window.editorApi.onMenu('menu:split', () => splitFocused('row'))
    const offToggleSidebar = window.editorApi.onMenu('menu:toggle-sidebar', () => toggleSidebar())
    const offToggleBlame = window.editorApi.onMenu('menu:toggle-blame', () => toggleBlame())
    const offSearch = window.editorApi.onMenu('menu:search', () => openSearchView())
    const offPreview = window.editorApi.onMenu('menu:preview-side', () => openPreviewToSide())
    const offOpenRecent = window.editorApi.onMenu('menu:open-recent', (dir) => { if (dir) void openFolder(dir) })
    const offClearRecent = window.editorApi.onMenu('menu:clear-recent', () => {
      void window.editorApi.clearRecentFolders().then(setRecentFolders)
      setRecentFiles([])
    })
    const offDbgStart = window.editorApi.onMenu('menu:debug-start', () => startOrContinueDebug())
    const offDbgStop = window.editorApi.onMenu('menu:debug-stop', () => stopDebug())
    const offDbgOver = window.editorApi.onMenu('menu:debug-step-over', () => debugStep('stepOver'))
    const offDbgIn = window.editorApi.onMenu('menu:debug-step-in', () => debugStep('stepIn'))
    const offDbgOut = window.editorApi.onMenu('menu:debug-step-out', () => debugStep('stepOut'))
    const offRunFile = window.editorApi.onMenu('menu:run-file', () => runPythonFile())
    const offTestDbgFile = window.editorApi.onMenu('menu:test-debug-file', () => startTests('file', false))
    const offTestRunFile = window.editorApi.onMenu('menu:test-run-file', () => startTests('file', true))
    const offTestDbgAll = window.editorApi.onMenu('menu:test-debug-all', () => startTests('all', false))
    const offTestRunAll = window.editorApi.onMenu('menu:test-run-all', () => startTests('all', true))
    return () => { offOpenFile(); offNewFile(); offOpenLoose(); offOpenLaunch(); offOpen(); offSave(); offQuick(); offCommands(); offFormat(); offSettings(); offCloseTab(); offSplit(); offToggleSidebar(); offSearch(); offPreview(); offOpenRecent(); offClearRecent(); offDbgStart(); offDbgStop(); offDbgOver(); offDbgIn(); offDbgOut(); offRunFile(); offTestDbgFile(); offTestRunFile(); offTestDbgAll(); offTestRunAll(); offToggleBlame() }
  }, [openFileViaDialog, newUntitled, openLoosePayload, openLaunchRequest, openFolder, saveFocused, formatFocused, closeFocusedTab, splitFocused, toggleSidebar, openSearchView, openPreviewToSide, startOrContinueDebug, stopDebug, debugStep, runPythonFile, startTests, toggleBlame])

  // Emacs-style C-x prefix chord handling for pane commands, plus Cmd+P.
  const prefixRef = useRef(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Cmd+P quick open. Cmd only (NOT Ctrl) so Ctrl+P stays free for the editor's
      // Emacs cursor-up binding.
      if (e.metaKey && !e.ctrlKey && e.key === 'p' && !e.altKey) {
        e.preventDefault()
        if (e.shiftKey) { setQuickOpen(false); setCommandPaletteOpen((v) => !v) }
        else if (root) { setCommandPaletteOpen(false); setQuickOpen((v) => !v) }
        return
      }
      // Cmd+Opt+Left/Right — switch to the previous/next tab in the focused pane.
      // Match on e.code (Option mangles e.key on macOS; code stays ArrowLeft/Right).
      if (e.metaKey && e.altKey && !e.ctrlKey && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        e.preventDefault()
        cycleFocusedTab(e.code === 'ArrowRight' ? 1 : -1)
        return
      }
      // Ctrl+9 — reload the focused tab from disk (Emacs-friendly, like khef).
      if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '9' || e.code === 'Digit9')) {
        e.preventDefault()
        e.stopPropagation()
        void revertFocusedTab()
        return
      }
      // Arm the C-x prefix.
      if (e.ctrlKey && (e.key === 'x' || e.key === 'X')) {
        e.preventDefault()
        prefixRef.current = true
        return
      }
      // Second key of the chord.
      if (prefixRef.current) {
        if (e.key === '3') { e.preventDefault(); splitFocused('row') }
        else if (e.key === '2') { e.preventDefault(); splitFocused('column') }
        else if (e.key === '1') { e.preventDefault(); soloFocusedPane() }
        else if (e.key === '0') { e.preventDefault(); closeFocusedPane() }
        else if (e.key === 'h' || e.key === 'H') { e.preventDefault(); selectAllInActiveEditor() } // C-x h: select all
        // Any key ends the prefix (whether or not it was a pane command).
        prefixRef.current = false
        return
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [root, splitFocused, soloFocusedPane, closeFocusedPane, revertFocusedTab, cycleFocusedTab])

  // Parse the console text into a pytest results tree (only meaningful for test runs;
  // gated by isPytestRun at the DebugPanel prop). Recomputed as chunks stream in.
  const testRun = useMemo(() => {
    const text = consoleChunks.map((c) => c.text).join('')
    return parsePytestOutput(text)
  }, [consoleChunks])

  // Click a test result → open its file at the failure line (failures) or the test file
  // (passes). pytest prints workspace-relative paths, so resolve against the root.
  const openTestLocation = useCallback((relFile: string, line?: number) => {
    const rootPath = rootRef.current
    const abs = relFile.startsWith('/') ? relFile : (rootPath ? `${rootPath}/${relFile}` : relFile)
    const name = abs.split('/').pop() ?? abs
    if (typeof line === 'number') openMatch(abs, name, line)
    else void openPath(abs, name)
  }, [openMatch, openPath])

  const allLeaves = leaves(tree)
  const focusedLeaf = findLeaf(tree, activeLeafId) ?? allLeaves[0]
  const focusedTab = focusedLeaf?.tabs.find((t) => t.path === focusedLeaf.activePath) ?? null
  const canFormatJson = !!focusedTab && (!focusedTab.kind || focusedTab.kind === 'editor') && (focusedTab.untitled || /\.jsonc?$/i.test(focusedTab.name))
  const commands: PaletteCommand[] = [
    { id: 'repeat', label: 'Repeat Character or Text…', hint: '⌃U', disabled: !focusedTab || !!(focusedTab.kind && focusedTab.kind !== 'editor'), run: () => { repeatInActiveEditor() } },
    { id: 'reset-editor-rendering', label: 'Reset Editor Rendering', disabled: !focusedTab || !!(focusedTab.kind && focusedTab.kind !== 'editor'), run: () => { resetActiveEditorRendering() } },
    { id: 'format', label: 'Format Document', hint: '⇧⌥⌘F', disabled: !canFormatJson, run: formatFocused },
    { id: 'open-file', label: 'Open File', hint: '⌘O', run: () => void openFileViaDialog() },
    { id: 'open-folder', label: 'Open Folder', hint: '⇧⌘O', run: () => void openFolder() },
    { id: 'quick-open', label: 'Quick Open', hint: '⌘P', disabled: !root, run: () => setQuickOpen(true) },
    { id: 'save', label: 'Save', hint: '⌘S', disabled: !focusedTab || !!(focusedTab.kind && focusedTab.kind !== 'editor'), run: saveFocused },
    { id: 'search', label: 'Search in Files', hint: '⇧⌘F', disabled: !root, run: openSearchView },
    { id: 'settings', label: 'Settings', hint: '⌘,', run: () => setSettingsOpen(true) },
    { id: 'sidebar', label: 'Toggle Sidebar', hint: '⌘B', run: toggleSidebar },
  ]
  const treeActivePath = focusedLeaf?.activePath ?? null
  const paneCount = allLeaves.length

  return (
    <div class="shell" style={{ '--sidebar-w': sidebarCollapsed ? '0px' : `${sidebarWidth}px` } as Record<string, string>}>
      <nav class="activitybar">
        <button
          class={`act-btn${sidebarView === 'explorer' && !settingsOpen && !sidebarCollapsed ? ' active' : ''}`}
          title="Explorer"
          onClick={() => selectView('explorer')}
        >
          <Files size={22} />
        </button>
        <button
          class={`act-btn${sidebarView === 'search' && !settingsOpen && !sidebarCollapsed ? ' active' : ''}`}
          title="Search"
          onClick={() => selectView('search')}
        >
          <SearchIcon size={22} />
        </button>
        <button
          class={`act-btn${sidebarView === 'scm' && !settingsOpen && !sidebarCollapsed ? ' active' : ''}`}
          title="Source Control"
          onClick={() => selectView('scm')}
        >
          <GitBranch size={22} />
        </button>
        <button
          class={`act-btn${sidebarView === 'debug' && !settingsOpen && !sidebarCollapsed ? ' active' : ''}`}
          title="Run and Debug"
          onClick={() => selectView('debug')}
        >
          <BugPlay size={22} />
        </button>
        <span class="act-spacer" />
        <button
          class={`act-btn${settingsOpen ? ' active' : ''}`}
          title="Settings"
          onClick={() => setSettingsOpen((v) => !v)}
        >
          <Settings size={22} />
        </button>
      </nav>

      <aside class="sidebar" data-testid="sidebar">
        {/* Both views stay mounted; we toggle visibility so each keeps its state
            (the search query/results survive switching to Explorer and back). */}
        <div class={`sidebar-view${sidebarView === 'explorer' ? '' : ' hidden'}`}>
          <div class="sidebar-header">Explorer</div>
          <OpenEditors
            leaves={allLeaves}
            activeLeafId={activeLeafId}
            onActivate={activateTab}
            onClose={closeTab}
          />
          {root ? (
            <>
              <div class="explorer-root">
                <span class="explorer-root-name">{rootName}</span>
                <span class="explorer-actions">
                  <button class="explorer-act" title="New File" onClick={() => startNewEntry('file')}>
                    <FilePlus size={15} />
                  </button>
                  <button class="explorer-act" title="New Folder" onClick={() => startNewEntry('dir')}>
                    <FolderPlus size={15} />
                  </button>
                  <button class="explorer-act" title="Refresh Explorer" onClick={() => root && void loadWorkspaceTree(root, false)}>
                    <RefreshCw size={15} />
                  </button>
                  <button
                    class="explorer-act"
                    title={expandedDirs.size > 0 ? 'Collapse Folders in Explorer' : 'Expand Folders in Explorer'}
                    onClick={() => void collapseOrExpandAll()}
                  >
                    {expandedDirs.size > 0 ? <CopyMinus size={15} /> : <CopyPlus size={15} />}
                  </button>
                </span>
              </div>
              {newEntry && newEntry.dir === root && (
                <NewEntryRow kind={newEntry.kind} indent={8} onSubmit={(name) => void submitNewEntry(name)} onCancel={() => setNewEntry(null)} />
              )}
              <FileTree
                entries={entries}
                activePath={treeActivePath}
                selectedPath={treeSelected?.path ?? null}
                refreshToken={treeRefreshToken}
                expandedDirs={expandedDirs}
                newEntry={newEntry}
                renameTarget={renameTarget?.path ?? null}
                revealTarget={revealTarget}
                onToggleDir={toggleDir}
                onSelect={selectTreeEntry}
                onOpenFile={openFile}
                onOpenFilePermanent={openFilePermanent}
                onRowContextMenu={(entry, e) => setTreeMenu({ entry, x: e.clientX, y: e.clientY })}
                onSubmitNewEntry={(name) => void submitNewEntry(name)}
                onCancelNewEntry={() => setNewEntry(null)}
                onSubmitRename={(name) => void submitRename(name)}
                onCancelRename={() => setRenameTarget(null)}
              />
            </>
          ) : (
            <div class="sidebar-empty">
              <button class="open-btn" onClick={() => void openFolder()}>Open Folder</button>
            </div>
          )}
        </div>
        <div class={`sidebar-view${sidebarView === 'search' ? '' : ' hidden'}`}>
          {root ? (
            <SearchPanel onOpenMatch={openMatch} focusToken={searchFocusToken} seedQuery={searchSeed} />
          ) : (
            <>
              <div class="sidebar-header">Search</div>
              <div class="sidebar-empty"><p class="hint">Open a folder to search.</p></div>
            </>
          )}
        </div>
        <div class={`sidebar-view${sidebarView === 'scm' ? '' : ' hidden'}`}>
          {root ? (
            <SourceControlPanel
              refreshToken={scmRefresh}
              rootPath={root}
              onOpenDiff={openDiff}
              onOpenReview={openReview}
              onOpenBranchReview={openBranchReview}
              onOpenHistory={openFileHistory}
              onOpenNoteDiff={(ref, file) => {
                const r = parseNoteRef(ref)
                if (!r) return
                const name = file.split('/').pop() ?? file
                const label = r.mode === 'commit' ? `(${(r.hash ?? '').slice(0, 7)})` : r.mode === 'range' ? '(Branch)' : r.mode === 'staged' ? '(Staged)' : '(Working Tree)'
                openDiff({ mode: r.mode, file, hash: r.hash }, `${name} ${label}`)
              }}
              onOpenFile={(rel) => {
                if (!root) return
                const abs = `${root}/${rel}`
                openFilePermanent({ name: rel.split('/').pop() ?? rel, path: abs, type: 'file' })
              }}
              onRevealInExplorer={(rel) => { if (root) revealInExplorer(`${root}/${rel}`) }}
            />
          ) : (
            <>
              <div class="sidebar-header">Source Control</div>
              <div class="sidebar-empty"><p class="hint">Open a folder to see source control.</p></div>
            </>
          )}
        </div>
        <div class={`sidebar-view${sidebarView === 'debug' ? '' : ' hidden'}`}>
          <DebugPanel
            status={debugStatus}
            stoppedToken={debugStoppedToken}
            onOpenFrame={(p, line) => openMatch(p, p.split('/').pop() ?? p, line)}
            onStart={startOrContinueDebug}
            testRun={isPytestRun ? testRun : null}
            onOpenTestLocation={openTestLocation}
          />
        </div>
      </aside>

      <div
        class={`sidebar-resizer${sidebarCollapsed ? ' collapsed' : ''}`}
        onPointerDown={startSidebarDrag}
        data-testid="sidebar-resizer"
      />

      <main class="editor-area">
        {settingsOpen ? (
          <SettingsPanel
            cursorAppearance={cursorAppearance}
            onSelectCursor={selectCursor}
            cursorError={cursorError}
            activeTheme={themeId}
            onSelectTheme={selectTheme}
            onClose={() => setSettingsOpen(false)}
          />
        ) : (
          <div class="pane-root">
            {debugStatus !== 'idle' && (
              <div class="debug-toolbar" data-testid="debug-toolbar">
                <button class="debug-tool" title="Continue (F5)" disabled={debugStatus !== 'stopped'} onClick={() => debugStep('continue')}><Play size={15} /></button>
                <button class="debug-tool" title="Step Over (F10)" disabled={debugStatus !== 'stopped'} onClick={() => debugStep('stepOver')}><RedoDot size={15} /></button>
                <button class="debug-tool" title="Step Into (F11)" disabled={debugStatus !== 'stopped'} onClick={() => debugStep('stepIn')}><ArrowDownToDot size={15} /></button>
                <button class="debug-tool" title="Step Out (Shift+F11)" disabled={debugStatus !== 'stopped'} onClick={() => debugStep('stepOut')}><ArrowUpFromDot size={15} /></button>
                <button class="debug-tool debug-tool-stop" title="Stop Debugging (Shift+F5)" onClick={stopDebug}><Square size={14} /></button>
              </div>
            )}
            <PaneTree
              node={tree}
              activeLeafId={activeLeafId}
              themeId={themeId}
              gotoLine={pendingJump}
              formatRequest={formatRequest}
              onFormatError={setError}
              onFormatDone={() => setFormatRequest(null)}
              breakpoints={breakpoints}
              onToggleBreakpoint={toggleBreakpoint}
              debugStopped={debugStopped}
              debugConsole={consoleChunks}
              onFocus={setActiveLeafId}
              onActivateTab={activateTab}
              onCloseTab={closeTab}
              onChangeContent={changeContent}
              onUserEdit={editTab}
              onPromoteTab={promoteTab}
              onTabContextMenu={(leafId, path, e) => setTabMenu({ leafId, path, x: e.clientX, y: e.clientY })}
              onPreviewTab={openPreviewForTab}
              onSplitRightTab={splitRightWithTab}
              onDropTab={dropTab}
              onSave={(leafId, path, content) => void saveTab(leafId, path, content)}
              onResize={resizeSplit}
              onOpenFolder={() => void openFolder()}
              onOpenFile={() => void openFileViaDialog()}
              blames={blames}
              onOpenDiff={openDiff}
              onOpenReview={openReview}
              onOpenRepoFile={(rel) => { if (root) openFilePermanent({ name: rel.split('/').pop() ?? rel, path: `${root}/${rel}`, type: 'file' }) }}
              onOpenSettings={() => setSettingsOpen(true)}
              recentFolders={recentFolders}
              onOpenRecent={(dir) => void openFolder(dir)}
              recentFiles={recentFiles}
              onOpenRecentFile={(p) => void window.editorApi.openRecentFile(p).catch((e) => setError(e instanceof Error ? e.message : String(e)))}
            />
          </div>
        )}
      </main>

      <footer class="statusbar" data-testid="statusbar">
        <span class="status-left">
          {root ? rootName : 'No folder'}
          {focusedTab && ` — ${focusedTab.name}${focusedTab.content !== focusedTab.savedContent ? ' ●' : ''}`}
          {paneCount > 1 && `  ·  ${paneCount} panes`}
        </span>
        <span class="status-right">
          {selStatus && <span class="status-selection" data-testid="status-selection">{selStatus}  ·  </span>}
          {error ? `⚠ ${error}` : 'khef-editor v0.1.0'}
        </span>
      </footer>

      {quickOpen && root && (
        <QuickOpen onPick={pickQuickOpen} onClose={() => setQuickOpen(false)} />
      )}
      {commandPaletteOpen && <CommandPalette commands={commands} onClose={() => setCommandPaletteOpen(false)} />}
      {formatChoice && <CommandPalette
        commands={[
          { id: 'json', label: 'Format as JSON', run: () => formatUntitled('json') },
          { id: 'jsonc', label: 'Format as JSONC', run: () => formatUntitled('jsonc') },
        ]}
        placeholder="Choose a format…"
        onClose={() => setFormatChoice(null)}
      />}

      {tabMenu && (() => {
        const menuLeaf = findLeaf(tree, tabMenu.leafId)
        const menuTab = menuLeaf?.tabs.find((t) => t.path === tabMenu.path)
        if (!menuLeaf || !menuTab) return null
        const idx = menuLeaf.tabs.findIndex((t) => t.path === menuTab.path)
        // Untitled/preview/diff tabs have synthetic paths — but preview and diff tabs
        // still refer to a real disk file (sourcePath / the diffed file), so path
        // actions target THAT file; only untitled tabs have nothing on disk.
        const synthetic = !!menuTab.untitled || menuTab.kind === 'preview' || menuTab.kind === 'diff' || menuTab.kind === 'review' || menuTab.kind === 'history'
        const filePath = menuTab.untitled || menuTab.kind === 'console' || menuTab.kind === 'review' ? null
          : menuTab.kind === 'history' ? (root && menuTab.history ? `${root}/${menuTab.history.file}` : null)
          : menuTab.kind === 'preview' ? (menuTab.sourcePath ?? null)
          : menuTab.kind === 'diff' ? (root && menuTab.diff ? `${root}/${menuTab.diff.file}` : null)
          : menuTab.path
        const relPath = root && filePath && filePath.startsWith(root + '/') ? filePath.slice(root.length + 1) : null
        // Untitled buffers preview as Markdown; other synthetic tabs (preview/diff/review/history) never do.
        const canPreviewMenuTab = (menuTab.kind === undefined || menuTab.kind === 'editor') && canPreviewTab(menuTab)
        const entries: MenuEntry[] = [
          { kind: 'item', label: 'Close', hint: '⌘W', onClick: () => closeTab(menuLeaf.id, menuTab.path) },
          { kind: 'item', label: 'Close Others', disabled: menuLeaf.tabs.length < 2, onClick: () => closeOthers(menuLeaf.id, menuTab.path) },
          { kind: 'item', label: 'Close to the Left', disabled: idx <= 0, onClick: () => closeToTheLeft(menuLeaf.id, menuTab.path) },
          { kind: 'item', label: 'Close to the Right', disabled: idx >= menuLeaf.tabs.length - 1, onClick: () => closeToTheRight(menuLeaf.id, menuTab.path) },
          { kind: 'item', label: 'Close Saved', onClick: () => closeSaved(menuLeaf.id) },
          { kind: 'item', label: 'Close All', onClick: () => closeAll(menuLeaf.id) },
          { kind: 'separator' },
          // Preview/diff tabs: open the underlying file as a real editor tab (SCM parity).
          { kind: 'item', label: 'Open File', disabled: !synthetic || !filePath, onClick: () => {
              if (filePath) openFilePermanent({ name: filePath.split('/').pop() ?? filePath, path: filePath, type: 'file' })
            } },
          { kind: 'separator' },
          { kind: 'item', label: 'Copy Path', disabled: !filePath, onClick: () => { if (filePath) void navigator.clipboard.writeText(filePath) } },
          { kind: 'item', label: 'Copy Relative Path', disabled: !relPath, onClick: () => { if (relPath) void navigator.clipboard.writeText(relPath) } },
          { kind: 'separator' },
          { kind: 'item', label: 'Reveal in Finder', disabled: !filePath, onClick: () => {
              if (filePath) window.editorApi.revealInFinder(filePath).catch((e) => setError(e instanceof Error ? e.message : String(e)))
            } },
          { kind: 'item', label: 'Reveal in Explorer', disabled: !filePath || !root || !filePath.startsWith(root + '/'), onClick: () => {
              if (filePath) revealInExplorer(filePath)
            } },
          { kind: 'separator' },
          { kind: 'item', label: 'File History', disabled: !relPath || menuTab.kind === 'history', onClick: () => { if (relPath) openFileHistory(relPath) } },
          { kind: 'separator' },
          { kind: 'item', label: 'Keep Open', disabled: !menuTab.ephemeral, onClick: () => promoteTab(menuLeaf.id, menuTab.path) },
          { kind: 'separator' },
          { kind: 'item', label: 'Split Right', onClick: () => splitRightWithTab(menuLeaf.id, menuTab.path) },
          { kind: 'item', label: 'Open Preview', hint: '⇧⌘V', disabled: !canPreviewMenuTab, onClick: () => openPreviewForTab(menuLeaf.id, menuTab.path) },
          { kind: 'item', label: 'Open Preview to the Side', disabled: !canPreviewMenuTab, onClick: () => openPreviewForTab(menuLeaf.id, menuTab.path, true) },
        ]
        return <ContextMenu x={tabMenu.x} y={tabMenu.y} entries={entries} onClose={() => setTabMenu(null)} />
      })()}

      {treeMenu && (() => {
        const t = treeMenu.entry
        const isDir = t.type === 'directory'
        const relPath = root && t.path.startsWith(root + '/') ? t.path.slice(root.length + 1) : t.path
        const copyEntries: MenuEntry[] = [
          { kind: 'item', label: 'Reveal in Finder', onClick: () => {
              window.editorApi.revealInFinder(t.path).catch((e) => setError(e instanceof Error ? e.message : String(e)))
            } },
          { kind: 'separator' },
          { kind: 'item', label: 'Copy Path', onClick: () => void navigator.clipboard.writeText(t.path) },
          { kind: 'item', label: 'Copy Relative Path', onClick: () => void navigator.clipboard.writeText(relPath) },
          { kind: 'separator' },
          { kind: 'item', label: 'Rename…', onClick: () => setRenameTarget({ path: t.path, type: isDir ? 'directory' : 'file' }) },
          { kind: 'item', label: 'Delete', onClick: () => void deleteTreeEntry(t) },
        ]
        const entries: MenuEntry[] = isDir
          ? [
              { kind: 'item', label: 'New File…', onClick: () => startNewEntry('file') },
              { kind: 'item', label: 'New Folder…', onClick: () => startNewEntry('dir') },
              { kind: 'separator' },
              ...copyEntries,
            ]
          : [
              { kind: 'item', label: 'Open Preview', disabled: !isPreviewable(t.name), onClick: () => void openTreeFilePreview(t) },
              { kind: 'item', label: 'Open to the Side', onClick: () => void openTreeFileToSide(t) },
              { kind: 'separator' },
              ...copyEntries,
            ]
        return <ContextMenu x={treeMenu.x} y={treeMenu.y} entries={entries} onClose={() => setTreeMenu(null)} />
      })()}
    </div>
  )
}
