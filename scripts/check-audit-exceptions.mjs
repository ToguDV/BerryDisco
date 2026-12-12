#!/usr/bin/env node
/**
 * Audit gate: every `pnpm audit` finding must be either fixed or listed
 * in audit-exceptions.json (repo root) with a reason, an owner and a
 * review date. Findings are checked for the root workspace and for
 * apps/mobile, which is a separate pnpm workspace with its own lockfile
 * (ADR-0018), so it is audited under its own install.
 *
 * Exit code 1 when any of these holds:
 *   - a finding has no matching exception (workspace + GHSA id + package;
 *     one GHSA can cover two packages, e.g. GHSA-82fw-gwwq-j7x9 names
 *     both `vitest` and `@vitest/mocker`);
 *   - an exception's package or severity no longer matches the advisory;
 *   - an exception's npm advisory id or id form no longer matches;
 *   - an exception's dev flag no longer matches the advisory's exposure
 *     (npm marks an advisory dev-only only when every path is dev, so a
 *     listed dev-only advisory that gains a production path fails);
 *   - an exception's vulnerable/patched version range no longer matches
 *     the advisory (a reissued advisory widening its range under the
 *     same id + package is not silently accepted at the old range);
 *   - an exception is stale: the finding it names is no longer reported
 *     (delete the entry in the same commit that fixes the finding);
 *   - an exception's reviewDate has passed;
 *   - the exceptions file is malformed (missing field, duplicate entry,
 *     unknown severity/workspace, or an unparseable review date).
 *
 * Advisories without a `github_advisory_id` fall back to `npm:<id>`
 * (the npm advisory id) as their key, and exceptions for them use that
 * same `npm:<id>` form as `id`.
 *
 * Usage: node scripts/check-audit-exceptions.mjs [--file <path>]
 * Prints one row per exception/finding, then a per-workspace count.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKSPACES = ['root', 'apps/mobile'];
const SEVERITIES = new Set(['info', 'low', 'moderate', 'high', 'critical']);
const REQUIRED_FIELDS = [
  'id',
  'package',
  'severity',
  'workspace',
  'reason',
  'owner',
  'reviewDate',
  'vulnerableVersions',
  'patchedVersions',
];

/** @param {string} value */
function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Validate the shape of the exceptions document only (no audit data).
 * @param {unknown} doc
 * @returns {string[]} errors, empty when the document is well-formed
 */
export function validateExceptions(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return ['audit-exceptions.json must be an object with "version": 1 and an "exceptions" array'];
  }
  if (doc.version !== 1) {
    errors.push(`audit-exceptions.json: unsupported version ${JSON.stringify(doc.version)} (expected 1)`);
  }
  if (!Array.isArray(doc.exceptions)) {
    return [...errors, 'audit-exceptions.json must be an object with an "exceptions" array'];
  }
  const seen = new Set();
  for (const [index, entry] of doc.exceptions.entries()) {
    const where = `exceptions[${index}]`;
    if (!entry || typeof entry !== 'object') {
      errors.push(`${where}: not an object`);
      continue;
    }
    for (const field of REQUIRED_FIELDS) {
      if (typeof entry[field] !== 'string' || entry[field].trim() === '') {
        errors.push(`${where}: missing or empty "${field}"`);
      }
    }
    if (
      typeof entry.id === 'string' &&
      entry.id.trim() !== '' &&
      !/^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(entry.id) &&
      !/^npm:\d+$/.test(entry.id)
    ) {
      errors.push(`${where}: id "${entry.id}" is not a GHSA id or npm:<id> fallback`);
    }
    if (typeof entry.severity === 'string' && entry.severity !== '' && !SEVERITIES.has(entry.severity)) {
      errors.push(`${where}: unknown severity "${entry.severity}"`);
    }
    if (typeof entry.workspace === 'string' && entry.workspace !== '' && !WORKSPACES.includes(entry.workspace)) {
      errors.push(`${where}: unknown workspace "${entry.workspace}" (expected ${WORKSPACES.join(' or ')})`);
    }
    if (typeof entry.reviewDate === 'string' && entry.reviewDate !== '' && !isIsoDate(entry.reviewDate)) {
      errors.push(`${where}: reviewDate "${entry.reviewDate}" is not a YYYY-MM-DD date`);
    }
    if (!Number.isInteger(entry.npmAdvisoryId)) {
      errors.push(`${where}: npmAdvisoryId is required and must be an integer`);
    } else if (typeof entry.id === 'string' && /^npm:\d+$/.test(entry.id) && entry.id !== `npm:${entry.npmAdvisoryId}`) {
      errors.push(`${where}: id "${entry.id}" does not match npmAdvisoryId ${entry.npmAdvisoryId} (expected "npm:${entry.npmAdvisoryId}")`);
    }
    if (typeof entry.dev !== 'boolean') {
      errors.push(`${where}: dev is required and must be a boolean (true only when every path is dev-only)`);
    }
    const key = `${entry.workspace} ${entry.id} ${entry.package}`;
    if (seen.has(key)) errors.push(`${where}: duplicate entry for ${key}`);
    seen.add(key);
  }
  return errors;
}

