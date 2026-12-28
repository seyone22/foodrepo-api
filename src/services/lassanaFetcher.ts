import {
  type FetchProductParams,
  SupermarketFetcher,
} from "@/services/supermarketFetcher";
import { db } from "@/database/database.module";
import { priceSources, products } from "@/database/schema";
import { eq } from "drizzle-orm";
import { normalizeQuantityUnit } from "@/common/utils/normalize-qty.util";

interface LassanaApiProduct {
  id: number;
  productNumber?: string | null;
  productName: string;
  categoryId?: number;
  categoryName?: string | null;
  subCategoryId?: number;
  subCategoryName?: string | null;
  subCategory2Id?: number;
  subCategory2Name?: string | null;
  subCategory3Id?: number;
  subCategory3Name?: string | null;
  productTags?: {
    weight?: number | string | null;
    weightType?: string | null;
    freshWeightMeasurement?: {
      weight?: number | null;
      grossPercentage?: number | null;
    } | null;
  } | null;
  image?: string | null;
  productImage?: string | null;
  outOfStock?: boolean;
  stock?: number | null;
  sellingPriceLk?: number | null;
  isLk?: boolean | null;
  discountType?: string | null;
  discountValue?: number | null;
  discountedPrice?: number | null;
  discountPercentage?: number | null;
  isPromotional?: boolean;
  isDeal?: boolean;
}

const SUPERMARKET_CATEGORY_ID = 1;

// Food-only subcategories under Lassana Supermarket (excludes Personal Care, Gardening,
// Household, Partyware, Homeware, Pet Shop, Baby & Toddler).
const FOOD_SUBCATEGORIES: Array<{ id: number; name: string }> = [
  { id: 1, name: "Fruits & Vegetables" },
  { id: 2, name: "Frozen" },
  { id: 3, name: "Dairy" },
  { id: 4, name: "Bakery Range" },
  { id: 12, name: "Grocery" },
  { id: 13, name: "Beverages" },
  { id: 22, name: "Global Food Corner" },
];

export class LassanaFetcher extends SupermarketFetcher {
  sourceName = "Lassana";
  country = "LK";

  sourceId?: string;

  private API_BASE = "https://api.lassana.com/api/v2";
  private IMAGE_BASE = "https://static.lassana.com";
  private exchangeRate: number | null = null;

  /**
   * Lassana geo-detects the caller's IP: from Sri Lanka (`isLk: true`), `sellingPriceLk`
   * is in LKR; from non-LK IPs (e.g. GitHub Actions US runners), `isLk: false` and
   * `sellingPriceLk` is returned in USD using Lassana's own `/setup/rate` exchangeRate.
   */
  private async fetchSetupRate(): Promise<{ isLk: boolean; exchangeRate: number | null }> {
    try {
      const res = await fetch(`${this.API_BASE}/setup/rate`, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        console.warn(`⚠️ Lassana /setup/rate returned HTTP ${res.status}`);
        return { isLk: true, exchangeRate: null };
      }
      const json: any = await res.json();
      const obj = json?.object;
      const isLk = obj?.isLk !== false;
      const rate = Number(obj?.exchangeRate);
      const validRate = Number.isFinite(rate) && rate > 100 ? rate : null;
      return { isLk, exchangeRate: validRate };
    } catch (err: any) {
      console.warn(`⚠️ Failed to fetch Lassana /setup/rate: ${err.message}`);
      return { isLk: true, exchangeRate: null };
    }
  }

  private async ensureSourceId() {
    if (this.sourceId) return;

    const existing = await db
      .select({ id: priceSources.id })
      .from(priceSources)
      .where(eq(priceSources.name, this.sourceName))
      .limit(1);

    if (existing.length > 0) {
      this.sourceId = existing[0].id;
      return;
    }

    try {
      const [created] = await db
        .insert(priceSources)
        .values({
          name: this.sourceName,
          country: this.country,
          type: "api",
          notes: "Lassana.com Supermarket & Fresh Produce (https://www.lassana.com)",
        })
        .returning({ id: priceSources.id });
      this.sourceId = created.id;
    } catch (err) {
      const retry = await db
        .select({ id: priceSources.id })
        .from(priceSources)
        .where(eq(priceSources.name, this.sourceName))
        .limit(1);
      if (retry.length === 0) throw err;
      this.sourceId = retry[0].id;
    }
  }

