import { Router } from 'express';
import { z } from 'zod';
import { JOURNALIST_DESIGNATIONS } from '../constants/categories';
import {
  getOrgOverviewHandler,
  listOrgJournalistsHandler,
  removeOrgAffiliationHandler,
  updateOrgJournalistHandler
} from '../controllers/orgAdmin.controller';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validate';
import { asyncHandler } from '../utils/asyncHandler';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

const idParamsSchema = z.object({
  id: objectIdString
});

const updateOrgJournalistSchema = z
  .object({
    designation: z.enum(JOURNALIST_DESIGNATIONS).optional(),
    isAvailable: z.boolean().optional(),
    coverageLocationIds: z.array(objectIdString).min(1).max(30).optional(),
    primaryLocationId: objectIdString.optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update'
  });

export const orgAdminRouter = Router();

orgAdminRouter.use(requireAuth, requireRole('org_admin'));

orgAdminRouter.get('/profile', asyncHandler(getOrgOverviewHandler));

orgAdminRouter.get(
  '/journalists',
  validateRequest({ query: listQuerySchema }),
  asyncHandler(listOrgJournalistsHandler)
);

orgAdminRouter.patch(
  '/journalists/:id',
  validateRequest({ params: idParamsSchema, body: updateOrgJournalistSchema }),
  asyncHandler(updateOrgJournalistHandler)
);

orgAdminRouter.delete(
  '/journalists/:id/affiliation',
  validateRequest({ params: idParamsSchema }),
  asyncHandler(removeOrgAffiliationHandler)
);
