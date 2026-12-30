import {
  ConflictException,
  Injectable,
  OnModuleInit,
  UnauthorizedException,
} from "@nestjs/common";
import * as crypto from "crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/database/database.module";
import { apiKeyMonthlyUsage, apiKeys } from "@/database/schema";

export interface ApiKeyValidationResult {
  valid: boolean;
  apiKeyId?: string;
  keyPrefix?: string;
  tier?: string;
  monthlyLimit?: number;
  used?: number;
  remaining?: number;
  resetsAt?: string;
  exceeded?: boolean;
}

function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function currentYearMonth(): string {
  return new Date().toISOString().slice(0, 7); // YYYY-MM (UTC)
}

function nextMonthResetIso(): string {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0));
  return next.toISOString();
}

export function extractLiveApiKey(headers: Record<string, any>): string | null {
  const xApiKey = headers["x-api-key"];
  if (typeof xApiKey === "string" && xApiKey.trim().startsWith("fr_live_")) {
    return xApiKey.trim();
  }
  const auth = headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token.startsWith("fr_live_")) return token;
  }
  return null;
}

@Injectable()
export class ApiKeysService implements OnModuleInit {
  async onModuleInit(): Promise<void> {
    try {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS foodrepo.api_keys (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          key_prefix varchar(24) NOT NULL,
          key_hash varchar(64) NOT NULL UNIQUE,
          email text NOT NULL UNIQUE,
          label text,
          tier varchar(24) NOT NULL DEFAULT 'free',
          monthly_limit integer NOT NULL DEFAULT 1000,
          is_active boolean NOT NULL DEFAULT true,
          created_at timestamp NOT NULL DEFAULT now(),
          last_used_at timestamp
        );
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS foodrepo.api_key_monthly_usage (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          api_key_id uuid NOT NULL REFERENCES foodrepo.api_keys(id) ON DELETE CASCADE,
          year_month varchar(7) NOT NULL,
          request_count integer NOT NULL DEFAULT 0,
          updated_at timestamp NOT NULL DEFAULT now(),
          CONSTRAINT uq_api_key_monthly_usage UNIQUE (api_key_id, year_month)
        );
      `);
    } catch (err: any) {
      console.warn("[ApiKeysService] Auto-init table check failed:", err?.message || err);
    }
  }

  async issueFreeKey(emailRaw: string, label?: string) {
    const email = emailRaw.trim().toLowerCase();

    const existing = await db
      .select({
        id: apiKeys.id,
        keyPrefix: apiKeys.keyPrefix,
        tier: apiKeys.tier,
        monthlyLimit: apiKeys.monthlyLimit,
        createdAt: apiKeys.createdAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.email, email))
      .limit(1);

    if (existing.length > 0) {
      throw new ConflictException({
        message: `An API key (${existing[0].keyPrefix}...) is already issued for ${email}. Email hi@seyone.dev to rotate or upgrade your key.`,
        keyPrefix: existing[0].keyPrefix,
        tier: existing[0].tier,
      });
    }

    const randomPart = crypto.randomBytes(24).toString("base64url");
    const plaintextKey = `fr_live_${randomPart}`;
    const keyPrefix = plaintextKey.slice(0, 16);
    const keyHash = sha256Hex(plaintextKey);

    await db.insert(apiKeys).values({
      keyPrefix,
      keyHash,
      email,
      label: label?.trim() || null,
      tier: "free",
      monthlyLimit: 1000,
      isActive: true,
    });

    return {
      apiKey: plaintextKey,
      keyPrefix,
      email,
      tier: "free",
      monthlyLimit: 1000,
      resetsAt: nextMonthResetIso(),
      cachingPolicy: "allowed",
      billingModel: "flat_1_to_1",
      mcpEndpoint: "https://food.seyone.dev/api/mcp",
      restBaseUrl: "https://food.seyone.dev/api",
      note: "Save this key now — it is hashed with SHA-256 and will not be shown again.",
    };
  }

  async getKeyStatus(rawKey: string) {
    const keyHash = sha256Hex(rawKey);
    const rows = await db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.keyHash, keyHash), eq(apiKeys.isActive, true)))
      .limit(1);

    if (rows.length === 0) {
      throw new UnauthorizedException("Invalid or revoked API key.");
    }

    const key = rows[0];
    const ym = currentYearMonth();
    const usageRows = await db
      .select({ requestCount: apiKeyMonthlyUsage.requestCount })
      .from(apiKeyMonthlyUsage)
      .where(
        and(
          eq(apiKeyMonthlyUsage.apiKeyId, key.id),
          eq(apiKeyMonthlyUsage.yearMonth, ym),
        ),
      )
      .limit(1);

    const usedThisMonth = usageRows[0]?.requestCount ?? 0;

    return {
      keyPrefix: key.keyPrefix,
      email: key.email,
      label: key.label,
      tier: key.tier,
      monthlyLimit: key.monthlyLimit,
      usedThisMonth,
      remainingThisMonth: Math.max(0, key.monthlyLimit - usedThisMonth),
      resetsAt: nextMonthResetIso(),
      cachingPolicy: "allowed",
      lastUsedAt: key.lastUsedAt,
    };
  }

  async validateAndConsume(rawKey: string): Promise<ApiKeyValidationResult> {
    if (!rawKey || !rawKey.startsWith("fr_live_")) {
      return { valid: false };
    }

    const keyHash = sha256Hex(rawKey);
    const rows = await db
      .select({
        id: apiKeys.id,
        keyPrefix: apiKeys.keyPrefix,
        tier: apiKeys.tier,
        monthlyLimit: apiKeys.monthlyLimit,
        isActive: apiKeys.isActive,
      })
      .from(apiKeys)
      .where(eq(apiKeys.keyHash, keyHash))
      .limit(1);

    if (rows.length === 0 || !rows[0].isActive) {
      return { valid: false };
    }

    const key = rows[0];
    const ym = currentYearMonth();

    const [usage] = await db
      .insert(apiKeyMonthlyUsage)
      .values({
        apiKeyId: key.id,
        yearMonth: ym,
        requestCount: 1,
      })
      .onConflictDoUpdate({
        target: [apiKeyMonthlyUsage.apiKeyId, apiKeyMonthlyUsage.yearMonth],
        set: {
          requestCount: sql`${apiKeyMonthlyUsage.requestCount} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning({ requestCount: apiKeyMonthlyUsage.requestCount });

    // Fire-and-forget lastUsedAt update
    void db
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, key.id))
      .catch(() => {});

    const used = usage?.requestCount ?? 1;
    const remaining = Math.max(0, key.monthlyLimit - used);

    return {
      valid: true,
      apiKeyId: key.id,
      keyPrefix: key.keyPrefix,
      tier: key.tier,
      monthlyLimit: key.monthlyLimit,
      used,
      remaining,
      resetsAt: nextMonthResetIso(),
      exceeded: used > key.monthlyLimit,
    };
  }
}
