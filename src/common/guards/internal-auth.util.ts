import * as crypto from "crypto";
import type { Request } from "express";

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Returns true ONLY for cryptographically verified internal FoodRepo frontend
 * requests, verified admin API keys, or Railway private-network / localhost calls.
 * Never trusts spoofable public headers like `x-foodrepo-frontend: 1`.
 */
export function isTrustedInternalRequest(req: Request | Record<string, any> | undefined): boolean {
  if (!req) return false;
  const headers = req.headers || {};

  const expectedInternal = process.env.INTERNAL_API_SECRET;
  const providedInternal =
    typeof headers["x-foodrepo-internal-secret"] === "string"
      ? headers["x-foodrepo-internal-secret"]
      : "";
  if (expectedInternal && providedInternal && safeEqual(providedInternal, expectedInternal)) {
    return true;
  }

  const expectedAdmin = process.env.ADMIN_API_KEY;
  const providedAdmin =
    typeof headers["x-admin-api-key"] === "string"
      ? headers["x-admin-api-key"]
      : "";
  if (expectedAdmin && providedAdmin && safeEqual(providedAdmin, expectedAdmin)) {
    return true;
  }

  const host = String(headers.host || "").toLowerCase();
  if (
    host.endsWith(".railway.internal") ||
    host.startsWith("localhost") ||
    host.startsWith("127.0.0.1")
  ) {
    return true;
  }

  return false;
}
