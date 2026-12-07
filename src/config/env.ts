import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    MONGO_URI: z.string().min(1, 'MONGO_URI is required'),
    CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:3001'),

    JWT_ACCESS_SECRET: z
      .string()
      .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters long'),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().min(1).max(90).default(30),

    // MSG91 OTP configuration (OPT_SENDER_AUTH_KEY matches MeeBuddy env naming)
    OTP_PROVIDER_MODE: z.enum(['msg91', 'mock']).default('msg91'),
    OPT_SENDER_AUTH_KEY: z.string().optional().default(''),
    MSG91_TEMPLATE_ID: z.string().optional().default(''),
    MSG91_SENDER_ID: z.string().default('LCLRPT'),
    OTP_COUNTRY_CODE: z.string().regex(/^\d{1,4}$/).default('91'),
    OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(15).max(300).default(60),
    OTP_MAX_SEND_PER_WINDOW: z.coerce.number().int().min(1).max(20).default(5),
    OTP_SEND_WINDOW_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
    OTP_MAX_VERIFY_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
    OTP_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(120).default(15),

    RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
    RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(10).max(5000).default(200),

    // AWS S3 file storage (signed upload/download URLs)
    STORAGE_PROVIDER_MODE: z.enum(['s3', 'mock']).default('s3'),
    AWS_REGION: z.string().default('ap-south-1'),
    AWS_S3_BUCKET: z.string().optional().default(''),
    AWS_S3_KEY_PREFIX: z.string().optional().default(''),
    AWS_ACCESS_KEY_ID: z.string().optional().default(''),
    AWS_SECRET_ACCESS_KEY: z.string().optional().default(''),
    S3_PRESIGN_UPLOAD_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
    S3_PRESIGN_DOWNLOAD_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),

    // Firebase Cloud Messaging (push notifications)
    FCM_PROVIDER_MODE: z.enum(['fcm', 'mock']).default('fcm'),
    FIREBASE_PROJECT_ID: z.string().optional().default(''),
    FIREBASE_CLIENT_EMAIL: z.string().optional().default(''),
    FIREBASE_PRIVATE_KEY: z.string().optional().default(''),

    // AI-assisted triage tools (Phase 4 — assistive only, never auto-publishes)
    AI_PROVIDER_MODE: z.enum(['heuristic', 'gemini']).default('heuristic'),
    GEMINI_API_KEY: z.string().optional().default(''),
    GEMINI_MODEL: z.string().default('gemini-2.5-flash')
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (data.OTP_PROVIDER_MODE === 'mock') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['OTP_PROVIDER_MODE'],
          message: 'OTP_PROVIDER_MODE=mock is strictly forbidden in production'
        });
      }
      if (!data.OPT_SENDER_AUTH_KEY.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['OPT_SENDER_AUTH_KEY'],
          message: 'OPT_SENDER_AUTH_KEY is required in production'
        });
      }
      if (data.STORAGE_PROVIDER_MODE === 'mock') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['STORAGE_PROVIDER_MODE'],
          message: 'STORAGE_PROVIDER_MODE=mock is strictly forbidden in production'
        });
      }
      if (!data.AWS_S3_BUCKET.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['AWS_S3_BUCKET'],
          message: 'AWS_S3_BUCKET is required in production'
        });
      }
      if (data.FCM_PROVIDER_MODE === 'mock') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['FCM_PROVIDER_MODE'],
          message: 'FCM_PROVIDER_MODE=mock is strictly forbidden in production'
        });
      }
      if (
        !data.FIREBASE_PROJECT_ID.trim() ||
        !data.FIREBASE_CLIENT_EMAIL.trim() ||
        !data.FIREBASE_PRIVATE_KEY.trim()
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['FIREBASE_PROJECT_ID'],
          message: 'Firebase Cloud Messaging credentials are required in production'
        });
      }
    }
  });

export type AppEnv = z.infer<typeof envSchema> & {
  corsOriginsList: string[];
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const normalizedSource: NodeJS.ProcessEnv = {
    ...source,
    MONGO_URI: source.MONGO_URI || source.MONGODB_URI
  };
  const parsed = envSchema.safeParse(normalizedSource);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const corsOriginsList = parsed.data.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return {
    ...parsed.data,
    corsOriginsList
  };
}

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = loadEnv();
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
