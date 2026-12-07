import { Router } from 'express';
import { z } from 'zod';
import type { AppEnv } from '../config/env';
import { SELF_SELECTABLE_ROLES } from '../constants/roles';
import {
  logoutHandler,
  meHandler,
  refreshHandler,
  sendOtpHandler,
  updatePreferencesHandler,
  verifyOtpHandler
} from '../controllers/auth.controller';
import { requireAuth } from '../middlewares/auth';
import {
  buildOtpSendRateLimiter,
  buildOtpVerifyRateLimiter
} from '../middlewares/rateLimiters';
import { validateRequest } from '../middlewares/validate';
import { asyncHandler } from '../utils/asyncHandler';

const sendOtpSchema = z.object({
  mobileNumber: z.string().trim().min(10).max(16),
  countryCode: z.string().trim().regex(/^\d{1,4}$/).optional()
});

const verifyOtpSchema = z.object({
  mobileNumber: z.string().trim().min(10).max(16),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
  countryCode: z.string().trim().regex(/^\d{1,4}$/).optional(),
  role: z.enum(SELF_SELECTABLE_ROLES).optional(),
  fullName: z.string().trim().min(2).max(120).optional()
});

const refreshTokenSchema = z.object({
  refreshToken: z.string().trim().min(20).max(512)
});

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid location ID');

const updatePreferencesSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().email().max(150).optional(),
    defaultLocationId: objectIdString.nullable().optional(),
    privacyPreferences: z
      .object({
        allowContactByDefault: z.boolean().optional(),
        showApproximateAreaOnly: z.boolean().optional()
      })
      .optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one preference field is required'
  });

export function buildAuthRouter(env: AppEnv): Router {
  const router = Router();
  const sendOtpLimiter = buildOtpSendRateLimiter(env);
  const verifyOtpLimiter = buildOtpVerifyRateLimiter(env);

  router.post(
    '/send-otp',
    sendOtpLimiter,
    validateRequest({ body: sendOtpSchema }),
    asyncHandler(sendOtpHandler)
  );

  router.post(
    '/verify-otp',
    verifyOtpLimiter,
    validateRequest({ body: verifyOtpSchema }),
    asyncHandler(verifyOtpHandler)
  );

  router.post(
    '/refresh',
    validateRequest({ body: refreshTokenSchema }),
    asyncHandler(refreshHandler)
  );

  router.post(
    '/logout',
    validateRequest({ body: refreshTokenSchema }),
    asyncHandler(logoutHandler)
  );

  router.get('/me', requireAuth, asyncHandler(meHandler));

  router.put(
    '/me/preferences',
    requireAuth,
    validateRequest({ body: updatePreferencesSchema }),
    asyncHandler(updatePreferencesHandler)
  );

  return router;
}
