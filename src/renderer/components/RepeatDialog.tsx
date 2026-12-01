import { useEffect, useId, useRef, useState } from 'preact/hooks'

interface RepeatDialogProps {
  text: string
  x: number
  y: number
  onRepeat: (text: string, count: string) => void
  onClose: () => void
}

export function RepeatDialog({ text: initialText, x, y, onRepeat, onClose }: RepeatDialogProps) {
  const [text, setText] = useState(initialText)
  const [count, setCount] = useState('100')
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const panelRef = useRef<HTMLFormElement>(null)
  const titleId = useId()

  useEffect(() => {
    const panel = panelRef.current
    if (panel) {
      const rect = panel.getBoundingClientRect()
      panel.style.left = `${Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))}px`
      panel.style.top = `${Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))}px`
    }
    inputRef.current?.focus({ preventScroll: true })
    inputRef.current?.select()
  }, [])

  const submit = () => {
    try { onRepeat(text, count) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  return <div class="repeat-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
    onKeyDown={(e) => {
      e.stopPropagation()
      if (e.key === 'Escape') { e.preventDefault(); onClose() }
      else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit() }
      else if (e.key === 'Tab') {
        const fields = panelRef.current?.querySelectorAll<HTMLElement>('textarea, input, button')
        const first = fields?.[0], last = fields?.[fields.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
      }
    }}>
    <form ref={panelRef} class="repeat-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}
      data-testid="repeat-dialog" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <h3 id={titleId}>Repeat</h3>
      <label>Character or text
        <textarea ref={inputRef} value={text} rows={2} spellcheck={false} data-testid="repeat-text"
          onInput={(e) => { setText(e.currentTarget.value); setError('') }} />
      </label>
      <label>Count
        <input type="number" min="1" step="1" value={count} data-testid="repeat-count"
          onInput={(e) => { setCount(e.currentTarget.value); setError('') }} />
      </label>
      {error && <div class="repeat-error" role="alert">{error}</div>}
      <div class="repeat-actions">
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="submit" class="repeat-submit">Repeat</button>
      </div>
    </form>
  </div>
}
