import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Icon } from '../../shared/icons'
import { restClient } from '../../services/api'
import { graftHost, graftWanted, loadGraft } from '../../services/graft/graftClient'
import { graftOrRest } from '../../services/graft/aiPoll'
import { recordCall, useGraftMetrics, type GraftMode, type Transport } from '../../services/graft/metrics'
import './mesh.css'

const MCP_URL = 'http://localhost:8092/mcp'
const MCP_TOOLS = 10
const SERVICE_COUNT = 5
const RACE_CALLS = 20
const RACE_LIMIT = 25
const CLAUDE_CONFIG = JSON.stringify(
  { mcpServers: { nightshift: { command: 'npx', args: ['-y', 'mcp-remote', MCP_URL] } } },
  null,
  2,
)

const now = () => performance.now()
const fmt = (v: number) => (v < 10 ? v.toFixed(1) : String(Math.round(v)))
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

interface Hop {
  name: string
  language: string
  role: string
  transport: string
  endpoint: string
  status: string
}

interface RaceSide {
  total: number
  avg: number
  failed: number
}

interface RaceResult {
  graft: RaceSide
  rest: RaceSide
}

const isGraftHop = (transport: string) => /graftcode/i.test(transport)

/** Live topology from Mesh.topology() over Graftcode, polled every 5 s. One poll feeds the hero, the diagram and the table. */
interface Topology {
  rows: Hop[] | null
  error: string | null
}

