import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import mongoose from 'mongoose';
import { getEnv, type AppEnv } from '../config/env';
import { Notification, User, type NotificationType } from '../models';
import { ForbiddenError, NotFoundError } from '../utils/errors';
import { logger } from '../utils/logger';

export interface PushDispatchResult {
  sentCount: number;
  messageId?: string;
  invalidTokens: string[];
  failureReason?: string;
}

export interface PushProvider {
  sendMulticast(params: {
    tokens: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
  }): Promise<PushDispatchResult>;
}

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token'
]);

export class FcmPushProvider implements PushProvider {
  private readonly app: App;

  constructor(env: AppEnv) {
    if (
      !env.FIREBASE_PROJECT_ID.trim() ||
      !env.FIREBASE_CLIENT_EMAIL.trim() ||
      !env.FIREBASE_PRIVATE_KEY.trim()
    ) {
      throw new Error('Firebase credentials are not configured');
    }

    const existing = getApps().find((item) => item.name === 'localreporters-fcm');
    this.app =
      existing ??
      initializeApp(
        {
          credential: cert({
            projectId: env.FIREBASE_PROJECT_ID,
            clientEmail: env.FIREBASE_CLIENT_EMAIL,
            privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')
          })
        },
        'localreporters-fcm'
      );
  }

  async sendMulticast(params: {
    tokens: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
  }): Promise<PushDispatchResult> {
    const messaging = getMessaging(this.app);
    const response = await messaging.sendEachForMulticast({
      tokens: params.tokens,
      notification: {
        title: params.title,
        body: params.body
      },
      data: params.data
    });

    const invalidTokens: string[] = [];
    let firstMessageId: string | undefined;
    let firstFailure: string | undefined;

    response.responses.forEach((res, idx) => {
      if (res.success && !firstMessageId) {
        firstMessageId = res.messageId;
      } else if (!res.success && res.error) {
        if (!firstFailure) firstFailure = res.error.message;
        if (INVALID_TOKEN_CODES.has(res.error.code)) {
          invalidTokens.push(params.tokens[idx]);
        }
      }
    });

    return {
      sentCount: response.successCount,
      messageId: firstMessageId,
      invalidTokens,
      failureReason: response.successCount === 0 ? firstFailure : undefined
    };
  }
}

export class MockPushProvider implements PushProvider {
  constructor(nodeEnv: AppEnv['NODE_ENV']) {
    if (nodeEnv === 'production') {
      throw new Error('MockPushProvider cannot be instantiated in production');
    }
  }

  async sendMulticast(params: {
    tokens: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
  }): Promise<PushDispatchResult> {
    return {
      sentCount: params.tokens.length,
      messageId: `mock-fcm-${Date.now()}`,
      invalidTokens: []
    };
  }
}

let customPushProviderForTests: PushProvider | null = null;

export function setPushProviderForTests(provider: PushProvider | null): void {
  customPushProviderForTests = provider;
}

export function getPushProvider(env: AppEnv): PushProvider {
  if (customPushProviderForTests) return customPushProviderForTests;
  if (env.FCM_PROVIDER_MODE === 'mock') {
    return new MockPushProvider(env.NODE_ENV);
  }
  return new FcmPushProvider(env);
}

export async function dispatchNotification(params: {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, string>;
}) {
  const env = getEnv();
  const user = await User.findById(params.userId)
    .select('+fcmTokens accountStatus')
    .lean();

  if (!user || user.accountStatus !== 'active') {
    return null;
  }

  const tokens = (user.fcmTokens ?? []).map((entry) => entry.token).filter(Boolean);
  let pushStatus: 'sent' | 'skipped_no_token' | 'failed' = 'skipped_no_token';
  let fcmMessageId: string | undefined;
  let failureReason: string | undefined;

  if (tokens.length > 0) {
    try {
      const provider = getPushProvider(env);
      const result = await provider.sendMulticast({
        tokens,
        title: params.title,
        body: params.body,
        data: params.data
      });

      if (result.invalidTokens.length > 0) {
        await User.updateOne(
          { _id: user._id },
          { $pull: { fcmTokens: { token: { $in: result.invalidTokens } } } }
        );
      }

      if (result.sentCount > 0) {
        pushStatus = 'sent';
        fcmMessageId = result.messageId;
      } else {
        pushStatus = 'failed';
        failureReason = result.failureReason ?? 'No tokens succeeded';
      }
    } catch (err) {
      pushStatus = 'failed';
      failureReason = err instanceof Error ? err.message.slice(0, 280) : 'FCM dispatch error';
      logger.warn({ err, userId: params.userId }, 'Push notification dispatch failed');
    }
  }

  const notification = await Notification.create({
    userId: user._id,
    type: params.type,
    title: params.title,
    body: params.body,
    data: params.data,
    isRead: false,
    pushStatus,
    fcmMessageId,
    failureReason
  });

  return notification;
}

export async function registerDeviceToken(
  userId: string,
  token: string,
  platform: 'android' | 'ios' | 'web'
): Promise<void> {
  // Ensure a device token belongs to only one user account at a time
  await User.updateMany(
    { _id: { $ne: userId }, 'fcmTokens.token': token },
    { $pull: { fcmTokens: { token } } }
  );

  await User.updateOne({ _id: userId }, { $pull: { fcmTokens: { token } } });
  await User.updateOne(
    { _id: userId },
    {
      $push: {
        fcmTokens: {
          $each: [{ token, platform, updatedAt: new Date() }],
          $slice: -10
        }
      }
    }
  );
}

export async function unregisterDeviceToken(userId: string, token: string): Promise<void> {
  await User.updateOne({ _id: userId }, { $pull: { fcmTokens: { token } } });
}

export async function listUserNotifications(
  userId: string,
  filters: { unreadOnly?: boolean; page: number; limit: number }
) {
  const query: Record<string, unknown> = {
    userId: new mongoose.Types.ObjectId(userId)
  };
  if (filters.unreadOnly) {
    query.isRead = false;
  }

  const skip = (filters.page - 1) * filters.limit;

  const [items, total, unreadCount] = await Promise.all([
    Notification.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(filters.limit)
      .lean(),
    Notification.countDocuments(query),
    Notification.countDocuments({ userId, isRead: false })
  ]);

  return {
    items: items.map((n) => ({
      id: String(n._id),
      type: n.type,
      title: n.title,
      body: n.body,
      data: n.data ?? null,
      isRead: n.isRead,
      readAt: n.readAt ?? null,
      pushStatus: n.pushStatus,
      createdAt: n.createdAt
    })),
    unreadCount,
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit)
    }
  };
}

export async function markNotificationRead(userId: string, notificationId: string) {
  const doc = await Notification.findById(notificationId);
  if (!doc) {
    throw new NotFoundError('Notification not found', 'NOTIFICATION_NOT_FOUND');
  }
  if (String(doc.userId) !== userId) {
    throw new ForbiddenError('You do not own this notification', 'NOTIFICATION_FORBIDDEN');
  }

  if (!doc.isRead) {
    doc.isRead = true;
    doc.readAt = new Date();
    await doc.save();
  }

  return {
    id: String(doc._id),
    isRead: doc.isRead,
    readAt: doc.readAt ?? null
  };
}

export async function markAllNotificationsRead(userId: string): Promise<{ modifiedCount: number }> {
  const res = await Notification.updateMany(
    { userId, isRead: false },
    { $set: { isRead: true, readAt: new Date() } }
  );
  return { modifiedCount: res.modifiedCount };
}
