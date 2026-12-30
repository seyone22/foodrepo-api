import { Injectable, NestMiddleware } from "@nestjs/common";
import * as crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import { db } from "../../database/database.module";
import { apiUsageLogs } from "../../database/schema";
import {
  ApiKeysService,
  extractLiveApiKey,
} from "../../modules/api-keys/api-keys.service";
import { buildProvenanceToken } from "../utils/watermark.util";
import { isTrustedInternalRequest } from "../guards/internal-auth.util";

export interface McpUsageMeta {
  clientId?: string | null;
  mcpMethod?: string | null;
  mcpTool?: string | null;
  queryHint?: string | null;
}

type UsageRow = typeof apiUsageLogs.$inferInsert;

const BOT_UA_RE =
  /bot\b|crawler|spider|slurp|bingpreview|facebookexternalhit|uptimerobot|pingdom|statuscake|datadog|healthcheck|kube-probe|ahrefs|semrush|mj12bot|dotbot|bytespider|petalbot|yandex/i;

const UUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

const SKIP_PREFIXES = [
  "/api/docs",
  "/docs",
  "/favicon",
  "/.well-known",
];

const FLUSH_INTERVAL_MS = 5_000;
const FLUSH_BATCH_SIZE = 50;
const MAX_BUFFER_SIZE = 2_000;

const buffer: UsageRow[] = [];
let flushing = false;

async function flushUsageBuffer(): Promise<void> {
  if (flushing || buffer.length === 0) return;
  flushing = true;
  const batch = buffer.splice(0, FLUSH_BATCH_SIZE);
  try {
    await db.insert(apiUsageLogs).values(batch);
  } catch (err: any) {
    console.warn(`[UsageTracking] Flush failed (${batch.length} rows):`, err?.message || err);
  } finally {
    flushing = false;
    if (buffer.length >= FLUSH_BATCH_SIZE) {
      void flushUsageBuffer();
    }
  }
}

const flushTimer = setInterval(() => {
  void flushUsageBuffer();
}, FLUSH_INTERVAL_MS);
flushTimer.unref();

process.on("beforeExit", () => {
  void flushUsageBuffer();
});

function truncate(val: string | null | undefined, max: number): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

function hashIp(rawIp: string | undefined): string | null {
  if (!rawIp) return null;
  const ip = rawIp.split(",")[0]?.trim();
  if (!ip) return null;
  const salt = process.env.USAGE_IP_SALT || "foodrepo-usage-v1";
  return crypto
    .createHash("sha256")
    .update(`${salt}:${ip}`)
    .digest("hex")
    .slice(0, 16);
}

function extractOriginHost(req: Request): string | null {
  const raw =
    (typeof req.headers.origin === "string" && req.headers.origin) ||
    (typeof req.headers.referer === "string" && req.headers.referer) ||
    "";
  if (!raw) return null;
  try {
    return truncate(new URL(raw).host.toLowerCase(), 120);
  } catch {
    return truncate(raw, 120);
  }
}

function normalizeRoute(req: Request): string {
  // Prefer Express matched route pattern when available (e.g. /api/v1/ingredients/:id)
  const routePath = (req as any).route?.path;
  if (typeof routePath === "string") {
    const base = req.baseUrl || "";
    return `${base}${routePath}`.replace(/\/+/g, "/") || "/";
  }
  const cleanPath = (req.originalUrl || req.url || "/").split("?")[0];
  return cleanPath
    .replace(UUID_RE, ":id")
    .replace(/\/\d+(?=\/|$)/g, "/:num")
    .slice(0, 160);
}

function extractQueryHint(req: Request, mcpMeta?: McpUsageMeta): string | null {
  if (mcpMeta?.queryHint) return truncate(mcpMeta.queryHint, 120);
  const q = req.query || {};
  const parts: string[] = [];
  for (const key of ["query", "q", "search", "name", "slug", "market", "category", "store", "source"]) {
    const val = q[key];
    if (typeof val === "string" && val.trim()) {
      parts.push(`${key}=${val.trim()}`);
    }
  }
  if (parts.length === 0) return null;
  return truncate(parts.join("&"), 120);
}

