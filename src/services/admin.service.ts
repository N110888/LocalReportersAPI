import mongoose from 'mongoose';
import type { RegistrationStatus } from '../constants/categories';
import { LOCATION_LEVELS, type LocationLevel } from '../constants/locations';
import {
  AuditLog,
  JournalistCoverage,
  JournalistProfile,
  Location,
  NewsSubmission,
  Organization,
  User,
  VerificationRequest
} from '../models';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors';
import { escapeRegExp, maskMobile } from '../utils/sanitize';
import { recordAuditLog } from './audit.service';
import { hydrateJournalistProfiles } from './journalist.service';
import {
  getGeographicStats,
  listLocationsForAdminView,
  resetLocationCache,
  resolveActiveLocationById
} from './location.service';

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

const ALLOWED_STATUS_TRANSITIONS: Record<RegistrationStatus, RegistrationStatus[]> = {
  submitted: ['under_review', 'approved', 'rejected'],
  under_review: ['approved', 'rejected'],
  approved: ['suspended'],
  rejected: ['under_review', 'approved'],
  suspended: ['approved']
};

export async function listJournalistsForAdmin(filters: {
  registrationStatus?: RegistrationStatus;
  verificationStatus?: string;
  q?: string;
  page: number;
  limit: number;
}) {
  const query: Record<string, unknown> = {};
  if (filters.registrationStatus) {
    query.registrationStatus = filters.registrationStatus;
  }
  if (filters.verificationStatus) {
    query.verificationStatus = filters.verificationStatus;
  }
  if (filters.q && filters.q.trim()) {
    const regex = new RegExp(escapeRegExp(filters.q.trim()), 'i');
    query.$or = [{ fullName: regex }, { organizationName: regex }];
  }

  const skip = (filters.page - 1) * filters.limit;

  const [profiles, total] = await Promise.all([
    JournalistProfile.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(filters.limit)
      .lean(),
    JournalistProfile.countDocuments(query)
  ]);

  const items = await hydrateJournalistProfiles(profiles, { includePrivate: true });

  return {
    items,
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit)
    }
  };
}

export async function getJournalistForAdmin(profileId: string) {
  const profile = await JournalistProfile.findById(profileId).lean();
  if (!profile) {
    throw new NotFoundError('Journalist profile not found', 'JOURNALIST_NOT_FOUND');
  }

  const [hydrated] = await hydrateJournalistProfiles([profile], {
    includePrivate: true
  });

  const [owner, verificationRequests] = await Promise.all([
    User.findById(profile.userId)
      .select('mobileNumber countryCode email role accountStatus mobileVerified lastLoginAt')
      .lean(),
    VerificationRequest.find({ journalistProfileId: profile._id })
      .sort({ createdAt: -1 })
      .lean()
  ]);

  return {
    ...hydrated,
    account: owner
      ? {
          id: String(owner._id),
          mobileNumber: maskMobile(owner.mobileNumber),
          countryCode: owner.countryCode,
          email: owner.email ?? null,
          role: owner.role,
          accountStatus: owner.accountStatus,
          mobileVerified: owner.mobileVerified,
          lastLoginAt: owner.lastLoginAt ?? null
        }
      : null,
    verificationRequests: verificationRequests.map((vr) => ({
      id: String(vr._id),
      evidenceKeys: vr.evidenceKeys,
      notes: vr.notes ?? null,
      status: vr.status,
      reviewedBy: vr.reviewedBy ? String(vr.reviewedBy) : null,
      reviewedAt: vr.reviewedAt ?? null,
      reviewDecisionNotes: vr.reviewDecisionNotes ?? null,
      createdAt: vr.createdAt
    }))
  };
}

export async function updateJournalistStatus(
  adminId: string,
  profileId: string,
  input: {
    status: RegistrationStatus;
    reason?: string;
    suspendUserAccount?: boolean;
  },
  meta: RequestMeta
) {
  const profile = await JournalistProfile.findById(profileId);
  if (!profile) {
    throw new NotFoundError('Journalist profile not found', 'JOURNALIST_NOT_FOUND');
  }

  const allowedNext = ALLOWED_STATUS_TRANSITIONS[profile.registrationStatus] ?? [];
  if (!allowedNext.includes(input.status)) {
    throw new BadRequestError(
      `Cannot transition journalist status from "${profile.registrationStatus}" to "${input.status}"`,
      'INVALID_STATUS_TRANSITION'
    );
  }

  if (
    (input.status === 'rejected' || input.status === 'suspended') &&
    (!input.reason || input.reason.trim().length < 5)
  ) {
    throw new BadRequestError(
      'A reason of at least 5 characters is required when rejecting or suspending a journalist',
      'REASON_REQUIRED'
    );
  }

  const previousStatus = profile.registrationStatus;
  profile.registrationStatus = input.status;
  profile.reviewedBy = new mongoose.Types.ObjectId(adminId);
  profile.reviewedAt = new Date();
  profile.rejectionReason =
    input.status === 'rejected' || input.status === 'suspended'
      ? input.reason?.trim()
      : undefined;

  await profile.save();

  if (input.status === 'suspended' && input.suspendUserAccount) {
    await User.updateOne(
      { _id: profile.userId },
      { $set: { accountStatus: 'suspended' } }
    );
  } else if (input.status === 'approved') {
    await User.updateOne(
      { _id: profile.userId, accountStatus: 'suspended' },
      { $set: { accountStatus: 'active' } }
    );
  }

  await recordAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'ADMIN_JOURNALIST_STATUS_UPDATED',
    targetType: 'JournalistProfile',
    targetId: String(profile._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: {
      previousStatus,
      nextStatus: input.status,
      reason: input.reason?.trim(),
      suspendUserAccount: Boolean(input.suspendUserAccount)
    }
  });

  return getJournalistForAdmin(profileId);
}

