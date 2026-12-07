import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';
import { BadRequestError } from '../utils/errors';

interface ValidationSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export function validateRequest(schemas: ValidationSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (schemas.params) {
      const parsed = schemas.params.safeParse(req.params);
      if (!parsed.success) {
        next(
          new BadRequestError('Invalid URL parameters', 'VALIDATION_ERROR', parsed.error.issues)
        );
        return;
      }
      req.params = parsed.data;
    }

    if (schemas.query) {
      const parsed = schemas.query.safeParse(req.query);
      if (!parsed.success) {
        next(
          new BadRequestError('Invalid query parameters', 'VALIDATION_ERROR', parsed.error.issues)
        );
        return;
      }
      req.query = parsed.data;
    }

    if (schemas.body) {
      const parsed = schemas.body.safeParse(req.body);
      if (!parsed.success) {
        next(
          new BadRequestError('Invalid request body', 'VALIDATION_ERROR', parsed.error.issues)
        );
        return;
      }
      req.body = parsed.data;
    }

    next();
  };
}
