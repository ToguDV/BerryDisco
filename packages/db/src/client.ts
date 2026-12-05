import postgres from 'postgres';

export type Sql = postgres.Sql;
export type Tx = postgres.TransactionSql;
export type SqlFragment = postgres.PendingQuery<postgres.Row[]>;
export type JsonValue = postgres.JSONValue;

export interface DatabaseOptions {
  max?: number;
  applicationName?: string;
}

/** One connection pool per process. `postgres` is lazy, so construction is cheap. */
export function createSql(url: string, options: DatabaseOptions = {}): Sql {
  return postgres(url, {
    max: options.max ?? 10,
    idle_timeout: 30,
    connect_timeout: 10,
    connection: { application_name: options.applicationName ?? 'berrydisco' },
    onnotice: () => undefined,
  });
}

export function jsonValue(value: unknown): JsonValue {
  return value as JsonValue;
}
