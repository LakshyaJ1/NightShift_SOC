import { useState } from 'react'
import { recordCall } from '../../services/graft/metrics'
import { graftOrRest, type Transport } from '../../services/graft/aiPoll'
import './shiftbrief.css'

interface Advice {
  recommendation?: 'approve' | 'reject' | 'investigate'
  confidence?: number
  rationale?: string
  blast_radius?: string
  reversible?: string
  checks?: string[]
  generated_by?: string
  model?: string
  latency_ms?: number
  __error?: boolean
  detail?: string
}

/** AI second opinion on one pending action: Approvals.advise over Graftcode. Advice only; the person decides. */
export default function AiSecondOpinion({ actionId }: { actionId: string }) {
  const [advice, setAdvice] = useState<Advice | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const ask = async () => {
    setBusy(true)
    setError(null)
    const start = performance.now()
    let ok = false
    let via: Transport = 'graft'
    try {
      const out = await graftOrRest(
        (ops) => ops.Approvals.advise(actionId),
        () => ({ path: `/nightshift/advise/${encodeURIComponent(actionId)}` }),
        true,
      )
      via = out.transport
      const parsed = JSON.parse(out.raw) as Advice
      if (parsed.__error) throw new Error(String(parsed.detail ?? 'No second opinion available'))
      ok = true
      setAdvice(parsed)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      recordCall({ label: 'approvals.advise', transport: via, ms: performance.now() - start, ok })
      setBusy(false)
    }
  }

  if (!advice) {
    return (
      <div className="so">
        <button type="button" className="so-ask" onClick={() => void ask()} disabled={busy}>
          {busy ? 'Asking the AI…' : 'AI second opinion'}
        </button>
        {error && <span className="so-error">{error}</span>}
      </div>
    )
  }

  const rec = advice.recommendation ?? 'investigate'
  return (
    <div className="so so-open" aria-live="polite">
      <p className="so-top">
        <span className={`sb-rec rec-${rec}`}>AI suggests {rec}</span>
        {advice.confidence !== undefined && <span className="so-meta">confidence {Math.round(advice.confidence * 100)}%</span>}
        {advice.reversible && <span className="so-meta">reversible: {advice.reversible}</span>}
      </p>
      {advice.rationale && <p className="so-text">{advice.rationale}</p>}
      {advice.blast_radius && (
        <p className="so-text">
          <span className="so-label">Blast radius</span> {advice.blast_radius}
        </p>
      )}
      {!!advice.checks?.length && (
        <ul className="so-checks">
          {advice.checks.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
      )}
      <p className="so-meta">
        {advice.generated_by === 'llm' ? advice.model : 'rule-based'}
        {advice.latency_ms !== undefined ? ` · ${(advice.latency_ms / 1000).toFixed(1)} s` : ''} · the decision is yours
      </p>
    </div>
  )
}
