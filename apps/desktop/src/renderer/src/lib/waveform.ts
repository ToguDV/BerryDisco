/**
 * Deterministic decorative waveform bars for a track (real peaks arrive in M4).
 * The same seed always yields the same silhouette, so the dock seek and the Now Playing
 * waveform agree on a track's shape while the bar count follows the available width.
 */
export function buildWave(seed: string, count = 72): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i += 1) {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507) >>> 0;
    const base = 22 + ((hash % 62) | 0);
    const envelope = Math.sin((Math.PI * (i + 1)) / (count + 1)) ** 0.5;
    bars.push(Math.round(Math.max(16, Math.min(100, base * (0.45 + envelope * 0.55)))));
  }
  return bars;
}
