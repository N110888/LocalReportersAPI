import type mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/database';
import { getEnv } from '../config/env';
import type { LocationLevel } from '../constants/locations';
import { Location } from '../models';
import { logger } from '../utils/logger';
import { INITIAL_LOCATIONS_SEED, type StateSeed } from './locations.data';
import { EXPANSION_STATES_SEED } from './locationsExpansion.data';

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function upsertLocation(params: {
  code: string;
  name: string;
  type: LocationLevel;
  parentId: mongoose.Types.ObjectId | null;
  stateId?: mongoose.Types.ObjectId;
  districtId?: mongoose.Types.ObjectId;
  constituencyId?: mongoose.Types.ObjectId;
  mandalId?: mongoose.Types.ObjectId;
  ancestors: mongoose.Types.ObjectId[];
}): Promise<mongoose.Types.ObjectId> {
  const doc = await Location.findOneAndUpdate(
    { code: params.code.toUpperCase() },
    {
      $set: {
        name: params.name,
        slug: toSlug(params.name),
        type: params.type,
        parentId: params.parentId,
        stateId: params.stateId,
        districtId: params.districtId,
        constituencyId: params.constituencyId,
        mandalId: params.mandalId,
        ancestors: params.ancestors,
        isActive: true
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).select('_id');

  return doc._id as mongoose.Types.ObjectId;
}

export async function seedStateList(
  states: StateSeed[]
): Promise<{ totalUpserted: number }> {
  let totalUpserted = 0;

  for (const state of states) {
    const stateId = await upsertLocation({
      code: state.code,
      name: state.name,
      type: 'state',
      parentId: null,
      ancestors: []
    });
    totalUpserted += 1;

    for (const district of state.districts) {
      const districtId = await upsertLocation({
        code: district.code,
        name: district.name,
        type: 'district',
        parentId: stateId,
        stateId,
        ancestors: [stateId]
      });
      totalUpserted += 1;

      for (const constituency of district.constituencies ?? []) {
        const constituencyId = await upsertLocation({
          code: constituency.code,
          name: constituency.name,
          type: 'constituency',
          parentId: districtId,
          stateId,
          districtId,
          ancestors: [stateId, districtId]
        });
        totalUpserted += 1;

        for (const mandal of constituency.mandals ?? []) {
          const mandalId = await upsertLocation({
            code: mandal.code,
            name: mandal.name,
            type: 'mandal',
            parentId: constituencyId,
            stateId,
            districtId,
            constituencyId,
            ancestors: [stateId, districtId, constituencyId]
          });
          totalUpserted += 1;

          for (const village of mandal.villages ?? []) {
            await upsertLocation({
              code: village.code,
              name: village.name,
              type: 'village_town',
              parentId: mandalId,
              stateId,
              districtId,
              constituencyId,
              mandalId,
              ancestors: [stateId, districtId, constituencyId, mandalId]
            });
            totalUpserted += 1;
          }
        }
      }
    }
  }

  return { totalUpserted };
}

export async function seedLocations(): Promise<{ totalUpserted: number }> {
  return seedStateList(INITIAL_LOCATIONS_SEED);
}

export async function seedExpansionLocations(): Promise<{ totalUpserted: number }> {
  return seedStateList(EXPANSION_STATES_SEED);
}

if (require.main === module) {
  (async () => {
    const env = getEnv();
    await connectDatabase(env.MONGO_URI);
    const includeExpansion = process.argv.includes('--all-india');
    const base = await seedLocations();
    const expansion = includeExpansion
      ? await seedExpansionLocations()
      : { totalUpserted: 0 };
    logger.info(
      {
        baseUpserted: base.totalUpserted,
        expansionUpserted: expansion.totalUpserted
      },
      'Geographic master data seeded'
    );
    await disconnectDatabase();
    process.exit(0);
  })().catch(async (err) => {
    logger.error({ err }, 'Failed to seed geographic master data');
    await disconnectDatabase();
    process.exit(1);
  });
}