/**
 * Normalise one `pnpm audit --json` report into advisory rows.
 * @param {string} workspace
 * @param {unknown} report parsed JSON from pnpm audit
 * @returns {{workspace: string, id: string, npmAdvisoryId: number, package: string, severity: string, dev: boolean, title: string, vulnerableVersions: string, patchedVersions: string}[]}
 */
export function parseAuditReport(workspace, report) {
  const advisories = report && typeof report === 'object' ? report.advisories : undefined;
  if (!advisories || typeof advisories !== 'object') {
    throw new Error(`pnpm audit report for ${workspace} has no "advisories" object`);
  }
  return Object.values(advisories).map((advisory) => ({
    workspace,
    // npm advisories with no GHSA: fall back to `npm:<id>` so the finding
    // stays exception-able instead of failing every week unmatchably.
    id: advisory.github_advisory_id ?? (advisory.id != null ? `npm:${advisory.id}` : undefined),
    npmAdvisoryId: advisory.id,
    package: advisory.module_name,
    severity: advisory.severity,
    // npm marks an advisory dev-only only when every path is dev; any
    // production path (or no findings data) makes it non-dev.
    dev: Array.isArray(advisory.findings) && advisory.findings.length > 0 && advisory.findings.every((f) => f && f.dev === true),
    title: advisory.title ?? '',
    vulnerableVersions: advisory.vulnerable_versions ?? '',
    patchedVersions: advisory.patched_versions ?? '',
  }));
}

/**
 * Match exceptions against audit findings.
 * @param {unknown} doc parsed audit-exceptions.json
 * @param {Record<string, ReturnType<typeof parseAuditReport>>} auditsByWorkspace
 * @param {string} today YYYY-MM-DD (UTC)
 * @returns {{errors: string[], rows: object[]}}
 */
export function evaluate(doc, auditsByWorkspace, today) {
  const errors = validateExceptions(doc);
  const rows = [];
  const exceptions = Array.isArray(doc?.exceptions) ? doc.exceptions : [];
  const exceptionByKey = new Map(
    exceptions.map((e) => [`${e.workspace} ${e.id} ${e.package}`, e]),
  );
  const matchedKeys = new Set();

  for (const workspace of WORKSPACES) {
    const findings = auditsByWorkspace[workspace] ?? [];
    for (const finding of findings) {
      const key = `${workspace} ${finding.id} ${finding.package}`;
      const entry = exceptionByKey.get(key);
      if (!entry) {
        errors.push(`unlisted finding: ${key} (${finding.package}, ${finding.severity}) — fix it or add an exception`);
        rows.push({ ...finding, owner: '-', reviewDate: '-', status: 'UNLISTED' });
        continue;
      }
      matchedKeys.add(key);
      let status = 'accepted';
      if (entry.npmAdvisoryId !== finding.npmAdvisoryId) {
        errors.push(`npm advisory id mismatch for ${key}: exception says ${entry.npmAdvisoryId}, advisory says ${finding.npmAdvisoryId}`);
        status = 'MISMATCH';
      }
      if (entry.dev !== finding.dev) {
        errors.push(`dev mismatch for ${key}: exception says dev=${entry.dev}, advisory says dev=${finding.dev} — exposure changed, re-triage the exception`);
        status = 'MISMATCH';
      }
      if (entry.severity !== finding.severity) {
        errors.push(`severity mismatch for ${key}: exception says "${entry.severity}", advisory says "${finding.severity}"`);
        status = 'MISMATCH';
      }
      if (entry.vulnerableVersions !== finding.vulnerableVersions || entry.patchedVersions !== finding.patchedVersions) {
        errors.push(
          `version-range mismatch for ${key}: exception says vulnerable "${entry.vulnerableVersions}" patched "${entry.patchedVersions}", advisory says vulnerable "${finding.vulnerableVersions}" patched "${finding.patchedVersions}"`,
        );
        status = 'MISMATCH';
      }
      rows.push({ ...finding, owner: entry.owner, reviewDate: entry.reviewDate, status });
    }
  }

  for (const entry of exceptions) {
    const key = `${entry.workspace} ${entry.id} ${entry.package}`;
    if (isIsoDate(entry.reviewDate) && entry.reviewDate < today) {
      errors.push(`expired exception: ${key} reviewDate ${entry.reviewDate} is before ${today} (${entry.owner})`);
      const row = rows.find((r) => `${r.workspace} ${r.id} ${r.package}` === key);
      if (row) row.status = 'EXPIRED';
    }
    if (!matchedKeys.has(key) && WORKSPACES.includes(entry.workspace)) {
      errors.push(`stale exception: ${key} (${entry.package}) is no longer reported by pnpm audit — delete the entry`);
      if (!rows.some((r) => `${r.workspace} ${r.id} ${r.package}` === key)) {
        rows.push({
          workspace: entry.workspace,
          id: entry.id,
          npmAdvisoryId: entry.npmAdvisoryId,
          package: entry.package,
          severity: entry.severity,
          dev: entry.dev,
          title: '',
          vulnerableVersions: entry.vulnerableVersions ?? '',
          patchedVersions: entry.patchedVersions ?? '',
          owner: entry.owner,
          reviewDate: entry.reviewDate,
          status: 'STALE',
        });
      }
    }
  }
  return { errors, rows };
}

