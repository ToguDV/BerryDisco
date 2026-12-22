import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (event: unknown, candidate: unknown) => unknown;

const electron = vi.hoisted(() => {
  const handlers = new Map<string, Handler>();
  const opened: string[] = [];
  return {
    handlers,
    opened,
    ipcMain: {
      handle(channel: string, handler: Handler): void {
        handlers.set(channel, handler);
      },
    },
    shell: {
      openExternal: vi.fn(async (url: string) => {
        opened.push(url);
      }),
    },
  };
});

vi.mock('electron', () => ({
  ipcMain: electron.ipcMain,
  shell: electron.shell,
}));

import { registerExternalLinkHandler } from './links.js';
import { openExternalChannel } from '../shared/external-links.js';

const APP_ORIGIN = 'app://berrydisco/index.html';
const CONTEXT = {
  appOrigins: () => ['app://berrydisco'],
  serverOrigins: () => ['https://music.example.com'],
};

let handler: Handler;

beforeEach(() => {
  electron.handlers.clear();
  electron.opened.length = 0;
  electron.shell.openExternal.mockClear();
  registerExternalLinkHandler(CONTEXT);
  const registered = electron.handlers.get(openExternalChannel);
  if (!registered) throw new Error('external link handler was not registered');
  handler = registered;
});

function event(url: string): unknown {
  return { senderFrame: { url } };
}

describe('registerExternalLinkHandler (E7)', () => {
  it('opens the configured server origin and curated enrichment hosts from a trusted renderer', async () => {
    for (const url of [
      'https://music.example.com/tracks/1',
      'https://en.wikipedia.org/wiki/Aphex_Twin',
      'https://www.discogs.com/artist/1234',
      'https://aphextwin.bandcamp.com/',
    ]) {
      await expect(handler(event(APP_ORIGIN), url), url).resolves.toBe(true);
      expect(electron.opened.at(-1), url).toBe(url);
    }
    expect(electron.shell.openExternal).toHaveBeenCalledTimes(4);
  });

  it('refuses arbitrary hosts, look-alikes, untrusted senders and non-string input', async () => {
    const cases: Array<[string, unknown]> = [
      [APP_ORIGIN, 'https://evil.example/'],
      [APP_ORIGIN, 'http://www.aphextwin.com/'],
      [APP_ORIGIN, 'https://en.wikipedia.org.evil.test/wiki/Aphex_Twin'],
      [APP_ORIGIN, 'https://user:pass@en.wikipedia.org/wiki/Aphex_Twin'],
      [APP_ORIGIN, 'https://en.wikipedia.org:8443/wiki/Aphex_Twin'],
      [APP_ORIGIN, 'javascript:alert(1)'],
      ['https://evil.example/index.html', 'https://en.wikipedia.org/wiki/Aphex_Twin'],
      ['about:blank', 'https://music.example.com/'],
      [APP_ORIGIN, { url: 'https://en.wikipedia.org/wiki/Aphex_Twin' }],
      [APP_ORIGIN, null],
    ];
    for (const [sender, candidate] of cases) {
      await expect(handler(event(sender), candidate)).resolves.toBe(false);
    }
    expect(electron.opened).toEqual([]);
    expect(electron.shell.openExternal).not.toHaveBeenCalled();
  });
});
