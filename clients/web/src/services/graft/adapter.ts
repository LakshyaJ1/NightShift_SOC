import { graftOps, markGraftFailed, markGraftHealthy } from './graftClient'
import { recordCall } from './metrics'
import type { OpsApi } from './ops'

/** What the facade returns for an HTTP or application error, per docs/nightshift/CONTRACT.md. */
interface FacadeError {
  __error: true
  status: number
  detail: string
}

/** The shape the screens already read from an axios error: err.response.status, err.response.data.detail. */
export interface GraftApiError extends Error {
  response: { status: number; data: { detail: string } }
  isGraftError: true
}

function apiError(status: number, detail: string): GraftApiError {
  const err = new Error(detail || `Request failed with status code ${status}`) as GraftApiError
  err.response = { status, data: { detail } }
  err.isGraftError = true
  return err
}

const isFacadeError = (value: unknown): value is FacadeError =>
  typeof value === 'object' && value !== null && (value as { __error?: unknown }).__error === true

/** A Graft call that did not get an answer from the service: the socket, the timeout, an unreadable body. */
class TransportError extends Error {
  /** true when nothing could have reached the server (the socket never opened) */
  beforeServer: boolean
  constructor(message: string, beforeServer: boolean) {
    super(message)
    this.beforeServer = beforeServer
  }
}

// A WebSocket that never opened, as browsers and the Graftcode client word it.
const CONNECT_FAILURE =
  /ECONNREFUSED|ENOTFOUND|connection refused|failed to connect|could not connect|unable to connect|not connected|not open|ERR_CONNECTION|WebSocket connection to .* failed|connect(ion)? (error|failed|timed out)/i

const READ_TIMEOUT_MS = 15_000

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TransportError(`${label}: no answer in ${ms} ms`, false)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Runs one Graft call and returns its parsed body. Throws a TransportError, or a GraftApiError for a facade __error. */
async function callGraft<T>(
  label: string,
  ops: OpsApi,
  graftFn: (ops: OpsApi) => Promise<string>,
  timeoutMs: number | null,
): Promise<T> {
  let raw: string
  try {
    const call = Promise.resolve(graftFn(ops))
    raw = await (timeoutMs === null ? call : withTimeout(call, timeoutMs, label))
  } catch (err) {
    if (err instanceof TransportError) throw err
    const message = messageOf(err)
    throw new TransportError(message, CONNECT_FAILURE.test(message))
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new TransportError(`${label}: the answer was not JSON`, false)
  }
  if (isFacadeError(parsed)) throw apiError(parsed.status, parsed.detail)
  return parsed as T
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

const asResponse = <R>(data: unknown): R =>
  ({ data, status: 200, statusText: 'OK', headers: {}, config: {} }) as unknown as R

/**
 * A read through Graftcode, falling back to REST when the transport itself fails.
 * An `__error` from the service is a real answer: it is thrown, not retried over REST.
 * With Graftcode off, or while it cools off after a failure, this is just the REST call.
 */
export async function graftRead<R extends { data: unknown }>(
  label: string,
  restFn: () => Promise<R>,
  graftFn: (ops: OpsApi) => Promise<string>,
): Promise<R> {
  const ops = await graftOps()
  if (ops) {
    const start = now()
    try {
      const data = await callGraft<R['data']>(label, ops, graftFn, READ_TIMEOUT_MS)
      recordCall({ label, transport: 'graft', ms: now() - start, ok: true })
      markGraftHealthy()
      return asResponse<R>(data)
    } catch (err) {
      const ms = now() - start
      if (err instanceof TransportError) {
        console.warn(`[graft] ${label} failed over the transport, using REST:`, err.message)
        recordCall({ label, transport: 'graft', ms, ok: false })
        markGraftFailed(`${label}: ${err.message}`)
      } else {
        // the service answered with an error: that is the result
        recordCall({ label, transport: 'graft', ms, ok: false })
        throw err
      }
    }
  }
  const start = now()
  try {
    const res = await restFn()
    recordCall({ label, transport: 'rest', ms: now() - start, ok: true })
    return res
  } catch (err) {
    recordCall({ label, transport: 'rest', ms: now() - start, ok: false })
    throw err
  }
}

/**
 * A write through Graftcode. REST is used only when the socket never opened, so
 * nothing reached the server; any other failure is rethrown, never retried over REST.
 */
export async function graftWrite<R extends { data: unknown }>(
  label: string,
  restFn: () => Promise<R>,
  graftFn: (ops: OpsApi) => Promise<string>,
): Promise<R> {
  const ops = await graftOps()
  if (ops) {
    const start = now()
    try {
      const data = await callGraft<R['data']>(label, ops, graftFn, null)
      recordCall({ label, transport: 'graft', ms: now() - start, ok: true })
      markGraftHealthy()
      return asResponse<R>(data)
    } catch (err) {
      const ms = now() - start
      recordCall({ label, transport: 'graft', ms, ok: false })
      if (err instanceof TransportError && err.beforeServer) {
        console.warn(`[graft] ${label}: gateway unreachable, sending over REST:`, err.message)
        markGraftFailed(`${label}: ${err.message}`)
      } else {
        throw err
      }
    }
  }
  const start = now()
  try {
    const res = await restFn()
    recordCall({ label, transport: 'rest', ms: now() - start, ok: true })
    return res
  } catch (err) {
    recordCall({ label, transport: 'rest', ms: now() - start, ok: false })
    throw err
  }
}
