import type { Request, Response } from 'express';
import * as authService from '../services/auth.service';
import { UnauthorizedError } from '../utils/errors';

function extractRequestMeta(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent: req.get('user-agent')?.slice(0, 300)
  };
}

export async function sendOtpHandler(req: Request, res: Response): Promise<void> {
  const { mobileNumber, countryCode } = req.body as {
    mobileNumber: string;
    countryCode?: string;
  };
  const result = await authService.sendOtp(mobileNumber, countryCode);
  res.status(200).json({
    success: true,
    data: result
  });
}

export async function verifyOtpHandler(req: Request, res: Response): Promise<void> {
  const body = req.body as {
    mobileNumber: string;
    otp: string;
    countryCode?: string;
    role?: 'citizen' | 'journalist';
    fullName?: string;
  };
  const result = await authService.verifyOtp(body, extractRequestMeta(req));
  res.status(200).json({
    success: true,
    data: result
  });
}

export async function refreshHandler(req: Request, res: Response): Promise<void> {
  const { refreshToken } = req.body as { refreshToken: string };
  const result = await authService.refreshSession(refreshToken, extractRequestMeta(req));
  res.status(200).json({
    success: true,
    data: result
  });
}

export async function logoutHandler(req: Request, res: Response): Promise<void> {
  const { refreshToken } = req.body as { refreshToken: string };
  await authService.logoutSession(refreshToken);
  res.status(200).json({
    success: true,
    data: { message: 'Logged out successfully' }
  });
}

export async function meHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) {
    throw new UnauthorizedError();
  }
  const user = await authService.getCurrentUser(req.auth.userId);
  res.status(200).json({
    success: true,
    data: { user }
  });
}

export async function updatePreferencesHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) {
    throw new UnauthorizedError();
  }
  const user = await authService.updateCurrentUserPreferences(
    req.auth.userId,
    req.body,
    extractRequestMeta(req)
  );
  res.status(200).json({
    success: true,
    data: { user }
  });
}
