import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import type { AppEnv } from '../src/config/env';
import { JournalistProfile, Location, SubmissionRecipient } from '../src/models';
import { seedLocations } from '../src/seeds/seedLocations';
import { setOtpProviderForTests, type OtpProvider } from '../src/services/otp.service';
import { setPushProviderForTests, type PushProvider } from '../src/services/push.service';
import { clearTestDatabase, setupTestEnvironment, teardownTestEnvironment } from './setup';

describe('Submission Lifecycle, Recipient Routing & FCM Push Notifications', () => {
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
    role: 'citizen' | 'journalist'
  ) {
    await request(app).post('/api/auth/send-otp').send({ mobileNumber });
    const otp = otpStore.get(`91${mobileNumber}`);
    const res = await request(app)
      .post('/api/auth/verify-otp')
      .send({ mobileNumber, otp, role });
    return res.body.data.accessToken as string;
  }

  beforeAll(async () => {
    env = await setupTestEnvironment();
  });

  afterEach(async () => {
    setOtpProviderForTests(null);
    setPushProviderForTests(null);
    otpStore.clear();
    await clearTestDatabase();
  });

  afterAll(async () => {
    await teardownTestEnvironment();
  });

  it('routes deduplicated leads, dispatches FCM pushes, enforces editorial workflow transitions, and manages notifications', async () => {
    setOtpProviderForTests(testOtpProvider);
    const sendMulticast = vi.fn().mockResolvedValue({
      sentCount: 1,
      messageId: 'fcm-msg-1',
      invalidTokens: []
    });
    const spyPush: PushProvider = { sendMulticast };
    setPushProviderForTests(spyPush);

    await seedLocations();
    const app = createApp(env);

    const [guntur, mangalagiriMandal, tadepalleVillage] = await Promise.all([
      Location.findOne({ code: 'IN-AP-GNT' }).lean(),
      Location.findOne({ code: 'IN-AP-GNT-M02' }).lean(),
      Location.findOne({ code: 'IN-AP-GNT-V04' }).lean()
    ]);

    const citizenToken = await authUser(app, '9876533331', 'citizen');
    const journalistToken = await authUser(app, '9876533332', 'journalist');
    const outsiderToken = await authUser(app, '9876533333', 'journalist');

    // Register FCM tokens for both citizen & journalist
    await request(app)
      .post('/api/notifications/device-token')
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({ token: 'fcm-citizen-token-00001', platform: 'android' });
    await request(app)
      .post('/api/notifications/device-token')
      .set('Authorization', `Bearer ${journalistToken}`)
      .send({ token: 'fcm-journalist-token-00002', platform: 'ios' });

    const regRes = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${journalistToken}`)
      .send({
        fullName: 'Deepak Rao',
        isIndependent: true,
        designation: 'correspondent',
        categories: ['civic_issues'],
        coverageLocationIds: [
          String(guntur!._id),
          String(mangalagiriMandal!._id),
          String(tadepalleVillage!._id)
        ]
      });
    const profileId = regRes.body.data.profile.id as string;
    await JournalistProfile.updateOne(
      { _id: profileId },
      { $set: { registrationStatus: 'approved' } }
    );

    // Citizen submits tip -> delivered to journalist once (no duplicates!)
    const subRes = await request(app)
      .post('/api/submissions')
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({
        title: 'Streetlight outage along Tadepalle canal road',
        description:
          'Twelve streetlights have been non-functional for a week causing safety issues.',
        category: 'civic_issues',
        incidentAt: new Date(Date.now() - 1800_000).toISOString(),
        locationId: String(tadepalleVillage!._id),
        isConfidential: true,
        allowJournalistContact: true,
        recipientMode: 'all_matching'
      });

    expect(subRes.status).toBe(201);
    const submissionId = subRes.body.data.submission.id as string;
    expect(subRes.body.data.submission.status).toBe('delivered');

    const recipientCount = await SubmissionRecipient.countDocuments({ submissionId });
    expect(recipientCount).toBe(1);
    expect(sendMulticast).toHaveBeenCalledTimes(1);

    // Journalist filters by 'new', saves lead, then filters by 'saved'
    const newLeads = await request(app)
      .get('/api/submissions/my?filter=new')
      .set('Authorization', `Bearer ${journalistToken}`);
    expect(newLeads.status).toBe(200);
    expect(newLeads.body.data.items).toHaveLength(1);

    const saveRes = await request(app)
      .patch(`/api/submissions/${submissionId}/save`)
      .set('Authorization', `Bearer ${journalistToken}`)
      .send({ isSaved: true });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.data.isSaved).toBe(true);

    // Citizen and outsider CANNOT update submission status
    const citizenStatusTry = await request(app)
      .put(`/api/submissions/${submissionId}/status`)
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({ status: 'verified' });
    expect(citizenStatusTry.status).toBe(403);

    const outsiderStatusTry = await request(app)
      .put(`/api/submissions/${submissionId}/status`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ status: 'received' });
    expect(outsiderStatusTry.status).toBe(403);

    // Invalid jump (delivered -> published) blocked
    const invalidJump = await request(app)
      .put(`/api/submissions/${submissionId}/status`)
      .set('Authorization', `Bearer ${journalistToken}`)
      .send({ status: 'published' });
    expect(invalidJump.status).toBe(400);
    expect(invalidJump.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    // Valid editorial workflow: delivered -> received -> reviewing (request info) -> verified -> published
    const step1 = await request(app)
      .put(`/api/submissions/${submissionId}/status`)
      .set('Authorization', `Bearer ${journalistToken}`)
      .send({ status: 'received' });
    expect(step1.status).toBe(200);
    expect(step1.body.data.submission.status).toBe('received');

    const step2 = await request(app)
      .put(`/api/submissions/${submissionId}/status`)
      .set('Authorization', `Bearer ${journalistToken}`)
      .send({
        status: 'reviewing',
        journalistNotes: 'Please share exact pole numbers if safe.',
        requestAdditionalInfo: true
      });
    expect(step2.status).toBe(200);

    const step3 = await request(app)
      .put(`/api/submissions/${submissionId}/status`)
      .set('Authorization', `Bearer ${journalistToken}`)
      .send({ status: 'verified' });
    expect(step3.status).toBe(200);

    const step4 = await request(app)
      .put(`/api/submissions/${submissionId}/status`)
      .set('Authorization', `Bearer ${journalistToken}`)
      .send({
        status: 'published',
        publicationReference: 'https://news.example.in/tadepalle-lights'
      });
    expect(step4.status).toBe(200);
    expect(step4.body.data.submission.status).toBe('published');
    expect(step4.body.data.submission.publicationReference).toBe(
      'https://news.example.in/tadepalle-lights'
    );

    // Citizen received notifications for each status update
    const citizenNotifs = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${citizenToken}`);
    expect(citizenNotifs.status).toBe(200);
    expect(citizenNotifs.body.data.unreadCount).toBe(4);
    expect(citizenNotifs.body.data.items.some((n: { type: string }) => n.type === 'info_requested')).toBe(true);

    const firstNotifId = citizenNotifs.body.data.items[0].id as string;

    // Outsider cannot mark citizen's notification read
    const badRead = await request(app)
      .patch(`/api/notifications/${firstNotifId}/read`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(badRead.status).toBe(403);

    const readOne = await request(app)
      .patch(`/api/notifications/${firstNotifId}/read`)
      .set('Authorization', `Bearer ${citizenToken}`);
    expect(readOne.status).toBe(200);
    expect(readOne.body.data.notification.isRead).toBe(true);

    const readAll = await request(app)
      .post('/api/notifications/read-all')
      .set('Authorization', `Bearer ${citizenToken}`);
    expect(readAll.status).toBe(200);
    expect(readAll.body.data.modifiedCount).toBe(3);

    // Unregister device token
    const delToken = await request(app)
      .delete('/api/notifications/device-token')
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({ token: 'fcm-citizen-token-00001' });
    expect(delToken.status).toBe(200);
  });
});
