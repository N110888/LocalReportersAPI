import mongoose, { type Document, type Model, Schema } from 'mongoose';

export const NOTIFICATION_TYPES = [
  'new_submission_lead',
  'submission_status_updated',
  'info_requested',
  'journalist_status_changed',
  'new_message'
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface INotification extends Document {
  userId: mongoose.Types.ObjectId;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, string>;
  isRead: boolean;
  readAt?: Date;
  pushStatus: 'pending' | 'sent' | 'skipped_no_token' | 'failed';
  fcmMessageId?: string;
  failureReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    type: {
      type: String,
      enum: NOTIFICATION_TYPES,
      required: true,
      index: true
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160
    },
    body: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500
    },
    data: {
      type: Schema.Types.Mixed
    },
    isRead: {
      type: Boolean,
      default: false,
      required: true
    },
    readAt: {
      type: Date
    },
    pushStatus: {
      type: String,
      enum: ['pending', 'sent', 'skipped_no_token', 'failed'],
      default: 'pending',
      required: true
    },
    fcmMessageId: {
      type: String,
      trim: true
    },
    failureReason: {
      type: String,
      trim: true,
      maxlength: 300
    }
  },
  {
    timestamps: true,
    collection: 'lr_notifications'
  }
);

notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });

export const Notification: Model<INotification> =
  mongoose.models.Notification ||
  mongoose.model<INotification>('Notification', notificationSchema);
