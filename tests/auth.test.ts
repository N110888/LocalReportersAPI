import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import type { AppEnv } from '../src/config/env';
import { AuditLog, Location, OtpAttempt, User } from '../src/models';
import { seedLocations } from '../src/seeds/seedLocations';
import { Msg91OtpProvider, setOtpProviderForTests, type OtpProvider } from '../src/services/otp.service';
import { clearTestDatabase, setupTestEnvironment, teardownTestEnvironment } from './setup';

describe('OTP Auth (MSG91 OPT_SENDER_AUTH_KEY) & Session Security', () => {
  let env: AppEnv;
  const capturedOtps = new Map<string, string>();

  const spyProvider: OtpProvider = {
    async sendOtp({ countryCode, mobileNumber, otp }) {
      capturedOtps.set(`${countryCode}${mobileNumber}`, otp);
    },
    async verifyOtp({ countryCode, mobileNumber, otp }) {
      const expected = capturedOtps.get(`${countryCode}${mobileNumber}`);
      if (!expected || expected !== otp) {
        const { UnauthorizedError } = await import('../src/utils/errors');
        throw new UnauthorizedError('Incorrect OTP', 'OTP_INCORRECT');
      }
      capturedOtps.delete(`${countryCode}${mobileNumber}`);
    }
  };

  beforeAll(async () => {
    env = await setupTestEnvironment();
  });

  afterEach(async () => {
    setOtpProviderForTests(null);
    capturedOtps.clear();
    vi.restoreAllMocks();
    await clearTestDatabase();
  });

  afterAll(async () => {
    await teardownTestEnvironment();
  });

  it('calls MSG91 endpoints with OPT_SENDER_AUTH_KEY and template_id', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({ type: 'success', request_id: 'req-123' })
    });
    vi.stubGlobal('fetch', fetchMock);

    const provider = new Msg91OtpProvider(env);
    await provider.sendOtp({ countryCode: '91', mobileNumber: '9876543210', otp: '482910' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [sendUrl, sendOptions] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(sendUrl).toContain('https://api.msg91.com/api/v5/otp');
    expect(sendUrl).toContain(`authkey=${env.OPT_SENDER_AUTH_KEY}`);
    expect(sendUrl).toContain(`template_id=${env.MSG91_TEMPLATE_ID}`);
    expect(sendUrl).toContain('mobile=919876543210');
    expect(sendOptions.body).toBe(JSON.stringify({ OTP: '482910' }));

    await provider.verifyOtp({ countryCode: '91', mobileNumber: '9876543210', otp: '482910' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [verifyUrl] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(verifyUrl).toContain('https://api.msg91.com/api/verifyRequestOTP.php');
    expect(verifyUrl).toContain(`authkey=${env.OPT_SENDER_AUTH_KEY}`);
    expect(verifyUrl).toContain('otp=482910');
  });

  it('falls back to MSG91 sendotp.php when only OPT_SENDER_AUTH_KEY is configured without MSG91_TEMPLATE_ID', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({ type: 'success', message: '34627364' })
    });
    vi.stubGlobal('fetch', fetchMock);

    const legacyEnv = { ...env, MSG91_TEMPLATE_ID: '' };
    const provider = new Msg91OtpProvider(legacyEnv);
    await provider.sendOtp({ countryCode: '91', mobileNumber: '9876543210', otp: '482910' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [sendUrl, sendOptions] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(sendUrl).toContain('https://api.msg91.com/api/sendotp.php');
    expect(sendUrl).toContain(`authkey=${legacyEnv.OPT_SENDER_AUTH_KEY}`);
    expect(sendUrl).toContain('sender=LCLRPT');
    expect(sendUrl).toContain('mobile=919876543210');
    expect(sendUrl).toContain('otp=482910');
    expect(sendOptions.body).toBeUndefined();
  });

  it('registers a user via OTP, enforces cooldown, rotates refresh tokens, and detects token reuse', async () => {
    setOtpProviderForTests(spyProvider);
    const app = createApp(env);

    const sendRes = await request(app)
      .post('/api/auth/send-otp')
      .send({ mobileNumber: '+91 9876543210' });
    expect(sendRes.status).toBe(200);
    expect(sendRes.body.data.mobileNumber).toBe('98******10');

    // Immediate resend blocked by cooldown
    const cooldownRes = await request(app)
      .post('/api/auth/send-otp')
      .send({ mobileNumber: '9876543210' });
    expect(cooldownRes.status).toBe(429);
    expect(cooldownRes.body.error.code).toBe('OTP_COOLDOWN');

    // Prevent role escalation to admin on self-registration
    const adminEscRes = await request(app)
      .post('/api/auth/verify-otp')
      .send({
        mobileNumber: '9876543210',
        otp: capturedOtps.get('919876543210'),
        role: 'admin'
      });
    expect(adminEscRes.status).toBe(400);

    const otp = capturedOtps.get('919876543210');
    expect(otp).toMatch(/^\d{6}$/);

    const verifyRes = await request(app)
      .post('/api/auth/verify-otp')
      .send({
        mobileNumber: '9876543210',
        otp,
        role: 'journalist',
        fullName: 'Ramesh Rao'
      });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.isNewUser).toBe(true);
    expect(verifyRes.body.data.user.role).toBe('journalist');
    expect(verifyRes.body.data.user.mobileNumber).toBe('98******10');
    expect(verifyRes.body.data.accessToken).toBeTruthy();
    expect(verifyRes.body.data.refreshToken).toBeTruthy();

    const auditCount = await AuditLog.countDocuments({ action: 'AUTH_REGISTER_OTP' });
    expect(auditCount).toBe(1);

    // Access protected /me
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${verifyRes.body.data.accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.fullName).toBe('Ramesh Rao');

    // Rotate refresh token
    const firstRefresh = verifyRes.body.data.refreshToken;
    const refreshRes = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: firstRefresh });
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.refreshToken).not.toBe(firstRefresh);

    // Replaying old refresh token revokes the entire session family
    const replayRes = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: firstRefresh });
    expect(replayRes.status).toBe(401);
    expect(replayRes.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    const secondRefreshAfterReuse = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: refreshRes.body.data.refreshToken });
    expect(secondRefreshAfterReuse.status).toBe(401);
  });

  it('locks OTP verification after repeated failed attempts and blocks suspended accounts', async () => {
    setOtpProviderForTests(spyProvider);
    const app = createApp(env);

    await request(app).post('/api/auth/send-otp').send({ mobileNumber: '9123456789' });

    for (let i = 0; i < env.OTP_MAX_VERIFY_ATTEMPTS; i += 1) {
      const badRes = await request(app)
        .post('/api/auth/verify-otp')
        .send({ mobileNumber: '9123456789', otp: '000000' });
      expect(badRes.status).toBe(401);
    }

    const lockedRes = await request(app)
      .post('/api/auth/verify-otp')
      .send({ mobileNumber: '9123456789', otp: capturedOtps.get('919123456789') });
    expect(lockedRes.status).toBe(429);
    expect(lockedRes.body.error.code).toBe('OTP_LOCKED');

    await OtpAttempt.deleteMany({});

    // Suspended user cannot authenticate or access /me
    const suspendedUser = await User.create({
      mobileNumber: '9988776655',
      role: 'citizen',
      accountStatus: 'suspended',
      mobileVerified: true
    });

    const suspendedSend = await request(app)
      .post('/api/auth/send-otp')
      .send({ mobileNumber: suspendedUser.mobileNumber });
    expect(suspendedSend.status).toBe(403);
    expect(suspendedSend.body.error.code).toBe('ACCOUNT_INACTIVE');
  });

  it('updates citizen default location and privacy preferences via /api/auth/me/preferences', async () => {
    setOtpProviderForTests(spyProvider);
    await seedLocations();
    const app = createApp(env);

    await request(app).post('/api/auth/send-otp').send({ mobileNumber: '9000011111' });
    const verifyRes = await request(app)
      .post('/api/auth/verify-otp')
      .send({
        mobileNumber: '9000011111',
        otp: capturedOtps.get('919000011111'),
        role: 'citizen'
      });

    const token = verifyRes.body.data.accessToken as string;
    const guntur = await Location.findOne({ code: 'IN-AP-GNT' }).lean();
    expect(guntur).toBeTruthy();

    const prefRes = await request(app)
      .put('/api/auth/me/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fullName: 'Lakshmi Devi',
        defaultLocationId: String(guntur!._id),
        privacyPreferences: {
          allowContactByDefault: true,
          showApproximateAreaOnly: false
        }
      });

    expect(prefRes.status).toBe(200);
    expect(prefRes.body.data.user.fullName).toBe('Lakshmi Devi');
    expect(prefRes.body.data.user.defaultLocation.code).toBe('IN-AP-GNT');
    expect(prefRes.body.data.user.privacyPreferences).toEqual({
      allowContactByDefault: true,
      showApproximateAreaOnly: false
    });
  });
});
