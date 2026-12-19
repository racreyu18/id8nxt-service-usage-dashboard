import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const dataPath = path.join(root, 'service-usage.json');
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
]);

const validDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const nonNegative = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function prepareUsage(input) {
  if (!Array.isArray(input)) throw new TypeError('Usage data must be a JSON array.');
  const records = [];
  const rejected = [];
  input.forEach((row, index) => {
    const reason = !row || typeof row !== 'object' ? 'Record must be an object.'
      : !validDate(row.date) ? 'date must be a valid YYYY-MM-DD date.'
        : typeof row.service !== 'string' || !row.service.trim() ? 'service must be a non-empty string.'
          : typeof row.region !== 'string' || !row.region.trim() ? 'region must be a non-empty string.'
            : !nonNegative(row.requests) ? 'requests must be a non-negative number.'
              : !nonNegative(row.errors) ? 'errors must be a non-negative number.'
                : row.errors > row.requests ? 'errors cannot exceed requests.'
                  : (row.p95_ms !== null && !nonNegative(row.p95_ms)) ? 'p95_ms must be null or a non-negative number.'
                    : typeof row.cost_usd !== 'number' || !Number.isFinite(row.cost_usd) ? 'cost_usd must be a finite number.'
                      : '';
    if (reason) { rejected.push({ index, reason }); return; }
    records.push({ ...row, service: row.service.trim(), region: row.region.trim(), sourceIndex: index });
  });

  const groups = new Map();
  for (const row of records) {
    const key = `${row.date}|${row.service.toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const duplicates = [];
  const conflicts = [];
  for (const [key, rows] of groups) {
    if (rows.length < 2) continue;
    const signatures = new Set(rows.map(({ sourceIndex, ...row }) => JSON.stringify(row)));
    (signatures.size === 1 ? duplicates : conflicts).push({ key, rows });
  }

  // Exclude ambiguous same-service/day groups from rollups; keep every source row for inspection.
  const excludedKeys = new Set(conflicts.map((group) => group.key));
  const exactDuplicateIndexes = new Set(duplicates.flatMap((group) => group.rows.slice(1).map((row) => row.sourceIndex)));
  const usable = records.filter((row) => !excludedKeys.has(`${row.date}|${row.service.toLowerCase()}`) && !exactDuplicateIndexes.has(row.sourceIndex));
  const serviceNames = new Map();
  for (const row of records) {
    const key = row.service.toLowerCase();
    const variants = serviceNames.get(key) || new Map();
    variants.set(row.service, (variants.get(row.service) || 0) + 1);
    serviceNames.set(key, variants);
  }
  const services = [...serviceNames.values()].map((variants) => [...variants].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]).sort((a, b) => a.localeCompare(b));
  const dates = [...new Set(records.map((row) => row.date))].sort();
  const warnings = records.filter((row) => row.cost_usd < 0).map((row) => ({ date: row.date, service: row.service, field: 'cost_usd', value: row.cost_usd, reason: 'Negative cost is retained in source data but is invalid for non-negative cost summaries.' }));
  const missing = [];
  for (const date of dates) for (const service of services) {
    if (!groups.has(`${date}|${service.toLowerCase()}`)) missing.push({ date, service });
  }
  return { records, usable, rejected, duplicates, conflicts, missing, warnings, services, dates };
}

export function summarize(prepared, service = 'all') {
  const filterKey = service.toLowerCase();
  const matching = prepared.usable.filter((row) => filterKey === 'all' || row.service.toLowerCase() === filterKey);
  const totalRequests = matching.reduce((sum, row) => sum + row.requests, 0);
  const totalErrors = matching.reduce((sum, row) => sum + row.errors, 0);
  const latencyRows = matching.filter((row) => row.p95_ms !== null);
  const latencyWeight = latencyRows.reduce((sum, row) => sum + row.requests, 0);
  const weightedLatency = latencyWeight ? latencyRows.reduce((sum, row) => sum + row.p95_ms * row.requests, 0) / latencyWeight : null;
  const serviceMatches = (row) => filterKey === 'all' || row.service.toLowerCase() === filterKey;
  const conflicts = prepared.conflicts.filter((group) => group.rows.some(serviceMatches));
  const duplicates = prepared.duplicates.filter((group) => group.rows.some(serviceMatches));
  const missing = prepared.missing.filter(serviceMatches);
  return {
    totalRequests,
    errorRate: totalRequests ? totalErrors / totalRequests * 100 : 0,
    p95WeightedAverageMs: weightedLatency,
    latencyRowsUsed: latencyRows.length,
    latencyRowsUnavailable: matching.length - latencyRows.length,
    recordsUsed: matching.length,
    excludedConflictGroups: conflicts.length,
    exactDuplicateGroups: duplicates.length,
    missingRecords: missing.length,
    missing,
    conflicts: conflicts.map(({ key, rows }) => ({ key, rows: rows.map(({ sourceIndex, ...row }) => row) })),
    daily: prepared.dates.map((date) => {
      const dayRows = matching.filter((row) => row.date === date);
      const dayLatency = dayRows.filter((row) => row.p95_ms !== null);
      const hasMissing = missing.some((item) => item.date === date);
      const hasConflict = conflicts.some((group) => group.rows[0].date === date);
      return {
        date,
        requests: dayRows.length ? dayRows.reduce((sum, row) => sum + row.requests, 0) : null,
        errors: dayRows.length ? dayRows.reduce((sum, row) => sum + row.errors, 0) : null,
        p95_ms: dayLatency.length ? Math.max(...dayLatency.map((row) => row.p95_ms)) : null,
        status: hasConflict ? 'conflict' : hasMissing ? (dayRows.length ? 'partial' : 'missing') : dayRows.some((row) => row.p95_ms === null) ? 'latency-unavailable' : 'ok',
      };
    }),
  };
}

async function loadPrepared() {
  return prepareUsage(JSON.parse(await readFile(dataPath, 'utf8')));
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    if (url.pathname === '/api/services' || url.pathname === '/api/usage') {
      const prepared = await loadPrepared();
      const selected = url.searchParams.get('service') || 'all';
      const body = url.pathname === '/api/services'
        ? { services: prepared.services }
        : { ...summarize(prepared, selected), dataQuality: { invalidRows: prepared.rejected, warnings: prepared.warnings, conflicts: prepared.conflicts.length, exactDuplicateGroups: prepared.duplicates.length } };
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
      return;
    }
    const asset = staticFiles.get(url.pathname);
    if (!asset) { res.writeHead(404); res.end('Not found'); return; }
    const [filename, contentType] = asset;
    res.writeHead(200, { 'content-type': contentType, 'cache-control': 'no-store' });
    res.end(await readFile(path.join(root, 'public', filename)));
  } catch (error) {
    console.error(error);
    res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Unable to load usage data.' }));
  }
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, () => console.log(`Service Usage Dashboard running at http://localhost:${port}`));
}
