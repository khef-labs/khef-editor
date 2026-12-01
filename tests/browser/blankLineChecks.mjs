import assert from 'node:assert/strict'

export async function checkBlankLines({ evaluate, send, delay, clickFile, check }) {
  await clickFile('paragraphs.md')
  const view = "document.querySelector('.cm-content').cmTile.root.view"
  const original = await evaluate(`${view}.state.doc.toString()`)
  assert.equal(await evaluate(`${view}.state.doc.lines`), 26)
  const key = async (key, code, modifiers = 0) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers })
    await delay(40)
  }
  const assertDocument = async label => {
    assert.equal(await evaluate(`${view}.state.doc.toString()`), original, `${label}: text/newlines preserved`)
    const result = await check(label)
    assert.deepEqual(result.issues, [], `${label}: DOM and document positions agree`)
  }

  // Exercise empty-line tile creation/removal through actual renderer key events.
  for (let i = 0; i < 30; i++) {
    await evaluate(`(() => {const v=${view};v.dispatch({selection:{anchor:v.state.doc.line(2).from}});v.focus()})()`)
    if (i % 2) await send('Input.insertText', { text: 'x' })
    else await key('Enter', 'Enter')
    await key('Backspace', 'Backspace')
    await evaluate(`(() => {const v=${view},pos=v.state.doc.line(2).from;
      v.dispatch({changes:{from:pos,to:pos,insert:''}})})()`)
    if (i % 5 === 0) {
      await send('Emulation.setDeviceMetricsOverride', {
        width: i % 10 ? 1280 : 760, height: 700, deviceScaleFactor: i % 10 ? 2 : 1, mobile: false,
      })
    }
    await delay(80)
    await assertDocument(`blank-line edit ${i}`)
  }

  // Test all arrows, selection, and mouse input rather than coordinate queries alone.
  await evaluate(`(() => {const v=${view};v.dispatch({selection:{anchor:3}});v.scrollDOM.scrollTop=0;v.focus()})()`)
  await delay(100)
  await key('ArrowRight', 'ArrowRight')
  assert.equal(await evaluate(`${view}.state.selection.main.head`), 4)
  await key('ArrowLeft', 'ArrowLeft')
  assert.equal(await evaluate(`${view}.state.selection.main.head`), 3)
  await key('ArrowDown', 'ArrowDown')
  assert.ok(await evaluate(`${view}.state.selection.main.head>3`))
  await key('ArrowUp', 'ArrowUp')
  assert.equal(await evaluate(`${view}.state.selection.main.head`), 3)
  await key('ArrowRight', 'ArrowRight', 8)
  assert.equal(await evaluate(`${view}.state.selection.main.empty`), false)
  const point = async pos => evaluate(`(() => {const c=${view}.coordsAtPos(${pos});return {x:c.left+1,y:(c.top+c.bottom)/2}})()`)
  const start = await point(10)
  const end = await point(25)
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...start, button: 'left', clickCount: 1 })
  await delay(100)
  assert.equal(await evaluate(`${view}.state.selection.main.head`), 10, 'mouse click moves cursor')
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...end, button: 'left', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', clickCount: 1 })
  await delay(100)
  assert.equal(await evaluate(`${view}.state.selection.main.empty`), false, 'mouse drag selects text')
  await assertDocument('after keyboard and mouse selection')
  console.log('PASS: blank-line edit cycles, rendered line heights/text, all arrows, keyboard selection, and mouse selection')
}
