'use strict';
// Nightshift threat-intel receiver, hosted by Graftcode Gateway (gg) as a Node module.
//
// Graftcode contract rules applied:
//   - only IntelService is exported; it has public STATIC methods only
//   - every public param/return is string or number (JSON strings out), JSDoc tells the analyzer the types
//   - helpers/data loaders are module-private (not exported), data is loaded lazily from ./data
//   - deterministic, no randomness, no network

const fs = require('fs');
const path = require('path');

const SOURCE = 'nightshift-intel';
const cache = {};

function load(name) {
  if (!cache[name]) {
    const raw = fs.readFileSync(path.join(__dirname, 'data', name + '.json'), 'utf8');
    cache[name] = JSON.parse(raw);
  }
  return cache[name];
}

function index(name) {
  const key = 'idx:' + name;
  if (!cache[key]) {
    const m = {};
    for (const r of load(name)) m[r.value.toLowerCase()] = r;
    cache[key] = m;
  }
  return cache[key];
}

function classify(v) {
  if (/^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(v)) return 'ip';
  if (/^[a-f0-9]{64}$/i.test(v)) return 'sha256';
  if (/^[a-f0-9]{40}$/i.test(v)) return 'sha1';
  if (/^[a-f0-9]{32}$/i.test(v)) return 'md5';
  if (/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(v)) return 'url';
  if (/^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z][a-z0-9-]{0,62}$/i.test(v)) return 'domain';
  return 'unknown';
}

function hostOf(url) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?(\[[^\]]+\]|[^/:?#]+)/i.exec(url);
  return m ? m[1].toLowerCase() : '';
}

function isPrivateIp(ip) {
  const p = ip.split('.').map(Number);
  return p[0] === 10 || p[0] === 127 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168);
}

function enrich(raw) {
  const indicator = String(raw == null ? '' : raw).trim();
  const type = classify(indicator);
  const out = {
    indicator, type, reputation: 'unknown', score: 0, tags: [], first_seen: '',
    campaigns: [], mitre: [], reasons: [], source: SOURCE,
  };
  if (!indicator) { out.reasons.push('empty indicator'); return out; }
  if (type === 'unknown') { out.reasons.push('unrecognised indicator format'); return out; }

  let rec = null;
  let lookupKey = indicator.toLowerCase();
  if (type === 'ip') rec = index('bad_ips')[lookupKey];
  else if (type === 'domain') rec = index('bad_domains')[lookupKey];
  else if (type === 'url') {
    const host = hostOf(indicator);
    lookupKey = host;
    rec = index('bad_ips')[host] || index('bad_domains')[host];
    if (rec) out.reasons.push('URL host ' + host + ' is a known-bad indicator');
  } else rec = index('bad_hashes')[lookupKey];

  if (rec) {
    out.reputation = rec.reputation;
    out.score = rec.score;
    out.tags = rec.tags.slice();
    out.first_seen = rec.first_seen;
    out.campaigns = rec.campaigns.slice();
    out.mitre = rec.mitre.slice();
    out.reasons.push('matched local threat-intel dataset (' + rec.reputation + ')');
    return out;
  }

  // Heuristics for indicators not in the dataset.
  if (type === 'ip' && isPrivateIp(indicator)) {
    out.reputation = 'benign'; out.score = 5; out.tags = ['private-range'];
    out.reasons.push('RFC1918/loopback address, no external intel');
  } else if (type === 'ip' && /^(203\.0\.113|198\.51\.100|192\.0\.2)\./.test(indicator)) {
    out.reputation = 'suspicious'; out.score = 35; out.tags = ['documentation-range'];
    out.reasons.push('RFC5737 documentation range address seen in traffic, not in dataset');
  } else if (type === 'domain' || type === 'url') {
    const host = type === 'url' ? hostOf(indicator) : lookupKey;
    if (/\.(example|test|invalid|localhost)$/.test(host)) {
      out.reputation = 'suspicious'; out.score = 30; out.tags = ['reserved-tld'];
      out.reasons.push('reserved/non-resolvable TLD, not in dataset');
    } else if (/\.(zip|top|xyz|tk|click)$/.test(host) || /^xn--/.test(host)) {
      out.reputation = 'suspicious'; out.score = 40; out.tags = ['risky-tld-or-punycode'];
      out.reasons.push('risky TLD or punycode label');
    } else {
      out.reasons.push('no matching intel');
    }
  } else {
    out.reasons.push('no matching intel');
  }
  return out;
}

