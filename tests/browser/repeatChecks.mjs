import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'

export async function checkRepeat({ evaluate, send, delay, dir }) {
  const view = "document.querySelector('.cm-content').cmTile.root.view"
  const doc = () => evaluate(`${view}.state.doc.toString()`)
  const key = async (selector, key, extra = {}) => {
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent('keydown',
      ${JSON.stringify({ key, bubbles: true, cancelable: true, ...extra })}))`)
    await delay(100)
  }
  const open = async () => {
    await key('.cm-content', 'u', { code: 'KeyU', keyCode: 85, ctrlKey: true })
    assert.equal(await evaluate(`!!document.querySelector('[data-testid="repeat-dialog"]')`), true)
    assert.equal(await evaluate(`document.querySelector('[data-testid="repeat-count"]').value`), '100')
  }
  const fill = async (selector, value) => {
    await evaluate(`(() => { const e=document.querySelector(${JSON.stringify(selector)});
      e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true})); })()`)
    await delay(50)
  }
  const undo = () => key('.cm-content', 'z', { code: 'KeyZ', keyCode: 90, ctrlKey: true })
  const original = await doc()
  // Keep the fixture's preceding tab/document swap outside the typing history
  // group whose boundaries this Repeat regression checks.
  await delay(600)

  // Repeat is one history event, isolated from both previous and following typing.
  await evaluate(`(() => {const v=${view};v.dispatch({changes:{from:0,insert:'BEFORE'},
    selection:{anchor:6},userEvent:'input.type'});v.focus()})()`)
  await open()
  await fill('[data-testid="repeat-text"]', '-')
  const screenshot = await send('Page.captureScreenshot')
  await fs.writeFile(path.join(dir, 'repeat-dialog.png'), Buffer.from(screenshot.data, 'base64'))
  await key('[data-testid="repeat-text"]', 'Enter')
  const repeated = 'BEFORE' + '-'.repeat(100) + original
  assert.equal(await doc(), repeated)
  assert.equal(await evaluate(`!!document.querySelector('[data-testid="repeat-dialog"]')`), false)
  await evaluate(`(() => {const v=${view};v.dispatch({changes:{from:106,insert:'!'},
    selection:{anchor:107},userEvent:'input.type'})})()`)
  await undo()
  assert.equal(await doc(), repeated, 'following typing has its own undo event')
  await undo()
  assert.equal(await doc(), 'BEFORE' + original, 'one undo removes the repeated insertion')
  await undo()
  assert.equal(await doc(), original, 'previous typing retains its own undo event')

  // Selected text is prefilled and replaced by exactly the requested total count.
  await evaluate(`${view}.dispatch({selection:{anchor:0,head:3}})`)
  await open()
  assert.equal(await evaluate(`document.querySelector('[data-testid="repeat-text"]').value`), original.slice(0, 3))
  await fill('[data-testid="repeat-count"]', '3')
  await key('[data-testid="repeat-count"]', 'Enter')
  assert.equal(await doc(), original.slice(0, 3).repeat(3) + original.slice(3))
  await undo()
  assert.equal(await doc(), original)

  // Invalid counts stay in the popup without changing the document; Escape cancels.
  await evaluate(`${view}.dispatch({selection:{anchor:0}})`)
  await open()
  await fill('[data-testid="repeat-text"]', 'x')
  for (const count of ['0', '1000000000']) {
    await fill('[data-testid="repeat-count"]', count)
    await key('[data-testid="repeat-count"]', 'Enter')
    assert.equal(await evaluate(`!!document.querySelector('[data-testid="repeat-dialog"] [role="alert"]')`), true)
    assert.equal(await doc(), original)
  }
  await key('[data-testid="repeat-count"]', 'Escape')
  assert.equal(await doc(), original)
  assert.equal(await evaluate(`document.activeElement===${view}.contentDOM`), true)

  // Command-palette entry reaches the same action; Unicode survives insertion.
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{
    key:'p',code:'KeyP',metaKey:true,shiftKey:true,bubbles:true,cancelable:true}))`)
  await delay(150)
  assert.equal(await evaluate(`(() => {const item=Array.from(document.querySelectorAll('.qo-item'))
    .find(e=>e.textContent.includes('Repeat Character or Text'));if(!item)return false;item.click();return true})()`), true)
  await delay(150)
  await fill('[data-testid="repeat-text"]', '🙂')
  await fill('[data-testid="repeat-count"]', '2')
  await key('[data-testid="repeat-count"]', 'Enter')
  assert.equal(await doc(), '🙂🙂' + original)
  await undo()
  assert.equal(await doc(), original)

  // All cursors participate in the same transaction and undo together.
  await evaluate(`(() => {const v=${view},S=v.state.selection.constructor;
    v.dispatch({selection:S.create([S.cursor(0),S.cursor(3)])});v.focus()})()`)
  await open()
  await fill('[data-testid="repeat-text"]', 'x')
  await fill('[data-testid="repeat-count"]', '2')
  await key('[data-testid="repeat-count"]', 'Enter')
  assert.equal(await doc(), 'xx' + original.slice(0, 3) + 'xx' + original.slice(3))
  await undo()
  assert.equal(await doc(), original)
  console.log('PASS: Repeat shortcut, palette, selection replacement, validation, cancel, Unicode, multiple cursors, and isolated undo')
}
