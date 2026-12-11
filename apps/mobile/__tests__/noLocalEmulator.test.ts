import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The owner's rule, enforced: this workstation never starts an Android emulator and never runs the
 * native build (AGENTS.md section 8, docs/qa/TESTING.md section 8).
 *
 * The rule is not a preference. On 2026-12-10 a local `expo prebuild` + Gradle run created a
 * 2.8 GB daemon and 28 `clang++` processes, filled the host's 2 GB of swap and stalled the
 * desktop. GitHub runners may do it; this machine may not.
 *
 * If this test fails, the fix is not to relax it: point the entry point at
 * `scripts/no-local-emulator.mjs`, or move the gate to `ci.yml`.
 */

const mobileRoot = join(__dirname, '..');
const packageJson = JSON.parse(readFileSync(join(mobileRoot, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};
const ci = readFileSync(join(mobileRoot, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');

const FORBIDDEN = [
  /expo\s+run:android/,
  /expo\s+prebuild[^\n]*android/,
  /gradlew?\b/,
  /\bemulator\b/i,
  /\bavdmanager\b/i,
  /\bqemu-system/,
];

describe('local Android is disabled', () => {
  it('routes both local entry points to the refusal script', () => {
    expect(packageJson.scripts.android).toBe('node scripts/no-local-emulator.mjs');
    expect(packageJson.scripts['prebuild:android']).toBe('node scripts/no-local-emulator.mjs');
  });

  it('has no script that could start an emulator or a native build', () => {
    // The refusal script's own name contains "emulator"; it is the guard, not a violation.
    const REFUSAL = 'node scripts/no-local-emulator.mjs';
    const offending = Object.entries(packageJson.scripts)
      .filter(([, command]) => command !== REFUSAL)
      .filter(([, command]) => FORBIDDEN.some((pattern) => pattern.test(command)))
      .map(([name, command]) => `${name}: ${command}`);
    expect(offending).toEqual([]);
  });

  it('still lets GitHub runners do the native build', () => {
    // The ban is local. ci.yml's manifest job prebuilds and runs Gradle on the runner, and its
    // script path is the one place a native build belongs.
    expect(ci).toMatch(/expo prebuild --platform android/);
    expect(ci).toMatch(/assemble(Release|Debug)/);
  });
});
