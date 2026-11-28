import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-request (or per-event) context. Anything running inside `runWithCorrelation`
 * — including awaited DB calls — sees the same correlation id, so the logger can
 * stamp it on every line without passing it through every function.
 */
type Ctx = { correlationId: string };

const storage = new AsyncLocalStorage<Ctx>();

export const runWithCorrelation = <T>(correlationId: string, fn: () => T): T =>
  storage.run({ correlationId }, fn);

export const getCorrelationId = (): string | undefined => storage.getStore()?.correlationId;
