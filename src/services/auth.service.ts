import jwt, { type SignOptions } from 'jsonwebtoken';
import { getEnv } from '../config/env';
import type { SelfSelectableRole } from '../constants/roles';
import { OtpAttempt, RefreshToken, User, type IUser } from '../models';
import { generateNumericOtp, generateOpaqueToken, sha256 } from '../utils/crypto';
import {
  BadRequestError,
  ForbiddenError,
  TooManyRequestsError,
  UnauthorizedError
} from '../utils/errors';
import { maskMobile, normalizeIndianMobile } from '../utils/sanitize';
import { recordAuditLog } from './audit.service';
import { resolveActiveLocationById } from './location.service';
import { getOtpProvider } from './otp.service';

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

function issueAccessToken(user: IUser): string {
  const env = getEnv();
  const options: SignOptions = {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn']
  };
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      type: 'access'
    },
    env.JWT_ACCESS_SECRET,
    options
  );
}

async function issueRefreshToken(user: IUser, meta: RequestMeta): Promise<string> {
  const env = getEnv();
  const rawToken = generateOpaqueToken(48);
  const tokenHash = sha256(rawToken);
  const expiresAt = new Date(
    Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000
  );

  await RefreshToken.create({
    userId: user._id,
    tokenHash,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    expiresAt
  });

  return rawToken;
}

async function serializeUser(user: IUser) {
  let defaultLocation: {
    id: string;
    code: string;
    name: string;
    type: string;
    stateId: string | null;
    districtId: string | null;
    constituencyId: string | null;
    mandalId: string | null;
  } | null = null;

  if (user.defaultLocationId) {
    const loc = await resolveActiveLocationById(String(user.defaultLocationId));
    if (loc) {
      defaultLocation = {
        id: String(loc._id),
        code: loc.code,
        name: loc.name,
        type: loc.type,
        stateId: loc.stateId ? String(loc.stateId) : null,
        districtId: loc.districtId ? String(loc.districtId) : null,
        constituencyId: loc.constituencyId ? String(loc.constituencyId) : null,
        mandalId: loc.mandalId ? String(loc.mandalId) : null
      };
    }
  }

  return {
    id: String(user._id),
    mobileNumber: maskMobile(user.mobileNumber),
    countryCode: user.countryCode,
    email: user.email ?? null,
    fullName: user.fullName ?? null,
    role: user.role,
    accountStatus: user.accountStatus,
    mobileVerified: user.mobileVerified,
    organizationId: user.organizationId ? String(user.organizationId) : null,
    defaultLocationId: user.defaultLocationId ? String(user.defaultLocationId) : null,
    defaultLocation,
    privacyPreferences: {
      allowContactByDefault: user.privacyPreferences?.allowContactByDefault ?? false,
      showApproximateAreaOnly: user.privacyPreferences?.showApproximateAreaOnly ?? true
    },
    lastLoginAt: user.lastLoginAt ?? null
  };
}

