import type { JournalistDesignation } from '../constants/categories';
import {
  JournalistCoverage,
  JournalistProfile,
  Organization,
  User
} from '../models';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError
} from '../utils/errors';
import { normalizeIndianMobile } from '../utils/sanitize';
import { recordAuditLog } from './audit.service';
import { hydrateJournalistProfiles } from './journalist.service';
import { resolveLocationsByIds } from './location.service';

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

async function resolveOrgAdminContext(userId: string) {
  const user = await User.findById(userId)
    .select('_id role accountStatus organizationId')
    .lean();
  if (!user || user.accountStatus !== 'active') {
    throw new ForbiddenError('Account is inactive', 'ACCOUNT_INACTIVE');
  }
  if (user.role !== 'org_admin' || !user.organizationId) {
    throw new ForbiddenError(
      'Organization administrator assignment is required',
      'ORG_ADMIN_REQUIRED'
    );
  }

  const org = await Organization.findById(user.organizationId).lean();
  if (!org || !org.isActive) {
    throw new ForbiddenError(
      'Assigned media organization is inactive or missing',
      'ORGANIZATION_INACTIVE'
    );
  }

  return { user, org };
}

export async function getOrgAdminOverview(userId: string) {
  const { org } = await resolveOrgAdminContext(userId);

  const [totalAffiliated, approvedAffiliated, verifiedAffiliated, profileIds] =
    await Promise.all([
      JournalistProfile.countDocuments({ organizationId: org._id }),
      JournalistProfile.countDocuments({
        organizationId: org._id,
        registrationStatus: 'approved'
      }),
      JournalistProfile.countDocuments({
        organizationId: org._id,
        registrationStatus: 'approved',
        verificationStatus: 'platform_verified'
      }),
      JournalistProfile.distinct('_id', { organizationId: org._id })
    ]);

  const coveredLocations =
    profileIds.length > 0
      ? await JournalistCoverage.distinct('locationId', {
          journalistProfileId: { $in: profileIds }
        })
      : [];

  return {
    organization: {
      id: String(org._id),
      name: org.name,
      slug: org.slug,
      mediaType: org.mediaType,
      website: org.website ?? null,
      isVerified: org.isVerified,
      isActive: org.isActive
    },
    stats: {
      totalAffiliated,
      approvedAffiliated,
      verifiedAffiliated,
      coveredLocationsCount: coveredLocations.length
    }
  };
}

