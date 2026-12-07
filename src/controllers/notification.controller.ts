import type { Request, Response } from 'express';
import * as pushService from '../services/push.service';
import { UnauthorizedError } from '../utils/errors';

export async function listNotificationsHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const query = req.query as unknown as {
    unreadOnly?: boolean;
    page: number;
    limit: number;
  };
  const result = await pushService.listUserNotifications(req.auth.userId, query);
  res.status(200).json({ success: true, data: result });
}

export async function markNotificationReadHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { id } = req.params as { id: string };
  const notification = await pushService.markNotificationRead(req.auth.userId, id);
  res.status(200).json({ success: true, data: { notification } });
}

export async function markAllReadHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const result = await pushService.markAllNotificationsRead(req.auth.userId);
  res.status(200).json({ success: true, data: result });
}

export async function registerDeviceTokenHandler(req: Request, res: Response): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { token, platform } = req.body as {
    token: string;
    platform: 'android' | 'ios' | 'web';
  };
  await pushService.registerDeviceToken(req.auth.userId, token, platform);
  res.status(200).json({ success: true, data: { registered: true } });
}

export async function unregisterDeviceTokenHandler(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.auth) throw new UnauthorizedError();
  const { token } = req.body as { token: string };
  await pushService.unregisterDeviceToken(req.auth.userId, token);
  res.status(200).json({ success: true, data: { unregistered: true } });
}