/** @param {string} command @param {string[]} args @param {string} cwd */
function runAudit(args, cwd) {
  try {
    return execFileSync('pnpm', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    // pnpm audit exits 1 when vulnerabilities are found; stdout still
    // carries the JSON report. Anything else (no JSON) is a real failure.
    if (typeof error.stdout === 'string' && error.stdout.trim() !== '') return error.stdout;
    const detail = typeof error.stderr === 'string' ? error.stderr.trim() : String(error.message);
    throw new Error(`pnpm ${args.join(' ')} failed without a JSON report: ${detail.slice(0, 500)}`);
  }
}

/** @param {object[]} rows */
function printTable(rows) {
  const columns = [
    ['workspace', (r) => r.workspace],
    ['id', (r) => r.id],
    ['package', (r) => r.package],
    ['severity', (r) => r.severity],
    ['dev', (r) => String(r.dev)],
    ['owner', (r) => r.owner],
    ['review', (r) => r.reviewDate],
    ['status', (r) => r.status],
  ];
  const widths = columns.map(([name, get]) =>
    Math.max(name.length, ...rows.map((r) => String(get(r)).length)),
  );
  const line = (cells) => cells.map((cell, i) => String(cell).padEnd(widths[i])).join('  ').trimEnd();
  console.log(line(columns.map(([name]) => name)));
  console.log(line(widths.map((w) => '-'.repeat(w))));
  for (const row of rows) console.log(line(columns.map(([, get]) => get(row))));
}

function main() {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const root = resolve(scriptDir, '..');
  const fileArg = process.argv.indexOf('--file');
  const exceptionsPath =
    fileArg >= 0 && process.argv[fileArg + 1]
      ? resolve(process.argv[fileArg + 1])
      : resolve(root, 'audit-exceptions.json');
  const today = new Date().toISOString().slice(0, 10);

  let doc;
  try {
    doc = JSON.parse(readFileSync(exceptionsPath, 'utf8'));
  } catch (error) {
    console.error(`audit-exceptions: cannot read ${exceptionsPath}: ${error.message}`);
    process.exit(1);
  }

  const auditsByWorkspace = {};
  try {
    auditsByWorkspace.root = parseAuditReport('root', JSON.parse(runAudit(['audit', '--json'], root)));
    auditsByWorkspace['apps/mobile'] = parseAuditReport(
      'apps/mobile',
      JSON.parse(runAudit(['--dir', 'apps/mobile', 'audit', '--json'], root)),
    );
  } catch (error) {
    console.error(`audit-exceptions: ${error.message}`);
    process.exit(1);
  }

  const { errors, rows } = evaluate(doc, auditsByWorkspace, today);
  rows.sort((a, b) => `${a.workspace} ${a.package} ${a.id}`.localeCompare(`${b.workspace} ${b.package} ${b.id}`));
  printTable(rows);

  for (const workspace of WORKSPACES) {
    const findings = auditsByWorkspace[workspace];
    const counts = {};
    for (const f of findings) counts[f.severity] = (counts[f.severity] ?? 0) + 1;
    const parts = Object.entries(counts)
      .sort()
      .map(([severity, count]) => `${count} ${severity}`)
      .join(', ');
    console.log(`${workspace}: ${findings.length} finding(s)${parts ? ` (${parts})` : ''}`);
  }

  if (errors.length > 0) {
    console.error(`\naudit-exceptions: FAIL (${errors.length} problem(s)):`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(1);
  }
  console.log(`\naudit-exceptions: OK — every finding is listed, current and unexpired (${today}).`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
