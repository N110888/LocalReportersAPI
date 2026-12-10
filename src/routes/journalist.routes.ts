import { Router } from 'express';
import { z } from 'zod';
import {
  JOURNALIST_DESIGNATIONS,
  NEWS_CATEGORIES
} from '../constants/categories';
import {
  getOwnJournalistHandler,
  getPublicJournalistHandler,
  registerJournalistHandler,
  searchJournalistsHandler,
  submitVerificationHandler,
  updateOwnJournalistHandler
} from '../controllers/journalist.controller';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validate';
import { asyncHandler } from '../utils/asyncHandler';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');
const yearMonthRegex = /^\d{4}-(0[1-9]|1[0-2])$/;

const workExperienceSchema = z
  .object({
    organizationId: objectIdString.nullish(),
    organizationName: z.string().trim().min(2).max(150).nullish(),
    roleTitle: z.string().trim().min(2).max(100).nullish(),
    startDate: z
      .string()
      .trim()
      .regex(yearMonthRegex, 'Start date must be in YYYY-MM format'),
    endDate: z
      .string()
      .trim()
      .regex(yearMonthRegex, 'End date must be in YYYY-MM format')
      .nullish(),
    isCurrent: z.boolean().default(false)
  })
  .refine((item) => Boolean(item.organizationId || item.organizationName?.trim()), {
    message: 'Select a media organization or enter an organization name'
  })
  .refine((item) => item.isCurrent || Boolean(item.endDate), {
    message: 'End date is required when not currently working at the organization'
  })
  .refine((item) => !item.endDate || item.endDate >= item.startDate, {
    message: 'End date must be on or after start date'
  });

const queryBoolean = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional();

const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(150).optional(),
  profilePhotoKey: z.string().trim().min(3).max(300).optional(),
  publicBio: z.string().trim().max(600).optional(),
  isIndependent: z.boolean(),
  organizationId: objectIdString.nullish(),
  organizationName: z.string().trim().min(2).max(150).nullish(),
  experiences: z.array(workExperienceSchema).max(3).optional(),
  designation: z.enum(JOURNALIST_DESIGNATIONS),
  categories: z.array(z.enum(NEWS_CATEGORIES)).min(1).max(10),
  coverageLocationIds: z.array(objectIdString).min(1).max(30),
  primaryLocationId: objectIdString.optional(),
  yearsOfExperience: z.number().int().min(0).max(70).optional(),
  languages: z.array(z.string().trim().min(2).max(40)).max(10).optional(),
  verificationEvidenceKeys: z.array(z.string().trim().min(3).max(300)).max(5).optional(),
  verificationNotes: z.string().trim().max(1000).optional()
});

const updateProfileSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().email().max(150).optional(),
    profilePhotoKey: z.string().trim().max(300).optional(),
    publicBio: z.string().trim().max(600).optional(),
    isIndependent: z.boolean().optional(),
    organizationId: objectIdString.nullish(),
    organizationName: z.string().trim().min(2).max(150).nullish(),
    experiences: z.array(workExperienceSchema).max(3).optional(),
    designation: z.enum(JOURNALIST_DESIGNATIONS).optional(),
    categories: z.array(z.enum(NEWS_CATEGORIES)).min(1).max(10).optional(),
    coverageLocationIds: z.array(objectIdString).min(1).max(30).optional(),
    primaryLocationId: objectIdString.optional(),
    yearsOfExperience: z.number().int().min(0).max(70).optional(),
    languages: z.array(z.string().trim().min(2).max(40)).max(10).optional(),
    isAvailable: z.boolean().optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update'
  });

const verificationRequestSchema = z.object({
  evidenceKeys: z.array(z.string().trim().min(3).max(300)).min(1).max(5),
  notes: z.string().trim().max(1000).optional()
});

const searchQuerySchema = z.object({
  locationId: objectIdString.optional(),
  stateId: objectIdString.optional(),
  districtId: objectIdString.optional(),
  constituencyId: objectIdString.optional(),
  mandalId: objectIdString.optional(),
  villageId: objectIdString.optional(),
  exactOnly: queryBoolean,
  category: z.enum(NEWS_CATEGORIES).optional(),
  organizationId: objectIdString.optional(),
  isIndependent: queryBoolean,
  verificationStatus: z.enum(['platform_verified', 'unverified', 'pending']).optional(),
  q: z.string().trim().min(1).max(80).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

const idParamsSchema = z.object({
  id: objectIdString
});

export const journalistRouter = Router();

// Protected self/registration routes (must be defined before /:id)
journalistRouter.post(
  '/register',
  requireAuth,
  validateRequest({ body: registerSchema }),
  asyncHandler(registerJournalistHandler)
);

journalistRouter.get(
  '/me',
  requireAuth,
  requireRole('journalist'),
  asyncHandler(getOwnJournalistHandler)
);

journalistRouter.put(
  '/profile',
  requireAuth,
  requireRole('journalist'),
  validateRequest({ body: updateProfileSchema }),
  asyncHandler(updateOwnJournalistHandler)
);

journalistRouter.post(
  '/verification-request',
  requireAuth,
  requireRole('journalist'),
  validateRequest({ body: verificationRequestSchema }),
  asyncHandler(submitVerificationHandler)
);

// Public directory & profile routes
journalistRouter.get(
  '/',
  validateRequest({ query: searchQuerySchema }),
  asyncHandler(searchJournalistsHandler)
);

journalistRouter.get(
  '/:id',
  validateRequest({ params: idParamsSchema }),
  asyncHandler(getPublicJournalistHandler)
);
