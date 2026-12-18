import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import {
  formatLocalDate,
  isValidBloodComponent,
  isValidBloodGroup,
  isValidEmail,
  isValidUrgencyLevel,
  type BloodComponent,
  type BloodGroup,
  type UrgencyLevel,
} from './bloodRules.ts';
import {
  bootstrapAdminAtomically,
  createBloodBankRequestAtomically,
  getBankInventory,
  getClaimedAdmin,
  getLatestInventoryUpdate,
  getPublicBloodBankById,
  hasAnyDbAdmin,
  processBloodBankRequestActionAtomically,
  recordActivity,
  registerBloodBankAtomically,
  reviewBloodBankAtomically,
  searchVerifiedBloodBanks,
  updateBloodBankInventoryAtomically,
  upsertBloodBankFcmToken,
  type BloodBankRequestAction,
  type BloodBankRow,
} from './bloodBankDb.ts';
import {
  buildBloodBankRequestPushPayload,
  getInventoryFreshness,
  parseCoordinate,
  validateBloodBankProfileUpdate,
  validateBloodBankRegistration,
  validateBloodBankRequestInput,
  validateInventoryUpdate,
  type InventoryActionKind,
  type InventoryStatus,
} from './bloodBankRules.ts';
import type { AppDb, DbExecutor } from './db.ts';
import {
  extractPublicFirebaseConfig,
  formatDeviceLabel,
  isValidFcmToken,
  parseAdminFirebaseConfig,
} from './pushRules.ts';

export interface AppSessionPayload {
  userId: number;
  userName: string;
  userRole: 'donor' | 'searcher' | 'blood_bank' | 'admin';
  accountType: 'user' | 'blood_bank' | 'admin';
  exp: number;
}

export interface BloodBankAuthedRequest extends Request {
  sessionUser?: AppSessionPayload;
  bloodBank?: BloodBankRow;
}

export interface BloodBankRouterDeps {
  db: AppDb;
  hashPassword: (password: string) => string;
  verifyPassword: (password: string, stored: string) => boolean;
  setAuthCookie: (req: Request, res: Response, payload: Omit<AppSessionPayload, 'exp'>) => void;
  clearAuthCookie: (req: Request, res: Response) => void;
  sendBloodBankPush: (
    bloodBankId: number,
    payload: Record<string, string>
  ) => Promise<{ configured: boolean; tokenCount: number; sentCount: number }>;
}

function readEnvAdminString(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return '';
  if (/^(MY|YOUR)_[A-Z0-9_]+$/.test(trimmed)) return '';
  return trimmed;
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export type AdminPublicMode = 'setup_required' | 'login_required' | 'authenticated';

export interface AdminStatusPayload {
  mode: AdminPublicMode;
  configured: boolean;
  authenticated: boolean;
}

export function getEnvAdminCredentials(
  env: NodeJS.ProcessEnv = process.env
): { email: string; password: string } | null {
  const password = readEnvAdminString(env.ADMIN_PASSWORD);
  if (!password) return null;
  const email = readEnvAdminString(env.ADMIN_EMAIL).toLowerCase();
  return { email, password };
}

export async function isAdminConfigured(
  db: DbExecutor,
  env: NodeJS.ProcessEnv = process.env
): Promise<boolean> {
  if (getEnvAdminCredentials(env)) return true;
  return hasAnyDbAdmin(db);
}

export async function resolveAdminStatus(
  db: DbExecutor,
  isAdminSession: boolean,
  env: NodeJS.ProcessEnv = process.env
): Promise<AdminStatusPayload> {
  const configured = await isAdminConfigured(db, env);
  if (!configured) {
    return { mode: 'setup_required', configured: false, authenticated: false };
  }
  if (isAdminSession) {
    return { mode: 'authenticated', configured: true, authenticated: true };
  }
  return { mode: 'login_required', configured: true, authenticated: false };
}

function isPositiveIntId(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function wrapAsync(
  fn: (req: BloodBankAuthedRequest, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as BloodBankAuthedRequest, res, next)).catch(next);
  };
}

const PUBLIC_BANK_COLUMNS = `
  id, name, registration_number, authorized_person, email, phone,
  address, city, state, pincode, latitude, longitude, operating_hours,
  verification_status, account_status, review_note, verified_at, created_at, updated_at
`;

function normalizeBankRow(bank: BloodBankRow): BloodBankRow {
  return {
    ...bank,
    id: Number(bank.id),
    latitude: Number(bank.latitude),
    longitude: Number(bank.longitude),
  };
}

