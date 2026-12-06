import { describe, expect, it } from 'vitest';
import {
  httpsOrigin,
  isAllowedExternalUrl,
  isAppUrl,
  isTrustedRendererUrl,
} from './external-links.js';

const APP_ORIGINS = ['app://berrydisco', 'http://localhost:5173'];
const SERVER_ORIGINS = ['https://music.example.com'];

describe('isAllowedExternalUrl', () => {
  it('accepts a path on the configured server origin', () => {
    expect(isAllowedExternalUrl('https://music.example.com/tracks/1', SERVER_ORIGINS)).toBe(true);
    expect(isAllowedExternalUrl('https://music.example.com', SERVER_ORIGINS)).toBe(true);
  });

  it('rejects every other host, including look-alikes', () => {
    for (const url of [
      'https://evil.example.org/',
      'https://music.example.com.evil.example.org/',
      'https://example.com/',
      'https://berrydisco-music.example.com/',
    ]) {
      expect(isAllowedExternalUrl(url, SERVER_ORIGINS), url).toBe(false);
    }
  });

  it('rejects every scheme except https, and any URL carrying credentials', () => {
    for (const url of [
      'http://music.example.com/',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'berrystream://x',
      'https://user:pass@music.example.com/',
      'https://music.example.com:8443/',
    ]) {
      expect(isAllowedExternalUrl(url, SERVER_ORIGINS), url).toBe(false);
    }
  });

  it('rejects everything when no server is configured', () => {
    expect(isAllowedExternalUrl('https://music.example.com/', [])).toBe(false);
  });

  it('rejects unparsable and over-long input instead of truncating it', () => {
    expect(isAllowedExternalUrl('not a url', SERVER_ORIGINS)).toBe(false);
    expect(isAllowedExternalUrl('', SERVER_ORIGINS)).toBe(false);
    const long = `https://music.example.com/${'a'.repeat(4096)}`;
    expect(isAllowedExternalUrl(long, SERVER_ORIGINS)).toBe(false);
  });

  it('does not treat an allow-list entry with a path as an origin', () => {
    expect(isAllowedExternalUrl('https://music.example.com/x', ['https://music.example.com/app'])).toBe(
      true,
    );
    expect(httpsOrigin('https://music.example.com/app') ?? '').toBe('https://music.example.com');
  });
});

describe('isAppUrl', () => {
  it('accepts the packaged renderer and the dev server', () => {
    expect(isAppUrl('app://berrydisco/index.html', APP_ORIGINS)).toBe(true);
    expect(isAppUrl('app://berrydisco/index.html#/library', APP_ORIGINS)).toBe(true);
    expect(isAppUrl('http://localhost:5173/', APP_ORIGINS)).toBe(true);
  });

  it('rejects a foreign document, another host on the same scheme, and file://', () => {
    for (const url of [
      'https://example.com/',
      'app://evil/index.html',
      'file:///etc/passwd',
      'about:blank',
      '',
    ]) {
      expect(isAppUrl(url, APP_ORIGINS), url).toBe(false);
    }
  });

  it('is the IPC trust decision, so it never trusts file:// by prefix', () => {
    expect(isTrustedRendererUrl('file:///opt/berrydisco/out/renderer/index.html', APP_ORIGINS)).toBe(
      false,
    );
    expect(isTrustedRendererUrl('app://berrydisco/index.html', APP_ORIGINS)).toBe(true);
  });
});
