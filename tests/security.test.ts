import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadEnv, type AppEnv } from '../src/config/env';
import { sanitizeMongoPayload } from '../src/utils/sanitize';
import { setupTestEnvironment, teardownTestEnvironment } from './setup';

describe('Security Controls & Config Validation', () => {
  let env: AppEnv;

  beforeAll(async () => {
    env = await setupTestEnvironment();
  });

  afterAll(async () => {
    await teardownTestEnvironment();
  });

  it('sets Helmet security headers and strips x-powered-by', async () => {
    const app = createApp(env);
    const res = await request(app).get('/api/health');

    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('enforces strict CORS origin allowlist', async () => {
    const app = createApp(env);

    const allowedRes = await request(app)
      .get('/api/health')
      .set('Origin', 'http://localhost:3000');
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers['access-control-allow-origin']).toBe('http://localhost:3000');

    const blockedRes = await request(app)
      .get('/api/health')
      .set('Origin', 'https://evil-attacker.example');
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.body.error.code).toBe('CORS_FORBIDDEN');
  });

  it('sanitizes MongoDB operator injection and prototype pollution keys', () => {
    const malicious = JSON.parse(
      '{"mobileNumber":{"$gt":""},"nested":{"a.b":1},"__proto__":{"polluted":true}}'
    );
    const cleaned = sanitizeMongoPayload(malicious);

    expect(cleaned.mobileNumber).toEqual({});
    expect(cleaned.nested).toEqual({});
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects mock OTP mode or missing OPT_SENDER_AUTH_KEY in production config', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        MONGO_URI: 'mongodb://127.0.0.1:27017/localreporters',
        JWT_ACCESS_SECRET: 'prod-secret-that-is-longer-than-thirty-two-chars',
        OTP_PROVIDER_MODE: 'mock'
      })
    ).toThrow(/OTP_PROVIDER_MODE=mock is strictly forbidden in production/);

    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        MONGO_URI: 'mongodb://127.0.0.1:27017/localreporters',
        JWT_ACCESS_SECRET: 'prod-secret-that-is-longer-than-thirty-two-chars',
        OTP_PROVIDER_MODE: 'msg91',
        OPT_SENDER_AUTH_KEY: ''
      })
    ).toThrow(/OPT_SENDER_AUTH_KEY is required in production/);

    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        MONGO_URI: 'mongodb://127.0.0.1:27017/localreporters',
        JWT_ACCESS_SECRET: 'prod-secret-that-is-longer-than-thirty-two-chars',
        OTP_PROVIDER_MODE: 'msg91',
        OPT_SENDER_AUTH_KEY: 'live-msg91-key',
        MSG91_TEMPLATE_ID: 'tpl-123',
        STORAGE_PROVIDER_MODE: 'mock'
      })
    ).toThrow(/STORAGE_PROVIDER_MODE=mock is strictly forbidden in production/);

    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        MONGO_URI: 'mongodb://127.0.0.1:27017/localreporters',
        JWT_ACCESS_SECRET: 'prod-secret-that-is-longer-than-thirty-two-chars',
        OTP_PROVIDER_MODE: 'msg91',
        OPT_SENDER_AUTH_KEY: 'live-msg91-key',
        MSG91_TEMPLATE_ID: 'tpl-123',
        STORAGE_PROVIDER_MODE: 's3',
        AWS_S3_BUCKET: 'prod-bucket',
        FCM_PROVIDER_MODE: 'mock'
      })
    ).toThrow(/FCM_PROVIDER_MODE=mock is strictly forbidden in production/);

    const validProdEnv = loadEnv({
      NODE_ENV: 'production',
      MONGO_URI: 'mongodb://127.0.0.1:27017/localreporters',
      JWT_ACCESS_SECRET: 'prod-secret-that-is-longer-than-thirty-two-chars',
      OTP_PROVIDER_MODE: 'msg91',
      OPT_SENDER_AUTH_KEY: 'live-msg91-key',
      STORAGE_PROVIDER_MODE: 's3',
      AWS_S3_BUCKET: 'prod-bucket',
      FCM_PROVIDER_MODE: 'fcm',
      FIREBASE_PROJECT_ID: 'localreporters-prod',
      FIREBASE_CLIENT_EMAIL: 'firebase@localreporters-prod.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\ntest\\n-----END PRIVATE KEY-----\\n'
    });
    expect(validProdEnv.MSG91_TEMPLATE_ID).toBe('');
  });

  it('returns structured 404 for unknown routes', async () => {
    const app = createApp(env);
    const res = await request(app).get('/api/non-existent');

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
  });
});
