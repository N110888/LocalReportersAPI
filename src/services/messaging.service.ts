import mongoose from 'mongoose';
import type { UserRole } from '../constants/roles';
import {
  JournalistProfile,
  Message,
  NewsSubmission,
  SubmissionRecipient,
  UserBlock
} from '../models';
import { emitThreadMessage } from '../realtime/socket';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError
} from '../utils/errors';
import { recordAuditLog } from './audit.service';
import { dispatchNotification } from './push.service';

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

export interface ThreadAccessContext {
  submissionId: string;
  submissionTitle: string;
  journalistProfileId: string;
  citizenId: string;
  journalistUserId: string;
  senderRole: 'citizen' | 'journalist';
  allowJournalistContact: boolean;
  submissionStatus: string;
}

export async function resolveThreadAccess(
  userId: string,
  userRole: UserRole,
  submissionId: string,
  journalistProfileId?: string
): Promise<ThreadAccessContext> {
  if (!mongoose.isValidObjectId(submissionId)) {
    throw new BadRequestError('Invalid submissionId', 'INVALID_IDENTIFIER');
  }

  const submission = await NewsSubmission.findById(submissionId)
    .select('_id citizenId title allowJournalistContact status')
    .lean();
  if (!submission) {
    throw new NotFoundError('Submission not found', 'SUBMISSION_NOT_FOUND');
  }

  const isCitizenOwner = String(submission.citizenId) === userId;

  if (isCitizenOwner) {
    if (!journalistProfileId || !mongoose.isValidObjectId(journalistProfileId)) {
      throw new BadRequestError(
        'journalistProfileId is required to open a citizen-journalist thread',
        'JOURNALIST_PROFILE_REQUIRED'
      );
    }

    const recipient = await SubmissionRecipient.findOne({
      submissionId: submission._id,
      journalistProfileId
    })
      .select('journalistProfileId journalistUserId')
      .lean();

    if (!recipient) {
      throw new NotFoundError(
        'Selected journalist is not an assigned recipient for this submission',
        'RECIPIENT_NOT_FOUND'
      );
    }

    return {
      submissionId: String(submission._id),
      submissionTitle: submission.title,
      journalistProfileId: String(recipient.journalistProfileId),
      citizenId: String(submission.citizenId),
      journalistUserId: String(recipient.journalistUserId),
      senderRole: 'citizen',
      allowJournalistContact: submission.allowJournalistContact,
      submissionStatus: submission.status
    };
  }

  if (userRole !== 'journalist') {
    throw new ForbiddenError(
      'Only the submission citizen or an assigned recipient journalist can access this thread',
      'MESSAGE_FORBIDDEN'
    );
  }

  const profile = await JournalistProfile.findOne({
    userId,
    registrationStatus: 'approved'
  })
    .select('_id')
    .lean();

  if (!profile) {
    throw new ForbiddenError(
      'Approved journalist profile is required',
      'JOURNALIST_NOT_APPROVED'
    );
  }

  if (journalistProfileId && journalistProfileId !== String(profile._id)) {
    throw new ForbiddenError(
      'You cannot access another journalist conversation thread',
      'MESSAGE_FORBIDDEN'
    );
  }

  const recipient = await SubmissionRecipient.findOne({
    submissionId: submission._id,
    journalistProfileId: profile._id
  })
    .select('journalistProfileId journalistUserId')
    .lean();

  if (!recipient) {
    throw new ForbiddenError(
      'You are not an assigned recipient for this submission',
      'MESSAGE_FORBIDDEN'
    );
  }

  return {
    submissionId: String(submission._id),
    submissionTitle: submission.title,
    journalistProfileId: String(profile._id),
    citizenId: String(submission.citizenId),
    journalistUserId: String(recipient.journalistUserId),
    senderRole: 'journalist',
    allowJournalistContact: submission.allowJournalistContact,
    submissionStatus: submission.status
  };
}

async function assertNotBlocked(userA: string, userB: string): Promise<void> {
  const block = await UserBlock.findOne({
    $or: [
      { blockerId: userA, blockedUserId: userB },
      { blockerId: userB, blockedUserId: userA }
    ]
  })
    .select('_id')
    .lean();

  if (block) {
    throw new ForbiddenError(
      'Messaging is unavailable because one participant has blocked the other',
      'USER_BLOCKED'
    );
  }
}

