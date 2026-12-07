import type { Request, Response } from 'express';
import * as storageService from '../services/storage.service';
import { UnauthorizedError } from '../utils/errors';

function extractRequestMeta(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent: req.get('user-agent')?.slice(0, 300)
  };
}

export async function presignUploadHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const result = await storageService.createPresignedUpload(req.auth.userId, req.body);
  res.status(201).json({ success: true, data: result });
}

export async function confirmUploadHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const attachment = await storageService.confirmAttachmentUpload(req.auth.userId, id);
  res.status(200).json({ success: true, data: { attachment } });
}

export async function getDownloadUrlHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const result = await storageService.getAttachmentDownloadUrl(
    req.auth.userId,
    req.auth.role,
    id,
    extractRequestMeta(req)
  );
  res.status(200).json({ success: true, data: result });
}
