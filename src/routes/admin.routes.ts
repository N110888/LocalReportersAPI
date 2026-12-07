import { Router } from 'express';
import { z } from 'zod';
import {
  REGISTRATION_STATUSES,
  VERIFICATION_STATUSES
} from '../constants/categories';
import { LOCATION_LEVELS } from '../constants/locations';
import {
  assignOrgAdminHandler,
  createLocationAdminHandler,
  createOrganizationAdminHandler,
  getAnalyticsAdminHandler,
  getJournalistAdminHandler,
  getPlatformStatsAdminHandler,
  importLocationsAdminHandler,
  listAuditLogsAdminHandler,
  listJournalistsAdminHandler,
  listLocationsAdminHandler,
  listOrganizationsAdminHandler,
  listReportsAdminHandler,
  reviewReportAdminHandler,
  updateJournalistAffiliationAdminHandler,
  updateJournalistStatusAdminHandler,
  updateJournalistVerificationAdminHandler,
  updateLocationAdminHandler,
  updateOrganizationAdminHandler
} from '../controllers/admin.controller';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validate';
import {
  REPORT_REASON_CATEGORIES,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES
} from '../models/Report';
import { asyncHandler } from '../utils/asyncHandler';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');

const idParamsSchema = z.object({
  id: objectIdString
});

const listJournalistsQuerySchema = z.object({
  registrationStatus: z.enum(REGISTRATION_STATUSES).optional(),
  verificationStatus: z.enum(VERIFICATION_STATUSES).optional(),
  q: z.string().trim().min(1).max(80).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

const updateStatusSchema = z.object({
  status: z.enum(REGISTRATION_STATUSES),
  reason: z.string().trim().max(500).optional(),
  suspendUserAccount: z.boolean().optional()
});

const updateVerificationSchema = z.object({
  decision: z.enum(['platform_verified', 'rejected']),
  reviewDecisionNotes: z.string().trim().max(1000).optional()
});

const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(150),
  mediaType: z.enum(['print', 'tv', 'digital', 'radio', 'news_agency', 'other']),
  website: z.string().trim().url().max(300).optional(),
  isVerified: z.boolean().optional()
});

const updateOrganizationSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    mediaType: z.enum(['print', 'tv', 'digital', 'radio', 'news_agency', 'other']).optional(),
    website: z.string().trim().url().max(300).optional(),
    isVerified: z.boolean().optional(),
    isActive: z.boolean().optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update'
  });

const auditLogsQuerySchema = z.object({
  action: z.string().trim().max(100).optional(),
  targetType: z.string().trim().max(100).optional(),
  actorId: objectIdString.optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25)
});

const updateAffiliationSchema = z.object({
  isIndependent: z.boolean(),
  organizationId: objectIdString.optional(),
  organizationName: z.string().trim().min(2).max(150).optional()
});

const listOrganizationsQuerySchema = z.object({
  q: z.string().trim().max(80).optional()
});

const listLocationsQuerySchema = z.object({
  type: z.enum(LOCATION_LEVELS).optional(),
  parentId: objectIdString.optional(),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50)
});

const createLocationSchema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(150),
  type: z.enum(LOCATION_LEVELS),
  parentId: objectIdString.optional()
});

const updateLocationSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    isActive: z.boolean().optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update'
  });

const listReportsQuerySchema = z.object({
  status: z.enum(REPORT_STATUSES).optional(),
  targetType: z.enum(REPORT_TARGET_TYPES).optional(),
  reasonCategory: z.enum(REPORT_REASON_CATEGORIES).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25)
});

const reviewReportSchema = z.object({
  status: z.enum(REPORT_STATUSES),
  resolutionNotes: z.string().trim().max(1000).optional(),
  applyTakedown: z.boolean().optional()
});

const analyticsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30)
});

const assignOrgAdminSchema = z.object({
  mobileNumber: z.string().trim().min(10).max(16),
  organizationId: objectIdString,
  fullName: z.string().trim().min(2).max(120).optional()
});

