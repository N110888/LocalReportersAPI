import { connectDatabase, disconnectDatabase } from '../config/database';
import { getEnv } from '../config/env';
import { User } from '../models';
import { logger } from '../utils/logger';
import { maskMobile, normalizeIndianMobile } from '../utils/sanitize';

async function bootstrapAdmin(): Promise<void> {
  const rawMobile = process.env.ADMIN_MOBILE_NUMBER;
  if (!rawMobile) {
    throw new Error(
      'ADMIN_MOBILE_NUMBER environment variable is required (e.g. ADMIN_MOBILE_NUMBER=9876543210 npm run seed:admin)'
    );
  }

  const mobileNumber = normalizeIndianMobile(rawMobile);
  if (!mobileNumber) {
    throw new Error('ADMIN_MOBILE_NUMBER must be a valid 10-digit Indian mobile number');
  }

  const fullName = (process.env.ADMIN_FULL_NAME || 'Platform Administrator').trim();
  const env = getEnv();
  await connectDatabase(env.MONGO_URI);

  const user = await User.findOneAndUpdate(
    { mobileNumber },
    {
      $set: {
        role: 'admin',
        accountStatus: 'active',
        mobileVerified: true,
        fullName
      },
      $setOnInsert: {
        countryCode: env.OTP_COUNTRY_CODE
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  logger.info(
    { userId: String(user._id), mobile: maskMobile(mobileNumber), role: user.role },
    'Admin user bootstrapped'
  );
  await disconnectDatabase();
}

bootstrapAdmin().catch(async (err) => {
  logger.error({ err }, 'Failed to bootstrap admin user');
  await disconnectDatabase();
  process.exit(1);
});
