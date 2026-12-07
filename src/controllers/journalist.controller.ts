import type { Request, Response } from 'express';
import * as journalistService from '../services/journalist.service';
import { UnauthorizedError } from '../utils/errors';

function extractRequestMeta(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent: req.get('user-agent')?.slice(0, 300)
  };
}

export async function registerJournalistHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const profile = await journalistService.registerJournalist(
    req.auth.userId,
    req.body,
    extractRequestMeta(req)
  );
  res.status(201).json({ success: true, data: { profile } });
}

export async function getOwnJournalistHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const profile = await journalistService.getOwnJournalistProfile(req.auth.userId);
  res.status(200).json({ success: true, data: { profile } });
}

export async function updateOwnJournalistHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const profile = await journalistService.updateOwnJournalistProfile(
    req.auth.userId,
    req.body,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: { profile } });
}

export async function submitVerificationHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const verificationRequest = await journalistService.submitVerificationRequest(
    req.auth.userId,
    req.body,
    extractRequestMeta(req)
  );
  res.status(201).json({ success: true, data: { verificationRequest } });
}

export async function searchJournalistsHandler(req: Request, res: Response): Promise<void> {
  const result = await journalistService.searchPublicJournalists(
    req.query as unknown as journalistService.SearchJournalistsQuery
  );
  res.status(200).json({ success: true, data: result });
}

export async function getPublicJournalistHandler(req: Request, res: Response): Promise<void> {
  const { id } = req.params as { id: string };
  const profile = await journalistService.getPublicJournalistById(id);
  res.status(200).json({ success: true, data: { profile } });
}
