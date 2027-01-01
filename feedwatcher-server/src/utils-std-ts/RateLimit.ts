import { createHash } from "crypto";

// Per bearer token (a session) with a per-IP fallback, so one user cannot
// exhaust another's bucket.
export function rateLimitKeyGenerator(req: any): string {
  const authorization = req?.headers?.authorization;
  return authorization
    ? `token:${createHash("sha256").update(authorization).digest("hex")}`
    : `ip:${req?.ip}`;
}