const SEVERITY_BASE = { critical: 90, high: 70, medium: 40, low: 15, info: 5, informational: 5 };

class IntelService {
  /**
   * Enrich one indicator (IP, domain, URL, MD5, SHA1 or SHA256) against the local threat-intel dataset.
   * Returns a JSON string: {indicator, type, reputation, score, tags, first_seen, campaigns, mitre, reasons, source}.
   * @param {string} indicator
   * @returns {string}
   */
  static enrichIndicator(indicator) {
    return JSON.stringify(enrich(indicator));
  }

  /**
   * Look up a MITRE ATT&CK technique by id (for example T1059 or T1059.001).
   * Returns a JSON string: {found, id, name, tactic, description, parent}.
   * @param {string} technique
   * @returns {string}
   */
  static mitreForTechnique(technique) {
    const id = String(technique == null ? '' : technique).trim().toUpperCase();
    const catalog = load('mitre');
    let rec = catalog.find((t) => t.id === id);
    let note = '';
    if (!rec && id.includes('.')) {
      const parent = catalog.find((t) => t.id === id.split('.')[0]);
      if (parent) { rec = parent; note = 'sub-technique not in catalog, returning parent technique'; }
    }
    if (!rec) return JSON.stringify({ found: false, id, error: 'technique not in local catalog', source: SOURCE });
    return JSON.stringify({
      found: true, id: rec.id, name: rec.name, tactic: rec.tactic, description: rec.description,
      parent: rec.id.includes('.') ? rec.id.split('.')[0] : '', note, source: SOURCE,
    });
  }

  /**
   * Deterministic risk score combining severity, anomaly score and threat-intel indicator hits.
   * @param {string} severity critical, high, medium, low or info
   * @param {number} anomalyScore 0..1 or 0..100
   * @param {number} indicatorHits number of indicators that matched threat intel
   * @returns {string} JSON string {risk_score, band, reasons}
   */
  static scoreRisk(severity, anomalyScore, indicatorHits) {
    const sev = String(severity == null ? '' : severity).trim().toLowerCase();
    const base = Object.prototype.hasOwnProperty.call(SEVERITY_BASE, sev) ? SEVERITY_BASE[sev] : 20;
    let anom = Number(anomalyScore);
    if (!Number.isFinite(anom) || anom < 0) anom = 0;
    if (anom <= 1) anom *= 100;
    anom = Math.min(anom, 100);
    let hits = Math.floor(Number(indicatorHits));
    if (!Number.isFinite(hits) || hits < 0) hits = 0;

    const sevPart = base * 0.55;
    const anomPart = anom * 0.25;
    const hitPart = Math.min(hits, 5) * 4;
    const risk = Math.max(0, Math.min(100, Math.round(sevPart + anomPart + hitPart)));
    const band = risk >= 75 ? 'critical' : risk >= 50 ? 'high' : risk >= 25 ? 'medium' : 'low';
    const reasons = [
      'severity ' + (SEVERITY_BASE[sev] !== undefined ? sev : 'unrecognised (' + (sev || 'empty') + ')') +
        ' contributes ' + Math.round(sevPart),
      'anomaly score ' + Math.round(anom) + '/100 contributes ' + Math.round(anomPart),
      hits + ' threat-intel indicator hit(s) contribute ' + hitPart,
    ];
    return JSON.stringify({ risk_score: risk, band, reasons, source: SOURCE });
  }

  /**
   * Enrich a comma-separated list of indicators (max 10) and summarise the results.
   * Returns a JSON string: {count, malicious, suspicious, top, summary}.
   * @param {string} indicatorsCsv
   * @returns {string}
   */
  static summarizeIndicators(indicatorsCsv) {
    const items = String(indicatorsCsv == null ? '' : indicatorsCsv)
      .split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10);
    const results = items.map(enrich);
    const malicious = results.filter((r) => r.reputation === 'malicious').length;
    const suspicious = results.filter((r) => r.reputation === 'suspicious').length;
    const top = results.slice().sort((a, b) => b.score - a.score).slice(0, 3);
    const summary = results.length === 0
      ? 'No indicators supplied.'
      : results.length + ' indicator(s) checked: ' + malicious + ' malicious, ' + suspicious +
        ' suspicious, ' + (results.length - malicious - suspicious) + ' unknown or benign.' +
        (malicious ? ' Highest risk: ' + top[0].indicator + ' (score ' + top[0].score + ').' : '');
    return JSON.stringify({ count: results.length, malicious, suspicious, top, summary, source: SOURCE });
  }
}

module.exports = { IntelService };
