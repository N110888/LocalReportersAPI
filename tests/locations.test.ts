import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { AppEnv } from '../src/config/env';
import { Location } from '../src/models';
import { seedLocations } from '../src/seeds/seedLocations';
import { setupTestEnvironment, teardownTestEnvironment } from './setup';

describe('Geographic Master Data & Locations API', () => {
  let env: AppEnv;

  beforeAll(async () => {
    env = await setupTestEnvironment();
    await seedLocations();
    // Run twice to verify idempotency
    await seedLocations();
  });

  afterAll(async () => {
    await teardownTestEnvironment();
  });

  it('seeds Andhra Pradesh (26 districts) and Telangana (33 districts) idempotently', async () => {
    const statesCount = await Location.countDocuments({ type: 'state' });
    expect(statesCount).toBe(2);

    const ap = await Location.findOne({ code: 'IN-AP' }).lean();
    const tg = await Location.findOne({ code: 'IN-TG' }).lean();
    expect(ap).toBeTruthy();
    expect(tg).toBeTruthy();

    const apDistricts = await Location.countDocuments({ type: 'district', stateId: ap?._id });
    const tgDistricts = await Location.countDocuments({ type: 'district', stateId: tg?._id });

    expect(apDistricts).toBe(26);
    expect(tgDistricts).toBe(33);
  });

  it('supports cascading hierarchy queries from State -> District -> Constituency -> Mandal -> Village', async () => {
    const app = createApp(env);

    const statesRes = await request(app).get('/api/locations/states');
    expect(statesRes.status).toBe(200);
    expect(statesRes.body.data.items).toHaveLength(2);

    const apState = statesRes.body.data.items.find((s: { code: string }) => s.code === 'IN-AP');
    expect(apState).toBeDefined();

    const districtsRes = await request(app).get(`/api/locations/districts?stateId=${apState.id}`);
    expect(districtsRes.status).toBe(200);
    expect(districtsRes.body.data.items).toHaveLength(26);

    const guntur = districtsRes.body.data.items.find((d: { name: string }) => d.name === 'Guntur');
    expect(guntur).toBeDefined();

    const constituenciesRes = await request(app).get(
      `/api/locations/constituencies?districtId=${guntur.id}`
    );
    expect(constituenciesRes.status).toBe(200);
    expect(constituenciesRes.body.data.items.length).toBeGreaterThanOrEqual(2);

    const mangalagiriConst = constituenciesRes.body.data.items.find(
      (c: { name: string }) => c.name === 'Mangalagiri'
    );
    const mandalsRes = await request(app).get(
      `/api/locations/mandals?constituencyId=${mangalagiriConst.id}`
    );
    expect(mandalsRes.status).toBe(200);
    expect(mandalsRes.body.data.items).toHaveLength(1);

    const mandalId = mandalsRes.body.data.items[0].id;
    const villagesRes = await request(app).get(`/api/locations/villages?mandalId=${mandalId}`);
    expect(villagesRes.status).toBe(200);
    expect(villagesRes.body.data.items.length).toBeGreaterThanOrEqual(2);

    const villageId = villagesRes.body.data.items[0].id;
    const detailRes = await request(app).get(`/api/locations/${villageId}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.ancestors.map((a: { type: string }) => a.type)).toEqual([
      'state',
      'district',
      'constituency',
      'mandal'
    ]);
  });

  it('escapes regex metacharacters safely in location search', async () => {
    const app = createApp(env);

    const normalRes = await request(app).get('/api/locations/search?q=Hyderabad');
    expect(normalRes.status).toBe(200);
    expect(normalRes.body.data.items.length).toBeGreaterThanOrEqual(1);

    const mandalPrefixRes = await request(app).get('/api/locations/search?q=M&type=mandal');
    expect(mandalPrefixRes.status).toBe(200);
    expect(mandalPrefixRes.body.data.items.length).toBeGreaterThanOrEqual(1);
    expect(
      mandalPrefixRes.body.data.items.every((item: { type: string }) => item.type === 'mandal')
    ).toBe(true);

    const regexPayloadRes = await request(app).get('/api/locations/search?q=.*%2B%3F');
    expect(regexPayloadRes.status).toBe(200);
    expect(regexPayloadRes.body.data.items).toEqual([]);
  });
});
