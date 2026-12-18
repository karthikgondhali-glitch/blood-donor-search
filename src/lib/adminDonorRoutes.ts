import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { formatLocalDate } from './bloodRules.ts';
import type { AppSessionPayload } from './bloodBankRoutes.ts';
import {
  createDonorByAdminAtomically,
  getAdminDonorSummary,
  listAdminDonors,
  setDonorAccountStatusAtomically,
  updateDonorByAdminAtomically,
} from './adminDonorDb.ts';
import { sanitizeSingleLine, validateAdminDonorInput } from './adminDonorRules.ts';
import type { AppDb } from './db.ts';

interface AdminAuthedRequest extends Request {
  sessionUser?: AppSessionPayload;
}

export interface AdminDonorRouterDeps {
  db: AppDb;
  hashPassword: (password: string) => string;
}

function parsePositiveId(raw: unknown): number | null {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function wrapAsync(
  fn: (req: AdminAuthedRequest, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as AdminAuthedRequest, res, next)).catch(next);
  };
}

export function createAdminDonorRouter(deps: AdminDonorRouterDeps): Router {
  const { db, hashPassword } = deps;
  const router = Router();

  function requireAdmin(req: AdminAuthedRequest, res: Response, next: NextFunction): void {
    const session = req.sessionUser;
    if (!session) {
      res.status(401).json({ error: 'Administrator authentication is required.' });
      return;
    }
    if (session.accountType !== 'admin' || session.userRole !== 'admin') {
      res.status(403).json({ error: 'Only administrators can manage donor accounts.' });
      return;
    }
    next();
  }

  function getActorLabel(req: AdminAuthedRequest): string {
    return sanitizeSingleLine(req.sessionUser?.userName || 'Administrator', 100);
  }

  router.get(
    '/api/admin/donors',
    requireAdmin,
    wrapAsync(async (req, res) => {
      const [donors, summary] = await Promise.all([
        listAdminDonors(db, {
          search: typeof req.query.search === 'string' ? req.query.search : '',
          blood_group: typeof req.query.blood_group === 'string' ? req.query.blood_group : '',
          city: typeof req.query.city === 'string' ? req.query.city : '',
          availability: typeof req.query.availability === 'string' ? req.query.availability : '',
          account_status:
            typeof req.query.account_status === 'string' ? req.query.account_status : '',
        }),
        getAdminDonorSummary(db),
      ]);

      res.setHeader('Cache-Control', 'no-store');
      res.json({ donors, summary });
    })
  );

  router.post(
    '/api/admin/donors',
    requireAdmin,
    wrapAsync(async (req, res) => {
      const body = req.body ?? {};
      const validation = validateAdminDonorInput(
        {
          name: body.name,
          email: body.email,
          phone: body.phone,
          password: body.password,
          blood_group: body.blood_group,
          age: body.age,
          gender: body.gender,
          address: body.address,
          city: body.city,
          state: body.state,
          pincode: body.pincode,
          availability: body.availability,
          last_donation_date: body.last_donation_date,
          can_donate_platelets: Boolean(body.can_donate_platelets),
        },
        'create',
        formatLocalDate(new Date())
      );

      if (!validation.valid || !validation.normalized) {
        res.status(400).json({ error: validation.error ?? 'Invalid donor details.' });
        return;
      }

      const result = await createDonorByAdminAtomically(db, {
        data: validation.normalized,
        passwordHash: hashPassword(validation.normalized.password),
        actorLabel: getActorLabel(req),
        nowIso: new Date().toISOString(),
      });

      if (!result.ok) {
        res.status(result.code).json({ error: result.error });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({
        message: `Donor account created for ${result.donor.name}.`,
        donor: result.donor,
        summary: await getAdminDonorSummary(db),
      });
    })
  );

  router.put(
    '/api/admin/donors/:id',
    requireAdmin,
    wrapAsync(async (req, res) => {
      const donorId = parsePositiveId(req.params.id);
      if (!donorId) {
        res.status(404).json({ error: 'Donor account not found.' });
        return;
      }

      const body = req.body ?? {};
      const validation = validateAdminDonorInput(
        {
          name: body.name,
          email: body.email,
          phone: body.phone,
          password: body.password,
          blood_group: body.blood_group,
          age: body.age,
          gender: body.gender,
          address: body.address,
          city: body.city,
          state: body.state,
          pincode: body.pincode,
          availability: body.availability,
          last_donation_date: body.last_donation_date,
          can_donate_platelets: Boolean(body.can_donate_platelets),
        },
        'update',
        formatLocalDate(new Date())
      );

      if (!validation.valid || !validation.normalized) {
        res.status(400).json({ error: validation.error ?? 'Invalid donor details.' });
        return;
      }

      const passwordHash =
        validation.normalized.password.length > 0
          ? hashPassword(validation.normalized.password)
          : null;

      const result = await updateDonorByAdminAtomically(db, {
        donorId,
        data: validation.normalized,
        passwordHash,
        actorLabel: getActorLabel(req),
        nowIso: new Date().toISOString(),
      });

      if (!result.ok) {
        res.status(result.code).json({ error: result.error });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        message: `Donor details updated for ${result.donor.name}.`,
        donor: result.donor,
        summary: await getAdminDonorSummary(db),
      });
    })
  );

  router.post(
    '/api/admin/donors/:id/deactivate',
    requireAdmin,
    wrapAsync(async (req, res) => {
      const donorId = parsePositiveId(req.params.id);
      if (!donorId) {
        res.status(404).json({ error: 'Donor account not found.' });
        return;
      }

      const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
      const result = await setDonorAccountStatusAtomically(db, {
        donorId,
        targetStatus: 'deactivated',
        reason,
        actorLabel: getActorLabel(req),
        nowIso: new Date().toISOString(),
      });

      if (!result.ok) {
        res.status(result.code).json({ error: result.error });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        message: `${result.donor.name} has been deactivated and removed from donor searches and notifications.`,
        donor: result.donor,
        revokedTokenCount: result.revokedTokenCount,
        summary: await getAdminDonorSummary(db),
      });
    })
  );

  router.post(
    '/api/admin/donors/:id/reactivate',
    requireAdmin,
    wrapAsync(async (req, res) => {
      const donorId = parsePositiveId(req.params.id);
      if (!donorId) {
        res.status(404).json({ error: 'Donor account not found.' });
        return;
      }

      const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
      const result = await setDonorAccountStatusAtomically(db, {
        donorId,
        targetStatus: 'active',
        reason,
        actorLabel: getActorLabel(req),
        nowIso: new Date().toISOString(),
      });

      if (!result.ok) {
        res.status(result.code).json({ error: result.error });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        message: `${result.donor.name} has been reactivated. Their availability remains Unavailable until updated.`,
        donor: result.donor,
        summary: await getAdminDonorSummary(db),
      });
    })
  );

  return router;
}
