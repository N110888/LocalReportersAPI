import crypto from 'node:crypto';
import pinoHttp from 'pino-http';
import { logger } from '../utils/logger';

export function buildRequestLogger() {
  return pinoHttp({
    logger,
    genReqId(req, res) {
      const existing = req.headers['x-request-id'];
      const id =
        typeof existing === 'string' && existing.trim()
          ? existing.trim().slice(0, 64)
          : crypto.randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
    customLogLevel(_req, res, err) {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    }
  });
}
