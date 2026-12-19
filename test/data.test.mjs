import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { prepareUsage, summarize } from '../server.mjs';

test('data handling preserves invalids, excludes duplicate and conflict groups, and leaves gaps and null latency visible', () => {
  const input = [
    { date: '2026-10-01', service: 'payments-api', region: 'ap-south-1', requests: 100, errors: 2, p95_ms: 100, cost_usd: 1 },
    { date: '2026-10-01', service: 'payments-api', region: 'ap-south-1', requests: 100, errors: 2, p95_ms: 100, cost_usd: 1 },
    { date: '2026-10-02', service: 'payments-api', region: 'ap-south-1', requests: 100, errors: 5, p95_ms: null, cost_usd: 1 },
    { date: '2026-10-03', service: 'payments-api', region: 'ap-south-1', requests: 100, errors: 3, p95_ms: 300, cost_usd: 1 },
    { date: '2026-10-03', service: 'Payments-API', region: 'ap-south-1', requests: 200, errors: 4, p95_ms: 50, cost_usd: 2 },
    { date: '2026-10-04', service: 'other', region: 'us-east-1', requests: 50, errors: 0, p95_ms: 20, cost_usd: 1 },
    { date: '2026-10-04', service: 'broken', region: 'us-east-1', requests: -1, errors: 0, p95_ms: 2, cost_usd: 1 },
  ];
  const prepared = prepareUsage(input);
  assert.equal(prepared.rejected.length, 1);
  assert.equal(prepared.duplicates.length, 1);
  assert.equal(prepared.conflicts.length, 1);
  assert.equal(prepared.records.length, 6);
  const summary = summarize(prepared, 'payments-api');
  assert.equal(summary.totalRequests, 200);
  assert.ok(Math.abs(summary.errorRate - 3.5) < 1e-9);
  assert.equal(summary.p95WeightedAverageMs, 100);
  assert.equal(summary.latencyRowsUnavailable, 1);
  assert.equal(summary.excludedConflictGroups, 1);
  assert.equal(summary.daily.find((day) => day.date === '2026-10-02').status, 'latency-unavailable');
  assert.equal(summary.daily.find((day) => day.date === '2026-10-03').status, 'conflict');
  assert.equal(summary.daily.find((day) => day.date === '2026-10-04').status, 'missing');
  assert.equal(summary.daily.find((day) => day.date === '2026-10-04').requests, null);
  assert.equal(summarize(prepared).daily.find((day) => day.date === '2026-10-04').status, 'partial');
});

test('provided dataset identifies its real quality issues', async () => {
  const dataPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../service-usage.json');
  const prepared = prepareUsage(JSON.parse(await readFile(dataPath, 'utf8')));
  assert.equal(prepared.records.length, 241);
  assert.equal(prepared.services.length, 8);
  assert.equal(prepared.dates.length, 30);
  assert.equal(prepared.duplicates.length, 1);
  assert.equal(prepared.conflicts.length, 1);
  assert.equal(prepared.missing.length, 1);
  assert.equal(prepared.warnings.length, 1);
  assert.equal(prepared.records.filter((row) => row.p95_ms === null).length, 2);
  assert.equal(prepared.rejected.length, 0);
  assert.equal(prepared.services.includes('payments-api'), true);
  assert.equal(prepared.services.includes('Payments-API'), false);
  const allServices = summarize(prepared);
  const searchOnly = summarize(prepared, 'search');
  const searchSource = prepared.usable.find((row) => row.date === '2026-10-01' && row.service === 'search');
  assert.equal(allServices.daily.find((day) => day.date === '2026-10-01').p95_ms, 1020);
  assert.equal(searchOnly.daily.find((day) => day.date === '2026-10-01').p95_ms, searchSource.p95_ms);
});
