import { apiBaseUrlOf, parseServerOrigin } from './serverOrigin';

describe('parseServerOrigin', () => {
  it('keeps scheme, host and port only', () => {
    expect(parseServerOrigin('https://pi5.lan/berrydisco?x=1#top')).toEqual({
      origin: 'https://pi5.lan',
      apiBaseUrl: 'https://pi5.lan/api/v1',
    });
    expect(parseServerOrigin('http://127.0.0.1:8080/')).toEqual({
      origin: 'http://127.0.0.1:8080',
      apiBaseUrl: 'http://127.0.0.1:8080/api/v1',
    });
  });

  it('trims whitespace', () => {
    expect(parseServerOrigin('  https://pi5.lan  ')?.origin).toBe('https://pi5.lan');
  });

  it('refuses anything that is not an http(s) URL with a host', () => {
    for (const input of ['', '   ', 'pi5.lan', 'ftp://pi5.lan', 'https://', 'not a url']) {
      expect(parseServerOrigin(input)).toBeNull();
    }
  });

  it('never carries a trailing slash into equality', () => {
    expect(parseServerOrigin('https://pi5.lan/')?.origin).toBe('https://pi5.lan');
    expect(apiBaseUrlOf('https://pi5.lan/')).toBe('https://pi5.lan/api/v1');
    expect(apiBaseUrlOf(null)).toBeNull();
  });
});
