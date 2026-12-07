import pino from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'headers.authorization',
      'headers.cookie',
      'OPT_SENDER_AUTH_KEY',
      'authkey',
      'otp',
      'password',
      'refreshToken',
      'token',
      '*.otp',
      '*.authkey',
      '*.refreshToken',
      '*.password'
    ],
    censor: '[REDACTED]'
  }
});
