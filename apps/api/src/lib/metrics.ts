/**
 * A hand-written Prometheus registry. No client library: the exposition format
 * is four lines of grammar and the alternative was a dependency plus an ADR
 * (AGENTS.md §3). The metric names are the contract in
 * `docs/ops/OBSERVABILITY.md` §6; if this file emits something else, one of the
 * two is a bug.
 *
 * The registry is per API instance (`AppContext.metrics`), not a module
 * singleton, so two harnesses in one test process cannot pollute each other.
 */

export type MetricLabels = Record<string, string>;

export const HTTP_DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

interface Series {
  labels: MetricLabels;
  value: number;
}

interface HistogramSeries {
  labels: MetricLabels;
  /** Non-cumulative counts per bucket; the last bucket is `+Inf` at render time. */
  buckets: number[];
  sum: number;
  count: number;
}

interface Family<T> {
  help: string;
  type: 'counter' | 'gauge' | 'histogram';
  series: Map<string, T>;
}

function seriesKey(labels: MetricLabels): string {
  return Object.keys(labels)
    .sort()
    .map((name) => `${name}=${labels[name]}`)
    .join('\u0000');
}

function escapeHelp(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function formatLabels(labels: MetricLabels): string {
  const names = Object.keys(labels).sort();
  if (names.length === 0) return '';
  return `{${names.map((name) => `${name}="${escapeLabel(labels[name] ?? '')}"`).join(',')}}`;
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toPrecision(12)));
}

export class MetricsRegistry {
  private readonly counters = new Map<string, Family<Series>>();
  private readonly gauges = new Map<string, Family<Series>>();
  private readonly histograms = new Map<string, Family<HistogramSeries> & { buckets: number[] }>();

  defineCounter(name: string, help: string): void {
    this.counters.set(name, { help, type: 'counter', series: new Map() });
  }

  defineGauge(name: string, help: string): void {
    this.gauges.set(name, { help, type: 'gauge', series: new Map() });
  }

  defineHistogram(name: string, help: string, buckets: number[]): void {
    this.histograms.set(name, {
      help,
      type: 'histogram',
      series: new Map(),
      buckets: [...buckets].sort((a, b) => a - b),
    });
  }

  increment(name: string, labels: MetricLabels = {}, value = 1): void {
    const family = this.counters.get(name);
    if (!family) throw new Error(`unknown counter ${name}`);
    const key = seriesKey(labels);
    const existing = family.series.get(key);
    if (existing) existing.value += value;
    else family.series.set(key, { labels: { ...labels }, value });
  }

  setGauge(name: string, labels: MetricLabels, value: number): void {
    const family = this.gauges.get(name);
    if (!family) throw new Error(`unknown gauge ${name}`);
    family.series.set(seriesKey(labels), { labels: { ...labels }, value });
  }

  /** Drops the series so a scrape can republish a series set derived from the DB. */
  clearSeries(name: string): void {
    const family = this.counters.get(name) ?? this.gauges.get(name);
    if (!family) throw new Error(`unknown metric ${name}`);
    family.series.clear();
  }

  observe(name: string, labels: MetricLabels, value: number): void {
    const family = this.histograms.get(name);
    if (!family) throw new Error(`unknown histogram ${name}`);
    const key = seriesKey(labels);
    let series = family.series.get(key);
    if (!series) {
      series = {
        labels: { ...labels },
        buckets: new Array<number>(family.buckets.length).fill(0),
        sum: 0,
        count: 0,
      };
      family.series.set(key, series);
    }
    series.sum += value;
    series.count += 1;
    const index = family.buckets.findIndex((bucket) => value <= bucket);
    if (index >= 0) series.buckets[index] = (series.buckets[index] ?? 0) + 1;
  }

  render(): string {
    const lines: string[] = [];
    for (const [name, family] of this.counters) this.renderSeries(lines, name, family);
    for (const [name, family] of this.gauges) this.renderSeries(lines, name, family);
    for (const [name, family] of this.histograms) {
      lines.push(`# HELP ${name} ${escapeHelp(family.help)}`);
      lines.push(`# TYPE ${name} histogram`);
      const series = [...family.series.values()].sort((a, b) =>
        seriesKey(a.labels).localeCompare(seriesKey(b.labels)),
      );
      for (const entry of series) {
        let cumulative = 0;
        family.buckets.forEach((bucket, index) => {
          cumulative += entry.buckets[index] ?? 0;
          lines.push(
            `${name}_bucket${formatLabels({ ...entry.labels, le: formatNumber(bucket) })} ${cumulative}`,
          );
        });
        lines.push(`${name}_bucket${formatLabels({ ...entry.labels, le: '+Inf' })} ${entry.count}`);
        lines.push(`${name}_sum${formatLabels(entry.labels)} ${formatNumber(entry.sum)}`);
        lines.push(`${name}_count${formatLabels(entry.labels)} ${entry.count}`);
      }
    }
    return lines.length > 0 ? `${lines.join('\n')}\n` : '';
  }

  private renderSeries(
    lines: string[],
    name: string,
    family: Family<Series>,
  ): void {
    lines.push(`# HELP ${name} ${escapeHelp(family.help)}`);
    lines.push(`# TYPE ${name} ${family.type}`);
    const series = [...family.series.values()].sort((a, b) =>
      seriesKey(a.labels).localeCompare(seriesKey(b.labels)),
    );
    for (const entry of series) {
      lines.push(`${name}${formatLabels(entry.labels)} ${formatNumber(entry.value)}`);
    }
  }
}

/**
 * The v1 families, registered up front so a scrape before any traffic still
 * advertises the names (Prometheus treats a missing family as absent, not as
 * zero). Families documented but not emitted yet are named in
 * `docs/ops/OBSERVABILITY.md` §6 rather than faked here.
 */
export function createApiMetrics(): MetricsRegistry {
  const metrics = new MetricsRegistry();
  metrics.defineCounter(
    'berrydisco_http_requests_total',
    'HTTP requests by templated route, method and status code.',
  );
  metrics.defineHistogram(
    'berrydisco_http_request_duration_seconds',
    'HTTP request duration by templated route and method.',
    HTTP_DURATION_BUCKETS,
  );
  metrics.defineCounter(
    'berrydisco_http_response_bytes_total',
    'Response bytes by templated route, from Content-Length (audio included; berrydisco_stream_bytes_total splits it by Range kind).',
  );
  metrics.defineCounter(
    'berrydisco_stream_bytes_total',
    'Audio bytes sent by the stream and download endpoints, partial (Range) or full.',
  );
  metrics.defineCounter(
    'berrydisco_stream_range_requests_total',
    'Audio requests by Range kind: full, range or invalid (416).',
  );
  metrics.defineCounter(
    'berrydisco_imports_total',
    'Import jobs by current status and error code, derived from import_jobs at scrape time.',
  );
  metrics.defineGauge('berrydisco_queue_depth', 'Queued jobs by queue, derived from import_jobs.');
  metrics.defineGauge(
    'berrydisco_jobs_in_flight',
    'Running jobs by queue, derived from import_jobs.',
  );
  metrics.defineGauge('berrydisco_library_tracks', 'Tracks in the index.');
  metrics.defineGauge('berrydisco_inbox_bytes', 'Bytes staged under data/inbox, cached 60 s.');
  metrics.defineGauge(
    'berrydisco_db_pool_connections',
    'Connections of this process by state, from pg_stat_activity.',
  );
  metrics.defineGauge('berrydisco_ready', '1 when the readiness checks pass, else 0.');
  return metrics;
}
