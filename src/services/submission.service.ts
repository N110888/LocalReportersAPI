import mongoose from 'mongoose';
import type { NewsCategory } from '../constants/categories';
import type { UserRole } from '../constants/roles';
import {
  Attachment,
  JournalistCoverage,
  JournalistProfile,
  NewsSubmission,
  SubmissionRecipient,
  User,
  type RecipientLeadStatus
} from '../models';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError
} from '../utils/errors';
import { recordAuditLog } from './audit.service';
import { resolveActiveLocationById, resolveLocationsByIds } from './location.service';
import { dispatchNotification } from './push.service';
import { resolveAttachmentAccessUrls } from './storage.service';

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

export interface CreateSubmissionInput {
  title: string;
  description: string;
  category: NewsCategory;
  incidentAt: string;
  locationId: string;
  locationDetails?: string;
  isConfidential: boolean;
  allowJournalistContact: boolean;
  attachmentIds?: string[];
  recipientMode: 'selected' | 'all_matching';
  selectedJournalistIds?: string[];
}

interface ResolvedRecipient {
  profileId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
}

const ALLOWED_LEAD_TRANSITIONS: Record<RecipientLeadStatus, RecipientLeadStatus[]> = {
  delivered: ['received', 'reviewing', 'closed'],
  received: ['reviewing', 'verified', 'closed'],
  reviewing: ['verified', 'published', 'closed'],
  verified: ['published', 'closed'],
  published: ['closed'],
  closed: []
};

const STATUS_RANK: Record<RecipientLeadStatus, number> = {
  closed: 0,
  delivered: 1,
  received: 2,
  reviewing: 3,
  verified: 4,
  published: 5
};

async function resolveApprovedRecipients(
  locationDoc: { _id: unknown; ancestors?: unknown[] },
  recipientMode: 'selected' | 'all_matching',
  selectedJournalistIds?: string[]
): Promise<ResolvedRecipient[]> {
  if (recipientMode === 'all_matching') {
    const candidateIds = await JournalistCoverage.distinct('journalistProfileId', {
      $or: [
        {
          locationId: {
            $in: [locationDoc._id, ...(locationDoc.ancestors ?? [])]
          }
        },
        { ancestors: locationDoc._id }
      ]
    });

    if (candidateIds.length === 0) {
      throw new BadRequestError(
        'No approved journalists currently cover the selected locality',
        'NO_MATCHING_JOURNALISTS'
      );
    }

    const approvedProfiles = await JournalistProfile.find({
      _id: { $in: candidateIds },
      registrationStatus: 'approved'
    })
      .select('_id userId')
      .lean();

    if (approvedProfiles.length === 0) {
      throw new BadRequestError(
        'No approved journalists currently cover the selected locality',
        'NO_MATCHING_JOURNALISTS'
      );
    }

    const activeUsers = await User.find({
      _id: { $in: approvedProfiles.map((p) => p.userId) },
      accountStatus: 'active'
    })
      .select('_id')
      .lean();
    const activeSet = new Set(activeUsers.map((u) => String(u._id)));

    const activeRecipients = approvedProfiles
      .filter((p) => activeSet.has(String(p.userId)))
      .map((p) => ({
        profileId: p._id as mongoose.Types.ObjectId,
        userId: p.userId as mongoose.Types.ObjectId
      }));

    if (activeRecipients.length === 0) {
      throw new BadRequestError(
        'No active approved journalists cover the selected locality',
        'NO_MATCHING_JOURNALISTS'
      );
    }

    return activeRecipients;
  }

  const uniqueIds = Array.from(new Set(selectedJournalistIds ?? []));
  if (uniqueIds.length === 0) {
    throw new BadRequestError(
      'Select at least one journalist or choose all_matching recipients',
      'RECIPIENTS_REQUIRED'
    );
  }

  const profiles = await JournalistProfile.find({
    _id: { $in: uniqueIds.map((id) => new mongoose.Types.ObjectId(id)) },
    registrationStatus: 'approved'
  })
    .select('_id userId')
    .lean();

  if (profiles.length !== uniqueIds.length) {
    throw new BadRequestError(
      'One or more selected journalists are invalid or not approved',
      'INVALID_RECIPIENT'
    );
  }

  const activeUsers = await User.find({
    _id: { $in: profiles.map((p) => p.userId) },
    accountStatus: 'active'
  })
    .select('_id')
    .lean();
  if (activeUsers.length !== profiles.length) {
    throw new BadRequestError(
      'One or more selected journalists are currently inactive',
      'INVALID_RECIPIENT'
    );
  }

  return profiles.map((p) => ({
    profileId: p._id as mongoose.Types.ObjectId,
    userId: p.userId as mongoose.Types.ObjectId
  }));
}

