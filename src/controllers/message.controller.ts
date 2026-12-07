import type { Request, Response } from 'express';
import * as messagingService from '../services/messaging.service';
import { UnauthorizedError } from '../utils/errors';

function extractRequestMeta(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent: req.get('user-agent')?.slice(0, 300)
  };
}

export async function listThreadMessagesHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { submissionId, journalistProfileId } = req.params as {
    submissionId: string;
    journalistProfileId?: string;
  };
  const { page, limit } = req.query as unknown as { page: number; limit: number };

  const result = await messagingService.listThreadMessages(
    req.auth.userId,
    req.auth.role,
    {
      submissionId,
      journalistProfileId,
      page,
      limit
    }
  );
  res.status(200).json({ success: true, data: result });
}

export async function sendMessageHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const message = await messagingService.sendThreadMessage(
    req.auth.userId,
    req.auth.role,
    req.body,
    extractRequestMeta(req)
  );
  res.status(201).json({ success: true, data: { message } });
}