export async function updateJournalistVerification(
  adminId: string,
  profileId: string,
  input: {
    decision: 'platform_verified' | 'rejected';
    reviewDecisionNotes?: string;
  },
  meta: RequestMeta
) {
  const profile = await JournalistProfile.findById(profileId);
  if (!profile) {
    throw new NotFoundError('Journalist profile not found', 'JOURNALIST_NOT_FOUND');
  }

  if (
    input.decision === 'rejected' &&
    (!input.reviewDecisionNotes || input.reviewDecisionNotes.trim().length < 5)
  ) {
    throw new BadRequestError(
      'Review decision notes are required when rejecting verification',
      'NOTES_REQUIRED'
    );
  }

  const previousVerification = profile.verificationStatus;
  profile.verificationStatus = input.decision;
  await profile.save();

  const vrStatus = input.decision === 'platform_verified' ? 'approved' : 'rejected';
  await VerificationRequest.updateMany(
    { journalistProfileId: profile._id, status: 'pending' },
    {
      $set: {
        status: vrStatus,
        reviewedBy: new mongoose.Types.ObjectId(adminId),
        reviewedAt: new Date(),
        reviewDecisionNotes: input.reviewDecisionNotes?.trim()
      }
    }
  );

  await recordAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'ADMIN_JOURNALIST_VERIFICATION_UPDATED',
    targetType: 'JournalistProfile',
    targetId: String(profile._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: {
      previousVerification,
      nextVerification: input.decision,
      reviewDecisionNotes: input.reviewDecisionNotes?.trim()
    }
  });

  return getJournalistForAdmin(profileId);
}

export async function createOrganization(
  adminId: string,
  input: {
    name: string;
    mediaType: 'print' | 'tv' | 'digital' | 'radio' | 'news_agency' | 'other';
    website?: string;
    isVerified?: boolean;
  },
  meta: RequestMeta
) {
  const slug = input.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const org = await Organization.create({
    name: input.name.trim(),
    slug,
    mediaType: input.mediaType,
    website: input.website?.trim(),
    isVerified: input.isVerified ?? false,
    isActive: true
  });

  await recordAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'ADMIN_ORGANIZATION_CREATED',
    targetType: 'Organization',
    targetId: String(org._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { name: org.name, slug: org.slug }
  });

  return {
    id: String(org._id),
    name: org.name,
    slug: org.slug,
    mediaType: org.mediaType,
    website: org.website ?? null,
    isVerified: org.isVerified,
    isActive: org.isActive
  };
}

export async function updateOrganization(
  adminId: string,
  organizationId: string,
  input: {
    name?: string;
    mediaType?: 'print' | 'tv' | 'digital' | 'radio' | 'news_agency' | 'other';
    website?: string;
    isVerified?: boolean;
    isActive?: boolean;
  },
  meta: RequestMeta
) {
  const org = await Organization.findById(organizationId);
  if (!org) {
    throw new NotFoundError('Organization not found', 'ORGANIZATION_NOT_FOUND');
  }

  if (input.name !== undefined) org.name = input.name.trim();
  if (input.mediaType !== undefined) org.mediaType = input.mediaType;
  if (input.website !== undefined) org.website = input.website.trim() || undefined;
  if (input.isVerified !== undefined) org.isVerified = input.isVerified;
  if (input.isActive !== undefined) org.isActive = input.isActive;
  await org.save();

  await recordAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'ADMIN_ORGANIZATION_UPDATED',
    targetType: 'Organization',
    targetId: String(org._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { isActive: org.isActive, isVerified: org.isVerified }
  });

  return {
    id: String(org._id),
    name: org.name,
    slug: org.slug,
    mediaType: org.mediaType,
    website: org.website ?? null,
    isVerified: org.isVerified,
    isActive: org.isActive
  };
}

