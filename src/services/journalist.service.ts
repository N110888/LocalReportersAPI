import mongoose from 'mongoose';
import type { JournalistDesignation, NewsCategory } from '../constants/categories';
import {
  JournalistCoverage,
  JournalistProfile,
  Organization,
  User,
  VerificationRequest,
  type IJournalistProfile,
  type IWorkExperience
} from '../models';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError
} from '../utils/errors';
import { escapeRegExp } from '../utils/sanitize';
import { recordAuditLog } from './audit.service';
import { resolveActiveLocationById, resolveLocationsByIds } from './location.service';

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

export interface WorkExperienceInput {
  organizationId?: string;
  organizationName?: string;
  roleTitle?: string;
  startDate: string;
  endDate?: string;
  isCurrent: boolean;
}

export interface RegisterJournalistInput {
  fullName: string;
  email?: string;
  profilePhotoKey?: string;
  publicBio?: string;
  isIndependent: boolean;
  organizationId?: string;
  organizationName?: string;
  experiences?: WorkExperienceInput[];
  designation: JournalistDesignation;
  categories: NewsCategory[];
  coverageLocationIds: string[];
  primaryLocationId?: string;
  yearsOfExperience?: number;
  languages?: string[];
  verificationEvidenceKeys?: string[];
  verificationNotes?: string;
}

export interface UpdateJournalistInput {
  fullName?: string;
  email?: string;
  profilePhotoKey?: string;
  publicBio?: string;
  isIndependent?: boolean;
  organizationId?: string;
  organizationName?: string;
  experiences?: WorkExperienceInput[];
  designation?: JournalistDesignation;
  categories?: NewsCategory[];
  coverageLocationIds?: string[];
  primaryLocationId?: string;
  yearsOfExperience?: number;
  languages?: string[];
  isAvailable?: boolean;
}

export interface SearchJournalistsQuery {
  locationId?: string;
  stateId?: string;
  districtId?: string;
  constituencyId?: string;
  mandalId?: string;
  villageId?: string;
  exactOnly?: boolean;
  category?: NewsCategory;
  organizationId?: string;
  isIndependent?: boolean;
  verificationStatus?: 'platform_verified' | 'unverified' | 'pending';
  q?: string;
  page: number;
  limit: number;
}

async function resolveOrganizationInput(
  isIndependent: boolean,
  organizationId?: string,
  organizationName?: string
) {
  if (isIndependent) {
    return {
      isIndependent: true,
      organizationId: undefined,
      organizationName: undefined
    };
  }

  if (organizationId) {
    const org = await Organization.findOne({ _id: organizationId, isActive: true })
      .select('_id name')
      .lean();
    if (!org) {
      throw new BadRequestError(
        'Selected media organization was not found or is inactive',
        'ORGANIZATION_NOT_FOUND'
      );
    }
    return {
      isIndependent: false,
      organizationId: org._id as mongoose.Types.ObjectId,
      organizationName: org.name
    };
  }

  if (organizationName && organizationName.trim()) {
    return {
      isIndependent: false,
      organizationId: undefined,
      organizationName: organizationName.trim()
    };
  }

  throw new BadRequestError(
    'Select a media organization, provide an organization name, or mark as independent',
    'ORGANIZATION_REQUIRED'
  );
}

