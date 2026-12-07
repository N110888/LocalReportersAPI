import mongoose, { type Document, type Model, Schema } from 'mongoose';
import {
  ATTACHMENT_PURPOSES,
  MEDIA_KINDS,
  type AttachmentPurpose,
  type MediaKind
} from '../constants/submissions';

export interface IAttachment extends Document {
  ownerId: mongoose.Types.ObjectId;
  submissionId?: mongoose.Types.ObjectId;
  purpose: AttachmentPurpose;
  storageKey: string;
  originalFileName: string;
  mimeType: string;
  mediaKind: MediaKind;
  sizeBytes: number;
  uploadStatus: 'pending_upload' | 'uploaded' | 'quarantined' | 'deleted';
  scanStatus: 'pending' | 'clean' | 'flagged';
  isPrivate: boolean;
  confirmedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const attachmentSchema = new Schema<IAttachment>(
  {
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    submissionId: {
      type: Schema.Types.ObjectId,
      ref: 'NewsSubmission',
      index: true
    },
    purpose: {
      type: String,
      enum: ATTACHMENT_PURPOSES,
      required: true
    },
    storageKey: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    originalFileName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 180
    },
    mimeType: {
      type: String,
      required: true,
      trim: true,
      lowercase: true
    },
    mediaKind: {
      type: String,
      enum: MEDIA_KINDS,
      required: true
    },
    sizeBytes: {
      type: Number,
      required: true,
      min: 1
    },
    uploadStatus: {
      type: String,
      enum: ['pending_upload', 'uploaded', 'quarantined', 'deleted'],
      default: 'pending_upload',
      required: true,
      index: true
    },
    scanStatus: {
      type: String,
      enum: ['pending', 'clean', 'flagged'],
      default: 'pending',
      required: true
    },
    isPrivate: {
      type: Boolean,
      default: true,
      required: true
    },
    confirmedAt: {
      type: Date
    }
  },
  {
    timestamps: true,
    collection: 'lr_attachments'
  }
);

attachmentSchema.index({ ownerId: 1, uploadStatus: 1 });

export const Attachment: Model<IAttachment> =
  mongoose.models.Attachment ||
  mongoose.model<IAttachment>('Attachment', attachmentSchema);
