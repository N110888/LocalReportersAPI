import mongoose, { type Document, type Model, Schema } from 'mongoose';
import { LOCATION_LEVELS, type LocationLevel } from '../constants/locations';

export interface IJournalistCoverage extends Document {
  journalistProfileId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  locationId: mongoose.Types.ObjectId;
  locationLevel: LocationLevel;
  ancestors: mongoose.Types.ObjectId[];
  isPrimary: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const journalistCoverageSchema = new Schema<IJournalistCoverage>(
  {
    journalistProfileId: {
      type: Schema.Types.ObjectId,
      ref: 'JournalistProfile',
      required: true
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    locationId: {
      type: Schema.Types.ObjectId,
      ref: 'Location',
      required: true
    },
    locationLevel: {
      type: String,
      enum: LOCATION_LEVELS,
      required: true
    },
    ancestors: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Location' }],
      default: []
    },
    isPrimary: {
      type: Boolean,
      default: false,
      required: true
    }
  },
  {
    timestamps: true,
    collection: 'lr_journalistCoverage'
  }
);

journalistCoverageSchema.index({ journalistProfileId: 1, locationId: 1 }, { unique: true });
journalistCoverageSchema.index({ locationId: 1, journalistProfileId: 1 });
journalistCoverageSchema.index({ ancestors: 1, journalistProfileId: 1 });

export const JournalistCoverage: Model<IJournalistCoverage> =
  mongoose.models.JournalistCoverage ||
  mongoose.model<IJournalistCoverage>('JournalistCoverage', journalistCoverageSchema);