  private async fetchPage(
    subCategoryId: number,
    pageNo: number,
    pageSize = 200,
  ): Promise<LassanaApiProduct[]> {
    const url =
      `${this.API_BASE}/product/active/findByCategory` +
      `?categoryId=${SUPERMARKET_CATEGORY_ID}&subCategoryId=${subCategoryId}` +
      `&subCategory2Id=0&subCategory3Id=0&pageNo=${pageNo}&pageSize=${pageSize}`;

    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const res = await fetch(url, {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(20000),
        });
        if (res.status === 429 || res.status === 503) {
          const wait = Number(res.headers.get("retry-after")) || 3 * attempt;
          console.warn(
            `⏳ Lassana HTTP ${res.status} (subCat=${subCategoryId}, page=${pageNo}); waiting ${wait}s...`,
          );
          await new Promise((r) => setTimeout(r, wait * 1000));
          continue;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json: any = await res.json();
        return Array.isArray(json?.products) ? json.products : [];
      } catch (err: any) {
        if (attempt === 4) {
          console.warn(
            `⚠️ Lassana subCat=${subCategoryId} page=${pageNo} failed after 4 attempts: ${err.message}`,
          );
          return [];
        }
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
    return [];
  }

  async fetchFromSource(params: FetchProductParams = {}): Promise<any[]> {
    await this.ensureSourceId();

    const rateInfo = await this.fetchSetupRate();
    this.exchangeRate = rateInfo.exchangeRate;
    if (!rateInfo.isLk) {
      if (!this.exchangeRate) {
        throw new Error(
          "Lassana API returned isLk=false (USD prices) and /setup/rate did not provide a valid LKR exchangeRate; aborting to avoid storing USD as LKR.",
        );
      }
      console.log(
        `💱 Lassana detected non-LK IP (isLk=false); converting USD prices to LKR using Lassana exchangeRate=${this.exchangeRate}.`,
      );
    }

    const filterTerm = params.ingredientName?.trim().toLowerCase() || "";
    const seenIds = new Set<number>();
    const allItems: any[] = [];

    console.log("🛒 Fetching Lassana.com Supermarket food catalog...");

    for (const subCat of FOOD_SUBCATEGORIES) {
      let subCount = 0;
      for (let pageNo = 0; pageNo < 25; pageNo++) {
        const batch = await this.fetchPage(subCat.id, pageNo, 200);
        if (batch.length === 0) break;

        for (const p of batch) {
          if (!p?.id || seenIds.has(p.id)) continue;
          seenIds.add(p.id);

          const name = String(p.productName || "").replace(/\s+/g, " ").trim();
          if (!name) continue;
          if (filterTerm && !name.toLowerCase().includes(filterTerm)) continue;

          const basePrice = Number(p.sellingPriceLk ?? 0);
          if (!Number.isFinite(basePrice) || basePrice <= 0) continue;

          const parsedQty = normalizeQuantityUnit(name);
          let quantity = parsedQty.quantity;
          let unit = parsedQty.unit;
          // Lassana sets freshWeightMeasurement.weight = 1 as a sentinel for per-unit fresh
          // items (whole coconuts, platters, skewers, veggie packs, hampers, herb bundles).
          // Legitimate fresh-produce gram weights are always >= 10g (smallest in catalog is 30g).
          const freshWeight = p.productTags?.freshWeightMeasurement?.weight;
          if (
            unit === "unit" &&
            quantity === 1 &&
            typeof freshWeight === "number" &&
            freshWeight >= 10
          ) {
            quantity = freshWeight;
            unit = "g";
          }

          allItems.push({
            ...p,
            name,
            quantity,
            unit,
            _exchangeRate: this.exchangeRate,
          });
          subCount++;
        }

        if (batch.length < 200) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      console.log(`  ↳ ${subCat.name}: ${subCount} products`);
    }

    console.log(`✅ Lassana: fetched ${allItems.length} food products.`);
    return allItems;
  }

  mapToProduct(raw: any, _ingredientId?: string): typeof products.$inferInsert {
    if (!this.sourceId) {
      throw new Error(
        "LassanaFetcher: sourceId not resolved — call fetchFromSource() first",
      );
    }

    const rawBasePrice = Number(raw.sellingPriceLk ?? 0);
    // Lassana's `discountedPrice` is the discount amount deducted from `sellingPriceLk`
    // (e.g., sellingPriceLk: 241, discountPercentage: 10, discountedPrice: 24.1 -> net = 216.9).
    const rawDiscountAmount =
      typeof raw.discountedPrice === "number" &&
      raw.discountedPrice > 0 &&
      raw.discountedPrice < rawBasePrice
        ? raw.discountedPrice
        : 0;

    let multiplier = 1;
    if (raw.isLk === false) {
      const rate = Number(raw._exchangeRate ?? this.exchangeRate);
      if (!Number.isFinite(rate) || rate <= 100) {
        throw new Error(
          `LassanaFetcher: product ${raw.id} has isLk=false (USD) without a valid exchangeRate`,
        );
      }
      multiplier = rate;
    }

    const basePrice =
      multiplier === 1 ? rawBasePrice : Math.round(rawBasePrice * multiplier);
    const discountAmount =
      multiplier === 1
        ? rawDiscountAmount
        : Math.round(rawDiscountAmount * multiplier);
    const price =
      discountAmount > 0
        ? Math.round((basePrice - discountAmount) * 100) / 100
        : basePrice;
    const mrp = discountAmount > 0 ? basePrice : null;

    const categoryPath = [
      raw.subCategoryName,
      raw.subCategory2Name,
      raw.subCategory3Name,
    ]
      .map((s) => (s ? String(s).trim() : ""))
      .filter(Boolean);

    const imgPath = raw.image || raw.productImage || null;
    const imageUrl = imgPath
      ? imgPath.startsWith("http")
        ? imgPath
        : `${this.IMAGE_BASE}/${String(imgPath).replace(/^\/+/, "")}`
      : null;

    const stockInHand = raw.outOfStock
      ? 0
      : typeof raw.stock === "number"
        ? Math.max(0, raw.stock)
        : 1;

    return {
      name: raw.name,
      sourceId: this.sourceId,
      brand: null,
      price,
      mrp,
      currency: "LKR",
      quantity: raw.quantity ?? 1,
      unit: raw.unit ?? "unit",
      stockInHand,
      departmentCode: raw.subCategoryCode || "Lassana_Supermarket",
      subDepartmentCode: raw.subCategory2Code || null,
      categoryPath,
      isPromotionApplied: discountAmount > 0 || Boolean(raw.isPromotional || raw.isDeal),
      promotionDiscountValue:
        discountAmount > 0 ? Math.round(discountAmount * 100) / 100 : null,
      searchTerms: [raw.name.toLowerCase()],
      sku: raw.productNumber || null,
      url: imageUrl,
      externalId: String(raw.id),
      raw: JSON.stringify(raw),
      lastFetched: new Date(),
    };
  }
}
