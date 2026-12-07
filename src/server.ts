import type http from 'node:http';
import { createApp } from './app';
import { connectDatabase, disconnectDatabase } from './config/database';
import { getEnv } from './config/env';
import { attachSocketServer, closeSocketServer } from './realtime/socket';
import { logger } from './utils/logger';

let server: http.Server | null = null;
let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info({ signal }, 'Graceful shutdown initiated');

  await closeSocketServer();

  if (server) {
    await new Promise<void>((resolve) => {
      server?.close(() => resolve());
    });
  }

  await disconnectDatabase();
  process.exit(0);
}

async function bootstrap(): Promise<void> {
  const env = getEnv();
  await connectDatabase(env.MONGO_URI);

  const app = createApp(env);
  server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'LocalReporters API server listening');
  });
  attachSocketServer(server, env);

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logger.fatal({ err }, 'Failed to start LocalReporters API server');
  process.exit(1);
});
