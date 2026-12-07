import mongoose, { type Document, type Model, Schema } from 'mongoose';

export const REPORT_TARGET_TYPES = [
  'journalist_profile',
  'news_submission',
  'message',
  'user'
] as const;

export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export const REPORT_REASON_CATEGORIES = [
  'spam',
  'harassment',
  'impersonation',
  'misinformation',
  'privacy_violation',
  'inappropriate_content',
  'grievance'
] as const;

export type ReportReasonCategory = (typeof REPORT_REASON_CATEGORIES)[number];

export const REPORT_STATUSES = [
  'open',
  'under_review',
  'resolved_action_taken',
  'dismissed'
] as const;

export type ReportStatus = (typeof REPORT_STATUSES)[number];

export interface IReport extends Document {
  reporterId: mongoose.Types.ObjectId;
  targetType: ReportTargetType;
  targetId: mongoose.Types.ObjectId;
  reasonCategory: ReportReasonCategory;
  description: string;
  status: ReportStatus;
  takedownApplied: boolean;
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedAt?: Date;
  resolutionNotes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const reportSchema = new Schema<IReport>(
  {
    reporterId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    targetType: {
      type: String,
      enum: REPORT_TARGET_TYPES,
      required: true,
      index: true
    },
    targetId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true
    },
    reasonCategory: {
      type: String,
      enum: REPORT_REASON_CATEGORIES,
      required: true
    },
    description: {
      type: String,
      required: true,
      trim: true,
      minlength: 10,
      maxlength: 2000
    },
    status: {
      type: String,
      enum: REPORT_STATUSES,
      default: 'open',
      required: true,
      index: true
    },
    takedownApplied: {
      type: Boolean,
      default: false,
      required: true
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    reviewedAt: { type: Date },
    resolutionNotes: {
      type: String,
      trim: true,
      maxlength: 1000
    }
  },
  {
    timestamps: true,
    collection: 'lr_reports'
  }
);

reportSchema.index({ status: 1, createdAt: -1 });

export const Report: Model<IReport> =
  mongoose.models.Report || mongoose.model<IReport>('Report', reportSchema);
