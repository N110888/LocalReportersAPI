import type http from 'node:http';
import jwt from 'jsonwebtoken';
import { Server, type Socket } from 'socket.io';
import type { AppEnv } from '../config/env';
import type { UserRole } from '../constants/roles';
import { User } from '../models';
import {
  resolveThreadAccess,
  sendThreadMessage
} from '../services/messaging.service';
import { logger } from '../utils/logger';

interface SocketAuthData {
  userId: string;
  role: UserRole;
}

interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  type: 'access';
}

let ioInstance: Server | null = null;

export function threadRoomName(submissionId: string, journalistProfileId: string): string {
  return `thread:${submissionId}:${journalistProfileId}`;
}

export function userRoomName(userId: string): string {
  return `user:${userId}`;
}

export function attachSocketServer(httpServer: http.Server, env: AppEnv): Server {
  const allowedOrigins = new Set(env.corsOriginsList);

  const io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed by Socket.IO CORS'));
      },
      credentials: true
    }
  });

  io.use(async (socket, next) => {
    try {
      const authToken =
        (socket.handshake.auth?.token as string | undefined) ||
        (typeof socket.handshake.headers.authorization === 'string' &&
        socket.handshake.headers.authorization.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice('Bearer '.length).trim()
          : undefined);

      if (!authToken) {
        next(new Error('UNAUTHORIZED'));
        return;
      }

      const payload = jwt.verify(authToken, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
      if (payload.type !== 'access' || !payload.sub) {
        next(new Error('TOKEN_INVALID'));
        return;
      }

      const user = await User.findById(payload.sub)
        .select('_id role accountStatus')
        .lean();
      if (!user || user.accountStatus !== 'active') {
        next(new Error('ACCOUNT_INACTIVE'));
        return;
      }

      (socket.data as SocketAuthData).userId = String(user._id);
      (socket.data as SocketAuthData).role = user.role;
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const { userId, role } = socket.data as SocketAuthData;
    void socket.join(userRoomName(userId));

    socket.on(
      'join_thread',
      async (
        payload: { submissionId?: string; journalistProfileId?: string },
        ack?: (res: { ok: boolean; error?: string }) => void
      ) => {
        try {
          if (!payload?.submissionId) {
            ack?.({ ok: false, error: 'submissionId is required' });
            return;
          }
          const ctx = await resolveThreadAccess(
            userId,
            role,
            payload.submissionId,
            payload.journalistProfileId
          );
          await socket.join(threadRoomName(ctx.submissionId, ctx.journalistProfileId));
          ack?.({ ok: true });
        } catch (err) {
          ack?.({
            ok: false,
            error: err instanceof Error ? err.message : 'Unable to join thread'
          });
        }
      }
    );

    socket.on(
      'send_message',
      async (
        payload: {
          submissionId?: string;
          journalistProfileId?: string;
          body?: string;
        },
        ack?: (res: { ok: boolean; message?: unknown; error?: string }) => void
      ) => {
        try {
          if (!payload?.submissionId || !payload?.body) {
            ack?.({ ok: false, error: 'submissionId and body are required' });
            return;
          }
          const message = await sendThreadMessage(
            userId,
            role,
            {
              submissionId: payload.submissionId,
              journalistProfileId: payload.journalistProfileId,
              body: payload.body
            },
            { userAgent: 'socket.io' }
          );
          ack?.({ ok: true, message });
        } catch (err) {
          ack?.({
            ok: false,
            error: err instanceof Error ? err.message : 'Unable to send message'
          });
        }
      }
    );
  });

  ioInstance = io;
  logger.info('Socket.IO real-time messaging server attached');
  return io;
}

export function emitThreadMessage(params: {
  submissionId: string;
  journalistProfileId: string;
  recipientUserId: string;
  message: unknown;
}): void {
  if (!ioInstance) return;
  ioInstance
    .to(threadRoomName(params.submissionId, params.journalistProfileId))
    .emit('message:new', params.message);
  ioInstance
    .to(userRoomName(params.recipientUserId))
    .emit('thread:notification', params.message);
}

export async function closeSocketServer(): Promise<void> {
  if (!ioInstance) return;
  const current = ioInstance;
  ioInstance = null;
  await new Promise<void>((resolve) => {
    current.close(() => resolve());
  });
}
