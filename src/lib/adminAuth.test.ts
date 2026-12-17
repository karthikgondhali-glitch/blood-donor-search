import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  bootstrapAdminAtomically,
  getClaimedAdmin,
  hasAnyDbAdmin,
  initBloodBankTables,
} from './bloodBankDb';
import {
  getEnvAdminCredentials,
  isAdminConfigured,
  resolveAdminStatus,
} from './bloodBankRoutes';

function createTempDbPath(name: string): { dir: string; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `lifeshare-${name}-`));
  return { dir, file: path.join(dir, 'blood_donor.db') };
}

function createUsersTable(db: DatabaseSync, opts?: { withAccountStatus?: boolean; withCreatedAt?: boolean }) {
  const extra: string[] = [];
  if (opts?.withAccountStatus) extra.push("account_status TEXT NOT NULL DEFAULT 'active'");
  if (opts?.withCreatedAt) extra.push("created_at TEXT NOT NULL DEFAULT ''");
  const suffix = extra.length > 0 ? `, ${extra.join(', ')}` : '';
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL${suffix}
    );
    CREATE TABLE IF NOT EXISTS urgent_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT
    );
  `);
}

function hashTestPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

test('resolveAdminStatus returns exact public contract for all three states', () => {
  const db = new DatabaseSync(':memory:');
  createUsersTable(db);
  initBloodBankTables(db);
  const emptyEnv: NodeJS.ProcessEnv = {};

  assert.deepEqual(resolveAdminStatus(db, false, emptyEnv), {
    mode: 'setup_required',
    configured: false,
    authenticated: false,
  });
  // Even if a stale flag says isAdminSession=true, an unconfigured DB must never report authenticated.
  assert.deepEqual(resolveAdminStatus(db, true, emptyEnv), {
    mode: 'setup_required',
    configured: false,
    authenticated: false,
  });

  const created = bootstrapAdminAtomically(db, {
    name: 'Chief Admin',
    email: 'Admin@Clinic.org',
    passwordHash: hashTestPassword('StrongPass!1'),
    nowIso: '2026-12-17T10:00:00.000Z',
  });
  assert.equal(created.ok, true);

  assert.deepEqual(resolveAdminStatus(db, false, emptyEnv), {
    mode: 'login_required',
    configured: true,
    authenticated: false,
  });
  assert.deepEqual(resolveAdminStatus(db, true, emptyEnv), {
    mode: 'authenticated',
    configured: true,
    authenticated: true,
  });
  db.close();
});

test('admin account persists across SQLite file close, reopen, and re-init without overwrite', () => {
  const { dir, file } = createTempDbPath('persist');
  try {
    const db1 = new DatabaseSync(file);
    db1.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    createUsersTable(db1, { withAccountStatus: true });
    initBloodBankTables(db1);

    const passwordHash = hashTestPassword('PersistPass!42');
    const first = bootstrapAdminAtomically(db1, {
      name: ' Dr. Rao ',
      email: ' DR.RAO@EXAMPLE.ORG ',
      passwordHash,
      nowIso: '2026-12-17T10:00:00.000Z',
    });
    assert.equal(first.ok, true);
    assert.equal(fs.existsSync(`${file}-wal`), false);
    db1.close();

    // Simulate backend restart opening the exact same SQLite file and running migrations.
    const db2 = new DatabaseSync(file);
    db2.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    createUsersTable(db2, { withAccountStatus: true });
    initBloodBankTables(db2);

    assert.equal(hasAnyDbAdmin(db2), true);
    const loaded = getClaimedAdmin(db2);
    assert.ok(loaded);
    assert.equal(loaded.email, 'dr.rao@example.org');
    assert.equal(loaded.name, 'Dr. Rao');
    assert.equal(loaded.password_hash, passwordHash);
    assert.notEqual(loaded.password_hash, 'PersistPass!42');

    // Second bootstrap attempt is permanently rejected.
    const second = bootstrapAdminAtomically(db2, {
      name: 'Second Admin',
      email: 'other@example.org',
      passwordHash: hashTestPassword('OtherPass!99'),
      nowIso: '2026-12-17T11:00:00.000Z',
    });
    assert.deepEqual(second, { ok: false, reason: 'already_claimed' });

    assert.deepEqual(resolveAdminStatus(db2, false, {}), {
      mode: 'login_required',
      configured: true,
      authenticated: false,
    });
    db2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy users row with role=admin is recognized on both minimal and migrated schemas', () => {
  // Minimal users table (no account_status or created_at columns)
  const dbMin = new DatabaseSync(':memory:');
  createUsersTable(dbMin);
  initBloodBankTables(dbMin);
  const legacyHash = hashTestPassword('LegacyPass!1');
  dbMin
    .prepare('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)')
    .run('Legacy Owner', 'legacy@example.org', legacyHash, 'Admin');

  assert.equal(hasAnyDbAdmin(dbMin), true);
  const claimedMin = getClaimedAdmin(dbMin);
  assert.ok(claimedMin);
  assert.equal(claimedMin.email, 'legacy@example.org');
  assert.equal(claimedMin.password_hash, legacyHash);
  assert.deepEqual(
    bootstrapAdminAtomically(dbMin, {
      name: 'New',
      email: 'new@example.org',
      passwordHash: hashTestPassword('NewPass!23'),
      nowIso: '2026-12-17T12:00:00.000Z',
    }),
    { ok: false, reason: 'already_claimed' }
  );
  dbMin.close();

  // Migrated users table with deactivated legacy admin still blocks re-setup
  const dbMig = new DatabaseSync(':memory:');
  createUsersTable(dbMig, { withAccountStatus: true, withCreatedAt: true });
  initBloodBankTables(dbMig);
  dbMig
    .prepare(
      'INSERT INTO users (name, email, password, role, account_status, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run('Old Admin', 'old@example.org', legacyHash, 'admin', 'deactivated', '2026-01-01T00:00:00Z');

  assert.equal(hasAnyDbAdmin(dbMig), true);
  assert.equal(getClaimedAdmin(dbMig), null);
  assert.deepEqual(resolveAdminStatus(dbMig, false, {}), {
    mode: 'login_required',
    configured: true,
    authenticated: false,
  });
  dbMig.close();
});

test('getEnvAdminCredentials ignores placeholders and configures admin on empty DB', () => {
  const db = new DatabaseSync(':memory:');
  createUsersTable(db);
  initBloodBankTables(db);

  assert.equal(getEnvAdminCredentials({}), null);
  assert.equal(
    getEnvAdminCredentials({ ADMIN_EMAIL: 'MY_ADMIN_EMAIL', ADMIN_PASSWORD: 'YOUR_ADMIN_PASSWORD' }),
    null
  );
  assert.equal(isAdminConfigured(db, {}), false);

  const envWithCreds: NodeJS.ProcessEnv = {
    ADMIN_EMAIL: '  Ops@BloodConnect.org ',
    ADMIN_PASSWORD: '  SecretPass!99 ',
  };
  assert.deepEqual(getEnvAdminCredentials(envWithCreds), {
    email: 'ops@bloodconnect.org',
    password: 'SecretPass!99',
  });
  assert.equal(isAdminConfigured(db, envWithCreds), true);
  assert.deepEqual(resolveAdminStatus(db, false, envWithCreds), {
    mode: 'login_required',
    configured: true,
    authenticated: false,
  });
  db.close();
});
