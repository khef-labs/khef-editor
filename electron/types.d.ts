// Shared types for the editorApi contextBridge surface. Imported by the renderer so
// `window.editorApi` is fully typed, and serves as the contract the IPC layer fulfils.

export type FsEntryType = 'file' | 'directory' | 'symlink'

export interface FsTreeEntry {
  name: string
  path: string
  type: FsEntryType
  children?: FsTreeEntry[]
}

export interface OpenWorkspaceResult {
  root: string
}

export interface CurrentWorkspaceResult {
  root: string | null
}

export interface WorkspaceChangedPayload {
  root: string
}

export type LinkedPathResult =
  | { kind: 'file'; path: string }
  | { kind: 'dir'; path: string }
  | { kind: 'loose'; file: ReadFileResult }

export interface ReadFileResult {
  path: string
  content: string
  mtimeMs: number
  size: number
}


export interface WriteFileResult {
  path: string
  mtimeMs: number
  size: number
}

export interface TreeResult {
  path: string
  entries: FsTreeEntry[]
  truncated: boolean
}

export interface FileListEntry {
  path: string
  rel: string
  name: string
}

export interface ListFilesResult {
  files: FileListEntry[]
  truncated: boolean
}

export interface SearchMatch {
  line: number
  col: number
  text: string
  matchStart: number
  matchEnd: number
}

export interface SearchFileResult {
  file: string // workspace-relative path
  path: string // absolute path
  matches: SearchMatch[]
}

export interface SearchOptions {
  caseSensitive?: boolean
  wholeWord?: boolean
  regex?: boolean
}

export interface SearchResult {
  files: SearchFileResult[]
  total: number
  truncated: boolean
}

export interface ReplaceResult {
  filesChanged: number
  replacements: number
}

export interface DeleteResult {
  path: string
  deleted: boolean
}

export interface AppSettings {
  theme: string
  cursorColor?: string
  cursorGlow?: boolean
  sidebarWidth: number
  // Diff viewer layout: side-by-side ('split') or single-column GitHub-style ('unified').
  diffMode?: 'split' | 'unified'
  // Python debugger interpreter override; empty/absent = auto (.venv/bin/python, else python3).
  pythonPath?: string
  // Ruby debugger (rdbg) override; empty/absent = auto (login-shell lookup, else rdbg).
  rdbgPath?: string
  // Branch-review base ref per repository root (Source Control → Branch mode).
  reviewBase?: Record<string, string>
  // View → Toggle Blame: show git blame in the editor gutter.
  blameEnabled?: boolean
  // Local review notes per repository root (see src/renderer/lib/reviewNotes.ts).
  reviewNotes?: Record<string, ReviewNote[]>
}

// --- Python debugging (DAP via debugpy; one session per window) ---

export interface FileBreakpoints {
  path: string
  lines: number[]
}

export type DebugEvent =
  | { kind: 'started' }
  | { kind: 'stopped'; reason: string; path: string | null; line: number | null }
  | { kind: 'continued' }
  | { kind: 'output'; channel: 'stdout' | 'stderr'; text: string }
  | { kind: 'ended'; code: number | null }

export type DebugCommand = 'continue' | 'stepOver' | 'stepIn' | 'stepOut'

export interface DebugAdapterInfo {
  id: string
  label: string
  extensions: string[]
}

export interface DebugStackFrame {
  id: number
  name: string
  line: number
  column: number
  source?: { path?: string; name?: string }
}

export interface DebugScope {
  name: string
  variablesReference: number
  expensive?: boolean
}

export interface DebugVariable {
  name: string
  value: string
  type?: string
  variablesReference: number
  // Collections (arrays/hashes) split their contents behind these counts: the client must
  // request them with a paged variables() call ({ filter:'indexed'|'named', start, count }).
  // rdbg returns array elements ONLY when 'indexed' is requested; a plain request omits them.
  indexedVariables?: number
  namedVariables?: number
}

