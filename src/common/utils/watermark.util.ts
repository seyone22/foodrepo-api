import * as crypto from "crypto";

function getWatermarkSecret(): string {
  return process.env.WATERMARK_SECRET || "foodrepo-watermark-dev";
}

/**
 * Generates an HMAC-signed provenance token tying a response to a caller/licensee,
 * date, and route. Attached as `X-FoodRepo-Provenance` on API responses.
 */
export function buildProvenanceToken(params: {
  callerId: string;
  route: string;
  dateIso?: string;
}): string {
  const day = (params.dateIso || new Date().toISOString()).slice(0, 10);
  const callerHash = crypto
    .createHmac("sha256", getWatermarkSecret())
    .update(`caller:${params.callerId}`)
    .digest("hex")
    .slice(0, 10);
  const sig = crypto
    .createHmac("sha256", getWatermarkSecret())
    .update(`v1|${day}|${callerHash}|${params.route}`)
    .digest("hex")
    .slice(0, 16);
  return `v1.${day}.${callerHash}.${sig}`;
}

/**
 * Generates a deterministic canary SKU record unique to a B2B licensee/export.
 * Embedding 1-2 canary rows in licensed bulk datasets allows proving unauthorized
 * redistribution even if headers and metadata are stripped.
 */
export function buildCanaryProduct(licenseeId: string, batchDate?: string) {
  const day = (batchDate || new Date().toISOString()).slice(0, 10);
  const digest = crypto
    .createHmac("sha256", getWatermarkSecret())
    .update(`canary:${licenseeId}:${day}`)
    .digest("hex");

  const code = digest.slice(0, 6).toUpperCase();
  const cents = (parseInt(digest.slice(6, 10), 16) % 89) + 11; // .11 to .99
  const basePrice = 420 + (parseInt(digest.slice(10, 14), 16) % 180);

  return {
    id: `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`,
    name: `Ceylon Heritage Spice Blend #${code} 100g`,
    brand: "Ceylon Heritage",
    sku: `FR-CNY-${code}`,
    quantity: 100,
    unit: "g",
    price: Number(`${basePrice}.${cents}`),
    currency: "LKR",
    canarySignature: digest.slice(0, 16),
  };
}
