import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  applicationDefault,
  cert,
  getApp as getAdminApp,
  getApps as getAdminApps,
  initializeApp as initializeAdminApp,
} from 'firebase-admin/app';
import {
  getMessaging as getAdminMessaging,
  type Messaging as AdminMessaging,
} from 'firebase-admin/messaging';
import { createServer as createViteServer } from 'vite';
import {
  BLOOD_GROUPS,
  type BloodComponent,
  type BloodGroup,
  computeUpdatedRequestStatus,
  formatLocalDate,
  getCompatibleDonorGroups,
  normalizeAvailability,
  type RequestStatus,
  validateDonorRegistration,
  validateSearcherRegistration,
  validateUrgentRequest,
} from './src/lib/bloodRules.ts';
import { registerDonorAtomically, upsertDonorFcmToken } from './src/lib/donorDb.ts';
import {
  findMatchingBloodBanksForUrgentRequest,
  initBloodBankTables,
} from './src/lib/bloodBankDb.ts';
import {
  createBloodBankRouter,
  isAdminConfigured,
  type AppSessionPayload,
} from './src/lib/bloodBankRoutes.ts';
import {
  initDonorAccountMigrations,
  isUserAccountActive,
} from './src/lib/adminDonorDb.ts';
import { createAdminDonorRouter } from './src/lib/adminDonorRoutes.ts';
import {
  buildUrgentPushPayload,
  extractPublicFirebaseConfig,
  formatDeviceLabel,
  isPermanentFcmError,
  isValidFcmToken,
  parseAdminFirebaseConfig,
  shouldNotifyDonor,
  validateDonorPushRegistration,
} from './src/lib/pushRules.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const configuredDbPath = (process.env.SQLITE_DB_PATH ?? '').trim();
const DB_PATH = configuredDbPath
  ? path.resolve(configuredDbPath)
  : path.resolve(__dirname, 'blood_donor.db');
const SESSION_COOKIE = 'lifeshare_session';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

type SessionPayload = AppSessionPayload;

interface AuthedRequest extends Request {
  sessionUser?: SessionPayload;
  deactivatedUser?: boolean;
}

function isUserSession(
  session: SessionPayload | undefined
): session is SessionPayload & { accountType: 'user'; userRole: 'donor' | 'searcher' } {
  return Boolean(
    session &&
      session.accountType === 'user' &&
      (session.userRole === 'donor' || session.userRole === 'searcher')
  );
}

function canAccessProtectedContacts(session: SessionPayload | undefined): boolean {
  return Boolean(session && (isUserSession(session) || session.accountType === 'admin'));
}

interface UrgentRequestRow {
  id: number;
  requester_user_id: number | null;
  patient_name: string;
  patient_blood_group: BloodGroup;
  blood_component: BloodComponent;
  units_required: number;
  hospital_name: string;
  hospital_address: string;
  city: string;
  contact_person_name: string;
  contact_phone: string;
  required_datetime: string;
  urgency_level: string;
  additional_info: string;
  status: RequestStatus;
  created_at: string;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signSession(payload: SessionPayload): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifySession(token: string | undefined): SessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(data, 'base64url').toString('utf8')
    ) as Partial<SessionPayload>;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (!parsed.userId || !parsed.userName || !parsed.userRole) return null;
    const accountType =
      parsed.accountType ??
      (parsed.userRole === 'donor' || parsed.userRole === 'searcher' ? 'user' : undefined);
    if (!accountType) return null;
    return {
      userId: parsed.userId,
      userName: parsed.userName,
      userRole: parsed.userRole,
      accountType,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

function getFirstForwardedHeader(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return '';
  return raw.split(',')[0].trim();
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  return getFirstForwardedHeader(req.headers['x-forwarded-proto']).toLowerCase() === 'https';
}

function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    let val = rawVal;
    try {
      val = decodeURIComponent(rawVal);
    } catch {
      val = rawVal;
    }
    result[key] = val;
  }
  return result;
}

