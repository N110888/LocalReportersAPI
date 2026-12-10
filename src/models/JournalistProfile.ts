import mongoose, { type Document, type Model, Schema } from 'mongoose';
import {
  JOURNALIST_DESIGNATIONS,
  type JournalistDesignation,
  NEWS_CATEGORIES,
  type NewsCategory,
  REGISTRATION_STATUSES,
  type RegistrationStatus,
  VERIFICATION_STATUSES,
  type VerificationStatus
} from '../constants/categories';

export interface IWorkExperience {
  organizationId?: mongoose.Types.ObjectId;
  organizationName: string;
  roleTitle?: string;
  startDate: string;
  endDate?: string;
  isCurrent: boolean;
}

export interface IJournalistProfile extends Document {
  userId: mongoose.Types.ObjectId;
  fullName: string;
  profilePhotoKey?: string;
  publicBio?: string;
  isIndependent: boolean;
  organizationId?: mongoose.Types.ObjectId;
  organizationName?: string;
  experiences: IWorkExperience[];
  designation: JournalistDesignation;
  categories: NewsCategory[];
  yearsOfExperience?: number;
  languages: string[];
  registrationStatus: RegistrationStatus;
  verificationStatus: VerificationStatus;
  isAvailable: boolean;
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedAt?: Date;
  rejectionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const journalistProfileSchema = new Schema<IJournalistProfile>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120
    },
    profilePhotoKey: {
      type: String,
      trim: true
    },
    publicBio: {
      type: String,
      trim: true,
      maxlength: 600
    },
    isIndependent: {
      type: Boolean,
      default: false,
      required: true
    },
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization'
    },
    organizationName: {
      type: String,
      trim: true,
      maxlength: 150
    },
    experiences: {
      type: [
        {
          organizationId: {
            type: Schema.Types.ObjectId,
            ref: 'Organization'
          },
          organizationName: {
            type: String,
            required: true,
            trim: true,
            maxlength: 150
          },
          roleTitle: {
            type: String,
            trim: true,
            maxlength: 100
          },
          startDate: {
            type: String,
            required: true,
            trim: true
          },
          endDate: {
            type: String,
            trim: true
          },
          isCurrent: {
            type: Boolean,
            default: false,
            required: true
          }
        }
      ],
      default: []
    },
    designation: {
      type: String,
      enum: JOURNALIST_DESIGNATIONS,
      required: true
    },
    categories: {
      type: [{ type: String, enum: NEWS_CATEGORIES }],
      default: [],
      required: true
    },
    yearsOfExperience: {
      type: Number,
      min: 0,
      max: 70
    },
    languages: {
      type: [{ type: String, trim: true }],
      default: ['Telugu', 'English']
    },
    registrationStatus: {
      type: String,
      enum: REGISTRATION_STATUSES,
      default: 'submitted',
      required: true
    },
    verificationStatus: {
      type: String,
      enum: VERIFICATION_STATUSES,
      default: 'unverified',
      required: true
    },
    isAvailable: {
      type: Boolean,
      default: true,
      required: true
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    reviewedAt: {
      type: Date
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 500
    }
  },
  {
    timestamps: true,
    collection: 'lr_journalistProfiles'
  }
);

journalistProfileSchema.index({ registrationStatus: 1, verificationStatus: 1 });
journalistProfileSchema.index({ categories: 1, registrationStatus: 1 });
journalistProfileSchema.index({ organizationId: 1, registrationStatus: 1 });
journalistProfileSchema.index({ 'experiences.organizationId': 1, registrationStatus: 1 });

export const JournalistProfile: Model<IJournalistProfile> =
  mongoose.models.JournalistProfile ||
  mongoose.model<IJournalistProfile>('JournalistProfile', journalistProfileSchema);
