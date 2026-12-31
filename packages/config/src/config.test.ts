import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { DEFAULT_ENRICHMENT_CONTACT, loadConfig } from './index.js';

/**
 * `METRICS_ENABLED` is off by default and an enabled endpoint without a token is
 * a boot failure, not an open `/metrics` (`docs/SECURITY.md` §10, ADR-0011).
 */
const baseEnv = {
  DATABASE_URL: 'postgres://berrydisco:hunter2@localhost:5432/berrydisco',
  JWT_SECRET: 'x'.repeat(48),
  ADMIN_EMAIL: 'owner@example.test',
} as NodeJS.ProcessEnv;

describe('analysis window configuration', () => {
  it('defaults to the loudest 20 s window (ADR-0012 amendment)', () => {
    const config = loadConfig(baseEnv);
    expect(config.ANALYSIS_WINDOW_SECONDS).toBe(20);
    expect(config.analysisWindowSeconds).toBe(20);
  });

  it('accepts an operator window, including 300 for whole-decode behaviour', () => {
    expect(loadConfig({ ...baseEnv, ANALYSIS_WINDOW_SECONDS: '120' }).analysisWindowSeconds).toBe(120);
    expect(loadConfig({ ...baseEnv, ANALYSIS_WINDOW_SECONDS: '300' }).analysisWindowSeconds).toBe(300);
  });

  it('rejects windows the estimators cannot summarise or the decode cap cannot serve', () => {
    expect(() => loadConfig({ ...baseEnv, ANALYSIS_WINDOW_SECONDS: '9' })).toThrow(/ANALYSIS_WINDOW_SECONDS/);
    expect(() => loadConfig({ ...baseEnv, ANALYSIS_WINDOW_SECONDS: '301' })).toThrow(/ANALYSIS_WINDOW_SECONDS/);
  });
});

describe('enrichment configuration', () => {
  it('is on by default with the project contact, and empty falls back to it (ADR-0026)', () => {
    const config = loadConfig(baseEnv);
    expect(config.enableEnrichment).toBe(true);
    expect(config.enrichmentContact).toBe(DEFAULT_ENRICHMENT_CONTACT);
    expect(loadConfig({ ...baseEnv, ENRICHMENT_CONTACT: '' }).enrichmentContact).toBe(
      DEFAULT_ENRICHMENT_CONTACT,
    );
    expect(loadConfig({ ...baseEnv, ENRICHMENT_CONTACT: '   ' }).enrichmentContact).toBe(
      DEFAULT_ENRICHMENT_CONTACT,
    );
  });

  it('can be disabled with ENABLE_ENRICHMENT=false', () => {
    const config = loadConfig({ ...baseEnv, ENABLE_ENRICHMENT: 'false' });
    expect(config.enableEnrichment).toBe(false);
    expect(config.enrichmentContact).toBe(DEFAULT_ENRICHMENT_CONTACT);
  });

  it('refuses a placeholder contact when enrichment is enabled', () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        ENABLE_ENRICHMENT: 'true',
        ENRICHMENT_CONTACT: 'admin@example.com',
      }),
    ).toThrow(/placeholder/);
  });

  it('accepts enabled enrichment with a real contact and trims it', () => {
    const config = loadConfig({
      ...baseEnv,
      ENABLE_ENRICHMENT: 'true',
      ENRICHMENT_CONTACT: '  ops@berrydisco.app  ',
    });
    expect(config.enableEnrichment).toBe(true);
    expect(config.enrichmentContact).toBe('ops@berrydisco.app');
  });

  it('rejects contacts with CR/LF, control or non-printable characters', () => {
    for (const contact of [
      'ops@berrydisco.app\nX-Injected: 1',
      'ops@berrydisco.app\r',
      'ops@berrydisco.app\x00',
      'ops@berrydisco.app\t',
      'ops@berrydisco.app\x7f',
      'ops@berrydisco.app é',
    ]) {
      expect(
        () =>
          loadConfig({
            ...baseEnv,
            ENABLE_ENRICHMENT: 'true',
            ENRICHMENT_CONTACT: contact,
          }),
        JSON.stringify(contact),
      ).toThrow(/ENRICHMENT_CONTACT/);
    }
    expect(() => loadConfig({ ...baseEnv, ENRICHMENT_CONTACT: 'line\nbreak' })).toThrow(
      /ENRICHMENT_CONTACT/,
    );
  });
});

