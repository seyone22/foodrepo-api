import { ExecutionContext, Injectable } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { Request } from "express";

@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected async shouldSkip(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== "http") return true;

    const req = context.switchToHttp().getRequest<Request>();
    if (!req) return false;

    // Never throttle our own FoodRepo frontend, admin tools, or internal Railway calls
    if (
      Boolean(req.headers["x-foodrepo-frontend"]) ||
      Boolean(req.headers["x-admin-api-key"])
    ) {
      return true;
    }

    const host = String(req.headers.host || "").toLowerCase();
    if (host.endsWith(".railway.internal") || host.startsWith("localhost")) {
      return true;
    }

    return false;
  }

  protected async getTracker(req: Record<string, any>): Promise<string> {
    const xff = req.headers?.["x-forwarded-for"];
    if (typeof xff === "string" && xff.trim()) {
      return xff.split(",")[0].trim();
    }
    return req.ip || req.ips?.[0] || "unknown";
  }
}