function classifyChannel(
  req: Request,
  route: string,
  originHost: string | null,
  userAgent: string,
): "mcp" | "admin" | "web_app" | "bot" | "external_api" {
  if (route.startsWith("/api/v1/mcp") || route.startsWith("/api/v1/oauth")) {
    return "mcp";
  }
  if (
    route.startsWith("/api/v1/admin") ||
    Boolean(req.headers["x-admin-api-key"])
  ) {
    return "admin";
  }
    if (
      isTrustedInternalRequest(req) ||
      originHost === "food.seyone.dev" ||
      originHost === "www.food.seyone.dev" ||
      originHost === "localhost:3000"
    ) {
      return "web_app";
    }
  if (BOT_UA_RE.test(userAgent)) {
    return "bot";
  }
  return "external_api";
}

@Injectable()
export class UsageTrackingMiddleware implements NestMiddleware {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    const method = (req.method || "GET").toUpperCase();
    const rawPath = (req.originalUrl || req.url || "/").split("?")[0];

    if (
      method === "OPTIONS" ||
      method === "HEAD" ||
      rawPath === "/" ||
      SKIP_PREFIXES.some((p) => rawPath.startsWith(p))
    ) {
      next();
      return;
    }

    if (!rawPath.startsWith("/api/v1/admin")) {
      res.setHeader("X-Caching-Policy", "allowed");
    }

    // Validate & track self-serve fr_live_... API keys on REST endpoints
    // (MCP handles its own key consumption in McpController; /keys/me does not burn quota)
    if (
      !rawPath.startsWith("/api/v1/mcp") &&
      !rawPath.startsWith("/api/v1/keys")
    ) {
      const liveKey = extractLiveApiKey(req.headers);
      if (liveKey) {
        const keyResult = await this.apiKeysService.validateAndConsume(liveKey);
        if (!keyResult.valid) {
          res.status(401).json({
            error: "Unauthorized",
            message: "Invalid or revoked FoodRepo API key.",
          });
          return;
        }
        res.setHeader("X-RateLimit-Limit", String(keyResult.monthlyLimit));
        res.setHeader("X-RateLimit-Remaining", String(keyResult.remaining));
        res.setHeader("X-RateLimit-Reset", keyResult.resetsAt || "");
        (req as any).__apiKeyPrefix = keyResult.keyPrefix;
        if (keyResult.exceeded) {
          res.status(429).json({
            error: "Too Many Requests",
            message: `Monthly API quota (${keyResult.monthlyLimit} requests) exceeded. Resets at ${keyResult.resetsAt}.`,
          });
          return;
        }
      }
    }

    const startedAt = Date.now();
    const xff =
      typeof req.headers["x-forwarded-for"] === "string"
        ? req.headers["x-forwarded-for"].split(",")[0]?.trim()
        : undefined;
    const callerKey =
      (req as any).__apiKeyPrefix ||
      (typeof req.headers["x-api-key"] === "string" && req.headers["x-api-key"].slice(0, 16)) ||
      xff ||
      req.ip ||
      "anon";
    res.setHeader(
      "X-FoodRepo-Provenance",
      buildProvenanceToken({ callerId: callerKey, route: rawPath }),
    );

    res.on("finish", () => {
      const durationMs = Math.max(0, Date.now() - startedAt);
      const route = normalizeRoute(req);
      const userAgent =
        typeof req.headers["user-agent"] === "string"
          ? req.headers["user-agent"]
          : "";
      const originHost = extractOriginHost(req);
      const mcpMeta: McpUsageMeta | undefined = (req as any).__mcpMeta;
      const channel = classifyChannel(req, route, originHost, userAgent);

      const forwardedFor =
        typeof req.headers["x-forwarded-for"] === "string"
          ? req.headers["x-forwarded-for"]
          : undefined;
      const ip = forwardedFor || req.ip || req.socket?.remoteAddress;

      const row: UsageRow = {
        channel,
        method,
        route,
        statusCode: res.statusCode,
        durationMs,
        mcpMethod: truncate(mcpMeta?.mcpMethod, 80),
        mcpTool: truncate(mcpMeta?.mcpTool, 80),
        clientId: truncate(mcpMeta?.clientId || (req as any).__apiKeyPrefix, 120),
        ipHash: hashIp(ip),
        userAgent: truncate(userAgent, 160),
        origin: originHost,
        queryHint: extractQueryHint(req, mcpMeta),
      };

      if (buffer.length >= MAX_BUFFER_SIZE) {
        buffer.shift();
      }
      buffer.push(row);

      if (buffer.length >= FLUSH_BATCH_SIZE) {
        void flushUsageBuffer();
      }
    });

    next();
  }
}
