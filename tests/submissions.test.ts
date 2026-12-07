import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { AppEnv } from '../src/config/env';
import { AuditLog, JournalistProfile, Location } from '../src/models';
import { seedLocations } from '../src/seeds/seedLocations';
import { setOtpProviderForTests, type OtpProvider } from '../src/services/otp.service';
import { S3StorageProvider } from '../src/services/storage.service';
import { clearTestDatabase, setupTestEnvironment, teardownTestEnvironment } from './setup';

describe('News Submissions & AWS S3 Presigned Uploads', () => {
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
    otpStore.clear();
    await clearTestDatabase();
  });

  afterAll(async () => {
    await teardownTestEnvironment();
  });

  it('validates upload MIME/extension/size limits and generates real AWS S3 presigned URLs', async () => {
    setOtpProviderForTests(testOtpProvider);
    const app = createApp(env);
    const citizenToken = await authUser(app, '9876511111', 'citizen');

    // Reject SVG (XSS risk)
    const svgRes = await request(app)
      .post('/api/uploads/presign')
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({
        fileName: 'xss.svg',
        mimeType: 'image/svg+xml',
        sizeBytes: 1024
      });
    expect(svgRes.status).toBe(400);
    expect(svgRes.body.error.code).toBe('UNSUPPORTED_MIME_TYPE');

    // Reject spoofed extension
    const spoofRes = await request(app)
      .post('/api/uploads/presign')
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({
        fileName: 'payload.exe',
        mimeType: 'image/jpeg',
        sizeBytes: 2048
      });
    expect(spoofRes.status).toBe(400);
    expect(spoofRes.body.error.code).toBe('EXTENSION_MISMATCH');

    // Reject oversized image (>10MB)
    const bigRes = await request(app)
      .post('/api/uploads/presign')
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({
        fileName: 'huge.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 12 * 1024 * 1024
      });
    expect(bigRes.status).toBe(400);
    expect(bigRes.body.error.code).toBe('FILE_TOO_LARGE');

    // Verify S3StorageProvider signs real AWS v4 presigned URLs
    const s3 = new S3StorageProvider({
      ...env,
      AWS_REGION: 'ap-south-1',
      AWS_S3_BUCKET: 'localreporters-media-private',
      AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
      AWS_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
    });
    const signedPut = await s3.createPresignedUploadUrl({
      key: 'submission_media/user-1/photo.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 4096,
      expiresInSeconds: 300
    });
    expect(signedPut.uploadUrl).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
    expect(signedPut.uploadUrl).toContain('localreporters-media-private');

    const signedGet = await s3.createPresignedDownloadUrl({
      key: 'submission_media/user-1/photo.jpg',
      downloadFileName: 'photo.jpg',
      expiresInSeconds: 300
    });
    expect(signedGet).toContain('X-Amz-Signature=');
    expect(signedGet).toContain('response-content-disposition=');

    // Dotted buckets (e.g. image.meebuddy.com) must use path-style URLs without CRC32 checksum requirements
    const dottedS3 = new S3StorageProvider({
      ...env,
      AWS_REGION: 'us-east-1',
      AWS_S3_BUCKET: 'image.meebuddy.com',
      AWS_S3_KEY_PREFIX: 'localreporters',
      AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
      AWS_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
    });
    const dottedPut = await dottedS3.createPresignedUploadUrl({
      key: 'localreporters/submission_media/user-1/photo.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 4096,
      expiresInSeconds: 300
    });
    expect(dottedPut.uploadUrl).toContain(
      'https://s3.us-east-1.amazonaws.com/image.meebuddy.com/localreporters/submission_media/user-1/photo.jpg'
    );
    expect(dottedPut.uploadUrl).not.toContain('x-amz-checksum-crc32');
  });

  it('creates news submissions with deduplicated area recipients, private S3 attachments, and strict access controls', async () => {
    setOtpProviderForTests(testOtpProvider);
    await seedLocations();
    const app = createApp(env);

    const [guntur, mangalagiriMandal, tadepalleVillage, hydDistrict] = await Promise.all([
      Location.findOne({ code: 'IN-AP-GNT' }).lean(),
      Location.findOne({ code: 'IN-AP-GNT-M02' }).lean(),
      Location.findOne({ code: 'IN-AP-GNT-V04' }).lean(),
      Location.findOne({ code: 'IN-TG-HYD' }).lean()
    ]);

    const citizenToken = await authUser(app, '9876522221', 'citizen');
    const j1Token = await authUser(app, '9876522222', 'journalist');
    const j2Token = await authUser(app, '9876522223', 'journalist');
    const jOtherToken = await authUser(app, '9876522224', 'journalist');

    // j1 covers Guntur district AND Mangalagiri mandal (overlapping!)
    const r1 = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${j1Token}`)
      .send({
        fullName: 'District Reporter',
        isIndependent: true,
        designation: 'correspondent',
        categories: ['civic_issues'],
        coverageLocationIds: [String(guntur!._id), String(mangalagiriMandal!._id)]
      });
    // j2 covers Mangalagiri mandal
    const r2 = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${j2Token}`)
      .send({
        fullName: 'Mandal Reporter',
        isIndependent: true,
        designation: 'reporter',
        categories: ['civic_issues'],
        coverageLocationIds: [String(mangalagiriMandal!._id)]
      });
    // jOther covers Hyderabad (outside AP)
    const rOther = await request(app)
      .post('/api/journalists/register')
      .set('Authorization', `Bearer ${jOtherToken}`)
      .send({
        fullName: 'Hyderabad Reporter',
        isIndependent: true,
        designation: 'reporter',
        categories: ['civic_issues'],
        coverageLocationIds: [String(hydDistrict!._id)]
      });

    await JournalistProfile.updateMany(
      { _id: { $in: [r1.body.data.profile.id, r2.body.data.profile.id, rOther.body.data.profile.id] } },
      { $set: { registrationStatus: 'approved' } }
    );

    // Citizen presigns and confirms attachment
    const presignRes = await request(app)
      .post('/api/uploads/presign')
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({
        fileName: 'water-leak.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 250000,
        purpose: 'submission_media'
      });
    expect(presignRes.status).toBe(201);
    const attachmentId = presignRes.body.data.attachmentId as string;

    // Non-owner cannot confirm attachment
    const badConfirm = await request(app)
      .post(`/api/uploads/${attachmentId}/confirm`)
      .set('Authorization', `Bearer ${j1Token}`);
    expect(badConfirm.status).toBe(403);

    const confirmRes = await request(app)
      .post(`/api/uploads/${attachmentId}/confirm`)
      .set('Authorization', `Bearer ${citizenToken}`);
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.data.attachment.uploadStatus).toBe('uploaded');

    // Citizen submits tip for Tadepalle village to all matching journalists
    const subRes = await request(app)
      .post('/api/submissions')
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({
        title: 'Main pipeline water leak near Tadepalle junction',
        description:
          'Drinking water pipeline has been leaking continuously for 48 hours near the highway overpass.',
        category: 'civic_issues',
        incidentAt: new Date(Date.now() - 3600_000).toISOString(),
        locationId: String(tadepalleVillage!._id),
        locationDetails: 'Near Tadepalle canal bridge',
        isConfidential: true,
        allowJournalistContact: false,
        attachmentIds: [attachmentId],
        recipientMode: 'all_matching'
      });

    expect(subRes.status).toBe(201);
    const submissionId = subRes.body.data.submission.id as string;
    // Deduplicated: r1 + r2 only (not 3, and not Hyderabad reporter)
    expect(subRes.body.data.submission.recipientCount).toBe(2);
    expect(subRes.body.data.submission.attachments).toHaveLength(1);

    // Non-recipient Hyderabad journalist CANNOT view submission or download attachment
    const forbiddenSub = await request(app)
      .get(`/api/submissions/${submissionId}`)
      .set('Authorization', `Bearer ${jOtherToken}`);
    expect(forbiddenSub.status).toBe(403);

    const forbiddenAtt = await request(app)
      .get(`/api/uploads/${attachmentId}/download-url`)
      .set('Authorization', `Bearer ${jOtherToken}`);
    expect(forbiddenAtt.status).toBe(403);

    // Authorized recipient journalist views submission & gets signed download URL (and AuditLog records access)
    const j1Subs = await request(app)
      .get('/api/submissions/my')
      .set('Authorization', `Bearer ${j1Token}`);
    expect(j1Subs.status).toBe(200);
    expect(j1Subs.body.data.items).toHaveLength(1);
    expect(j1Subs.body.data.items[0].citizenId).toBeUndefined();
    expect(j1Subs.body.data.items[0].allowJournalistContact).toBe(false);

    const j1Detail = await request(app)
      .get(`/api/submissions/${submissionId}`)
      .set('Authorization', `Bearer ${j1Token}`);
    expect(j1Detail.status).toBe(200);

    const j1Download = await request(app)
      .get(`/api/uploads/${attachmentId}/download-url`)
      .set('Authorization', `Bearer ${j1Token}`);
    expect(j1Download.status).toBe(200);
    expect(j1Download.body.data.downloadUrl).toContain('mock-s3.local');

    const auditAccessCount = await AuditLog.countDocuments({
      action: { $in: ['CONFIDENTIAL_SUBMISSION_ACCESSED', 'CONFIDENTIAL_ATTACHMENT_ACCESSED'] }
    });
    expect(auditAccessCount).toBe(2);
  });
});
