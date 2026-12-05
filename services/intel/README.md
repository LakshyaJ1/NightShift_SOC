# nightshift-intel (Node receiver for Graftcode Gateway)

Plain CommonJS JavaScript (no TypeScript, no dependencies, no build step). Lowest-risk choice: it follows the
official community `js-mcp-backend` demo, where JSDoc `@param {string}` / `@returns {string}` tells the Gateway
analyzer the types (without JSDoc, plain JS params are inferred as `object` and the typed Graft cannot be generated).

Fallback if type discovery misbehaves: add an `index.d.ts` declaring
`export class IntelService { static enrichIndicator(indicator: string): string; ... }` and set `"types": "index.d.ts"`
in package.json (not done by default to stay on the proven demo path).

Run: `gg ./package.json` from this folder (Gateway embeds Node 22). Check locally: `node test.js`.

Public surface (`module.exports = { IntelService }`, static methods only, every method returns a JSON string):

```
IntelService.enrichIndicator(indicator: string): string
IntelService.mitreForTechnique(technique: string): string
IntelService.scoreRisk(severity: string, anomalyScore: number, indicatorHits: number): string
IntelService.summarizeIndicators(indicatorsCsv: string): string
```

Data lives in `data/*.json` (synthetic: 40 IPs, 30 domains, 20 hashes, 49 ATT&CK techniques), loaded lazily.
Helpers are module-private and not exported. Deterministic, no network.
