const $ = (selector) => document.querySelector(selector);
const number = new Intl.NumberFormat('en-US');
const dateLabel = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const serviceFilter = $('#service-filter');

async function init() {
  try {
    const { services } = await fetch('/api/services').then((response) => {
      if (!response.ok) throw new Error('Could not load services');
      return response.json();
    });
    for (const service of services) {
      const option = document.createElement('option');
      option.value = service;
      option.textContent = service;
      serviceFilter.append(option);
    }
    serviceFilter.addEventListener('change', render);
    await render();
  } catch (error) { showError(error.message); }
}

async function render() {
  try {
    const params = new URLSearchParams({ service: serviceFilter.value });
    const data = await fetch(`/api/usage?${params}`).then((response) => {
      if (!response.ok) throw new Error('Could not load usage data');
      return response.json();
    });
    $('#period').textContent = data.daily.length ? `${dateLabel(data.daily[0].date)} — ${dateLabel(data.daily.at(-1).date)}, 2026` : 'No usage data';
    $('#requests-value').textContent = number.format(data.totalRequests);
    $('#requests-note').textContent = `${number.format(data.recordsUsed)} valid daily records included`;
    $('#error-value').textContent = `${data.errorRate.toFixed(2)}%`;
    $('#latency-value').textContent = data.p95WeightedAverageMs === null ? 'Unavailable' : `${Math.round(data.p95WeightedAverageMs).toLocaleString('en-US')} ms`;
    $('#row-count').textContent = `${data.daily.length} days`;
    $('#table-caption').textContent = serviceFilter.value === 'all' ? 'Daily usage across all services' : `Daily usage for ${serviceFilter.value}`;
    const dailyLatencyLabel = serviceFilter.value === 'all' ? 'Highest service-level daily P95' : 'Service-level daily P95';
    $('#table-latency-label').textContent = dailyLatencyLabel;
    $('#chart-latency-label').textContent = dailyLatencyLabel;
  const qualityIssues = data.missingRecords + data.excludedConflictGroups + data.exactDuplicateGroups + data.dataQuality.invalidRows.length + data.dataQuality.warnings.length;
    const banner = $('#data-banner');
    banner.hidden = !qualityIssues;
    banner.textContent = qualityIssues ? `${qualityIssues} data quality issue${qualityIssues === 1 ? '' : 's'} in this view. Affected records are called out below and excluded from impacted rollups.` : '';
    renderChart(data.daily);
    renderTable(data.daily);
    renderQuality(data);
  } catch (error) { showError(error.message); }
}

function renderChart(days) {
  const values = days.map((day) => day.requests ?? 0);
  const max = Math.max(1, ...values);
  const linePositions = days.map((day) => day.p95_ms).filter((value) => value !== null);
  const maxLatency = Math.max(1, ...linePositions);
  $('#chart').innerHTML = days.map((day) => {
    const height = day.requests === null ? 2 : Math.max(3, day.requests / max * 78);
    const latencyBottom = day.p95_ms === null ? 0 : Math.max(3, day.p95_ms / maxLatency * 77);
    const dailyLatencyLabel = serviceFilter.value === 'all' ? 'Highest service-level daily P95' : 'Service-level daily P95';
    const title = day.requests === null ? `${day.date}: ${day.status === 'conflict' ? 'Conflicting data' : 'No data'}` : `${day.date}: ${number.format(day.requests)} requests, ${day.status === 'partial' ? 'partial data, ' : ''}${day.p95_ms === null ? 'latency unavailable' : `${day.p95_ms} ms ${dailyLatencyLabel}`}`;
    return `<div class="chart-column"><div class="chart-bar" title="${escapeHtml(title)}" style="height:${height}%"></div>${day.p95_ms === null ? '' : `<i class="chart-line" title="${escapeHtml(dailyLatencyLabel)}: ${day.p95_ms} ms" style="bottom:${latencyBottom}%"></i>`}</div>`;
  }).join('');
  const dailyLatencyLabel = serviceFilter.value === 'all' ? 'highest service-level daily P95' : 'service-level daily P95';
  $('#chart').setAttribute('aria-label', `Daily requests from ${days[0]?.date ?? 'unknown'} to ${days.at(-1)?.date ?? 'unknown'}; bars show requests and purple markers show ${dailyLatencyLabel}.`);
  $('#axis-start').textContent = days.length ? dateLabel(days[0].date) : '—';
  $('#axis-end').textContent = days.length ? dateLabel(days.at(-1).date) : '—';
}

