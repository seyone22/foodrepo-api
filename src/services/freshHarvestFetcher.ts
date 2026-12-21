import {
  type FetchProductParams,
  SupermarketFetcher,
} from "@/services/supermarketFetcher";
import { db } from "@/database/database.module";
import { priceSources, products } from "@/database/schema";
import { eq } from "drizzle-orm";
import { normalizeQuantityUnit } from "@/common/utils/normalize-qty.util";

interface FreshHarvestDiscount {
  id: string;
  label: string | null;
  discountType: string;
  discountValue: number;
  maxDiscountAmountCents: number | null;
  startsAt: string | null;
  endsAt: string | null;
  active: boolean;
  retailProductId: string | null;
  retailProductName: string | null;
}

interface FreshHarvestApiProduct {
  id: string;
  name: string;
  description?: string | null;
  priceCents: number;
  stockQuantity?: number | null;
  stockStatus?: string | null;
  imageUrl?: string | null;
  sku?: string | null;
  category?: string | null;
  subcategory?: string | null;
  active?: boolean;
  deleted?: boolean;
  bundle?: boolean;
  discountExempt?: boolean;
  soldByWeight?: boolean;
  unitType?: string | null;
  unitSizeValue?: number | null;
  unitSizeUnit?: string | null;
  nominalQuantityGrams?: number | null;
  weightIncrementGrams?: number | null;
  updatedAt?: string | null;
}

function computeDiscountedCents(
  priceCents: number,
  discount?: FreshHarvestDiscount | null,
): number | null {
  if (!discount || !discount.active || priceCents <= 0) return null;

  if (discount.discountType === "PERCENTAGE") {
    // discountValue is in basis points (e.g. 2000 = 20.00%, 1500 = 15.00%)
    let discountCents = Math.round(priceCents * (discount.discountValue / 10000));
    if (
      discount.maxDiscountAmountCents != null &&
      discount.maxDiscountAmountCents > 0 &&
      discountCents > discount.maxDiscountAmountCents
    ) {
      discountCents = discount.maxDiscountAmountCents;
    }
    const net = Math.max(0, priceCents - discountCents);
    return net < priceCents ? net : null;
  }

  if (
    discount.discountType === "FIXED_AMOUNT" ||
    discount.discountType === "FIXED"
  ) {
    const net = Math.max(0, priceCents - discount.discountValue);
    return net < priceCents ? net : null;
  }

  return null;
}

function resolveUnitAndQuantity(item: FreshHarvestApiProduct): {
  quantity: number;
  unit: string;
} {
  const sizeVal =
    typeof item.unitSizeValue === "number" && item.unitSizeValue > 0
      ? item.unitSizeValue
      : null;
  const sizeUnit = (item.unitSizeUnit || "").trim().toLowerCase();

  // For weight/volume-priced items (e.g. soldByWeight: true, unitSizeValue: 100, unitSizeUnit: "g"),
  // priceCents is quoted per unitSizeValue + unitSizeUnit.
  if (sizeVal && (sizeUnit === "g" || sizeUnit === "kg" || sizeUnit === "ml" || sizeUnit === "l")) {
    if (sizeUnit === "kg") return { quantity: sizeVal * 1000, unit: "g" };
    if (sizeUnit === "l") return { quantity: sizeVal * 1000, unit: "ml" };
    return { quantity: sizeVal, unit: sizeUnit };
  }

  // Otherwise parse pack size from the product name (e.g. "New Zealand Green Mussels 1 KG", "Tuna Cubes 500g")
  const parsed = normalizeQuantityUnit(item.name);
  if (parsed.unit !== "unit" || parsed.quantity > 1) {
    return parsed;
  }

  // Fallback to nominalQuantityGrams when title omits weight (e.g. "Duck Whole", nominalQuantityGrams: 1000)
  if (
    typeof item.nominalQuantityGrams === "number" &&
    item.nominalQuantityGrams > 0
  ) {
    return { quantity: item.nominalQuantityGrams, unit: "g" };
  }

  return { quantity: sizeVal || 1, unit: "unit" };
}

export class FreshHarvestFetcher extends SupermarketFetcher {
  sourceName = "Fresh Harvest";
  country = "LK";

  sourceId?: string;

  private API_BASE = "https://freshharvest-api.maalufh.com";
  private STOREFRONT_URL = "https://www.freshharvests.com/retail";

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
          notes:
            "Fresh Harvest Specialty Seafood, Imported Meat & Cheese (https://www.freshharvests.com)",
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