function initDatabase(): DatabaseSync {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS donors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE,
      blood_group TEXT NOT NULL,
      city TEXT NOT NULL,
      phone TEXT NOT NULL,
      availability TEXT NOT NULL DEFAULT 'Available',
      can_donate_platelets INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS urgent_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requester_user_id INTEGER,
      patient_name TEXT NOT NULL,
      patient_blood_group TEXT NOT NULL,
      blood_component TEXT NOT NULL,
      units_required INTEGER NOT NULL,
      hospital_name TEXT NOT NULL,
      hospital_address TEXT NOT NULL,
      city TEXT NOT NULL,
      contact_person_name TEXT NOT NULL,
      contact_phone TEXT NOT NULL,
      required_datetime TEXT NOT NULL,
      urgency_level TEXT NOT NULL,
      additional_info TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending',
      created_at TEXT NOT NULL,
      FOREIGN KEY(requester_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS urgent_request_responses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL,
      donor_id INTEGER NOT NULL,
      response_status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      responded_at TEXT NOT NULL,
      UNIQUE(request_id, donor_id),
      FOREIGN KEY(request_id) REFERENCES urgent_requests(id),
      FOREIGN KEY(donor_id) REFERENCES donors(id)
    );

    CREATE TABLE IF NOT EXISTS fcm_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      fcm_token TEXT UNIQUE NOT NULL,
      device_label TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_fcm_tokens_user_id ON fcm_tokens(user_id);
  `);

  // Safe schema migration for existing donors table
  const donorCols = db.prepare('PRAGMA table_info(donors)').all() as Array<{ name: string }>;
  const hasPlateletsCol = donorCols.some((c) => c.name === 'can_donate_platelets');
  if (!hasPlateletsCol) {
    db.exec('ALTER TABLE donors ADD COLUMN can_donate_platelets INTEGER NOT NULL DEFAULT 0;');
    db.prepare(
      "UPDATE donors SET can_donate_platelets = 1 WHERE blood_group IN ('O-', 'A+', 'O+') AND availability = 'Available'"
    ).run();
  }

  initDonorAccountMigrations(db);

  const countRow = db.prepare('SELECT COUNT(*) as total FROM users').get() as { total: number };
  if (countRow.total === 0) {
    const seedDonors = [
      {
        name: 'Vikas Sharma',
        email: 'vikas.donor@example.org',
        password: hashPassword('DonorDemo123!'),
        blood_group: 'A+',
        city: 'Bengaluru',
        phone: '+91 98450 11201',
        availability: 'Available',
        can_donate_platelets: 1,
      },
      {
        name: 'Chandra Mohan',
        email: 'chandra.donor@example.org',
        password: hashPassword('DonorDemo123!'),
        blood_group: 'O+',
        city: 'Patna',
        phone: '+91 98450 11202',
        availability: 'Available',
        can_donate_platelets: 1,
      },
      {
        name: 'Shabri Nair',
        email: 'shabri.donor@example.org',
        password: hashPassword('DonorDemo123!'),
        blood_group: 'B+',
        city: 'Patna',
        phone: '+91 98450 11203',
        availability: 'Available',
        can_donate_platelets: 0,
      },
      {
        name: 'Samiulla Khan',
        email: 'samiulla.donor@example.org',
        password: hashPassword('DonorDemo123!'),
        blood_group: 'O-',
        city: 'Bengaluru',
        phone: '+91 98450 11204',
        availability: 'Available',
        can_donate_platelets: 1,
      },
      {
        name: 'Zahid Ahmed',
        email: 'zahid.donor@example.org',
        password: hashPassword('DonorDemo123!'),
        blood_group: 'O+',
        city: 'Bengaluru',
        phone: '+91 98450 11205',
        availability: 'Unavailable',
        can_donate_platelets: 0,
      },
    ];

    const insertUser = db.prepare(
      'INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)'
    );
    const insertDonor = db.prepare(
      'INSERT INTO donors (user_id, blood_group, city, phone, availability, can_donate_platelets) VALUES (?, ?, ?, ?, ?, ?)'
    );

    db.exec('BEGIN');
    try {
      for (const donor of seedDonors) {
        const res = insertUser.run(donor.name, donor.email, donor.password, 'donor');
        insertDonor.run(
          Number(res.lastInsertRowid),
          donor.blood_group,
          donor.city,
          donor.phone,
          donor.availability,
          donor.can_donate_platelets
        );
      }
      insertUser.run(
        'Ananya Verma',
        'ananya.searcher@example.org',
        hashPassword('SearcherDemo123!'),
        'searcher'
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const urgentCountRow = db
    .prepare('SELECT COUNT(*) as total FROM urgent_requests')
    .get() as { total: number };
  if (urgentCountRow.total === 0) {
    const insertUrgent = db.prepare(`
      INSERT INTO urgent_requests (
        requester_user_id, patient_name, patient_blood_group, blood_component,
        units_required, hospital_name, hospital_address, city,
        contact_person_name, contact_phone, required_datetime, urgency_level,
        additional_info, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const nowIso = new Date().toISOString();
    insertUrgent.run(
      null,
      'Raghavendra Rao',
      'O-',
      'Red Blood Cells (RBC)',
      2,
      'St. Philomena Medical Center',
      '4 Campbell Road, Vivek Nagar',
      'Bengaluru',
      'Dr. Kavitha Rao',
      '+91 80 5550 1420',
      '2026-12-07T18:00',
      'Critical',
      'Emergency trauma transfusion; crossmatch sample ready at blood bank.',
      'Pending',
      nowIso
    );
    insertUrgent.run(
      null,
      'Meenakshi Devi',
      'A+',
      'Platelets',
      1,
      'City Care Hematology Wing',
      '22 Residency Road',
      'Bengaluru',
      'Nurse Priya Nair',
      '+91 80 5550 1890',
      '2026-12-07T12:00',
      'High',
      'Single-donor apheresis platelets requested after ward screening.',
      'Fulfilled',
      nowIso
    );
  }

  initBloodBankTables(db);
  return db;
}

function findMatchingDonors(
  db: DatabaseSync,
  reqRow: UrgentRequestRow,
  sessionUser?: SessionPayload
) {
  const compatibleGroups = getCompatibleDonorGroups(
    reqRow.patient_blood_group,
    reqRow.blood_component
  );
  const placeholders = compatibleGroups.map(() => '?').join(', ');
  const requiresPlatelets = reqRow.blood_component === 'Platelets';

  let sql = `
    SELECT
      d.id,
      u.name,
      u.email,
      d.blood_group,
      d.city,
      d.phone,
      d.availability,
      d.can_donate_platelets,
      r.response_status,
      r.responded_at
    FROM donors d
    JOIN users u ON d.user_id = u.id
    LEFT JOIN urgent_request_responses r
      ON r.donor_id = d.id AND r.request_id = ?
    WHERE u.role = 'donor'
      AND u.account_status = 'active'
      AND d.availability = 'Available'
      AND d.blood_group IN (${placeholders})
      AND LOWER(d.city) LIKE LOWER(?)
  `;

  if (requiresPlatelets) {
    sql += ' AND d.can_donate_platelets = 1';
  }

  sql += `
    ORDER BY
      CASE WHEN d.blood_group = ? THEN 0 ELSE 1 END,
      CASE WHEN LOWER(d.city) = LOWER(?) THEN 0 ELSE 1 END,
      d.id DESC
  `;

  const params: Array<string | number> = [
    reqRow.id,
    ...compatibleGroups,
    `%${reqRow.city.trim()}%`,
    reqRow.patient_blood_group,
    reqRow.city.trim(),
  ];

  const rows = db.prepare(sql).all(...params) as Array<{
    id: number;
    name: string;
    email: string;
    blood_group: string;
    city: string;
    phone: string;
    availability: string;
    can_donate_platelets: number;
    response_status: string | null;
    responded_at: string | null;
  }>;

  const isAuthenticated = canAccessProtectedContacts(sessionUser);

  const matchingDonors = rows.map((d) => ({
    id: d.id,
    name: d.name,
    blood_group: d.blood_group,
    city: d.city,
    availability: d.availability,
    can_donate_platelets: Boolean(d.can_donate_platelets),
    exact_match: d.blood_group === reqRow.patient_blood_group,
    response_status: d.response_status,
    responded_at: d.responded_at,
    contact_locked: !isAuthenticated,
    phone: isAuthenticated ? d.phone : null,
    email: isAuthenticated ? d.email : null,
  }));

  return {
    compatibleGroups,
    matchingDonors,
  };
}

let cachedAdminMessaging: AdminMessaging | null | undefined;

