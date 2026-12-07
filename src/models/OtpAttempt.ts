import mongoose, { type Document, type Model, Schema } from 'mongoose';

export interface IOtpAttempt extends Document {
  mobileNumber: string;
  countryCode: string;
  sendCount: number;
  windowStartedAt: Date;
  lastSentAt: Date;
  failedVerifyCount: number;
  lockedUntil?: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const otpAttemptSchema = new Schema<IOtpAttempt>(
  {
    mobileNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    countryCode: {
      type: String,
      required: true,
      default: '91'
    },
    sendCount: {
      type: Number,
      default: 0,
      required: true
    },
    windowStartedAt: {
      type: Date,
      required: true
    },
    lastSentAt: {
      type: Date,
      required: true
    },
    failedVerifyCount: {
      type: Number,
      default: 0,
      required: true
    },
    lockedUntil: {
      type: Date
    },
    expiresAt: {
      type: Date,
      required: true
    }
  },
  {
    timestamps: true,
    collection: 'lr_otpAttempts'
  }
);

otpAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const OtpAttempt: Model<IOtpAttempt> =
  mongoose.models.OtpAttempt || mongoose.model<IOtpAttempt>('OtpAttempt', otpAttemptSchema);
