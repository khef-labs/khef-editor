'use strict'

const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { randomUUID } = require('node:crypto')
const { spawn } = require('node:child_process')

const MAX_SOURCE = 2 * 1024 * 1024
const MAX_OUTPUT = 24 * 1024 * 1024
const MAX_PAGES = 50

async function findTypst() {
  const dirs = ['/opt/homebrew/bin', '/usr/local/bin', ...(process.env.PATH || '').split(path.delimiter)]
  for (const dir of new Set(dirs.filter(dir => path.isAbsolute(dir)))) {
    const file = path.join(dir, 'typst')
    try { await fs.access(file, constants.X_OK); return await fs.realpath(file) } catch {}
  }
  throw new Error('Typst compiler not found. Install it with brew install typst, then click Retry.')
}

// Typst's --root rejects ../ traversal but follows symlinks. Use the macOS
// sandbox as well so an imported workspace symlink cannot read private files.
function sandboxProfile(root, output, executable) {
  const home = os.homedir()
  const packages = [path.join(home, 'Library/Caches/typst'), path.join(home, 'Library/Application Support/typst')]
  const readable = [root, output, '/System', '/usr', '/dev', '/private/preboot', '/private/var/db/dyld', '/opt/homebrew/lib', '/Library/Apple', '/Library/Fonts', path.join(home, 'Library/Fonts'), ...packages]
  const exclusions = readable.map(p => `(require-not (subpath ${JSON.stringify(p)}))`).join(' ')
  return `(version 1) (allow default)
    (deny file-read-data (require-all (vnode-type REGULAR-FILE) ${exclusions}
      (require-not (literal ${JSON.stringify(executable)}))
      (require-not (literal "/dev/urandom")) (require-not (literal "/dev/null"))))`
}

function runCompiler(executable, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/sandbox-exec', ['-p', sandboxProfile(options.root, options.output, executable), executable, ...args], {
      cwd: options.cwd, stdio: ['ignore', 'ignore', 'pipe'], signal: options.signal,
      env: { PATH: '/usr/bin:/bin', HOME: os.homedir(), TMPDIR: options.output, LANG: 'en_US.UTF-8', NO_COLOR: '1' },
    })
    let stderr = ''
    let spawnError = null
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, 20000)
    child.stderr.on('data', chunk => { if (stderr.length < 65536) stderr += chunk.toString().slice(0, 65536 - stderr.length) })
    child.on('error', error => { spawnError = error })
    child.on('close', (code, exitSignal) => {
      clearTimeout(timer)
      if (options.signal?.aborted) return reject(new Error('Preview cancelled'))
      if (spawnError) return reject(spawnError)
      if (timedOut) return reject(new Error('Typst preview timed out after 20 seconds.'))
      if (code !== 0) return reject(new Error(stderr.trim() || `Typst compilation failed (${exitSignal || code}).`))
      resolve(stderr.trim())
    })
  })
}

async function compileTypst({ sourcePath, root, content, signal }) {
  if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_SOURCE) throw new Error('Typst source exceeds the 2 MB preview limit.')
  if (process.platform !== 'darwin') throw new Error('Typst preview currently requires macOS.')
  const executable = await findTypst()
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'khef-typst-'))
  // A sibling input keeps relative imports correct without overwriting the file
  // on disk. The main process owns this unique, short-lived snapshot.
  const input = path.join(path.dirname(sourcePath), `.khef-preview-${randomUUID()}.typ`)
  let inputCreated = false
  try {
    if (signal?.aborted) throw new Error('Preview cancelled')
    await fs.writeFile(input, content, { flag: 'wx' })
    inputCreated = true
    const warnings = await runCompiler(executable, [
      'compile', '--root', root, '--format', 'png', '--ppi', '96', '--pages', `1-${MAX_PAGES + 1}`,
      '--diagnostic-format', 'short', '--jobs', '2', input, path.join(output, 'page-{p}.png'),
    ], { root, output, cwd: path.dirname(sourcePath), signal })
    const files = (await fs.readdir(output)).filter(f => /^page-\d+\.png$/.test(f))
      .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
    let bytes = 0
    const pages = []
    for (const file of files.slice(0, MAX_PAGES)) {
      const filePath = path.join(output, file)
      bytes += (await fs.stat(filePath)).size
      if (bytes > MAX_OUTPUT) throw new Error('Typst preview exceeds the 24 MB image limit.')
      pages.push(`data:image/png;base64,${(await fs.readFile(filePath)).toString('base64')}`)
    }
    if (!pages.length) throw new Error('Typst produced no preview pages.')
    return { pages, truncated: files.length > MAX_PAGES, warnings: warnings.replaceAll(input, sourcePath) }
  } catch (error) {
    throw new Error(String(error.message || error).replaceAll(input, sourcePath).replaceAll(path.basename(input), path.basename(sourcePath)))
  } finally {
    if (inputCreated) await fs.rm(input, { force: true })
    await fs.rm(output, { force: true, recursive: true })
  }
}

module.exports = { compileTypst, findTypst }