function getFirebaseAdminMessaging(): AdminMessaging | null {
  if (cachedAdminMessaging !== undefined) {
    return cachedAdminMessaging;
  }
  const adminConfig = parseAdminFirebaseConfig(process.env);
  if (adminConfig.mode === 'none') {
    cachedAdminMessaging = null;
    return null;
  }
  try {
    const app =
      getAdminApps().length > 0
        ? getAdminApp()
        : adminConfig.mode === 'service_account'
        ? initializeAdminApp({
            credential: cert({
              projectId: adminConfig.projectId,
              clientEmail: adminConfig.clientEmail,
              privateKey: adminConfig.privateKey,
            }),
            projectId: adminConfig.projectId,
          })
        : initializeAdminApp({
            credential: applicationDefault(),
            projectId: adminConfig.projectId,
          });
    cachedAdminMessaging = getAdminMessaging(app);
    return cachedAdminMessaging;
  } catch (err) {
    console.error('Failed to initialize Firebase Admin Messaging:', (err as Error).message);
    cachedAdminMessaging = null;
    return null;
  }
}

function getPushNotificationTargets(db: DatabaseSync, reqRow: UrgentRequestRow) {
  const requiresPlatelets = reqRow.blood_component === 'Platelets';
  const sql = `
    SELECT
      t.fcm_token,
      t.user_id,
      u.role,
      u.account_status,
      d.availability,
      d.blood_group,
      d.can_donate_platelets
    FROM fcm_tokens t
    JOIN donors d ON d.user_id = t.user_id
    JOIN users u ON u.id = t.user_id
    WHERE t.is_active = 1
      AND u.role = 'donor'
      AND u.account_status = 'active'
      AND d.availability = 'Available'
      AND UPPER(TRIM(d.blood_group)) = UPPER(TRIM(?))
      ${requiresPlatelets ? 'AND d.can_donate_platelets = 1' : ''}
  `;

  const rows = db.prepare(sql).all(reqRow.patient_blood_group) as unknown as Array<{
    fcm_token: string;
    user_id: number;
    role: string;
    account_status: string;
    availability: string;
    blood_group: string;
    can_donate_platelets: number;
  }>;

  const uniqueTokens = new Set<string>();
  const uniqueDonors = new Set<number>();
  for (const row of rows) {
    if (
      shouldNotifyDonor({
        role: row.role,
        accountStatus: row.account_status,
        availability: row.availability,
        donorBloodGroup: row.blood_group,
        donorCanDonatePlatelets: Boolean(row.can_donate_platelets),
        requestBloodGroup: reqRow.patient_blood_group,
        requestComponent: reqRow.blood_component,
      }) &&
      isValidFcmToken(row.fcm_token)
    ) {
      uniqueTokens.add(row.fcm_token);
      uniqueDonors.add(Number(row.user_id));
    }
  }

  return {
    tokens: Array.from(uniqueTokens),
    eligibleDonorCount: uniqueDonors.size,
  };
}

