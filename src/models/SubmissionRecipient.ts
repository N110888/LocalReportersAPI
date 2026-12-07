import mongoose, { type Document, type Model, Schema } from 'mongoose';

export const RECIPIENT_LEAD_STATUSES = [
  'delivered',
  'received',
  'reviewing',
  'verified',
  'published',
  'closed'
] as const;

export type RecipientLeadStatus = (typeof RECIPIENT_LEAD_STATUSES)[number];

export interface ISubmissionRecipient extends Document {
  submissionId: mongoose.Types.ObjectId;
  journalistProfileId: mongoose.Types.ObjectId;
  journalistUserId: mongoose.Types.ObjectId;
  deliveryStatus: 'pending' | 'delivered' | 'failed';
  leadStatus: RecipientLeadStatus;
  isSaved: boolean;
  acknowledgedAt?: Date;
  reviewedAt?: Date;
  verifiedAt?: Date;
  publishedAt?: Date;
  closedAt?: Date;
  publicationReference?: string;
  journalistNotes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const submissionRecipientSchema = new Schema<ISubmissionRecipient>(
  {
    submissionId: {
      type: Schema.Types.ObjectId,
      ref: 'NewsSubmission',
      required: true
    },
    journalistProfileId: {
      type: Schema.Types.ObjectId,
      ref: 'JournalistProfile',
      required: true
    },
    journalistUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    deliveryStatus: {
      type: String,
      enum: ['pending', 'delivered', 'failed'],
      default: 'delivered',
      required: true
    },
    leadStatus: {
      type: String,
      enum: RECIPIENT_LEAD_STATUSES,
      default: 'delivered',
      required: true
    },
    isSaved: {
      type: Boolean,
      default: false,
      required: true
    },
    acknowledgedAt: { type: Date },
    reviewedAt: { type: Date },
    verifiedAt: { type: Date },
    publishedAt: { type: Date },
    closedAt: { type: Date },
    publicationReference: {
      type: String,
      trim: true,
      maxlength: 500
    },
    journalistNotes: {
      type: String,
      trim: true,
      maxlength: 1000
    }
  },
  {
    timestamps: true,
    collection: 'lr_submissionRecipients'
  }
);

submissionRecipientSchema.index(
  { submissionId: 1, journalistProfileId: 1 },
  { unique: true }
);
submissionRecipientSchema.index({ journalistUserId: 1, leadStatus: 1, createdAt: -1 });
submissionRecipientSchema.index({ journalistProfileId: 1, isSaved: 1 });

export const SubmissionRecipient: Model<ISubmissionRecipient> =
  mongoose.models.SubmissionRecipient ||
  mongoose.model<ISubmissionRecipient>('SubmissionRecipient', submissionRecipientSchema);
