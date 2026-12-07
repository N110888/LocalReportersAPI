import type { Request, Response } from 'express';
import * as messagingService from '../services/messaging.service';
import * as submissionService from '../services/submission.service';
import { UnauthorizedError } from '../utils/errors';

function extractRequestMeta(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent: req.get('user-agent')?.slice(0, 300)
  };
}

export async function createSubmissionHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const submission = await submissionService.createSubmission(
    req.auth.userId,
    req.auth.role,
    req.body,
    extractRequestMeta(req)
  );
  res.status(201).json({ success: true, data: { submission } });
}

export async function listMySubmissionsHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const query = req.query as unknown as {
    view?: 'sent' | 'received';
    filter?: 'new' | 'received' | 'saved';
    page: number;
    limit: number;
  };
  const result = await submissionService.listMySubmissions(
    req.auth.userId,
    req.auth.role,
    query
  );
  res.status(200).json({ success: true, data: result });
}

export async function getSubmissionByIdHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const submission = await submissionService.getSubmissionById(
    req.auth.userId,
    req.auth.role,
    id,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: { submission } });
}

export async function updateSubmissionStatusHandler(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const submission = await submissionService.updateSubmissionStatus(
    req.auth.userId,
    req.auth.role,
    id,
    req.body,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: { submission } });
}

export async function toggleSaveLeadHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const { isSaved } = req.body as { isSaved: boolean };
  const result = await submissionService.toggleSaveLead(
    req.auth.userId,
    req.auth.role,
    id,
    isSaved
  );
  res.status(200).json({ success: true, data: result });
}

export async function updateContactPermissionHandler(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const { allowJournalistContact } = req.body as { allowJournalistContact: boolean };
  const result = await messagingService.updateSubmissionContactPermission(
    req.auth.userId,
    id,
    allowJournalistContact,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: result });
}
