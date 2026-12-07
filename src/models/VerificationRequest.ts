import mongoose, { type Document, type Model, Schema } from 'mongoose';

export interface IVerificationRequest extends Document {
  journalistProfileId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  evidenceKeys: string[];
  notes?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedAt?: Date;
  reviewDecisionNotes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const verificationRequestSchema = new Schema<IVerificationRequest>(
  {
    journalistProfileId: {
      type: Schema.Types.ObjectId,
      ref: 'JournalistProfile',
      required: true,
      index: true
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    evidenceKeys: {
      type: [{ type: String, trim: true }],
      default: []
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 1000
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
      required: true,
      index: true
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    reviewedAt: {
      type: Date
    },
    reviewDecisionNotes: {
      type: String,
      trim: true,
      maxlength: 1000
    }
  },
  {
    timestamps: true,
    collection: 'lr_verificationRequests'
  }
);

export const VerificationRequest: Model<IVerificationRequest> =
  mongoose.models.VerificationRequest ||
  mongoose.model<IVerificationRequest>('VerificationRequest', verificationRequestSchema);
