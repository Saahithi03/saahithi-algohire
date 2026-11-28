/**
 * Postgres SQLSTATE of an error, looking through wrapper errors
 * (Drizzle wraps driver errors and puts the original in `cause`).
 */
export const pgErrorCode = (err: unknown): string | undefined => {
  let cur: unknown = err;
  for (let depth = 0; depth < 5 && cur && typeof cur === 'object'; depth++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
};

export const isUniqueViolation = (err: unknown) => pgErrorCode(err) === '23505';
