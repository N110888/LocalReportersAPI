import mongoose, { type Document, type Model, Schema } from 'mongoose';
import {
  ACCOUNT_STATUSES,
  type AccountStatus,
  USER_ROLES,
  type UserRole
} from '../constants/roles';

export interface IUser extends Document {
  mobileNumber: string;
  countryCode: string;
  email?: string;
  fullName?: string;
  role: UserRole;
  accountStatus: AccountStatus;
  mobileVerified: boolean;
  organizationId?: mongoose.Types.ObjectId;
  defaultLocationId?: mongoose.Types.ObjectId;
  privacyPreferences: {
    allowContactByDefault: boolean;
    showApproximateAreaOnly: boolean;
  };
  fcmTokens?: Array<{
    token: string;
    platform: 'android' | 'ios' | 'web';
    updatedAt: Date;
  }>;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    mobileNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      match: /^[6-9]\d{9}$/
    },
    countryCode: {
      type: String,
      required: true,
      default: '91',
      trim: true
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      sparse: true
    },
    fullName: {
      type: String,
      trim: true,
      maxlength: 120
    },
    role: {
      type: String,
      enum: USER_ROLES,
      default: 'citizen',
      required: true,
      index: true
    },
    accountStatus: {
      type: String,
      enum: ACCOUNT_STATUSES,
      default: 'active',
      required: true,
      index: true
    },
    mobileVerified: {
      type: Boolean,
      default: false,
      required: true
    },
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      index: true
    },
    defaultLocationId: {
      type: Schema.Types.ObjectId,
      ref: 'Location'
    },
    privacyPreferences: {
      allowContactByDefault: {
        type: Boolean,
        default: false
      },
      showApproximateAreaOnly: {
        type: Boolean,
        default: true
      }
    },
    fcmTokens: {
      type: [
        {
          token: { type: String, required: true, trim: true },
          platform: { type: String, enum: ['android', 'ios', 'web'], required: true },
          updatedAt: { type: Date, default: Date.now }
        }
      ],
      default: [],
      select: false
    },
    lastLoginAt: {
      type: Date
    }
  },
  {
    timestamps: true,
    collection: 'lr_users'
  }
);

userSchema.index({ role: 1, accountStatus: 1 });

export const User: Model<IUser> =
  mongoose.models.User || mongoose.model<IUser>('User', userSchema);
