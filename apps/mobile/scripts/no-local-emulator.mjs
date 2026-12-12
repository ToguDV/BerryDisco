#!/usr/bin/env node
/**
 * Local Android is banned on this workstation, by the owner, in writing.
 *
 * `expo run:android` needs an emulator or a USB device, and `expo prebuild` is the first step of
 * the native build that runs Gradle and up to 28 `clang++` processes. On 2026-12-10 that build ran
 * here, filled the host's 2 GB of swap and stalled the desktop. AGENTS.md section 8 says it must
 * not happen again; the owner's words were "nada de emuladores".
 *
 * Nothing is lost: the Android gates are unchanged, they just run where they belong.
 *
 *   On GitHub runners (allowed, `ci.yml`):
 *     - the `manifest` job: `expo prebuild` + Gradle, then `pnpm check:manifest`
 *     - the `mobile` job: typecheck, Jest, the design gate
 *
 *   On this workstation (headless, no SDK, no emulator):
 *     pnpm --dir apps/mobile test              Jest, 964 cases
 *     pnpm --dir apps/mobile typecheck         tsc --noEmit
 *     pnpm --dir apps/mobile test:e2e:design   expo export --platform web + Playwright at 390x844
 *
 * That is the shipped gate set (docs/qa/TESTING.md section 8), not a reduction: no test existed
 * here that needed an emulator, and the device-only guarantees were already recorded as unproven
 * (section 8.4).
 */
console.error(`
Local Android is disabled on this workstation.

  expo run:android   -> needs an emulator or a USB device     [forbidden here]
  expo prebuild      -> starts Gradle + clang++ (28 processes) [forbidden here]

GitHub runners still do both (ci.yml manifest job). Locally the client is verified by:

  pnpm --dir apps/mobile test
  pnpm --dir apps/mobile typecheck
  pnpm --dir apps/mobile test:e2e:design

See AGENTS.md section 8 and docs/qa/TESTING.md section 8.
`);
process.exit(1);
