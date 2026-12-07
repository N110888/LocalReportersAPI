import type { Request, Response } from 'express';
import * as moderationService from '../services/moderation.service';
import { UnauthorizedError } from '../utils/errors';

function extractRequestMeta(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent: req.get('user-agent')?.slice(0, 300)
  };
}

export async function createReportHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const report = await moderationService.createAbuseReport(
    req.auth.userId,
    req.auth.role,
    req.body,
    extractRequestMeta(req)
  );
  res.status(201).json({ success: true, data: { report } });
}

export async function listMyReportsHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { page, limit } = req.query as unknown as { page: number; limit: number };
  const result = await moderationService.listMyReports(req.auth.userId, page, limit);
  res.status(200).json({ success: true, data: result });
}

export async function blockUserHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { blockedUserId, reason } = req.body as {
    blockedUserId: string;
    reason?: string;
  };
  const result = await moderationService.blockUser(
    req.auth.userId,
    req.auth.role,
    blockedUserId,
    reason,
    extractRequestMeta(req)
  );
  res.status(201).json({ success: true, data: result });
}

export async function unblockUserHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { blockedUserId } = req.params as { blockedUserId: string };
  const result = await moderationService.unblockUser(
    req.auth.userId,
    req.auth.role,
    blockedUserId,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: result });
}

export async function listBlockedUsersHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const items = await moderationService.listBlockedUsers(req.auth.userId);
  res.status(200).json({ success: true, data: { items } });
}