export interface DebugApi {
  // `filePath` may be null in pytest mode ('all tests' → pytest collects from the workspace
  // root). `mode` defaults to 'file' (adapter chosen by extension); 'pytest' runs the suite.
  start(
    filePath: string | null,
    breakpoints: FileBreakpoints[],
    opts?: { noDebug?: boolean; mode?: 'file' | 'pytest' },
  ): Promise<{ ok: boolean; adapter: string; binary: string }>
  setBreakpoints(filePath: string, lines: number[]): Promise<{ active: boolean }>
  command(command: DebugCommand): Promise<{ ok: boolean }>
  stop(): Promise<{ ok: boolean }>
  stackTrace(): Promise<{ stackFrames: DebugStackFrame[] }>
  scopes(frameId: number): Promise<{ scopes: DebugScope[] }>
  variables(
    variablesReference: number,
    opts?: { filter?: 'indexed' | 'named'; start?: number; count?: number },
  ): Promise<{ variables: DebugVariable[] }>
  adapters(): Promise<DebugAdapterInfo[]>
  onEvent(handler: (event: DebugEvent) => void): () => void
}

export interface GitInfo {
  isRepo: boolean
  branch: string | null
}

export interface GitChange {
  path: string
  oldPath?: string
  status: string // M | A | D | R | U — worktree state, else index state (legacy summary)
  raw?: string
  // Porcelain columns: X (index / staged) and Y (worktree / unstaged). null = unchanged
  // there. Untracked files have worktreeStatus 'U' and no indexStatus.
  indexStatus?: string | null
  worktreeStatus?: string | null
}

export interface GitStatusResult {
  files: GitChange[]
}

export interface GitCommit {
  hash: string
  short: string
  author: string
  date: string // ISO 8601 author date
  subject: string
  files: number
  added: number
  deleted: number
}

export interface GitLogResult {
  commits: GitCommit[]
  hasMore: boolean
}

export interface GitCommitFile {
  path: string
  status: string
}

export interface GitCommitFilesResult {
  files: GitCommitFile[]
}

// One file in a commit (or branch) review: status letter plus line counts from --numstat.
export interface GitReviewFile {
  path: string
  oldPath?: string
  status: string // M | A | D | R | C | T
  added: number
  deleted: number
  binary: boolean
}

export interface GitCommitDetail {
  hash: string
  short: string
  author: string
  date: string // ISO 8601 author date
  subject: string
  body: string
  files: GitReviewFile[]
  added: number
  deleted: number
}

export interface GitBranch {
  name: string
  short: string
  date: string
}

export interface GitBranchesResult {
  branches: GitBranch[]
  current: string | null
}

// Branch review: HEAD against `base` (three-dot semantics — since the merge-base).
export interface GitRangeDetail {
  base: string
  mergeBase: string
  commits: number
  files: GitReviewFile[]
  added: number
  deleted: number
}

// One run of consecutive lines attributed to the same commit by `git blame`.
export interface GitBlameRun {
  line: number   // 1-based first line of the run in the working-tree file
  count: number
  hash: string   // all zeros for uncommitted lines
  short: string
  author: string
  time: number   // author epoch seconds (0 if unknown)
  summary: string
}

// A review note pinned to a diff line. Kept in settings, never in the repo.
export interface ReviewNote {
  id: string
  ref: string
  file: string
  side: 'old' | 'new'
  line: number
  text: string
  createdAt: string
  updatedAt?: string
}

export interface GitFileDiff {
  oldText: string
  newText: string
  oldLabel: string
  newLabel: string
}

export interface GitApi {
  info(): Promise<GitInfo>
  status(): Promise<GitStatusResult>
  log(skip?: number, limit?: number): Promise<GitLogResult>
  commitFiles(hash: string): Promise<GitCommitFilesResult>
  commitDetail(hash: string): Promise<GitCommitDetail>
  branches(): Promise<GitBranchesResult>
  rangeLog(base: string, skip?: number, limit?: number): Promise<GitLogResult>
  rangeDetail(base: string): Promise<GitRangeDetail>
  fileHistory(file: string, skip?: number, limit?: number): Promise<GitLogResult>
  blame(file: string): Promise<{ runs: GitBlameRun[] }>
  // mode 'range': `hash` is the merge-base commit (old side), new side is HEAD.
  fileDiff(args: { mode: 'working' | 'staged' | 'commit' | 'range'; file: string; hash?: string }): Promise<GitFileDiff>
}

