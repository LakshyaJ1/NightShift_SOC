import { useEffect, useState } from 'react'
import { loadGraft } from '../../services/graft/graftClient'
import '../home/shiftbrief.css'

interface AiStatus {
  configured: boolean
  provider: string
  model: string
  endpoint_host?: string
  features?: { name: string; method: string; where: string }[]
  fallback?: string
}

/** Which model powers Nightshift's AI features, read live from the Python service over Graftcode. */
export default function NightshiftAiCard() {
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const ops = await loadGraft(true)
        if (!ops) throw new Error('Graftcode is not connected')
        const parsed = JSON.parse(await ops.Mesh.aiStatus()) as AiStatus
        if (live) setStatus(parsed)
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      live = false
    }
  }, [])

  return (
    <section className="sb" aria-labelledby="nsai-title" style={{ marginBottom: 18 }}>
      <header className="sb-head">
        <div>
          <p className="sb-eyebrow">
            <span className="sb-dot" aria-hidden="true" />
            Nightshift AI · Mesh.aiStatus over Graftcode
          </p>
          <h2 id="nsai-title" className="sb-headline">
            {status
              ? status.configured
                ? `${status.provider} · ${status.model}`
                : 'Rule-based (no AI key configured)'
              : error
                ? 'AI status unavailable'
                : 'Reading the AI status…'}
          </h2>
        </div>
      </header>
      {error && <p className="sb-error">{error}</p>}
      {status && (
        <>
          <p className="sb-summary">
            Nightshift's AI runs inside its Python services and is called over Graftcode by the console, the Node.js
            Watcher and Claude (MCP). It advises and proposes; a person approves every action.
            {status.endpoint_host ? ` Endpoint: ${status.endpoint_host}.` : ''}
          </p>
          <ul className="sb-decisions sb-features">
            {(status.features ?? []).map((f) => (
              <li key={f.method}>
                <strong>{f.name}</strong>
                <span className="sb-rec">{f.method}</span>
                <p>{f.where}</p>
              </li>
            ))}
          </ul>
          {status.fallback && <p className="sb-caveat">Fallback: {status.fallback}.</p>}
        </>
      )}
    </section>
  )
}
