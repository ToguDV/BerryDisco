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
    title: 'test advisory',
    vulnerableVersions: '<7.0.0',
    patchedVersions: '>=7.0.0',
    ...overrides,
  };
}

test('a listed, current finding passes', () => {
  const { errors, rows } = evaluate({ exceptions: [entry()] }, { root: [finding()] }, TODAY);
  assert.deepEqual(errors, []);
  assert.equal(rows[0].status, 'accepted');
});

test('an unlisted finding fails', () => {
  const { errors, rows } = evaluate({ exceptions: [] }, { root: [finding()] }, TODAY);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /unlisted finding/);
  assert.equal(rows[0].status, 'UNLISTED');
});

test('an expired exception fails', () => {
  const { errors, rows } = evaluate(
    { exceptions: [entry({ reviewDate: '2026-12-10' })] },
    { root: [finding()] },
    TODAY,
  );
  assert.ok(errors.some((e) => /expired exception/.test(e)));
  assert.equal(rows[0].status, 'EXPIRED');
});

test('a stale exception (finding gone) fails', () => {
  const { errors } = evaluate({ exceptions: [entry()] }, { root: [] }, TODAY);
  assert.ok(errors.some((e) => /stale exception/.test(e)));
});

test('a severity mismatch fails', () => {
  const { errors } = evaluate(
    { exceptions: [entry({ severity: 'moderate' })] },
    { root: [finding()] },
    TODAY,
  );
  assert.ok(errors.some((e) => /severity mismatch/.test(e)));
});

test('a version-range mismatch (reissued advisory) fails', () => {
  const { errors } = evaluate(
    { exceptions: [entry({ vulnerableVersions: '<6.0.0', patchedVersions: '>=6.0.0' })] },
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
  const { errors } = evaluate({ exceptions: [npmEntry] }, { root: [npmFinding] }, TODAY);
  assert.deepEqual(errors, []);
});

test('the same GHSA in two workspaces needs two entries', () => {
  const mobileFinding = finding({ workspace: 'apps/mobile' });
  const { errors } = evaluate(
    { exceptions: [entry()] },
    { root: [finding()], 'apps/mobile': [mobileFinding] },
    TODAY,
  );
  assert.ok(errors.some((e) => /unlisted finding: apps\/mobile/.test(e)));
});

test('the same GHSA naming two packages needs two entries', () => {
  const mockerFinding = finding({ package: '@vitest/mocker', npmAdvisoryId: 2 });
  const { errors } = evaluate(
    { exceptions: [entry()] },
    { root: [finding(), mockerFinding] },
    TODAY,
  );
  assert.ok(errors.some((e) => /unlisted finding: root/.test(e)));
});

test('malformed documents fail validation', () => {
  assert.ok(validateExceptions({}).length > 0);
  assert.ok(validateExceptions({ exceptions: [entry({ id: 'nope' })] }).some((e) => /GHSA/.test(e)));
  assert.deepEqual(validateExceptions({ exceptions: [entry({ id: 'npm:42' })] }), []);
  assert.ok(
    validateExceptions({ exceptions: [entry({ patchedVersions: '' })] }).some((e) => /patchedVersions/.test(e)),
  );
  assert.ok(
    validateExceptions({ exceptions: [entry({ reviewDate: '2027-02-30' })] }).some((e) => /reviewDate/.test(e)),
  );
  assert.ok(
    validateExceptions({ exceptions: [entry(), entry()] }).some((e) => /duplicate/.test(e)),
  );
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
      },
    },
  });
  assert.deepEqual(rows, [finding()]);
});
