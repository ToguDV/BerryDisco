import { describe, expect, it } from 'vitest';
import { analyzeImportedTables, BULK_TABLES, type WorkerContext } from './import.js';

describe('analyzeImportedTables', () => {
  it('issues ANALYZE for every bulk-touched table', async () => {
    const statements: string[] = [];
    const sql = Object.assign(
      async () => undefined,
      {
        unsafe: async (query: string) => {
          statements.push(query);
        },
      },
    ) as unknown as WorkerContext['sql'];
    await analyzeImportedTables(sql);
    expect(statements).toEqual(BULK_TABLES.map((table) => `ANALYZE ${table}`));
  });
});