export async function sendOtp(rawMobile: string, countryCode?: string) {
  const env = getEnv();
  const mobileNumber = normalizeIndianMobile(rawMobile);
  if (!mobileNumber) {
    throw new BadRequestError(
      'Enter a valid 10-digit Indian mobile number',
      'INVALID_MOBILE_NUMBER'
    );
  }

  const effectiveCountryCode = countryCode || env.OTP_COUNTRY_CODE;
  const existingUser = await User.findOne({ mobileNumber })
    .select('_id accountStatus')
    .lean();
  if (existingUser && existingUser.accountStatus !== 'active') {
    throw new ForbiddenError(
      `Account is ${existingUser.accountStatus}. Contact support.`,
      'ACCOUNT_INACTIVE'
    );
  }

  const now = new Date();
  const windowMs = env.OTP_SEND_WINDOW_MINUTES * 60 * 1000;
  const cooldownMs = env.OTP_RESEND_COOLDOWN_SECONDS * 1000;

  let attempt = await OtpAttempt.findOne({ mobileNumber });
  if (attempt) {
    if (attempt.lockedUntil && attempt.lockedUntil.getTime() > now.getTime()) {
      const retryAfterSeconds = Math.ceil(
        (attempt.lockedUntil.getTime() - now.getTime()) / 1000
      );
      throw new TooManyRequestsError(
        'Too many failed attempts. Please wait before requesting another OTP.',
        'OTP_LOCKED',
        { retryAfterSeconds }
      );
    }

    const elapsedSinceLastSend = now.getTime() - attempt.lastSentAt.getTime();
    if (elapsedSinceLastSend < cooldownMs) {
      const retryAfterSeconds = Math.ceil((cooldownMs - elapsedSinceLastSend) / 1000);
      throw new TooManyRequestsError(
        `Please wait ${retryAfterSeconds}s before requesting another OTP.`,
        'OTP_COOLDOWN',
        { retryAfterSeconds }
      );
    }

    const windowExpired = now.getTime() - attempt.windowStartedAt.getTime() >= windowMs;
    if (!windowExpired && attempt.sendCount >= env.OTP_MAX_SEND_PER_WINDOW) {
      throw new TooManyRequestsError(
        'Maximum OTP send limit reached. Please try again later.',
        'OTP_WINDOW_LIMIT'
      );
    }
  }

  const otp = generateNumericOtp(6);
  const provider = getOtpProvider(env);
  await provider.sendOtp({
    countryCode: effectiveCountryCode,
    mobileNumber,
    otp
  });

  const expiresAt = new Date(now.getTime() + Math.max(windowMs, env.OTP_LOCKOUT_MINUTES * 60 * 1000) + 60_000);
  if (!attempt) {
    await OtpAttempt.create({
      mobileNumber,
      countryCode: effectiveCountryCode,
      sendCount: 1,
      windowStartedAt: now,
      lastSentAt: now,
      failedVerifyCount: 0,
      expiresAt
    });
  } else {
    const windowExpired = now.getTime() - attempt.windowStartedAt.getTime() >= windowMs;
    attempt.sendCount = windowExpired ? 1 : attempt.sendCount + 1;
    attempt.windowStartedAt = windowExpired ? now : attempt.windowStartedAt;
    attempt.lastSentAt = now;
    attempt.expiresAt = expiresAt;
    await attempt.save();
  }

  return {
    message: 'OTP sent successfully',
    mobileNumber: maskMobile(mobileNumber),
    resendCooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS
  };
}

export async function verifyOtp(
  input: {
    mobileNumber: string;
    otp: string;
    countryCode?: string;
    role?: SelfSelectableRole;
    fullName?: string;
  },
  meta: RequestMeta
) {
  const env = getEnv();
  const mobileNumber = normalizeIndianMobile(input.mobileNumber);
  if (!mobileNumber) {
    throw new BadRequestError(
      'Enter a valid 10-digit Indian mobile number',
      'INVALID_MOBILE_NUMBER'
    );
  }

  const effectiveCountryCode = input.countryCode || env.OTP_COUNTRY_CODE;
  const now = new Date();
  const attempt = await OtpAttempt.findOne({ mobileNumber });

  if (attempt?.lockedUntil && attempt.lockedUntil.getTime() > now.getTime()) {
    const retryAfterSeconds = Math.ceil(
      (attempt.lockedUntil.getTime() - now.getTime()) / 1000
    );
    throw new TooManyRequestsError(
      'Account temporarily locked due to repeated failed OTP attempts.',
      'OTP_LOCKED',
      { retryAfterSeconds }
    );
  }

  const provider = getOtpProvider(env);
  try {
    await provider.verifyOtp({
      countryCode: effectiveCountryCode,
      mobileNumber,
      otp: input.otp
    });
  } catch (err) {
    if (attempt) {
      attempt.failedVerifyCount += 1;
      if (attempt.failedVerifyCount >= env.OTP_MAX_VERIFY_ATTEMPTS) {
        attempt.lockedUntil = new Date(
          now.getTime() + env.OTP_LOCKOUT_MINUTES * 60 * 1000
        );
      }
      await attempt.save();
    }
    throw err;
  }

  await OtpAttempt.deleteOne({ mobileNumber });

  let user = await User.findOne({ mobileNumber });
  let isNewUser = false;

  if (!user) {
    isNewUser = true;
    user = await User.create({
      mobileNumber,
      countryCode: effectiveCountryCode,
      fullName: input.fullName?.trim() || undefined,
      role: input.role ?? 'citizen',
      accountStatus: 'active',
      mobileVerified: true,
      lastLoginAt: now
    });
  } else {
    if (user.accountStatus !== 'active') {
      throw new ForbiddenError(
        `Account is ${user.accountStatus}. Contact support.`,
        'ACCOUNT_INACTIVE'
      );
    }
    user.mobileVerified = true;
    user.lastLoginAt = now;
    if (input.fullName && !user.fullName) {
      user.fullName = input.fullName.trim();
    }
    await user.save();
  }

  const accessToken = issueAccessToken(user);
  const refreshToken = await issueRefreshToken(user, meta);

  await recordAuditLog({
    actorId: String(user._id),
    actorRole: user.role,
    action: isNewUser ? 'AUTH_REGISTER_OTP' : 'AUTH_LOGIN_OTP',
    targetType: 'User',
    targetId: String(user._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent
  });

  return {
    isNewUser,
    accessToken,
    refreshToken,
    user: await serializeUser(user)
  };
}

export async function refreshSession(rawRefreshToken: string, meta: RequestMeta) {
  const tokenHash = sha256(rawRefreshToken);
  const existing = await RefreshToken.findOne({ tokenHash });

  if (!existing) {
    throw new UnauthorizedError('Invalid refresh token', 'REFRESH_TOKEN_INVALID');
  }

  // Token reuse detection: revoke all sessions if a rotated token is replayed
  if (existing.revokedAt) {
    await RefreshToken.updateMany(
      { userId: existing.userId, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } }
    );
    throw new UnauthorizedError(
      'Refresh token has been revoked. Please log in again.',
      'REFRESH_TOKEN_REUSED'
    );
  }

  if (existing.expiresAt.getTime() <= Date.now()) {
    throw new UnauthorizedError('Refresh token expired', 'REFRESH_TOKEN_EXPIRED');
  }

  const user = await User.findById(existing.userId);
  if (!user) {
    throw new UnauthorizedError('User account not found', 'USER_NOT_FOUND');
  }
  if (user.accountStatus !== 'active') {
    throw new ForbiddenError(
      `Account is ${user.accountStatus}. Contact support.`,
      'ACCOUNT_INACTIVE'
    );
  }

  const newRefreshToken = await issueRefreshToken(user, meta);
  existing.revokedAt = new Date();
  existing.replacedByTokenHash = sha256(newRefreshToken);
  await existing.save();

  const accessToken = issueAccessToken(user);

  return {
    accessToken,
    refreshToken: newRefreshToken,
    user: await serializeUser(user)
  };
}