export async function listAuditLogs(filters: {
  action?: string;
  targetType?: string;
  actorId?: string;
  page: number;
  limit: number;
}) {
  const query: Record<string, unknown> = {};
  if (filters.action) query.action = filters.action;
  if (filters.targetType) query.targetType = filters.targetType;
  if (filters.actorId) query.actorId = new mongoose.Types.ObjectId(filters.actorId);

  const skip = (filters.page - 1) * filters.limit;

  const [logs, total] = await Promise.all([
    AuditLog.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(filters.limit)
      .lean(),
    AuditLog.countDocuments(query)
  ]);

  return {
    items: logs.map((log) => ({
      id: String(log._id),
      actorId: log.actorId ? String(log.actorId) : null,
      actorRole: log.actorRole ?? null,
      action: log.action,
      targetType: log.targetType,
      targetId: log.targetId ?? null,
      metadata: log.metadata ?? null,
      createdAt: log.createdAt
    })),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit)
    }
  };
}

export async function getAdminPlatformStats() {
  const [
    totalJournalists,
    approvedJournalists,
    verifiedJournalists,
    pendingRegistrations,
    rejectedJournalists,
    suspendedJournalists,
    totalCitizens,
    totalSubmissions,
    organizationsCount,
    geoStats,
    coveredLocations
  ] = await Promise.all([
    JournalistProfile.countDocuments({}),
    JournalistProfile.countDocuments({ registrationStatus: 'approved' }),
    JournalistProfile.countDocuments({
      registrationStatus: 'approved',
      verificationStatus: 'platform_verified'
    }),
    JournalistProfile.countDocuments({
      registrationStatus: { $in: ['submitted', 'under_review'] }
    }),
    JournalistProfile.countDocuments({ registrationStatus: 'rejected' }),
    JournalistProfile.countDocuments({ registrationStatus: 'suspended' }),
    User.countDocuments({ role: 'citizen', accountStatus: 'active' }),
    NewsSubmission.countDocuments({}),
    Organization.countDocuments({ isActive: true }),
    getGeographicStats(),
    JournalistCoverage.distinct('locationId')
  ]);

  return {
    totalJournalists,
    approvedJournalists,
    verifiedJournalists,
    pendingRegistrations,
    rejectedJournalists,
    suspendedJournalists,
    totalCitizens,
    totalSubmissions,
    organizationsCount,
    geographicCoverage: {
      statesCount: geoStats.statesCount,
      districtsCount: geoStats.districtsCount,
      constituenciesCount: geoStats.constituenciesCount,
      mandalsCount: geoStats.mandalsCount,
      villagesCount: geoStats.villagesCount,
      coveredLocationsCount: coveredLocations.length
    }
  };
}

export async function listOrganizationsForAdmin(q?: string) {
  const query: Record<string, unknown> = {};
  if (q && q.trim()) {
    query.name = new RegExp(escapeRegExp(q.trim()), 'i');
  }
  const orgs = await Organization.find(query).sort({ name: 1 }).lean();
  return orgs.map((org) => ({
    id: String(org._id),
    name: org.name,
    slug: org.slug,
    mediaType: org.mediaType,
    website: org.website ?? null,
    isVerified: org.isVerified,
    isActive: org.isActive,
    createdAt: org.createdAt
  }));
}

export async function updateJournalistAffiliation(
  adminId: string,
  profileId: string,
  input: {
    isIndependent: boolean;
    organizationId?: string;
    organizationName?: string;
  },
  meta: RequestMeta
) {
  const profile = await JournalistProfile.findById(profileId);
  if (!profile) {
    throw new NotFoundError('Journalist profile not found', 'JOURNALIST_NOT_FOUND');
  }

  if (input.isIndependent) {
    profile.isIndependent = true;
    profile.organizationId = undefined;
    profile.organizationName = undefined;
  } else if (input.organizationId) {
    const org = await Organization.findById(input.organizationId).select('_id name').lean();
    if (!org) {
      throw new NotFoundError('Organization not found', 'ORGANIZATION_NOT_FOUND');
    }
    profile.isIndependent = false;
    profile.organizationId = org._id as mongoose.Types.ObjectId;
    profile.organizationName = org.name;
  } else if (input.organizationName?.trim()) {
    profile.isIndependent = false;
    profile.organizationId = undefined;
    profile.organizationName = input.organizationName.trim();
  } else {
    throw new BadRequestError(
      'Provide organizationId, organizationName, or mark as independent',
      'ORGANIZATION_REQUIRED'
    );
  }

  await profile.save();

  await recordAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'ADMIN_JOURNALIST_AFFILIATION_UPDATED',
    targetType: 'JournalistProfile',
    targetId: String(profile._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: {
      isIndependent: profile.isIndependent,
      organizationName: profile.organizationName ?? null
    }
  });

  return getJournalistForAdmin(profileId);
}

