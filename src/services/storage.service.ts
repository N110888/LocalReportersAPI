import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'node:crypto';
import path from 'node:path';
import { getEnv, type AppEnv } from '../config/env';
import type { UserRole } from '../constants/roles';
import {
  ALLOWED_UPLOAD_RULES,
  type AttachmentPurpose,
  type MediaKind
} from '../constants/submissions';
import { Attachment, JournalistProfile, NewsSubmission } from '../models';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError
} from '../utils/errors';
import { recordAuditLog } from './audit.service';

export interface StorageProvider {
  createPresignedUploadUrl(params: {
    key: string;
    mimeType: string;
    sizeBytes: number;
    expiresInSeconds: number;
  }): Promise<{ uploadUrl: string; requiredHeaders: Record<string, string> }>;

  createPresignedViewUrl(params: {
    key: string;
    expiresInSeconds: number;
  }): Promise<string>;

  createPresignedDownloadUrl(params: {
    key: string;
    downloadFileName: string;
    expiresInSeconds: number;
  }): Promise<string>;
}

export class S3StorageProvider implements StorageProvider {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(env: AppEnv) {
    if (!env.AWS_S3_BUCKET.trim()) {
      throw new BadRequestError('AWS_S3_BUCKET is not configured', 'STORAGE_CONFIG_MISSING');
    }
    this.bucket = env.AWS_S3_BUCKET.trim();
    this.client = new S3Client({
      region: env.AWS_REGION,
      // Bucket names with dots (e.g. image.meebuddy.com) fail wildcard TLS on virtual-hosted S3 URLs
      forcePathStyle: this.bucket.includes('.'),
      // Avoid AWS SDK v3 default CRC32 checksum params that break raw mobile/browser presigned PUT uploads
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      ...(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
        ? {
            credentials: {
              accessKeyId: env.AWS_ACCESS_KEY_ID,
              secretAccessKey: env.AWS_SECRET_ACCESS_KEY
            }
          }
        : {})
    });
  }

  async createPresignedUploadUrl(params: {
    key: string;
    mimeType: string;
    sizeBytes: number;
    expiresInSeconds: number;
  }) {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: params.key,
      ContentType: params.mimeType
    });
    const uploadUrl = await getSignedUrl(this.client, command, {
      expiresIn: params.expiresInSeconds
    });
    return {
      uploadUrl,
      requiredHeaders: {
        'Content-Type': params.mimeType
      }
    };
  }

  async createPresignedViewUrl(params: {
    key: string;
    expiresInSeconds: number;
  }): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: params.key
    });
    return getSignedUrl(this.client, command, {
      expiresIn: params.expiresInSeconds
    });
  }

  async createPresignedDownloadUrl(params: {
    key: string;
    downloadFileName: string;
    expiresInSeconds: number;
  }): Promise<string> {
    const safeName = path.basename(params.downloadFileName).replace(/[^a-zA-Z0-9._-]/g, '_');
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: params.key,
      ResponseContentDisposition: `attachment; filename="${safeName}"`
    });
    return getSignedUrl(this.client, command, {
      expiresIn: params.expiresInSeconds
    });
  }
}

export class MockStorageProvider implements StorageProvider {
  constructor(nodeEnv: AppEnv['NODE_ENV']) {
    if (nodeEnv === 'production') {
      throw new Error('MockStorageProvider cannot be used in production');
    }
  }

  async createPresignedUploadUrl(params: {
    key: string;
    mimeType: string;
    sizeBytes: number;
    expiresInSeconds: number;
  }) {
    return {
      uploadUrl: `https://mock-s3.local/${encodeURIComponent(params.key)}?expiresIn=${params.expiresInSeconds}`,
      requiredHeaders: {
        'Content-Type': params.mimeType
      }
    };
  }

  async createPresignedViewUrl(params: {
    key: string;
    expiresInSeconds: number;
  }): Promise<string> {
    return `https://mock-s3.local/${encodeURIComponent(params.key)}?view=inline&expiresIn=${params.expiresInSeconds}`;
  }

  async createPresignedDownloadUrl(params: {
    key: string;
    downloadFileName: string;
    expiresInSeconds: number;
  }): Promise<string> {
    return `https://mock-s3.local/${encodeURIComponent(params.key)}?download=${encodeURIComponent(params.downloadFileName)}&expiresIn=${params.expiresInSeconds}`;
  }
}

let customStorageForTests: StorageProvider | null = null;
let cachedS3Key: string | null = null;
let cachedS3Provider: S3StorageProvider | null = null;

