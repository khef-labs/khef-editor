import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
const { compileTypst } = createRequire(import.meta.url)('../electron/typst.cjs')

test('local Typst preview preserves source, imports, diagnostics, cancellation, and confinement', { skip: process.platform !== 'darwin' }, async t => {
  const dir = await fs.mkdtemp(path.resolve('shadow/typst-integration-'))
  const root = path.join(dir, 'project')
  await fs.mkdir(path.join(root, 'sub'), { recursive: true })
  const sourcePath = path.join(root, 'sub', 'main.typ')
  await fs.writeFile(sourcePath, '= Saved version')
  await fs.writeFile(path.join(root, 'part.typ'), '= Imported content')
  const compile = content => compileTypst({ root, sourcePath, content })
  const snapshots = async () => (await fs.readdir(path.dirname(sourcePath))).filter(n => n.startsWith('.khef-preview-'))
  await t.test('renders current unsaved text with parent-relative imports and multiple PNG pages', async () => {
    const result = await compile('#include "../part.typ"\n#pagebreak()\n= Unsaved page')
    assert.equal(result.pages.length, 2)
    assert.equal(result.truncated, false)
    assert.match(result.pages[0], /^data:image\/png;base64,iVBOR/)
    assert.notEqual(result.pages[0], result.pages[1])
    assert.equal(await fs.readFile(sourcePath, 'utf8'), '= Saved version')
    assert.deepEqual(await snapshots(), [])
  })
  await t.test('reports source errors using the real filename and cleans snapshots', async () => {
    await assert.rejects(compile('= Title\n#let x = '), e => e.message.includes('main.typ:2:') && !e.message.includes('.khef-preview-'))
    assert.deepEqual(await snapshots(), [])
  })
  await t.test('bounds page output and rejects oversized source', async () => {
    const result = await compile('#set page(width: 2cm, height: 2cm, margin: 2pt)\n#for i in range(51) [#i #pagebreak(weak: true)]')
    assert.equal(result.pages.length, 50)
    assert.equal(result.truncated, true)
    await assert.rejects(compile('x'.repeat(2 * 1024 * 1024 + 1)), /2 MB/)
    assert.deepEqual(await snapshots(), [])
  })
  await t.test('rejects traversal and outside-project symlink reads', async () => {
    const secret = path.join(dir, 'private.txt')
    await fs.writeFile(secret, 'PRIVATE-PREVIEW-FIXTURE')
    await fs.symlink(secret, path.join(root, 'escape.txt'))
    await assert.rejects(compile('#read("../../private.txt")'), /escape|denied|outside|sandbox/i)
    await assert.rejects(compile('#read("../escape.txt")'), /denied|permission|access/i)
    assert.deepEqual(await snapshots(), [])
  })
  await t.test('cancels a running compiler and cleans snapshots', async () => {
    const controller = new AbortController()
    const pending = compileTypst({ root, sourcePath, content: '#for i in range(1000000000) [#i ]', signal: controller.signal })
    setTimeout(() => controller.abort(), 200)
    await assert.rejects(pending, /cancelled/)
    assert.deepEqual(await snapshots(), [])
  })
})
