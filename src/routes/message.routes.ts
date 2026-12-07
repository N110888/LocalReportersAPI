import { Router } from 'express';
import { z } from 'zod';
import {
  listThreadMessagesHandler,
  sendMessageHandler
} from '../controllers/message.controller';
import { requireAuth } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validate';
import { asyncHandler } from '../utils/asyncHandler';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');

const sendMessageSchema = z.object({
  submissionId: objectIdString,
  journalistProfileId: objectIdString.optional(),
  body: z.string().trim().min(1).max(2000)
});

const threadParamsSchema = z.object({
  submissionId: objectIdString,
  journalistProfileId: objectIdString.optional()
});

const threadQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50)
});

export const messageRouter = Router();

messageRouter.use(requireAuth);

messageRouter.post(
  '/',
  validateRequest({ body: sendMessageSchema }),
  asyncHandler(sendMessageHandler)
);

messageRouter.get(
  '/thread/:submissionId',
  validateRequest({ params: threadParamsSchema, query: threadQuerySchema }),
  asyncHandler(listThreadMessagesHandler)
);

messageRouter.get(
  '/thread/:submissionId/:journalistProfileId',
  validateRequest({ params: threadParamsSchema, query: threadQuerySchema }),
  asyncHandler(listThreadMessagesHandler)
);
