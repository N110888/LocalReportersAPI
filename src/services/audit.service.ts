import type { UserRole } from '../constants/roles';
import { AuditLog } from '../models';
import { logger } from '../utils/logger';

interface RecordAuditInput {
  actorId?: string;
  actorRole?: UserRole;
  action: string;
  targetType: string;
  targetId?: string;
  ipAddress?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
}

export async function recordAuditLog(input: RecordAuditInput): Promise<void> {
  try {
    await AuditLog.create(input);
  } catch (err) {
    logger.error({ err, action: input.action }, 'Failed to write audit log entry');
  }
}
