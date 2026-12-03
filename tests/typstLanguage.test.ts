import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { ensureSyntaxTree, getIndentation, defaultHighlightStyle, HighlightStyle, syntaxHighlighting, highlightingFor } from '@codemirror/language'
import { highlightTree, tags } from '@lezer/highlight'
import { loadLanguageForFilename } from '../src/renderer/lib/language.ts'

test('Typst uses the active editor theme without adding fixed token colors', async () => {
  const theme = HighlightStyle.define([{ tag: tags.keyword, color: '#c586c0' }])
  const state = EditorState.create({
    doc: '#let x = 42',
    extensions: [syntaxHighlighting(theme), (await loadLanguageForFilename('paper.typ'))!],
  })
  assert.equal(highlightingFor(state, [tags.keyword]), theme.style([tags.keyword]))
})

test('loads Typst for lowercase and uppercase extensions, preserving plain text fallback', async () => {
  for (const name of ['paper.typ', '/docs/PAPER.TYP']) {
    const extensions = await loadLanguageForFilename(name)
    assert.ok(extensions)
    const state = EditorState.create({ doc: '= Heading', extensions })
    assert.equal(ensureSyntaxTree(state, state.doc.length, 1000)?.topNode.name, 'Typst')
  }
  assert.equal(await loadLanguageForFilename('paper.unknown-file-type'), null)
})

test('highlights Typst markup, code, math, and nested comments without changing text', async () => {
  const doc = '= Title\n#let x = 42\n*bold* and _emphasis_\n$ x^2 $\n/* outer /* inner */ end */\n'
  const state = EditorState.create({ doc, extensions: (await loadLanguageForFilename('paper.typ'))! })
  const tree = ensureSyntaxTree(state, doc.length, 1000)!
  const names = new Set<string>()
  tree.iterate({ enter: node => { names.add(node.name) } })
  for (const name of ['Heading', 'LetBinding', 'Strong', 'Emph', 'Equation', 'BlockComment']) {
    assert.ok(names.has(name), `${name} parsed`)
  }
  const spans: string[] = []
  highlightTree(tree, defaultHighlightStyle, (from, to) => { spans.push(doc.slice(from, to)) })
  for (const text of ['= Title', 'let', '42', 'bold', 'emphasis', '/* outer /* inner */ end */']) {
    assert.ok(spans.includes(text), `${text} receives a theme highlight`)
  }
  assert.equal(state.doc.toString(), doc)
})

test('indents content blocks and updates syntax after edits', async () => {
  let state = EditorState.create({
    doc: '#box[\nhello\n]\n', extensions: (await loadLanguageForFilename('paper.typ'))!,
  })
  ensureSyntaxTree(state, state.doc.length, 1000)
  assert.equal(getIndentation(state, state.doc.line(2).from), 2)
  assert.equal(getIndentation(state, state.doc.line(3).from), 0)
  state = state.update({ changes: { from: 0, to: state.doc.length, insert: '= New heading\n' } }).state
  assert.match(ensureSyntaxTree(state, state.doc.length, 1000)!.toString(), /Heading/)
  assert.doesNotMatch(ensureSyntaxTree(state, state.doc.length, 1000)!.toString(), /ContentBlock/)
})
