import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { recordCall } from '../../services/graft/metrics'
import { graftOrRest, type Transport } from '../../services/graft/aiPoll'
import './shiftbrief.css'

interface Threat {
  finding_id: string
  severity?: string
  title?: string
  why?: string
}
interface Decision {
  action_id: string
  title?: string
  recommendation?: string
  why?: string
}
interface Brief {
  headline?: string
  summary?: string
  top_threats?: Threat[]
  decisions_waiting?: Decision[]
  next_steps?: string[]
  caveats?: string[]
  generated_by?: string
  provider?: string
  model?: string
  latency_ms?: number
  generated_at?: string
  counts?: Record<string, number>
  total_findings?: number
  pending_decisions?: number
  __error?: boolean
  detail?: string
}

const HOURS = 12

/** AI shift handover: Overview.shift_brief over Graftcode (Python -> Gemini). The AI advises; people decide. */
export default function ShiftBrief() {
  const [brief, setBrief] = useState<Brief | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [transport, setTransport] = useState<Transport>('graft')

  const load = useCallback(async (refresh: boolean) => {
    setBusy(true)
    setError(null)
    const start = performance.now()
    let ok = false
    let via: Transport = 'graft'
    try {
      const out = await graftOrRest(
        (ops, first) => ops.Overview.shiftBrief(HOURS, first && refresh ? 1 : 0),
        (first) => ({ path: '/nightshift/shift-brief', params: { hours: HOURS, refresh: first && refresh ? 1 : 0 } }),
        true,
      )
      via = out.transport
      setTransport(out.transport)
      const parsed = JSON.parse(out.raw) as Brief
      if (parsed.__error) throw new Error(String(parsed.detail ?? 'The handover could not be written'))
      ok = true
      setBrief(parsed)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      recordCall({ label: 'overview.shiftBrief', transport: via, ms: performance.now() - start, ok })
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    void load(false)
  }, [load])

  const engine = brief?.generated_by === 'llm' ? `${brief.provider} · ${brief.model}` : brief ? 'rule-based' : ''
  const crit = brief?.counts?.critical ?? 0
  const high = brief?.counts?.high ?? 0

  return (
    <section className="sb" aria-labelledby="sb-title" aria-busy={busy}>
      <header className="sb-head">
        <div>
          <p className="sb-eyebrow">
            <span className="sb-dot" aria-hidden="true" />
            AI shift handover · last {HOURS} h
          </p>
          <h2 id="sb-title" className="sb-headline">
            {brief?.headline ?? (busy ? 'Nightshift is writing the handover…' : error ? 'Handover unavailable' : '')}
          </h2>
        </div>
        <button type="button" className="sb-refresh" onClick={() => void load(true)} disabled={busy}>
          {busy ? 'Writing…' : 'Rewrite'}
        </button>
      </header>

      {error && <p className="sb-error" role="alert">{error}</p>}
      {busy && !brief && (
        <div className="sb-skel" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      )}

      {brief && (
        <>
          <p className="sb-summary">{brief.summary}</p>
          <dl className="sb-stats">
            <div>
              <dt>Findings</dt>
              <dd>{brief.total_findings ?? '–'}</dd>
            </div>
            <div className="is-crit">
              <dt>Critical</dt>
              <dd>{crit}</dd>
            </div>
            <div className="is-high">
              <dt>High</dt>
              <dd>{high}</dd>
            </div>
            <div className="is-human">
              <dt>Need sign-off</dt>
              <dd>{brief.pending_decisions ?? 0}</dd>
            </div>
          </dl>

          <div className="sb-grid">
            <div className="sb-col">
              <h3>Top threats</h3>
              <ol className="sb-threats">
                {(brief.top_threats ?? []).map((t) => (
                  <li key={t.finding_id}>
                    <span className={`sb-sev sev-${t.severity ?? 'info'}`}>{t.severity ?? 'info'}</span>
                    <div>
                      <Link to={`/overview?alert=${encodeURIComponent(t.finding_id)}`} className="sb-link">
                        {t.title || t.finding_id}
                      </Link>
                      {t.why && <p>{t.why}</p>}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="sb-col">
              <h3>Waiting on you</h3>
              {(brief.decisions_waiting ?? []).length === 0 ? (
                <p className="sb-quiet">Nothing needs a sign-off.</p>
              ) : (
                <ul className="sb-decisions">
                  {(brief.decisions_waiting ?? []).map((d) => (
                    <li key={d.action_id}>
                      <strong>{d.title}</strong>
                      <span className={`sb-rec rec-${d.recommendation ?? 'investigate'}`}>AI suggests {d.recommendation ?? 'investigate'}</span>
                      {d.why && <p>{d.why}</p>}
                    </li>
                  ))}
                </ul>
              )}
              {!!brief.next_steps?.length && (
                <>
                  <h3>Next steps</h3>
                  <ul className="sb-steps">
                    {brief.next_steps.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>

          <footer className="sb-foot">
            <span>
              {engine}
              {brief.latency_ms !== undefined ? ` · ${(brief.latency_ms / 1000).toFixed(1)} s` : ''} · Overview.shiftBrief over {transport === 'graft' ? 'Graftcode' : 'REST (Graftcode unreachable from this browser)'}
            </span>
            <span>The AI advises. Every containment still needs a person.</span>
          </footer>
          {!!brief.caveats?.length && <p className="sb-caveat">{brief.caveats.join(' ')}</p>}
        </>
      )}
    </section>
  )
}
