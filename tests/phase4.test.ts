import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { AppEnv } from '../src/config/env';
import { JournalistProfile, Location, Organization, User } from '../src/models';
import { seedLocations } from '../src/seeds/seedLocations';
import { seedOrganizations } from '../src/seeds/seedOrganizations';
import { setOtpProviderForTests, type OtpProvider } from '../src/services/otp.service';
import { clearTestDatabase, setupTestEnvironment, teardownTestEnvironment } from './setup';

describe('Phase 4: Org Admin, Analytics, AI-Assisted Triage & Pan-India Expansion', () => {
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

  async function authUser(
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

  it('enforces org_admin scoping, imports expansion states, computes analytics, and provides AI lead triage', async () => {
    setOtpProviderForTests(testOtpProvider);
    await seedLocations();
    await seedOrganizations();
    const app = createApp(env);

    await User.create({
      mobileNumber: '9999900077',
      role: 'admin',
      accountStatus: 'active',
      mobileVerified: true
    });

    const adminToken = await authUser(app, '9999900077');
    const citizenToken = await authUser(app, '9876566661', 'citizen');
    const eenaduJournoToken = await authUser(app, '9876566662', 'journalist');
    const sakshiJournoToken = await authUser(app, '9876566663', 'journalist');

    const [eenadu, sakshi, guntur, vijayawada] = await Promise.all([
      Organization.findOne({ slug: 'eenadu' }).lean(),
      Organization.findOne({ slug: 'sakshi' }).lean(),
      Location.findOne({ code: 'IN-AP-GNT' }).lean(),
      Location.findOne({ code: 'IN-AP-NTR' }).lean()
    ]);

    // Admin assigns org_admin for Eenadu
    const assignRes = await request(app)
      .post('/api/admin/org-admins')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        mobileNumber: '9876566664',
        organizationId: String(eenadu!._id),
        fullName: 'Eenadu Bureau Manager'
      });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.data.assignment.role).toBe('org_admin');

    const orgAdminToken = await authUser(app, '9876566664');

    // Register two journalists: one at Eenadu, one at Sakshi
    const j1 = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${eenaduJournoToken}`)
      .send({
        fullName: 'Eenadu Reporter',
        isIndependent: false,
        organizationId: String(eenadu!._id),
        designation: 'correspondent',
        categories: ['civic_issues'],
        coverageLocationIds: [String(guntur!._id)]
      });
    const j2 = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${sakshiJournoToken}`)
      .send({
        fullName: 'Sakshi Reporter',
        isIndependent: false,
        organizationId: String(sakshi!._id),
        designation: 'reporter',
        categories: ['politics'],
        coverageLocationIds: [String(guntur!._id)]
      });

    const j1Id = j1.body.data.profile.id as string;
    const j2Id = j2.body.data.profile.id as string;

    await JournalistProfile.updateMany(
      { _id: { $in: [j1Id, j2Id] } },
      { $set: { registrationStatus: 'approved' } }
    );

    // Org admin overview & scoped journalist list (sees ONLY Eenadu reporter)
    const overviewRes = await request(app)
      .get('/api/org-admin/profile')
      .set('Authorization', `Bearer ${orgAdminToken}`);
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.organization.slug).toBe('eenadu');
    expect(overviewRes.body.data.stats.totalAffiliated).toBe(1);

    const orgListRes = await request(app)
      .get('/api/org-admin/journalists')
      .set('Authorization', `Bearer ${orgAdminToken}`);
    expect(orgListRes.status).toBe(200);
    expect(orgListRes.body.data.items).toHaveLength(1);
    expect(orgListRes.body.data.items[0].id).toBe(j1Id);

    // Org admin CANNOT modify Sakshi reporter
    const crossOrgAttempt = await request(app)
      .patch(`/api/org-admin/journalists/${j2Id}`)
      .set('Authorization', `Bearer ${orgAdminToken}`)
      .send({ isAvailable: false });
    expect(crossOrgAttempt.status).toBe(403);
    expect(crossOrgAttempt.body.error.code).toBe('ORG_SCOPE_FORBIDDEN');

    // Org admin updates Eenadu reporter's coverage
    const orgUpdateRes = await request(app)
      .patch(`/api/org-admin/journalists/${j1Id}`)
      .set('Authorization', `Bearer ${orgAdminToken}`)
      .send({
        designation: 'bureau_chief',
        coverageLocationIds: [String(guntur!._id), String(vijayawada!._id)],
        primaryLocationId: String(vijayawada!._id)
      });
    expect(orgUpdateRes.status).toBe(200);
    expect(orgUpdateRes.body.data.profile.designation).toBe('bureau_chief');
    expect(orgUpdateRes.body.data.profile.coverageLocations).toHaveLength(2);

    // Citizen submits a water-pipeline tip
    const subRes = await request(app)
      .post('/api/submissions')
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({
        title: 'Canal water contamination near Guntur pumping station',
        description:
          'Residents report discoloration and foul odor in municipal drinking water supply since yesterday morning.',
        category: 'civic_issues',
        incidentAt: new Date(Date.now() - 3600_000).toISOString(),
        locationId: String(guntur!._id),
        isConfidential: true,
        allowJournalistContact: false,
        recipientMode: 'all_matching'
      });
    expect(subRes.status).toBe(201);
    const submissionId = subRes.body.data.submission.id as string;

    // Citizen blocked from AI triage tool
    const citizenAiTry = await request(app)
      .post('/api/ai/triage-lead')
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({ submissionId });
    expect(citizenAiTry.status).toBe(403);

    // Assigned journalist uses AI-assisted triage helper
    const aiRes = await request(app)
      .post('/api/ai/triage-lead')
      .set('Authorization', `Bearer ${eenaduJournoToken}`)
      .send({ submissionId });
    expect(aiRes.status).toBe(200);
    expect(aiRes.body.data.triage.suggestedCategory).toBe('civic_issues');
    expect(aiRes.body.data.triage.verificationChecklist.length).toBeGreaterThanOrEqual(3);
    expect(aiRes.body.data.triage.disclaimer).toContain('solely responsible');

    // Admin imports expansion states (Karnataka, Tamil Nadu, Maharashtra, Kerala, Odisha, Delhi)
    const importRes = await request(app)
      .post('/api/admin/locations/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ preset: 'expansion_states' });
    expect(importRes.status).toBe(200);

    const statesRes = await request(app).get('/api/locations/states');
    expect(statesRes.status).toBe(200);
    expect(statesRes.body.data.items).toHaveLength(8);

    // Admin views platform analytics
    const analyticsRes = await request(app)
      .get('/api/admin/analytics?days=30')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.analytics.submissionsByCategory[0]).toMatchObject({
      category: 'civic_issues',
      count: 1
    });
    expect(analyticsRes.body.data.analytics.stateCoverage).toHaveLength(8);
  });
});