function useTopology(): Topology {
  const [rows, setRows] = useState<Hop[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    const read = async () => {
      try {
        const { raw } = await graftOrRest((ops) => ops.Mesh.topology(), () => ({ path: '/nightshift/topology' }))
        const parsed = JSON.parse(raw) as Hop[] | { __error: true; detail: string }
        if (!Array.isArray(parsed)) throw new Error(parsed.detail)
        if (live) {
          // The gateway probes from inside WSL and cannot see the Windows-only dev server; this page IS the console.
          setRows(parsed.map((r) => (/web console/i.test(r.name) ? { ...r, status: 'up' } : r)))
          setError(null)
        }
      } catch (e) {
        if (live) setError(`Topology unavailable (${graftWanted() ? graftHost() : 'REST'}): ${errText(e)}`)
      }
    }
    void read()
    const id = setInterval(() => {
      if (document.visibilityState !== 'hidden') void read()
    }, 5_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [])

  return { rows, error }
}

/** Service mesh: who answers, which transport each hop uses, and what the calls cost. */
export default function MeshScreen() {
  const topo = useTopology()
  return (
    <div className="mesh">
      <Hero topo={topo} />
      <AiAnalyst />
      <div className="mesh-pair">
        <div className="mesh-stack">
          <Race />
          <ThreatIntel />
        </div>
        <AiSurface />
      </div>
      <Services topo={topo} />
      <CallLog />
    </div>
  )
}

function CardHead({ id, title, caption, aside }: { id: string; title: string; caption: ReactNode; aside?: ReactNode }) {
  return (
    <header className="mesh-head">
      <div className="mesh-head-text">
        <h2 id={id}>{title}</h2>
        <p className="mesh-caption">{caption}</p>
      </div>
      {aside && <div className="mesh-head-aside">{aside}</div>}
    </header>
  )
}

function TransportTag({ kind, children }: { kind: Transport | 'other'; children?: ReactNode }) {
  return (
    <span className={`mesh-tag${kind === 'graft' ? ' is-graft' : ''}`}>
      {children ?? (kind === 'graft' ? 'Graftcode' : 'REST')}
    </span>
  )
}

const MODE_VIEW: Record<GraftMode, { label: string; tone: string }> = {
  graft: { label: 'Graftcode live', tone: 'good' },
  starting: { label: 'Starting up', tone: 'idle' },
  degraded: { label: 'REST fallback', tone: 'warn' },
  off: { label: 'REST only', tone: 'idle' },
}

/** Hero: what this screen proves, live numbers from this session, and how a call travels. */
function Hero({ topo }: { topo: Topology }) {
  const { counts, avgMs, mode, lastError } = useGraftMetrics()
  const up = topo.rows ? topo.rows.filter((r) => r.status === 'up').length : null
  const view = MODE_VIEW[mode]
  const allUp = up === SERVICE_COUNT
  return (
    <section className="mesh-hero" aria-labelledby="mesh-title">
      <div className="mesh-hero-top">
        <div className="mesh-hero-copy">
          <h1 id="mesh-title">Three languages, two gateways, zero hand-written APIs.</h1>
          <p>
            TypeScript, Python and Node.js call each other's methods through Graftcode gateways: no routes, no DTOs, no
            client code. The blue hops below are those calls. The grey hop is plain REST to the Nightshift core, our system of record.
            Gold marks the one place a person has to act.
          </p>
        </div>
      </div>

      <dl className="mesh-kpis" aria-label="Live session numbers">
        <div className="mesh-kpi">
          <dt>Graftcode calls</dt>
          <dd className="mesh-kpi-v">{counts.graft}</dd>
          <dd className="mesh-kpi-s">
            this session · REST {counts.rest}
            {counts.failed ? ` · ${counts.failed} failed` : ''}
          </dd>
        </div>
        <div className="mesh-kpi">
          <dt>Graftcode average</dt>
          <dd className="mesh-kpi-v">
            {avgMs.graft === null ? '-' : fmt(avgMs.graft)}
            <span className="mesh-kpi-u">ms</span>
          </dd>
          <dd className="mesh-kpi-s">
            {avgMs.rest === null ? 'last 20 calls · no REST yet' : `last 20 calls · REST ${fmt(avgMs.rest)} ms`}
          </dd>
        </div>
        <div className="mesh-kpi">
          <dt>Services up</dt>
          <dd className="mesh-kpi-v">
            <span className={up === null ? '' : allUp ? 'is-good' : 'is-warn'}>{up === null ? '-' : up}</span>
            <span className="mesh-kpi-u">/ {SERVICE_COUNT}</span>
          </dd>
          <dd className="mesh-kpi-s">{topo.error ? 'topology unreachable' : 'live probe, every 5 s'}</dd>
        </div>
        <div className="mesh-kpi">
          <dt>MCP tools for AI</dt>
          <dd className="mesh-kpi-v">{MCP_TOOLS}</dd>
          <dd className="mesh-kpi-s">read and propose, no approve</dd>
        </div>
        <div className="mesh-kpi">
          <dt>Transport</dt>
          <dd className="mesh-kpi-v is-text">
            <span className={`mesh-dot is-${view.tone}`} aria-hidden="true" />
            {view.label}
          </dd>
          <dd className="mesh-kpi-s" title={lastError ?? undefined}>
            {mode === 'degraded' && lastError ? lastError.slice(0, 44) : mode === 'off' ? 'VITE_USE_GRAFT is off' : graftHost()}
          </dd>
        </div>
      </dl>

      <TopologyDiagram topo={topo} />
    </section>
  )
}

type NodeState = 'up' | 'down' | 'warn' | 'unknown' | 'external'

const P = {
  browserGg1: 'M190 62 H285',
  watcherGg1: 'M190 200 C 240 200, 240 98, 285 98',
  agentGg2: 'M190 330 H285',
  gg1Py: 'M525 62 C 590 62, 575 150, 640 150',
  gg2Py: 'M525 330 C 590 330, 575 250, 640 250',
  pyVigil: 'M810 200 H930',
  rest: 'M95 32 V14 Q95 6 103 6 H1017 Q1025 6 1025 14 V145',
  propose: 'M405 284 V232',
  approve: 'M405 168 V120',
}

/** How a call travels: nodes take their colour from the live topology; a packet runs the edge when a call is recorded. */
function TopologyDiagram({ topo }: { topo: Topology }) {
  const { counts, records } = useGraftMetrics()
  const total = counts.graft + counts.rest
  const seen = useRef(total)
  const busyUntil = useRef(0)
  const [packet, setPacket] = useState<{ n: number; kind: Transport } | null>(null)

  useEffect(() => {
    if (total === seen.current) return
    seen.current = total
    const last = records[records.length - 1]
    const t = now()
    if (!last || t < busyUntil.current) return // one packet at a time, so a 20-call race stays readable
    busyUntil.current = t + 1500
    setPacket({ n: total, kind: last.transport })
  }, [total, records])

  const find = (re: RegExp) => topo.rows?.find((r) => re.test(r.name))
  const stateOf = (row?: Hop): NodeState => (!row ? 'unknown' : row.status === 'up' ? 'up' : 'down')
  const gg1 = stateOf(find(/gg #1|graft_ops/i))
  const gg2 = stateOf(find(/gg #2|graft_ai/i))
  const py: NodeState = gg1 === 'unknown' && gg2 === 'unknown' ? 'unknown' : gg1 === 'up' && gg2 === 'up' ? 'up' : gg1 === 'down' && gg2 === 'down' ? 'down' : 'warn'
  const stateLabel: Record<NodeState, string> = { up: 'up', down: 'down', warn: 'partly up', unknown: 'checking', external: 'external client' }
  const last = records[records.length - 1]
  const ping = (key: string, x: number, y: number, w: number, h: number, delay: number) =>
    packet?.kind === 'graft' ? (
      <rect key={`${key}${packet.n}`} className="mesh-ping" x={x - 3} y={y - 3} width={w + 6} height={h + 6} rx={13} style={{ animationDelay: `${delay}ms` }} />
    ) : null

  const node = (id: string, x: number, y: number, w: number, h: number, title: string, lines: ReactNode[], state: NodeState, cls = '') => (
    <g className={`mesh-node is-${state} ${cls}`} key={id}>
      <title>{`${title}: ${stateLabel[state]}`}</title>
      <rect x={x} y={y} width={w} height={h} rx={10} />
      <circle className="mesh-node-dot" cx={x + w - 16} cy={y + 16} r={4.5} />
      <text className="mesh-node-title" x={x + 14} y={y + 24}>{title}</text>
      {lines.map((l, i) => (
        <text className="mesh-node-line" key={i} x={x + 14} y={y + 44 + i * 17}>{l}</text>
      ))}
    </g>
  )

  return (
    <figure className="mesh-diagram">
      <div className="mesh-legend" aria-hidden="true">
        <span><i className="mesh-key is-graft" />Graftcode: a typed method call</span>
        <span><i className="mesh-key is-rest" />REST: a plain HTTP request</span>
        <span><i className="mesh-key is-gate" />A person must sign off</span>
      </div>
      <div className="mesh-diagram-scroll">
        <svg className="mesh-svg" viewBox="0 -26 1120 410" role="img" aria-labelledby="mesh-diagram-t mesh-diagram-d">
          <title id="mesh-diagram-t">How a call travels through the Nightshift mesh</title>
          <desc id="mesh-diagram-d">
            The browser console and the Node.js watcher call Graftcode gateway 1 on port 8090, which reads and approves. Claude
            or another AI agent calls gateway 2 on port 8092, which reads and proposes only. A human sign-off gate sits between
            the AI surface and the approve surface. Both gateways front the Python services, which read and write the Nightshift core over
            REST. The console can also fall back to REST directly.
          </desc>
          <defs>
            <marker id="mesh-ah-graft" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1.5 L9 5 L1 8.5 z" className="mesh-ah is-graft" /></marker>
            <marker id="mesh-ah-rest" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1.5 L9 5 L1 8.5 z" className="mesh-ah is-rest" /></marker>
            <marker id="mesh-ah-gate" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1.5 L9 5 L1 8.5 z" className="mesh-ah is-gate" /></marker>
          </defs>

          {/* edges first, so nodes sit on top */}
          <path className="mesh-edge is-rest is-dash" d={P.rest} markerEnd="url(#mesh-ah-rest)" />
          <text className="mesh-edge-label is-rest" x={560} y={-8} textAnchor="middle">REST · the console falls back straight to the core API when Graftcode is off or degraded</text>

          {([P.browserGg1, P.watcherGg1, P.agentGg2, P.gg1Py, P.gg2Py] as const).map((d) => (
            <g key={d}>
              <path className="mesh-edge is-graft" d={d} markerEnd="url(#mesh-ah-graft)" />
              <path className="mesh-flow" d={d} />
            </g>
          ))}
          <path className="mesh-edge is-rest" d={P.pyVigil} markerEnd="url(#mesh-ah-rest)" />
          <path className="mesh-edge is-gate is-dash" d={P.propose} markerEnd="url(#mesh-ah-gate)" />
          <path className="mesh-edge is-gate is-dash" d={P.approve} markerEnd="url(#mesh-ah-gate)" />

          <text className="mesh-edge-label is-graft" x={238} y={52} textAnchor="middle">Graftcode</text>
          <text className="mesh-edge-label is-graft" x={246} y={200} textAnchor="middle">Graftcode</text>
          <text className="mesh-edge-label is-graft" x={238} y={320} textAnchor="middle">Graftcode</text>
          <text className="mesh-edge-label is-rest" x={870} y={190} textAnchor="middle">REST</text>
          <text className="mesh-edge-label is-gate" x={417} y={262}>propose</text>
          <text className="mesh-edge-label is-gate" x={417} y={146}>approve</text>

          {/* clients */}
          {node('browser', 0, 24, 190, 76, 'Browser console', ['TypeScript · React', 'reads, then approves'], 'up')}
          {node('watcher', 0, 162, 190, 76, 'Node.js watcher', ['Node.js · autonomous', 'triage, around the clock'], stateOf(find(/watcher/i)))}
          {node('agent', 0, 292, 190, 76, 'Claude / AI agent', ['MCP client', `${MCP_TOOLS} tools, never approves`], 'external')}

          {/* gateways */}
          {node('gg1', 285, 24, 240, 92, 'Graftcode Gateway #1', [<tspan key="a" className="mesh-port">:8090</tspan>, 'UI surface: read + approve'], gg1)}
          {node('gg2', 285, 284, 240, 92, 'Graftcode Gateway #2', [<tspan key="a" className="mesh-port">:8092</tspan>, 'AI surface: read + propose only'], gg2)}

          {/* human sign-off gate */}
          <g className="mesh-gate">
            <title>Human sign-off: the AI surface has no approve method</title>
            <rect x={285} y={172} width={240} height={56} rx={28} />
            <g className="mesh-gate-lock" transform="translate(308 190) scale(0.8)"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 018 0v3" /></g>
            <text className="mesh-gate-title" x={336} y={196}>Human sign-off</text>
            <text className="mesh-gate-line" x={336} y={213}>AI proposes, a person approves</text>
          </g>

          {/* python + vigil */}
          {node('py', 640, 120, 170, 160, 'Python services', ['graft_ops · graft_ai', 'Findings · Approvals', 'Intel · Mesh', 'typed methods, no routes'], py)}
          {node('vigil', 930, 145, 190, 110, 'Nightshift core + Postgres', ['Python · FastAPI', 'system of record'], stateOf(find(/core api|vigil/i)))}

          {/* the packet: browser to gateway #1, on to the Python services (Graftcode) or along the REST edge */}
          {packet && ping('p1', 285, 24, 240, 92, 520)}
          {packet && ping('p2', 640, 120, 170, 160, 1050)}
          {packet?.kind === 'graft' && (
            <>
              <circle key={`a${packet.n}`} className="mesh-packet" cx={0} cy={0} r={4.5} style={{ offsetPath: `path("${P.browserGg1}")`, animationDuration: '520ms' } as CSSProperties} />
              <circle key={`b${packet.n}`} className="mesh-packet" cx={0} cy={0} r={4.5} style={{ offsetPath: `path("${P.gg1Py}")`, animationDuration: '520ms', animationDelay: '540ms' } as CSSProperties} />
            </>
          )}
          {packet?.kind === 'rest' && (
            <circle key={`r${packet.n}`} className="mesh-packet is-rest" cx={0} cy={0} r={4.5} style={{ offsetPath: `path("${P.rest}")`, animationDuration: '1100ms' } as CSSProperties} />
          )}
        </svg>
      </div>
      <figcaption className="mesh-diagram-cap">
        <span className="mesh-latest">
          <span className="mesh-sub">Latest call</span>
          {last ? (
            <>
              <span className="mesh-mono">{last.label}</span>
              <TransportTag kind={last.transport} />
              <span className="mesh-mono">{fmt(last.ms)} ms</span>
              <span className={`mesh-status ${last.ok ? 'is-up' : 'is-down'}`}>
                <span className="mesh-dot" aria-hidden="true" />
                {last.ok ? 'ok' : 'failed'}
              </span>
            </>
          ) : (
            <span className="mesh-sub">none yet. Use the console and a packet runs the first edge.</span>
          )}
        </span>
        <span className="mesh-sub mesh-diagram-hint">
          The AI surface has no approve method. A proposal waits until a person approves it on gateway #1.
        </span>
      </figcaption>
    </figure>
  )
}

function Race() {
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<RaceResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(async () => {
    setRunning(true)
    setError(null)
    setResult(null)
    try {
      const ops = await loadGraft(true)
      if (!ops) {
        setError(`The Graftcode package is not loaded, so there is nothing to compare. Host: ${graftHost()}.`)
        return
      }
      const viaGraft = () => ops.Findings.listFindings('', '', '', RACE_LIMIT, 0).then((raw) => JSON.parse(raw) as unknown)
      const viaRest = () => restClient.get('/findings', { params: { limit: RACE_LIMIT } }).then((r) => r.data as unknown)

      const time = async (label: string, transport: 'graft' | 'rest', call: () => Promise<unknown>): Promise<RaceSide> => {
        await call().catch(() => undefined) // one untimed warm-up: connection set-up is not the query
        let total = 0
        let failed = 0
        for (let i = 0; i < RACE_CALLS; i++) {
          const start = now()
          let ok = true
          try {
            const body = await call()
            if ((body as { __error?: boolean } | null)?.__error) ok = false
          } catch {
            ok = false
          }
          const ms = now() - start
          total += ms
          if (!ok) failed += 1
          recordCall({ label, transport, ms, ok })
        }
        return { total, avg: total / RACE_CALLS, failed }
      }

      const graft = await time('race.findings', 'graft', viaGraft)
      const rest = await time('race.findings', 'rest', viaRest)
      setResult({ graft, rest })
    } catch (e) {
      setError(errText(e))
    } finally {
      setRunning(false)
    }
  }, [])

  const max = result ? Math.max(result.graft.total, result.rest.total, 1) : 1
  const ratio = result ? result.rest.avg / Math.max(result.graft.avg, 0.001) : 1
  const verdict = !result
    ? null
    : result.graft.failed || result.rest.failed
      ? `Some calls failed (Graftcode ${result.graft.failed}, REST ${result.rest.failed}), so the timings are not a fair comparison.`
      : ratio >= 1
        ? `In this run Graftcode averaged ${fmt(result.graft.avg)} ms and REST ${fmt(result.rest.avg)} ms: ${ratio.toFixed(2)}x as fast.`
        : `In this run Graftcode averaged ${fmt(result.graft.avg)} ms and REST ${fmt(result.rest.avg)} ms: ${(1 / ratio).toFixed(2)}x slower.`

  return (
    <section className="mesh-card" aria-labelledby="mesh-race">
      <CardHead
        id="mesh-race"
        title="Transport race"
        caption={`The same findings query (${RACE_LIMIT} rows) sent ${RACE_CALLS} times over each transport, after one untimed warm-up. The Graftcode path includes the gateway's own call to the backend, so this is the console's real cost per read, not a protocol benchmark.`}
      />
      <button type="button" className="btn primary mesh-run" disabled={running} onClick={() => void run()}>
        <Icon name="play" size={13} /> {running ? 'Running...' : `Run the same query ${RACE_CALLS}x over both`}
      </button>
      {error && <p className="mesh-error" role="alert">{error}</p>}
      {result ? (
        <div className="mesh-race" role="group" aria-label="Race result">
          {(
            [
              ['Graftcode (WebSocket)', result.graft, 'is-graft', 'graft'],
              ['REST (HTTP)', result.rest, 'is-rest', 'rest'],
            ] as const
          ).map(([name, side, cls, kind]) => (
            <div className="mesh-race-row" key={name}>
              <div className="mesh-race-name"><TransportTag kind={kind}>{name}</TransportTag></div>
              <div className="mesh-bar" aria-hidden="true">
                <span className={`mesh-bar-fill ${cls}`} style={{ width: `${(side.total / max) * 100}%` }} />
              </div>
              <div className="mesh-race-nums">
                <b>{fmt(side.avg)} ms</b> per call · {fmt(side.total)} ms total{side.failed ? ` · ${side.failed} failed` : ''}
              </div>
            </div>
          ))}
          <p className="mesh-verdict">{verdict}</p>
        </div>
      ) : (
        <p className="mesh-empty">{running ? 'Timing both transports, one call at a time...' : 'Two bars appear here when the run finishes: the same work, timed over each transport.'}</p>
      )}
    </section>
  )
}

function Services({ topo }: { topo: Topology }) {
  const { rows, error } = topo
  return (
    <section className="mesh-card" aria-labelledby="mesh-services">
      <CardHead
        id="mesh-services"
        title="Services"
        caption="Who is answering right now, in which language, and over which transport. Probed live from inside the gateway through Graftcode (Mesh.topology)."
        aside={<span className="mesh-sub">Refreshes every 5 s</span>}
      />
      {error && <p className="mesh-error" role="alert">{error}</p>}
      {rows && (
        <div className="mesh-scroll">
          <table className="mesh-table">
            <thead>
              <tr>
                <th scope="col">Service</th>
                <th scope="col">Language</th>
                <th scope="col">Role</th>
                <th scope="col">Transport</th>
                <th scope="col">Endpoint</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name}>
                  <th scope="row">{r.name}</th>
                  <td>{r.language}</td>
                  <td>{r.role}</td>
                  <td>
                    <TransportTag kind={isGraftHop(r.transport) ? 'graft' : 'other'}>{r.transport}</TransportTag>
                  </td>
                  <td className="mesh-mono">{r.endpoint}</td>
                  <td>
                    <span className={`mesh-status ${r.status === 'up' ? 'is-up' : 'is-down'}`}>
                      <span className="mesh-dot" aria-hidden="true" />
                      {r.status === 'up' ? 'Up' : 'Down'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows && (
        <p className="mesh-foot">
          Hops tagged Graftcode are typed method calls over a WebSocket: this console and the Node.js Watcher call the
          Python UI surface, and AI clients call the Python AI surface as MCP tools. No hand-written client, DTO or route
          sits on those hops. Hops tagged REST or HTTP are plain requests: the Nightshift core stays the system of record, and the Python
          surfaces read and write it over its REST API.
        </p>
      )}
    </section>
  )
}

function CallLog() {
  const { records, counts } = useGraftMetrics()
  const last = records.slice(-20).reverse()
  return (
    <section className="mesh-card" aria-labelledby="mesh-log">
      <CardHead
        id="mesh-log"
        title="Live call log"
        caption="Every call this console makes, newest first, with the transport that carried it."
        aside={
          <span className="mesh-sub">
            Last 20 · Graftcode {counts.graft} · REST {counts.rest}
          </span>
        }
      />
      {last.length === 0 ? (
        <p className="mesh-empty">No calls yet. Reads and approvals made in the console show here as they happen.</p>
      ) : (
        <div className="mesh-scroll">
          <table className="mesh-table is-dense">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Call</th>
                <th scope="col">Transport</th>
                <th scope="col" className="mesh-num">ms</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {last.map((r, i) => (
                <tr key={`${r.at}-${i}`} className={i === 0 ? 'is-new' : undefined}>
                  <td className="mesh-mono">{new Date(r.at).toLocaleTimeString([], { hour12: false })}</td>
                  <td className="mesh-mono">{r.label}</td>
                  <td>
                    <TransportTag kind={r.transport} />
                  </td>
                  <td className="mesh-num mesh-mono">{fmt(r.ms)}</td>
                  <td>
                    <span className={`mesh-status ${r.ok ? 'is-up' : 'is-down'}`}>
                      <span className="mesh-dot" aria-hidden="true" />
                      {r.ok ? 'ok' : 'failed'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function AiSurface() {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CLAUDE_CONFIG)
    } catch {
      const area = document.createElement('textarea')
      area.value = CLAUDE_CONFIG
      document.body.appendChild(area)
      area.select()
      document.execCommand('copy')
      area.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1_800)
  }
  return (
    <section className="mesh-card" aria-labelledby="mesh-ai">
      <CardHead
        id="mesh-ai"
        title="AI surface"
        caption={`Any MCP client, such as Claude Desktop, can use the same Graftcode methods as ${MCP_TOOLS} tools. This gateway exposes reads and proposals only: there is no approve tool to call.`}
        aside={<TransportTag kind="graft">MCP</TransportTag>}
      />
      <p className="mesh-note">
        MCP endpoint <code className="mesh-endpoint">{MCP_URL}</code>. Add this to the Claude Desktop config:
      </p>
      <div className="mesh-codebox">
        <pre className="mesh-code" tabIndex={0} aria-label="Claude Desktop config">{CLAUDE_CONFIG}</pre>
        <button type="button" className="btn mesh-copy" onClick={() => void copy()}>
          <Icon name="copy" size={13} /> {copied ? 'Copied' : 'Copy config'}
        </button>
      </div>
      <p className="mesh-human">
        <span className="mesh-human-mark" aria-hidden="true" />
        AI can only propose containment. Approval stays with a human.
      </p>
    </section>
  )
}

interface ProposedAction {
  action_type: string
  target: string
  why?: string
}

interface Explanation {
  summary?: string
  attack_story?: string[]
  risk?: string
  recommended_actions?: ProposedAction[]
  confidence?: number
  caveats?: string[]
  generated_by?: string
  provider?: string
  model?: string
  risk_score?: number
  latency_ms?: number
}

const sevOf = (risk?: string) => {
  const r = (risk ?? '').toLowerCase()
  return /crit/.test(r) ? 'crit' : /high/.test(r) ? 'high' : /med|moder/.test(r) ? 'med' : /low/.test(r) ? 'low' : 'none'
}

/** AI analyst: explains a finding through the Python ops service (Graftcode) and lets a person turn a
 *  recommendation into a PENDING approval. Nothing is carried out until someone approves it on Home. */
function AiAnalyst() {
  const [findingId, setFindingId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Explanation | null>(null)
  const [proposed, setProposed] = useState<Record<string, string>>({})

  // Prefill with the newest critical finding so the demo starts with something real.
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const ops = await loadGraft(true)
        if (!ops) return
        const list = JSON.parse(await ops.Findings.listFindingsView('critical', '', '', 'include', 5, 0)) as {
          findings?: { finding_id: string; timestamp?: string }[]
        }
        const newest = [...(list.findings ?? [])].sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))[0]
        if (live && newest && !findingId) setFindingId(newest.finding_id)
      } catch {
        /* prefill is a convenience only */
      }
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const explain = async () => {
    const id = findingId.trim()
    if (!id) return
    setBusy(true)
    setError(null)
    setResult(null)
    setProposed({})
    const start = now()
    let ok = false
    let via: Transport = 'graft'
    try {
      const res = await graftOrRest(
        (ops) => ops.Intel.explainFinding(id),
        () => ({ path: `/nightshift/explain/${encodeURIComponent(id)}` }),
        true,
      )
      via = res.transport
      const parsed = JSON.parse(res.raw) as Explanation & { __error?: boolean; detail?: string }
      if (parsed.__error) throw new Error(String(parsed.detail ?? 'The service could not explain this finding'))
      ok = true
      setResult(parsed)
    } catch (e) {
      setError(errText(e))
    } finally {
      recordCall({ label: 'intel.explainFinding', transport: via, ms: now() - start, ok })
      setBusy(false)
    }
  }

  const propose = async (a: ProposedAction) => {
    const key = `${a.action_type}:${a.target}`
    setProposed((p) => ({ ...p, [key]: 'Proposing...' }))
    const start = now()
    let ok = false
    let via: Transport = 'graft'
    try {
      const why = a.why || 'Recommended by the AI analyst'
      const out = await graftOrRest(
        (ops) => ops.Approvals.proposeContainment(a.action_type, a.target, why, '', findingId.trim(), 'nightshift-ai'),
        () => ({
          path: '/nightshift/propose',
          method: 'post',
          params: { action_type: a.action_type, target: a.target, reason: why, finding_id: findingId.trim(), agent_key: 'nightshift-ai' },
        }),
      )
      via = out.transport
      const res = JSON.parse(out.raw) as { __error?: boolean; detail?: string; status?: string }
      if (res.__error) throw new Error(String(res.detail))
      ok = true
      setProposed((p) => ({ ...p, [key]: `Pending: waiting for a person to approve on Home` }))
    } catch (e) {
      setProposed((p) => ({ ...p, [key]: `Could not propose: ${errText(e)}` }))
    } finally {
      recordCall({ label: 'approvals.proposeContainment', transport: via, ms: now() - start, ok })
    }
  }

  const engine =
    result?.generated_by === 'llm' ? `${result.provider} · ${result.model}` : result ? 'rule-based (no AI key configured)' : ''
  const sev = sevOf(result?.risk)
  const score = typeof result?.risk_score === 'number' ? Math.max(0, Math.min(100, result.risk_score)) : null

  return (
    <section className="mesh-card is-feature" aria-labelledby="mesh-ai-analyst">
      <CardHead
        id="mesh-ai-analyst"
        title="AI analyst"
        caption="Pick a real finding and the analyst explains it in plain English: what happened, how bad it is, and what to contain. It can only recommend. Nothing runs until a person approves."
        aside={<TransportTag kind="graft">Intel.explainFinding</TransportTag>}
      />
      <form
        className="mesh-form"
        onSubmit={(e) => {
          e.preventDefault()
          void explain()
        }}
      >
        <label htmlFor="mesh-finding" className="mesh-label">Finding</label>
        <input
          id="mesh-finding"
          className="mesh-input"
          value={findingId}
          onChange={(e) => setFindingId(e.target.value)}
          placeholder="f-20261205-..."
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className="btn primary" disabled={busy || !findingId.trim()}>
          {busy ? 'Explaining...' : 'Explain'}
        </button>
      </form>
      {error && <p className="mesh-error" role="alert">{error}</p>}
      {busy && <p className="mesh-empty" role="status">Asking the analyst over Graftcode. The model call usually takes a few seconds.</p>}
      {!result && !busy && !error && (
        <p className="mesh-empty">
          The newest critical finding is prefilled. Press Explain to see the summary, the attack story step by step, a risk
          score, and containment actions you can propose for sign-off.
        </p>
      )}
      {result && (
        <div className="mesh-intel" aria-live="polite">
          <div className="mesh-intel-main">
            <p className="mesh-summary">{result.summary}</p>
            {!!result.attack_story?.length && (
              <>
                <h3 className="mesh-h3">Attack story</h3>
                <ol className="mesh-story">
                  {result.attack_story.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              </>
            )}
            {!!result.caveats?.length && <p className="mesh-sub mesh-caveats">{result.caveats.join(' ')}</p>}
          </div>
          <aside className="mesh-intel-side" aria-label="Risk and recommended actions">
            <div className="mesh-risk">
              <span className={`mesh-sev is-${sev}`}>{result.risk ?? 'unknown'}</span>
              {score !== null && (
                <span className="mesh-score">
                  <b>{score}</b>
                  <span>/ 100</span>
                </span>
              )}
              {score !== null && (
                <span className="mesh-meter" aria-hidden="true">
                  <span className={`mesh-meter-fill is-${sev}`} style={{ width: `${score}%` }} />
                </span>
              )}
            </div>
            <p className="mesh-engine mesh-mono">
              <Icon name="sparkle" size={12} />
              {engine}{result.latency_ms !== undefined ? ` · ${result.latency_ms} ms` : ''}
            </p>
            {!!result.recommended_actions?.length && (
              <>
                <h3 className="mesh-h3 is-gold">Recommended containment</h3>
                <ul className="mesh-actions">
                  {result.recommended_actions.map((a) => {
                    const key = `${a.action_type}:${a.target}`
                    return (
                      <li key={key}>
                        <div className="mesh-action-text">
                          <span className="mesh-action-what mesh-mono">{a.action_type.replace(/_/g, ' ')} {a.target}</span>
                          {a.why && <span className="mesh-sub">{a.why}</span>}
                        </div>
                        {proposed[key] ? (
                          <span className="mesh-needs-human">{proposed[key]}</span>
                        ) : (
                          <button type="button" className="btn mesh-propose" onClick={() => void propose(a)}>
                            Propose
                          </button>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
          </aside>
        </div>
      )}
      <p className="mesh-human">
        <span className="mesh-human-mark" aria-hidden="true" />
        Propose creates a pending approval. Only a person can approve it, on Home.
      </p>
    </section>
  )
}

function ThreatIntel() {
  const [indicator, setIndicator] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Record<string, unknown> | null>(null)

  const lookup = async () => {
    const value = indicator.trim()
    if (!value) return
    setBusy(true)
    setError(null)
    setResult(null)
    const start = now()
    let ok = false
    let via: Transport = 'graft'
    try {
      const out = await graftOrRest((ops) => ops.Intel.enrichIndicator(value), () => ({ path: '/nightshift/enrich', params: { indicator: value } }))
      via = out.transport
      const parsed = JSON.parse(out.raw) as Record<string, unknown>
      if (parsed.__error) throw new Error(String(parsed.detail ?? 'The service refused the indicator'))
      ok = true
      setResult(parsed)
    } catch (e) {
      setError(errText(e))
    } finally {
      recordCall({ label: 'intel.enrich', transport: via, ms: now() - start, ok })
      setBusy(false)
    }
  }

  const score = result ? (result.reputation_score ?? result.risk_score ?? result.score) : undefined
  const reasons = Array.isArray(result?.reasons) ? (result?.reasons as unknown[]).map(String) : []
  const source = result ? String(result.source ?? 'unknown') : ''
  const shown = new Set(['reputation_score', 'risk_score', 'score', 'reasons', 'source'])
  const rest = result ? Object.entries(result).filter(([k]) => !shown.has(k)) : []
  const scoreNum = Number(score)
  const scoreSev = !Number.isFinite(scoreNum) ? 'none' : scoreNum >= 80 ? 'crit' : scoreNum >= 40 ? 'med' : 'low'

  return (
    <section className="mesh-card" aria-labelledby="mesh-intel">
      <CardHead
        id="mesh-intel"
        title="Threat intel"
        caption="Look up an IP, domain or hash. The Python service checks the shared Nightshift intel dataset, the same data the Node.js Watcher triages with, and answers over Graftcode."
        aside={<TransportTag kind="graft">Intel.enrichIndicator</TransportTag>}
      />
      <form
        className="mesh-form"
        onSubmit={(e) => {
          e.preventDefault()
          void lookup()
        }}
      >
        <label htmlFor="mesh-indicator" className="mesh-label">Indicator (IP, domain or hash)</label>
        <input
          id="mesh-indicator"
          className="mesh-input"
          value={indicator}
          onChange={(e) => setIndicator(e.target.value)}
          placeholder="203.0.113.7"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className="btn primary" disabled={busy || !indicator.trim()}>
          {busy ? 'Looking up...' : 'Enrich'}
        </button>
      </form>
      {error && <p className="mesh-error" role="alert">{error}</p>}
      {!result && !error && <p className="mesh-empty">Try an address from a finding. The score, the reasons and the answering service show here.</p>}
      {result && (
        <div className="mesh-lookup" aria-live="polite">
          <dl className="mesh-kv">
            <dt>Risk score</dt>
            <dd>
              <span className={`mesh-sev is-${scoreSev}`}>{score === undefined ? 'not given' : String(score)}</span>
            </dd>
            <dt>Source</dt>
            <dd>
              <TransportTag kind={source === 'graftcode-node' || source === 'nightshift-intel' ? 'graft' : 'other'}>{source}</TransportTag>
              {source === 'local-fallback' && <span className="mesh-sub"> the Node intel service did not answer</span>}
            </dd>
            <dt>Reasons</dt>
            <dd>{reasons.length ? reasons.join('; ') : 'none given'}</dd>
            {rest.map(([k, v]) => (
              <div className="mesh-kv-row" key={k}>
                <dt>{k.replace(/_/g, ' ')}</dt>
                <dd className="mesh-mono">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  )
}