export type MenuChannel = 'menu:open-folder' | 'menu:open-file' | 'menu:new-file' | 'menu:save' | 'menu:quick-open' | 'menu:command-palette' | 'menu:format-document' | 'menu:settings' | 'menu:close-tab' | 'menu:split' | 'menu:toggle-sidebar' | 'menu:search' | 'menu:preview-side' | 'menu:open-recent' | 'menu:clear-recent' | 'menu:open-loose' | 'menu:open-launch' | 'menu:debug-start' | 'menu:debug-stop' | 'menu:debug-step-over' | 'menu:debug-step-in' | 'menu:debug-step-out' | 'menu:run-file' | 'menu:test-run-file' | 'menu:test-debug-file' | 'menu:test-run-all' | 'menu:test-debug-all' | 'menu:toggle-blame'

// Result of saving an untitled buffer via the native Save-As dialog. `loose` is true when
// the file was written outside the workspace root (subsequent saves go through the loose gate).
export interface SaveAsResult {
  path: string
  name: string
  mtimeMs: number
  size: number
  loose: boolean
}

// Payload for menu:open-loose — a file the OS asked us to open (Finder double-click),
// already read in main as a loose file.
export interface LooseOpenPayload {
  path: string
  content: string
  mtimeMs: number
  size: number
}

export type LaunchOpenRequest =
  | { kind: 'workspace'; path: string }
  | { kind: 'file'; file: LooseOpenPayload; line?: number }

export interface EditorApi {
  typstPreview(request: { id: string; sourcePath: string; content: string }): Promise<{ pages: string[]; truncated: boolean; warnings: string }>
  cancelTypstPreview(id: string): Promise<void>
  openWorkspace(dirPath?: string | null): Promise<OpenWorkspaceResult | null>
  openLooseFile(): Promise<ReadFileResult | null>
  // Cmd+clicked path in an editor. Inside the workspace → its realpath (open via readFile).
  // Outside → read by main as a loose file (no prompt).
  openLinkedPath(filePath: string): Promise<LinkedPathResult>
  currentWorkspace(): Promise<CurrentWorkspaceResult>
  readFile(filePath: string): Promise<ReadFileResult>
  writeFile(filePath: string, content: string): Promise<WriteFileResult>
  writeLooseFile(filePath: string, content: string): Promise<WriteFileResult>
  readLooseFile(filePath: string): Promise<ReadFileResult>
  saveAs(content: string, suggestedName: string): Promise<SaveAsResult | null>
  tree(dirPath?: string | null, depth?: number): Promise<TreeResult>
  createDir(dirPath: string): Promise<{ path: string }>
  listFiles(): Promise<ListFilesResult>
  search(query: string, options?: SearchOptions): Promise<SearchResult>
  replaceAll(query: string, replacement: string, options?: SearchOptions): Promise<ReplaceResult>
  deletePath(targetPath: string): Promise<DeleteResult>
  renamePath(targetPath: string, newPath: string): Promise<{ path: string }>
  revealInFinder(filePath: string): Promise<{ path: string }>
  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  recentFolders(): Promise<string[]>
  recentFiles(): Promise<string[]>
  // Open a file from the recents list (validated in main against that list); the opened
  // file arrives back through the menu:open-launch flow.
  openRecentFile(filePath: string): Promise<void>
  // Clears both recent folders AND recent files.
  clearRecentFolders(): Promise<string[]>
  onWorkspaceChanged(handler: (payload: WorkspaceChangedPayload) => void): () => void
  git: GitApi
  debug: DebugApi
  onMenu(channel: 'menu:open-loose', handler: (payload: LooseOpenPayload) => void): () => void
  onMenu(channel: 'menu:open-launch', handler: (request: LaunchOpenRequest) => void): () => void
  onMenu(channel: MenuChannel, handler: (...args: string[]) => void): () => void
}

declare global {
  interface Window {
    editorApi: EditorApi
  }
}
