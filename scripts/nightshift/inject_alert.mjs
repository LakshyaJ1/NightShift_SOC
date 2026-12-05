// Demo helper: inject one realistic critical alert into Nightshift (as a SIEM/EDR would).
// Usage: node scripts/nightshift/inject_alert.mjs [ip] [host]
const ip = process.argv[2] || '203.0.113.10'
const host = process.argv[3] || 'fin-ws-042'
const now = new Date()
const id = `f-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(16).slice(2, 10)}`
const finding = {
  finding_id: id,
  timestamp: now.toISOString(),
  data_source: 'edr',
  anomaly_score: 0.97,
  severity: 'critical',
  title: `Beaconing from ${host} to ${ip}`,
  description: `Periodic HTTPS beaconing every 60s from ${host} to ${ip}, matching a known C2 pattern. Process rundll32.exe spawned by excel.exe.`,
  mitre_predictions: { T1071: 0.94, T1218: 0.81, T1566: 0.62 },
  entity_context: { hostnames: [host], src_ips: ['10.20.4.42'], dst_ips: [ip], usernames: ['r.mehta'], processes: ['excel.exe', 'rundll32.exe'] },
}
const body = new URLSearchParams({ data: JSON.stringify(finding), format: 'json', data_type: 'finding' })
const res = await fetch(process.env.VIGIL_API_BASE || 'http://127.0.0.1:6987/api/ingest/ingest-string', { method: 'POST', body })
console.log(res.status, id, (await res.text()).slice(0, 200))
