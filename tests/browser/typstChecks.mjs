import assert from 'node:assert/strict'

export async function checkTypst({ evaluate, send, delay, clickFile }) {
  await clickFile('sample.typ')
  const view = "document.querySelector('.cm-content').cmTile.root.view"
  let highlighted = false
  for (let attempt = 0; attempt < 100; attempt++) {
    highlighted = await evaluate(`Array.from(document.querySelectorAll('.cm-line span')).some(e=>e.textContent==='let')`)
    if (highlighted) break
    await delay(50)
  }
  assert.ok(highlighted, 'lazy Typst chunk loads and renders highlighted code')
  const original = await evaluate(`${view}.state.doc.toString()`)
  await evaluate(`(() => {const v=${view};v.dispatch({selection:{anchor:v.state.doc.line(4).to}});v.focus()})()`)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter' })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' })
  await delay(100)
  assert.equal(await evaluate(`${view}.state.doc.line(5).text`), '  ', 'Enter indents Typst content block')
  await clickFile('short.md')
  await clickFile('sample.typ', original.split('\n').length + 1)
  assert.equal(await evaluate(`${view}.state.doc.toString()`), original.replace('#box[\n', '#box[\n  \n'), 'tab switch preserves unsaved Typst text')
  console.log('PASS: Typst lazy highlighting, Enter indentation, and tab switching')
}
