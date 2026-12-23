import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import type { AddressInfo } from 'node:net';
import type { ApiClient } from './api-client.js';
import { NetworkError, SignedOutError } from './api-client.js';
import { logger as defaultLogger, type Logger } from './logger.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FORWARDED_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'cache-control',
  'content-disposition',
  'last-modified',
] as const;

export interface StreamProxy {
  baseUrl: string;
  close(): Promise<void>;
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
  res.end('not found');
}

/**
 * Loopback-only media proxy. The renderer receives a per-session unguessable base
 * URL; the Authorization header, access token and upstream host stay in main.
 */
export async function startStreamProxy(api: ApiClient, logger: Logger = defaultLogger): Promise<StreamProxy> {
  const key = randomBytes(24).toString('hex');
  const prefix = `/${key}/`;

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (!url.pathname.startsWith(prefix)) return notFound(res);
      const rest = url.pathname.slice(prefix.length);
      const match = /^(stream|cover|artist-image|album-cover)\/([^/]+)$/.exec(rest);
      if (!match) return notFound(res);
      const kind = match[1];
      const mediaId = match[2];
      if (!mediaId || !UUID_RE.test(mediaId)) return notFound(res);
      if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(res);

      const headers: Record<string, string> = {};
      const range = req.headers.range;
      if (typeof range === 'string') headers.range = range;
      const inm = req.headers['if-none-match'];
      if (typeof inm === 'string') headers['if-none-match'] = inm;

      const upstream = await api.fetchMedia(
        kind === 'stream'
          ? req.method === 'HEAD'
            ? 'headTrackStream'
            : 'streamTrack'
          : kind === 'cover'
            ? 'getTrackCover'
            : kind === 'album-cover'
              ? 'getAlbumCover'
              : 'getArtistImage',
        mediaId,
        headers,
        req.method,
      );
      const status = upstream.status;
      res.statusCode = status;
      for (const name of FORWARDED_HEADERS) {
        const value = upstream.headers.get(name);
        if (value !== null) res.setHeader(name, value);
      }
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('cross-origin-resource-policy', 'cross-origin');

      if (req.method === 'HEAD' || !upstream.body) {
        res.end();
        return;
      }
      const stream = Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream);
      req.on('close', () => stream.destroy());
      stream.on('error', (error: unknown) => {
        // A body that breaks mid-stream used to be a silent truncated response: the renderer's
        // player showed a stall with nothing in the log to say why.
        logger.warn('stream.body.failed', { kind, trackId: mediaId, status, err: error });
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      stream.pipe(res);
    } catch (error) {
      if (error instanceof SignedOutError) {
        logger.info('stream.proxy.signed_out');
        res.writeHead(401, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
        res.end('signed out');
        return;
      }
      if (error instanceof NetworkError) {
        logger.warn('stream.proxy.upstream_unavailable', { code: error.code });
        res.writeHead(502, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
        res.end('upstream unavailable');
        return;
      }
      // The one branch that had no diagnosis at all: an unexpected throw served a bare 500 and
      // left nothing behind.
      logger.error('stream.proxy.failed', { err: error });
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      }
      res.end();
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo;
  const close = (): Promise<void> =>
    new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });

  return { baseUrl: `http://127.0.0.1:${address.port}/${key}`, close };
}