describe('lyrics configuration (ADR-0032)', () => {
  it('is on by default', () => {
    const config = loadConfig(baseEnv);
    expect(config.enableLyrics).toBe(true);
    expect(config.ENABLE_LYRICS).toBe(true);
  });

  it('can be disabled with ENABLE_LYRICS=false', () => {
    const config = loadConfig({ ...baseEnv, ENABLE_LYRICS: 'false' });
    expect(config.enableLyrics).toBe(false);
  });

  it('rejects a value that is not a boolean', () => {
    expect(() => loadConfig({ ...baseEnv, ENABLE_LYRICS: 'sometimes' })).toThrow(/ENABLE_LYRICS/);
  });
});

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

describe('soulseek configuration (ADR-0031)', () => {
  it('is off by default and needs no companion settings', () => {
    const config = loadConfig(baseEnv);
    expect(config.soulseekEnabled).toBe(false);
    expect(config.soulseekBaseUrl).toBeUndefined();
    expect(config.soulseekApiKey).toBeUndefined();
    expect(config.soulseekDownloadsDir).toBe(resolve(config.dataDir, 'soulseek/downloads'));
  });

  it('accepts an empty template value for the optional settings while disabled', () => {
    const config = loadConfig({
      ...baseEnv,
      SOULSEEK_BASE_URL: '',
      SOULSEEK_API_KEY: '',
      SOULSEEK_DOWNLOADS_DIR: '',
    });
    expect(config.soulseekEnabled).toBe(false);
  });

  it('requires an http(s) base URL when enabled and trims trailing slashes', () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        SOULSEEK_ENABLED: 'true',
        SOULSEEK_API_KEY: 'k'.repeat(24),
      }),
    ).toThrow(/SOULSEEK_BASE_URL/);
    expect(() =>
      loadConfig({
        ...baseEnv,
        SOULSEEK_ENABLED: 'true',
        SOULSEEK_BASE_URL: 'http://slskd:5030',
      }),
    ).toThrow(/SOULSEEK_API_KEY/);
    expect(() =>
      loadConfig({
        ...baseEnv,
        SOULSEEK_ENABLED: 'true',
        SOULSEEK_BASE_URL: 'ftp://slskd:5030',
        SOULSEEK_API_KEY: 'k'.repeat(24),
      }),
    ).toThrow(/SOULSEEK_BASE_URL/);
    expect(() =>
      loadConfig({
        ...baseEnv,
        SOULSEEK_ENABLED: 'true',
        SOULSEEK_BASE_URL: 'http://user:pass@slskd:5030',
        SOULSEEK_API_KEY: 'k'.repeat(24),
      }),
    ).toThrow(/credentials/);
    const config = loadConfig({
      ...baseEnv,
      SOULSEEK_ENABLED: 'true',
      SOULSEEK_BASE_URL: 'http://slskd:5030/',
      SOULSEEK_API_KEY: 'k'.repeat(24),
      SOULSEEK_DOWNLOADS_DIR: '/mnt/slskd/downloads',
    });
    expect(config.soulseekEnabled).toBe(true);
    expect(config.soulseekBaseUrl).toBe('http://slskd:5030');
    expect(config.soulseekApiKey).toBe('k'.repeat(24));
    expect(config.soulseekDownloadsDir).toBe('/mnt/slskd/downloads');
  });

  it('refuses a placeholder API key when enabled', () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        SOULSEEK_ENABLED: 'true',
        SOULSEEK_BASE_URL: 'http://slskd:5030',
        SOULSEEK_API_KEY: 'change-me-0123456789abcdef',
      }),
    ).toThrow(/placeholder/);
  });
});
