import type { Request, Response } from 'express';
import * as aiTriageService from '../services/aiTriage.service';
import { UnauthorizedError } from '../utils/errors';

export async function triageLeadHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const triage = await aiTriageService.triageNewsLead(
    req.auth.userId,
    req.auth.role,
    req.body
  );
  res.status(200).json({ success: true, data: { triage } });
}
