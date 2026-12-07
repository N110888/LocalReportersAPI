import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../src/config/database';
import { loadEnv, resetEnvCache, type AppEnv } from '../src/config/env';

let mongodProcess: ChildProcess | null = null;
let tempDbDir: string | null = null;
let testEnv: AppEnv | null = null;

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        const { port } = addr;
        server.close(() => resolve(port));
      } else {
        server.close(() => reject(new Error('Failed to allocate port')));
      }
    });
  });
}

function startMongod(port: number, dbPath: string): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const mongodBin = process.env.MONGOD_BIN || '/opt/homebrew/bin/mongod';
    const child = spawn(
      mongodBin,
      ['--port', String(port), '--dbpath', dbPath, '--bind_ip', '127.0.0.1', '--quiet'],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let settled = false;
    let output = '';

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error(`mongod failed to start within timeout. Output: ${output}`));
      }
    }, 15000);

    const onData = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      output += text;
      if (!settled && text.includes('Waiting for connections')) {
        settled = true;
        clearTimeout(timer);
        resolve(child);
      }
    };

    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`mongod exited early with code ${code}. Output: ${output}`));
      }
    });
  });
}

export async function setupTestEnvironment(): Promise<AppEnv> {
  const port = await getFreePort();
  tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localreporters-mongo-'));
  mongodProcess = await startMongod(port, tempDbDir);

  const mongoUri = `mongodb://127.0.0.1:${port}/localreporters_test`;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'silent';
  process.env.MONGO_URI = mongoUri;
  process.env.CORS_ORIGINS = 'http://localhost:3000,http://localhost:3001';
  process.env.JWT_ACCESS_SECRET = 'test-access-secret-must-be-at-least-32-chars-long';
  process.env.JWT_ACCESS_EXPIRES_IN = '15m';
  process.env.JWT_REFRESH_EXPIRES_DAYS = '30';
  process.env.OTP_PROVIDER_MODE = 'mock';
  process.env.OPT_SENDER_AUTH_KEY = 'test-msg91-auth-key';
  process.env.MSG91_TEMPLATE_ID = 'test-msg91-template';
  process.env.OTP_RESEND_COOLDOWN_SECONDS = '60';
  process.env.OTP_MAX_SEND_PER_WINDOW = '5';
  process.env.OTP_MAX_VERIFY_ATTEMPTS = '3';
  process.env.OTP_LOCKOUT_MINUTES = '15';
  process.env.STORAGE_PROVIDER_MODE = 'mock';
  process.env.AWS_REGION = 'ap-south-1';
  process.env.AWS_S3_BUCKET = 'localreporters-test-bucket';
  process.env.FCM_PROVIDER_MODE = 'mock';

  resetEnvCache();
  testEnv = loadEnv(process.env);
  await connectDatabase(mongoUri);
  return testEnv;
}

export async function clearTestDatabase(): Promise<void> {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
}

export async function teardownTestEnvironment(): Promise<void> {
  await disconnectDatabase();
  if (mongodProcess) {
    await new Promise<void>((resolve) => {
      const proc = mongodProcess;
      if (!proc) {
        resolve();
        return;
      }
      proc.once('exit', () => resolve());
      proc.kill('SIGTERM');
      setTimeout(() => {
        proc.kill('SIGKILL');
        resolve();
      }, 3000);
    });
    mongodProcess = null;
  }
  if (tempDbDir) {
    fs.rmSync(tempDbDir, { recursive: true, force: true });
    tempDbDir = null;
  }
}
