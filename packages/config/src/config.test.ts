import { describe, expect, it } from 'vitest';
import { loadConfig } from './index.js';

/**
 * `METRICS_ENABLED` is off by default and an enabled endpoint without a token is
 * a boot failure, not an open `/metrics` (`docs/SECURITY.md` §10, ADR-0011).
 */
const baseEnv = {
  DATABASE_URL: 'postgres://berrydisco:hunter2@localhost:5432/berrydisco',
  JWT_SECRET: 'x'.repeat(48),
  ADMIN_EMAIL: 'owner@example.test',
} as NodeJS.ProcessEnv;

describe('metrics configuration', () => {
  it('is off by default and needs no token', () => {
    const config = loadConfig(baseEnv);
    expect(config.METRICS_ENABLED).toBe(false);
    expect(config.METRICS_TOKEN).toBeUndefined();
  });

  it('treats an empty METRICS_TOKEN as unset while metrics are off', () => {
    // `.env.example` ships `METRICS_TOKEN=`, which docker compose passes as an
    // empty string. Rejecting that would make the default install fail to boot.
    const config = loadConfig({ ...baseEnv, METRICS_TOKEN: '' });
    expect(config.METRICS_TOKEN).toBeUndefined();
  });

  it('refuses to enable metrics without a token', () => {
    expect(() => loadConfig({ ...baseEnv, METRICS_ENABLED: 'true' })).toThrow(/METRICS_TOKEN/);
  });

  it('accepts enabled metrics with a 32-byte token', () => {
    const config = loadConfig({
      ...baseEnv,
      METRICS_ENABLED: 'true',
      METRICS_TOKEN: 'm'.repeat(32),
    });
    expect(config.METRICS_ENABLED).toBe(true);
    expect(config.METRICS_TOKEN).toBe('m'.repeat(32));
  });

  it('rejects a short or placeholder token', () => {
    expect(() =>
      loadConfig({ ...baseEnv, METRICS_ENABLED: '1', METRICS_TOKEN: 'short' }),
    ).toThrow(/METRICS_TOKEN/);
    expect(() =>
      loadConfig({ ...baseEnv, METRICS_ENABLED: '1', METRICS_TOKEN: `change-me-${'m'.repeat(32)}` }),
    ).toThrow(/placeholder/);
  });
});
