import mongoose from 'mongoose';
import type { UserRole } from '../constants/roles';
import {
  JournalistProfile,
  Message,
  NewsSubmission,
  Report,
  User,
  UserBlock,
  type ReportReasonCategory,
  type ReportStatus,
  type ReportTargetType
} from '../models';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError
} from '../utils/errors';
import { recordAuditLog } from './audit.service';

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

export async function createAbuseReport(
  reporterId: string,
  reporterRole: UserRole,
  input: {
    targetType: ReportTargetType;
    targetId: string;
    reasonCategory: ReportReasonCategory;
    description: string;
  },
  meta: RequestMeta
) {
  let exists = false;
  if (input.targetType === 'journalist_profile') {
    exists = Boolean(
      await JournalistProfile.exists({ _id: input.targetId })
    );
  } else if (input.targetType === 'news_submission') {
    exists = Boolean(await NewsSubmission.exists({ _id: input.targetId }));
  } else if (input.targetType === 'message') {
    exists = Boolean(await Message.exists({ _id: input.targetId }));
  } else if (input.targetType === 'user') {
    exists = Boolean(await User.exists({ _id: input.targetId }));
  }

  if (!exists) {
    throw new NotFoundError('Reported target was not found', 'REPORT_TARGET_NOT_FOUND');
  }

  const report = await Report.create({
    reporterId,
    targetType: input.targetType,
    targetId: input.targetId,
    reasonCategory: input.reasonCategory,
    description: input.description.trim(),
    status: 'open',
    takedownApplied: false
  });

  await recordAuditLog({
    actorId: reporterId,
    actorRole: reporterRole,
    action: 'ABUSE_REPORT_CREATED',
    targetType: 'Report',
    targetId: String(report._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: {
      reportedTargetType: input.targetType,
      reportedTargetId: input.targetId,
      reasonCategory: input.reasonCategory
    }
  });

  return {
    id: String(report._id),
    targetType: report.targetType,
    targetId: String(report.targetId),
    reasonCategory: report.reasonCategory,
    description: report.description,
    status: report.status,
    takedownApplied: report.takedownApplied,
    createdAt: report.createdAt
  };
}

export async function listMyReports(reporterId: string, page: number, limit: number) {
  const skip = (page - 1) * limit;
  const query = { reporterId };
  const [docs, total] = await Promise.all([
    Report.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Report.countDocuments(query)
  ]);

  return {
    items: docs.map((r) => ({
      id: String(r._id),
      targetType: r.targetType,
      targetId: String(r.targetId),
      reasonCategory: r.reasonCategory,
      description: r.description,
      status: r.status,
      takedownApplied: r.takedownApplied,
      resolutionNotes: r.resolutionNotes ?? null,
      createdAt: r.createdAt
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit)
    }
  };
}

export async function blockUser(
  blockerId: string,
  blockerRole: UserRole,
  blockedUserId: string,
  reason: string | undefined,
  meta: RequestMeta
) {
  if (blockerId === blockedUserId) {
    throw new BadRequestError('You cannot block your own account', 'INVALID_BLOCK');
  }

  const target = await User.findById(blockedUserId).select('_id role').lean();
  if (!target) {
    throw new NotFoundError('User not found', 'USER_NOT_FOUND');
  }
  if (target.role === 'admin') {
    throw new ForbiddenError('Administrator accounts cannot be blocked', 'FORBIDDEN');
  }

  await UserBlock.findOneAndUpdate(
    { blockerId, blockedUserId },
    { $set: { reason: reason?.trim() || undefined } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  await recordAuditLog({
    actorId: blockerId,
    actorRole: blockerRole,
    action: 'USER_BLOCKED',
    targetType: 'User',
    targetId: blockedUserId,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent
  });

  return { blockedUserId, blocked: true };
}

export async function unblockUser(
  blockerId: string,
  blockerRole: UserRole,
  blockedUserId: string,
  meta: RequestMeta
) {
  await UserBlock.deleteOne({ blockerId, blockedUserId });

  await recordAuditLog({
    actorId: blockerId,
    actorRole: blockerRole,
    action: 'USER_UNBLOCKED',
    targetType: 'User',
    targetId: blockedUserId,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent
  });

  return { blockedUserId, blocked: false };
}

export async function listBlockedUsers(blockerId: string) {
  const blocks = await UserBlock.find({ blockerId })
    .sort({ createdAt: -1 })
    .lean();

  return blocks.map((b) => ({
    id: String(b._id),
    blockedUserId: String(b.blockedUserId),
    reason: b.reason ?? null,
    createdAt: b.createdAt
  }));
}

export async function listReportsForAdmin(filters: {
  status?: ReportStatus;
  targetType?: ReportTargetType;
  reasonCategory?: ReportReasonCategory;
  page: number;
  limit: number;
}) {
  const query: Record<string, unknown> = {};
  if (filters.status) query.status = filters.status;
  if (filters.targetType) query.targetType = filters.targetType;
  if (filters.reasonCategory) query.reasonCategory = filters.reasonCategory;

  const skip = (filters.page - 1) * filters.limit;

  const [docs, total] = await Promise.all([
    Report.find(query).sort({ createdAt: -1 }).skip(skip).limit(filters.limit).lean(),
    Report.countDocuments(query)
  ]);

  return {
    items: docs.map((r) => ({
      id: String(r._id),
      reporterId: String(r.reporterId),
      targetType: r.targetType,
      targetId: String(r.targetId),
      reasonCategory: r.reasonCategory,
      description: r.description,
      status: r.status,
      takedownApplied: r.takedownApplied,
      reviewedBy: r.reviewedBy ? String(r.reviewedBy) : null,
      reviewedAt: r.reviewedAt ?? null,
      resolutionNotes: r.resolutionNotes ?? null,
      createdAt: r.createdAt
    })),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit)
    }
  };
}

export async function reviewReportForAdmin(
  adminId: string,
  reportId: string,
  input: {
    status: ReportStatus;
    resolutionNotes?: string;
    applyTakedown?: boolean;
  },
  meta: RequestMeta
) {
  const report = await Report.findById(reportId);
  if (!report) {
    throw new NotFoundError('Report not found', 'REPORT_NOT_FOUND');
  }

  if (
    (input.status === 'resolved_action_taken' || input.status === 'dismissed') &&
    (!input.resolutionNotes || input.resolutionNotes.trim().length < 5)
  ) {
    throw new BadRequestError(
      'Resolution notes of at least 5 characters are required when closing a report',
      'NOTES_REQUIRED'
    );
  }

  report.status = input.status;
  report.reviewedBy = new mongoose.Types.ObjectId(adminId);
  report.reviewedAt = new Date();
  if (input.resolutionNotes !== undefined) {
    report.resolutionNotes = input.resolutionNotes.trim();
  }

  if (input.applyTakedown && input.status === 'resolved_action_taken') {
    report.takedownApplied = true;
    if (report.targetType === 'journalist_profile') {
      await JournalistProfile.updateOne(
        { _id: report.targetId },
        {
          $set: {
            registrationStatus: 'suspended',
            rejectionReason: report.resolutionNotes,
            reviewedBy: new mongoose.Types.ObjectId(adminId),
            reviewedAt: new Date()
          }
        }
      );
    } else if (report.targetType === 'news_submission') {
      await NewsSubmission.updateOne(
        { _id: report.targetId },
        { $set: { status: 'closed' } }
      );
    } else if (report.targetType === 'message') {
      await Message.updateOne(
        { _id: report.targetId },
        { $set: { isDeleted: true, body: '[Removed by moderation]' } }
      );
    } else if (report.targetType === 'user') {
      await User.updateOne(
        { _id: report.targetId, role: { $ne: 'admin' } },
        { $set: { accountStatus: 'suspended' } }
      );
    }
  }

  await report.save();

  await recordAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: report.takedownApplied ? 'ADMIN_TAKEDOWN_APPLIED' : 'ADMIN_REPORT_REVIEWED',
    targetType: 'Report',
    targetId: String(report._id),
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    metadata: {
      status: report.status,
      takedownApplied: report.takedownApplied,
      reportedTargetType: report.targetType,
      reportedTargetId: String(report.targetId)
    }
  });

  return {
    id: String(report._id),
    reporterId: String(report.reporterId),
    targetType: report.targetType,
    targetId: String(report.targetId),
    reasonCategory: report.reasonCategory,
    description: report.description,
    status: report.status,
    takedownApplied: report.takedownApplied,
    reviewedBy: report.reviewedBy ? String(report.reviewedBy) : null,
    reviewedAt: report.reviewedAt ?? null,
    resolutionNotes: report.resolutionNotes ?? null,
    createdAt: report.createdAt
  };
}
