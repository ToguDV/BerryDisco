import 'dotenv/config';
import { createSql } from './client.js';
import { migrate } from './migrate.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

const sql = createSql(url, { max: 1, applicationName: 'berrydisco-migrate' });
try {
  const applied = await migrate(sql);
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Schema already up to date');
} finally {
  await sql.end({ timeout: 5 });
}