async function resolveExperiencesAndOrganization(input: {
  isIndependent: boolean;
  organizationId?: string;
  organizationName?: string;
  experiences?: WorkExperienceInput[];
}) {
  if (input.experiences !== undefined) {
    if (input.experiences.length > 3) {
      throw new BadRequestError(
        'You can add at most 3 media organization experiences',
        'MAX_EXPERIENCES_EXCEEDED'
      );
    }

    const orgIds = Array.from(
      new Set(
        input.experiences
          .map((e) => e.organizationId)
          .filter((id): id is string => Boolean(id))
      )
    );

    const orgDocs =
      orgIds.length > 0
        ? await Organization.find({ _id: { $in: orgIds }, isActive: true })
            .select('_id name')
            .lean()
        : [];
    const orgMap = new Map(orgDocs.map((o) => [String(o._id), o]));

    if (orgDocs.length !== orgIds.length) {
      throw new BadRequestError(
        'One or more selected media organizations were not found or are inactive',
        'ORGANIZATION_NOT_FOUND'
      );
    }

    const resolvedExperiences: IWorkExperience[] = input.experiences
      .map((item) => {
        const matchedOrg = item.organizationId ? orgMap.get(item.organizationId) : undefined;
        const orgName = matchedOrg?.name ?? item.organizationName?.trim() ?? '';
        if (!orgName) {
          throw new BadRequestError(
            'Each organization entry requires a valid organization selection or name',
            'ORGANIZATION_REQUIRED'
          );
        }
        return {
          ...(matchedOrg ? { organizationId: matchedOrg._id as mongoose.Types.ObjectId } : {}),
          organizationName: orgName,
          ...(item.roleTitle?.trim() ? { roleTitle: item.roleTitle.trim() } : {}),
          startDate: item.startDate.trim(),
          ...(!item.isCurrent && item.endDate?.trim() ? { endDate: item.endDate.trim() } : {}),
          isCurrent: Boolean(item.isCurrent)
        };
      })
      .sort((a, b) => {
        if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
        return b.startDate.localeCompare(a.startDate);
      });

    if (input.isIndependent) {
      return {
        isIndependent: true,
        organizationId: undefined,
        organizationName: undefined,
        experiences: resolvedExperiences
      };
    }

    if (resolvedExperiences.length > 0) {
      const primaryExp =
        resolvedExperiences.find((exp) => exp.isCurrent) ?? resolvedExperiences[0];
      return {
        isIndependent: false,
        organizationId: primaryExp.organizationId,
        organizationName: primaryExp.organizationName,
        experiences: resolvedExperiences
      };
    }
  }

  const singleOrg = await resolveOrganizationInput(
    input.isIndependent,
    input.organizationId,
    input.organizationName
  );
  return {
    ...singleOrg,
    experiences: input.experiences !== undefined ? [] : undefined
  };
}

