import { Router } from 'express';
import type { AppEnv } from '../config/env';
import { adminRouter } from './admin.routes';
import { aiRouter } from './ai.routes';
import { buildAuthRouter } from './auth.routes';
import { healthRouter } from './health.routes';
import { journalistRouter } from './journalist.routes';
import { locationRouter } from './location.routes';
import { messageRouter } from './message.routes';
import { blockRouter, reportRouter } from './moderation.routes';
import { notificationRouter } from './notification.routes';
import { orgAdminRouter } from './orgAdmin.routes';
import { referenceRouter } from './reference.routes';
import { submissionRouter } from './submission.routes';
import { uploadRouter } from './upload.routes';

export function buildApiRouter(env: AppEnv): Router {
  const router = Router();

  router.use(healthRouter);
  router.use('/auth', buildAuthRouter(env));
  router.use('/locations', locationRouter);
  router.use(referenceRouter);
  router.use('/journalists', journalistRouter);
  router.use('/uploads', uploadRouter);
  router.use('/submissions', submissionRouter);
  router.use('/notifications', notificationRouter);
  router.use('/messages', messageRouter);
  router.use('/reports', reportRouter);
  router.use('/blocks', blockRouter);
  router.use('/org-admin', orgAdminRouter);
  router.use('/ai', aiRouter);
  router.use('/admin', adminRouter);

  return router;
}
