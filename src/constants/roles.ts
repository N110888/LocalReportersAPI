export const USER_ROLES = ['citizen', 'journalist', 'admin', 'org_admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const SELF_SELECTABLE_ROLES = ['citizen', 'journalist'] as const;
export type SelfSelectableRole = (typeof SELF_SELECTABLE_ROLES)[number];

export const ACCOUNT_STATUSES = ['active', 'suspended', 'deleted'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