function renderTable(days) {
  $('#daily-rows').innerHTML = days.map((day) => {
    const statusText = { ok: 'Complete', missing: 'No data', partial: 'Partial data', conflict: 'Conflicting data', 'latency-unavailable': 'P95 unavailable' }[day.status];
    const badgeClass = { ok: 'badge-ok', missing: 'badge-missing', partial: 'badge-missing', conflict: 'badge-conflict', 'latency-unavailable': 'badge-unavailable' }[day.status];
    const errorRate = day.requests ? `${(day.errors / day.requests * 100).toFixed(2)}%` : '—';
    return `<tr><td class="date-cell">${dateLabel(day.date)}</td><td class="number-cell">${day.requests === null ? '—' : number.format(day.requests)}</td><td class="number-cell ${day.requests && day.errors / day.requests > .01 ? 'rate-high' : 'rate-good'}">${errorRate}</td><td class="number-cell ${day.p95_ms > 500 ? 'latency-high' : ''}">${day.p95_ms === null ? '—' : `${number.format(day.p95_ms)} ms`}</td><td><span class="badge ${badgeClass}">${statusText}</span></td></tr>`;
  }).join('');
}

function renderQuality(data) {
  const notes = [];
  if (data.exactDuplicateGroups) notes.push(`${data.exactDuplicateGroups} exact duplicate group${data.exactDuplicateGroups === 1 ? '' : 's'} detected. The repeated row is ignored in metrics.`);
  if (data.excludedConflictGroups) notes.push(`${data.excludedConflictGroups} conflicting date/service group${data.excludedConflictGroups === 1 ? '' : 's'} excluded from metrics. Source values are retained:`);
  if (data.missingRecords) notes.push(`${data.missingRecords} expected service-day record${data.missingRecords === 1 ? '' : 's'} missing. Missing values remain unknown, not zero.`);
  if (data.latencyRowsUnavailable) notes.push(`${data.latencyRowsUnavailable} included daily record${data.latencyRowsUnavailable === 1 ? '' : 's'} has null P95 latency; it is excluded from the latency metric only.`);
  if (data.dataQuality.invalidRows.length) notes.push(`${data.dataQuality.invalidRows.length} invalid row${data.dataQuality.invalidRows.length === 1 ? '' : 's'} excluded: ${data.dataQuality.invalidRows.map((row) => `row ${row.index + 1} (${row.reason})`).join('; ')}.`);
  if (data.dataQuality.warnings.length) notes.push(`${data.dataQuality.warnings.length} cost value${data.dataQuality.warnings.length === 1 ? '' : 's'} below zero flagged; source rows are retained. Cost is not included in dashboard rollups.`);
  $('#quality').innerHTML = notes.length ? `<details><summary>Data quality · ${notes.length} note${notes.length === 1 ? '' : 's'}</summary><ul>${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>${data.conflicts.length ? `<div class="table-scroll"><table><thead><tr><th>DATE</th><th>SERVICE AS PROVIDED</th><th>REGION</th><th>REQUESTS</th><th>ERRORS</th><th>DAILY P95</th><th>COST</th></tr></thead><tbody>${data.conflicts.flatMap((group) => group.rows.map((row) => `<tr><td>${escapeHtml(row.date)}</td><td>${escapeHtml(row.service)}</td><td>${escapeHtml(row.region)}</td><td>${number.format(row.requests)}</td><td>${number.format(row.errors)}</td><td>${row.p95_ms === null ? 'Unavailable' : `${number.format(row.p95_ms)} ms`}</td><td>$${Number(row.cost_usd).toFixed(2)}</td></tr>`)).join('')}</tbody></table></div>` : ''}</details>` : '';
}

function showError(message) {
  $('#daily-rows').innerHTML = `<tr><td colspan="5" class="error-state">${escapeHtml(message)}. Refresh to try again.</td></tr>`;
}

init();
