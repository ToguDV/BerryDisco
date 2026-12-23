import 'dotenv/config';
import { resolve, sep } from 'node:path';
import { Command } from 'commander';
import { loadConfig, libraryDir } from '@berrydisco/config';
import { createSql, enabledQueues, migrate, QUEUES, startBoss } from '@berrydisco/db';
import { hashPassword, loginEmailHash, validatePasswordPolicy } from './lib/auth.js';

async function readHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    let data = '';
    for await (const chunk of process.stdin) data += chunk.toString();
    return data.replace(/\r?\n$/, '');
  }
  process.stdout.write(question);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolvePromise, reject) => {
    let value = '';
    const cleanup = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.off('data', onData);
    };
    const onData = (buffer: Buffer) => {
      for (const char of buffer.toString('utf8')) {
        if (char === '\r' || char === '\n') {
          cleanup();
          process.stdout.write('\n');
          resolvePromise(value);
          return;
        }
        if (char === '\u0003') {
          cleanup();
          process.stdout.write('\n');
          reject(new Error('aborted'));
          return;
        }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
      }
    };
    process.stdin.on('data', onData);
  });
}

const program = new Command();
program.name('berrydisco').description('BerryDisco recovery and maintenance CLI').version('1.0.0');

program
  .command('reset-password')
  .description('Reset the single account password and revoke sessions')
  .requiredOption('--email <email>', 'account email')
  .option('--stdin', 'read the new password from stdin instead of prompting')
  .option('--keep-sessions', 'do not revoke refresh tokens')
  .action(async (options: { email: string; stdin?: boolean; keepSessions?: boolean }) => {
    const config = loadConfig();
    assertCliEnabled(config.BERRYDISCO_CLI_DISABLED);
    const sql = createSql(config.DATABASE_URL, { max: 1, applicationName: 'berrydisco-cli' });
    try {
      await migrate(sql);
      const password = options.stdin
        ? (await readHidden('')).replace(/\r?\n$/, '')
        : await readHidden('New password: ');
      const error = validatePasswordPolicy(password, options.email);
      if (error) throw new Error(error);
      const hash = await hashPassword(password);
      const updated = await sql<{ id: string }[]>`
        UPDATE users SET password_hash = ${hash}, password_changed_at = now()
        WHERE email = ${options.email.toLowerCase()}
        RETURNING id
      `;
      if (!updated[0]) throw new Error(`No account found for ${options.email}`);
      let revoked = 0;
      if (!options.keepSessions) {
        const rows = await sql<{ id: string }[]>`
          UPDATE refresh_tokens SET revoked_at = now()
          WHERE user_id = ${updated[0].id} AND revoked_at IS NULL
          RETURNING id
        `;
        revoked = rows.length;
      }
      console.log(`Password updated for ${options.email}. Revoked sessions: ${revoked}.`);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

program
  .command('revoke-sessions')
  .description('Revoke every refresh token for the account')
  .option('--all', 'revoke every device (default behaviour)')
  .option('--email <email>', 'account email (defaults to ADMIN_EMAIL)')
  .action(async (options: { email?: string; all?: boolean }) => {
    const config = loadConfig();
    assertCliEnabled(config.BERRYDISCO_CLI_DISABLED);
    const email = (options.email ?? config.ADMIN_EMAIL).toLowerCase();
    const sql = createSql(config.DATABASE_URL, { max: 1, applicationName: 'berrydisco-cli' });
    try {
      const user = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${email}`;
      if (!user[0]) throw new Error(`No account found for ${email}`);
      const rows = await sql<{ id: string }[]>`
        UPDATE refresh_tokens SET revoked_at = now()
        WHERE user_id = ${user[0].id} AND revoked_at IS NULL
        RETURNING id
      `;
      console.log(`Revoked ${rows.length} refresh token(s). Access tokens expire within 15 minutes.`);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

program
  .command('unblock')
  .description('Clear failed-login lockouts for an account')
  .requiredOption('--email <email>', 'account email')
  .action(async (options: { email: string }) => {
    const config = loadConfig();
    assertCliEnabled(config.BERRYDISCO_CLI_DISABLED);
    const sql = createSql(config.DATABASE_URL, { max: 1, applicationName: 'berrydisco-cli' });
    try {
      const hash = loginEmailHash(options.email, config.JWT_SECRET);
      const rows = await sql<{ id: string }[]>`
        DELETE FROM login_failures WHERE email_hash = ${hash} RETURNING id
      `;
      console.log(`Cleared ${rows.length} failed-login record(s) for ${options.email}.`);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

program
  .command('rescan')
  .description('Enqueue a library rescan (index files in place; never moves them)')
  .option('--path <path>', 'relative path under data/library', '.')
  .action(async (options: { path: string }) => {
    const config = loadConfig();
    assertCliEnabled(config.BERRYDISCO_CLI_DISABLED);
    const root = libraryDir(config);
    const target =
      options.path === '.' ? root : resolve(root, options.path.replace(/^[/\\]+/, ''));
    if (target !== root && !target.startsWith(root + sep)) {
      throw new Error('--path must stay inside data/library');
    }
    const boss = await startBoss(config.DATABASE_URL, undefined, {
      queues: enabledQueues(config.TRANSCODE_ENABLED, config.enableEnrichment),
    });
    try {
      const jobId = await boss.send(QUEUES.importScan, { scanRoot: target }, { retryLimit: 1 });
      console.log(`Enqueued rescan job ${jobId ?? '(not stored)'} for ${target}`);
    } finally {
      await boss.stop({ graceful: true, timeout: 5_000 });
    }
  });

program
  .command('gc')
  .description('Enqueue a library garbage-collection pass')
  .action(async () => {
    const config = loadConfig();
    assertCliEnabled(config.BERRYDISCO_CLI_DISABLED);
    const boss = await startBoss(config.DATABASE_URL, undefined, {
      queues: enabledQueues(config.TRANSCODE_ENABLED, config.enableEnrichment),
    });
    try {
      const jobId = await boss.send(QUEUES.libraryGc, {}, { retryLimit: 1 });
      console.log(`Enqueued library.gc job ${jobId ?? '(not stored)'}`);
    } finally {
      await boss.stop({ graceful: true, timeout: 5_000 });
    }
  });

function assertCliEnabled(disabled: boolean): void {
  if (disabled) throw new Error('BERRYDISCO_CLI_DISABLED=1 disables this CLI');
}

program.parseAsync(process.argv).catch((error: unknown) => {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
