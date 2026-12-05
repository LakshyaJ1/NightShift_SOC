// Nightshift Watcher: an autonomous Node.js triage service.
// It talks to the Python ops service ONLY through the generated Graftcode package
// (@graft/pypi-nightshift-ops) - no REST client, no DTOs, no URLs in business code.
// It checks indicators with the local Node intel library and PROPOSES containment.
// It can never approve: a person signs off in the Nightshift console.
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { IntelService } = require('../intel/index.js')
const ops = await import('@graft/pypi-nightshift-ops')

ops.GraftConfig.host = process.env.GRAFT_HOST || 'ws://127.0.0.1:8090/ws'
const INTERVAL_MS = Number(process.env.WATCH_INTERVAL_MS || 15000)
const MAX_PROPOSALS_PER_CYCLE = 5
const seen = new Set()

const IP_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g
const DOMAIN_RE = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:example|test|invalid|com|net|org|io|ru|xyz|top)\b/gi

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const parse = (s) => {
  const v = JSON.parse(s)
  if (v && v.__error) throw new Error(`${v.status}: ${v.detail}`)
  return v
}

async function propose(type, target, reason, finding) {
  const res = JSON.parse(
    await ops.Approvals.proposeContainment(type, target, reason, finding.case_id || '', finding.finding_id, 'watcher'),
  )
  if (res.__error) {
    log(`  ! could not propose ${type} ${target}: ${res.detail}`)
    return false
  }
  log(`  -> proposed ${type} ${target} (${res.action_id}, status ${res.status}) - waiting for a human`)
  return true
}

async function cycle() {
  const t0 = Date.now()
  const { findings = [] } = parse(await ops.Findings.listFindings('', '', '', 200, 0))
  let scanned = 0
  let proposed = 0
  for (const f of findings) {
    if (seen.has(f.finding_id)) continue
    seen.add(f.finding_id)
    scanned++
    if (proposed >= MAX_PROPOSALS_PER_CYCLE) continue
    const text = JSON.stringify([f.entity_context, f.description, f.evidence_links, f.title])
    const indicators = [...new Set([...(text.match(IP_RE) || []), ...(text.match(DOMAIN_RE) || [])])].slice(0, 8)
    const plan = []
    for (const ind of indicators) {
      const intel = JSON.parse(IntelService.enrichIndicator(ind))
      if (intel.reputation !== 'malicious') continue
      const type = intel.type === 'ip' ? 'block_ip' : 'block_domain'
      log(`! ${f.severity} ${f.finding_id}: ${ind} is malicious`)
      plan.push([type, ind, `Watcher: ${ind} is malicious (score ${intel.score}${intel.campaigns?.length ? `, campaign ${intel.campaigns.join('/')}` : ''}) in finding ${f.finding_id}`])
    }
    const host = f.entity_context?.hostnames?.[0]
    if (f.severity === 'critical' && Number(f.anomaly_score) >= 0.9 && host) {
      log(`! critical ${f.finding_id} on ${host} (anomaly ${f.anomaly_score})`)
      plan.push(['isolate_host', host, `Watcher: critical finding ${f.finding_id} on ${host}, anomaly ${f.anomaly_score}`])
    }
    if (!plan.length) continue
    // Ask the AI analyst (Python, over the same Graft) for a plain-English story to put in front of the human.
    let story = ''
    try {
      // AI calls answer {"status":"pending"} while the LLM runs off the gateway's call path; ask again until ready.
      let raw = await ops.Intel.explainFinding(f.finding_id)
      for (let i = 0; i < 40 && /"status":\s*"pending"/.test(raw.slice(0, 80)); i++) {
        await new Promise((r) => setTimeout(r, 1000))
        raw = await ops.Intel.explainFinding(f.finding_id)
      }
      const ex = JSON.parse(raw)
      if (!ex.__error && ex.summary) {
        story = ` | AI (${ex.generated_by === 'llm' ? ex.model : 'rules'}): ${String(ex.summary).slice(0, 320)}`
        log(`  AI: ${String(ex.summary).slice(0, 140)}...`)
      }
    } catch (e) {
      log('  AI explain unavailable:', e?.message || e)
    }
    for (const [type, target, why] of plan) {
      if (proposed >= MAX_PROPOSALS_PER_CYCLE) break
      if (await propose(type, target, why + story, f)) proposed++
    }
  }
  const summary = `scanned ${scanned} new finding(s), proposed ${proposed} containment(s) in ${Date.now() - t0} ms`
  await ops.Mesh.heartbeat('watcher', summary)
  log(summary)
}

log(`Nightshift Watcher -> ${ops.GraftConfig.host} every ${INTERVAL_MS / 1000}s (Graftcode, Node -> Python)`)
for (;;) {
  try {
    await cycle()
  } catch (e) {
    log('cycle failed:', e?.message || e)
  }
  if (process.argv.includes('--once')) process.exit(0)
  await new Promise((r) => setTimeout(r, INTERVAL_MS))
}