async function hydrateSubmissions(
  docs: Array<{
    _id: unknown;
    citizenId: unknown;
    title: string;
    description: string;
    category: string;
    incidentAt: Date;
    locationId: unknown;
    locationDetails?: string;
    isConfidential: boolean;
    allowJournalistContact: boolean;
    status: string;
    attachmentIds: unknown[];
    selectedJournalistProfileIds: unknown[];
    publicationReference?: string;
    createdAt: Date;
    updatedAt: Date;
  }>,
  viewerRole: 'citizen' | 'journalist' | 'admin',
  viewerJournalistProfileId?: string
) {
  if (docs.length === 0) return [];

  const submissionIds = docs.map((d) => new mongoose.Types.ObjectId(String(d._id)));
  const locationIds = Array.from(new Set(docs.map((d) => String(d.locationId))));
  const attachmentIds = Array.from(
    new Set(docs.flatMap((d) => (d.attachmentIds ?? []).map((id) => String(id))))
  );
  const journalistIds = Array.from(
    new Set(
      docs.flatMap((d) => (d.selectedJournalistProfileIds ?? []).map((id) => String(id)))
    )
  );

  const [locMap, attachments, journalists, recipientRows] = await Promise.all([
    resolveLocationsByIds(locationIds, { includeInactive: true }),
    attachmentIds.length > 0
      ? Attachment.find({ _id: { $in: attachmentIds } })
          .select('storageKey originalFileName mimeType mediaKind sizeBytes uploadStatus scanStatus')
          .lean()
      : Promise.resolve([]),
    journalistIds.length > 0
      ? JournalistProfile.find({ _id: { $in: journalistIds } })
          .select('fullName designation organizationName isIndependent')
          .lean()
      : Promise.resolve([]),
    SubmissionRecipient.find({ submissionId: { $in: submissionIds } }).lean()
  ]);

  const attachmentUrls = await Promise.all(
    attachments.map(async (a) => {
      if (a.uploadStatus !== 'uploaded' || a.scanStatus === 'flagged') {
        return [String(a._id), { previewUrl: null, downloadUrl: null }] as const;
      }
      const urls = await resolveAttachmentAccessUrls({
        storageKey: a.storageKey,
        originalFileName: a.originalFileName
      });
      return [String(a._id), urls] as const;
    })
  );
  const attachmentUrlMap = new Map(attachmentUrls);

  const attMap = new Map(attachments.map((a) => [String(a._id), a]));
  const journoMap = new Map(journalists.map((j) => [String(j._id), j]));

  const recipientMapBySubmission = new Map<
    string,
    Map<string, (typeof recipientRows)[number]>
  >();
  for (const row of recipientRows) {
    const subKey = String(row.submissionId);
    const map = recipientMapBySubmission.get(subKey) ?? new Map();
    map.set(String(row.journalistProfileId), row);
    recipientMapBySubmission.set(subKey, map);
  }

  return docs.map((doc) => {
    const loc = locMap.get(String(doc.locationId));
    const recRows = recipientMapBySubmission.get(String(doc._id));

    const resolvedAttachments = (doc.attachmentIds ?? [])
      .map((id) => attMap.get(String(id)))
      .filter(Boolean)
      .map((a) => {
        const urls = attachmentUrlMap.get(String(a!._id));
        return {
          id: String(a!._id),
          originalFileName: a!.originalFileName,
          mimeType: a!.mimeType,
          mediaKind: a!.mediaKind,
          sizeBytes: a!.sizeBytes,
          previewUrl: urls?.previewUrl ?? null,
          downloadUrl: urls?.downloadUrl ?? null
        };
      });

    const resolvedRecipients = (doc.selectedJournalistProfileIds ?? [])
      .map((id) => {
        const j = journoMap.get(String(id));
        if (!j) return null;
        const rec = recRows?.get(String(id));
        return {
          id: String(j._id),
          fullName: j.fullName,
          designation: j.designation,
          organizationName: j.isIndependent ? 'Independent' : j.organizationName ?? null,
          deliveryStatus: rec?.deliveryStatus ?? 'delivered',
          leadStatus: rec?.leadStatus ?? 'delivered',
          acknowledgedAt: rec?.acknowledgedAt ?? null,
          publicationReference: rec?.publicationReference ?? null,
          journalistNotes: rec?.journalistNotes ?? null
        };
      })
      .filter(Boolean);

    const myRec =
      viewerJournalistProfileId && recRows
        ? recRows.get(viewerJournalistProfileId)
        : undefined;

    return {
      id: String(doc._id),
      title: doc.title,
      description: doc.description,
      category: doc.category,
      incidentAt: doc.incidentAt,
      location: loc
        ? { id: String(loc._id), code: loc.code, name: loc.name, type: loc.type }
        : null,
      locationDetails: doc.locationDetails ?? null,
      isConfidential: doc.isConfidential,
      allowJournalistContact: doc.allowJournalistContact,
      status: doc.status,
      attachments: resolvedAttachments,
      recipients: viewerRole === 'journalist' ? undefined : resolvedRecipients,
      recipientCount: resolvedRecipients.length,
      ...(myRec
        ? {
            myRecipientState: {
              deliveryStatus: myRec.deliveryStatus,
              leadStatus: myRec.leadStatus,
              isSaved: myRec.isSaved,
              acknowledgedAt: myRec.acknowledgedAt ?? null,
              publicationReference: myRec.publicationReference ?? null,
              journalistNotes: myRec.journalistNotes ?? null
            }
          }
        : {}),
      publicationReference: doc.publicationReference ?? null,
      ...(viewerRole === 'citizen' ? { citizenId: String(doc.citizenId) } : {}),
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt
    };
  });
}

