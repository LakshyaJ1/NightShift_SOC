import { useGraftMetrics, type GraftMode } from '../services/graft/metrics'
import './transport.css'

const LABEL: Record<GraftMode, string> = {
  off: 'REST',
  starting: 'Graftcode',
  graft: 'Graftcode',
  degraded: 'REST fallback',
}

const ms = (value: number | null) => (value === null ? 'n/a' : `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`)

/** Header chip: which transport is carrying the console's reads right now. Opens the Mesh screen. */
export default function TransportBadge({ onOpen }: { onOpen: () => void }) {
  const { mode, counts, avgMs, lastError } = useGraftMetrics()
  const recent = mode === 'degraded' || mode === 'off' ? avgMs.rest : avgMs.graft
  const title = [
    `Transport: ${LABEL[mode]}`,
    `Graftcode: ${counts.graft} calls, REST: ${counts.rest} calls`,
    `Average of the last calls: Graftcode ${ms(avgMs.graft)}, REST ${ms(avgMs.rest)}`,
    lastError ? `Last error: ${lastError}` : 'No transport error',
    'Open the service mesh',
  ].join('\n')

  return (
    <button
      type="button"
      className={`vg-transport is-${mode}`}
      title={title}
      aria-label={`Transport ${LABEL[mode]}${recent !== null ? `, average ${ms(recent)}` : ''}. Open the service mesh.`}
      onClick={onOpen}
    >
      <span className="vg-transport-mark" aria-hidden="true">
        <span className="vg-transport-dot" />
      </span>
      <span className="vg-transport-text">{LABEL[mode]}</span>
      {recent !== null && <span className="vg-transport-ms">{ms(recent)}</span>}
    </button>
  )
}
