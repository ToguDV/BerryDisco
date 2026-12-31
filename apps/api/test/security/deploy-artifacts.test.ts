/**
 * The shipped deployment surface is a control, not documentation: SECURITY.md §7.1
 * and DEPLOYMENT.md §3–§5 promise HSTS, no plaintext listener, unprivileged
 * containers and an unbuffered audio path. Nothing in the suite read
 * `deploy/Caddyfile` or `deploy/docker-compose.yml`, so the reverse proxy was only
 * ever exercised by a human — and on 2026-12-07 the shipped Caddyfile could not
 * start at all (`email {$ACME_EMAIL}` is a parse error when `ACME_EMAIL` is empty,
 * which is the LAN default), while a typo'd `tls {$CADDY_TLS}` had the same shape.
 *
 * These assertions are static on purpose: they run in CI with no Docker daemon,
 * and they fail on the class of change that breaks a deployment before the image
 * is ever pulled. The runtime half (TLS handshake, 206 through the proxy, restic
 * restore) is measured in DEPLOYMENT.md §12, not here.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = new URL('../../../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), 'utf8');

const caddyfile = read('deploy/Caddyfile');
const compose = parse(read('deploy/docker-compose.yml'), { merge: true }) as ComposeFile;
const envExample = read('.env.example');
const backup = read('deploy/backup.sh');

interface ComposeService {
  image?: string;
  build?: unknown;
  ports?: string[];
  read_only?: boolean;
  security_opt?: string[];
  cap_drop?: string[];
  cap_add?: string[];
  user?: string;
  profiles?: string[];
  stop_grace_period?: string;
  depends_on?: Record<string, { condition?: string }>;
  networks?: string[];
  healthcheck?: { test?: string[] };
  environment?: Record<string, string>;
  volumes?: string[];
}
interface ComposeFile {
  services: Record<string, ComposeService>;
  networks?: Record<string, { internal?: boolean }>;
}

/** Directive lines only: `#` comments are dropped and inline comments truncated. */
const caddyLines = caddyfile
  .split('\n')
  .map((line) => line.replace(/\s+#.*$/, ''))
  .filter((line) => line.trim() !== '' && !line.trim().startsWith('#'));

const envVar = /\{\$([A-Z0-9_]+)(?::([^}]*))?\}/g;

describe('Caddyfile', () => {
  it('never ends a directive with an empty environment expansion', () => {
    // `email {$ACME_EMAIL}` with ACME_EMAIL empty becomes `email` and Caddy exits
    // with "wrong argument count". A placeholder used as the only argument must
    // carry a default, so it can never expand to nothing.
    const offenders = caddyLines.filter((line) => {
      const tokens = line.trim().split(/\s+/);
      if (tokens.length !== 2) return false;
      const match = /^\{\$([A-Z0-9_]+)\}$/.exec(tokens[1]!);
      return match !== null;
    });
    expect(offenders, `a bare {$VAR} argument cannot expand to nothing:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('enables TLS explicitly for both issuers', () => {
    expect(caddyfile).toMatch(/^\ttls \{\$CADDY_TLS:internal\}$/m);
  });

  it('names only environment variables that .env.example ships', () => {
    const used = new Set([...caddyfile.matchAll(envVar)].map((match) => match[1]!));
    expect([...used].sort()).toEqual(['CADDY_DOMAIN', 'CADDY_TLS']);
    for (const name of used) {
      expect(envExample, `${name} is not documented in .env.example`).toMatch(
        new RegExp(`^${name}=`, 'm'),
      );
    }
  });

  it('sends HSTS and hides the server banner', () => {
    expect(caddyfile).toContain(
      'Strict-Transport-Security "max-age=31536000; includeSubDomains"',
    );
    expect(caddyfile).toMatch(/^\t\t-Server$/m);
  });

  it('never compresses audio and never buffers it', () => {
    expect(caddyfile).toMatch(/@compressible not \{/);
    expect(caddyfile).toMatch(/header Content-Type audio\/\*/);
    expect(caddyfile).toMatch(/encode @compressible zstd gzip/);
    expect(caddyfile.match(/flush_interval -1/g)).toHaveLength(2);
  });

  it('routes the chunked upload and the multipart import through the body limit', () => {
    const matcher = /@uploads path (.+)$/m.exec(caddyfile);
    expect(matcher, '@uploads matcher missing').not.toBeNull();
    // A chunk PUT is /api/v1/uploads/{id}/chunks/{index}: a prefix match on
    // /api/v1/uploads/* is what keeps a 2 GB file from being cut off mid-transfer.
    expect(matcher![1]).toContain('/api/v1/uploads/*');
    expect(matcher![1]).toContain('/api/v1/imports');
    const limit = /max_size (\d+)MB/.exec(caddyfile);
    expect(limit, 'request_body max_size missing').not.toBeNull();
    expect(Number(limit![1])).toBeGreaterThanOrEqual(2048);
  });

  it('passes both streaming routes through the no-buffer proxy', () => {
    const stream = /@stream path (.+)$/m.exec(caddyfile);
    expect(stream, '@stream matcher missing').not.toBeNull();
    expect(stream![1]).toContain('/api/v1/tracks/*/stream');
    expect(stream![1]).toContain('/api/v1/tracks/*/download');
  });
});

describe('docker-compose.yml', () => {
  it('runs api and worker unprivileged and read-only', () => {
    for (const name of ['api', 'worker'] as const) {
      const service = compose.services[name]!;
      expect(service.read_only, `${name}.read_only`).toBe(true);
      expect(service.security_opt, `${name}.security_opt`).toContain('no-new-privileges:true');
      expect(service.cap_drop, `${name}.cap_drop`).toContain('ALL');
      expect(service.user, `${name}.user`).toBeDefined();
    }
  });

  it('publishes the API on loopback only and the database nowhere', () => {
    const ports = compose.services.api!.ports ?? [];
    expect(ports.length).toBeGreaterThan(0);
    for (const port of ports) expect(port.startsWith('127.0.0.1:'), port).toBe(true);
    expect(compose.services.postgres!.ports).toBeUndefined();
  });

  it('keeps postgres off the internet-facing network', () => {
    expect(compose.networks!.dbnet!.internal).toBe(true);
    expect(compose.services.postgres!.networks).toEqual(['dbnet']);
    expect(compose.services.api!.networks).toContain('dbnet');
    expect(compose.services.api!.networks).toContain('app');
  });

  it('starts the worker only after the API is healthy (migrations ran)', () => {
    expect(compose.services.worker!.depends_on!.api!.condition).toBe('service_healthy');
    expect(compose.services.worker!.depends_on!.postgres!.condition).toBe('service_healthy');
  });

  it('uses the unauthenticated liveness probe as the container healthcheck', () => {
    const test = (compose.services.api!.healthcheck?.test ?? []).join(' ');
    expect(test).toContain('/api/v1/health');
    expect(test).not.toContain('/health/ready');
  });

  it('keeps the audio path alive for long requests', () => {
    expect(compose.services.api!.stop_grace_period).toBe('30s');
  });

  it('keeps the opt-in slskd companion unpublished, hardened and share-free', () => {
    const slskd = compose.services.slskd!;
    expect(slskd.profiles).toEqual(['soulseek']);
    expect(slskd.ports).toBeUndefined();
    expect(slskd.security_opt).toContain('no-new-privileges:true');
    expect(slskd.cap_drop).toContain('ALL');
    expect(slskd.networks).toEqual(['app']);
    expect(slskd.environment?.SLSKD_HEADLESS).toBe('true');
    expect(slskd.environment?.SLSKD_SHARED_DIR).toBeUndefined();
    expect(slskd.volumes?.some((volume) => volume.endsWith(':/downloads'))).toBe(true);
  });

  it('gates Caddy behind a profile and gives it only the bind capability back', () => {
    const caddy = compose.services.caddy!;
    expect(caddy.profiles).toEqual(['tls']);
    expect(caddy.cap_add).toEqual(['NET_BIND_SERVICE']);
    expect(caddy.depends_on!.api!.condition).toBe('service_healthy');
  });
});

describe('backup.sh', () => {
  it('pins the restic image so a backup cannot change behaviour on its own', () => {
    expect(backup).toMatch(/RESTIC_IMAGE="\$\{RESTIC_IMAGE:-restic\/restic:\d+\.\d+\.\d+\}"/);
  });

  it('streams the dump instead of staging it on the host', () => {
    // DEPLOYMENT.md §9: "the dump goes through stdin so a 500 MB database does
    // not need 500 MB free at 03:30". A temp file here would be a silent regression.
    expect(backup).toContain('| restic_run backup --stdin --stdin-filename berrydisco.dump');
    expect(backup).not.toMatch(/pg_dump[^\n]*> *"?\/(tmp|var\/tmp)\//);
  });

  it('reads host knobs before sourcing the container environment', () => {
    // .env sets DATA_DIR=/data (a path inside the image); sourcing it first made
    // every host-side path resolve to /data, which does not exist on the host.
    const sourceAt = backup.indexOf('source .env');
    const captureAt = backup.indexOf('HOST_DATA_DIR=');
    expect(captureAt).toBeGreaterThan(-1);
    expect(captureAt).toBeLessThan(sourceAt);
  });

  it('excludes the disposable trees from the library snapshot', () => {
    expect(backup).toContain('--exclude-caches');
    expect(backup).not.toMatch(/backup "\$DATA_DIR"(?!\/library)/);
  });
});
