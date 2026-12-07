import express, { type Express } from 'express';
import type { AppEnv } from './config/env';
import { globalErrorHandler, notFoundHandler } from './middlewares/errorHandler';
import { buildGlobalRateLimiter } from './middlewares/rateLimiters';
import { buildRequestLogger } from './middlewares/requestLogger';
import {
  buildCorsMiddleware,
  buildHelmetMiddleware,
  buildHppMiddleware,
  sanitizeInputsMiddleware
} from './middlewares/security';
import { buildApiRouter } from './routes';

export function createApp(env: AppEnv): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(buildHelmetMiddleware());
  app.use(buildCorsMiddleware(env));
  app.use(buildRequestLogger());
  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(buildHppMiddleware());
  app.use(sanitizeInputsMiddleware);
  app.use(buildGlobalRateLimiter(env));

  app.use('/api', buildApiRouter(env));

  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}
