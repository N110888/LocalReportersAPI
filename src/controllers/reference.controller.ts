import type { Request, Response } from 'express';
import * as referenceService from '../services/reference.service';

export async function listCategoriesHandler(_req: Request, res: Response): Promise<void> {
  const data = referenceService.listCategoriesAndDesignations();
  res.status(200).json({ success: true, data });
}

export async function listOrganizationsHandler(req: Request, res: Response): Promise<void> {
  const { q } = req.query as { q?: string };
  const items = await referenceService.listActiveOrganizations(q);
  res.status(200).json({ success: true, data: { items } });
}

export async function getPublicStatsHandler(_req: Request, res: Response): Promise<void> {
  const stats = await referenceService.getPublicCoverageStats();
  res.status(200).json({ success: true, data: { stats } });
}
