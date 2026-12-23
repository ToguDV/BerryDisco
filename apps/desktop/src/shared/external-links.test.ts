import { describe, expect, it } from 'vitest';
import {
  httpsOrigin,
  isAllowedEnrichmentLinkUrl,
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


describe('isAllowedEnrichmentLinkUrl', () => {
  it('accepts the curated enrichment hosts over http or https', () => {
    for (const url of [
      'https://en.wikipedia.org/wiki/Aphex_Twin',
      'https://www.wikidata.org/wiki/Q1234',
      'https://www.discogs.com/artist/1234',
      'https://open.spotify.com/artist/1234',
      'https://www.youtube.com/@aphextwin',
      'https://www.instagram.com/aphextwin',
      'https://www.facebook.com/aphextwin',
      'https://x.com/aphextwin',
      'https://www.tiktok.com/@aphextwin',
      'https://music.apple.com/artist/1',
      'https://www.deezer.com/artist/1',
      'https://tidal.com/artist/1',
      'https://soundcloud.com/aphextwin',
      'https://aphextwin.bandcamp.com/',
    ]) {
      expect(isAllowedEnrichmentLinkUrl(url), url).toBe(true);
    }
    expect(isAllowedEnrichmentLinkUrl('http://en.wikipedia.org/wiki/Aphex_Twin')).toBe(true);
  });

  it('rejects arbitrary hosts, look-alikes, credentials, other schemes and ports', () => {
    for (const url of [
      'https://example.com/',
      'https://en.wikipedia.org.evil.test/wiki/Aphex_Twin',
      'https://notwikipedia.org/',
      'http://www.aphextwin.com/',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://user:pass@en.wikipedia.org/wiki/Aphex_Twin',
      'https://en.wikipedia.org:8443/wiki/Aphex_Twin',
      '',
      'not a url',
    ]) {
      expect(isAllowedEnrichmentLinkUrl(url), url).toBe(false);
    }
  });
});
