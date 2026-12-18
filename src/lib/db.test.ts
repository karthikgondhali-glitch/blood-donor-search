import assert from 'node:assert/strict';
import test from 'node:test';
import {
  convertSqlPlaceholders,
  createAppDb,
  getUniqueViolationTarget,
  resolvePostgresUrl,
} from './db';

test('convertSqlPlaceholders translates ? outside quotes and comments to $1..$n', () => {
  assert.equal(
    convertSqlPlaceholders('SELECT * FROM users WHERE LOWER(email) = ? AND role = ?'),
    'SELECT * FROM users WHERE LOWER(email) = $1 AND role = $2'
  );
  assert.equal(
    convertSqlPlaceholders("SELECT '?' AS q, id FROM users WHERE name = ? AND note = 'it''s ?'"),
    "SELECT '?' AS q, id FROM users WHERE name = $1 AND note = 'it''s ?'"
  );
  assert.equal(
    convertSqlPlaceholders('SELECT id FROM users -- comment ?\nWHERE id = ?'),
    'SELECT id FROM users -- comment ?\nWHERE id = $1'
  );
});

test('resolvePostgresUrl prioritizes DATABASE_URL_POOLED and ignores placeholders', () => {
  assert.equal(
    resolvePostgresUrl({
      DATABASE_URL_POOLED: 'postgres://pooled.example/db',
      DATABASE_URL: 'postgres://direct.example/db',
    }),
    'postgres://pooled.example/db'
  );
  assert.equal(
    resolvePostgresUrl({
      DATABASE_URL: 'MY_DATABASE_URL',
      POSTGRES_URL: 'postgres://fallback.example/db',
    }),
    'postgres://fallback.example/db'
  );
  assert.equal(resolvePostgresUrl({ DATABASE_URL: '' }), '');
});

test('getUniqueViolationTarget detects both Postgres 23505 and SQLite unique errors', () => {
  assert.equal(
    getUniqueViolationTarget({ code: '23505', constraint: 'users_email_key' }),
    'users.email'
  );
  assert.equal(
    getUniqueViolationTarget({ code: '23505', constraint: 'blood_banks_registration_number_key' }),
    'blood_banks.registration_number'
  );
  assert.equal(
    getUniqueViolationTarget(new Error('UNIQUE constraint failed: blood_banks.email')),
    'blood_banks.email'
  );
  assert.equal(getUniqueViolationTarget(new Error('other error')), null);
});

test('createAppDb requires PostgreSQL URL when VERCEL=1', () => {
  assert.throws(
    () =>
      createAppDb({
        sqlitePath: ':memory:',
        env: { VERCEL: '1' },
      }),
    /PostgreSQL connection string missing on Vercel/
  );
});