export async function createSubmission(
  userId: string,
  userRole: UserRole,
  input: CreateSubmissionInput,
  meta: RequestMeta
) {
  if (userRole === 'admin') {
    throw new ForbiddenError(
      'Administrator accounts cannot create citizen news submissions',
      'ROLE_FORBIDDEN'
    );
  }

  const incidentDate = new Date(input.incidentAt);
  if (Number.isNaN(incidentDate.getTime())) {
    throw new BadRequestError('Invalid incidentAt timestamp', 'INVALID_DATE');
  }
  if (incidentDate.getTime() > Date.now() + 5 * 60 * 1000) {
    throw new BadRequestError(
      'Incident date/time cannot be in the future',
      'INVALID_INCIDENT_DATE'
    );
  }

  const locationDoc = await resolveActiveLocationById(input.locationId);
  if (!locationDoc) {
    throw new BadRequestError('Selected location is invalid or inactive', 'INVALID_LOCATION');
  }

  const recipients = await resolveApprovedRecipients(
    locationDoc,
    input.recipientMode,
    input.selectedJournalistIds
  );

  const uniqueAttachmentIds = Array.from(new Set(input.attachmentIds ?? []));
  if (uniqueAttachmentIds.length > 0) {
    const attachments = await Attachment.find({
      _id: { $in: uniqueAttachmentIds.map((id) => new mongoose.Types.ObjectId(id)) },
      ownerId: userId,
      uploadStatus: 'uploaded',
      scanStatus: { $ne: 'flagged' },
      submissionId: { $exists: false }
    })
      .select('_id')
      .lean();

    if (attachments.length !== uniqueAttachmentIds.length) {
      throw new BadRequestError(
        'One or more attachments are invalid, unconfirmed, or already linked',
        'INVALID_ATTACHMENTS'
      );
    }
  }

  const submission = await NewsSubmission.create({
    citizenId: userId,
    title: input.title.trim(),
    description: input.description.trim(),
    category: input.category,
    incidentAt: incidentDate,
    locationId: locationDoc._id,
    locationAncestors: locationDoc.ancestors ?? [],
    locationDetails: input.locationDetails?.trim(),
    isConfidential: input.isConfidential,
    allowJournalistContact: input.allowJournalistContact,
    status: 'delivered',
    attachmentIds: uniqueAttachmentIds.map((id) => new mongoose.Types.ObjectId(id)),
    selectedJournalistProfileIds: recipients.map((r) => r.profileId)
  });

  await SubmissionRecipient.insertMany(
    recipients.map((r) => ({
      submissionId: submission._id,
      journalistProfileId: r.profileId,
      journalistUserId: r.userId,
      deliveryStatus: 'delivered',
      leadStatus: 'delivered',
      isSaved: false
    }))
  );

  if (uniqueAttachmentIds.length > 0) {
    await Attachment.updateMany(
      { _id: { $in: uniqueAttachmentIds.map((id) => new mongoose.Types.ObjectId(id)) } },
      { $set: { submissionId: submission._id } }
    );
  }

  // Deduplicated push notification dispatch (once per unique recipient user)
  const notifiedUsers = new Set<string>();
  await Promise.all(
    recipients.map((r) => {
      const uid = String(r.userId);
      if (notifiedUsers.has(uid)) return Promise.resolve(null);
      notifiedUsers.add(uid);
      return dispatchNotification({
        userId: uid,
        type: 'new_submission_lead',
        title: `New ${input.category.replace('_', ' ')} lead in ${locationDoc.name}`,
        body: input.title.trim(),
        data: {
          submissionId: String(submission._id),
          status: 'delivered'
        }
      });
    })
  );

  await recordAuditLog({
    actorId: userId,
    actorRole: userRole,
    action: 'NEWS_SUBMISSION_CREATED',
    targetType: 'NewsSubmission',
    targetId: String(submission._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: {
      recipientMode: input.recipientMode,
      recipientCount: recipients.length,
      attachmentCount: uniqueAttachmentIds.length
    }
  });

  const [hydrated] = await hydrateSubmissions([submission.toObject()], 'citizen');
  return hydrated;
}

export async function listMySubmissions(
  userId: string,
  userRole: UserRole,
  filters: {
    view?: 'sent' | 'received';
    filter?: 'new' | 'received' | 'saved';
    page: number;
    limit: number;
  }
) {
  const skip = (filters.page - 1) * filters.limit;

  if (userRole === 'journalist' && filters.view !== 'sent') {
    const profile = await JournalistProfile.findOne({
      userId,
      registrationStatus: 'approved'
    })
      .select('_id')
      .lean();

    if (!profile) {
      return {
        items: [],
        pagination: { page: filters.page, limit: filters.limit, total: 0, totalPages: 0 }
      };
    }

    const recQuery: Record<string, unknown> = { journalistProfileId: profile._id };
    if (filters.filter === 'new') {
      recQuery.leadStatus = 'delivered';
    } else if (filters.filter === 'saved') {
      recQuery.isSaved = true;
    }

    const [recRows, total] = await Promise.all([
      SubmissionRecipient.find(recQuery)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(filters.limit)
        .select('submissionId')
        .lean(),
      SubmissionRecipient.countDocuments(recQuery)
    ]);

    if (recRows.length === 0) {
      return {
        items: [],
        pagination: {
          page: filters.page,
          limit: filters.limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit)
        }
      };
    }

    const subIds = recRows.map((r) => r.submissionId);
    const docs = await NewsSubmission.find({ _id: { $in: subIds } }).lean();
    const docMap = new Map(docs.map((d) => [String(d._id), d]));
    const orderedDocs = subIds
      .map((id) => docMap.get(String(id)))
      .filter((d): d is NonNullable<typeof d> => Boolean(d));

    return {
      items: await hydrateSubmissions(orderedDocs, 'journalist', String(profile._id)),
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit)
      }
    };
  }

  const query = { citizenId: userId };
  const [docs, total] = await Promise.all([
    NewsSubmission.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(filters.limit)
      .lean(),
    NewsSubmission.countDocuments(query)
  ]);

  return {
    items: await hydrateSubmissions(docs, 'citizen'),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit)
    }
  };
}