  private async fetchJson<T>(path: string): Promise<T> {
    const url = `${this.API_BASE}${path}`;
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
          const retryAfter = Number(res.headers.get("retry-after")) || 3 * attempt;
          console.warn(
            `⏳ Fresh Harvest HTTP ${res.status} on ${path}; waiting ${retryAfter}s (attempt ${attempt}/4)...`,
          );
          await new Promise((r) => setTimeout(r, retryAfter * 1000));
          continue;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} on ${path}`);
        }
        return (await res.json()) as T;
      } catch (err: any) {
        if (attempt === 4) {
          throw new Error(
            `Fresh Harvest ${path} failed after 4 attempts: ${err.message}`,
          );
        }
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
    throw new Error(`Fresh Harvest ${path} failed`);
  }

  async fetchFromSource(params: FetchProductParams = {}): Promise<any[]> {
    await this.ensureSourceId();

    const filterTerm = params.ingredientName?.trim().toLowerCase() || "";
    console.log("🐟 Fetching Fresh Harvest retail catalog & active discounts...");

    const [catalog, discounts] = await Promise.all([
      this.fetchJson<FreshHarvestApiProduct[]>("/api/retail/products"),
      this.fetchJson<FreshHarvestDiscount[]>("/api/discounts/retail/active").catch(
        (err) => {
          console.warn(
            `⚠️ Fresh Harvest discounts endpoint failed, continuing with MRP: ${err.message}`,
          );
          return [] as FreshHarvestDiscount[];
        },
      ),
    ]);

    const discountByProductId = new Map<string, FreshHarvestDiscount>();
    for (const d of Array.isArray(discounts) ? discounts : []) {
      if (d?.active && d.retailProductId) {
        discountByProductId.set(d.retailProductId, d);
      }
    }

    const items: any[] = [];
    for (const p of Array.isArray(catalog) ? catalog : []) {
      if (!p || p.deleted || p.active === false || p.bundle) continue;
      const name = String(p.name || "").replace(/\s+/g, " ").trim();
      if (!name) continue;
      if (filterTerm && !name.toLowerCase().includes(filterTerm)) continue;
      if (typeof p.priceCents !== "number" || p.priceCents <= 0) continue;

      const activeDiscount = p.discountExempt
        ? null
        : (discountByProductId.get(p.id) ?? null);
      const discountedCents = computeDiscountedCents(p.priceCents, activeDiscount);
      const mrpLkr = Math.round(p.priceCents) / 100;
      const priceLkr =
        discountedCents != null ? Math.round(discountedCents) / 100 : mrpLkr;
      const { quantity, unit } = resolveUnitAndQuantity(p);

      // Include structured quantity/unit on raw so unified_scraper's normalizeQuantityUnit(raw)
      // preserves weight-based pricing units (e.g. 100g, 1000g) even when omitted from the title.
      items.push({
        ...p,
        name,
        quantity,
        unit,
        priceLkr,
        mrpLkr: discountedCents != null ? mrpLkr : null,
        activeDiscount,
      });
    }

    console.log(`✅ Fresh Harvest: fetched ${items.length} retail products.`);
    return items;
  }

  mapToProduct(raw: any, _ingredientId?: string): typeof products.$inferInsert {
    if (!this.sourceId) {
      throw new Error(
        "FreshHarvestFetcher: sourceId not resolved — call fetchFromSource() first",
      );
    }

    const price = Number(raw.priceLkr ?? (raw.priceCents || 0) / 100);
    const mrp =
      raw.mrpLkr != null && Number(raw.mrpLkr) > price
        ? Number(raw.mrpLkr)
        : null;
    const isPromotionApplied = mrp !== null;
    const promotionDiscountValue =
      mrp !== null ? Math.round((mrp - price) * 100) / 100 : null;

    const categoryPath: string[] = [];
    if (raw.category && String(raw.category).trim()) {
      categoryPath.push(String(raw.category).trim());
    }
    if (raw.subcategory && String(raw.subcategory).trim()) {
      categoryPath.push(String(raw.subcategory).trim());
    }

    const inStock =
      raw.stockStatus === "IN_STOCK" ||
      (raw.stockStatus == null && Number(raw.stockQuantity || 0) > 0);
    const stockInHand = inStock
      ? Math.max(1, Number(raw.stockQuantity || 1))
      : 0;

    return {
      name: raw.name,
      sourceId: this.sourceId,
      brand: "Fresh Harvest",
      price,
      mrp,
      currency: "LKR",
      quantity: raw.quantity ?? 1,
      unit: raw.unit ?? "unit",
      stockInHand,
      departmentCode: "Fresh_Harvest",
      categoryPath,
      isPromotionApplied,
      promotionDiscountValue,
      searchTerms: [raw.name.toLowerCase()],
      sku: raw.sku || null,
      url: raw.imageUrl || this.STOREFRONT_URL,
      externalId: String(raw.id),
      raw: JSON.stringify(raw),
      lastFetched: new Date(),
    };
  }
}