export function setStorageProviderForTests(provider: StorageProvider | null): void {
  customStorageForTests = provider;
}

export function getStorageProvider(env: AppEnv): StorageProvider {
  if (customStorageForTests) return customStorageForTests;
  if (env.STORAGE_PROVIDER_MODE === 'mock') {
    return new MockStorageProvider(env.NODE_ENV);
  }
  const cacheKey = `${env.AWS_REGION}:${env.AWS_S3_BUCKET}:${env.AWS_ACCESS_KEY_ID ?? ''}`;
  if (!cachedS3Provider || cachedS3Key !== cacheKey) {
    cachedS3Provider = new S3StorageProvider(env);
    cachedS3Key = cacheKey;
  }
  return cachedS3Provider;
}

export async function resolveAttachmentAccessUrls(params: {
  storageKey: string;
  originalFileName: string;
}): Promise<{ previewUrl: string | null; downloadUrl: string | null }> {
  const env = getEnv();
  if (env.STORAGE_PROVIDER_MODE !== 'mock' && !env.AWS_S3_BUCKET.trim() && !customStorageForTests) {
    return { previewUrl: null, downloadUrl: null };
  }
  try {
    const provider = getStorageProvider(env);
    const expiresInSeconds = Math.max(env.S3_PRESIGN_DOWNLOAD_TTL_SECONDS, 900);
    const [previewUrl, downloadUrl] = await Promise.all([
      provider.createPresignedViewUrl({
        key: params.storageKey,
        expiresInSeconds
      }),
      provider.createPresignedDownloadUrl({
        key: params.storageKey,
        downloadFileName: params.originalFileName,
        expiresInSeconds
      })
    ]);
    return { previewUrl, downloadUrl };
  } catch {
    return { previewUrl: null, downloadUrl: null };
  }
}

function sanitizeFileName(rawName: string): string {
  const base = path.basename(rawName.trim()).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || base.startsWith('.')) {
    throw new BadRequestError('Invalid file name', 'INVALID_FILE_NAME');
  }
  return base.slice(0, 120);
}

export function validateUploadMetadata(input: {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}): {
  sanitizedFileName: string;
  mimeType: string;
  mediaKind: MediaKind;
} {
  const normalizedMime = input.mimeType.trim().toLowerCase();
  const rule = ALLOWED_UPLOAD_RULES[normalizedMime];
  if (!rule) {
    throw new BadRequestError(
      'Unsupported file type. Allowed: JPEG, PNG, WEBP, MP4, MOV, and PDF.',
      'UNSUPPORTED_MIME_TYPE'
    );
  }

  const sanitizedFileName = sanitizeFileName(input.fileName);
  const ext = path.extname(sanitizedFileName).toLowerCase();
  if (!rule.extensions.includes(ext)) {
    throw new BadRequestError(
      `File extension "${ext || 'none'}" does not match MIME type "${normalizedMime}"`,
      'EXTENSION_MISMATCH'
    );
  }

  if (input.sizeBytes <= 0 || input.sizeBytes > rule.maxSizeBytes) {
    const maxMb = Math.round(rule.maxSizeBytes / (1024 * 1024));
    throw new BadRequestError(
      `File size exceeds the ${maxMb} MB limit for ${rule.mediaKind} uploads`,
      'FILE_TOO_LARGE'
    );
  }

  return {
    sanitizedFileName,
    mimeType: normalizedMime,
    mediaKind: rule.mediaKind
  };
}

export async function createPresignedUpload(
  userId: string,
  input: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    purpose: AttachmentPurpose;
  }
) {
  const env = getEnv();
  const validated = validateUploadMetadata(input);
  const cleanPrefix = env.AWS_S3_KEY_PREFIX.trim().replace(/^\/+|\/+$/g, '');
  const relativeKey = `${input.purpose}/${userId}/${crypto.randomUUID()}-${validated.sanitizedFileName}`;
  const storageKey = cleanPrefix ? `${cleanPrefix}/${relativeKey}` : relativeKey;

  const attachment = await Attachment.create({
    ownerId: userId,
    purpose: input.purpose,
    storageKey,
    originalFileName: validated.sanitizedFileName,
    mimeType: validated.mimeType,
    mediaKind: validated.mediaKind,
    sizeBytes: input.sizeBytes,
    uploadStatus: 'pending_upload',
    scanStatus: 'pending',
    isPrivate: true
  });

  const provider = getStorageProvider(env);
  const presigned = await provider.createPresignedUploadUrl({
    key: storageKey,
    mimeType: validated.mimeType,
    sizeBytes: input.sizeBytes,
    expiresInSeconds: env.S3_PRESIGN_UPLOAD_TTL_SECONDS
  });

  return {
    attachmentId: String(attachment._id),
    storageKey: attachment.storageKey,
    mediaKind: attachment.mediaKind,
    uploadUrl: presigned.uploadUrl,
    requiredHeaders: presigned.requiredHeaders,
    expiresInSeconds: env.S3_PRESIGN_UPLOAD_TTL_SECONDS
  };
}

