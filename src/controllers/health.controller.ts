import type { Request, Response } from 'express';
import { isDatabaseReady } from '../config/database';

export async function getHealth(_req: Request, res: Response): Promise<void> {
  const dbReady = isDatabaseReady();
  const statusCode = dbReady ? 200 : 503;

  res.status(statusCode).json({
    success: dbReady,
    data: {
      service: 'localreporters-backend',
      version: '0.9.0',
      status: dbReady ? 'ok' : 'degraded',
      database: dbReady ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString()
    }
  });
}
