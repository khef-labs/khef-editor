import { useEffect, useState } from 'preact/hooks'

interface Props { sourcePath: string; content: string }

export function TypstPreview({ sourcePath, content }: Props) {
  const [pages, setPages] = useState<string[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [warnings, setWarnings] = useState('')
  const [truncated, setTruncated] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    setPages([])
    setError('')
    setWarnings('')
  }, [sourcePath])

  // Saved imports/images can change independently of the current editor buffer.
  useEffect(() => window.editorApi.onWorkspaceChanged(() => setRevision(n => n + 1)), [])

  useEffect(() => {
    const id = crypto.randomUUID()
    let active = true
    let started = false
    setBusy(true)
    const timer = setTimeout(() => {
      started = true
      void window.editorApi.typstPreview({ id, sourcePath, content }).then(result => {
        if (!active) return
        setPages(result.pages)
        setTruncated(result.truncated)
        setWarnings(result.warnings)
        setError('')
      }).catch(e => {
        if (active) setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(e))
      }).finally(() => { if (active) setBusy(false) })
    }, 500)
    return () => {
      active = false
      clearTimeout(timer)
      if (started) void window.editorApi.cancelTypstPreview(id).catch(() => {})
    }
  }, [sourcePath, content, revision])

  return <div class="preview-pane typst-preview" data-testid="typst-preview">
    <div class="typst-preview-toolbar">
      <span role="status">{busy ? 'Compiling Typst…' : error ? 'Compilation failed' : `${pages.length} page${pages.length === 1 ? '' : 's'}`}</span>
      <button type="button" onClick={() => setRevision(n => n + 1)}>Retry</button>
    </div>
    {error && <div class="typst-preview-message" role="alert">
      <pre class="preview-error">{error}</pre>
      {pages.length > 0 && <p>Showing the last successful preview.</p>}
    </div>}
    {warnings && !error && <pre class="typst-preview-message">{warnings}</pre>}
    {truncated && <p class="typst-preview-message">Showing the first 50 pages.</p>}
    <div class="typst-preview-pages">{pages.map((src, index) =>
      <figure key={index}><img src={src} alt={`Typst page ${index + 1}`} /><figcaption>Page {index + 1}</figcaption></figure>,
    )}</div>
  </div>
}