export async function logoutSession(rawRefreshToken: string): Promise<void> {
  const tokenHash = sha256(rawRefreshToken);
  await RefreshToken.updateOne(
    { tokenHash, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } }
  );
}

export async function getCurrentUser(userId: string) {
  const user = await User.findById(userId);
  if (!user) {
    throw new UnauthorizedError('User not found', 'USER_NOT_FOUND');
  }
  return serializeUser(user);
}

export async function updateCurrentUserPreferences(
  userId: string,
  input: {
    fullName?: string;
    email?: string;
    defaultLocationId?: string | null;
    privacyPreferences?: {
      allowContactByDefault?: boolean;
      showApproximateAreaOnly?: boolean;
    };
  },
  meta: RequestMeta
) {
  const user = await User.findById(userId);
  if (!user) {
    throw new UnauthorizedError('User not found', 'USER_NOT_FOUND');
  }

  if (input.fullName !== undefined) {
    user.fullName = input.fullName.trim() || undefined;
  }
  if (input.email !== undefined) {
    user.email = input.email.trim().toLowerCase() || undefined;
  }
  if (input.defaultLocationId !== undefined) {
    if (input.defaultLocationId === null) {
      user.defaultLocationId = undefined;
    } else {
      const loc = await resolveActiveLocationById(input.defaultLocationId);
      if (!loc) {
        throw new BadRequestError(
          'Selected default location is invalid or inactive',
          'INVALID_LOCATION'
        );
      }
      user.defaultLocationId = loc._id;
    }
  }
  if (input.privacyPreferences) {
    user.privacyPreferences = {
      allowContactByDefault:
        input.privacyPreferences.allowContactByDefault ??
        user.privacyPreferences?.allowContactByDefault ??
        false,
      showApproximateAreaOnly:
        input.privacyPreferences.showApproximateAreaOnly ??
        user.privacyPreferences?.showApproximateAreaOnly ??
        true
    };
  }

  await user.save();

  await recordAuditLog({
    actorId: String(user._id),
    actorRole: user.role,
    action: 'USER_PREFERENCES_UPDATED',
    targetType: 'User',
    targetId: String(user._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent
  });

  return serializeUser(user);
}
