import mongoose, { type Document, type Model, Schema } from 'mongoose';
import { LOCATION_LEVELS, type LocationLevel } from '../constants/locations';

export interface ILocation extends Document {
  code: string;
  name: string;
  slug: string;
  type: LocationLevel;
  parentId: mongoose.Types.ObjectId | null;
  stateId?: mongoose.Types.ObjectId;
  districtId?: mongoose.Types.ObjectId;
  constituencyId?: mongoose.Types.ObjectId;
  mandalId?: mongoose.Types.ObjectId;
  ancestors: mongoose.Types.ObjectId[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const locationSchema = new Schema<ILocation>(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150
    },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true
    },
    type: {
      type: String,
      enum: LOCATION_LEVELS,
      required: true
    },
    parentId: {
      type: Schema.Types.ObjectId,
      ref: 'Location',
      default: null
    },
    stateId: {
      type: Schema.Types.ObjectId,
      ref: 'Location'
    },
    districtId: {
      type: Schema.Types.ObjectId,
      ref: 'Location'
    },
    constituencyId: {
      type: Schema.Types.ObjectId,
      ref: 'Location'
    },
    mandalId: {
      type: Schema.Types.ObjectId,
      ref: 'Location'
    },
    ancestors: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Location' }],
      default: []
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true
    }
  },
  {
    timestamps: true,
    collection: 'lr_locations'
  }
);

locationSchema.index({ type: 1, isActive: 1, name: 1 });
locationSchema.index({ type: 1, parentId: 1, isActive: 1, name: 1 });
locationSchema.index({ stateId: 1, type: 1, isActive: 1 });
locationSchema.index({ districtId: 1, type: 1, isActive: 1 });
locationSchema.index({ constituencyId: 1, type: 1, isActive: 1 });
locationSchema.index({ mandalId: 1, type: 1, isActive: 1 });

export const Location: Model<ILocation> =
  mongoose.models.Location || mongoose.model<ILocation>('Location', locationSchema);
