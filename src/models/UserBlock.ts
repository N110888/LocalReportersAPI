import mongoose, { type Document, type Model, Schema } from 'mongoose';

export interface IUserBlock extends Document {
  blockerId: mongoose.Types.ObjectId;
  blockedUserId: mongoose.Types.ObjectId;
  reason?: string;
  createdAt: Date;
}

const userBlockSchema = new Schema<IUserBlock>(
  {
    blockerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    blockedUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    reason: {
      type: String,
      trim: true,
      maxlength: 300
    }
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'lr_userBlocks'
  }
);

userBlockSchema.index({ blockerId: 1, blockedUserId: 1 }, { unique: true });
userBlockSchema.index({ blockedUserId: 1 });

export const UserBlock: Model<IUserBlock> =
  mongoose.models.UserBlock || mongoose.model<IUserBlock>('UserBlock', userBlockSchema);
