'use strict';
const assert = require('assert');
const { IntelService } = require('./index.js');

const show = (label, s) => { console.log('--- ' + label); console.log(s); return JSON.parse(s); };

let r = show('enrichIndicator ip', IntelService.enrichIndicator('203.0.113.10'));
assert.strictEqual(r.type, 'ip'); assert.strictEqual(r.reputation, 'malicious');
r = show('enrichIndicator domain', IntelService.enrichIndicator('nightowl-c2.example'));
assert.strictEqual(r.type, 'domain'); assert.ok(r.score > 0);
r = show('enrichIndicator url', IntelService.enrichIndicator('http://cdn-sync.invalid/payload.bin'));
assert.strictEqual(r.type, 'url'); assert.notStrictEqual(r.reputation, 'unknown');
const hashes = require('./data/bad_hashes.json');
r = show('enrichIndicator hash', IntelService.enrichIndicator(hashes[2].value));
assert.strictEqual(r.type, 'sha256');
r = show('enrichIndicator benign private', IntelService.enrichIndicator('192.168.1.5'));
assert.strictEqual(r.reputation, 'benign');
r = show('enrichIndicator unknown', IntelService.enrichIndicator('hello world'));
assert.strictEqual(r.type, 'unknown');

r = show('mitreForTechnique T1059', IntelService.mitreForTechnique('T1059'));
assert.strictEqual(r.name, 'Command and Scripting Interpreter');
r = show('mitreForTechnique T1059.001', IntelService.mitreForTechnique('t1059.001'));
assert.strictEqual(r.name, 'PowerShell');
r = show('mitreForTechnique missing', IntelService.mitreForTechnique('T9999'));
assert.strictEqual(r.found, false);

r = show('scoreRisk critical', IntelService.scoreRisk('critical', 0.9, 3));
assert.strictEqual(r.band, 'critical');
r = show('scoreRisk low', IntelService.scoreRisk('low', 10, 0));
assert.strictEqual(r.band, 'low');
assert.strictEqual(IntelService.scoreRisk('high', 50, 2), IntelService.scoreRisk('high', 50, 2));

r = show('summarizeIndicators', IntelService.summarizeIndicators(
  '203.0.113.10, nightowl-c2.example,10.0.0.1,198.51.100.5, bogus'));
assert.strictEqual(r.count, 5); assert.ok(r.malicious >= 1);

for (const m of Object.getOwnPropertyNames(IntelService)) {
  if (typeof IntelService[m] === 'function' && m !== 'constructor') {
    assert.strictEqual(typeof IntelService[m]('x', 0, 0), 'string');
  }
}
assert.deepStrictEqual(Object.keys(require('./index.js')), ['IntelService']);
console.log('\nALL OK');
