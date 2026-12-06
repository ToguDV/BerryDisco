/**
 * Number and date formatting, fixed by `design/DESIGN.md` §7. Pure functions, so no screen
 * invents its own format ("3.4 minutes", "204 s", "1,5 GB").
 */

const monthsShort = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

/** Durations are `m:ss`, and `h:mm:ss` only above an hour. */
export function formatDurationMs(milliseconds: number): string {
  const totalSeconds = milliseconds <= 0 ? 0 : Math.round(milliseconds / 1000);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
  return `${minutes}:${ss}`;
}

/** Binary sizes with one decimal: `412.8 MB`, `1.2 GB`. */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${Math.round(value)} ${units[unit]}`;
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** `320 kbps`, `1411 kbps`. */
export function formatBitrate(kbps: number): string {
  return `${kbps} kbps`;
}

/** `44.1 kHz`, `96 kHz`. */
export function formatSampleRate(hertz: number): string {
  const kilohertz = hertz / 1000;
  const text = Number.isInteger(kilohertz) ? kilohertz.toFixed(0) : kilohertz.toFixed(1);
  return `${text} kHz`;
}

/** Thousands separators, no compacting: `9,214`. */
export function formatCount(value: number): string {
  const digits = Math.abs(value).toString();
  let out = value < 0 ? '-' : '';
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && (digits.length - index) % 3 === 0) out += ',';
    out += digits[index];
  }
  return out;
}

/** Relative under seven days (`3 days ago`), absolute after (`12 Nov 2026`). */
export function formatDate(instant: string | number | Date, now: Date = new Date()): string {
  const value = new Date(instant);
  if (Number.isNaN(value.getTime())) return '';
  const difference = now.getTime() - value.getTime();
  if (difference < 0) return absolute(value);
  const days = Math.floor(difference / 86_400_000);
  if (days < 1) {
    const hours = Math.floor(difference / 3_600_000);
    if (hours < 1) return 'Just now';
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  }
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return absolute(value);
}

function absolute(value: Date): string {
  return `${value.getUTCDate()} ${monthsShort[value.getUTCMonth()]} ${value.getUTCFullYear()}`;
}
