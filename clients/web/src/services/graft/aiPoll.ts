import { loadGraft, markGraftFailed } from './graftClient'
import type { OpsApi } from './ops'
import { restClient } from '../api'

/**
 * The Python AI methods (explain, shift brief, second opinion) run the LLM off the gateway's call path:
 * the first call starts the job and answers {"status": "pending"} at once, so other reads never queue
 * behind a 4 s model call. This asks again until the answer is ready.
 */
const isPending = (raw: string) => /"status":\s*"pending"/.test(raw.slice(0, 80))

export async function pollAi(call: (first: boolean) => Promise<string>, intervalMs = 1200, maxMs = 60_000): Promise<string> {
  const start = Date.now()
  let raw = await call(true)
  while (isPending(raw) && Date.now() - start < maxMs) {
    await new Promise((r) => setTimeout(r, intervalMs))
    raw = await call(false)
  }
  if (isPending(raw)) throw new Error('The AI took too long to answer')
  return raw
}

export type Transport = 'graft' | 'rest'
type RestSpec = { path: string; params?: Record<string, string | number>; method?: 'get' | 'post' }

/** After the gateway could not be reached, skip it for a minute instead of waiting on it for every call. */
const DOWN_FOR_MS = 60_000
let graftDownUntil = 0

const transportFailure = (e: unknown) =>
  /websocket|hypertube|transport|connection|timed out|not loaded|not connected|failed after/i.test(
    e instanceof Error ? e.message : String(e),
  )

async function restRaw(spec: RestSpec): Promise<string> {
  const cfg = { params: spec.params, transformResponse: (x: unknown) => x, responseType: 'text' as const }
  const res = spec.method === 'post' ? await restClient.post(spec.path, null, cfg) : await restClient.get(spec.path, cfg)
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data)
}

/**
 * Call a Python method of the ops service over Graftcode. If this browser cannot reach the gateway
 * (a strict network, a proxy, a browser's local-network rule), call the very same Python function
 * over REST (/api/nightshift/...). poll=true keeps asking while an AI job answers "pending".
 */
export async function graftOrRest(
  graft: (ops: OpsApi, first: boolean) => Promise<string>,
  rest: (first: boolean) => RestSpec,
  poll = false,
): Promise<{ raw: string; transport: Transport }> {
  if (Date.now() >= graftDownUntil) {
    const ops = await loadGraft(true)
    if (ops) {
      try {
        const raw = poll ? await pollAi((first) => graft(ops, first)) : await graft(ops, true)
        return { raw, transport: 'graft' }
      } catch (e) {
        if (!transportFailure(e)) throw e
        graftDownUntil = Date.now() + DOWN_FOR_MS
        markGraftFailed(`Graftcode gateway unreachable from this browser, using REST: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }
  const raw = poll ? await pollAi((first) => restRaw(rest(first))) : await restRaw(rest(true))
  return { raw, transport: 'rest' }
}
