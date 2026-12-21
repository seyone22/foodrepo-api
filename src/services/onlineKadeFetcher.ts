import {
  type FetchProductParams,
  SupermarketFetcher,
} from "@/services/supermarketFetcher";
import { db } from "@/database/database.module";
import { priceSources, products } from "@/database/schema";
import { eq } from "drizzle-orm";
import { normalizeQuantityUnit } from "@/common/utils/normalize-qty.util";

interface WooStoreProduct {
  id: number;
  name: string;
  slug?: string;
  permalink?: string;
  sku?: string;
  on_sale?: boolean;
  prices?: {
    price?: string;
    regular_price?: string;
    sale_price?: string;
    currency_code?: string;
    currency_minor_unit?: number;
  };
  images?: Array<{ src?: string; thumbnail?: string }>;
  categories?: Array<{ id: number; name: string; slug: string }>;
  brands?: Array<{ id: number; name: string; slug: string }>;
  is_in_stock?: boolean;
  add_to_cart?: { maximum?: number };
}

// Food-only top-level WooCommerce categories on OnlineKade.lk
// (excludes Health & Beauty, Household, Mom & Baby, Partyware, Electronics, Pet Care, Gifting).
const FOOD_CATEGORIES: Array<{ id: number; name: string }> = [
  { id: 1590, name: "Grocery & Staples" },
  { id: 1634, name: "Beverages" },
  { id: 1588, name: "Frozen" },
  { id: 1586, name: "Breakfast & Bakery" },
  { id: 1763, name: "Coffee, Tea & Malts" },
  { id: 1587, name: "Dairy Products" },
  { id: 2098, name: "Fresh Produce" },
  { id: 2178, name: "Milk Powder" },
];

