import mongoose, { type Document, type Model, Schema } from 'mongoose';

export interface IOrganization extends Document {
  name: string;
  slug: string;
  mediaType: 'print' | 'tv' | 'digital' | 'radio' | 'news_agency' | 'other';
  website?: string;
  isVerified: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const organizationSchema = new Schema<IOrganization>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true
    },
    mediaType: {
      type: String,
      enum: ['print', 'tv', 'digital', 'radio', 'news_agency', 'other'],
      default: 'digital',
      required: true
    },
    website: {
      type: String,
      trim: true
    },
    isVerified: {
      type: Boolean,
      default: false,
      required: true
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true
    }
  },
  {
    timestamps: true,
    collection: 'lr_organizations'
  }
);

organizationSchema.index({ name: 1, isActive: 1 });

export const Organization: Model<IOrganization> =
  mongoose.models.Organization ||
  mongoose.model<IOrganization>('Organization', organizationSchema);
