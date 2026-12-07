import { connectDatabase, disconnectDatabase } from '../config/database';
import { getEnv } from '../config/env';
import { Organization } from '../models';
import { logger } from '../utils/logger';
import { INITIAL_ORGANIZATIONS_SEED } from './organizations.data';

export async function seedOrganizations(): Promise<{ totalUpserted: number }> {
  let totalUpserted = 0;

  for (const org of INITIAL_ORGANIZATIONS_SEED) {
    await Organization.findOneAndUpdate(
      { slug: org.slug },
      {
        $set: {
          name: org.name,
          mediaType: org.mediaType,
          website: org.website,
          isVerified: org.isVerified,
          isActive: true
        }
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    totalUpserted += 1;
  }

  return { totalUpserted };
}

if (require.main === module) {
  (async () => {
    const env = getEnv();
    await connectDatabase(env.MONGO_URI);
    const result = await seedOrganizations();
    logger.info(result, 'Organizations master data seeded');
    await disconnectDatabase();
    process.exit(0);
  })().catch(async (err) => {
    logger.error({ err }, 'Failed to seed organizations');
    await disconnectDatabase();
    process.exit(1);
  });
}
