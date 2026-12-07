import { Router } from 'express';
import { z } from 'zod';
import { NEWS_CATEGORIES } from '../constants/categories';
import {
  createSubmissionHandler,
  getSubmissionByIdHandler,
  listMySubmissionsHandler,
  toggleSaveLeadHandler,
  updateContactPermissionHandler,
  updateSubmissionStatusHandler
} from '../controllers/submission.controller';
import { requireAuth } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validate';
import { RECIPIENT_LEAD_STATUSES } from '../models/SubmissionRecipient';
import { asyncHandler } from '../utils/asyncHandler';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');

const createSubmissionSchema = z.object({
  title: z.string().trim().min(5).max(200),
  description: z.string().trim().min(20).max(5000),
  category: z.enum(NEWS_CATEGORIES),
  incidentAt: z.string().trim().min(10).max(60),
  locationId: objectIdString,
  locationDetails: z.string().trim().max(250).optional(),
  isConfidential: z.boolean().default(true),
  allowJournalistContact: z.boolean().default(false),
  attachmentIds: z.array(objectIdString).max(10).optional(),
  recipientMode: z.enum(['selected', 'all_matching']),
  selectedJournalistIds: z.array(objectIdString).max(50).optional()
});

const listMyQuerySchema = z.object({
  view: z.enum(['sent', 'received']).optional(),
  filter: z.enum(['new', 'received', 'saved']).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

const idParamsSchema = z.object({
  id: objectIdString
});

const updateStatusSchema = z.object({
  status: z.enum(RECIPIENT_LEAD_STATUSES),
  publicationReference: z.string().trim().max(500).optional(),
  journalistNotes: z.string().trim().max(1000).optional(),
  requestAdditionalInfo: z.boolean().optional()
});

const saveLeadSchema = z.object({
  isSaved: z.boolean()
});

const contactPermissionSchema = z.object({
  allowJournalistContact: z.boolean()
});

export const submissionRouter = Router();

submissionRouter.use(requireAuth);

submissionRouter.post(
  '/',
  validateRequest({ body: createSubmissionSchema }),
  asyncHandler(createSubmissionHandler)
);

submissionRouter.get(
  '/my',
  validateRequest({ query: listMyQuerySchema }),
  asyncHandler(listMySubmissionsHandler)
);

submissionRouter.get(
  '/:id',
  validateRequest({ params: idParamsSchema }),
  asyncHandler(getSubmissionByIdHandler)
);

submissionRouter.put(
  '/:id/status',
  validateRequest({ params: idParamsSchema, body: updateStatusSchema }),
  asyncHandler(updateSubmissionStatusHandler)
);

submissionRouter.patch(
  '/:id/save',
  validateRequest({ params: idParamsSchema, body: saveLeadSchema }),
  asyncHandler(toggleSaveLeadHandler)
);

submissionRouter.patch(
  '/:id/contact-permission',
  validateRequest({ params: idParamsSchema, body: contactPermissionSchema }),
  asyncHandler(updateContactPermissionHandler)
);
