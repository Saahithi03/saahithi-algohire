import type { DemoUser } from './users';

export type Service = 'issuance' | 'verification';

/** An API error with everything the UI needs to show it usefully, incl. the trace id. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body: any,
    public correlationId?: string,
  ) {
    super(message);
  }
}

type Options = { method?: string; body?: unknown; csv?: string; user?: DemoUser | null };

/**
 * All calls go to /api/<service>/... (nginx / the Vite proxy forwards them).
 * Every request carries a fresh X-Correlation-Id, so any error can be traced
 * through the logs from the reference shown in the UI.
 */
export async function api<T>(service: Service, path: string, { method = 'GET', body, csv, user }: Options = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Correlation-Id': crypto.randomUUID() };
  if (user) {
    headers['X-User-Id'] = user.id;
    headers['X-Role'] = user.role;
  }
  let payload: string | undefined;
  if (csv !== undefined) {
    headers['Content-Type'] = 'text/csv';
    payload = csv;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetch(`/api/${service}${path}`, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, `The ${service} service is unreachable`, null, headers['X-Correlation-Id']);
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const fallback = res.status >= 502 ? `The ${service} service is unavailable` : res.statusText;
    throw new ApiError(res.status, data?.error ?? fallback, data, res.headers.get('x-correlation-id') ?? headers['X-Correlation-Id']);
  }
  return data as T;
}
