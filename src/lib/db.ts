import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Pool, type PoolClient, type QueryResult } from 'pg';

const require = createRequire(import.meta.url);

export type DbDialect = 'postgres' | 'sqlite';

export interface RunResult {
  changes: number;
}

export interface DbExecutor {
  readonly dialect: DbDialect;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<RunResult>;
  insert(sql: string, params?: unknown[]): Promise<number>;
  exec(sql: string): Promise<void>;
  getTableColumns(tableName: string): Promise<Set<string>>;
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
}

export interface AppDb extends DbExecutor {
  withSchemaLock<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function readCleanEnvValue(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  if (/^(MY|YOUR)_[A-Z0-9_]+$/.test(trimmed)) return '';
  return trimmed;
}

export function resolvePostgresUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (
    readCleanEnvValue(env.DATABASE_URL_POOLED) ||
    readCleanEnvValue(env.DATABASE_URL) ||
    readCleanEnvValue(env.POSTGRES_URL)
  );
}

/**
 * Translates SQLite-style `?` placeholders into PostgreSQL `$1, $2, ...`
 * while skipping single-quoted string literals, double-quoted identifiers,
 * and SQL comments.
 */
export function convertSqlPlaceholders(sql: string): string {
  let out = '';
  let paramIndex = 1;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];

    // Single-quoted string literal
    if (ch === "'") {
      out += ch;
      i += 1;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === "'" && sql[i + 1] === "'") {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === '"' && sql[i + 1] === '"') {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Line comment
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') {
        out += sql[i];
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === '/' && sql[i + 1] === '*') {
      out += '/*';
      i += 2;
      while (i < sql.length) {
        if (sql[i] === '*' && sql[i + 1] === '/') {
          out += '*/';
          i += 2;
          break;
        }
        out += sql[i];
        i += 1;
      }
      continue;
    }

    if (ch === '?') {
      out += `$${paramIndex}`;
      paramIndex += 1;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

export type UniqueViolationTarget =
  | 'users.email'
  | 'blood_banks.email'
  | 'blood_banks.registration_number'
  | 'admin_config'
  | 'unique'
  | null;

export function getUniqueViolationTarget(err: unknown): UniqueViolationTarget {
  if (!err || typeof err !== 'object') return null;
  const record = err as { code?: unknown; constraint?: unknown; message?: unknown; detail?: unknown };
  const code = typeof record.code === 'string' ? record.code : '';
  const constraint = typeof record.constraint === 'string' ? record.constraint : '';
  const msg = typeof record.message === 'string' ? record.message : '';
  const detail = typeof record.detail === 'string' ? record.detail : '';
  const combined = `${constraint} ${msg} ${detail}`.toLowerCase();

  // PostgreSQL unique_violation (23505)
  if (code === '23505') {
    if (combined.includes('registration_number')) return 'blood_banks.registration_number';
    if (combined.includes('blood_banks') && combined.includes('email')) return 'blood_banks.email';
    if (combined.includes('users') && combined.includes('email')) return 'users.email';
    if (combined.includes('admin_config')) return 'admin_config';
    return 'unique';
  }

  // SQLite constraint errors
  if (/unique|primary key/i.test(msg)) {
    if (/blood_banks\.registration_number/i.test(msg)) return 'blood_banks.registration_number';
    if (/blood_banks\.email/i.test(msg)) return 'blood_banks.email';
    if (/users\.email/i.test(msg)) return 'users.email';
    if (/admin_config/i.test(msg)) return 'admin_config';
    return 'unique';
  }

  return null;
}

function toSqliteParam(value: unknown): string | number | bigint | Uint8Array | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  return String(value);
}

function resolvePoolSsl(connectionString: string): boolean | { rejectUnauthorized: boolean } | undefined {
  const lower = connectionString.toLowerCase();
  if (
    lower.includes('sslmode=disable') ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1')
  ) {
    return undefined;
  }
  if (lower.includes('sslmode=verify-full') || lower.includes('sslmode=verify-ca')) {
    return undefined;
  }
  return { rejectUnauthorized: false };
}

