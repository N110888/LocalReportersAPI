import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { MongoClient, type AnyBulkWriteOperation, type Document, type ObjectId } from 'mongodb';
import mongoose from 'mongoose';
import { getEnv } from '../config/env';
import type { LocationLevel } from '../constants/locations';
import { Location } from '../models';
import { logger } from '../utils/logger';

const BATCH_SIZE = 10000;

async function withRetry<T>(label: string, fn: () => Promise<T>, maxAttempts = 5): Promise<T> {
  let attempt = 0;
  while (true) {
    attempt += 1;
    try {
      return await fn();
    } catch (err) {
      const code = (err as { code?: number })?.code;
      const errName = err instanceof Error ? err.name : '';
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        errName.includes('MongoNetwork') ||
        msg.includes('ECONNRESET') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('EPIPE') ||
        msg.includes('timed out') ||
        msg.includes('MongoNetwork') ||
        msg.includes('Topology is closed') ||
        code === 11600;
      if (!isTransient || attempt >= maxAttempts) {
        throw err;
      }
      const delayMs = attempt * 1500;
      logger.warn({ label, attempt, delayMs, message: msg }, 'Transient MongoDB error, retrying');
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

const KNOWN_INDIAN_STATE_CODES: Record<string, string> = {
  'andaman & nicobar islands': 'IN-AN',
  'andhra pradesh': 'IN-AP',
  'arunachal pradesh': 'IN-AR',
  assam: 'IN-AS',
  bihar: 'IN-BR',
  chandigarh: 'IN-CH',
  chhattisgarh: 'IN-CG',
  chattisgarh: 'IN-CG',
  'dadra & nagar haveli': 'IN-DN',
  'daman & diu': 'IN-DD',
  delhi: 'IN-DL',
  goa: 'IN-GA',
  gujarat: 'IN-GJ',
  haryana: 'IN-HR',
  'himachal pradesh': 'IN-HP',
  'jammu & kashmir': 'IN-JK',
  jharkhand: 'IN-JH',
  karnataka: 'IN-KA',
  kerala: 'IN-KL',
  ladakh: 'IN-LA',
  lakshadweep: 'IN-LD',
  'madhya pradesh': 'IN-MP',
  maharashtra: 'IN-MH',
  manipur: 'IN-MN',
  meghalaya: 'IN-ML',
  mizoram: 'IN-MZ',
  nagaland: 'IN-NL',
  odisha: 'IN-OD',
  pondicherry: 'IN-PY',
  puducherry: 'IN-PY',
  punjab: 'IN-PB',
  rajasthan: 'IN-RJ',
  sikkim: 'IN-SK',
  'tamil nadu': 'IN-TN',
  telangana: 'IN-TG',
  tripura: 'IN-TR',
  'uttar pradesh': 'IN-UP',
  uttarakhand: 'IN-UK',
  'west bengal': 'IN-WB'
};

interface MeeBuddyStateDoc extends Document {
  _id: ObjectId;
  name?: string;
  status?: string;
}

interface MeeBuddyDistrictDoc extends Document {
  _id: ObjectId;
  name?: string;
  state?: ObjectId;
  status?: string;
}

interface MeeBuddyConstituencyDoc extends Document {
  _id: ObjectId;
  name?: string;
  district?: ObjectId;
  isoldconst?: boolean;
  status?: string;
}

interface MeeBuddyMandalDoc extends Document {
  _id: ObjectId;
  name?: string;
  district?: ObjectId;
  constituency?: ObjectId;
  status?: string;
}

interface MeeBuddyVillageDoc extends Document {
  _id: ObjectId;
  name?: string;
  mandal?: ObjectId;
  status?: string;
}

interface IndexedMandalMeta {
  stateId: ObjectId;
  districtId: ObjectId;
  constituencyId?: ObjectId;
  ancestors: ObjectId[];
  isActive: boolean;
}

function toSlug(name: string, fallbackId: ObjectId): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || String(fallbackId).toLowerCase();
}

function buildUniqueCode(prefix: string, name: string, id: ObjectId): string {
  const shortSlug = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);
  const idSuffix = String(id).slice(-6).toUpperCase();
  return shortSlug ? `${prefix}_${shortSlug}_${idSuffix}` : `${prefix}_${idSuffix}`;
}

async function dropCollectionIfExists(
  db: ReturnType<MongoClient['db']>,
  name: string
): Promise<void> {
  const exists = await withRetry(`check ${name} exists`, () =>
    db.listCollections({ name }).hasNext()
  );
  if (exists) {
    await withRetry(`drop ${name}`, () => db.collection(name).drop());
    logger.info({ collectionName: name }, 'Dropped existing target collection');
  }
}

function resolveStateFilter(): Set<string> | null {
  const arg = process.argv.find((a) => a.startsWith('--states='));
  if (!arg) return null;
  const list = arg
    .slice('--states='.length)
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (list.length === 0) {
    throw new Error('--states= must include at least one state name');
  }
  return new Set(list);
}

function resolveSourceMongoUri(): string {
  if (process.env.MEEBUDDY_MONGO_URI?.trim()) {
    return process.env.MEEBUDDY_MONGO_URI.trim();
  }

  const argEnv = process.argv.find((arg) => arg.startsWith('--source-env='));
  const defaultMeeBuddyEnv = path.resolve(
    process.cwd(),
    '../../meebuddy/MeeNewsAppApi/.env'
  );
  const envPath = argEnv ? path.resolve(argEnv.slice('--source-env='.length)) : defaultMeeBuddyEnv;

  if (!fs.existsSync(envPath)) {
    throw new Error(
      `Source MeeBuddy .env not found at ${envPath}. Pass MEEBUDDY_MONGO_URI or --source-env=<path>.`
    );
  }

  const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  const raw = (parsed.MONGO_CONNECTION_STRING || parsed.MONGO_URI || parsed.MONGODB_URI || '').trim();
  if (!raw) {
    throw new Error(`No MONGO_CONNECTION_STRING or MONGO_URI found in ${envPath}`);
  }
  return raw;
}

async function copyRawCollection(
  sourceDb: ReturnType<MongoClient['db']>,
  targetDb: ReturnType<MongoClient['db']>,
  collectionName: string
): Promise<number> {
  const sourceCol = sourceDb.collection(collectionName);
  const targetCol = targetDb.collection(collectionName);

  const [sourceCount, targetCount] = await Promise.all([
    withRetry(`count source ${collectionName}`, () => sourceCol.countDocuments()),
    withRetry(`count target ${collectionName}`, () => targetCol.countDocuments())
  ]);

  if (sourceCount > 0 && targetCount === sourceCount && !process.argv.includes('--force-raw')) {
    logger.info({ collectionName, count: targetCount }, 'Raw collection already complete; skipping');
    return targetCount;
  }

  let lastId: ObjectId | null = null;
  let copied = 0;

  if (process.argv.includes('--resume-raw') && targetCount > 0) {
    const latest = await targetCol
      .find({}, { projection: { _id: 1 } })
      .sort({ _id: -1 })
      .limit(1)
      .next();
    if (latest?._id) {
      lastId = latest._id as ObjectId;
      copied = targetCount;
      logger.info({ collectionName, targetCount }, 'Resuming raw collection copy');
    }
  } else if (targetCount > 0) {
    await withRetry(`clear target ${collectionName}`, () => targetCol.deleteMany({}));
  }

  let lastLoggedAt = copied;

  while (true) {
    const filter: Record<string, unknown> = lastId ? { _id: { $gt: lastId } } : {};
    const docs: Document[] = await withRetry(`fetch ${collectionName}`, () =>
      sourceCol.find(filter).sort({ _id: 1 }).limit(BATCH_SIZE).toArray()
    );

    if (docs.length === 0) break;

    await withRetry(`insert ${collectionName}`, () =>
      targetCol.insertMany(docs, { ordered: false })
    );

    lastId = docs[docs.length - 1]._id as ObjectId;
    copied += docs.length;

    if (copied - lastLoggedAt >= 50000) {
      lastLoggedAt = copied;
      logger.info({ collectionName, copied }, 'Raw collection copy progress');
    }
  }

  logger.info({ collectionName, copied }, 'Copied raw MeeBuddy collection');
  return copied;
}

async function flushLocationBatch(
  targetDb: ReturnType<MongoClient['db']>,
  batch: Document[],
  useUpsert: boolean
): Promise<void> {
  if (batch.length === 0) return;
  const col = targetDb.collection('locations');

  if (!useUpsert) {
    await withRetry('insert locations', () => col.insertMany(batch, { ordered: false }));
    return;
  }

  const ops: AnyBulkWriteOperation<Document>[] = batch.map((doc) => ({
    replaceOne: {
      filter: { _id: doc._id },
      replacement: doc,
      upsert: true
    }
  }));
  await withRetry('bulkWrite locations', () => col.bulkWrite(ops, { ordered: false }));
}

export async function importMeebuddyLocations(): Promise<void> {
  const env = getEnv();
  const sourceUri = resolveSourceMongoUri();
  const targetUri = env.MONGO_URI;

  if (sourceUri === targetUri) {
    throw new Error('Source and target MongoDB URIs must not be identical');
  }

  const clientOptions = {
    maxPoolSize: 4,
    retryWrites: true,
    socketTimeoutMS: 120000,
    serverSelectionTimeoutMS: 20000
  };
  const sourceClient = new MongoClient(sourceUri, clientOptions);
  const targetClient = new MongoClient(targetUri, clientOptions);

  try {
    await Promise.all([sourceClient.connect(), targetClient.connect()]);
    const sourceDb = sourceClient.db();
    const targetDb = targetClient.db();

    logger.info(
      { sourceDb: sourceDb.databaseName, targetDb: targetDb.databaseName },
      'Connected to source MeeBuddy DB and target LocalReporters DB'
    );

    if (process.argv.includes('--sync-indexes-only')) {
      await mongoose.connect(targetUri);
      await Location.syncIndexes();
      await mongoose.disconnect();
      logger.info('Synced Location indexes');
      return;
    }

    const copyRaw = !process.argv.includes('--locations-only');
    const includeRawVillages = process.argv.includes('--include-raw-villages');
    const stateFilter = resolveStateFilter();

    if (copyRaw && !stateFilter) {
      const rawCollections = ['states', 'districts', 'constituencies', 'mandals'];
      if (includeRawVillages) {
        // Raw 855k villages (~204 MB logical+index) pushes Atlas M0 (512 MB) over quota alongside locations
        rawCollections.push('villages');
      }
      for (const collectionName of rawCollections) {
        await copyRawCollection(sourceDb, targetDb, collectionName);
      }
    }

    const existingLocations = await targetDb.collection('locations').countDocuments();
    const shouldReplaceLocations =
      existingLocations === 0 ||
      Boolean(stateFilter) ||
      process.argv.includes('--replace-locations');

    if (shouldReplaceLocations && existingLocations > 0) {
      await dropCollectionIfExists(targetDb, 'locations');
    }

    const useUpsert = !shouldReplaceLocations && existingLocations > 0;
    const now = new Date();

    const stateActiveMap = new Map<string, boolean>();
    const districtMetaMap = new Map<string, { stateId: ObjectId; isActive: boolean }>();
    const constituencyMetaMap = new Map<
      string,
      { stateId: ObjectId; districtId: ObjectId; isActive: boolean }
    >();
    const mandalMetaMap = new Map<string, IndexedMandalMeta>();

    const usedCodes = new Set<string>();
    const makeLocationDoc = (params: {
      _id: ObjectId;
      code: string;
      name: string;
      type: LocationLevel;
      parentId: ObjectId | null;
      stateId?: ObjectId;
      districtId?: ObjectId;
      constituencyId?: ObjectId;
      mandalId?: ObjectId;
      ancestors: ObjectId[];
      isActive: boolean;
    }): Document => {
      let code = params.code.toUpperCase();
      if (usedCodes.has(code)) {
        code = `${code}_${String(params._id).slice(-4).toUpperCase()}`;
      }
      usedCodes.add(code);

      return {
        _id: params._id,
        code,
        name: params.name,
        slug: toSlug(params.name, params._id),
        type: params.type,
        parentId: params.parentId,
        ...(params.stateId ? { stateId: params.stateId } : {}),
        ...(params.districtId ? { districtId: params.districtId } : {}),
        ...(params.constituencyId ? { constituencyId: params.constituencyId } : {}),
        ...(params.mandalId ? { mandalId: params.mandalId } : {}),
        ancestors: params.ancestors,
        isActive: params.isActive,
        createdAt: now,
        updatedAt: now
      };
    };

    const allRawStates = await withRetry('fetch states', () =>
      sourceDb.collection<MeeBuddyStateDoc>('states').find({}).toArray()
    );
    const rawStates = stateFilter
      ? allRawStates.filter((s) => stateFilter.has((s.name || '').trim().toLowerCase()))
      : allRawStates;

    if (stateFilter && rawStates.length === 0) {
      throw new Error(`No states matched --states filter: ${Array.from(stateFilter).join(', ')}`);
    }

    const selectedStateIds = rawStates.map((s) => s._id);
    const stateDocs: Document[] = [];
    for (const s of rawStates) {
      const name = (s.name || '').trim();
      if (!name) continue;
      const lower = name.toLowerCase();
      const isActive = lower !== 'arizona' && s.status !== 'deleted';
      stateActiveMap.set(String(s._id), isActive);
      const code = KNOWN_INDIAN_STATE_CODES[lower] || buildUniqueCode('ST', name, s._id);
      stateDocs.push(
        makeLocationDoc({
          _id: s._id,
          code,
          name,
          type: 'state',
          parentId: null,
          ancestors: [],
          isActive
        })
      );
    }
    await flushLocationBatch(targetDb, stateDocs, useUpsert);
    logger.info({ count: stateDocs.length }, 'Populated state locations');

    const rawDistricts = await withRetry('fetch districts', () =>
      sourceDb
        .collection<MeeBuddyDistrictDoc>('districts')
        .find(stateFilter ? { state: { $in: selectedStateIds } } : {})
        .toArray()
    );
    const selectedDistrictIds = rawDistricts.map((d) => d._id);
    const districtDocs: Document[] = [];
    for (const d of rawDistricts) {
      const name = (d.name || '').trim();
      if (!name || !d.state) continue;
      const stateActive = stateActiveMap.get(String(d.state));
      if (stateActive === undefined) continue;
      const isActive = stateActive && d.status !== 'deleted';
      districtMetaMap.set(String(d._id), { stateId: d.state, isActive });
      districtDocs.push(
        makeLocationDoc({
          _id: d._id,
          code: buildUniqueCode('DIST', name, d._id),
          name,
          type: 'district',
          parentId: d.state,
          stateId: d.state,
          ancestors: [d.state],
          isActive
        })
      );
    }
    await flushLocationBatch(targetDb, districtDocs, useUpsert);
    logger.info({ count: districtDocs.length }, 'Populated district locations');

    const rawConstituencies = await withRetry('fetch constituencies', () =>
      sourceDb
        .collection<MeeBuddyConstituencyDoc>('constituencies')
        .find(stateFilter ? { district: { $in: selectedDistrictIds } } : {})
        .toArray()
    );
    const constituencyDocs: Document[] = [];
    for (const c of rawConstituencies) {
      const name = (c.name || '').trim();
      if (!name || !c.district) continue;
      const distMeta = districtMetaMap.get(String(c.district));
      if (!distMeta) continue;
      const isActive = distMeta.isActive && !c.isoldconst && c.status !== 'deleted';
      constituencyMetaMap.set(String(c._id), {
        stateId: distMeta.stateId,
        districtId: c.district,
        isActive
      });
      constituencyDocs.push(
        makeLocationDoc({
          _id: c._id,
          code: buildUniqueCode('CON', name, c._id),
          name,
          type: 'constituency',
          parentId: c.district,
          stateId: distMeta.stateId,
          districtId: c.district,
          ancestors: [distMeta.stateId, c.district],
          isActive
        })
      );
    }
    await flushLocationBatch(targetDb, constituencyDocs, useUpsert);
    logger.info({ count: constituencyDocs.length }, 'Populated constituency locations');

    const rawMandals = await withRetry('fetch mandals', () =>
      sourceDb
        .collection<MeeBuddyMandalDoc>('mandals')
        .find(stateFilter ? { district: { $in: selectedDistrictIds } } : {})
        .toArray()
    );
    const mandalDocs: Document[] = [];
    for (const m of rawMandals) {
      const name = (m.name || '').trim();
      if (!name || !m.district) continue;
      const distMeta = districtMetaMap.get(String(m.district));
      if (!distMeta) continue;

      const constMeta = m.constituency
        ? constituencyMetaMap.get(String(m.constituency))
        : undefined;
      const constituencyId = constMeta ? m.constituency : undefined;
      const ancestors = constituencyId
        ? [distMeta.stateId, m.district, constituencyId]
        : [distMeta.stateId, m.district];
      const isActive = distMeta.isActive && m.status !== 'deleted';

      mandalMetaMap.set(String(m._id), {
        stateId: distMeta.stateId,
        districtId: m.district,
        constituencyId,
        ancestors,
        isActive
      });

      mandalDocs.push(
        makeLocationDoc({
          _id: m._id,
          code: buildUniqueCode('MND', name, m._id),
          name,
          type: 'mandal',
          parentId: constituencyId ?? m.district,
          stateId: distMeta.stateId,
          districtId: m.district,
          constituencyId,
          ancestors,
          isActive
        })
      );
    }
    for (let i = 0; i < mandalDocs.length; i += BATCH_SIZE) {
      await flushLocationBatch(targetDb, mandalDocs.slice(i, i + BATCH_SIZE), useUpsert);
    }
    logger.info({ count: mandalDocs.length }, 'Populated mandal locations');

    if (copyRaw && stateFilter) {
      const replaceRaw = async (name: string, docs: Document[]) => {
        await dropCollectionIfExists(targetDb, name);
        const col = targetDb.collection(name);
        for (let i = 0; i < docs.length; i += BATCH_SIZE) {
          await withRetry(`insert filtered ${name}`, () =>
            col.insertMany(docs.slice(i, i + BATCH_SIZE), { ordered: false })
          );
        }
        logger.info({ collectionName: name, copied: docs.length }, 'Replaced filtered raw collection');
      };

      await replaceRaw('states', rawStates);
      await replaceRaw('districts', rawDistricts);
      await replaceRaw('constituencies', rawConstituencies);
      await replaceRaw('mandals', rawMandals);
      if (includeRawVillages) {
        await dropCollectionIfExists(targetDb, 'villages');
      }
    }

    logger.info(
      { mandalCount: mandalMetaMap.size, stateFiltered: Boolean(stateFilter) },
      'Scanning source villages collection'
    );

    let lastVillageId: ObjectId | null = null;
    let scannedVillages = 0;
    let villageCount = 0;
    let rawVillageCount = 0;
    let lastVillageLoggedAt = 0;
    let skippedVillages = 0;
    const villageSourceCol = (
      copyRaw && includeRawVillages && !stateFilter ? targetDb : sourceDb
    ).collection<MeeBuddyVillageDoc>('villages');
    const scanPageSize = stateFilter ? 25000 : BATCH_SIZE;

    while (true) {
      const filter: Record<string, unknown> = lastVillageId ? { _id: { $gt: lastVillageId } } : {};
      const queryOpts =
        copyRaw && includeRawVillages && stateFilter
          ? undefined
          : { projection: { _id: 1, name: 1, mandal: 1, status: 1 } };
      const page: MeeBuddyVillageDoc[] = await withRetry('fetch villages page for locations', () =>
        villageSourceCol
          .find(filter, queryOpts)
          .sort({ _id: 1 })
          .limit(scanPageSize)
          .toArray()
      );

      if (page.length === 0) break;

      const rawVillageBatch: MeeBuddyVillageDoc[] = [];
      const villageBatch: Document[] = [];
      for (const v of page) {
        scannedVillages += 1;
        const mMeta = v.mandal ? mandalMetaMap.get(String(v.mandal)) : undefined;
        if (!mMeta) {
          if (!stateFilter) skippedVillages += 1;
          continue;
        }
        if (copyRaw && includeRawVillages && stateFilter) {
          rawVillageBatch.push(v);
        }
        const name = (v.name || '').trim();
        if (!name || !v.mandal) {
          skippedVillages += 1;
          continue;
        }
        const isActive = mMeta.isActive && v.status !== 'deleted';

        villageBatch.push(
          makeLocationDoc({
            _id: v._id,
            code: buildUniqueCode('VLG', name, v._id),
            name,
            type: 'village_town',
            parentId: v.mandal,
            stateId: mMeta.stateId,
            districtId: mMeta.districtId,
            constituencyId: mMeta.constituencyId,
            mandalId: v.mandal,
            ancestors: [...mMeta.ancestors, v.mandal],
            isActive
          })
        );
      }

      if (rawVillageBatch.length > 0) {
        for (let i = 0; i < rawVillageBatch.length; i += BATCH_SIZE) {
          const slice = rawVillageBatch.slice(i, i + BATCH_SIZE);
          await withRetry('insert filtered raw villages', () =>
            targetDb.collection('villages').insertMany(slice, { ordered: false })
          );
          rawVillageCount += slice.length;
        }
      }

      if (villageBatch.length > 0) {
        for (let i = 0; i < villageBatch.length; i += BATCH_SIZE) {
          const slice = villageBatch.slice(i, i + BATCH_SIZE);
          await flushLocationBatch(targetDb, slice, useUpsert);
          villageCount += slice.length;
        }
      }

      lastVillageId = page[page.length - 1]._id;

      if (scannedVillages - lastVillageLoggedAt >= 100000) {
        lastVillageLoggedAt = scannedVillages;
        logger.info({ scannedVillages, villageCount, rawVillageCount }, 'Village migration progress');
      }
    }
    logger.info(
      { scannedVillages, villageCount, rawVillageCount, skippedVillages },
      'Populated village_town locations'
    );

    // Sync Mongoose Location indexes after bulk load for fast indexing
    await mongoose.connect(targetUri);
    await Location.syncIndexes();
    await mongoose.disconnect();
    logger.info('Synced Location indexes');
  } finally {
    await Promise.allSettled([sourceClient.close(), targetClient.close()]);
  }
}

if (require.main === module) {
  importMeebuddyLocations()
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      logger.error({ err }, 'Failed to import MeeBuddy locations');
      process.exit(1);
    });
}
