import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
import { createSqliteDb, type AppDb } from './db';

function createTempDbPath(name: string): { dir: string; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `lifeshare-${name}-`));
  return { dir, file: path.join(dir, 'blood_donor.db') };
}

async function createUsersTable(
  db: AppDb,
  opts?: { withAccountStatus?: boolean; withCreatedAt?: boolean }
) {
  const extra: string[] = [];
  if (opts?.withAccountStatus) extra.push("account_status TEXT NOT NULL DEFAULT 'active'");
  if (opts?.withCreatedAt) extra.push("created_at TEXT NOT NULL DEFAULT ''");
  const suffix = extra.length > 0 ? `, ${extra.join(', ')}` : '';
  await db.exec(`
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

test('resolveAdminStatus returns exact public contract for all three states', async () => {
  const db = createSqliteDb(':memory:');
  await createUsersTable(db);
  await initBloodBankTables(db);
  const emptyEnv: NodeJS.ProcessEnv = {};

  assert.deepEqual(await resolveAdminStatus(db, false, emptyEnv), {
    mode: 'setup_required',
    configured: false,
    authenticated: false,
  });
  // Even if a stale flag says isAdminSession=true, an unconfigured DB must never report authenticated.
  assert.deepEqual(await resolveAdminStatus(db, true, emptyEnv), {
    mode: 'setup_required',
    configured: false,
    authenticated: false,
  });

  const created = await bootstrapAdminAtomically(db, {
    name: 'Chief Admin',
    email: 'Admin@Clinic.org',
    passwordHash: hashTestPassword('StrongPass!1'),
    nowIso: '2026-12-17T10:00:00.000Z',
  });
  assert.equal(created.ok, true);

  assert.deepEqual(await resolveAdminStatus(db, false, emptyEnv), {
    mode: 'login_required',
    configured: true,
    authenticated: false,
  });
  assert.deepEqual(await resolveAdminStatus(db, true, emptyEnv), {
    mode: 'authenticated',
    configured: true,
    authenticated: true,
  });
  await db.close();
});

test('admin account persists across SQLite file close, reopen, and re-init without overwrite', async () => {
  const { dir, file } = createTempDbPath('persist');
  try {
    const db1 = createSqliteDb(file);
    await createUsersTable(db1, { withAccountStatus: true });
    await initBloodBankTables(db1);

    const passwordHash = hashTestPassword('PersistPass!42');
    const first = await bootstrapAdminAtomically(db1, {
      name: ' Dr. Rao ',
      email: ' DR.RAO@EXAMPLE.ORG ',
      passwordHash,
      nowIso: '2026-12-17T10:00:00.000Z',
    });
    assert.equal(first.ok, true);
    assert.equal(fs.existsSync(`${file}-wal`), false);
    await db1.close();

    // Simulate backend restart opening the exact same SQLite file and running migrations.
    const db2 = createSqliteDb(file);
    await createUsersTable(db2, { withAccountStatus: true });
    await initBloodBankTables(db2);

    assert.equal(await hasAnyDbAdmin(db2), true);
    const loaded = await getClaimedAdmin(db2);
    assert.ok(loaded);
    assert.equal(loaded.email, 'dr.rao@example.org');
    assert.equal(loaded.name, 'Dr. Rao');
    assert.equal(loaded.password_hash, passwordHash);
    assert.notEqual(loaded.password_hash, 'PersistPass!42');

    // Second bootstrap attempt is permanently rejected.
    const second = await bootstrapAdminAtomically(db2, {
      name: 'Second Admin',
      email: 'other@example.org',
      passwordHash: hashTestPassword('OtherPass!99'),
      nowIso: '2026-12-17T11:00:00.000Z',
    });
    assert.deepEqual(second, { ok: false, reason: 'already_claimed' });

    assert.deepEqual(await resolveAdminStatus(db2, false, {}), {
      mode: 'login_required',
      configured: true,
      authenticated: false,
    });
    await db2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy users row with role=admin is recognized on both minimal and migrated schemas', async () => {
  // Minimal users table (no account_status or created_at columns)
  const dbMin = createSqliteDb(':memory:');
  await createUsersTable(dbMin);
  await initBloodBankTables(dbMin);
  const legacyHash = hashTestPassword('LegacyPass!1');
  await dbMin.run('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)', [
    'Legacy Owner',
    'legacy@example.org',
    legacyHash,
    'Admin',
  ]);

  assert.equal(await hasAnyDbAdmin(dbMin), true);
  const claimedMin = await getClaimedAdmin(dbMin);
  assert.ok(claimedMin);
  assert.equal(claimedMin.email, 'legacy@example.org');
  assert.equal(claimedMin.password_hash, legacyHash);
  assert.deepEqual(
    await bootstrapAdminAtomically(dbMin, {
      name: 'New',
      email: 'new@example.org',
      passwordHash: hashTestPassword('NewPass!23'),
      nowIso: '2026-12-17T12:00:00.000Z',
    }),
    { ok: false, reason: 'already_claimed' }
  );
  await dbMin.close();

  // Migrated users table with deactivated legacy admin still blocks re-setup
  const dbMig = createSqliteDb(':memory:');
  await createUsersTable(dbMig, { withAccountStatus: true, withCreatedAt: true });
  await initBloodBankTables(dbMig);
  await dbMig.run(
    'INSERT INTO users (name, email, password, role, account_status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['Old Admin', 'old@example.org', legacyHash, 'admin', 'deactivated', '2026-01-01T00:00:00Z']
  );

  assert.equal(await hasAnyDbAdmin(dbMig), true);
  assert.equal(await getClaimedAdmin(dbMig), null);
  assert.deepEqual(await resolveAdminStatus(dbMig, false, {}), {
    mode: 'login_required',
    configured: true,
    authenticated: false,
  });
  await dbMig.close();
});

test('getEnvAdminCredentials ignores placeholders and configures admin on empty DB', async () => {
  const db = createSqliteDb(':memory:');
  await createUsersTable(db);
  await initBloodBankTables(db);

  assert.equal(getEnvAdminCredentials({}), null);
  assert.equal(
    getEnvAdminCredentials({ ADMIN_EMAIL: 'MY_ADMIN_EMAIL', ADMIN_PASSWORD: 'YOUR_ADMIN_PASSWORD' }),
    null
  );
  assert.equal(await isAdminConfigured(db, {}), false);

  const envWithCreds: NodeJS.ProcessEnv = {
    ADMIN_EMAIL: '  Ops@BloodConnect.org ',
    ADMIN_PASSWORD: '  SecretPass!99 ',
  };
  assert.deepEqual(getEnvAdminCredentials(envWithCreds), {
    email: 'ops@bloodconnect.org',
    password: 'SecretPass!99',
  });
  assert.equal(await isAdminConfigured(db, envWithCreds), true);
  assert.deepEqual(await resolveAdminStatus(db, false, envWithCreds), {
    mode: 'login_required',
    configured: true,
    authenticated: false,
  });
  await db.close();
});
