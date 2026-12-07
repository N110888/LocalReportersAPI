export const NEWS_CATEGORIES = [
  'politics',
  'crime',
  'agriculture',
  'education',
  'civic_issues',
  'business',
  'sports',
  'health',
  'environment',
  'culture'
] as const;

export type NewsCategory = (typeof NEWS_CATEGORIES)[number];

export const JOURNALIST_DESIGNATIONS = [
  'reporter',
  'correspondent',
  'editor',
  'bureau_chief',
  'freelance_journalist',
  'photojournalist',
  'video_journalist'
] as const;

export type JournalistDesignation = (typeof JOURNALIST_DESIGNATIONS)[number];

export const REGISTRATION_STATUSES = [
  'submitted',
  'under_review',
  'approved',
  'rejected',
  'suspended'
] as const;

export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

export const VERIFICATION_STATUSES = [
  'unverified',
  'pending',
  'platform_verified',
  'rejected'
] as const;

export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