export async function getSubmissionById(
  userId: string,
  userRole: UserRole,
  submissionId: string,
  meta: RequestMeta
) {
  const submission = await NewsSubmission.findById(submissionId).lean();
  if (!submission) {
    throw new NotFoundError('Submission not found', 'SUBMISSION_NOT_FOUND');
  }

  const isOwner = String(submission.citizenId) === userId;
  let viewerRole: 'citizen' | 'journalist' | 'admin' = 'citizen';
  let viewerProfileId: string | undefined;
  let authorized = isOwner;

  if (!authorized && userRole === 'admin') {
    authorized = true;
    viewerRole = 'admin';
  } else if (!authorized && userRole === 'journalist') {
    const profile = await JournalistProfile.findOne({
      userId,
      registrationStatus: 'approved'
    })
      .select('_id')
      .lean();
    if (
      profile &&
      submission.selectedJournalistProfileIds.some(
        (id) => String(id) === String(profile._id)
      )
    ) {
      authorized = true;
      viewerRole = 'journalist';
      viewerProfileId = String(profile._id);
    }
  }

  if (!authorized) {
    throw new ForbiddenError(
      'You are not authorized to access this submission',
      'SUBMISSION_FORBIDDEN'
    );
  }

  if (!isOwner && submission.isConfidential) {
    await recordAuditLog({
      actorId: userId,
      actorRole: userRole,
      action: 'CONFIDENTIAL_SUBMISSION_ACCESSED',
      targetType: 'NewsSubmission',
      targetId: String(submission._id),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent
    });
  }

  const [hydrated] = await hydrateSubmissions([submission], viewerRole, viewerProfileId);
  return hydrated;
}

