import { describe, expect, it } from 'vitest';
import { createApiMetrics, MetricsRegistry } from './metrics.js';

describe('MetricsRegistry', () => {
  it('renders counters with sorted, escaped labels', () => {
    const metrics = new MetricsRegistry();
    metrics.defineCounter('berrydisco_test_total', 'A test counter.');
    metrics.increment('berrydisco_test_total', { status: '200', route: '/api/v1/tracks' });
    metrics.increment('berrydisco_test_total', { status: '200', route: '/api/v1/tracks' });
    expect(metrics.render()).toBe(
      [
        '# HELP berrydisco_test_total A test counter.',
        '# TYPE berrydisco_test_total counter',
        'berrydisco_test_total{route="/api/v1/tracks",status="200"} 2',
        '',
      ].join('\n'),
    );
  });

  it('escapes quotes, backslashes and newlines in label values', () => {
    const metrics = new MetricsRegistry();
    metrics.defineGauge('berrydisco_test', 'help');
    metrics.setGauge('berrydisco_test', { reason: 'a"b\\c\nd' }, 1);
    expect(metrics.render()).toContain('reason="a\\"b\\\\c\\nd"');
  });

  it('renders cumulative histogram buckets, sum and count', () => {
    const metrics = new MetricsRegistry();
    metrics.defineHistogram('berrydisco_test_seconds', 'help', [0.1, 1]);
    metrics.observe('berrydisco_test_seconds', { method: 'GET' }, 0.05);
    metrics.observe('berrydisco_test_seconds', { method: 'GET' }, 0.5);
    metrics.observe('berrydisco_test_seconds', { method: 'GET' }, 4);
    const text = metrics.render();
    expect(text).toContain('berrydisco_test_seconds_bucket{le="0.1",method="GET"} 1');
    expect(text).toContain('berrydisco_test_seconds_bucket{le="1",method="GET"} 2');
    expect(text).toContain('berrydisco_test_seconds_bucket{le="+Inf",method="GET"} 3');
    expect(text).toContain('berrydisco_test_seconds_sum{method="GET"} 4.55');
    expect(text).toContain('berrydisco_test_seconds_count{method="GET"} 3');
  });

  it('is deterministic regardless of insertion order', () => {
    const first = new MetricsRegistry();
    const second = new MetricsRegistry();
    for (const metrics of [first, second]) {
      metrics.defineCounter('berrydisco_test_total', 'help');
    }
    first.increment('berrydisco_test_total', { b: '2', a: '1' });
    first.increment('berrydisco_test_total', { b: '1', a: '2' });
    second.increment('berrydisco_test_total', { b: '1', a: '2' });
    second.increment('berrydisco_test_total', { b: '2', a: '1' });
    expect(first.render()).toBe(second.render());
  });

  it('rejects unknown family names instead of silently dropping a metric', () => {
    const metrics = new MetricsRegistry();
    expect(() => metrics.increment('berrydisco_missing_total')).toThrow(/unknown counter/);
    expect(() => metrics.observe('berrydisco_missing_seconds', {}, 1)).toThrow(/unknown histogram/);
  });

  it('registers the documented v1 families with the documented request buckets', () => {
    const metrics = createApiMetrics();
    metrics.observe('berrydisco_http_request_duration_seconds', { method: 'GET', route: '/x' }, 0.01);
    const text = metrics.render();
    for (const name of [
      'berrydisco_http_requests_total',
      'berrydisco_http_request_duration_seconds',
      'berrydisco_http_response_bytes_total',
      'berrydisco_stream_bytes_total',
      'berrydisco_stream_range_requests_total',
      'berrydisco_imports_total',
      'berrydisco_queue_depth',
      'berrydisco_jobs_in_flight',
      'berrydisco_library_tracks',
      'berrydisco_inbox_bytes',
      'berrydisco_db_pool_connections',
      'berrydisco_ready',
    ]) {
      expect(text).toContain(`# HELP ${name} `);
      expect(text).toContain(`# TYPE ${name} `);
    }
    expect(text).toContain('# TYPE berrydisco_http_request_duration_seconds histogram');
    for (const bucket of ['0.005', '0.01', '0.025', '0.05', '0.1', '0.25', '0.5', '1', '2.5', '5']) {
      expect(text).toContain(`le="${bucket}"`);
    }
  });
});
