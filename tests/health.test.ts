import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { AppEnv } from '../src/config/env';
import { setupTestEnvironment, teardownTestEnvironment } from './setup';

describe('Health API', () => {
  let env: AppEnv;

  beforeAll(async () => {
    env = await setupTestEnvironment();
  });

  afterAll(async () => {
    await teardownTestEnvironment();
  });

  it('returns 200 and connected database status', async () => {
    const app = createApp(env);
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      service: 'localreporters-backend',
      version: '0.9.0',
      status: 'ok',
      database: 'connected'
    });
  });
});
