# Service Usage Dashboard

A small full-stack dashboard for the ID8NXT take-home assignment. It uses the provided JSON file as its data source, a dependency-free Node.js API, and a responsive browser frontend.

## Run it

Requires Node.js 18 or newer. From the project root, run:

```sh
node server.mjs
```

Open [http://localhost:3000](http://localhost:3000). To use a different port, set `PORT` before starting the server.

Run the data handling tests with:

```sh
node --test test/data.test.mjs
```

## Project structure

```text
.
├── public/
│   ├── app.js              # Dashboard rendering and service filter
│   ├── index.html
│   └── styles.css
├── test/
│   └── data.test.mjs       # Synthetic and supplied-data checks
├── service-usage.json      # Provided 30-day source data
├── server.mjs              # Validation, aggregation, and HTTP API
└── README.md
```

## API

- `GET /api/health` — process health.
- `GET /api/services` — available service names, normalized for casing.
- `GET /api/usage?service=all` — dashboard summary and daily rows. Pass an exact service name to filter, for example `?service=search`.

The server validates record fields and numeric ranges when loading the JSON. Invalid records are reported and excluded. An exact duplicate row is counted once for metrics. Service names are matched case-insensitively. If multiple non-identical records have the same date and normalized service name, that whole date/service group is excluded from metric rollups and both source rows are returned for inspection. A missing service-day appears as “No data” when viewing that service, and as “Partial data” in the all-services view when other services have records for that date; it is never treated as zero. The API reads the source file on each request, so updates do not require a rebuild.

## Dashboard metrics

- **Total requests:** Sum of requests for valid, non-duplicate, non-conflicting records in the selected service view.
- **Error rate:** Total errors divided by total requests for those same records, expressed as a percentage. This is weighted by request volume.
- **Request-weighted average of daily P95 (overall KPI):** Average of the available service/day `p95_ms` values weighted by each row's request count. This is **not a true overall P95 percentile**, nor a combined daily percentile across services: the source contains service-level daily percentiles, not individual request timings or a mergeable latency distribution. Null daily latency is omitted from this calculation only.
- **Highest service-level daily P95 (all-services daily table and chart):** For each date, the displayed latency is the maximum `p95_ms` among services with valid data that day. It shows the slowest service-level P95, not an overall daily P95 across all services. When one service is selected, the daily table and chart instead show that service's own daily P95 directly from the source record.

The chart and daily table show daily requests and the latency measure named for the selected view. A null P95 appears as unavailable; a missing service-day is shown as “No data.” A conflicting day is marked “Conflicting data” and its source rows appear in the expandable data quality notes. The dashboard calls out negative cost values and retains the source rows; cost is not included in dashboard metrics.

## Design decisions

- A lightweight Node.js API and static frontend are sufficient for this small dashboard: the API serves the fixed dataset and the browser handles the dashboard UI without a frontend framework or runtime dependencies.
- No database is needed for a read-only dataset of 30 days and eight services. The API reads the JSON source directly on each request.
- Data-quality issues are surfaced so operators can see missing, null, duplicate, or conflicting values instead of having the application silently guess corrections. Exact duplicates are counted once, while conflicting records are excluded from rollups and retained for inspection.
- The latency KPI is labelled **Request-weighted average of daily P95** because it averages the supplied service/day P95 measurements weighted by request counts. It is not a true overall P95 percentile, which cannot be derived from these daily percentile summaries alone.

## Data quality identified in the supplied file

The file has 241 rows, 30 dates (October 1–30, 2026), and eight services; the intended complete grid would contain 240 service-days. Identified issues:

- An exact duplicate `payments-api` row on October 12. It is retained in source JSON and deduplicated for rollups.
- Two different October 19 payment rows, one named `payments-api` and one `Payments-API`. Names are normalized for filtering, but the conflicting group is excluded from summaries and both original values remain visible in the quality detail.
- No `web-gateway` record for October 19. It is shown as missing, not zero.
- Null `p95_ms` for `media-resize` on October 5 and `auth-api` on October 15. Requests and errors still count; these rows do not count toward latency.
- Negative `cost_usd` (-130.28) for `search` on October 9. It is flagged and retained in the raw source, but cost is outside the displayed metrics.
- High daily P95 values for `search` near the end of the period (up to 1,389 ms) and `reports` (above 1,000 ms) are retained as operational signals, not discarded as invalid values.

## Public repository notes

The project has no runtime dependencies and includes no credentials or environment secrets. The supplied assessment data is kept as the app's source dataset. Review its redistribution terms before publishing if they are not already covered by the assignment.
