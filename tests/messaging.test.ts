import http from 'node:http';
import { io as createSocketClient } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { AppEnv } from '../src/config/env';
import { JournalistProfile, Location, User } from '../src/models';
import { attachSocketServer, closeSocketServer } from '../src/realtime/socket';
import { seedLocations } from '../src/seeds/seedLocations';
import { setOtpProviderForTests, type OtpProvider } from '../src/services/otp.service';
import { clearTestDatabase, setupTestEnvironment, teardownTestEnvironment } from './setup';

describe('Permission-Based Socket.IO Messaging, Blocking, Reports & Takedown', () => {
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
    return res.body.data as { accessToken: string; user: { id: string } };
  }

  beforeAll(async () => {
    env = await setupTestEnvironment();
  });

  afterEach(async () => {
    await closeSocketServer();
    setOtpProviderForTests(null);
    otpStore.clear();
    await clearTestDatabase();
  });

  afterAll(async () => {
    await teardownTestEnvironment();
  });

  it('gates journalist messaging behind explicit citizen consent, delivers Socket.IO events, and enforces user blocks', async () => {
    setOtpProviderForTests(testOtpProvider);
    await seedLocations();
    const app = createApp(env);
    const httpServer = http.createServer(app);
    attachSocketServer(httpServer, env);

    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const addr = httpServer.address() as { port: number };
    const wsUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const guntur = await Location.findOne({ code: 'IN-AP-GNT' }).lean();
      const citizen = await authUser(app, '9876544441', 'citizen');
      const journalist = await authUser(app, '9876544442', 'journalist');
      const outsider = await authUser(app, '9876544443', 'journalist');

      const reg = await request(app)
        .post('/api/journalists/register')
        .set('Authorization', `Bearer ${journalist.accessToken}`)
        .send({
          fullName: 'Meena Kumari',
          isIndependent: true,
          designation: 'reporter',
          categories: ['civic_issues'],
          coverageLocationIds: [String(guntur!._id)]
        });
      const profileId = reg.body.data.profile.id as string;
      await JournalistProfile.updateOne(
        { _id: profileId },
        { $set: { registrationStatus: 'approved' } }
      );

      // Submit WITHOUT contact permission
      const subRes = await request(app)
        .post('/api/submissions')
        .set('Authorization', `Bearer ${citizen.accessToken}`)
        .send({
          title: 'Hospital power outage in Guntur ward 4',
          description:
            'Backup generator failed for 3 hours affecting maternity ward services.',
          category: 'civic_issues',
          incidentAt: new Date(Date.now() - 3600_000).toISOString(),
          locationId: String(guntur!._id),
          isConfidential: true,
          allowJournalistContact: false,
          recipientMode: 'all_matching'
        });
      const submissionId = subRes.body.data.submission.id as string;

      // Journalist CANNOT send message when allowJournalistContact is false
      const deniedMsg = await request(app)
        .post('/api/messages')
        .set('Authorization', `Bearer ${journalist.accessToken}`)
        .send({ submissionId, body: 'Hello, can we talk?' });
      expect(deniedMsg.status).toBe(403);
      expect(deniedMsg.body.error.code).toBe('CONTACT_NOT_PERMITTED');

      // Outsider cannot read thread
      const outsiderRead = await request(app)
        .get(`/api/messages/thread/${submissionId}`)
        .set('Authorization', `Bearer ${outsider.accessToken}`);
      expect(outsiderRead.status).toBe(403);

      // Citizen grants contact permission
      const permRes = await request(app)
        .patch(`/api/submissions/${submissionId}/contact-permission`)
        .set('Authorization', `Bearer ${citizen.accessToken}`)
        .send({ allowJournalistContact: true });
      expect(permRes.status).toBe(200);
      expect(permRes.body.data.allowJournalistContact).toBe(true);

      // Unauthenticated socket rejected
      await new Promise<void>((resolve) => {
        const unauthSocket = createSocketClient(wsUrl, {
          transports: ['websocket'],
          reconnection: false
        });
        unauthSocket.on('connect_error', (err) => {
          expect(err.message).toBe('UNAUTHORIZED');
          unauthSocket.close();
          resolve();
        });
      });

      // Authenticated citizen joins thread over Socket.IO and receives journalist's message live
      const citizenSocket = createSocketClient(wsUrl, {
        auth: { token: citizen.accessToken },
        transports: ['websocket'],
        reconnection: false
      });

      await new Promise<void>((resolve, reject) => {
        citizenSocket.on('connect', () => {
          citizenSocket.emit(
            'join_thread',
            { submissionId, journalistProfileId: profileId },
            (ack: { ok: boolean }) => {
              if (ack.ok) resolve();
              else reject(new Error('join_thread failed'));
            }
          );
        });
        citizenSocket.on('connect_error', reject);
      });

      const receivedLive = new Promise<{ body: string; senderRole: string }>((resolve) => {
        citizenSocket.on('message:new', (msg: { body: string; senderRole: string }) => {
          resolve(msg);
        });
      });

      const sendRes = await request(app)
        .post('/api/messages')
        .set('Authorization', `Bearer ${journalist.accessToken}`)
        .send({ submissionId, body: 'Thank you for the tip. Which block of the hospital?' });
      expect(sendRes.status).toBe(201);

      const liveMsg = await receivedLive;
      expect(liveMsg.senderRole).toBe('journalist');
      expect(liveMsg.body).toContain('Which block');
      citizenSocket.close();

      // Citizen blocks journalist -> messaging blocked
      const blockRes = await request(app)
        .post('/api/blocks')
        .set('Authorization', `Bearer ${citizen.accessToken}`)
        .send({ blockedUserId: journalist.user.id, reason: 'Unwanted follow-ups' });
      expect(blockRes.status).toBe(201);

      const blockedMsg = await request(app)
        .post('/api/messages')
        .set('Authorization', `Bearer ${journalist.accessToken}`)
        .send({ submissionId, body: 'Following up again' });
      expect(blockedMsg.status).toBe(403);
      expect(blockedMsg.body.error.code).toBe('USER_BLOCKED');

      // Citizen unblocks -> messaging works again
      await request(app)
        .delete(`/api/blocks/${journalist.user.id}`)
        .set('Authorization', `Bearer ${citizen.accessToken}`);

      const unblockedMsg = await request(app)
        .post('/api/messages')
        .set('Authorization', `Bearer ${journalist.accessToken}`)
        .send({ submissionId, body: 'Thanks for re-opening chat.' });
      expect(unblockedMsg.status).toBe(201);
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  it('supports abuse reporting and admin takedown across messages and profiles', async () => {
    setOtpProviderForTests(testOtpProvider);
    await seedLocations();
    const app = createApp(env);

    await User.create({
      mobileNumber: '9999900088',
      role: 'admin',
      accountStatus: 'active',
      mobileVerified: true
    });

    const admin = await authUser(app, '9999900088');
    const citizen = await authUser(app, '9876555551', 'citizen');
    const journalist = await authUser(app, '9876555552', 'journalist');

    const guntur = await Location.findOne({ code: 'IN-AP-GNT' }).lean();
    const reg = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${journalist.accessToken}`)
      .send({
        fullName: 'Reporter Test',
        isIndependent: true,
        designation: 'reporter',
        categories: ['crime'],
        coverageLocationIds: [String(guntur!._id)]
      });
    const profileId = reg.body.data.profile.id as string;
    await JournalistProfile.updateOne(
      { _id: profileId },
      { $set: { registrationStatus: 'approved' } }
    );

    const sub = await request(app)
      .post('/api/submissions')
      .set('Authorization', `Bearer ${citizen.accessToken}`)
      .send({
        title: 'Traffic signal failure on main junction',
        description: 'Signal has been completely dark since morning causing gridlock.',
        category: 'civic_issues',
        incidentAt: new Date(Date.now() - 3600_000).toISOString(),
        locationId: String(guntur!._id),
        isConfidential: true,
        allowJournalistContact: true,
        recipientMode: 'all_matching'
      });
    const submissionId = sub.body.data.submission.id as string;

    const msgRes = await request(app)
      .post('/api/messages')
      .set('Authorization', `Bearer ${journalist.accessToken}`)
      .send({ submissionId, body: 'Inappropriate message content' });
    const messageId = msgRes.body.data.message.id as string;

    // Citizen reports the message
    const reportRes = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${citizen.accessToken}`)
      .send({
        targetType: 'message',
        targetId: messageId,
        reasonCategory: 'harassment',
        description: 'Reporter sent inappropriate message violating conduct rules.'
      });
    expect(reportRes.status).toBe(201);
    const reportId = reportRes.body.data.report.id as string;

    // Admin lists reports and applies takedown
    const adminList = await request(app)
      .get('/api/admin/reports?status=open')
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(adminList.status).toBe(200);
    expect(adminList.body.data.items).toHaveLength(1);

    const takedownRes = await request(app)
      .patch(`/api/admin/reports/${reportId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        status: 'resolved_action_taken',
        resolutionNotes: 'Confirmed conduct violation; message removed.',
        applyTakedown: true
      });
    expect(takedownRes.status).toBe(200);
    expect(takedownRes.body.data.report.takedownApplied).toBe(true);

    // Reading thread now shows redacted takedown placeholder
    const threadRes = await request(app)
      .get(`/api/messages/thread/${submissionId}/${profileId}`)
      .set('Authorization', `Bearer ${citizen.accessToken}`);
    expect(threadRes.status).toBe(200);
    expect(threadRes.body.data.items[0].isDeleted).toBe(true);
    expect(threadRes.body.data.items[0].body).toBe('[Removed by moderation]');
  });
});
