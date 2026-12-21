import type { LogEvent } from '@berrydisco/contracts';

/**
 * Names of the configuration keys that made `loadConfig()` fail, never their values.
 *
 * `loadConfig()` reports schema failures as `Invalid environment configuration:` followed by
 * `  - KEY: message` lines; its manual checks start the message with the key. Values quoted by
 * a validator (for example an invalid enum value) are stripped before looking for key names.
 */
export function configErrorKeys(error: unknown): string[] {
  const message = error instanceof Error ? error.message : '';
  const keys = new Set<string>();
  if (message.startsWith('Invalid environment configuration:')) {
    for (const match of message.matchAll(/^\s+- ([A-Z][A-Z0-9_]*):/gm)) keys.add(match[1]!);
    return [...keys];
  }
  const cleaned = message
    .replace(/\([^)]*\)/g, ' ')
    .replace(/'[^']*'/g, ' ')
    .replace(/"[^"]*"/g, ' ');
  for (const match of cleaned.matchAll(/\b[A-Z][A-Z0-9_]{2,}\b/g)) keys.add(match[0]);
  return [...keys];
}

/**
 * Fatal `config.invalid` line for the API. Configuration is read before Fastify (and its
 * pino logger) exists, so this writes the same pino JSON shape to stdout: numeric level 60
 * (fatal), the base `service` field, the event and the failing key names only.
 */
export function logConfigInvalid(service: string, error: unknown): void {
  const line = {
    level: 60,
    time: Date.now(),
    service,
    event: 'config.invalid' satisfies LogEvent,
    keys: configErrorKeys(error),
    msg: 'invalid configuration',
  };
  process.stdout.write(`${JSON.stringify(line)}\n`);
}
