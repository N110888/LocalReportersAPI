import mongoose, { type Document, type Model, Schema } from 'mongoose';
import { NEWS_CATEGORIES, type NewsCategory } from '../constants/categories';
import { SUBMISSION_STATUSES, type SubmissionStatus } from '../constants/submissions';

export interface INewsSubmission extends Document {
  citizenId: mongoose.Types.ObjectId;
  title: string;
  description: string;
  category: NewsCategory;
  incidentAt: Date;
  locationId: mongoose.Types.ObjectId;
  locationAncestors: mongoose.Types.ObjectId[];
  locationDetails?: string;
  isConfidential: boolean;
  allowJournalistContact: boolean;
  status: SubmissionStatus;
  attachmentIds: mongoose.Types.ObjectId[];
  selectedJournalistProfileIds: mongoose.Types.ObjectId[];
  publicationReference?: string;
  createdAt: Date;
  updatedAt: Date;
}

const newsSubmissionSchema = new Schema<INewsSubmission>(
  {
    citizenId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: 200
    },
    description: {
      type: String,
      required: true,
      trim: true,
      minlength: 20,
      maxlength: 5000
    },
    category: {
      type: String,
      enum: NEWS_CATEGORIES,
      required: true,
      index: true
    },
    incidentAt: {
      type: Date,
      required: true
    },
    locationId: {
      type: Schema.Types.ObjectId,
      ref: 'Location',
      required: true,
      index: true
    },
    locationAncestors: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Location' }],
      default: []
    },
    locationDetails: {
      type: String,
      trim: true,
      maxlength: 250
    },
    isConfidential: {
      type: Boolean,
      default: true,
      required: true
    },
    allowJournalistContact: {
      type: Boolean,
      default: false,
      required: true
    },
    status: {
      type: String,
      enum: SUBMISSION_STATUSES,
      default: 'submitted',
      required: true,
      index: true
    },
    attachmentIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Attachment' }],
      default: []
    },
    selectedJournalistProfileIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'JournalistProfile' }],
      default: []
    },
    publicationReference: {
      type: String,
      trim: true,
      maxlength: 500
    }
  },
  {
    timestamps: true,
    collection: 'lr_newsSubmissions'
  }
);

newsSubmissionSchema.index({ citizenId: 1, createdAt: -1 });
newsSubmissionSchema.index({ selectedJournalistProfileIds: 1, createdAt: -1 });
newsSubmissionSchema.index({ locationId: 1, status: 1 });

export const NewsSubmission: Model<INewsSubmission> =
  mongoose.models.NewsSubmission ||
  mongoose.model<INewsSubmission>('NewsSubmission', newsSubmissionSchema);
