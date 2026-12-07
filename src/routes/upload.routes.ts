import { Router } from 'express';
import { z } from 'zod';
import { ATTACHMENT_PURPOSES } from '../constants/submissions';
import {
  confirmUploadHandler,
  getDownloadUrlHandler,
  presignUploadHandler
} from '../controllers/upload.controller';
import { requireAuth } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validate';
import { asyncHandler } from '../utils/asyncHandler';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');

const presignSchema = z.object({
  fileName: z.string().trim().min(3).max(180),
  mimeType: z.string().trim().min(3).max(100),
  sizeBytes: z.number().int().min(1).max(55 * 1024 * 1024),
  purpose: z.enum(ATTACHMENT_PURPOSES).default('submission_media')
});

const idParamsSchema = z.object({
  id: objectIdString
});

export const uploadRouter = Router();

uploadRouter.use(requireAuth);

uploadRouter.post(
  '/presign',
  validateRequest({ body: presignSchema }),
  asyncHandler(presignUploadHandler)
);

uploadRouter.post(
  '/:id/confirm',
  validateRequest({ params: idParamsSchema }),
  asyncHandler(confirmUploadHandler)
);

uploadRouter.get(
  '/:id/download-url',
  validateRequest({ params: idParamsSchema }),
  asyncHandler(getDownloadUrlHandler)
);