export async function listLocationsForAdmin(filters: {
  type?: LocationLevel;
  parentId?: string;
  q?: string;
  page: number;
  limit: number;
}) {
  return listLocationsForAdminView(filters);
}

export async function createLocationForAdmin(
  adminId: string,
  input: {
    code: string;
    name: string;
    type: LocationLevel;
    parentId?: string;
  },
  meta: RequestMeta
) {
  const normalizedCode = input.code.trim().toUpperCase();
  const exists = await Location.findOne({ code: normalizedCode }).select('_id').lean();
  if (exists) {
    throw new ConflictError('A location with this code already exists', 'DUPLICATE_LOCATION');
  }

  let parentDoc: {
    _id: unknown;
    type: LocationLevel;
    stateId?: unknown;
    districtId?: unknown;
    constituencyId?: unknown;
    ancestors?: unknown[];
  } | null = null;

  if (input.type !== 'state') {
    if (!input.parentId) {
      throw new BadRequestError(
        `parentId is required for location type "${input.type}"`,
        'PARENT_LOCATION_REQUIRED'
      );
    }
    parentDoc = await resolveActiveLocationById(input.parentId);
    if (!parentDoc) {
      throw new NotFoundError('Parent location not found', 'PARENT_LOCATION_NOT_FOUND');
    }

    const expectedParentIndex = LOCATION_LEVELS.indexOf(input.type) - 1;
    const parentIndex = LOCATION_LEVELS.indexOf(parentDoc.type);
    const validMandalUnderDistrict =
      input.type === 'mandal' && parentDoc.type === 'district';
    if (parentIndex !== expectedParentIndex && !validMandalUnderDistrict) {
      throw new BadRequestError(
        `Invalid parent level "${parentDoc.type}" for "${input.type}"`,
        'INVALID_PARENT_LEVEL'
      );
    }
  }

  const slug = input.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const parentObjId = parentDoc
    ? (parentDoc._id as mongoose.Types.ObjectId)
    : null;
  const ancestors = parentDoc
    ? [
        ...((parentDoc.ancestors ?? []) as mongoose.Types.ObjectId[]),
        parentDoc._id as mongoose.Types.ObjectId
      ]
    : [];

  const stateId =
    parentDoc?.type === 'state'
      ? (parentDoc._id as mongoose.Types.ObjectId)
      : (parentDoc?.stateId as mongoose.Types.ObjectId | undefined);
  const districtId =
    parentDoc?.type === 'district'
      ? (parentDoc._id as mongoose.Types.ObjectId)
      : (parentDoc?.districtId as mongoose.Types.ObjectId | undefined);
  const constituencyId =
    parentDoc?.type === 'constituency'
      ? (parentDoc._id as mongoose.Types.ObjectId)
      : (parentDoc?.constituencyId as mongoose.Types.ObjectId | undefined);
  const mandalId =
    parentDoc?.type === 'mandal'
      ? (parentDoc._id as mongoose.Types.ObjectId)
      : undefined;

  const created = await Location.create({
    code: normalizedCode,
    name: input.name.trim(),
    slug,
    type: input.type,
    parentId: parentObjId,
    stateId,
    districtId,
    constituencyId,
    mandalId,
    ancestors,
    isActive: true
  });

  await recordAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'ADMIN_LOCATION_CREATED',
    targetType: 'Location',
    targetId: String(created._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { code: created.code, name: created.name, type: created.type }
  });

  resetLocationCache();

  return {
    id: String(created._id),
    code: created.code,
    name: created.name,
    slug: created.slug,
    type: created.type,
    parentId: created.parentId ? String(created.parentId) : null,
    isActive: created.isActive
  };
}

export async function updateLocationForAdmin(
  adminId: string,
  locationId: string,
  input: { name?: string; isActive?: boolean },
  meta: RequestMeta
) {
  const loc = await Location.findById(locationId);
  if (!loc) {
    throw new NotFoundError('Location not found', 'LOCATION_NOT_FOUND');
  }

  if (input.name !== undefined) {
    loc.name = input.name.trim();
    loc.slug = loc.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }
  if (input.isActive !== undefined) {
    loc.isActive = input.isActive;
  }
  await loc.save();

  await recordAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'ADMIN_LOCATION_UPDATED',
    targetType: 'Location',
    targetId: String(loc._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { code: loc.code, isActive: loc.isActive }
  });

  resetLocationCache();

  return {
    id: String(loc._id),
    code: loc.code,
    name: loc.name,
    slug: loc.slug,
    type: loc.type,
    parentId: loc.parentId ? String(loc.parentId) : null,
    isActive: loc.isActive
  };
}
