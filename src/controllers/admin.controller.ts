import type { Request, Response } from 'express';
import type { RegistrationStatus } from '../constants/categories';
import type { LocationLevel } from '../constants/locations';
import type {
  ReportReasonCategory,
  ReportStatus,
  ReportTargetType
} from '../models/Report';
import * as adminService from '../services/admin.service';
import * as analyticsService from '../services/analytics.service';
import { recordAuditLog } from '../services/audit.service';
import * as moderationService from '../services/moderation.service';
import * as orgAdminService from '../services/orgAdmin.service';
import { seedExpansionLocations, seedStateList } from '../seeds/seedLocations';
import { UnauthorizedError } from '../utils/errors';

function extractRequestMeta(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent: req.get('user-agent')?.slice(0, 300)
  };
}

export async function listJournalistsAdminHandler(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as {
    registrationStatus?: RegistrationStatus;
    verificationStatus?: string;
    q?: string;
    page: number;
    limit: number;
  };
  const result = await adminService.listJournalistsForAdmin(query);
  res.status(200).json({ success: true, data: result });
}

export async function getJournalistAdminHandler(req: Request, res: Response): Promise<void> {
  const { id } = req.params as { id: string };
  const profile = await adminService.getJournalistForAdmin(id);
  res.status(200).json({ success: true, data: { profile } });
}

export async function updateJournalistStatusAdminHandler(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const profile = await adminService.updateJournalistStatus(
    req.auth.userId,
    id,
    req.body,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: { profile } });
}

export async function updateJournalistVerificationAdminHandler(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const profile = await adminService.updateJournalistVerification(
    req.auth.userId,
    id,
    req.body,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: { profile } });
}

export async function createOrganizationAdminHandler(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const organization = await adminService.createOrganization(
    req.auth.userId,
    req.body,
    extractRequestMeta(req)
  );
  res.status(201).json({ success: true, data: { organization } });
}

export async function updateOrganizationAdminHandler(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const organization = await adminService.updateOrganization(
    req.auth.userId,
    id,
    req.body,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: { organization } });
}

export async function listAuditLogsAdminHandler(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as {
    action?: string;
    targetType?: string;
    actorId?: string;
    page: number;
    limit: number;
  };
  const result = await adminService.listAuditLogs(query);
  res.status(200).json({ success: true, data: result });
}

export async function getPlatformStatsAdminHandler(
  _req: Request,
  res: Response
): Promise<void> {
  const stats = await adminService.getAdminPlatformStats();
  res.status(200).json({ success: true, data: { stats } });
}

export async function listOrganizationsAdminHandler(
  req: Request,
  res: Response
): Promise<void> {
  const { q } = req.query as { q?: string };
  const items = await adminService.listOrganizationsForAdmin(q);
  res.status(200).json({ success: true, data: { items } });
}

export async function updateJournalistAffiliationAdminHandler(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const profile = await adminService.updateJournalistAffiliation(
    req.auth.userId,
    id,
    req.body,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: { profile } });
}

export async function listLocationsAdminHandler(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as {
    type?: LocationLevel;
    parentId?: string;
    q?: string;
    page: number;
    limit: number;
  };
  const result = await adminService.listLocationsForAdmin(query);
  res.status(200).json({ success: true, data: result });
}

export async function createLocationAdminHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const location = await adminService.createLocationForAdmin(
    req.auth.userId,
    req.body,
    extractRequestMeta(req)
  );
  res.status(201).json({ success: true, data: { location } });
}

export async function updateLocationAdminHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const location = await adminService.updateLocationForAdmin(
    req.auth.userId,
    id,
    req.body,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: { location } });
}

export async function listReportsAdminHandler(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as {
    status?: ReportStatus;
    targetType?: ReportTargetType;
    reasonCategory?: ReportReasonCategory;
    page: number;
    limit: number;
  };
  const result = await moderationService.listReportsForAdmin(query);
  res.status(200).json({ success: true, data: result });
}

export async function reviewReportAdminHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const report = await moderationService.reviewReportForAdmin(
    req.auth.userId,
    id,
    req.body,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: { report } });
}

export async function getAnalyticsAdminHandler(req: Request, res: Response): Promise<void> {
  const { days } = req.query as unknown as { days: number };
  const analytics = await analyticsService.getPlatformAnalytics(days);
  res.status(200).json({ success: true, data: { analytics } });
}

export async function assignOrgAdminHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const assignment = await orgAdminService.assignOrgAdminByAdmin(
    req.auth.userId,
    req.body,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: { assignment } });
}

export async function importLocationsAdminHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { preset, states } = req.body as {
    preset?: 'expansion_states';
    states?: Parameters<typeof seedStateList>[0];
  };

  const result =
    preset === 'expansion_states'
      ? await seedExpansionLocations()
      : await seedStateList(states ?? []);

  await recordAuditLog({
    actorId: req.auth.userId,
    actorRole: 'admin',
    action: 'ADMIN_LOCATIONS_IMPORTED',
    targetType: 'Location',
    ...extractRequestMeta(req),
    metadata: { preset: preset ?? 'custom', totalUpserted: result.totalUpserted }
  });

  res.status(200).json({ success: true, data: result });
}
