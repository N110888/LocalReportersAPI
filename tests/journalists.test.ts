import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { AppEnv } from '../src/config/env';
import { JournalistProfile, Location, Organization, User } from '../src/models';
import { seedLocations } from '../src/seeds/seedLocations';
import { seedOrganizations } from '../src/seeds/seedOrganizations';
import { setOtpProviderForTests, type OtpProvider } from '../src/services/otp.service';
import { clearTestDatabase, setupTestEnvironment, teardownTestEnvironment } from './setup';

describe('Journalist Registration, Public Search & Profile Ownership', () => {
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

  async function authenticateMobile(
    app: ReturnType<typeof createApp>,
    mobileNumber: string,
    role?: 'citizen' | 'journalist'
  ) {
    await request(app).post('/api/auth/send-otp').send({ mobileNumber });
    const otp = otpStore.get(`91${mobileNumber}`);
    const verifyRes = await request(app)
      .post('/api/auth/verify-otp')
      .send({ mobileNumber, otp, ...(role ? { role } : {}) });
    return verifyRes.body.data as {
      accessToken: string;
      user: { id: string; role: string };
    };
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

  it('serves categories and seeded organizations', async () => {
    await seedOrganizations();
    await seedOrganizations();
    const app = createApp(env);

    const catRes = await request(app).get('/api/categories');
    expect(catRes.status).toBe(200);
    expect(catRes.body.data.categories.length).toBeGreaterThanOrEqual(7);
    expect(catRes.body.data.designations.length).toBeGreaterThanOrEqual(5);

    const orgRes = await request(app).get('/api/organizations?q=Eenadu');
    expect(orgRes.status).toBe(200);
    expect(orgRes.body.data.items).toHaveLength(1);
    expect(orgRes.body.data.items[0].slug).toBe('eenadu');
  });

  it('registers a journalist, hides unapproved profiles publicly, and supports hierarchical coverage search without PII leaks', async () => {
    setOtpProviderForTests(testOtpProvider);
    await seedLocations();
    await seedOrganizations();

    const app = createApp(env);
    const { accessToken } = await authenticateMobile(app, '9876500001');

    const [guntur, mangalagiriMandal, tadepalleVillage, tgState, eenadu] = await Promise.all([
      Location.findOne({ code: 'IN-AP-GNT' }).lean(),
      Location.findOne({ code: 'IN-AP-GNT-M02' }).lean(),
      Location.findOne({ code: 'IN-AP-GNT-V04' }).lean(),
      Location.findOne({ code: 'IN-TG' }).lean(),
      Organization.findOne({ slug: 'eenadu' }).lean()
    ]);

    expect(guntur && mangalagiriMandal && tadepalleVillage && tgState && eenadu).toBeTruthy();

    const registerRes = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        fullName: 'Srinivas Rao',
        email: 'srinivas@example.org',
        publicBio: 'Covering civic and agriculture stories in Mangalagiri.',
        isIndependent: false,
        organizationId: String(eenadu!._id),
        designation: 'correspondent',
        categories: ['civic_issues', 'agriculture', 'civic_issues'],
        coverageLocationIds: [String(mangalagiriMandal!._id)],
        yearsOfExperience: 8,
        verificationEvidenceKeys: ['evidence/press-card-1.pdf']
      });

    expect(registerRes.status).toBe(201);
    const createdId = registerRes.body.data.profile.id as string;
    expect(registerRes.body.data.profile.registrationStatus).toBe('submitted');
    expect(registerRes.body.data.profile.verificationStatus).toBe('pending');
    expect(registerRes.body.data.profile.categories).toEqual(['civic_issues', 'agriculture']);

    // Duplicate registration blocked
    const dupRes = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        fullName: 'Srinivas Rao',
        isIndependent: true,
        designation: 'reporter',
        categories: ['politics'],
        coverageLocationIds: [String(mangalagiriMandal!._id)]
      });
    expect(dupRes.status).toBe(409);

    // Unapproved profile MUST NOT appear in public directory or detail endpoint
    const unapprovedList = await request(app).get('/api/journalists');
    expect(unapprovedList.status).toBe(200);
    expect(unapprovedList.body.data.items).toHaveLength(0);

    const unapprovedDetail = await request(app).get(`/api/journalists/${createdId}`);
    expect(unapprovedDetail.status).toBe(404);

    // Approve profile + mark platform verified (simulating admin approval)
    await JournalistProfile.updateOne(
      { _id: createdId },
      {
        $set: {
          registrationStatus: 'approved',
          verificationStatus: 'platform_verified'
        }
      }
    );

    // District search (parent of Mangalagiri mandal) finds the mandal-level journalist
    const districtSearch = await request(app).get(
      `/api/journalists?districtId=${String(guntur!._id)}`
    );
    expect(districtSearch.status).toBe(200);
    expect(districtSearch.body.data.items).toHaveLength(1);

    // Village search (child of Mangalagiri mandal) finds the mandal-level journalist
    const villageSearch = await request(app).get(
      `/api/journalists?villageId=${String(tadepalleVillage!._id)}`
    );
    expect(villageSearch.status).toBe(200);
    expect(villageSearch.body.data.items).toHaveLength(1);

    // Different state (Telangana) MUST NOT return AP journalist
    const tgSearch = await request(app).get(
      `/api/journalists?stateId=${String(tgState!._id)}`
    );
    expect(tgSearch.status).toBe(200);
    expect(tgSearch.body.data.items).toHaveLength(0);

    // Public detail hides private contact details & distinguishes platform verification
    const publicDetail = await request(app).get(`/api/journalists/${createdId}`);
    expect(publicDetail.status).toBe(200);
    const pub = publicDetail.body.data.profile;
    expect(pub.mobileNumber).toBeUndefined();
    expect(pub.email).toBeUndefined();
    expect(pub.rejectionReason).toBeUndefined();
    expect(pub.verificationBadge).toMatchObject({
      verified: true,
      label: 'Platform Verified'
    });
    expect(pub.verificationBadge.disclaimer).toContain('not a government accreditation');

    const statsRes = await request(app).get('/api/public/stats');
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.data.stats).toMatchObject({
      statesCount: 2,
      districtsCount: 59,
      approvedJournalistsCount: 1,
      verifiedJournalistsCount: 1
    });
  });

  it('enforces strict ownership on profile updates and prevents admin registration as journalist', async () => {
    setOtpProviderForTests(testOtpProvider);
    await seedLocations();
    const app = createApp(env);

    const mandal = await Location.findOne({ code: 'IN-TG-HYD-M01' }).lean();
    const guntur = await Location.findOne({ code: 'IN-AP-GNT' }).lean();
    expect(mandal && guntur).toBeTruthy();

    const journalistAuth = await authenticateMobile(app, '9876500002', 'journalist');
    const citizenAuth = await authenticateMobile(app, '9876500003', 'citizen');

    const regRes = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${journalistAuth.accessToken}`)
      .send({
        fullName: 'Anitha Reddy',
        isIndependent: true,
        designation: 'freelance_journalist',
        categories: ['education'],
        coverageLocationIds: [String(mandal!._id)]
      });
    expect(regRes.status).toBe(201);

    // Citizen cannot access journalist-only self/update routes
    const citizenUpdate = await request(app)
      .put('/api/journalists/profile')
      .set('Authorization', `Bearer ${citizenAuth.accessToken}`)
      .send({ publicBio: 'Tampered bio' });
    expect(citizenUpdate.status).toBe(403);

    // Owner updates bio & coverage locations
    const updateRes = await request(app)
      .put('/api/journalists/profile')
      .set('Authorization', `Bearer ${journalistAuth.accessToken}`)
      .send({
        publicBio: 'Updated Hyderabad education beat.',
        isAvailable: false,
        coverageLocationIds: [String(mandal!._id), String(guntur!._id)],
        primaryLocationId: String(mandal!._id)
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.profile.isAvailable).toBe(false);
    expect(updateRes.body.data.profile.coverageLocations).toHaveLength(2);

    // Duplicate concurrent verification request blocked
    const vr1 = await request(app)
      .post('/api/journalists/verification-request')
      .set('Authorization', `Bearer ${journalistAuth.accessToken}`)
      .send({ evidenceKeys: ['evidence/id-1.jpg'] });
    expect(vr1.status).toBe(201);

    const vr2 = await request(app)
      .post('/api/journalists/verification-request')
      .set('Authorization', `Bearer ${journalistAuth.accessToken}`)
      .send({ evidenceKeys: ['evidence/id-2.jpg'] });
    expect(vr2.status).toBe(409);

    // Admin account cannot register as a journalist
    await User.create({
      mobileNumber: '9999900001',
      role: 'admin',
      accountStatus: 'active',
      mobileVerified: true
    });
    const adminAuth = await authenticateMobile(app, '9999900001');
    const adminReg = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${adminAuth.accessToken}`)
      .send({
        fullName: 'Admin User',
        isIndependent: true,
        designation: 'editor',
        categories: ['politics'],
        coverageLocationIds: [String(mandal!._id)]
      });
    expect(adminReg.status).toBe(403);
  });

  it('supports up to 3 media organization experiences with dates and enforces limits', async () => {
    setOtpProviderForTests(testOtpProvider);
    await seedLocations();
    await seedOrganizations();
    const app = createApp(env);

    const mandal = await Location.findOne({ type: 'mandal' }).lean();
    const orgs = await Organization.find({ isActive: true }).limit(2).lean();
    expect(mandal).toBeTruthy();
    expect(orgs.length).toBeGreaterThanOrEqual(2);

    const auth = await authenticateMobile(app, '9888877771', 'journalist');

    // Reject > 3 experiences
    const tooManyRes = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .send({
        fullName: 'Multi Outlet Reporter',
        isIndependent: false,
        designation: 'reporter',
        categories: ['civic_issues'],
        coverageLocationIds: [String(mandal!._id)],
        experiences: [
          { organizationName: 'Outlet 1', startDate: '2024-01', isCurrent: true },
          { organizationName: 'Outlet 2', startDate: '2022-01', endDate: '2023-12', isCurrent: false },
          { organizationName: 'Outlet 3', startDate: '2020-01', endDate: '2021-12', isCurrent: false },
          { organizationName: 'Outlet 4', startDate: '2018-01', endDate: '2019-12', isCurrent: false }
        ]
      });
    expect(tooManyRes.status).toBe(400);

    // Reject endDate earlier than startDate
    const badDatesRes = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .send({
        fullName: 'Multi Outlet Reporter',
        isIndependent: false,
        designation: 'reporter',
        categories: ['civic_issues'],
        coverageLocationIds: [String(mandal!._id)],
        experiences: [
          {
            organizationName: 'Outlet 1',
            startDate: '2024-05',
            endDate: '2024-01',
            isCurrent: false
          }
        ]
      });
    expect(badDatesRes.status).toBe(400);

    // Register with 3 valid experiences (current org synced as primary)
    const regRes = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .send({
        fullName: 'Multi Outlet Reporter',
        isIndependent: false,
        designation: 'correspondent',
        categories: ['civic_issues'],
        coverageLocationIds: [String(mandal!._id)],
        experiences: [
          {
            organizationId: String(orgs[1]._id),
            organizationName: orgs[1].name,
            roleTitle: 'District Correspondent',
            startDate: '2019-03',
            endDate: '2022-08',
            isCurrent: false
          },
          {
            organizationId: String(orgs[0]._id),
            organizationName: orgs[0].name,
            roleTitle: 'Senior Reporter',
            startDate: '2022-09',
            endDate: null,
            isCurrent: true
          },
          {
            organizationId: null,
            organizationName: 'Deccan Wire',
            roleTitle: null,
            startDate: '2017-01',
            endDate: '2019-02',
            isCurrent: false
          }
        ]
      });
    expect(regRes.status).toBe(201);
    const createdProfile = regRes.body.data.profile;
    expect(createdProfile.experiences).toHaveLength(3);
    expect(createdProfile.experiences[0].isCurrent).toBe(true);
    expect(createdProfile.experiences[0].organizationName).toBe(orgs[0].name);
    expect(createdProfile.organization?.name).toBe(orgs[0].name);

    // Update profile experiences via PUT /profile
    const updRes = await request(app)
      .put('/api/journalists/profile')
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .send({
        isIndependent: false,
        experiences: [
          {
            organizationId: String(orgs[0]._id),
            organizationName: orgs[0].name,
            roleTitle: 'Bureau Chief',
            startDate: '2022-09',
            isCurrent: true
          },
          {
            organizationName: 'Deccan Wire Archive',
            roleTitle: 'Desk Reporter',
            startDate: '2018-01',
            endDate: '2022-08',
            isCurrent: false
          }
        ]
      });
    expect(updRes.status).toBe(200);
    expect(updRes.body.data.profile.experiences).toHaveLength(2);
    expect(updRes.body.data.profile.experiences[0].roleTitle).toBe('Bureau Chief');

    // Approve & search by past experience organization name
    await JournalistProfile.updateOne(
      { _id: createdProfile.id },
      { $set: { registrationStatus: 'approved' } }
    );
    const searchPastRes = await request(app).get('/api/journalists?q=Deccan%20Wire%20Archive');
    expect(searchPastRes.status).toBe(200);
    expect(searchPastRes.body.data.items).toHaveLength(1);
    expect(searchPastRes.body.data.items[0].experiences).toHaveLength(2);
  });
});
