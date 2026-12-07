import cors from 'cors';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import hpp from 'hpp';
import type { AppEnv } from '../config/env';
import { ForbiddenError } from '../utils/errors';
import { sanitizeMongoPayload } from '../utils/sanitize';

export function buildCorsMiddleware(env: AppEnv) {
  const allowed = new Set(env.corsOriginsList);

  return cors({
    origin(origin, callback) {
      // Allow requests without an Origin header (React Native mobile app, SSR, curl)
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowed.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new ForbiddenError('Origin not allowed by CORS policy', 'CORS_FORBIDDEN'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    maxAge: 600
  });
}

export function buildHelmetMiddleware() {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"]
      }
    },
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' }
  });
}

export function buildHppMiddleware() {
  return hpp();
}

export function sanitizeInputsMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (req.body && typeof req.body === 'object') {
    sanitizeMongoPayload(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    sanitizeMongoPayload(req.query);
  }
  if (req.params && typeof req.params === 'object') {
    sanitizeMongoPayload(req.params);
  }
  next();
}
