import pino from 'pino';
import { getCorrelationId } from './context.js';

/** Structured JSON logger. Every line carries `service` and, when present, `correlation_id`. */
export const createLogger = (service: string) =>
  pino({
    base: { service },
    level: process.env.LOG_LEVEL ?? 'info',
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    mixin() {
      const correlationId = getCorrelationId();
      return correlationId ? { correlation_id: correlationId } : {};
    },
  });

export type Logger = ReturnType<typeof createLogger>;
