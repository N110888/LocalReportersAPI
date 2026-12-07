import { Router } from 'express';
import { z } from 'zod';
import {
  blockUserHandler,
  createReportHandler,
  listBlockedUsersHandler,
  listMyReportsHandler,
  unblockUserHandler
} from '../controllers/moderation.controller';
import { requireAuth } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validate';
import {
  REPORT_REASON_CATEGORIES,
  REPORT_TARGET_TYPES
} from '../models/Report';
import { asyncHandler } from '../utils/asyncHandler';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');

const createReportSchema = z.object({
  targetType: z.enum(REPORT_TARGET_TYPES),
  targetId: objectIdString,
  reasonCategory: z.enum(REPORT_REASON_CATEGORIES),
  description: z.string().trim().min(10).max(2000)
});

const myReportsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

const blockUserSchema = z.object({
  blockedUserId: objectIdString,
  reason: z.string().trim().max(300).optional()
});

const blockedParamSchema = z.object({
  blockedUserId: objectIdString
});

export const reportRouter = Router();
reportRouter.use(requireAuth);

reportRouter.post(
  '/',
  validateRequest({ body: createReportSchema }),
  asyncHandler(createReportHandler)
);
reportRouter.get(
  '/my',
  validateRequest({ query: myReportsQuerySchema }),
  asyncHandler(listMyReportsHandler)
);

export const blockRouter = Router();
blockRouter.use(requireAuth);

blockRouter.get('/', asyncHandler(listBlockedUsersHandler));
blockRouter.post(
  '/',
  validateRequest({ body: blockUserSchema }),
  asyncHandler(blockUserHandler)
);
blockRouter.delete(
  '/:blockedUserId',
  validateRequest({ params: blockedParamSchema }),
  asyncHandler(unblockUserHandler)
);
