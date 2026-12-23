// WebSocket catch-path errors: keep curated HttpError text, never leak internals.
import { HttpError } from './logo.js';

export const WS_CLIENT_ERROR = 'server error';

export function wsCaughtError(e: unknown, log: (msg: string, err: unknown) => void = (msg, err) => console.error(msg, err)): string {
  if (e instanceof HttpError) return e.message;
  log(`[${new Date().toISOString()}] [ws]`, e);
  return WS_CLIENT_ERROR;
}
