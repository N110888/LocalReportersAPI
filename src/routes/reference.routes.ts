import { Router } from 'express';
import { z } from 'zod';
import {
  getPublicStatsHandler,
  listCategoriesHandler,
  listOrganizationsHandler
} from '../controllers/reference.controller';
import { validateRequest } from '../middlewares/validate';
import { asyncHandler } from '../utils/asyncHandler';

const organizationsQuerySchema = z.object({
  q: z.string().trim().max(80).optional()
});

export const referenceRouter = Router();

referenceRouter.get('/categories', asyncHandler(listCategoriesHandler));
referenceRouter.get(
  '/organizations',
  validateRequest({ query: organizationsQuerySchema }),
  asyncHandler(listOrganizationsHandler)
);
referenceRouter.get('/public/stats', asyncHandler(getPublicStatsHandler));