export async function confirmAttachmentUpload(
  userId: string,
  attachmentId: string
) {
  const attachment = await Attachment.findById(attachmentId);
  if (!attachment) {
    throw new NotFoundError('Attachment not found', 'ATTACHMENT_NOT_FOUND');
  }
  if (String(attachment.ownerId) !== userId) {
    throw new ForbiddenError('You do not own this attachment', 'ATTACHMENT_FORBIDDEN');
  }
  if (attachment.uploadStatus === 'quarantined' || attachment.uploadStatus === 'deleted') {
    throw new BadRequestError('Attachment cannot be confirmed in its current state');
  }

  attachment.uploadStatus = 'uploaded';
  attachment.scanStatus = 'clean';
  attachment.confirmedAt = new Date();
  await attachment.save();

  const { previewUrl, downloadUrl } = await resolveAttachmentAccessUrls({
    storageKey: attachment.storageKey,
    originalFileName: attachment.originalFileName
  });

  return {
    id: String(attachment._id),
    storageKey: attachment.storageKey,
    originalFileName: attachment.originalFileName,
    mimeType: attachment.mimeType,
    mediaKind: attachment.mediaKind,
    sizeBytes: attachment.sizeBytes,
    uploadStatus: attachment.uploadStatus,
    scanStatus: attachment.scanStatus,
    previewUrl,
    downloadUrl
  };
}

export async function getAttachmentDownloadUrl(
  userId: string,
  userRole: UserRole,
  attachmentId: string,
  meta: { ipAddress?: string; userAgent?: string }
) {
  const env = getEnv();
  const attachment = await Attachment.findById(attachmentId).lean();
  if (!attachment) {
    throw new NotFoundError('Attachment not found', 'ATTACHMENT_NOT_FOUND');
  }
  if (attachment.uploadStatus !== 'uploaded' || attachment.scanStatus === 'flagged') {
    throw new ForbiddenError(
      'Attachment is not available for download',
      'ATTACHMENT_UNAVAILABLE'
    );
  }

  const isOwner = String(attachment.ownerId) === userId;
  let authorized = isOwner;

  if (!authorized && attachment.submissionId) {
    if (userRole === 'admin') {
      authorized = true;
    } else if (userRole === 'journalist') {
      const profile = await JournalistProfile.findOne({
        userId,
        registrationStatus: 'approved'
      })
        .select('_id')
        .lean();
      if (profile) {
        const sub = await NewsSubmission.findOne({
          _id: attachment.submissionId,
          selectedJournalistProfileIds: profile._id
        })
          .select('_id')
          .lean();
        authorized = Boolean(sub);
      }
    }
  }

  if (!authorized) {
    throw new ForbiddenError(
      'You are not authorized to access this private attachment',
      'ATTACHMENT_FORBIDDEN'
    );
  }

  if (!isOwner) {
    await recordAuditLog({
      actorId: userId,
      actorRole: userRole,
      action: 'CONFIDENTIAL_ATTACHMENT_ACCESSED',
      targetType: 'Attachment',
      targetId: String(attachment._id),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: {
        submissionId: attachment.submissionId ? String(attachment.submissionId) : null
      }
    });
  }

  const provider = getStorageProvider(env);
  const [previewUrl, downloadUrl] = await Promise.all([
    provider.createPresignedViewUrl({
      key: attachment.storageKey,
      expiresInSeconds: env.S3_PRESIGN_DOWNLOAD_TTL_SECONDS
    }),
    provider.createPresignedDownloadUrl({
      key: attachment.storageKey,
      downloadFileName: attachment.originalFileName,
      expiresInSeconds: env.S3_PRESIGN_DOWNLOAD_TTL_SECONDS
    })
  ]);

  return {
    attachmentId: String(attachment._id),
    originalFileName: attachment.originalFileName,
    mimeType: attachment.mimeType,
    mediaKind: attachment.mediaKind,
    previewUrl,
    downloadUrl,
    expiresInSeconds: env.S3_PRESIGN_DOWNLOAD_TTL_SECONDS
  };
}