function resolveHttpsAppLink(targetPath = '/urgent-request'): string | undefined {
  const raw = (process.env.APP_URL ?? '').trim();
  if (!raw) return undefined;
  try {
    const parsed = new URL(targetPath, raw);
    if (parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export interface PushDispatchSummary {
  configured: boolean;
  eligibleDonorCount: number;
  tokenCount: number;
  sentCount: number;
  failedCount: number;
  removedInvalidTokens: number;
}

async function dispatchUrgentRequestNotifications(
  db: DatabaseSync,
  reqRow: UrgentRequestRow
): Promise<PushDispatchSummary> {
  const { tokens, eligibleDonorCount } = getPushNotificationTargets(db, reqRow);
  const messaging = getFirebaseAdminMessaging();
  if (!messaging) {
    return {
      configured: false,
      eligibleDonorCount,
      tokenCount: tokens.length,
      sentCount: 0,
      failedCount: 0,
      removedInvalidTokens: 0,
    };
  }

  if (tokens.length === 0) {
    return {
      configured: true,
      eligibleDonorCount: 0,
      tokenCount: 0,
      sentCount: 0,
      failedCount: 0,
      removedInvalidTokens: 0,
    };
  }

  const dataPayload = { ...buildUrgentPushPayload(reqRow), audience: 'donor' };
  const httpsLink = resolveHttpsAppLink('/urgent-request');
  let sentCount = 0;
  let failedCount = 0;
  const staleTokens: string[] = [];

  // FCM multicast accepts up to 500 registration tokens per batch.
  const BATCH_SIZE = 500;
  for (let i = 0; i < tokens.length; i += BATCH_SIZE) {
    const batch = tokens.slice(i, i + BATCH_SIZE);
    try {
      const response = await messaging.sendEachForMulticast({
        tokens: batch,
        data: dataPayload,
        webpush: {
          headers: {
            Urgency: 'high',
            TTL: '3600',
          },
          ...(httpsLink ? { fcmOptions: { link: httpsLink } } : {}),
        },
      });
      sentCount += response.successCount;
      failedCount += response.failureCount;
      response.responses.forEach((item, idx) => {
        if (!item.success && isPermanentFcmError(item.error?.code)) {
          staleTokens.push(batch[idx]);
        }
      });
    } catch (err) {
      failedCount += batch.length;
      console.error('FCM multicast batch failed:', (err as Error).message);
    }
  }

  if (staleTokens.length > 0) {
    const deleteStmt = db.prepare('DELETE FROM fcm_tokens WHERE fcm_token = ?');
    for (const stale of staleTokens) {
      deleteStmt.run(stale);
    }
  }

  return {
    configured: true,
    eligibleDonorCount,
    tokenCount: tokens.length,
    sentCount,
    failedCount,
    removedInvalidTokens: staleTokens.length,
  };
}

/**
 * Dispatches a data-only FCM push strictly to a single blood bank's registered
 * browser tokens (stored in blood_bank_fcm_tokens, completely separate from donors).
 */
async function sendBloodBankPushToBank(
  db: DatabaseSync,
  bloodBankId: number,
  payload: Record<string, string>
): Promise<{ configured: boolean; tokenCount: number; sentCount: number }> {
  const rows = db
    .prepare(
      `SELECT fcm_token
       FROM blood_bank_fcm_tokens
       WHERE blood_bank_id = ? AND is_active = 1`
    )
    .all(bloodBankId) as unknown as Array<{ fcm_token: string }>;

  const tokens = Array.from(
    new Set(rows.map((r) => r.fcm_token).filter((t) => isValidFcmToken(t)))
  );

  const messaging = getFirebaseAdminMessaging();
  if (!messaging) {
    return { configured: false, tokenCount: tokens.length, sentCount: 0 };
  }
  if (tokens.length === 0) {
    return { configured: true, tokenCount: 0, sentCount: 0 };
  }

  const dataPayload = { ...payload, audience: 'blood_bank' };
  const httpsLink = resolveHttpsAppLink('/blood-bank/dashboard');
  let sentCount = 0;
  const staleTokens: string[] = [];

  try {
    const response = await messaging.sendEachForMulticast({
      tokens,
      data: dataPayload,
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: '3600',
        },
        ...(httpsLink ? { fcmOptions: { link: httpsLink } } : {}),
      },
    });
    sentCount += response.successCount;
    response.responses.forEach((item, idx) => {
      if (!item.success && isPermanentFcmError(item.error?.code)) {
        staleTokens.push(tokens[idx]);
      }
    });
  } catch (err) {
    console.error('Blood bank FCM multicast failed:', (err as Error).message);
  }

  if (staleTokens.length > 0) {
    const deleteStmt = db.prepare('DELETE FROM blood_bank_fcm_tokens WHERE fcm_token = ?');
    for (const stale of staleTokens) {
      deleteStmt.run(stale);
    }
  }

  return { configured: true, tokenCount: tokens.length, sentCount };
}

async function startServer() {
  const db = initDatabase();
  const app = express();

  app.use(express.json());
  app.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    // Origin verification for state-changing requests
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = req.headers.origin;
      const expectedHost =
        getFirstForwardedHeader(req.headers['x-forwarded-host']) || (req.headers.host ?? '').trim();
      if (origin && expectedHost) {
        try {
          const parsedOrigin = new URL(origin);
          if (parsedOrigin.host !== expectedHost) {
            res.status(403).json({ error: 'Cross-origin request rejected.' });
            return;
          }
        } catch {
          res.status(403).json({ error: 'Invalid request origin.' });
          return;
        }
      }
    }

    const cookies = parseCookies(req.headers.cookie);
    const session = verifySession(cookies[SESSION_COOKIE]);
    if (session) {
      if (session.accountType === 'admin' && !isAdminConfigured(db)) {
        clearAuthCookie(req, res);
      } else if (session.accountType === 'user' && !isUserAccountActive(db, session.userId)) {
        clearAuthCookie(req, res);
        req.deactivatedUser = true;
      } else {
        req.sessionUser = session;
      }
    }
    next();
  });

  function setAuthCookie(req: Request, res: Response, payload: Omit<SessionPayload, 'exp'>) {
    const token = signSession({
      ...payload,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });
    const isHttps = isHttpsRequest(req);
    const cookieFlags = isHttps
      ? 'Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=604800'
      : 'Path=/; HttpOnly; SameSite=Lax; Max-Age=604800';
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${cookieFlags}`);
  }

  function clearAuthCookie(req: Request, res: Response) {
    const isHttps = isHttpsRequest(req);
    const cookieFlags = isHttps
      ? 'Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0'
      : 'Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; ${cookieFlags}`);
  }

  // Firebase Cloud Messaging service worker with runtime-injected public web config
  app.get('/firebase-messaging-sw.js', (_req: Request, res: Response) => {
    const publicSwPath = path.join(__dirname, 'public', 'firebase-messaging-sw.js');
    const distSwPath = path.join(__dirname, 'dist', 'firebase-messaging-sw.js');
    const swPath = fs.existsSync(publicSwPath) ? publicSwPath : distSwPath;
    if (!fs.existsSync(swPath)) {
      res.status(404).type('text/plain').send('Service worker not found.');
      return;
    }

    const template = fs.readFileSync(swPath, 'utf-8');
    const { configured, config } = extractPublicFirebaseConfig(process.env);
    const serializedConfig =
      configured && config
        ? JSON.stringify(config)
            .replace(/</g, '\\u003c')
            .replace(/>/g, '\\u003e')
            .replace(/\u2028/g, '\\u2028')
            .replace(/\u2029/g, '\\u2029')
        : 'null';

    const rendered = template.replace('/*__FIREBASE_CONFIG__*/ null', () => serializedConfig);
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Service-Worker-Allowed', '/');
    res.send(rendered);
  });

  // Public Firebase Web config for browser push setup (never includes private keys)
  app.get('/api/notifications/config', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(extractPublicFirebaseConfig(process.env));
  });

  // Donor Push Notification Status (lists device metadata only; never returns raw tokens)
  app.get('/api/notifications/status', (req: AuthedRequest, res: Response) => {
    if (req.deactivatedUser) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }
    if (!req.sessionUser) {
      res.status(401).json({ error: 'Please log in to view notification settings.' });
      return;
    }
    if (!isUserSession(req.sessionUser) || req.sessionUser.userRole !== 'donor') {
      res.status(403).json({ error: 'Push alert registration is available for donor accounts only.' });
      return;
    }

    const devices = db
      .prepare(
        `SELECT id, device_label, updated_at
         FROM fcm_tokens
         WHERE user_id = ? AND is_active = 1
         ORDER BY updated_at DESC`
      )
      .all(req.sessionUser.userId) as Array<{
      id: number;
      device_label: string;
      updated_at: string;
    }>;

    const webConfig = extractPublicFirebaseConfig(process.env);
    const adminConfig = parseAdminFirebaseConfig(process.env);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      deviceCount: devices.length,
      devices,
      webConfigured: webConfig.configured,
      adminConfigured: adminConfig.mode !== 'none',
    });
  });

  // Check if a specific browser FCM token is already registered to the signed-in donor
  app.post('/api/notifications/token/check', (req: AuthedRequest, res: Response) => {
    if (req.deactivatedUser) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }
    if (!req.sessionUser) {
      res.status(401).json({ error: 'Please log in first.' });
      return;
    }
    if (!isUserSession(req.sessionUser) || req.sessionUser.userRole !== 'donor') {
      res.status(403).json({ error: 'Only donor accounts can check push alert registration.' });
      return;
    }
    const rawToken = typeof req.body?.fcm_token === 'string' ? req.body.fcm_token.trim() : '';
    if (!isValidFcmToken(rawToken)) {
      res.json({ registered: false });
      return;
    }
    const existing = db
      .prepare(
        'SELECT id FROM fcm_tokens WHERE user_id = ? AND fcm_token = ? AND is_active = 1'
      )
      .get(req.sessionUser.userId, rawToken);
    res.json({ registered: Boolean(existing) });
  });

  // Register or update an FCM token for the signed-in donor (persists after logout)
  app.post('/api/notifications/token', (req: AuthedRequest, res: Response) => {
    if (req.deactivatedUser) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }
    if (!req.sessionUser) {
      res.status(401).json({ error: 'Please log in to enable push notifications.' });
      return;
    }
    if (!isUserSession(req.sessionUser) || req.sessionUser.userRole !== 'donor') {
      res.status(403).json({ error: 'Only donor accounts can register for urgent blood alerts.' });
      return;
    }

    const token = typeof req.body?.fcm_token === 'string' ? req.body.fcm_token.trim() : '';
    if (!isValidFcmToken(token)) {
      res.status(400).json({ error: 'A valid Firebase push registration token is required.' });
      return;
    }

    const customLabel =
      typeof req.body?.device_label === 'string' ? req.body.device_label.trim().slice(0, 100) : '';
    const deviceLabel = customLabel || formatDeviceLabel(req.headers['user-agent']);
    const nowIso = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE');
    try {
      upsertDonorFcmToken(db, req.sessionUser.userId, token, deviceLabel, nowIso);
      db.exec('COMMIT');
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Transaction was already rolled back by SQLite.
      }
      res.status(500).json({ error: 'Unable to store push notification token.' });
      return;
    }

    const countRow = db
      .prepare('SELECT COUNT(*) as total FROM fcm_tokens WHERE user_id = ? AND is_active = 1')
      .get(req.sessionUser.userId) as { total: number };

    res.status(200).json({
      message: 'Browser push notifications enabled. Alerts will remain active after logout.',
      deviceCount: Number(countRow.total ?? 0),
    });
  });

  // Explicitly remove the signed-in donor's current device token or all of their tokens
  app.delete('/api/notifications/token', (req: AuthedRequest, res: Response) => {
    if (req.deactivatedUser) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }
    if (!req.sessionUser) {
      res.status(401).json({ error: 'Please log in to manage notification settings.' });
      return;
    }
    if (!isUserSession(req.sessionUser) || req.sessionUser.userRole !== 'donor') {
      res.status(403).json({ error: 'Only donor accounts can manage push alert tokens.' });
      return;
    }

    if (req.body?.all === true) {
      db.prepare('DELETE FROM fcm_tokens WHERE user_id = ?').run(req.sessionUser.userId);
      res.json({ message: 'Push alerts disabled for all your registered devices.', deviceCount: 0 });
      return;
    }

    const token = typeof req.body?.fcm_token === 'string' ? req.body.fcm_token.trim() : '';
    if (!isValidFcmToken(token)) {
      res.status(400).json({ error: 'A valid token is required to remove this device.' });
      return;
    }

    db.prepare('DELETE FROM fcm_tokens WHERE user_id = ? AND fcm_token = ?').run(
      req.sessionUser.userId,
      token
    );
    const countRow = db
      .prepare('SELECT COUNT(*) as total FROM fcm_tokens WHERE user_id = ? AND is_active = 1')
      .get(req.sessionUser.userId) as { total: number };

    res.json({
      message: 'Push alerts disabled on this browser.',
      deviceCount: Number(countRow.total ?? 0),
    });
  });

  // Homepage statistics (real SQLite queries)
  app.get('/api/stats', (_req: Request, res: Response) => {
    const row = db
      .prepare(
        `SELECT
           COUNT(*) as totalDonors,
           COALESCE(SUM(CASE WHEN d.availability = 'Available' THEN 1 ELSE 0 END), 0) as availableDonors
         FROM donors d
         JOIN users u ON d.user_id = u.id
         WHERE u.role = 'donor' AND u.account_status = 'active'`
      )
      .get() as { totalDonors: number; availableDonors: number };

    res.json({
      totalDonors: Number(row.totalDonors ?? 0),
      availableDonors: Number(row.availableDonors ?? 0),
      bloodGroupsSupported: BLOOD_GROUPS.length,
    });
  });

  // Current authenticated user
  app.get('/api/auth/me', (req: AuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!req.sessionUser) {
      res.json({ user: null });
      return;
    }
    if (req.sessionUser.accountType === 'blood_bank') {
      const bank = db
        .prepare(
          'SELECT id, name, verification_status, account_status FROM blood_banks WHERE id = ?'
        )
        .get(req.sessionUser.userId) as
        | {
            id: number;
            name: string;
            verification_status: 'pending' | 'verified' | 'rejected';
            account_status: 'active' | 'suspended';
          }
        | undefined;
      if (!bank || bank.account_status === 'suspended') {
        clearAuthCookie(req, res);
        res.json({ user: null });
        return;
      }
      res.json({
        user: {
          id: bank.id,
          name: bank.name,
          role: 'blood_bank',
          accountType: 'blood_bank',
          verificationStatus: bank.verification_status,
          accountStatus: bank.account_status,
        },
      });
      return;
    }
    if (req.sessionUser.accountType === 'admin') {
      res.json({
        user: {
          id: req.sessionUser.userId,
          name: req.sessionUser.userName,
          role: 'admin',
          accountType: 'admin',
        },
      });
      return;
    }
    res.json({
      user: {
        id: req.sessionUser.userId,
        name: req.sessionUser.userName,
        role: req.sessionUser.userRole,
        accountType: 'user',
      },
    });
  });

  // Register Donor
  app.post('/api/auth/register/donor', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const name = String(body.name ?? '').trim();
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '').trim();
    const blood_group = String(body.blood_group ?? '').trim();
    const city = String(body.city ?? '').trim();
    const phone = String(body.phone ?? '').trim();
    const availability = normalizeAvailability(body.availability);
    const can_donate_platelets = body.can_donate_platelets ? 1 : 0;

    const validation = validateDonorRegistration({
      name,
      email,
      password,
      blood_group,
      city,
      phone,
      availability,
      can_donate_platelets: Boolean(can_donate_platelets),
    });

    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const pushValidation = validateDonorPushRegistration({
      notificationPermission: body.notification_permission,
      fcmToken: body.fcm_token,
    });
    if (!pushValidation.valid) {
      res.status(400).json({ error: pushValidation.error });
      return;
    }

    const customLabel =
      typeof body.device_label === 'string' ? body.device_label.trim().slice(0, 100) : '';
    const deviceLabel = customLabel || formatDeviceLabel(req.headers['user-agent']);
    const nowIso = new Date().toISOString();
    const hashed = hashPassword(password);

    const result = registerDonorAtomically(db, {
      name,
      email,
      passwordHash: hashed,
      bloodGroup: blood_group,
      city,
      phone,
      availability,
      canDonatePlatelets: Boolean(can_donate_platelets),
      fcmToken: pushValidation.token,
      deviceLabel,
      nowIso,
    });

    if (!result.ok) {
      if (result.reason === 'duplicate_email') {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
      if (result.reason === 'token_failed') {
        res.status(500).json({
          error:
            'Unable to register push notification token. Donor registration was cancelled; please try again.',
        });
        return;
      }
      res.status(500).json({ error: 'Unable to complete donor registration. Please try again.' });
      return;
    }

    res.status(201).json({
      message:
        'Donor registration successful! Browser push notifications are active for your account. Please login.',
    });
  });

  // Register Searcher
  app.post('/api/auth/register/searcher', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const name = String(body.name ?? '').trim();
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '').trim();

    const validation = validateSearcherRegistration({ name, email, password });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const hashed = hashPassword(password);
    db.prepare('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)').run(
      name,
      email,
      hashed,
      'searcher'
    );

    res.status(201).json({
      message: 'Search user registration successful! Please login.',
    });
  });

  // Common Login
  app.post('/api/auth/login', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '').trim();

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = db
      .prepare(
        'SELECT id, name, email, password, role, account_status FROM users WHERE LOWER(email) = ?'
      )
      .get(email) as
      | {
          id: number;
          name: string;
          email: string;
          password: string;
          role: 'donor' | 'searcher';
          account_status: string;
        }
      | undefined;

    if (!user || !verifyPassword(password, user.password)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (user.account_status !== 'active') {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }

    setAuthCookie(req, res, {
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      accountType: 'user',
    });

    res.json({
      message: `Welcome back, ${user.name}!`,
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        accountType: 'user',
      },
    });
  });

  // Logout — intentionally does NOT delete fcm_tokens so donors keep receiving
  // matching urgent blood push notifications while logged out.
  app.post('/api/auth/logout', (req: Request, res: Response) => {
    clearAuthCookie(req, res);
    res.json({ message: 'You have logged out successfully.' });
  });

  // Dashboard
  app.get('/api/dashboard', (req: AuthedRequest, res: Response) => {
    if (req.deactivatedUser) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }
    if (!req.sessionUser) {
      res.status(401).json({ error: 'Please log in to access the dashboard.' });
      return;
    }
    if (!isUserSession(req.sessionUser)) {
      res.status(403).json({ error: 'This dashboard is reserved for donor and search user accounts.' });
      return;
    }

    if (req.sessionUser.userRole === 'donor') {
      const profile = db
        .prepare(
          `SELECT u.name, u.email, d.id as donor_id, d.blood_group, d.city, d.phone, d.availability, d.can_donate_platelets
           FROM users u
           JOIN donors d ON u.id = d.user_id
           WHERE u.id = ?`
        )
        .get(req.sessionUser.userId);
      res.json({ role: 'donor', profile });
      return;
    }

    const profile = db
      .prepare('SELECT id, name, email, role FROM users WHERE id = ?')
      .get(req.sessionUser.userId);
    res.json({ role: 'searcher', profile });
  });

  // Update Donor Availability & Platelet Eligibility
  app.post('/api/donor/availability', (req: AuthedRequest, res: Response) => {
    if (req.deactivatedUser) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }
    if (!isUserSession(req.sessionUser) || req.sessionUser.userRole !== 'donor') {
      res.status(403).json({ error: 'Access unauthorized.' });
      return;
    }

    const availability = normalizeAvailability(req.body?.availability);
    if (typeof req.body?.can_donate_platelets === 'boolean') {
      db.prepare(
        'UPDATE donors SET availability = ?, can_donate_platelets = ? WHERE user_id = ?'
      ).run(availability, req.body.can_donate_platelets ? 1 : 0, req.sessionUser.userId);
    } else {
      db.prepare('UPDATE donors SET availability = ? WHERE user_id = ?').run(
        availability,
        req.sessionUser.userId
      );
    }

    res.json({
      message: 'Your availability status has been updated.',
      availability,
      can_donate_platelets:
        typeof req.body?.can_donate_platelets === 'boolean'
          ? req.body.can_donate_platelets
          : undefined,
    });
  });

  // Search Donors (public list without phone/email)
  app.get('/api/donors', (req: Request, res: Response) => {
    const blood_group = String(req.query.blood_group ?? '').trim();
    const city = String(req.query.city ?? '').trim();

    let query = `
      SELECT d.id, u.name, d.blood_group, d.city, d.availability, d.can_donate_platelets
      FROM donors d
      JOIN users u ON d.user_id = u.id
      WHERE u.role = 'donor' AND u.account_status = 'active'
    `;
    const params: string[] = [];

    if (blood_group) {
      query += ' AND d.blood_group = ?';
      params.push(blood_group);
    }
    if (city) {
      query += ' AND LOWER(d.city) LIKE LOWER(?)';
      params.push(`%${city}%`);
    }
    query += " ORDER BY CASE WHEN d.availability = 'Available' THEN 0 ELSE 1 END, d.id DESC";

    const results = db.prepare(query).all(...params);
    res.json({ results, blood_group, city });
  });

  // Protected Donor Contact Details
  app.get('/api/donors/:id', (req: AuthedRequest, res: Response) => {
    if (req.deactivatedUser) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }
    if (!req.sessionUser) {
      res.status(401).json({ error: 'Please login to view donor contact details.' });
      return;
    }
    if (!canAccessProtectedContacts(req.sessionUser)) {
      res.status(403).json({ error: 'Blood bank accounts cannot access private donor contact details.' });
      return;
    }

    const donorId = Number(req.params.id);
    if (!Number.isInteger(donorId) || donorId <= 0) {
      res.status(404).json({ error: 'Donor record not found.' });
      return;
    }

    const isAdminViewer = req.sessionUser.accountType === 'admin';
    const donor = db
      .prepare(
        `SELECT d.id, u.name, u.email, d.blood_group, d.city, d.phone, d.availability, d.can_donate_platelets
         FROM donors d
         JOIN users u ON d.user_id = u.id
         WHERE d.id = ? AND u.role = 'donor'${isAdminViewer ? '' : " AND u.account_status = 'active'"}`
      )
      .get(donorId);

    if (!donor) {
      res.status(404).json({ error: 'Donor record not found.' });
      return;
    }

    res.json({ donor });
  });

  // Urgent Blood Requests Dashboard + List
  app.get('/api/urgent-requests', (req: AuthedRequest, res: Response) => {
    const summaryRow = db
      .prepare(
        `SELECT
           COUNT(*) as total,
           COALESCE(SUM(CASE WHEN status IN ('Pending', 'Donor Accepted') THEN 1 ELSE 0 END), 0) as pending,
           COALESCE(SUM(CASE WHEN status = 'Fulfilled' THEN 1 ELSE 0 END), 0) as fulfilled,
           COALESCE(SUM(CASE WHEN urgency_level = 'Critical' AND status != 'Fulfilled' THEN 1 ELSE 0 END), 0) as critical
         FROM urgent_requests`
      )
      .get() as { total: number; pending: number; fulfilled: number; critical: number };

    let donorId: number | null = null;
    if (isUserSession(req.sessionUser) && req.sessionUser.userRole === 'donor') {
      const donorRow = db
        .prepare('SELECT id FROM donors WHERE user_id = ?')
        .get(req.sessionUser.userId) as { id: number } | undefined;
      donorId = donorRow ? donorRow.id : null;
    }

    const rows = db
      .prepare(
        `SELECT
           ur.*,
           (SELECT COUNT(*) FROM urgent_request_responses r WHERE r.request_id = ur.id AND r.response_status = 'Accepted') as accepted_count,
           (SELECT COUNT(*) FROM urgent_request_responses r WHERE r.request_id = ur.id AND r.response_status = 'Rejected') as rejected_count
         FROM urgent_requests ur
         ORDER BY
           CASE ur.status WHEN 'Pending' THEN 0 WHEN 'Donor Accepted' THEN 1 ELSE 2 END,
           CASE ur.urgency_level WHEN 'Critical' THEN 0 WHEN 'High' THEN 1 ELSE 2 END,
           ur.id DESC`
      )
      .all() as unknown as Array<
        UrgentRequestRow & { accepted_count: number; rejected_count: number }
      >;

    const isAuthenticated = canAccessProtectedContacts(req.sessionUser);
    const requests = rows.map((r) => {
      let myResponse: string | null = null;
      if (donorId) {
        const resp = db
          .prepare(
            'SELECT response_status FROM urgent_request_responses WHERE request_id = ? AND donor_id = ?'
          )
          .get(r.id, donorId) as { response_status: string } | undefined;
        myResponse = resp?.response_status ?? null;
      }

      return {
        id: r.id,
        patient_name: r.patient_name,
        patient_blood_group: r.patient_blood_group,
        blood_component: r.blood_component,
        units_required: r.units_required,
        hospital_name: r.hospital_name,
        hospital_address: r.hospital_address,
        city: r.city,
        contact_person_name: r.contact_person_name,
        contact_phone: isAuthenticated ? r.contact_phone : null,
        contact_locked: !isAuthenticated,
        required_datetime: r.required_datetime,
        urgency_level: r.urgency_level,
        additional_info: r.additional_info,
        status: r.status,
        created_at: r.created_at,
        accepted_count: Number(r.accepted_count ?? 0),
        rejected_count: Number(r.rejected_count ?? 0),
        my_response: myResponse,
      };
    });

    res.json({
      summary: {
        total: Number(summaryRow.total ?? 0),
        pending: Number(summaryRow.pending ?? 0),
        fulfilled: Number(summaryRow.fulfilled ?? 0),
        critical: Number(summaryRow.critical ?? 0),
      },
      requests,
    });
  });

  // Create Urgent Blood Request, Match Compatible Donors & Send FCM Push Alerts
  app.post('/api/urgent-requests', async (req: AuthedRequest, res: Response) => {
    if (req.deactivatedUser) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }
    if (req.sessionUser?.accountType === 'blood_bank') {
      res.status(403).json({ error: 'Blood bank accounts cannot submit patient urgent blood requests.' });
      return;
    }
    const body = req.body ?? {};
    const payload = {
      patient_name: String(body.patient_name ?? '').trim(),
      patient_blood_group: String(body.patient_blood_group ?? '').trim(),
      blood_component: String(body.blood_component ?? '').trim(),
      units_required: Number(body.units_required),
      hospital_name: String(body.hospital_name ?? '').trim(),
      hospital_address: String(body.hospital_address ?? '').trim(),
      city: String(body.city ?? '').trim(),
      contact_person_name: String(body.contact_person_name ?? '').trim(),
      contact_phone: String(body.contact_phone ?? '').trim(),
      required_datetime: String(body.required_datetime ?? '').trim(),
      urgency_level: String(body.urgency_level ?? '').trim(),
      additional_info: String(body.additional_info ?? '').trim(),
    };

    const rawTzOffset = body.timezone_offset_minutes;
    const tzOffsetMinutes =
      typeof rawTzOffset === 'number' &&
      Number.isInteger(rawTzOffset) &&
      rawTzOffset >= -840 &&
      rawTzOffset <= 720
        ? rawTzOffset
        : undefined;
    const expectedToday = formatLocalDate(new Date(), tzOffsetMinutes);

    const validation = validateUrgentRequest(payload, expectedToday);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const createdAt = new Date().toISOString();
    const requesterUserId = isUserSession(req.sessionUser) ? req.sessionUser.userId : null;

    const insertRes = db
      .prepare(
        `INSERT INTO urgent_requests (
           requester_user_id, patient_name, patient_blood_group, blood_component,
           units_required, hospital_name, hospital_address, city,
           contact_person_name, contact_phone, required_datetime, urgency_level,
           additional_info, status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?)`
      )
      .run(
        requesterUserId,
        payload.patient_name,
        payload.patient_blood_group,
        payload.blood_component,
        payload.units_required,
        payload.hospital_name,
        payload.hospital_address,
        payload.city,
        payload.contact_person_name,
        payload.contact_phone,
        payload.required_datetime,
        payload.urgency_level,
        payload.additional_info,
        createdAt
      );

    const requestId = Number(insertRes.lastInsertRowid);
    const createdRow = db
      .prepare('SELECT * FROM urgent_requests WHERE id = ?')
      .get(requestId) as unknown as UrgentRequestRow;

    const { compatibleGroups, matchingDonors } = findMatchingDonors(
      db,
      createdRow,
      req.sessionUser
    );

    const matchingBloodBanks = findMatchingBloodBanksForUrgentRequest(db, {
      urgentRequestId: createdRow.id,
      bloodGroup: createdRow.patient_blood_group,
      city: createdRow.city,
    });
    const showContact = canAccessProtectedContacts(req.sessionUser);

    // Notify ONLY available donors whose exact blood group matches the request
    // (works independently of active login sessions).
    const notificationSummary = await dispatchUrgentRequestNotifications(db, createdRow);

    res.status(201).json({
      message: 'Urgent blood request submitted and compatible donors matched.',
      request: {
        ...createdRow,
        contact_locked: !showContact,
        contact_phone: showContact ? createdRow.contact_phone : null,
      },
      compatibleGroups,
      matchingDonors,
      matchingBloodBanks,
      notificationSummary,
    });
  });

  // Get Matching Donors & Verified Blood Banks for a Specific Urgent Request
  app.get('/api/urgent-requests/:id/matches', (req: AuthedRequest, res: Response) => {
    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      res.status(404).json({ error: 'Urgent request not found.' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM urgent_requests WHERE id = ?')
      .get(requestId) as UrgentRequestRow | undefined;

    if (!row) {
      res.status(404).json({ error: 'Urgent request not found.' });
      return;
    }

    const { compatibleGroups, matchingDonors } = findMatchingDonors(db, row, req.sessionUser);
    const matchingBloodBanks = findMatchingBloodBanksForUrgentRequest(db, {
      urgentRequestId: row.id,
      bloodGroup: row.patient_blood_group,
      city: row.city,
    });
    const showContact = canAccessProtectedContacts(req.sessionUser);

    res.json({
      request: {
        ...row,
        contact_locked: !showContact,
        contact_phone: showContact ? row.contact_phone : null,
      },
      compatibleGroups,
      matchingDonors,
      matchingBloodBanks,
    });
  });

  // Donor Accept or Reject Urgent Request
  app.post('/api/urgent-requests/:id/respond', (req: AuthedRequest, res: Response) => {
    if (req.deactivatedUser) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }
    if (!isUserSession(req.sessionUser) || req.sessionUser.userRole !== 'donor') {
      res.status(403).json({ error: 'Please sign in with a donor account to respond to requests.' });
      return;
    }

    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      res.status(404).json({ error: 'Urgent request not found.' });
      return;
    }

    const responseStatus = String(req.body?.response_status ?? '').trim();
    if (responseStatus !== 'Accepted' && responseStatus !== 'Rejected') {
      res.status(400).json({ error: 'Response must be Accepted or Rejected.' });
      return;
    }

    const note = String(req.body?.note ?? '').trim().slice(0, 300);

    const requestRow = db
      .prepare('SELECT * FROM urgent_requests WHERE id = ?')
      .get(requestId) as UrgentRequestRow | undefined;
    if (!requestRow) {
      res.status(404).json({ error: 'Urgent request not found.' });
      return;
    }

    const donorRow = db
      .prepare('SELECT id FROM donors WHERE user_id = ?')
      .get(req.sessionUser.userId) as { id: number } | undefined;
    if (!donorRow) {
      res.status(403).json({ error: 'Donor profile not found for this account.' });
      return;
    }

    const respondedAt = new Date().toISOString();
    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO urgent_request_responses (request_id, donor_id, response_status, note, responded_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(request_id, donor_id)
         DO UPDATE SET response_status = excluded.response_status, note = excluded.note, responded_at = excluded.responded_at`
      ).run(requestId, donorRow.id, responseStatus, note, respondedAt);

      const acceptedRow = db
        .prepare(
          "SELECT COUNT(*) as acceptedCount FROM urgent_request_responses WHERE request_id = ? AND response_status = 'Accepted'"
        )
        .get(requestId) as { acceptedCount: number };

      const nextStatus = computeUpdatedRequestStatus(
        requestRow.status,
        Number(acceptedRow.acceptedCount ?? 0)
      );

      db.prepare('UPDATE urgent_requests SET status = ? WHERE id = ?').run(nextStatus, requestId);
      db.exec('COMMIT');

      res.json({
        message:
          responseStatus === 'Accepted'
            ? 'Thank you! You accepted this urgent blood request. Hospital staff will verify and crossmatch before transfusion.'
            : 'Response recorded as declined.',
        status: nextStatus,
        response_status: responseStatus,
      });
    } catch {
      db.exec('ROLLBACK');
      res.status(500).json({ error: 'Unable to record donor response.' });
    }
  });

  // Mark Urgent Request Fulfilled
  app.post('/api/urgent-requests/:id/fulfill', (req: AuthedRequest, res: Response) => {
    if (req.deactivatedUser) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }
    if (!req.sessionUser) {
      res.status(401).json({ error: 'Please sign in to update request status.' });
      return;
    }
    if (req.sessionUser.accountType === 'blood_bank') {
      res.status(403).json({
        error: 'Blood bank accounts manage their incoming requests from the Blood Bank Dashboard.',
      });
      return;
    }

    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      res.status(404).json({ error: 'Urgent request not found.' });
      return;
    }

    const requestRow = db
      .prepare('SELECT * FROM urgent_requests WHERE id = ?')
      .get(requestId) as UrgentRequestRow | undefined;
    if (!requestRow) {
      res.status(404).json({ error: 'Urgent request not found.' });
      return;
    }

    if (
      req.sessionUser.accountType !== 'admin' &&
      requestRow.requester_user_id !== null &&
      requestRow.requester_user_id !== req.sessionUser.userId
    ) {
      const donorRow = db
        .prepare('SELECT id FROM donors WHERE user_id = ?')
        .get(req.sessionUser.userId) as { id: number } | undefined;
      const acceptedByMe = donorRow
        ? db
            .prepare(
              "SELECT id FROM urgent_request_responses WHERE request_id = ? AND donor_id = ? AND response_status = 'Accepted'"
            )
            .get(requestId, donorRow.id)
        : undefined;
      if (!acceptedByMe) {
        res.status(403).json({
          error: 'Only the request creator or an accepted donor can mark this request fulfilled.',
        });
        return;
      }
    }

    db.prepare("UPDATE urgent_requests SET status = 'Fulfilled' WHERE id = ?").run(requestId);
    res.json({
      message: 'Urgent blood request marked as Fulfilled.',
      status: 'Fulfilled',
    });
  });

  // Blood Bank Management & Admin Verification Module
  app.use(
    createBloodBankRouter({
      db,
      hashPassword,
      verifyPassword,
      setAuthCookie,
      clearAuthCookie,
      sendBloodBankPush: (bloodBankId, payload) =>
        sendBloodBankPushToBank(db, bloodBankId, payload),
    })
  );
  app.use(createAdminDonorRouter({ db, hashPassword }));

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.get('*', async (req: Request, res: Response, next: NextFunction) => {
      try {
        const htmlPath = path.join(__dirname, 'index.html');
        const template = fs.readFileSync(htmlPath, 'utf-8');
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        next(e);
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`LifeShare BloodConnect server running at http://localhost:${PORT}`);
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const closeDb = () => {
      try {
        db.close();
      } catch {
        // Database may already be closed.
      }
      process.exit(0);
    };
    const timer = setTimeout(closeDb, 3000);
    timer.unref();
    server.close(closeDb);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer();