export function createBloodBankRouter(deps: BloodBankRouterDeps): Router {
  const { db, hashPassword, verifyPassword, setAuthCookie, clearAuthCookie, sendBloodBankPush } =
    deps;
  const router = Router();

  const requireBloodBank = wrapAsync(async (req, res, next) => {
    const session = req.sessionUser;
    if (!session || session.accountType !== 'blood_bank' || session.userRole !== 'blood_bank') {
      res.status(401).json({ error: 'Please sign in with a registered blood bank account.' });
      return;
    }

    const bank = await db.get<BloodBankRow>(
      `SELECT ${PUBLIC_BANK_COLUMNS} FROM blood_banks WHERE id = ?`,
      [session.userId]
    );

    if (!bank) {
      res.status(401).json({ error: 'Blood bank account not found.' });
      return;
    }
    if (bank.account_status === 'suspended') {
      res.status(403).json({
        error: 'This blood bank account has been suspended by an administrator.',
      });
      return;
    }

    req.bloodBank = normalizeBankRow(bank);
    next();
  });

  function requireAdmin(req: BloodBankAuthedRequest, res: Response, next: NextFunction): void {
    const session = req.sessionUser;
    if (!session) {
      res.status(401).json({ error: 'Administrator authentication is required.' });
      return;
    }
    if (session.accountType !== 'admin' || session.userRole !== 'admin') {
      res.status(403).json({ error: 'Only administrators can access this resource.' });
      return;
    }
    next();
  }

  // ---------------------------------------------------------------------------
  // Public Blood Bank Search & Details (verified & active only, no private PII)
  // ---------------------------------------------------------------------------

  router.get(
    '/api/blood-banks',
    wrapAsync(async (req, res) => {
      const rawGroup = String(req.query.blood_group ?? '').trim();
      const bloodGroup = rawGroup && isValidBloodGroup(rawGroup) ? rawGroup : '';
      const city = String(req.query.city ?? '').trim();
      const pincode = String(req.query.pincode ?? '').trim();
      const lat = parseCoordinate(req.query.lat as string | undefined, -90, 90);
      const lng = parseCoordinate(req.query.lng as string | undefined, -180, 180);
      const rawRadius = req.query.radius_km !== undefined ? Number(req.query.radius_km) : null;
      const radiusKm =
        rawRadius !== null && Number.isFinite(rawRadius) && rawRadius > 0 && rawRadius <= 5000
          ? rawRadius
          : null;
      const availableOnlyParam = String(req.query.available_only ?? '').trim().toLowerCase();
      const availableOnly =
        availableOnlyParam === 'true' || availableOnlyParam === '1'
          ? true
          : availableOnlyParam === 'false' || availableOnlyParam === '0'
            ? false
            : Boolean(bloodGroup);

      const results = await searchVerifiedBloodBanks(db, {
        bloodGroup,
        city,
        pincode,
        latitude: lat,
        longitude: lng,
        radiusKm,
        availableOnly,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        results,
        filters: {
          blood_group: bloodGroup,
          city,
          pincode,
          lat,
          lng,
          radius_km: radiusKm,
          available_only: availableOnly,
        },
      });
    })
  );

  router.get(
    '/api/blood-banks/:id',
    wrapAsync(async (req, res) => {
      const bankId = isPositiveIntId(req.params.id);
      if (!bankId) {
        res.status(404).json({ error: 'Blood bank not found.' });
        return;
      }
      const bloodBank = await getPublicBloodBankById(db, bankId);
      if (!bloodBank) {
        res.status(404).json({ error: 'Verified blood bank not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ bloodBank });
    })
  );

  // ---------------------------------------------------------------------------
  // Blood Bank Registration & Separate Login
  // ---------------------------------------------------------------------------

  router.post(
    '/api/blood-bank/register',
    wrapAsync(async (req, res) => {
      const body = req.body ?? {};
      const input = {
        name: String(body.name ?? '').trim(),
        registration_number: String(body.registration_number ?? '').trim(),
        authorized_person: String(body.authorized_person ?? '').trim(),
        email: String(body.email ?? '').trim().toLowerCase(),
        phone: String(body.phone ?? '').trim(),
        address: String(body.address ?? '').trim(),
        city: String(body.city ?? '').trim(),
        state: String(body.state ?? '').trim(),
        pincode: String(body.pincode ?? '').trim(),
        latitude: body.latitude,
        longitude: body.longitude,
        operating_hours: String(body.operating_hours ?? '').trim(),
        password: String(body.password ?? '').trim(),
      };

      const check = validateBloodBankRegistration(input);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }

      const lat = parseCoordinate(input.latitude, -90, 90) as number;
      const lng = parseCoordinate(input.longitude, -180, 180) as number;
      const passwordHash = hashPassword(input.password);
      const nowIso = new Date().toISOString();

      const result = await registerBloodBankAtomically(db, {
        name: input.name,
        registrationNumber: input.registration_number,
        authorizedPerson: input.authorized_person,
        email: input.email,
        phone: input.phone,
        address: input.address,
        city: input.city,
        state: input.state,
        pincode: input.pincode,
        latitude: lat,
        longitude: lng,
        operatingHours: input.operating_hours,
        passwordHash,
        nowIso,
      });

      if (!result.ok) {
        if (result.reason === 'duplicate_registration_number') {
          res.status(409).json({
            error: 'A blood bank with this registration/license number is already registered.',
          });
          return;
        }
        if (result.reason === 'duplicate_email') {
          res.status(409).json({
            error: 'A blood bank account with this email address already exists.',
          });
          return;
        }
        res.status(500).json({ error: 'Unable to complete blood bank registration.' });
        return;
      }

      res.status(201).json({
        message:
          'Blood bank registration submitted! Your facility will remain unlisted until verified by an administrator.',
        bloodBankId: result.bloodBankId,
        verificationStatus: 'pending',
      });
    })
  );

  router.post(
    '/api/blood-bank/login',
    wrapAsync(async (req, res) => {
      const body = req.body ?? {};
      const email = String(body.email ?? '').trim().toLowerCase();
      const password = String(body.password ?? '').trim();

      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const bank = await db.get<{
        id: number;
        name: string;
        email: string;
        password_hash: string;
        verification_status: 'pending' | 'verified' | 'rejected';
        account_status: 'active' | 'suspended';
      }>(
        `SELECT id, name, email, password_hash, verification_status, account_status
         FROM blood_banks
         WHERE LOWER(TRIM(email)) = ?`,
        [email]
      );

      if (!bank || !verifyPassword(password, bank.password_hash)) {
        res.status(401).json({ error: 'Invalid blood bank email or password.' });
        return;
      }

      if (bank.account_status === 'suspended') {
        res.status(403).json({
          error: 'This blood bank account has been suspended by an administrator.',
        });
        return;
      }

      const bankId = Number(bank.id);
      setAuthCookie(req, res, {
        userId: bankId,
        userName: bank.name,
        userRole: 'blood_bank',
        accountType: 'blood_bank',
      });

      res.json({
        message: `Welcome, ${bank.name}!`,
        user: {
          id: bankId,
          name: bank.name,
          role: 'blood_bank',
          accountType: 'blood_bank',
          verificationStatus: bank.verification_status,
          accountStatus: bank.account_status,
        },
      });
    })
  );

  // ---------------------------------------------------------------------------
  // Blood Bank Protected Dashboard, Inventory, Requests, Notifications & Push
  // ---------------------------------------------------------------------------

  router.get(
    '/api/blood-bank/dashboard',
    requireBloodBank,
    wrapAsync(async (req, res) => {
      const bank = req.bloodBank as BloodBankRow;
      const now = new Date();
      const [inventory, requests, history, notifications] = await Promise.all([
        getBankInventory(db, bank.id, now),
        db.all<{ request_status: string } & Record<string, unknown>>(
          `SELECT id, urgent_request_id, patient_id, blood_bank_id, patient_name,
                  blood_group, blood_component, units_required, units_reserved, units_issued,
                  hospital, contact_person, contact_phone, urgency_level, notes, staff_note,
                  request_status, created_at, updated_at
           FROM blood_bank_requests
           WHERE blood_bank_id = ?
           ORDER BY
             CASE request_status
               WHEN 'pending' THEN 0
               WHEN 'approved' THEN 1
               WHEN 'completed' THEN 2
               ELSE 3
             END,
             id DESC`,
          [bank.id]
        ),
        db.all<Record<string, unknown>>(
          `SELECT id, blood_bank_id, blood_group, change_type, units_changed,
                  previous_units, updated_units, reserved_delta, note, updated_by, created_at
           FROM inventory_history
           WHERE blood_bank_id = ?
           ORDER BY id DESC
           LIMIT 100`,
          [bank.id]
        ),
        db.all<{ is_read: number } & Record<string, unknown>>(
          `SELECT id, blood_bank_id, request_id, title, message, notification_type, is_read, created_at
           FROM blood_bank_notifications
           WHERE blood_bank_id = ?
           ORDER BY id DESC
           LIMIT 50`,
          [bank.id]
        ),
      ]);

      const totalAvailableUnits = inventory.reduce((sum, r) => sum + r.effective_available_units, 0);
      const totalReservedUnits = inventory.reduce((sum, r) => sum + r.reserved_units, 0);
      const latestInventoryUpdate = getLatestInventoryUpdate(inventory);
      const freshness = getInventoryFreshness(latestInventoryUpdate, now);

      const pendingRequests = requests.filter((r) => r.request_status === 'pending').length;
      const approvedRequests = requests.filter((r) => r.request_status === 'approved').length;
      const completedRequests = requests.filter((r) => r.request_status === 'completed').length;
      const rejectedRequests = requests.filter((r) => r.request_status === 'rejected').length;
      const unreadNotifications = notifications.filter((n) => Number(n.is_read) === 0).length;

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        profile: bank,
        summary: {
          totalAvailableUnits,
          totalReservedUnits,
          pendingRequests,
          approvedRequests,
          completedRequests,
          rejectedRequests,
          unreadNotifications,
          latestInventoryUpdate,
          freshness,
        },
        inventory,
        requests,
        history,
        notifications: notifications.map((n) => ({
          ...n,
          is_read: Boolean(Number(n.is_read)),
        })),
      });
    })
  );

  router.put(
    '/api/blood-bank/profile',
    requireBloodBank,
    wrapAsync(async (req, res) => {
      const bank = req.bloodBank as BloodBankRow;
      const body = req.body ?? {};
      const input = {
        name: String(body.name ?? '').trim(),
        authorized_person: String(body.authorized_person ?? '').trim(),
        phone: String(body.phone ?? '').trim(),
        address: String(body.address ?? '').trim(),
        city: String(body.city ?? '').trim(),
        state: String(body.state ?? '').trim(),
        pincode: String(body.pincode ?? '').trim(),
        latitude: body.latitude,
        longitude: body.longitude,
        operating_hours: String(body.operating_hours ?? '').trim(),
      };

      const check = validateBloodBankProfileUpdate(input);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }

      const lat = parseCoordinate(input.latitude, -90, 90) as number;
      const lng = parseCoordinate(input.longitude, -180, 180) as number;
      const nowIso = new Date().toISOString();

      await db.run(
        `UPDATE blood_banks
         SET name = ?, authorized_person = ?, phone = ?, address = ?, city = ?,
             state = ?, pincode = ?, latitude = ?, longitude = ?, operating_hours = ?, updated_at = ?
         WHERE id = ?`,
        [
          input.name,
          input.authorized_person,
          input.phone,
          input.address,
          input.city,
          input.state,
          input.pincode,
          lat,
          lng,
          input.operating_hours,
          nowIso,
          bank.id,
        ]
      );

      await recordActivity(db, {
        bloodBankId: bank.id,
        actorRole: 'blood_bank',
        actorLabel: `${input.name} (${input.authorized_person})`,
        action: 'profile_updated',
        details: `Updated blood bank contact or location details (${input.city}, ${input.pincode}).`,
        nowIso,
      });

      const updated = (await db.get<BloodBankRow>(
        `SELECT ${PUBLIC_BANK_COLUMNS} FROM blood_banks WHERE id = ?`,
        [bank.id]
      )) as BloodBankRow;

      res.json({
        message: 'Blood bank profile updated successfully.',
        profile: normalizeBankRow(updated),
      });
    })
  );

  router.post(
    '/api/blood-bank/inventory',
    requireBloodBank,
    wrapAsync(async (req, res) => {
      const bank = req.bloodBank as BloodBankRow;
      const body = req.body ?? {};
      const bloodGroup = String(body.blood_group ?? '').trim();
      const action = String(body.action ?? '').trim() as InventoryActionKind;
      const inventoryStatus =
        body.inventory_status !== undefined && body.inventory_status !== ''
          ? (String(body.inventory_status).trim() as InventoryStatus)
          : undefined;
      const hasExpiryDateField = Object.prototype.hasOwnProperty.call(body, 'expiry_date');
      const expiryDate = hasExpiryDateField
        ? body.expiry_date === null
          ? null
          : String(body.expiry_date).trim()
        : undefined;
      const note = String(body.note ?? '').trim();

      const check = validateInventoryUpdate({
        blood_group: bloodGroup,
        action,
        units: body.units,
        inventory_status: inventoryStatus,
        expiry_date: expiryDate,
        note,
      });
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }

      const nowIso = new Date().toISOString();
      const result = await updateBloodBankInventoryAtomically(db, {
        bloodBankId: bank.id,
        bloodGroup: bloodGroup as BloodGroup,
        action,
        units: body.units !== undefined && body.units !== '' ? Number(body.units) : undefined,
        inventoryStatus,
        expiryDate,
        hasExpiryDateField,
        note,
        updatedBy: `${bank.authorized_person} (${bank.email})`,
        nowIso,
        todayDate: formatLocalDate(new Date(nowIso)),
      });

      if (!result.ok) {
        res.status(result.code).json({ error: result.error });
        return;
      }

      res.json({
        message: `${bloodGroup} inventory updated successfully.`,
        item: result.row,
      });
    })
  );

  router.get(
    '/api/blood-bank/inventory/history',
    requireBloodBank,
    wrapAsync(async (req, res) => {
      const bank = req.bloodBank as BloodBankRow;
      const rawGroup = String(req.query.blood_group ?? '').trim();
      if (rawGroup && isValidBloodGroup(rawGroup)) {
        const history = await db.all(
          `SELECT id, blood_bank_id, blood_group, change_type, units_changed,
                  previous_units, updated_units, reserved_delta, note, updated_by, created_at
           FROM inventory_history
           WHERE blood_bank_id = ? AND blood_group = ?
           ORDER BY id DESC
           LIMIT 200`,
          [bank.id, rawGroup]
        );
        res.json({ history });
        return;
      }

      const history = await db.all(
        `SELECT id, blood_bank_id, blood_group, change_type, units_changed,
                previous_units, updated_units, reserved_delta, note, updated_by, created_at
         FROM inventory_history
         WHERE blood_bank_id = ?
         ORDER BY id DESC
         LIMIT 200`,
        [bank.id]
      );
      res.json({ history });
    })
  );

  router.get(
    '/api/blood-bank/requests',
    requireBloodBank,
    wrapAsync(async (req, res) => {
      const bank = req.bloodBank as BloodBankRow;
      const requests = await db.all(
        `SELECT id, urgent_request_id, patient_id, blood_bank_id, patient_name,
                blood_group, blood_component, units_required, units_reserved, units_issued,
                hospital, contact_person, contact_phone, urgency_level, notes, staff_note,
                request_status, created_at, updated_at
         FROM blood_bank_requests
         WHERE blood_bank_id = ?
         ORDER BY id DESC`,
        [bank.id]
      );
      res.json({ requests });
    })
  );

  router.post(
    '/api/blood-bank/requests/:id/action',
    requireBloodBank,
    wrapAsync(async (req, res) => {
      const bank = req.bloodBank as BloodBankRow;
      const requestId = isPositiveIntId(req.params.id);
      if (!requestId) {
        res.status(404).json({ error: 'Blood request not found.' });
        return;
      }

      const action = String(req.body?.action ?? '').trim() as BloodBankRequestAction;
      const allowed: BloodBankRequestAction[] = [
        'approve_reserve',
        'reject',
        'issue_complete',
        'cancel_reservation',
      ];
      if (!allowed.includes(action)) {
        res.status(400).json({ error: 'Invalid request action.' });
        return;
      }

      const staffNote = String(req.body?.staff_note ?? '').trim();
      const nowIso = new Date().toISOString();

      const result = await processBloodBankRequestActionAtomically(db, {
        bloodBankId: bank.id,
        requestId,
        action,
        staffNote,
        actorLabel: `${bank.authorized_person} (${bank.email})`,
        nowIso,
        todayDate: formatLocalDate(new Date(nowIso)),
      });

      if (!result.ok) {
        res.status(result.code).json({ error: result.error });
        return;
      }

      const messages: Record<BloodBankRequestAction, string> = {
        approve_reserve: 'Request approved and required units reserved in inventory.',
        reject: 'Request marked as rejected.',
        issue_complete: 'Units issued and request marked as completed.',
        cancel_reservation: 'Reservation cancelled and units returned to available stock.',
      };

      res.json({
        message: messages[action],
        request_status: result.requestStatus,
        units_reserved: result.unitsReserved,
        units_issued: result.unitsIssued,
      });
    })
  );

  router.post(
    '/api/blood-bank/notifications/read',
    requireBloodBank,
    wrapAsync(async (req, res) => {
      const bank = req.bloodBank as BloodBankRow;
      if (req.body?.all === true) {
        await db.run('UPDATE blood_bank_notifications SET is_read = 1 WHERE blood_bank_id = ?', [
          bank.id,
        ]);
        res.json({ message: 'All notifications marked as read.' });
        return;
      }
      const notifId = isPositiveIntId(req.body?.id);
      if (!notifId) {
        res.status(400).json({ error: 'Notification ID is required.' });
        return;
      }
      await db.run(
        'UPDATE blood_bank_notifications SET is_read = 1 WHERE id = ? AND blood_bank_id = ?',
        [notifId, bank.id]
      );
      res.json({ message: 'Notification marked as read.' });
    })
  );

  // Isolated Blood Bank Browser Push Notification Endpoints (blood_bank_fcm_tokens only)
  router.get(
    '/api/blood-bank/push/status',
    requireBloodBank,
    wrapAsync(async (req, res) => {
      const bank = req.bloodBank as BloodBankRow;
      const devices = await db.all(
        `SELECT id, device_label, updated_at
         FROM blood_bank_fcm_tokens
         WHERE blood_bank_id = ? AND is_active = 1
         ORDER BY updated_at DESC`,
        [bank.id]
      );
      const webConfig = extractPublicFirebaseConfig(process.env);
      const adminConfig = parseAdminFirebaseConfig(process.env);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        deviceCount: devices.length,
        devices,
        webConfigured: webConfig.configured,
        adminConfigured: adminConfig.mode !== 'none',
      });
    })
  );

  router.post(
    '/api/blood-bank/push/token/check',
    requireBloodBank,
    wrapAsync(async (req, res) => {
      const bank = req.bloodBank as BloodBankRow;
      const rawToken = typeof req.body?.fcm_token === 'string' ? req.body.fcm_token.trim() : '';
      if (!isValidFcmToken(rawToken)) {
        res.json({ registered: false });
        return;
      }
      const existing = await db.get<{ id: number }>(
        'SELECT id FROM blood_bank_fcm_tokens WHERE blood_bank_id = ? AND fcm_token = ? AND is_active = 1',
        [bank.id, rawToken]
      );
      res.json({ registered: Boolean(existing) });
    })
  );

  router.post(
    '/api/blood-bank/push/token',
    requireBloodBank,
    wrapAsync(async (req, res) => {
      const bank = req.bloodBank as BloodBankRow;
      const token = typeof req.body?.fcm_token === 'string' ? req.body.fcm_token.trim() : '';
      if (!isValidFcmToken(token)) {
        res.status(400).json({ error: 'A valid Firebase push registration token is required.' });
        return;
      }
      const customLabel =
        typeof req.body?.device_label === 'string' ? req.body.device_label.trim().slice(0, 100) : '';
      const deviceLabel = customLabel || formatDeviceLabel(req.headers['user-agent']);
      const nowIso = new Date().toISOString();

      try {
        await db.transaction(async (tx) => {
          await upsertBloodBankFcmToken(tx, bank.id, token, deviceLabel, nowIso);
        });
      } catch {
        res.status(500).json({ error: 'Unable to save blood bank push notification token.' });
        return;
      }

      const countRow = await db.get<{ total: number }>(
        'SELECT COUNT(*) as total FROM blood_bank_fcm_tokens WHERE blood_bank_id = ? AND is_active = 1',
        [bank.id]
      );

      res.json({
        message: 'Browser push alerts enabled for incoming blood bank requests.',
        deviceCount: Number(countRow?.total ?? 0),
      });
    })
  );

  router.delete(
    '/api/blood-bank/push/token',
    requireBloodBank,
    wrapAsync(async (req, res) => {
      const bank = req.bloodBank as BloodBankRow;
      if (req.body?.all === true) {
        await db.run('DELETE FROM blood_bank_fcm_tokens WHERE blood_bank_id = ?', [bank.id]);
        res.json({ message: 'Push alerts disabled for all blood bank devices.', deviceCount: 0 });
        return;
      }
      const token = typeof req.body?.fcm_token === 'string' ? req.body.fcm_token.trim() : '';
      if (!isValidFcmToken(token)) {
        res.status(400).json({ error: 'A valid token is required.' });
        return;
      }
      await db.run(
        'DELETE FROM blood_bank_fcm_tokens WHERE blood_bank_id = ? AND fcm_token = ?',
        [bank.id, token]
      );
      const countRow = await db.get<{ total: number }>(
        'SELECT COUNT(*) as total FROM blood_bank_fcm_tokens WHERE blood_bank_id = ? AND is_active = 1',
        [bank.id]
      );
      res.json({
        message: 'Push alerts disabled on this browser.',
        deviceCount: Number(countRow?.total ?? 0),
      });
    })
  );

  // ---------------------------------------------------------------------------
  // Patient / Urgent Request -> Blood Bank Request Submission & Tracking
  // ---------------------------------------------------------------------------

  router.post(
    '/api/blood-bank-requests',
    wrapAsync(async (req, res) => {
      if (req.sessionUser?.accountType === 'blood_bank') {
        res.status(403).json({
          error: 'Blood bank accounts cannot submit patient blood requests.',
        });
        return;
      }

      const body = req.body ?? {};
      const bloodBankId = isPositiveIntId(body.blood_bank_id);
      if (!bloodBankId) {
        res.status(400).json({ error: 'Please select a valid verified blood bank.' });
        return;
      }

      const urgentRequestId =
        body.urgent_request_id !== undefined &&
        body.urgent_request_id !== null &&
        body.urgent_request_id !== ''
          ? isPositiveIntId(body.urgent_request_id)
          : null;

      let patientName = String(body.patient_name ?? '').trim();
      let bloodGroup = String(body.blood_group ?? '').trim();
      let bloodComponent = String(body.blood_component ?? 'Whole Blood').trim();
      let unitsRequired = Number(body.units_required);
      let hospital = String(body.hospital ?? '').trim();
      let contactPerson = String(body.contact_person ?? '').trim();
      let contactPhone = String(body.contact_phone ?? '').trim();
      let urgencyLevel = String(body.urgency_level ?? 'High').trim();
      let notes = String(body.notes ?? '').trim();

      if (urgentRequestId !== null) {
        const ur = await db.get<{
          id: number;
          requester_user_id: number | null;
          patient_name: string;
          patient_blood_group: string;
          blood_component: string;
          units_required: number;
          hospital_name: string;
          contact_person_name: string;
          contact_phone: string;
          urgency_level: string;
          additional_info: string;
        }>('SELECT * FROM urgent_requests WHERE id = ?', [urgentRequestId]);
        if (!ur) {
          res.status(404).json({ error: 'Linked urgent request not found.' });
          return;
        }
        if (ur.requester_user_id !== null) {
          const isOwner =
            req.sessionUser?.accountType === 'user' &&
            req.sessionUser.userId === Number(ur.requester_user_id);
          const isAdmin = req.sessionUser?.accountType === 'admin';
          if (!isOwner && !isAdmin) {
            res.status(403).json({
              error: 'Only the requester who created this urgent request can forward it to a blood bank.',
            });
            return;
          }
        }
        // Pull authoritative details from the urgent request so exact blood group & phone stay consistent
        patientName = patientName || ur.patient_name;
        bloodGroup = ur.patient_blood_group;
        bloodComponent = ur.blood_component;
        unitsRequired = Number(ur.units_required);
        hospital = hospital || ur.hospital_name;
        contactPerson = contactPerson || ur.contact_person_name;
        contactPhone = contactPhone || ur.contact_phone;
        urgencyLevel = ur.urgency_level;
        notes = notes || ur.additional_info;
      }

      const validation = validateBloodBankRequestInput({
        blood_bank_id: bloodBankId,
        urgent_request_id: urgentRequestId,
        patient_name: patientName,
        blood_group: bloodGroup,
        blood_component: bloodComponent,
        units_required: unitsRequired,
        hospital,
        contact_person: contactPerson,
        contact_phone: contactPhone,
        urgency_level: urgencyLevel,
        notes,
      });

      if (!validation.valid) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const patientId =
        req.sessionUser && req.sessionUser.accountType === 'user' ? req.sessionUser.userId : null;
      const nowIso = new Date().toISOString();

      const result = await createBloodBankRequestAtomically(db, {
        bloodBankId,
        urgentRequestId,
        patientId,
        patientName,
        bloodGroup: bloodGroup as BloodGroup,
        bloodComponent: (isValidBloodComponent(bloodComponent)
          ? bloodComponent
          : 'Whole Blood') as BloodComponent,
        unitsRequired,
        hospital,
        contactPerson,
        contactPhone,
        urgencyLevel: (isValidUrgencyLevel(urgencyLevel) ? urgencyLevel : 'High') as UrgencyLevel,
        notes,
        nowIso,
      });

      if (!result.ok) {
        res.status(result.code).json({ error: result.error });
        return;
      }

      // Send browser push strictly to this blood bank's registered devices (never to donors).
      const pushSummary = await sendBloodBankPush(
        bloodBankId,
        buildBloodBankRequestPushPayload({
          requestId: result.requestId,
          bloodGroup: bloodGroup as BloodGroup,
          bloodComponent: bloodComponent as BloodComponent,
          unitsRequired,
          hospital,
          urgencyLevel: urgencyLevel as UrgencyLevel,
        })
      );

      res.status(201).json({
        message: `Blood request sent to ${result.bloodBankName}. Inventory will only be reserved after the blood bank confirms.`,
        requestId: result.requestId,
        request_status: 'pending',
        pushSummary,
      });
    })
  );

  router.get(
    '/api/my-blood-bank-requests',
    wrapAsync(async (req, res) => {
      if (!req.sessionUser || req.sessionUser.accountType !== 'user') {
        res.status(401).json({ error: 'Please sign in to view your submitted blood bank requests.' });
        return;
      }

      const requests = await db.all(
        `SELECT r.id, r.urgent_request_id, r.blood_bank_id, r.patient_name, r.blood_group,
                r.blood_component, r.units_required, r.units_reserved, r.units_issued,
                r.hospital, r.urgency_level, r.request_status, r.staff_note,
                r.created_at, r.updated_at,
                b.name as blood_bank_name, b.city as blood_bank_city, b.phone as blood_bank_phone
         FROM blood_bank_requests r
         JOIN blood_banks b ON b.id = r.blood_bank_id
         WHERE r.patient_id = ?
         ORDER BY r.id DESC
         LIMIT 50`,
        [req.sessionUser.userId]
      );

      res.json({ requests });
    })
  );

  // ---------------------------------------------------------------------------
  // Admin Portal Authentication & Blood Bank Verification
  // ---------------------------------------------------------------------------

  router.get(
    '/api/admin/status',
    wrapAsync(async (req, res) => {
      const isAdminSession = Boolean(
        req.sessionUser?.accountType === 'admin' && req.sessionUser?.userRole === 'admin'
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(await resolveAdminStatus(db, isAdminSession));
    })
  );

  router.post(
    '/api/admin/bootstrap',
    wrapAsync(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (await isAdminConfigured(db)) {
        res.status(409).json({
          error: 'An administrator account is already configured. Please sign in instead.',
        });
        return;
      }
      if (req.sessionUser && req.sessionUser.accountType !== 'admin') {
        res.status(403).json({
          error: 'Please sign out of your current account before creating the administrator account.',
        });
        return;
      }

      const body = req.body ?? {};
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password.trim() : '';

      if (name.length < 2 || name.length > 120) {
        res.status(400).json({ error: 'Please enter the administrator name.' });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid administrator email address.' });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({
          error: 'Administrator password must be between 8 and 128 characters long.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const result = await bootstrapAdminAtomically(db, {
        name,
        email,
        passwordHash: hashPassword(password),
        nowIso,
      });

      if (!result.ok) {
        if (result.reason === 'already_claimed') {
          res.status(409).json({
            error: 'An administrator account has already been set up. Please sign in.',
          });
          return;
        }
        res.status(500).json({ error: 'Unable to initialize administrator account.' });
        return;
      }

      await recordActivity(db, {
        bloodBankId: null,
        actorRole: 'admin',
        actorLabel: `${result.admin.name} (${result.admin.email})`,
        action: 'admin_initialized',
        details: 'Initial administrator account claimed via first-run setup.',
        nowIso,
      });

      clearAuthCookie(req, res);

      res.status(201).json({
        message: 'Administrator account created successfully. Please sign in to continue.',
        configured: true,
        redirectTo: '/admin/login',
      });
    })
  );

  router.post(
    '/api/admin/login',
    wrapAsync(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const body = req.body ?? {};
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password.trim() : '';

      if (!password) {
        res.status(400).json({ error: 'Administrator password is required.' });
        return;
      }
      if (password.length > 256) {
        res.status(401).json({ error: 'Invalid administrator email or password.' });
        return;
      }

      const envAdmin = getEnvAdminCredentials();
      if (envAdmin) {
        const emailMatches =
          !envAdmin.email || (email.length > 0 && timingSafeStringEqual(email, envAdmin.email));
        const passwordMatches = timingSafeStringEqual(password, envAdmin.password);
        if (!emailMatches || !passwordMatches) {
          res.status(401).json({ error: 'Invalid administrator email or password.' });
          return;
        }
        const displayName = 'Administrator';
        setAuthCookie(req, res, {
          userId: 1,
          userName: displayName,
          userRole: 'admin',
          accountType: 'admin',
        });
        res.json({
          message: 'Signed in to the Administrator Portal.',
          user: {
            id: 1,
            name: displayName,
            role: 'admin',
            accountType: 'admin',
          },
        });
        return;
      }

      const claimed = await getClaimedAdmin(db);
      if (!claimed) {
        if (await hasAnyDbAdmin(db)) {
          res.status(403).json({
            error: 'Administrator account is currently inactive. Contact the system owner.',
          });
          return;
        }
        res.status(400).json({
          error: 'No administrator account is set up yet. Complete the initial setup first.',
        });
        return;
      }

      if (!email || !isValidEmail(email)) {
        res.status(400).json({ error: 'Administrator email and password are required.' });
        return;
      }

      const emailOk = timingSafeStringEqual(email, claimed.email.toLowerCase());
      const passwordOk = verifyPassword(password, claimed.password_hash);
      if (!emailOk || !passwordOk) {
        res.status(401).json({ error: 'Invalid administrator email or password.' });
        return;
      }

      setAuthCookie(req, res, {
        userId: claimed.id,
        userName: claimed.name,
        userRole: 'admin',
        accountType: 'admin',
      });

      res.json({
        message: `Welcome back, ${claimed.name}!`,
        user: {
          id: claimed.id,
          name: claimed.name,
          role: 'admin',
          accountType: 'admin',
        },
      });
    })
  );

  router.get(
    '/api/admin/blood-banks',
    requireAdmin,
    wrapAsync(async (req, res) => {
      const statusFilter = String(req.query.status ?? 'all').trim().toLowerCase();
      const now = new Date();
      const allBanks = await db.all<BloodBankRow>(
        `SELECT ${PUBLIC_BANK_COLUMNS} FROM blood_banks ORDER BY id DESC`
      );

      const enriched = await Promise.all(
        allBanks.map(async (rawBank) => {
          const bank = normalizeBankRow(rawBank);
          const [inv, reqCountRow] = await Promise.all([
            getBankInventory(db, bank.id, now),
            db.get<{ c: number }>('SELECT COUNT(*) as c FROM blood_bank_requests WHERE blood_bank_id = ?', [
              bank.id,
            ]),
          ]);
          const totalAvailableUnits = inv.reduce((sum, r) => sum + r.effective_available_units, 0);
          const totalReservedUnits = inv.reduce((sum, r) => sum + r.reserved_units, 0);
          const latestInventoryUpdate = getLatestInventoryUpdate(inv);

          return {
            ...bank,
            total_available_units: totalAvailableUnits,
            total_reserved_units: totalReservedUnits,
            last_inventory_update: latestInventoryUpdate,
            freshness: getInventoryFreshness(latestInventoryUpdate, now),
            request_count: Number(reqCountRow?.c ?? 0),
            inventory: inv,
          };
        })
      );

      const summary = {
        total: enriched.length,
        pending: enriched.filter((b) => b.verification_status === 'pending').length,
        verified: enriched.filter(
          (b) => b.verification_status === 'verified' && b.account_status === 'active'
        ).length,
        rejected: enriched.filter((b) => b.verification_status === 'rejected').length,
        suspended: enriched.filter((b) => b.account_status === 'suspended').length,
      };

      const filtered = enriched.filter((b) => {
        if (statusFilter === 'pending') return b.verification_status === 'pending';
        if (statusFilter === 'verified') {
          return b.verification_status === 'verified' && b.account_status === 'active';
        }
        if (statusFilter === 'rejected') return b.verification_status === 'rejected';
        if (statusFilter === 'suspended') return b.account_status === 'suspended';
        return true;
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({ summary, bloodBanks: filtered });
    })
  );

  router.post(
    '/api/admin/blood-banks/:id/status',
    requireAdmin,
    wrapAsync(async (req, res) => {
      const bankId = isPositiveIntId(req.params.id);
      if (!bankId) {
        res.status(404).json({ error: 'Blood bank not found.' });
        return;
      }

      const decision = String(req.body?.decision ?? '').trim() as
        | 'approve'
        | 'reject'
        | 'suspend'
        | 'reactivate';
      if (!['approve', 'reject', 'suspend', 'reactivate'].includes(decision)) {
        res.status(400).json({ error: 'Decision must be approve, reject, suspend, or reactivate.' });
        return;
      }

      const reviewNote = String(req.body?.review_note ?? '').trim();
      const nowIso = new Date().toISOString();
      const adminLabel = req.sessionUser?.userName || 'Administrator';

      const result = await reviewBloodBankAtomically(db, {
        bloodBankId: bankId,
        decision,
        reviewNote,
        adminLabel,
        nowIso,
      });

      if (!result.ok) {
        res.status(result.code).json({ error: result.error });
        return;
      }

      const labels = {
        approve: `${result.name} has been verified and is now eligible for public search.`,
        reject: `${result.name} registration has been rejected.`,
        suspend: `${result.name} has been suspended and hidden from public search.`,
        reactivate: `${result.name} has been reactivated.`,
      };

      res.json({
        message: labels[decision],
        verification_status: result.verificationStatus,
        account_status: result.accountStatus,
      });
    })
  );

  router.get(
    '/api/admin/inventory-history',
    requireAdmin,
    wrapAsync(async (req, res) => {
      const bankId = isPositiveIntId(req.query.blood_bank_id);
      const sql = bankId
        ? `SELECT h.id, h.blood_bank_id, b.name as blood_bank_name, h.blood_group,
                  h.change_type, h.units_changed, h.previous_units, h.updated_units,
                  h.reserved_delta, h.note, h.updated_by, h.created_at
           FROM inventory_history h
           JOIN blood_banks b ON b.id = h.blood_bank_id
           WHERE h.blood_bank_id = ?
           ORDER BY h.id DESC
           LIMIT 200`
        : `SELECT h.id, h.blood_bank_id, b.name as blood_bank_name, h.blood_group,
                  h.change_type, h.units_changed, h.previous_units, h.updated_units,
                  h.reserved_delta, h.note, h.updated_by, h.created_at
           FROM inventory_history h
           JOIN blood_banks b ON b.id = h.blood_bank_id
           ORDER BY h.id DESC
           LIMIT 200`;

      const history = bankId ? await db.all(sql, [bankId]) : await db.all(sql);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ history });
    })
  );

  router.get(
    '/api/admin/activity',
    requireAdmin,
    wrapAsync(async (_req, res) => {
      const activity = await db.all(
        `SELECT a.id, a.blood_bank_id, b.name as blood_bank_name,
                a.actor_role, a.actor_label, a.action, a.details, a.created_at
         FROM blood_bank_activity_logs a
         LEFT JOIN blood_banks b ON b.id = a.blood_bank_id
         ORDER BY a.id DESC
         LIMIT 200`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ activity });
    })
  );

  return router;
}
