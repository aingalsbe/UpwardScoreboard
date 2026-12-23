// Client IP for rate limits. Only trust proxy headers when TRUST_PROXY=true.
// Prefer Cloudflare's CF-Connecting-IP so a client cannot spoof the first X-Forwarded-For hop.
import type http from 'node:http';

const firstHop = (v: string | string[] | undefined) => String(v || '').split(',')[0].trim();

export function clientIp(req: http.IncomingMessage, trustProxy = process.env.TRUST_PROXY === 'true'): string {
  if (trustProxy) {
    const cf = firstHop(req.headers['cf-connecting-ip']);
    if (cf) return cf;
    const xff = firstHop(req.headers['x-forwarded-for']);
    if (xff) return xff;
  }
  return req.socket.remoteAddress || 'unknown';
}
