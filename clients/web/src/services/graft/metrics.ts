import { useSyncExternalStore } from 'react'

export type Transport = 'graft' | 'rest'

export interface CallRecord {
  label: string
  transport: Transport
  ms: number
  ok: boolean
  at: number
}

/** How the Graftcode transport stands, as the badge shows it. */
export type GraftMode =
  /** VITE_USE_GRAFT is not 'true': REST only, by choice */
  | 'off'
  /** wanted, package not loaded yet */
  | 'starting'
  /** wanted and serving */
  | 'graft'
  /** wanted, but the package or the gateway failed: reads are on REST */
  | 'degraded'

export interface MetricsSnapshot {
  /** newest last, at most MAX_RECORDS */
  records: readonly CallRecord[]
  /** calls since the page loaded, not capped */
  counts: { graft: number; rest: number; failed: number }
  /** rolling average ms over the last RECENT calls of each transport; null with none */
  avgMs: { graft: number | null; rest: number | null }
  lastError: string | null
  mode: GraftMode
}

const MAX_RECORDS = 200
const RECENT = 20

let records: CallRecord[] = []
const counts = { graft: 0, rest: 0, failed: 0 }
let lastError: string | null = null
let mode: GraftMode = 'off'
let snapshot: MetricsSnapshot = build()
const listeners = new Set<() => void>()

/** Calls whose time is mostly the LLM thinking, not the transport: logged, but kept out of the transport average. */
const AI_CALL = /explainFinding|shiftBrief|advise/i

function avgOf(transport: Transport): number | null {
  const last = records.filter((r) => r.transport === transport && !AI_CALL.test(r.label)).slice(-RECENT)
  if (!last.length) return null
  return last.reduce((sum, r) => sum + r.ms, 0) / last.length
}

function build(): MetricsSnapshot {
  return {
    records,
    counts: { ...counts },
    avgMs: { graft: avgOf('graft'), rest: avgOf('rest') },
    lastError,
    mode,
  }
}

function publish() {
  snapshot = build()
  listeners.forEach((l) => l())
}

export function recordCall(call: Omit<CallRecord, 'at'>) {
  records = [...records, { ...call, at: Date.now() }].slice(-MAX_RECORDS)
  counts[call.transport] += 1
  if (!call.ok) counts.failed += 1
  publish()
}

export function recordError(message: string) {
  lastError = message
  publish()
}

export function setMode(next: GraftMode) {
  if (next === mode) return
  mode = next
  publish()
}

export function getMode(): GraftMode {
  return mode
}

export function getMetrics(): MetricsSnapshot {
  return snapshot
}

export function subscribeMetrics(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useGraftMetrics(): MetricsSnapshot {
  return useSyncExternalStore(subscribeMetrics, getMetrics, getMetrics)
}
