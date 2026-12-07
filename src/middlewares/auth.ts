import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { getEnv } from '../config/env';
import type { UserRole } from '../constants/roles';
import { User } from '../models';
import { ForbiddenError, UnauthorizedError } from '../utils/errors';

export interface AuthContext {
  userId: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  type: 'access';
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing or invalid Authorization header');
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      throw new UnauthorizedError('Missing bearer token');
    }

    const env = getEnv();
    let payload: AccessTokenPayload;
    try {
      payload = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
    } catch {
      throw new UnauthorizedError('Invalid or expired access token', 'TOKEN_INVALID');
    }

    if (payload.type !== 'access' || !payload.sub) {
      throw new UnauthorizedError('Invalid token type', 'TOKEN_INVALID');
    }

    const user = await User.findById(payload.sub)
      .select('_id role accountStatus')
      .lean();
    if (!user) {
      throw new UnauthorizedError('User account not found', 'USER_NOT_FOUND');
    }
    if (user.accountStatus !== 'active') {
      throw new ForbiddenError(
        `Account is ${user.accountStatus}. Contact support.`,
        'ACCOUNT_INACTIVE'
      );
    }

    req.auth = {
      userId: String(user._id),
      role: user.role
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }
    if (!allowedRoles.includes(req.auth.role)) {
      next(new ForbiddenError('Insufficient permissions for this action'));
      return;
    }
    next();
  };
}
