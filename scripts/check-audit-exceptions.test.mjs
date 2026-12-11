import assert from 'node:assert/strict';
import { test } from 'node:test';

import { evaluate, parseAuditReport, validateExceptions } from './check-audit-exceptions.mjs';

const TODAY = '2026-12-11';

function entry(overrides = {}) {
  return {
    id: 'GHSA-xxxx-yyyy-zzzz',
    npmAdvisoryId: 1,
    package: 'tar',
    severity: 'high',
    dev: true,
    workspace: 'root',
    reason: 'test exception',
    owner: 'maintainer',
    reviewDate: '2027-03-11',
    vulnerableVersions: '<7.0.0',
    patchedVersions: '>=7.0.0',
    ...overrides,
  };
}

function finding(overrides = {}) {
  return {
    workspace: 'root',
    id: 'GHSA-xxxx-yyyy-zzzz',
    npmAdvisoryId: 1,
    package: 'tar',
    severity: 'high',
    dev: true,
    title: 'test advisory',
    vulnerableVersions: '<7.0.0',
    patchedVersions: '>=7.0.0',
    ...overrides,
  };
}

test('a listed, current finding passes', () => {
  const { errors, rows } = evaluate({ version: 1, exceptions: [entry()] }, { root: [finding()] }, TODAY);
  assert.deepEqual(errors, []);
  assert.equal(rows[0].status, 'accepted');
});

test('a dev mismatch (production exposure of a listed advisory) fails', () => {
  const { errors, rows } = evaluate(
    { version: 1, exceptions: [entry()] },
    { root: [finding({ dev: false })] },
    TODAY,
  );
  assert.ok(errors.some((e) => /dev mismatch/.test(e)));
  assert.equal(rows[0].status, 'MISMATCH');
});

test('an unlisted finding fails', () => {
  const { errors, rows } = evaluate({ version: 1, exceptions: [] }, { root: [finding()] }, TODAY);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /unlisted finding/);
  assert.equal(rows[0].status, 'UNLISTED');
});

test('an expired exception fails', () => {
  const { errors, rows } = evaluate(
    { version: 1, exceptions: [entry({ reviewDate: '2026-12-10' })] },
    { root: [finding()] },
    TODAY,
  );
  assert.ok(errors.some((e) => /expired exception/.test(e)));
  assert.equal(rows[0].status, 'EXPIRED');
});

test('a stale exception (finding gone) fails', () => {
  const { errors } = evaluate({ version: 1, exceptions: [entry()] }, { root: [] }, TODAY);
  assert.ok(errors.some((e) => /stale exception/.test(e)));
});

test('a severity mismatch fails', () => {
  const { errors } = evaluate(
    { version: 1, exceptions: [entry({ severity: 'moderate' })] },
    { root: [finding()] },
    TODAY,
  );
  assert.ok(errors.some((e) => /severity mismatch/.test(e)));
});

test('a version-range mismatch (reissued advisory) fails', () => {
  const { errors } = evaluate(
    { version: 1, exceptions: [entry({ vulnerableVersions: '<6.0.0', patchedVersions: '>=6.0.0' })] },
    { root: [finding()] },
    TODAY,
  );
  assert.ok(errors.some((e) => /version-range mismatch/.test(e)));
});

test('an advisory without a GHSA id falls back to npm:<id>', () => {
  const rows = parseAuditReport('root', {
    advisories: {
      42: {
        id: 42,
        module_name: 'tar',
        severity: 'high',
        title: 'npm-only advisory',
        vulnerable_versions: '<7.0.0',
        patched_versions: '>=7.0.0',
      },
    },
  });
  assert.equal(rows[0].id, 'npm:42');
  const npmEntry = entry({ id: 'npm:42', npmAdvisoryId: 42 });
  const npmFinding = finding({ id: 'npm:42', npmAdvisoryId: 42 });
  const { errors } = evaluate({ version: 1, exceptions: [npmEntry] }, { root: [npmFinding] }, TODAY);
  assert.deepEqual(errors, []);
});

test('the same GHSA in two workspaces needs two entries', () => {
  const mobileFinding = finding({ workspace: 'apps/mobile' });
  const { errors } = evaluate(
    { version: 1, exceptions: [entry()] },
    { root: [finding()], 'apps/mobile': [mobileFinding] },
    TODAY,
  );
  assert.ok(errors.some((e) => /unlisted finding: apps\/mobile/.test(e)));
});

test('the same GHSA naming two packages needs two entries', () => {
  const mockerFinding = finding({ package: '@vitest/mocker', npmAdvisoryId: 2 });
  const { errors } = evaluate(
    { version: 1, exceptions: [entry()] },
    { root: [finding(), mockerFinding] },
    TODAY,
  );
  assert.ok(errors.some((e) => /unlisted finding: root/.test(e)));
});

test('malformed documents fail validation', () => {
  assert.deepEqual(validateExceptions({ version: 1, exceptions: [entry({ id: 'npm:1', npmAdvisoryId: 1 })] }), []);
  assert.ok(validateExceptions({ version: 1, exceptions: [entry()] }).every((e) => !/npmAdvisoryId|dev/.test(e)));
  assert.ok(validateExceptions({ exceptions: [entry()] }).some((e) => /unsupported version/.test(e)));
  assert.ok(validateExceptions({ version: 1, exceptions: [entry({ id: 'npm:42' })] }).some((e) => /npmAdvisoryId/.test(e)));
  assert.ok(validateExceptions({ version: 1, exceptions: [entry({ npmAdvisoryId: undefined })] }).some((e) => /npmAdvisoryId is required/.test(e)));
  assert.ok(validateExceptions({ version: 1, exceptions: [entry({ dev: undefined })] }).some((e) => /dev is required/.test(e)));
  assert.ok(validateExceptions({ version: 1, exceptions: [entry({ id: 'nope' })] }).some((e) => /GHSA/.test(e)));
  assert.ok(validateExceptions({ version: 1, exceptions: [entry({ patchedVersions: '' })] }).some((e) => /patchedVersions/.test(e)));
  assert.ok(
    validateExceptions({ version: 1, exceptions: [entry({ reviewDate: '2027-02-30' })] }).some((e) => /reviewDate/.test(e)),
  );
  assert.ok(
    validateExceptions({ version: 1, exceptions: [entry(), entry()] }).some((e) => /duplicate/.test(e)),
  );
  assert.ok(validateExceptions({}).length > 0);
});

test('parseAuditReport reads a pnpm audit --json report', () => {
  const rows = parseAuditReport('root', {
    advisories: {
      1: {
        id: 1,
        github_advisory_id: 'GHSA-xxxx-yyyy-zzzz',
        module_name: 'tar',
        severity: 'high',
        title: 'test advisory',
        vulnerable_versions: '<7.0.0',
        patched_versions: '>=7.0.0',
        findings: [{ dev: true, paths: ['x>tar'] }],
      },
    },
  });
  assert.deepEqual(rows, [finding()]);
  const mixed = parseAuditReport('root', {
    advisories: {
      1: {
        id: 1, github_advisory_id: 'GHSA-xxxx-yyyy-zzzz', module_name: 'tar', severity: 'high',
        vulnerable_versions: '<7.0.0', patched_versions: '>=7.0.0',
        findings: [{ dev: true, paths: [] }, { dev: false, paths: ['apps__api>tar'] }],
      },
    },
  });
  assert.equal(mixed[0].dev, false);
});
