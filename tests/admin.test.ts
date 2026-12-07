import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { AppEnv } from '../src/config/env';
import { Location, User } from '../src/models';
import { seedLocations } from '../src/seeds/seedLocations';
import { setOtpProviderForTests, type OtpProvider } from '../src/services/otp.service';
import { clearTestDatabase, setupTestEnvironment, teardownTestEnvironment } from './setup';

describe('Admin Verification, Moderation, Organizations & Audit Logs', () => {
  let env: AppEnv;
  const otpStore = new Map<string, string>();

  const testOtpProvider: OtpProvider = {
    async sendOtp({ countryCode, mobileNumber, otp }) {
      otpStore.set(`${countryCode}${mobileNumber}`, otp);
    },
    async verifyOtp({ countryCode, mobileNumber, otp }) {
      const expected = otpStore.get(`${countryCode}${mobileNumber}`);
      if (!expected || expected !== otp) {
        const { UnauthorizedError } = await import('../src/utils/errors');
        throw new UnauthorizedError('Incorrect OTP', 'OTP_INCORRECT');
      }
      otpStore.delete(`${countryCode}${mobileNumber}`);
    }
  };

  async function loginViaOtp(
    app: ReturnType<typeof createApp>,
    mobileNumber: string,
    role?: 'citizen' | 'journalist'
  ) {
    await request(app).post('/api/auth/send-otp').send({ mobileNumber });
    const otp = otpStore.get(`91${mobileNumber}`);
    const res = await request(app)
      .post('/api/auth/verify-otp')
      .send({ mobileNumber, otp, ...(role ? { role } : {}) });
    return res.body.data.accessToken as string;
  }

  beforeAll(async () => {
    env = await setupTestEnvironment();
  });

  afterEach(async () => {
    setOtpProviderForTests(null);
    otpStore.clear();
    await clearTestDatabase();
  });

  afterAll(async () => {
    await teardownTestEnvironment();
  });

  it('enforces admin RBAC, approves/verifies/suspends journalists, manages orgs, and logs all actions', async () => {
    setOtpProviderForTests(testOtpProvider);
    await seedLocations();
    const app = createApp(env);

    await User.create({
      mobileNumber: '9999900099',
      role: 'admin',
      accountStatus: 'active',
      mobileVerified: true,
      fullName: 'Platform Admin'
    });

    const adminToken = await loginViaOtp(app, '9999900099');
    const journalistToken = await loginViaOtp(app, '9876500010', 'journalist');

    // Non-admin blocked from admin endpoints
    const forbiddenRes = await request(app)
      .get('/api/admin/journalists')
      .set('Authorization', `Bearer ${journalistToken}`);
    expect(forbiddenRes.status).toBe(403);

    const hyd = await Location.findOne({ code: 'IN-TG-HYD' }).lean();
    expect(hyd).toBeTruthy();

    const regRes = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${journalistToken}`)
      .send({
        fullName: 'Karthik Varma',
        isIndependent: true,
        designation: 'reporter',
        categories: ['crime', 'politics'],
        coverageLocationIds: [String(hyd!._id)],
        verificationEvidenceKeys: ['evidence/karthik-id.png']
      });
    expect(regRes.status).toBe(201);
    const profileId = regRes.body.data.profile.id as string;

    // Admin lists submitted applications
    const listRes = await request(app)
      .get('/api/admin/journalists?registrationStatus=submitted')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.items).toHaveLength(1);

    // Invalid transition (submitted -> suspended) rejected
    const invalidTransRes = await request(app)
      .patch(`/api/admin/journalists/${profileId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'suspended', reason: 'Not allowed yet' });
    expect(invalidTransRes.status).toBe(400);
    expect(invalidTransRes.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    // Move submitted -> under_review -> approved
    const reviewRes = await request(app)
      .patch(`/api/admin/journalists/${profileId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'under_review' });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.data.profile.registrationStatus).toBe('under_review');

    const approveRes = await request(app)
      .patch(`/api/admin/journalists/${profileId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.profile.registrationStatus).toBe('approved');

    // Approve verification evidence -> platform_verified
    const verifyRes = await request(app)
      .patch(`/api/admin/journalists/${profileId}/verification`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        decision: 'platform_verified',
        reviewDecisionNotes: 'Press ID validated with newsroom'
      });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.profile.verificationStatus).toBe('platform_verified');
    expect(verifyRes.body.data.profile.verificationRequests[0].status).toBe('approved');

    // Now visible publicly
    const publicRes = await request(app).get(`/api/journalists/${profileId}`);
    expect(publicRes.status).toBe(200);

    // Suspend without reason fails
    const noReasonRes = await request(app)
      .patch(`/api/admin/journalists/${profileId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'suspended' });
    expect(noReasonRes.status).toBe(400);

    // Suspend with account suspension immediately hides profile & blocks user /me
    const suspendRes = await request(app)
      .patch(`/api/admin/journalists/${profileId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'suspended',
        reason: 'Violation of platform editorial guidelines',
        suspendUserAccount: true
      });
    expect(suspendRes.status).toBe(200);

    const hiddenAfterSuspend = await request(app).get(`/api/journalists/${profileId}`);
    expect(hiddenAfterSuspend.status).toBe(404);

    const blockedMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${journalistToken}`);
    expect(blockedMe.status).toBe(403);

    // Reactivate journalist
    const reactivateRes = await request(app)
      .patch(`/api/admin/journalists/${profileId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });
    expect(reactivateRes.status).toBe(200);

    const visibleAgain = await request(app).get(`/api/journalists/${profileId}`);
    expect(visibleAgain.status).toBe(200);

    // Create and update organization
    const orgCreate = await request(app)
      .post('/api/admin/organizations')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Telangana Today',
        mediaType: 'print',
        website: 'https://telanganatoday.com',
        isVerified: true
      });
    expect(orgCreate.status).toBe(201);
    const orgId = orgCreate.body.data.organization.id as string;

    const orgUpdate = await request(app)
      .patch(`/api/admin/organizations/${orgId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(orgUpdate.status).toBe(200);
    expect(orgUpdate.body.data.organization.isActive).toBe(false);

    const orgList = await request(app)
      .get('/api/admin/organizations')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(orgList.status).toBe(200);
    expect(orgList.body.data.items).toHaveLength(1);

    // Update journalist affiliation
    const affRes = await request(app)
      .patch(`/api/admin/journalists/${profileId}/affiliation`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isIndependent: false, organizationId: orgId });
    expect(affRes.status).toBe(200);
    expect(affRes.body.data.profile.isIndependent).toBe(false);
    expect(affRes.body.data.profile.organization.name).toBe('Telangana Today');

    // Geographic master data management
    const locCreate = await request(app)
      .post('/api/admin/locations')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'IN-TG-HYD-C99',
        name: 'Goshamahal',
        type: 'constituency',
        parentId: String(hyd!._id)
      });
    expect(locCreate.status).toBe(201);
    const createdLocId = locCreate.body.data.location.id as string;

    const locUpdate = await request(app)
      .patch(`/api/admin/locations/${createdLocId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(locUpdate.status).toBe(200);
    expect(locUpdate.body.data.location.isActive).toBe(false);

    // Platform stats
    const statsRes = await request(app)
      .get('/api/admin/stats')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.data.stats).toMatchObject({
      totalJournalists: 1,
      approvedJournalists: 1,
      verifiedJournalists: 1,
      pendingRegistrations: 0
    });

    // Audit logs recorded all sensitive actions
    const auditRes = await request(app)
      .get('/api/admin/audit-logs?action=ADMIN_JOURNALIST_STATUS_UPDATED')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.data.items.length).toBeGreaterThanOrEqual(4);
  });
});
