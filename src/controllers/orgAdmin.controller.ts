import type { Request, Response } from 'express';
import * as orgAdminService from '../services/orgAdmin.service';
import { UnauthorizedError } from '../utils/errors';

function extractRequestMeta(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent: req.get('user-agent')?.slice(0, 300)
  };
}

export async function getOrgOverviewHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const overview = await orgAdminService.getOrgAdminOverview(req.auth.userId);
  res.status(200).json({ success: true, data: overview });
}

export async function listOrgJournalistsHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { page, limit } = req.query as unknown as { page: number; limit: number };
  const result = await orgAdminService.listOrgAffiliatedJournalists(req.auth.userId, {
    page,
    limit
  });
  res.status(200).json({ success: true, data: result });
}

export async function updateOrgJournalistHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const profile = await orgAdminService.updateOrgJournalistProfile(
    req.auth.userId,
    id,
    req.body,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: { profile } });
}

export async function removeOrgAffiliationHandler(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const result = await orgAdminService.removeOrgJournalistAffiliation(
    req.auth.userId,
    id,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: result });
}
