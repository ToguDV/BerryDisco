import { chmod } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, type Harness } from '../helpers.js';

type ReadinessBody = {
  status: string;
  checks: {
    database: { status: string; latencyMs?: number };
    jobs: { status: string; queued?: number };
    storage: { status: string };
  };
};

describe('health endpoints', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    if (!h) return;
    await chmod(h.dataDir, 0o700).catch(() => undefined);
    await h.close();
  });

  it('answers GET /health', async () => {
    const res = await call<{ status: string }>(h.baseUrl, 'GET', '/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('reports ready with the documented checks shape', async () => {
    const res = await call<ReadinessBody>(h.baseUrl, 'GET', '/health/ready', { token });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.checks.database.status).toBe('up');
    expect(res.body.checks.jobs).toMatchObject({ status: 'up', queued: expect.any(Number) });
    expect(res.body.checks.storage.status).toBe('up');
    // Exact keys (A6): the ServiceUnavailable/readiness example must not invent
    // latencyMs on a down database or writable on storage.
    expect(Object.keys(res.body).sort()).toEqual(['checks', 'status', 'time', 'version']);
    expect(Object.keys(res.body.checks).sort()).toEqual(['database', 'jobs', 'storage']);
    expect(Object.keys(res.body.checks.database).sort()).toEqual(['latencyMs', 'status']);
    expect(Object.keys(res.body.checks.jobs).sort()).toEqual(['queued', 'status']);
    expect(Object.keys(res.body.checks.storage)).toEqual(['status']);
  });

  it('answers 405 method_not_allowed for a method outside the known set (A23/ST204)', async () => {
    const res = await fetch(`${h.baseUrl}/health`, { method: 'QUERY' });
    expect(res.status).toBe(405);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('method_not_allowed');
  });

  it('answers 503 with details.readiness {status, checks.jobs.queued} when a dependency is down', async () => {
    await chmod(h.dataDir, 0o500);
    try {
      const res = await call<{ error: { code: string; details: { readiness: ReadinessBody } } }>(
        h.baseUrl,
        'GET',
        '/health/ready',
        { token },
      );
      expect(res.status).toBe(503);
      const readiness = res.body.error.details.readiness;
      expect(readiness.status).toBe('degraded');
      expect(readiness.checks.database.status).toBe('up');
      expect(readiness.checks.jobs).toMatchObject({ queued: expect.any(Number) });
      expect(readiness.checks.storage.status).toBe('down');
      expect(Object.keys(readiness).sort()).toEqual(['checks', 'status']);
      expect(Object.keys(readiness.checks.database).sort()).toEqual(['latencyMs', 'status']);
      expect(Object.keys(readiness.checks.jobs).sort()).toEqual(['queued', 'status']);
      expect(Object.keys(readiness.checks.storage).sort()).toEqual(['detail', 'status']);
    } finally {
      await chmod(h.dataDir, 0o700);
    }
  });
});
