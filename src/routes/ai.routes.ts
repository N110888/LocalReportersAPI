import { Router } from 'express';
import { z } from 'zod';
import { triageLeadHandler } from '../controllers/ai.controller';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validate';
import { asyncHandler } from '../utils/asyncHandler';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');

const triageLeadSchema = z
  .object({
    submissionId: objectIdString.optional(),
    title: z.string().trim().min(5).max(200).optional(),
    description: z.string().trim().min(20).max(5000).optional()
  })
  .refine((data) => Boolean(data.submissionId || (data.title && data.description)), {
    message: 'Provide either submissionId or both title and description'
  });

export const aiRouter = Router();

aiRouter.use(requireAuth, requireRole('journalist', 'admin', 'org_admin'));

aiRouter.post(
  '/triage-lead',
  validateRequest({ body: triageLeadSchema }),
  asyncHandler(triageLeadHandler)
);