export async function updateSubmissionStatus(
  userId: string,
  userRole: UserRole,
  submissionId: string,
  input: {
    status: RecipientLeadStatus;
    publicationReference?: string;
    journalistNotes?: string;
    requestAdditionalInfo?: boolean;
  },
  meta: RequestMeta
) {
  if (userRole !== 'journalist') {
    throw new ForbiddenError(
      'Only approved recipient journalists can update submission review status',
      'ROLE_FORBIDDEN'
    );
  }

  const profile = await JournalistProfile.findOne({
    userId,
    registrationStatus: 'approved'
  })
    .select('_id fullName')
    .lean();

  if (!profile) {
    throw new ForbiddenError(
      'An approved journalist profile is required',
      'JOURNALIST_NOT_APPROVED'
    );
  }

  const recipient = await SubmissionRecipient.findOne({
    submissionId,
    journalistProfileId: profile._id
  });
  if (!recipient) {
    throw new ForbiddenError(
      'You are not an assigned recipient for this submission',
      'SUBMISSION_FORBIDDEN'
    );
  }

  const allowedNext = ALLOWED_LEAD_TRANSITIONS[recipient.leadStatus] ?? [];
  if (!allowedNext.includes(input.status)) {
    throw new BadRequestError(
      `Cannot transition lead status from "${recipient.leadStatus}" to "${input.status}"`,
      'INVALID_STATUS_TRANSITION'
    );
  }

  const now = new Date();
  recipient.leadStatus = input.status;
  if (input.status === 'received' && !recipient.acknowledgedAt) {
    recipient.acknowledgedAt = now;
  } else if (input.status === 'reviewing') {
    if (!recipient.acknowledgedAt) recipient.acknowledgedAt = now;
    recipient.reviewedAt = now;
  } else if (input.status === 'verified') {
    recipient.verifiedAt = now;
  } else if (input.status === 'published') {
    recipient.publishedAt = now;
  } else if (input.status === 'closed') {
    recipient.closedAt = now;
  }

  if (input.publicationReference !== undefined) {
    recipient.publicationReference = input.publicationReference.trim() || undefined;
  }
  if (input.journalistNotes !== undefined) {
    recipient.journalistNotes = input.journalistNotes.trim() || undefined;
  }

  await recipient.save();

  // Recompute aggregate NewsSubmission status monotonically across all recipients
  const allRecipients = await SubmissionRecipient.find({ submissionId })
    .select('leadStatus publicationReference')
    .lean();
  const nonClosed = allRecipients.filter((r) => r.leadStatus !== 'closed');

  let aggregateStatus: RecipientLeadStatus = 'closed';
  if (nonClosed.length > 0) {
    aggregateStatus = nonClosed.reduce<RecipientLeadStatus>((best, cur) => {
      return STATUS_RANK[cur.leadStatus] > STATUS_RANK[best] ? cur.leadStatus : best;
    }, nonClosed[0].leadStatus);
  }

  const publishedRef =
    input.status === 'published' && input.publicationReference
      ? input.publicationReference.trim()
      : allRecipients.find((r) => r.publicationReference)?.publicationReference;

  const submission = await NewsSubmission.findByIdAndUpdate(
    submissionId,
    {
      $set: {
        status: aggregateStatus,
        ...(publishedRef ? { publicationReference: publishedRef } : {})
      }
    },
    { new: true }
  ).lean();

  if (!submission) {
    throw new NotFoundError('Submission not found', 'SUBMISSION_NOT_FOUND');
  }

  await recordAuditLog({
    actorId: userId,
    actorRole: 'journalist',
    action: 'SUBMISSION_STATUS_UPDATED',
    targetType: 'NewsSubmission',
    targetId: submissionId,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: {
      journalistProfileId: String(profile._id),
      leadStatus: input.status,
      aggregateStatus
    }
  });

  const isInfoRequest = Boolean(input.requestAdditionalInfo && input.journalistNotes);
  await dispatchNotification({
    userId: String(submission.citizenId),
    type: isInfoRequest ? 'info_requested' : 'submission_status_updated',
    title: isInfoRequest
      ? `${profile.fullName} requested additional details`
      : `Submission marked "${input.status}"`,
    body: isInfoRequest
      ? `${submission.title}: ${input.journalistNotes!.trim()}`
      : `Update on "${submission.title}" from ${profile.fullName}.`,
    data: {
      submissionId,
      status: input.status
    }
  });

  const [hydrated] = await hydrateSubmissions(
    [submission],
    'journalist',
    String(profile._id)
  );
  return hydrated;
}

export async function toggleSaveLead(
  userId: string,
  userRole: UserRole,
  submissionId: string,
  isSaved: boolean
) {
  if (userRole !== 'journalist') {
    throw new ForbiddenError('Only journalists can save leads', 'ROLE_FORBIDDEN');
  }
  const profile = await JournalistProfile.findOne({
    userId,
    registrationStatus: 'approved'
  })
    .select('_id')
    .lean();
  if (!profile) {
    throw new ForbiddenError('Approved journalist profile required', 'JOURNALIST_NOT_APPROVED');
  }

  const recipient = await SubmissionRecipient.findOneAndUpdate(
    { submissionId, journalistProfileId: profile._id },
    { $set: { isSaved } },
    { new: true }
  ).lean();

  if (!recipient) {
    throw new ForbiddenError(
      'You are not an assigned recipient for this submission',
      'SUBMISSION_FORBIDDEN'
    );
  }

  return {
    submissionId,
    isSaved: recipient.isSaved
  };
}
