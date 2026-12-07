import { Router } from 'express';
import { z } from 'zod';
import {
  listNotificationsHandler,
  markAllReadHandler,
  markNotificationReadHandler,
  registerDeviceTokenHandler,
  unregisterDeviceTokenHandler
} from '../controllers/notification.controller';
import { requireAuth } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validate';
import { asyncHandler } from '../utils/asyncHandler';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');
const queryBoolean = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional();

const listQuerySchema = z.object({
  unreadOnly: queryBoolean,
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25)
});

const idParamsSchema = z.object({
  id: objectIdString
});

const deviceTokenSchema = z.object({
  token: z.string().trim().min(16).max(512),
  platform: z.enum(['android', 'ios', 'web'])
});

const unregisterTokenSchema = z.object({
  token: z.string().trim().min(16).max(512)
});

export const notificationRouter = Router();

notificationRouter.use(requireAuth);

notificationRouter.get(
  '/',
  validateRequest({ query: listQuerySchema }),
  asyncHandler(listNotificationsHandler)
);

notificationRouter.post('/read-all', asyncHandler(markAllReadHandler));

notificationRouter.patch(
  '/:id/read',
  validateRequest({ params: idParamsSchema }),
  asyncHandler(markNotificationReadHandler)
);

notificationRouter.post(
  '/device-token',
  validateRequest({ body: deviceTokenSchema }),
  asyncHandler(registerDeviceTokenHandler)
);

notificationRouter.delete(
  '/device-token',
  validateRequest({ body: unregisterTokenSchema }),
  asyncHandler(unregisterDeviceTokenHandler)
);
