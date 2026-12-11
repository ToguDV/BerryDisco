/** Types for `./packaging.js`, the shared packaged-launch contract (see that file). */

export interface UnpackedLayout {
  dir: string;
  binary: string;
  asar: string;
}

export function unpackedLayout(
  releaseDir: string,
  platform: NodeJS.Platform,
  arch: string,
): UnpackedLayout;

export function packagedBinaryPath(
  repoRoot: string,
  platform: NodeJS.Platform,
  arch: string,
): string;

export function packagedLaunchEnv(
  userDataDir: string,
  windowMode: 'hidden' | 'visible',
  baseEnv: NodeJS.ProcessEnv,
): { [key: string]: string };

export function electronLaunchArgs(env: NodeJS.ProcessEnv): string[];
