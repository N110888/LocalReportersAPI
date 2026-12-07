import rateLimit from 'express-rate-limit';
import type { AppEnv } from '../config/env';

function rateLimitResponse(message: string, code: string) {
  return {
    success: false,
    error: {
      code,
      message
    }
  };
}

export function buildGlobalRateLimiter(env: AppEnv) {
  return rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
    max: env.RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path === '/api/health',
    message: rateLimitResponse(
      'Too many requests from this IP. Please try again later.',
      'RATE_LIMIT_EXCEEDED'
    )
  });
}

export function buildOtpSendRateLimiter(env: AppEnv) {
  return rateLimit({
    windowMs: env.OTP_SEND_WINDOW_MINUTES * 60 * 1000,
    max: env.NODE_ENV === 'test' ? 100 : Math.max(env.OTP_MAX_SEND_PER_WINDOW * 2, 10),
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitResponse(
      'Too many OTP requests from this IP. Please wait before trying again.',
      'OTP_IP_RATE_LIMIT'
    )
  });
}

export function buildOtpVerifyRateLimiter(env: AppEnv) {
  return rateLimit({
    windowMs: env.OTP_LOCKOUT_MINUTES * 60 * 1000,
    max: env.NODE_ENV === 'test' ? 100 : 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitResponse(
      'Too many OTP verification attempts. Please try again later.',
      'OTP_VERIFY_RATE_LIMIT'
    )
  });
}