const locationNodeSchema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(150)
});

const importLocationsSchema = z
  .object({
    preset: z.enum(['expansion_states']).optional(),
    states: z
      .array(
        locationNodeSchema.extend({
          districts: z.array(
            locationNodeSchema.extend({
              constituencies: z
                .array(
                  locationNodeSchema.extend({
                    mandals: z
                      .array(
                        locationNodeSchema.extend({
                          villages: z.array(locationNodeSchema).optional()
                        })
                      )
                      .optional()
                  })
                )
                .optional()
            })
          )
        })
      )
      .min(1)
      .max(20)
      .optional()
  })
  .refine((data) => Boolean(data.preset || data.states), {
    message: 'Provide either preset or states array'
  });

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole('admin'));

adminRouter.get('/stats', asyncHandler(getPlatformStatsAdminHandler));

adminRouter.get(
  '/journalists',
  validateRequest({ query: listJournalistsQuerySchema }),
  asyncHandler(listJournalistsAdminHandler)
);

adminRouter.get(
  '/journalists/:id',
  validateRequest({ params: idParamsSchema }),
  asyncHandler(getJournalistAdminHandler)
);

adminRouter.patch(
  '/journalists/:id/status',
  validateRequest({ params: idParamsSchema, body: updateStatusSchema }),
  asyncHandler(updateJournalistStatusAdminHandler)
);

adminRouter.patch(
  '/journalists/:id/verification',
  validateRequest({ params: idParamsSchema, body: updateVerificationSchema }),
  asyncHandler(updateJournalistVerificationAdminHandler)
);

adminRouter.patch(
  '/journalists/:id/affiliation',
  validateRequest({ params: idParamsSchema, body: updateAffiliationSchema }),
  asyncHandler(updateJournalistAffiliationAdminHandler)
);

adminRouter.get(
  '/organizations',
  validateRequest({ query: listOrganizationsQuerySchema }),
  asyncHandler(listOrganizationsAdminHandler)
);

adminRouter.post(
  '/organizations',
  validateRequest({ body: createOrganizationSchema }),
  asyncHandler(createOrganizationAdminHandler)
);

adminRouter.patch(
  '/organizations/:id',
  validateRequest({ params: idParamsSchema, body: updateOrganizationSchema }),
  asyncHandler(updateOrganizationAdminHandler)
);

adminRouter.get(
  '/locations',
  validateRequest({ query: listLocationsQuerySchema }),
  asyncHandler(listLocationsAdminHandler)
);

adminRouter.post(
  '/locations',
  validateRequest({ body: createLocationSchema }),
  asyncHandler(createLocationAdminHandler)
);

adminRouter.patch(
  '/locations/:id',
  validateRequest({ params: idParamsSchema, body: updateLocationSchema }),
  asyncHandler(updateLocationAdminHandler)
);

adminRouter.get(
  '/audit-logs',
  validateRequest({ query: auditLogsQuerySchema }),
  asyncHandler(listAuditLogsAdminHandler)
);

adminRouter.get(
  '/reports',
  validateRequest({ query: listReportsQuerySchema }),
  asyncHandler(listReportsAdminHandler)
);

adminRouter.patch(
  '/reports/:id',
  validateRequest({ params: idParamsSchema, body: reviewReportSchema }),
  asyncHandler(reviewReportAdminHandler)
);

adminRouter.get(
  '/analytics',
  validateRequest({ query: analyticsQuerySchema }),
  asyncHandler(getAnalyticsAdminHandler)
);

adminRouter.post(
  '/org-admins',
  validateRequest({ body: assignOrgAdminSchema }),
  asyncHandler(assignOrgAdminHandler)
);

adminRouter.post(
  '/locations/import',
  validateRequest({ body: importLocationsSchema }),
  asyncHandler(importLocationsAdminHandler)
);
