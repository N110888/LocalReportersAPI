import mongoose from 'mongoose';
import { resetLocationCache } from '../services/location.service';
import { logger } from '../utils/logger';

export async function connectDatabase(mongoUri: string): Promise<typeof mongoose> {
  mongoose.set('strictQuery', true);

  const connection = await mongoose.connect(mongoUri, {
    autoIndex: process.env.NODE_ENV !== 'production',
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 30000
  });

  logger.info(
    { dbName: connection.connection.name, host: connection.connection.host },
    'Connected to MongoDB'
  );
  return connection;
}

export async function disconnectDatabase(): Promise<void> {
  resetLocationCache();
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    logger.info('Disconnected from MongoDB');
  }
}

export function isDatabaseReady(): boolean {
  return mongoose.connection.readyState === 1;
}
