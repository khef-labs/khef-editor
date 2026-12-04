'use strict'

// Tiny JSON settings store in the app's userData dir (Electron's standard per-app
// location). Self-contained — no khef dependency. Foundation for theme, and later
// recent-folders / window-state.

const { app, ipcMain } = require('electron')
const fsp = require('node:fs/promises')
const path = require('node:path')

const DEFAULTS = {
  theme: 'dark-plus',
  cursorColor: '#38d9ff',
  cursorGlow: true,
  sidebarWidth: 300,
  diffMode: 'split', // diff viewer layout: 'split' (side-by-side) or 'unified' (GitHub-style)
  recentFolders: [], // most-recent-first list of opened workspace roots
  recentFiles: [], // most-recent-first list of files opened as editor tabs
  pythonPath: '', // debugger interpreter override; empty = auto (.venv/bin/python, else python3)
  rdbgPath: '', // ruby debugger (rdbg) override; empty = auto (login-shell lookup, else rdbg)
  reviewBase: {}, // branch-review base ref per repository root
  blameEnabled: false, // View → Toggle Blame
  reviewNotes: {}, // local review notes per repository root (see src/renderer/lib/reviewNotes.ts)
}

const MAX_RECENT = 12

let cache = null
let filePath = null

function settingsPath() {
  if (!filePath) filePath = path.join(app.getPath('userData'), 'settings.json')
  return filePath
}

async function load() {
  if (cache) return cache
  try {
    const raw = await fsp.readFile(settingsPath(), 'utf8')
    const parsed = JSON.parse(raw)
    cache = { ...DEFAULTS, ...(parsed && typeof parsed === 'object' ? parsed : {}) }
    if (typeof cache.cursorColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(cache.cursorColor)) cache.cursorColor = DEFAULTS.cursorColor
    if (typeof cache.cursorGlow !== 'boolean') cache.cursorGlow = DEFAULTS.cursorGlow
  } catch {
    cache = { ...DEFAULTS }
  }
  return cache
}

async function save(patch) {
  const current = await load()
  cache = { ...current, ...patch }
  await fsp.mkdir(path.dirname(settingsPath()), { recursive: true })
  await fsp.writeFile(settingsPath(), JSON.stringify(cache, null, 2), 'utf8')
  return cache
}

async function getRecentFolders() {
  const s = await load()
  const list = Array.isArray(s.recentFolders) ? s.recentFolders : []
  return list.filter((p) => typeof p === 'string')
}

// Record a folder as most-recently-opened. Dedupes, moves to front, caps the list.
async function addRecentFolder(dir) {
  if (typeof dir !== 'string' || !dir) return getRecentFolders()
  const list = await getRecentFolders()
  const next = [dir, ...list.filter((p) => p !== dir)].slice(0, MAX_RECENT)
  await save({ recentFolders: next })
  return next
}

async function getRecentFiles() {
  const s = await load()
  const list = Array.isArray(s.recentFiles) ? s.recentFiles : []
  return list.filter((p) => typeof p === 'string')
}

// Record a file as most-recently-opened. Dedupes, moves to front, caps the list, and
// notifies so the Open Recent menu rebuilds.
async function addRecentFile(filePath) {
  if (typeof filePath !== 'string' || !filePath) return getRecentFiles()
  const list = await getRecentFiles()
  const next = [filePath, ...list.filter((p) => p !== filePath)].slice(0, MAX_RECENT)
  await save({ recentFiles: next })
  if (onRecentChange) onRecentChange()
  return next
}

let onRecentChange = null
function setRecentChangeHandler(fn) { onRecentChange = fn }

function registerSettingsIpc() {
  ipcMain.handle('settings:get', async () => load())
  ipcMain.handle('settings:set', async (_event, patch) => {
    if (!patch || typeof patch !== 'object') throw new Error('patch must be an object')
    // Only allow known keys to be written.
    const allowed = {}
    for (const k of Object.keys(DEFAULTS)) {
      if (k in patch) allowed[k] = patch[k]
    }
    if ('cursorColor' in allowed && (typeof allowed.cursorColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(allowed.cursorColor))) throw new Error('Cursor color must be a six-digit hex color')
    if ('cursorGlow' in allowed && typeof allowed.cursorGlow !== 'boolean') throw new Error('Cursor glow must be true or false')
    return save(allowed)
  })
  ipcMain.handle('recent:get', async () => getRecentFolders())
  ipcMain.handle('recent:getFiles', async () => getRecentFiles())
  // Clears BOTH recents lists (folders and files), matching VS Code's single
  // "Clear Recently Opened" action.
  ipcMain.handle('recent:clear', async () => {
    await save({ recentFolders: [], recentFiles: [] })
    if (onRecentChange) onRecentChange()
    return []
  })
}

module.exports = { registerSettingsIpc, DEFAULTS, getRecentFolders, addRecentFolder, getRecentFiles, addRecentFile, setRecentChangeHandler, loadSettings: load }
