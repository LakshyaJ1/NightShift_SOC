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