async function resolveCoverageLocations(
  coverageLocationIds: string[],
  primaryLocationId?: string
) {
  const uniqueIds = Array.from(new Set(coverageLocationIds));
  if (uniqueIds.length === 0) {
    throw new BadRequestError(
      'At least one coverage location is required',
      'COVERAGE_LOCATION_REQUIRED'
    );
  }

  if (primaryLocationId && !uniqueIds.includes(primaryLocationId)) {
    throw new BadRequestError(
      'primaryLocationId must be one of the selected coverageLocationIds',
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

  return locations;
}

function buildVerificationBadge(verificationStatus: string) {
  if (verificationStatus === 'platform_verified') {
    return {
      verified: true,
      label: 'Platform Verified',
      disclaimer:
        'Verified by LocalReporters platform review; not a government accreditation.'
    };
  }
  return {
    verified: false,
    label: 'Unverified',
    disclaimer: 'Platform verification pending or not yet completed.'
  };
}

export async function hydrateJournalistProfiles(
  profiles: Array<{
    _id: unknown;
    userId: unknown;
    fullName: string;
    profilePhotoKey?: string;
    publicBio?: string;
    isIndependent: boolean;
    organizationId?: unknown;
    organizationName?: string;
    experiences?: IWorkExperience[];
    designation: string;
    categories: string[];
    yearsOfExperience?: number;
    languages: string[];
    registrationStatus: string;
    verificationStatus: string;
    isAvailable: boolean;
    reviewedAt?: Date;
    rejectionReason?: string;
    createdAt: Date;
    updatedAt: Date;
  }>,
  options: { includePrivate?: boolean } = {}
) {
  if (profiles.length === 0) return [];

  const profileIds = profiles.map((p) => new mongoose.Types.ObjectId(String(p._id)));
  const coverageRows = await JournalistCoverage.find({
    journalistProfileId: { $in: profileIds }
  }).lean();

  const coverageLocIds = coverageRows.map((row) => String(row.locationId));
  const locMap = await resolveLocationsByIds(coverageLocIds, { includeInactive: true });

  const coverageByProfile = new Map<string, Array<Record<string, unknown>>>();
  for (const row of coverageRows) {
    const loc = locMap.get(String(row.locationId));
    if (!loc) continue;

    const list = coverageByProfile.get(String(row.journalistProfileId)) ?? [];
    list.push({
      id: String(loc._id),
      code: loc.code,
      name: loc.name,
      slug: loc.slug,
      type: loc.type,
      isPrimary: row.isPrimary
    });
    coverageByProfile.set(String(row.journalistProfileId), list);
  }

  return profiles.map((p) => {
    const base = {
      id: String(p._id),
      fullName: p.fullName,
      profilePhotoKey: p.profilePhotoKey ?? null,
      publicBio: p.publicBio ?? null,
      isIndependent: p.isIndependent,
      organization: p.isIndependent
        ? null
        : {
            id: p.organizationId ? String(p.organizationId) : null,
            name: p.organizationName ?? null
          },
      experiences: (p.experiences ?? []).map((exp) => ({
        organizationId: exp.organizationId ? String(exp.organizationId) : null,
        organizationName: exp.organizationName,
        roleTitle: exp.roleTitle ?? null,
        startDate: exp.startDate,
        endDate: exp.isCurrent ? null : exp.endDate ?? null,
        isCurrent: Boolean(exp.isCurrent)
      })),
      designation: p.designation,
      categories: p.categories,
      yearsOfExperience: p.yearsOfExperience ?? null,
      languages: p.languages,
      verificationStatus: p.verificationStatus,
      verificationBadge: buildVerificationBadge(p.verificationStatus),
      isAvailable: p.isAvailable,
      coverageLocations: coverageByProfile.get(String(p._id)) ?? [],
      createdAt: p.createdAt
    };

    if (!options.includePrivate) {
      return base;
    }

    return {
      ...base,
      userId: String(p.userId),
      registrationStatus: p.registrationStatus,
      reviewedAt: p.reviewedAt ?? null,
      rejectionReason: p.rejectionReason ?? null,
      updatedAt: p.updatedAt
    };
  });
}

export async function registerJournalist(
  userId: string,
  input: RegisterJournalistInput,
  meta: RequestMeta
) {
  const user = await User.findById(userId);
  if (!user) {
    throw new NotFoundError('User account not found', 'USER_NOT_FOUND');
  }
  if (user.accountStatus !== 'active') {
    throw new ForbiddenError(`Account is ${user.accountStatus}`, 'ACCOUNT_INACTIVE');
  }
  if (user.role === 'admin') {
    throw new ForbiddenError(
      'Administrator accounts cannot register as journalists',
      'ROLE_FORBIDDEN'
    );
  }

  const existingProfile = await JournalistProfile.findOne({ userId: user._id })
    .select('_id')
    .lean();
  if (existingProfile) {
    throw new ConflictError(
      'A journalist profile already exists for this account',
      'JOURNALIST_PROFILE_EXISTS'
    );
  }

  const orgDetails = await resolveExperiencesAndOrganization({
    isIndependent: input.isIndependent,
    organizationId: input.organizationId,
    organizationName: input.organizationName,
    experiences: input.experiences
  });
  const locations = await resolveCoverageLocations(
    input.coverageLocationIds,
    input.primaryLocationId
  );

  const uniqueCategories = Array.from(new Set(input.categories));
  const evidenceKeys = input.verificationEvidenceKeys ?? [];
  const hasEvidence = evidenceKeys.length > 0;

  const profile = await JournalistProfile.create({
    userId: user._id,
    fullName: input.fullName.trim(),
    profilePhotoKey: input.profilePhotoKey?.trim(),
    publicBio: input.publicBio?.trim(),
    isIndependent: orgDetails.isIndependent,
    organizationId: orgDetails.organizationId,
    organizationName: orgDetails.organizationName,
    experiences: orgDetails.experiences ?? [],
    designation: input.designation,
    categories: uniqueCategories,
    yearsOfExperience: input.yearsOfExperience,
    languages:
      input.languages && input.languages.length > 0
        ? Array.from(new Set(input.languages.map((l) => l.trim()).filter(Boolean)))
        : ['Telugu', 'English'],
    registrationStatus: 'submitted',
    verificationStatus: hasEvidence ? 'pending' : 'unverified',
    isAvailable: true
  });

  const primaryId = input.primaryLocationId || String(locations[0]._id);
  await JournalistCoverage.insertMany(
    locations.map((loc) => ({
      journalistProfileId: profile._id,
      userId: user._id,
      locationId: loc._id,
      locationLevel: loc.type,
      ancestors: loc.ancestors ?? [],
      isPrimary: String(loc._id) === primaryId
    }))
  );

  if (hasEvidence) {
    await VerificationRequest.create({
      journalistProfileId: profile._id,
      userId: user._id,
      evidenceKeys,
      notes: input.verificationNotes?.trim(),
      status: 'pending'
    });
  }

  user.fullName = input.fullName.trim();
  if (input.email) {
    user.email = input.email.trim().toLowerCase();
  }
  if (user.role === 'citizen') {
    user.role = 'journalist';
  }
  await user.save();

  await recordAuditLog({
    actorId: String(user._id),
    actorRole: user.role,
    action: 'JOURNALIST_REGISTRATION_SUBMITTED',
    targetType: 'JournalistProfile',
    targetId: String(profile._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: {
      coverageCount: locations.length,
      hasEvidence
    }
  });

  const [hydrated] = await hydrateJournalistProfiles([profile.toObject()], {
    includePrivate: true
  });
  return hydrated;
}

export async function getOwnJournalistProfile(userId: string) {
  const profile = await JournalistProfile.findOne({ userId }).lean();
  if (!profile) {
    throw new NotFoundError('Journalist profile not found', 'JOURNALIST_NOT_FOUND');
  }

  const [hydrated] = await hydrateJournalistProfiles([profile], {
    includePrivate: true
  });

  const verificationRequests = await VerificationRequest.find({
    journalistProfileId: profile._id
  })
    .sort({ createdAt: -1 })
    .limit(5)
    .select('status notes reviewDecisionNotes reviewedAt createdAt')
    .lean();

  return {
    ...hydrated,
    verificationRequests: verificationRequests.map((vr) => ({
      id: String(vr._id),
      status: vr.status,
      notes: vr.notes ?? null,
      reviewDecisionNotes: vr.reviewDecisionNotes ?? null,
      reviewedAt: vr.reviewedAt ?? null,
      createdAt: vr.createdAt
    }))
  };
}

export async function updateOwnJournalistProfile(
  userId: string,
  input: UpdateJournalistInput,
  meta: RequestMeta
) {
  const profile = await JournalistProfile.findOne({ userId });
  if (!profile) {
    throw new NotFoundError('Journalist profile not found', 'JOURNALIST_NOT_FOUND');
  }

  if (input.fullName !== undefined) {
    profile.fullName = input.fullName.trim();
  }
  if (input.profilePhotoKey !== undefined) {
    profile.profilePhotoKey = input.profilePhotoKey.trim() || undefined;
  }
  if (input.publicBio !== undefined) {
    profile.publicBio = input.publicBio.trim() || undefined;
  }
  if (input.designation !== undefined) {
    profile.designation = input.designation;
  }
  if (input.categories !== undefined) {
    profile.categories = Array.from(new Set(input.categories));
  }
  if (input.yearsOfExperience !== undefined) {
    profile.yearsOfExperience = input.yearsOfExperience;
  }
  if (input.languages !== undefined) {
    profile.languages = Array.from(
      new Set(input.languages.map((l) => l.trim()).filter(Boolean))
    );
  }
  if (input.isAvailable !== undefined) {
    profile.isAvailable = input.isAvailable;
  }

  if (
    input.isIndependent !== undefined ||
    input.organizationId !== undefined ||
    input.organizationName !== undefined ||
    input.experiences !== undefined
  ) {
    const nextIndependent = input.isIndependent ?? profile.isIndependent;
    const orgDetails = await resolveExperiencesAndOrganization({
      isIndependent: nextIndependent,
      organizationId:
        input.organizationId ??
        (profile.organizationId ? String(profile.organizationId) : undefined),
      organizationName: input.organizationName ?? profile.organizationName,
      experiences: input.experiences
    });
    profile.isIndependent = orgDetails.isIndependent;
    profile.organizationId = orgDetails.organizationId;
    profile.organizationName = orgDetails.organizationName;
    if (orgDetails.experiences !== undefined) {
      profile.experiences = orgDetails.experiences;
    }
  }

  if (input.coverageLocationIds !== undefined) {
    const locations = await resolveCoverageLocations(
      input.coverageLocationIds,
      input.primaryLocationId
    );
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

  if (input.fullName || input.email) {
    const userUpdate: Record<string, unknown> = {};
    if (input.fullName) userUpdate.fullName = input.fullName.trim();
    if (input.email) userUpdate.email = input.email.trim().toLowerCase();
    await User.updateOne({ _id: userId }, { $set: userUpdate });
  }

  await recordAuditLog({
    actorId: userId,
    actorRole: 'journalist',
    action: 'JOURNALIST_PROFILE_UPDATED',
    targetType: 'JournalistProfile',
    targetId: String(profile._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent
  });

  return getOwnJournalistProfile(userId);
}

export async function submitVerificationRequest(
  userId: string,
  input: { evidenceKeys: string[]; notes?: string },
  meta: RequestMeta
) {
  const profile = await JournalistProfile.findOne({ userId });
  if (!profile) {
    throw new NotFoundError('Journalist profile not found', 'JOURNALIST_NOT_FOUND');
  }
  if (profile.verificationStatus === 'platform_verified') {
    throw new BadRequestError(
      'This journalist profile is already platform verified',
      'ALREADY_VERIFIED'
    );
  }

  const pendingExists = await VerificationRequest.findOne({
    journalistProfileId: profile._id,
    status: 'pending'
  })
    .select('_id')
    .lean();
  if (pendingExists) {
    throw new ConflictError(
      'A verification request is already pending review',
      'VERIFICATION_ALREADY_PENDING'
    );
  }

  const vr = await VerificationRequest.create({
    journalistProfileId: profile._id,
    userId: profile.userId,
    evidenceKeys: input.evidenceKeys,
    notes: input.notes?.trim(),
    status: 'pending'
  });

  profile.verificationStatus = 'pending';
  await profile.save();

  await recordAuditLog({
    actorId: userId,
    actorRole: 'journalist',
    action: 'JOURNALIST_VERIFICATION_REQUESTED',
    targetType: 'VerificationRequest',
    targetId: String(vr._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent
  });

  return {
    id: String(vr._id),
    status: vr.status,
    createdAt: vr.createdAt
  };
}

export async function searchPublicJournalists(filters: SearchJournalistsQuery) {
  const targetLocationId =
    filters.villageId ||
    filters.mandalId ||
    filters.constituencyId ||
    filters.districtId ||
    filters.stateId ||
    filters.locationId;

  let matchingProfileIds: mongoose.Types.ObjectId[] | null = null;

  if (targetLocationId) {
    const targetLoc = await resolveActiveLocationById(targetLocationId);

    if (!targetLoc) {
      return {
        items: [],
        pagination: {
          page: filters.page,
          limit: filters.limit,
          total: 0,
          totalPages: 0
        }
      };
    }

    const coverageQuery = filters.exactOnly
      ? { locationId: targetLoc._id }
      : {
          $or: [
            { locationId: { $in: [targetLoc._id, ...(targetLoc.ancestors ?? [])] } },
            { ancestors: targetLoc._id }
          ]
        };

    const ids = await JournalistCoverage.distinct('journalistProfileId', coverageQuery);
    if (ids.length === 0) {
      return {
        items: [],
        pagination: {
          page: filters.page,
          limit: filters.limit,
          total: 0,
          totalPages: 0
        }
      };
    }
    matchingProfileIds = ids as mongoose.Types.ObjectId[];
  }

  const matchStage: Record<string, unknown> = {
    registrationStatus: 'approved'
  };

  if (matchingProfileIds) {
    matchStage._id = { $in: matchingProfileIds };
  }
  if (filters.category) {
    matchStage.categories = filters.category;
  }
  const andClauses: Array<Record<string, unknown>> = [];
  if (filters.organizationId) {
    const orgObjId = new mongoose.Types.ObjectId(filters.organizationId);
    andClauses.push({
      $or: [{ organizationId: orgObjId }, { 'experiences.organizationId': orgObjId }]
    });
  }
  if (filters.isIndependent !== undefined) {
    matchStage.isIndependent = filters.isIndependent;
  }
  if (filters.verificationStatus) {
    matchStage.verificationStatus = filters.verificationStatus;
  }
  if (filters.q && filters.q.trim()) {
    const regex = new RegExp(escapeRegExp(filters.q.trim()), 'i');
    andClauses.push({
      $or: [
        { fullName: regex },
        { organizationName: regex },
        { 'experiences.organizationName': regex }
      ]
    });
  }
  if (andClauses.length > 0) {
    matchStage.$and = andClauses;
  }

  const skip = (filters.page - 1) * filters.limit;

  const [aggResult] = await JournalistProfile.aggregate([
    { $match: matchStage },
    {
      $lookup: {
        from: User.collection.name,
        localField: 'userId',
        foreignField: '_id',
        pipeline: [
          { $match: { accountStatus: 'active' } },
          { $project: { _id: 1 } }
        ],
        as: 'activeUser'
      }
    },
    { $match: { 'activeUser.0': { $exists: true } } },
    { $sort: { createdAt: -1, fullName: 1 } },
    {
      $facet: {
        items: [{ $skip: skip }, { $limit: filters.limit }],
        totalCount: [{ $count: 'count' }]
      }
    }
  ]);

  const rawItems = (aggResult?.items ?? []) as Array<
    IJournalistProfile & { _id: mongoose.Types.ObjectId }
  >;
  const total: number = aggResult?.totalCount?.[0]?.count ?? 0;

  const items = await hydrateJournalistProfiles(rawItems, { includePrivate: false });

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

export async function getPublicJournalistById(profileId: string) {
  const profile = await JournalistProfile.findOne({
    _id: profileId,
    registrationStatus: 'approved'
  }).lean();

  if (!profile) {
    throw new NotFoundError('Journalist profile not found', 'JOURNALIST_NOT_FOUND');
  }

  const owner = await User.findOne({
    _id: profile.userId,
    accountStatus: 'active'
  })
    .select('_id')
    .lean();

  if (!owner) {
    throw new NotFoundError('Journalist profile not found', 'JOURNALIST_NOT_FOUND');
  }

  const [hydrated] = await hydrateJournalistProfiles([profile], {
    includePrivate: false
  });
  return hydrated;
}