export async function listThreadMessages(
  userId: string,
  userRole: UserRole,
  params: {
    submissionId: string;
    journalistProfileId?: string;
    page: number;
    limit: number;
  }
) {
  const ctx = await resolveThreadAccess(
    userId,
    userRole,
    params.submissionId,
    params.journalistProfileId
  );

  const skip = (params.page - 1) * params.limit;
  const query = {
    submissionId: ctx.submissionId,
    journalistProfileId: ctx.journalistProfileId
  };

  const [rows, total] = await Promise.all([
    Message.find(query)
      .sort({ createdAt: 1 })
      .skip(skip)
      .limit(params.limit)
      .lean(),
    Message.countDocuments(query)
  ]);

  const readField =
    ctx.senderRole === 'citizen' ? 'readByCitizenAt' : 'readByJournalistAt';
  await Message.updateMany(
    {
      ...query,
      senderId: { $ne: userId },
      [readField]: { $exists: false }
    },
    { $set: { [readField]: new Date() } }
  );

  return {
    thread: {
      submissionId: ctx.submissionId,
      journalistProfileId: ctx.journalistProfileId,
      allowJournalistContact: ctx.allowJournalistContact,
      submissionStatus: ctx.submissionStatus
    },
    items: rows.map((m) => ({
      id: String(m._id),
      submissionId: String(m.submissionId),
      journalistProfileId: String(m.journalistProfileId),
      senderRole: m.senderRole,
      isOwnMessage: String(m.senderId) === userId,
      body: m.isDeleted ? '[Removed by moderation]' : m.body,
      isDeleted: m.isDeleted,
      createdAt: m.createdAt
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / params.limit)
    }
  };
}

export async function sendThreadMessage(
  userId: string,
  userRole: UserRole,
  input: {
    submissionId: string;
    journalistProfileId?: string;
    body: string;
  },
  meta: RequestMeta
) {
  const trimmedBody = input.body.trim();
  if (!trimmedBody || trimmedBody.length > 2000) {
    throw new BadRequestError(
      'Message body must be between 1 and 2000 characters',
      'INVALID_MESSAGE_BODY'
    );
  }

  const ctx = await resolveThreadAccess(
    userId,
    userRole,
    input.submissionId,
    input.journalistProfileId
  );

  if (ctx.senderRole === 'journalist' && !ctx.allowJournalistContact) {
    throw new ForbiddenError(
      'Citizen has not permitted direct contact on this submission',
      'CONTACT_NOT_PERMITTED'
    );
  }

  await assertNotBlocked(ctx.citizenId, ctx.journalistUserId);

  const now = new Date();
  const created = await Message.create({
    submissionId: ctx.submissionId,
    journalistProfileId: ctx.journalistProfileId,
    citizenId: ctx.citizenId,
    journalistUserId: ctx.journalistUserId,
    senderId: userId,
    senderRole: ctx.senderRole,
    body: trimmedBody,
    ...(ctx.senderRole === 'citizen'
      ? { readByCitizenAt: now }
      : { readByJournalistAt: now }),
    isDeleted: false
  });

  const serialized = {
    id: String(created._id),
    submissionId: String(created.submissionId),
    journalistProfileId: String(created.journalistProfileId),
    senderRole: created.senderRole,
    body: created.body,
    isDeleted: created.isDeleted,
    createdAt: created.createdAt
  };

  const recipientUserId =
    ctx.senderRole === 'citizen' ? ctx.journalistUserId : ctx.citizenId;

  emitThreadMessage({
    submissionId: ctx.submissionId,
    journalistProfileId: ctx.journalistProfileId,
    recipientUserId,
    message: serialized
  });

  await dispatchNotification({
    userId: recipientUserId,
    type: 'new_message',
    title:
      ctx.senderRole === 'citizen'
        ? `New message from citizen on "${ctx.submissionTitle}"`
        : `New message from reporter on "${ctx.submissionTitle}"`,
    body: trimmedBody.slice(0, 140),
    data: {
      submissionId: ctx.submissionId,
      journalistProfileId: ctx.journalistProfileId
    }
  });

  await recordAuditLog({
    actorId: userId,
    actorRole: userRole,
    action: 'THREAD_MESSAGE_SENT',
    targetType: 'Message',
    targetId: String(created._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: {
      submissionId: ctx.submissionId,
      senderRole: ctx.senderRole
    }
  });

  return {
    ...serialized,
    isOwnMessage: true
  };
}

export async function updateSubmissionContactPermission(
  userId: string,
  submissionId: string,
  allowJournalistContact: boolean,
  meta: RequestMeta
) {
  const submission = await NewsSubmission.findById(submissionId);
  if (!submission) {
    throw new NotFoundError('Submission not found', 'SUBMISSION_NOT_FOUND');
  }
  if (String(submission.citizenId) !== userId) {
    throw new ForbiddenError(
      'Only the submission owner can change contact permissions',
      'SUBMISSION_FORBIDDEN'
    );
  }

  submission.allowJournalistContact = allowJournalistContact;
  await submission.save();

  await recordAuditLog({
    actorId: userId,
    actorRole: 'citizen',
    action: 'SUBMISSION_CONTACT_PERMISSION_UPDATED',
    targetType: 'NewsSubmission',
    targetId: String(submission._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: { allowJournalistContact }
  });

  return {
    submissionId: String(submission._id),
    allowJournalistContact: submission.allowJournalistContact
  };
}
