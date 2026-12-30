import {
  type FetchProductParams,
  SupermarketFetcher,
} from "@/services/supermarketFetcher";
import { extractValidBarcode } from "@/common/utils/barcode.util";
import { db } from "@/database/database.module";
import { priceSources, products } from "@/database/schema";
import { eq } from "drizzle-orm";
import {
  normalizeQuantityUnit,
  normalizePrice,
} from "@/common/utils/normalize-qty.util";

export class LuxeColomboFetcher extends SupermarketFetcher {
  sourceName = "Luxe Colombo";
  country = "LK";

  sourceId?: string;

  private BASE_URL = "https://luxecolombo.com";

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
          notes: "Luxe Colombo Specialty & Imported Grocery (https://luxecolombo.com)",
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

  private async fetchPage(page: number): Promise<any[]> {
    const url = `${this.BASE_URL}/collections/all/products.json?limit=250&page=${page}`;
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
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get("retry-after")) || 5 * attempt;
          console.warn(`⏳ Luxe Colombo HTTP 429 on page ${page}; waiting ${retryAfter}s (attempt ${attempt}/4)...`);
          await new Promise((r) => setTimeout(r, retryAfter * 1000));
          continue;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} on page ${page}`);
        }
        const json: any = await res.json();
        const batch = Array.isArray(json?.products) ? json.products : [];
        console.log(`  ↳ Page ${page}: ${batch.length} products`);
        return batch;
      } catch (err: any) {
        if (attempt === 4) {
          console.warn(
            `⚠️ Luxe Colombo page ${page} failed after 4 attempts: ${err.message}`,
          );
          return [];
        }
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
    return [];
  }

  async fetchFromSource(params: FetchProductParams): Promise<any[]> {
    await this.ensureSourceId();

    const allItems: any[] = [];
    const seenIds = new Set<string>();
    const filterTerm = params.ingredientName?.trim().toLowerCase() || "";

    console.log("🟣 Fetching Luxe Colombo Shopify catalog...");

    for (let page = 1; page <= 50; page++) {
      const batch = await this.fetchPage(page);
      if (batch.length === 0) break;

      for (const product of batch) {
        const variants =
          Array.isArray(product.variants) && product.variants.length > 0
            ? product.variants
            : [null];

        for (const variant of variants) {
          const variantTitle =
            variant?.title && variant.title !== "Default Title"
              ? ` ${variant.title}`
              : "";
          const title = `${String(product.title || "").trim()}${variantTitle}`.trim();
          if (!title) continue;

          if (filterTerm && !title.toLowerCase().includes(filterTerm)) {
            continue;
          }

          const priceVal = variant?.price ?? product.price;
          const priceNum = normalizePrice(priceVal);
          if (!priceNum || priceNum <= 0) continue;

          const externalId = String(variant?.id || product.id);
          if (seenIds.has(externalId)) continue;
          seenIds.add(externalId);

          const categoryPath: string[] = [];
          if (product.product_type) {
            categoryPath.push(String(product.product_type).trim());
          }
          if (Array.isArray(product.tags)) {
            for (const tag of product.tags.slice(0, 4)) {
              const t = String(tag).trim();
              if (t && !categoryPath.includes(t)) categoryPath.push(t);
            }
          }

          allItems.push({
            productId: String(product.id),
            variantId: externalId,
            title,
            vendor: product.vendor || null,
            sku: variant?.sku || null,
            barcode: variant?.barcode || null,
            priceText: String(priceVal),
            mrpText: variant?.compare_at_price
              ? String(variant.compare_at_price)
              : null,
            available: variant ? Boolean(variant.available) : true,
            image:
              variant?.featured_image?.src ||
              product.images?.[0]?.src ||
              null,
            handle: product.handle || null,
            categoryPath,
          });
        }
      }

      if (batch.length < 250) break;
      await new Promise((r) => setTimeout(r, 4000));
    }

    console.log(`✅ Luxe Colombo: fetched ${allItems.length} product variants.`);
    return allItems;
  }

  mapToProduct(raw: any, _ingredientId?: string): typeof products.$inferInsert {
    if (!this.sourceId) {
      throw new Error(
        "LuxeColomboFetcher: sourceId not resolved — call fetchFromSource() first",
      );
    }

    const price = normalizePrice(raw.priceText);
    const mrp = raw.mrpText ? normalizePrice(raw.mrpText) : null;
    const { quantity, unit } = normalizeQuantityUnit(raw.title);

    const productPageUrl = raw.handle
      ? `${this.BASE_URL}/products/${raw.handle}`
      : null;

    return {
      name: raw.title,
      sourceId: this.sourceId,
      brand: raw.vendor || null,
      price,
      currency: "LKR",
      quantity,
      unit,
      mrp: mrp && mrp > price ? mrp : null,
      stockInHand: raw.available ? 1 : 0,
      departmentCode: "Luxe_Colombo",
      categoryPath: Array.isArray(raw.categoryPath) ? raw.categoryPath : [],
      searchTerms: [raw.title.toLowerCase()],
      sku: raw.sku || null,
      eanBarcode:
        extractValidBarcode(raw.barcode) ?? extractValidBarcode(raw.sku),
      url: raw.image || productPageUrl,
      externalId: String(raw.variantId || raw.productId),
      raw: JSON.stringify(raw),
      lastFetched: new Date(),
    };
  }
}