function createPgClientExecutor(
  queryable: { query: (text: string, values?: unknown[]) => Promise<QueryResult> },
  inTx: boolean,
  savepointCounter = { count: 0 }
): DbExecutor {
  const executor: DbExecutor = {
    dialect: 'postgres',

    async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      const res = await queryable.query(convertSqlPlaceholders(sql), params);
      return (res.rows[0] as T | undefined) ?? undefined;
    },

    async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await queryable.query(convertSqlPlaceholders(sql), params);
      return res.rows as T[];
    },

    async run(sql: string, params: unknown[] = []): Promise<RunResult> {
      const res = await queryable.query(convertSqlPlaceholders(sql), params);
      return { changes: Number(res.rowCount ?? 0) };
    },

    async insert(sql: string, params: unknown[] = []): Promise<number> {
      const trimmed = sql.trim().replace(/;+\s*$/, '');
      const hasReturning = /\bRETURNING\b/i.test(trimmed);
      const finalSql = hasReturning ? trimmed : `${trimmed} RETURNING id`;
      const res = await queryable.query(convertSqlPlaceholders(finalSql), params);
      const row = res.rows[0] as { id?: unknown } | undefined;
      return Number(row?.id ?? 0);
    },

    async exec(sql: string): Promise<void> {
      await queryable.query(sql);
    },

    async getTableColumns(tableName: string): Promise<Set<string>> {
      const res = await queryable.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = $1`,
        [tableName]
      );
      return new Set(
        (res.rows as Array<{ column_name: string }>).map((r) => r.column_name)
      );
    },

    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      if (inTx) {
        savepointCounter.count += 1;
        const sp = `sp_${savepointCounter.count}`;
        await queryable.query(`SAVEPOINT ${sp}`);
        try {
          const result = await fn(executor);
          await queryable.query(`RELEASE SAVEPOINT ${sp}`);
          return result;
        } catch (err) {
          try {
            await queryable.query(`ROLLBACK TO SAVEPOINT ${sp}`);
          } catch {
            // Savepoint rollback best-effort.
          }
          throw err;
        }
      }
      throw new Error('Top-level transaction must be started from AppDb.');
    },
  };

  return executor;
}

export function createPostgresDb(connectionString: string): AppDb {
  const pool = new Pool({
    connectionString,
    ssl: resolvePoolSsl(connectionString),
    max: process.env.VERCEL ? 5 : 10,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000,
    allowExitOnIdle: Boolean(process.env.VERCEL),
  });

  const baseExecutor = createPgClientExecutor(pool, false);

  return {
    ...baseExecutor,

    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const client: PoolClient = await pool.connect();
      try {
        await client.query('BEGIN');
        const txExecutor = createPgClientExecutor(client, true);
        const result = await fn(txExecutor);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback error if connection dropped.
        }
        throw err;
      } finally {
        client.release();
      }
    },

    async withSchemaLock<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const client: PoolClient = await pool.connect();
      const lockId = 74829104;
      try {
        await client.query('SELECT pg_advisory_lock($1)', [lockId]);
        const txExecutor = createPgClientExecutor(client, false);
        return await fn(txExecutor);
      } finally {
        try {
          await client.query('SELECT pg_advisory_unlock($1)', [lockId]);
        } catch {
          // Ignore unlock error if connection dropped.
        }
        client.release();
      }
    },

    async close(): Promise<void> {
      await pool.end();
    },
  };
}

export function createSqliteDb(dbOrPath: DatabaseSync | string): AppDb {
  let sqlite: DatabaseSync;
  if (typeof dbOrPath === 'string') {
    const { DatabaseSync: SqliteDatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    if (dbOrPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbOrPath), { recursive: true });
    }
    sqlite = new SqliteDatabaseSync(dbOrPath);
  } else {
    sqlite = dbOrPath;
  }

  sqlite.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');

  let txQueue: Promise<unknown> = Promise.resolve();
  let savepointCount = 0;

  function makeExecutor(inTx: boolean): DbExecutor {
    const exec: DbExecutor = {
      dialect: 'sqlite',

      async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...params.map(toSqliteParam));
        return (row as T | undefined) ?? undefined;
      },

      async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
        const stmt = sqlite.prepare(sql);
        return stmt.all(...params.map(toSqliteParam)) as unknown as T[];
      },

      async run(sql: string, params: unknown[] = []): Promise<RunResult> {
        const stmt = sqlite.prepare(sql);
        const res = stmt.run(...params.map(toSqliteParam));
        return { changes: Number(res.changes ?? 0) };
      },

      async insert(sql: string, params: unknown[] = []): Promise<number> {
        const stmt = sqlite.prepare(sql);
        const res = stmt.run(...params.map(toSqliteParam));
        return Number(res.lastInsertRowid);
      },

      async exec(sql: string): Promise<void> {
        sqlite.exec(sql);
      },

      async getTableColumns(tableName: string): Promise<Set<string>> {
        const exists = sqlite
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get(tableName);
        if (!exists) return new Set();
        const safeName = tableName.replace(/[^a-zA-Z0-9_]/g, '');
        const cols = sqlite.prepare(`PRAGMA table_info(${safeName})`).all() as Array<{ name: string }>;
        return new Set(cols.map((c) => c.name));
      },

      async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
        if (inTx) {
          savepointCount += 1;
          const sp = `sp_${savepointCount}`;
          sqlite.exec(`SAVEPOINT ${sp}`);
          try {
            const result = await fn(exec);
            sqlite.exec(`RELEASE SAVEPOINT ${sp}`);
            return result;
          } catch (err) {
            try {
              sqlite.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
            } catch {
              // Ignore best-effort rollback.
            }
            throw err;
          }
        }

        const runTx = async () => {
          sqlite.exec('BEGIN IMMEDIATE');
          try {
            const txExec = makeExecutor(true);
            const result = await fn(txExec);
            sqlite.exec('COMMIT');
            return result;
          } catch (err) {
            try {
              sqlite.exec('ROLLBACK');
            } catch {
              // Ignore if SQLite already rolled back.
            }
            throw err;
          }
        };

        const next = txQueue.then(runTx, runTx);
        txQueue = next.then(
          () => undefined,
          () => undefined
        );
        return next;
      },
    };

    return exec;
  }

  const rootExecutor = makeExecutor(false);

  return {
    ...rootExecutor,

    async withSchemaLock<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      return fn(rootExecutor);
    },

    async close(): Promise<void> {
      try {
        sqlite.close();
      } catch {
        // Ignore if already closed.
      }
    },
  };
}

export function createAppDb(options: {
  sqlitePath: string;
  env?: NodeJS.ProcessEnv;
}): AppDb {
  const env = options.env ?? process.env;
  const pgUrl = resolvePostgresUrl(env);
  if (pgUrl) {
    return createPostgresDb(pgUrl);
  }

  if (env.VERCEL === '1') {
    throw new Error(
      'PostgreSQL connection string missing on Vercel. Configure DATABASE_URL (or DATABASE_URL_POOLED / POSTGRES_URL) in Vercel Project Settings -> Environment Variables.'
    );
  }

  return createSqliteDb(options.sqlitePath);
}