export async function listOrgAffiliatedJournalists(
  userId: string,
  filters: { page: number; limit: number }
) {
  const { org } = await resolveOrgAdminContext(userId);
  const skip = (filters.page - 1) * filters.limit;

  const query = { organizationId: org._id };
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

export async function updateOrgJournalistProfile(
  userId: string,
  profileId: string,
  input: {
    designation?: JournalistDesignation;
    isAvailable?: boolean;
    coverageLocationIds?: string[];
    primaryLocationId?: string;
  },
  meta: RequestMeta
) {
  const { org } = await resolveOrgAdminContext(userId);
  const profile = await JournalistProfile.findById(profileId);
  if (!profile) {
    throw new NotFoundError('Journalist profile not found', 'JOURNALIST_NOT_FOUND');
  }
  if (!profile.organizationId || String(profile.organizationId) !== String(org._id)) {
    throw new ForbiddenError(
      'You can only manage journalists affiliated with your organization',
      'ORG_SCOPE_FORBIDDEN'
    );
  }

  if (input.designation !== undefined) {
    profile.designation = input.designation;
  }
  if (input.isAvailable !== undefined) {
    profile.isAvailable = input.isAvailable;
  }

  if (input.coverageLocationIds !== undefined) {
    const uniqueIds = Array.from(new Set(input.coverageLocationIds));
    if (uniqueIds.length === 0) {
      throw new BadRequestError(
        'At least one coverage location is required',
        'COVERAGE_LOCATION_REQUIRED'
      );
    }
    if (input.primaryLocationId && !uniqueIds.includes(input.primaryLocationId)) {
      throw new BadRequestError(
        'primaryLocationId must be included in coverageLocationIds',
        'INVALID_PRIMARY_LOCATION'
      );
    }

    const locMap = await resolveLocationsByIds(uniqueIds);
    const locations = uniqueIds
      .map((id) => locMap.get(id))
      .filter((loc): loc is NonNullable<typeof loc> => Boolean(loc));
    if (locations.length !== uniqueIds.length) {
      throw new BadRequestError(
        'One or more coverage locations are invalid or inactive',
        'INVALID_COVERAGE_LOCATION'
      );
    }

    const primaryId = input.primaryLocationId || String(locations[0]._id);
    await JournalistCoverage.deleteMany({ journalistProfileId: profile._id });
    await JournalistCoverage.insertMany(
      locations.map((loc) => ({
        journalistProfileId: profile._id,
        userId: profile.userId,
        locationId: loc._id,
        locationLevel: loc.type,
        ancestors: loc.ancestors ?? [],
        isPrimary: String(loc._id) === primaryId
      }))
    );
  }

  await profile.save();

  await recordAuditLog({
    actorId: userId,
    actorRole: 'org_admin',
    action: 'ORG_ADMIN_JOURNALIST_UPDATED',
    targetType: 'JournalistProfile',
    targetId: String(profile._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { organizationId: String(org._id) }
  });

  const [hydrated] = await hydrateJournalistProfiles([profile.toObject()], {
    includePrivate: true
  });
  return hydrated;
}

export async function removeOrgJournalistAffiliation(
  userId: string,
  profileId: string,
  meta: RequestMeta
) {
  const { org } = await resolveOrgAdminContext(userId);
  const profile = await JournalistProfile.findById(profileId);
  if (!profile) {
    throw new NotFoundError('Journalist profile not found', 'JOURNALIST_NOT_FOUND');
  }
  if (!profile.organizationId || String(profile.organizationId) !== String(org._id)) {
    throw new ForbiddenError(
      'You can only manage journalists affiliated with your organization',
      'ORG_SCOPE_FORBIDDEN'
    );
  }

  profile.isIndependent = true;
  profile.organizationId = undefined;
  profile.organizationName = undefined;
  await profile.save();

  await recordAuditLog({
    actorId: userId,
    actorRole: 'org_admin',
    action: 'ORG_ADMIN_AFFILIATION_REMOVED',
    targetType: 'JournalistProfile',
    targetId: String(profile._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { organizationId: String(org._id) }
  });

  return { profileId: String(profile._id), affiliated: false };
}

export async function assignOrgAdminByAdmin(
  adminId: string,
  input: { mobileNumber: string; organizationId: string; fullName?: string },
  meta: RequestMeta
) {
  const mobileNumber = normalizeIndianMobile(input.mobileNumber);
  if (!mobileNumber) {
    throw new BadRequestError('Invalid Indian mobile number', 'INVALID_MOBILE_NUMBER');
  }

  const org = await Organization.findById(input.organizationId).select('_id name isActive').lean();
  if (!org || !org.isActive) {
    throw new NotFoundError('Active organization not found', 'ORGANIZATION_NOT_FOUND');
  }

  const user = await User.findOneAndUpdate(
    { mobileNumber },
    {
      $set: {
        role: 'org_admin',
        organizationId: org._id,
        accountStatus: 'active',
        ...(input.fullName ? { fullName: input.fullName.trim() } : {})
      },
      $setOnInsert: {
        countryCode: '91',
        mobileVerified: false
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  await recordAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'ADMIN_ORG_ADMIN_ASSIGNED',
    targetType: 'User',
    targetId: String(user._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { organizationId: String(org._id), organizationName: org.name }
  });

  return {
    userId: String(user._id),
    role: user.role,
    organizationId: String(org._id),
    organizationName: org.name
  };
}
