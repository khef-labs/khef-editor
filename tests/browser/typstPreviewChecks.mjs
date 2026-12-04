import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'

export async function checkTypstPreview({ evaluate, send, delay, clickFile, dir, files }) {
  await clickFile('sample.typ')
  const source = path.join(files, 'sample.typ')
  const original = await fs.readFile(source, 'utf8')
  const outside = path.join(dir, 'outside.typ')
  await fs.writeFile(outside, '= Outside workspace')
  const denied = await evaluate(`window.editorApi.typstPreview({id:crypto.randomUUID(),sourcePath:${JSON.stringify(outside)},content:'= Forbidden'}).then(()=>false,()=>true)`)
  assert.equal(denied, true, 'IPC rejects a file not authorized for this window')
  await evaluate(`document.querySelector('[data-testid="tab-sample.typ"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:300,clientY:70}))`)
  await delay(100)
  assert.equal(await evaluate(`(() => {const e=Array.from(document.querySelectorAll('.context-menu-item')).find(e=>e.textContent==='Open Preview to the Side');if(!e)return false;e.click();return true})()`), true)
  assert.equal(await evaluate(`document.querySelectorAll('.editor-group').length`), 2, 'preview opens beside source')
  const waitReady = async () => {
    for (let i = 0; i < 150; i++) {
      if (await evaluate(`(() => {const p=document.querySelector('.typst-preview');return p && !p.querySelector('[role="alert"]') && /page/.test(p.querySelector('[role="status"]').textContent) && Array.from(p.querySelectorAll('img')).some(i=>i.complete&&i.naturalWidth>0)})()`)) return
      await delay(100)
    }
    throw new Error('Typst preview did not render: ' + await evaluate(`document.querySelector('.typst-preview')?.textContent`))
  }
  const image = () => evaluate(`document.querySelector('.typst-preview img')?.src`)
  const setText = async text => {
    await evaluate(`(() => {const v=document.querySelector('.cm-content').cmTile.root.view;v.dispatch({selection:{anchor:0,head:v.state.doc.length}});v.focus()})()`)
    await send('Input.insertText', { text })
    await delay(650)
  }
  await waitReady()
  const first = await image()
  await fs.writeFile(path.join(files, 'preview-part.typ'), 'Imported value A')
  await setText('#include "preview-part.typ"\n= Unsaved live preview')
  await waitReady()
  assert.notEqual(await image(), first, 'preview updates from unsaved source edits')
  const imported = await image()
  await fs.writeFile(path.join(files, 'preview-part.typ'), 'Imported value B')
  for (let i = 0; i < 100 && await image() === imported; i++) await delay(100)
  await waitReady()
  assert.notEqual(await image(), imported, 'saved import changes trigger compilation')
  const lastGood = await image()
  await setText('#let broken = ')
  for (let i = 0; i < 100; i++) {
    if (await evaluate(`!!document.querySelector('.typst-preview [role="alert"]')`)) break
    await delay(100)
  }
  assert.match(await evaluate(`document.querySelector('.typst-preview [role="alert"]')?.textContent`), /sample\.typ:1:/)
  assert.equal(await image(), lastGood, 'compile errors retain last successful render')
  await setText('#for i in range(1000000000) [#i ]')
  await setText('= Final current buffer')
  await waitReady()
  assert.notEqual(await image(), lastGood, 'superseded compiler cannot overwrite the newest render')
  assert.equal(await fs.readFile(source, 'utf8'), original, 'preview never saves editor content')
  await delay(800)
  assert.match(await evaluate(`document.querySelector('.typst-preview [role="status"]').textContent`), /^1 page$/)
  const shot = await send('Page.captureScreenshot')
  await fs.writeFile(path.join(dir, 'typst-preview.png'), Buffer.from(shot.data, 'base64'))
  await clickFile('short.md')
  await evaluate(`Array.from(document.querySelectorAll('button[title="Open Preview"]')).find(b=>!b.disabled).click()`)
  await delay(150)
  assert.equal(await evaluate(`document.querySelector('.preview-content h1')?.textContent`), 'Short document', 'Markdown preview still renders')
  console.log('PASS: Typst split preview, unsaved edits, saved imports, diagnostics, cancellation, and IPC confinement')
}