function decodeHtmlEntities(str: string): string {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&#39;|&apos;/g, "'")
    .replace(/&#8211;|&ndash;/g, "-")
    .replace(/&#8212;|&mdash;/g, "-")
    .replace(/&#8217;|&#8216;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseWooMinorUnits(
  rawVal: string | number | undefined,
  minorUnit = 2,
): number {
  const num = Number(rawVal ?? 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round((num / Math.pow(10, minorUnit)) * 100) / 100;
}

export class OnlineKadeFetcher extends SupermarketFetcher {
  sourceName = "OnlineKade";
  country = "LK";

  sourceId?: string;

  private BASE_URL = "https://www.onlinekade.lk";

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
          notes: "OnlineKade.lk Online Supermarket (https://www.onlinekade.lk)",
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

  private async fetchCategoryPage(
    categoryId: number,
    page: number,
    perPage = 100,
  ): Promise<{ items: WooStoreProduct[]; totalPages: number }> {
    const url = `${this.BASE_URL}/wp-json/wc/store/v1/products?category=${categoryId}&per_page=${perPage}&page=${page}`;
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const res = await fetch(url, {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(30000),
        });
        if (res.status === 429 || res.status === 503 || res.status === 502) {
          const wait = Number(res.headers.get("retry-after")) || 4 * attempt;
          console.warn(
            `⏳ OnlineKade HTTP ${res.status} (cat=${categoryId}, page=${page}); waiting ${wait}s...`,
          );
          await new Promise((r) => setTimeout(r, wait * 1000));
          continue;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const totalPages = Number(res.headers.get("x-wp-totalpages") || "1");
        const json = (await res.json()) as WooStoreProduct[];
        return {
          items: Array.isArray(json) ? json : [],
          totalPages: Number.isFinite(totalPages) ? totalPages : 1,
        };
      } catch (err: any) {
        if (attempt === 4) {
          console.warn(
            `⚠️ OnlineKade cat=${categoryId} page=${page} failed after 4 attempts: ${err.message}`,
          );
          return { items: [], totalPages: page };
        }
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
    return { items: [], totalPages: page };
  }

  async fetchFromSource(params: FetchProductParams = {}): Promise<any[]> {
    await this.ensureSourceId();

    const filterTerm = params.ingredientName?.trim().toLowerCase() || "";
    const seenIds = new Set<number>();
    const allItems: any[] = [];

    console.log("🛍️ Fetching OnlineKade.lk food categories...");

    for (const cat of FOOD_CATEGORIES) {
      let catCount = 0;
      const first = await this.fetchCategoryPage(cat.id, 1, 100);
      const totalPages = Math.min(first.totalPages, 60);

      const processBatch = (batch: WooStoreProduct[]) => {
        for (const p of batch) {
          if (!p?.id || seenIds.has(p.id)) continue;
          seenIds.add(p.id);

          const name = decodeHtmlEntities(p.name);
          if (!name) continue;
          if (filterTerm && !name.toLowerCase().includes(filterTerm)) continue;

          const minor = Number(p.prices?.currency_minor_unit ?? 2);
          const price = parseWooMinorUnits(p.prices?.price, minor);
          if (price <= 0) continue;

          const { quantity, unit } = normalizeQuantityUnit(name);
          allItems.push({
            ...p,
            name,
            quantity,
            unit,
            rootCategoryName: cat.name,
          });
          catCount++;
        }
      };

      processBatch(first.items);

      // Fetch remaining pages with modest concurrency (3) to respect server latency
      const remainingPages: number[] = [];
      for (let pg = 2; pg <= totalPages; pg++) remainingPages.push(pg);

      for (let i = 0; i < remainingPages.length; i += 3) {
        const slice = remainingPages.slice(i, i + 3);
        const results = await Promise.all(
          slice.map((pg) => this.fetchCategoryPage(cat.id, pg, 100)),
        );
        for (const r of results) processBatch(r.items);
        await new Promise((r) => setTimeout(r, 300));
      }

      console.log(`  ↳ ${cat.name}: ${catCount} unique products (${totalPages} pages)`);
    }

    console.log(`✅ OnlineKade: fetched ${allItems.length} food products.`);
    return allItems;
  }

  mapToProduct(raw: any, _ingredientId?: string): typeof products.$inferInsert {
    if (!this.sourceId) {
      throw new Error(
        "OnlineKadeFetcher: sourceId not resolved — call fetchFromSource() first",
      );
    }

    const minor = Number(raw.prices?.currency_minor_unit ?? 2);
    const price = parseWooMinorUnits(raw.prices?.price, minor);
    const regularPrice = parseWooMinorUnits(raw.prices?.regular_price, minor);
    const hasDiscount = Boolean(raw.on_sale) && regularPrice > price;
    const mrp = hasDiscount ? regularPrice : null;

    const categoryPath = Array.isArray(raw.categories)
      ? raw.categories
          .map((c: any) => decodeHtmlEntities(c?.name || ""))
          .filter(Boolean)
      : raw.rootCategoryName
        ? [raw.rootCategoryName]
        : [];

    const brand =
      Array.isArray(raw.brands) && raw.brands.length > 0
        ? decodeHtmlEntities(raw.brands[0]?.name || "") || null
        : null;

    const imageUrl =
      raw.images?.[0]?.src || raw.images?.[0]?.thumbnail || raw.permalink || null;

    return {
      name: raw.name,
      sourceId: this.sourceId,
      brand,
      price,
      mrp,
      currency: raw.prices?.currency_code || "LKR",
      quantity: raw.quantity ?? 1,
      unit: raw.unit ?? "unit",
      stockInHand: raw.is_in_stock ? 1 : 0,
      departmentCode: raw.rootCategoryName || "OnlineKade",
      categoryPath,
      isPromotionApplied: hasDiscount,
      promotionDiscountValue: hasDiscount
        ? Math.round((regularPrice - price) * 100) / 100
        : null,
      searchTerms: [raw.name.toLowerCase()],
      sku: raw.sku || null,
      url: imageUrl,
      externalId: String(raw.id),
      raw: JSON.stringify(raw),
      lastFetched: new Date(),
    };
  }
}
