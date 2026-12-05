import { asOps, type OpsApi } from './ops'
import { recordError, setMode } from './metrics'

const DEFAULT_HOST = 'ws://localhost:8090/ws'

/** VITE_USE_GRAFT === 'true' prefers Graftcode; anything else is REST only. */
export const graftWanted = (): boolean => import.meta.env.VITE_USE_GRAFT === 'true'

export const graftHost = (): string => import.meta.env.VITE_GRAFT_HOST || DEFAULT_HOST

/** After a transport failure, reads go straight to REST for this long before Graftcode is tried again. */
const COOL_OFF_MS = 10_000

let ops: OpsApi | null = null
let loading: Promise<OpsApi | null> | null = null
let coolOffUntil = 0

if (!graftWanted()) setMode('off')
else setMode('starting')

/**
 * Loads the generated package once. Resolves null when it is off, missing or fails to start.
 * `force` loads it even with VITE_USE_GRAFT off, for the Mesh screen's own calls; the seams never force.
 */
export function loadGraft(force = false): Promise<OpsApi | null> {
  if (!force && !graftWanted()) return Promise.resolve(null)
  if (ops) return Promise.resolve(ops)
  if (!loading) {
    loading = import('@graft/pypi-nightshift-ops')
      .then(async (mod) => {
        const loaded = asOps(mod)
        loaded.GraftConfig.host = graftHost()
        // Independent, routable calls: Graftcode recommends stateless mode for static facades.
        ;(loaded.GraftConfig as unknown as { stateless: boolean }).stateless = true
        // Warm the WebSocket once (connect + runtime handshake) before the seams start racing it.
        try {
          await Promise.race([
            loaded.Mesh.topology(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('warm-up timed out')), 20_000)),
          ])
        } catch (err) {
          console.warn('[graft] warm-up failed:', err instanceof Error ? err.message : err)
        }
        ops = loaded
        if (graftWanted()) setMode('graft')
        return loaded
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        console.warn('[graft] package not available, using REST:', message)
        recordError(`Graftcode package not loaded: ${message}`)
        if (graftWanted()) setMode('degraded')
        return null
      })
  }
  return loading
}

/** True when Graftcode is preferred and the package is loaded. Reads still fall back on a transport failure. */
export const graftEnabled = (): boolean => graftWanted() && ops !== null

/** The package, or null when a read should use REST now (off, not loadable, or cooling off). */
export async function graftOps(): Promise<OpsApi | null> {
  if (!graftWanted()) return null
  const loaded = await loadGraft()
  if (!loaded) return null
  if (Date.now() < coolOffUntil) return null
  return loaded
}

export function markGraftFailed(message: string) {
  coolOffUntil = Date.now() + COOL_OFF_MS
  recordError(message)
  setMode('degraded')
}

export function markGraftHealthy() {
  if (ops) {
    coolOffUntil = 0
    setMode('graft')
  }
}
