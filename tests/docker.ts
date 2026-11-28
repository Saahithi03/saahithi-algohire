import { execSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

/** Run `docker compose ...` against this project's stack (for failure-injection tests). */
export const compose = (args: string, env: Record<string, string> = {}) =>
  execSync(`docker compose ${args}`, { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'pipe' }).toString();

export const waitFor = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 30_000, everyMs = 200) => {
  const deadline = Date.now() + timeoutMs;
  let last: T;
  do {
    last = await fn();
    if (ok(last)) return last;
    await new Promise((r) => setTimeout(r, everyMs));
  } while (Date.now() < deadline);
  throw new Error(`waitFor timed out; last value: ${JSON.stringify(last)}`);
};
