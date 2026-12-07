import mongoose, { type Document, type Model, Schema } from 'mongoose';

export interface IMessage extends Document {
  submissionId: mongoose.Types.ObjectId;
  journalistProfileId: mongoose.Types.ObjectId;
  citizenId: mongoose.Types.ObjectId;
  journalistUserId: mongoose.Types.ObjectId;
  senderId: mongoose.Types.ObjectId;
  senderRole: 'citizen' | 'journalist';
  body: string;
  readByCitizenAt?: Date;
  readByJournalistAt?: Date;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const messageSchema = new Schema<IMessage>(
  {
    submissionId: {
      type: Schema.Types.ObjectId,
      ref: 'NewsSubmission',
      required: true
    },
    journalistProfileId: {
      type: Schema.Types.ObjectId,
      ref: 'JournalistProfile',
      required: true
    },
    citizenId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    journalistUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    senderId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    senderRole: {
      type: String,
      enum: ['citizen', 'journalist'],
      required: true
    },
    body: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 2000
    },
    readByCitizenAt: { type: Date },
    readByJournalistAt: { type: Date },
    isDeleted: {
      type: Boolean,
      default: false,
      required: true
    }
  },
  {
    timestamps: true,
    collection: 'lr_messages'
  }
);

messageSchema.index({ submissionId: 1, journalistProfileId: 1, createdAt: 1 });
messageSchema.index({ citizenId: 1, createdAt: -1 });
messageSchema.index({ journalistUserId: 1, createdAt: -1 });

export const Message: Model<IMessage> =
  mongoose.models.Message || mongoose.model<IMessage>('Message', messageSchema);
