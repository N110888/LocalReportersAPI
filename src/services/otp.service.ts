import type { AppEnv } from '../config/env';
import { AppError, BadRequestError, UnauthorizedError } from '../utils/errors';
import { logger } from '../utils/logger';
import { maskMobile } from '../utils/sanitize';

export interface OtpSendInput {
  countryCode: string;
  mobileNumber: string;
  otp: string;
}

export interface OtpVerifyInput {
  countryCode: string;
  mobileNumber: string;
  otp: string;
}

export interface OtpProvider {
  sendOtp(input: OtpSendInput): Promise<void>;
  verifyOtp(input: OtpVerifyInput): Promise<void>;
}

interface Msg91Response {
  type?: string;
  message?: string;
  request_id?: string;
}

const REQUEST_TIMEOUT_MS = 8000;

async function postJsonWithTimeout(url: string, body?: unknown): Promise<Msg91Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });

    const data = (await response.json()) as Msg91Response;
    if (response.ok === false && data.type !== 'error') {
      logger.warn({ status: response.status, data }, 'MSG91 returned non-OK HTTP status');
      throw new AppError(
        data.message || `OTP provider returned HTTP ${response.status}`,
        502,
        'OTP_SEND_FAILED'
      );
    }
    return data;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AppError('OTP provider request timed out', 504, 'OTP_PROVIDER_TIMEOUT');
    }
    logger.warn({ err }, 'Failed to parse or reach MSG91 endpoint');
    throw new AppError('Unable to reach OTP provider', 502, 'OTP_PROVIDER_UNAVAILABLE');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * MSG91 OTP adapter matching the MeeBuddy OPT_SENDER_AUTH_KEY environment contract.
 */
export class Msg91OtpProvider implements OtpProvider {
  private readonly authKey: string;
  private readonly templateId: string;
  private readonly senderId: string;

  constructor(env: AppEnv) {
    if (!env.OPT_SENDER_AUTH_KEY.trim()) {
      throw new AppError(
        'OPT_SENDER_AUTH_KEY is not configured',
        500,
        'OTP_CONFIG_MISSING'
      );
    }
    this.authKey = env.OPT_SENDER_AUTH_KEY;
    this.templateId = env.MSG91_TEMPLATE_ID.trim();
    this.senderId = env.MSG91_SENDER_ID.trim() || 'LCLRPT';
  }

  async sendOtp({ countryCode, mobileNumber, otp }: OtpSendInput): Promise<void> {
    let data: Msg91Response;
    let endpoint: 'v5/otp' | 'sendotp.php';

    if (this.templateId) {
      endpoint = 'v5/otp';
      const params = new URLSearchParams({
        template_id: this.templateId,
        authkey: this.authKey,
        mobile: `${countryCode}${mobileNumber}`
      });
      const url = `https://api.msg91.com/api/v5/otp?${params.toString()}`;
      data = await postJsonWithTimeout(url, { OTP: otp });
    } else {
      endpoint = 'sendotp.php';
      logger.warn(
        { mobile: maskMobile(mobileNumber), senderId: this.senderId },
        'MSG91_TEMPLATE_ID is empty; falling back to sendotp.php which Indian carriers may drop without DLT registration'
      );
      const params = new URLSearchParams({
        authkey: this.authKey,
        mobile: `${countryCode}${mobileNumber}`,
        message: `Your LocalReporters verification OTP is ${otp}`,
        sender: this.senderId,
        otp
      });
      const url = `https://api.msg91.com/api/sendotp.php?${params.toString()}`;
      data = await postJsonWithTimeout(url);
    }

    if (data.type === 'error') {
      logger.warn(
        { mobile: maskMobile(mobileNumber), endpoint, providerMessage: data.message },
        'MSG91 sendOtp returned error'
      );
      throw new AppError(
        data.message || 'Failed to send OTP',
        502,
        'OTP_SEND_FAILED'
      );
    }

    logger.info(
      {
        mobile: maskMobile(mobileNumber),
        endpoint,
        requestId: data.request_id || data.message || null
      },
      'MSG91 sendOtp accepted'
    );
  }

  async verifyOtp({ countryCode, mobileNumber, otp }: OtpVerifyInput): Promise<void> {
    const params = new URLSearchParams({
      authkey: this.authKey,
      mobile: `${countryCode}${mobileNumber}`,
      otp
    });
    const url = `https://api.msg91.com/api/verifyRequestOTP.php?${params.toString()}`;
    const data = await postJsonWithTimeout(url);

    if (data.type === 'error') {
      const msg = data.message || 'OTP verification failed';
      if (msg === 'otp_not_verified') {
        throw new UnauthorizedError('Incorrect OTP', 'OTP_INCORRECT');
      }
      if (msg === 'max_limit_reached_for_this_otp_verification') {
        throw new BadRequestError(
          'Too many incorrect OTP attempts. Please request a new OTP.',
          'OTP_MAX_ATTEMPTS'
        );
      }
      if (msg === 'already_verified') {
        throw new BadRequestError('OTP has already been used', 'OTP_ALREADY_USED');
      }
      throw new UnauthorizedError(msg, 'OTP_VERIFY_FAILED');
    }
  }
}

const devMockOtpStore = new Map<string, string>();

/**
 * Local-only mock OTP provider for development/automated testing.
 * Strictly blocked in production.
 */
export class MockOtpProvider implements OtpProvider {
  constructor(nodeEnv: AppEnv['NODE_ENV']) {
    if (nodeEnv === 'production') {
      throw new Error('MockOtpProvider cannot be instantiated in production');
    }
  }

  async sendOtp({ countryCode, mobileNumber, otp }: OtpSendInput): Promise<void> {
    devMockOtpStore.set(`${countryCode}${mobileNumber}`, otp);
    if (process.env.NODE_ENV === 'development') {
      logger.info({ mobile: maskMobile(mobileNumber), otp }, 'Mock OTP generated for local development');
    } else {
      logger.debug({ mobile: maskMobile(mobileNumber) }, 'Mock OTP recorded for dev/test');
    }
  }

  async verifyOtp({ countryCode, mobileNumber, otp }: OtpVerifyInput): Promise<void> {
    const key = `${countryCode}${mobileNumber}`;
    const expected = devMockOtpStore.get(key);
    if (!expected || expected !== otp) {
      throw new UnauthorizedError('Incorrect OTP', 'OTP_INCORRECT');
    }
    devMockOtpStore.delete(key);
  }
}

let customProviderForTests: OtpProvider | null = null;

export function setOtpProviderForTests(provider: OtpProvider | null): void {
  customProviderForTests = provider;
}

export function getOtpProvider(env: AppEnv): OtpProvider {
  if (customProviderForTests) {
    return customProviderForTests;
  }
  if (env.OTP_PROVIDER_MODE === 'mock') {
    return new MockOtpProvider(env.NODE_ENV);
  }
  return new Msg91OtpProvider(env);
}
