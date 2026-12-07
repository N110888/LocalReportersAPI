export const SUBMISSION_STATUSES = [
  'submitted',
  'delivered',
  'received',
  'reviewing',
  'verified',
  'published',
  'closed'
] as const;

export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export const ATTACHMENT_PURPOSES = [
  'submission_media',
  'verification_evidence',
  'profile_photo'
] as const;

export type AttachmentPurpose = (typeof ATTACHMENT_PURPOSES)[number];

export const MEDIA_KINDS = ['image', 'video', 'document'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export interface AllowedMimeRule {
  mediaKind: MediaKind;
  extensions: readonly string[];
  maxSizeBytes: number;
}

export const ALLOWED_UPLOAD_RULES: Record<string, AllowedMimeRule> = {
  'image/jpeg': {
    mediaKind: 'image',
    extensions: ['.jpg', '.jpeg'],
    maxSizeBytes: 10 * 1024 * 1024
  },
  'image/png': {
    mediaKind: 'image',
    extensions: ['.png'],
    maxSizeBytes: 10 * 1024 * 1024
  },
  'image/webp': {
    mediaKind: 'image',
    extensions: ['.webp'],
    maxSizeBytes: 10 * 1024 * 1024
  },
  'video/mp4': {
    mediaKind: 'video',
    extensions: ['.mp4'],
    maxSizeBytes: 50 * 1024 * 1024
  },
  'video/quicktime': {
    mediaKind: 'video',
    extensions: ['.mov'],
    maxSizeBytes: 50 * 1024 * 1024
  },
  'application/pdf': {
    mediaKind: 'document',
    extensions: ['.pdf'],
    maxSizeBytes: 15 * 1024 * 1024
  }
};
