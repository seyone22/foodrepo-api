import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import {
  normalizeBarcode,
  type NormalizedBarcode,
} from "@/common/utils/barcode.util";
import { classifyIngredientDietAndAllergens } from "@/common/utils/diet-allergen.util";
import { db } from "@/database/database.module";
import {
  ingredients,
  mappings,
  offBarcodeCache,
  priceSources,
  products,
  usdaFoods,
} from "@/database/schema";

const OFF_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const OFF_FETCH_TIMEOUT_MS = 4500;

export interface BarcodeLookupResponse {
  found: true;
  tier: "local_retail" | "openfoodfacts";
  source: "foodrepo" | "openfoodfacts";
  license: string;
  attribution: string;
  barcode: {
    raw: string;
    canonical: string;
    format: NormalizedBarcode["format"];
    checkDigitValid: boolean;
    gs1Region: string | null;
  };
  product: {
    id?: string;
    name: string;
    brand: string | null;
    quantity: number | string | null;
    unit: string | null;
    imageUrl: string | null;
    sku?: string | null;
    eanBarcode: string;
    ingredientsText?: string | null;
    categories?: string[] | null;
    countries?: string[] | null;
  };
  offers: Array<{
    productId: string;
    store: string;
    productName: string;
    brand: string | null;
    price: number;
    mrp: number | null;
    currency: string;
    quantity: number | null;
    unit: string | null;
    inStock: boolean;
    isPromotion: boolean;
    matchType: "exact_ean" | "same_ingredient_sibling";
    lastFetched: Date | string | null;
  }>;
  ingredient: {
    id: string;
    name: string;
    aliases: string[] | null;
    cuisine: string[] | null;
  } | null;
  nutritionPer100g: {
    source: string;
    caloriesKcal: number | null;
    proteinG: number | null;
    fatG: number | null;
    carbsG: number | null;
    fiberG: number | null;
    sugarG: number | null;
    sodiumMg: number | null;
  } | null;
  dietAndAllergens: ReturnType<typeof classifyIngredientDietAndAllergens>;
}

function toNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

@Injectable()
export class BarcodeService {
  async lookupByBarcode(rawInput: string): Promise<BarcodeLookupResponse> {
    const norm = normalizeBarcode(rawInput);
    if (!norm) {
      throw new BadRequestException(
        "Invalid barcode format. Expected 8-digit EAN-8, 12-digit UPC-A, 13-digit EAN-13, or 14-digit GTIN-14.",
      );
    }

    // ------------------------------------------------------------------
    // TIER 1: Local 9-Chain Sri Lankan Retail DB (Proprietary)
    // ------------------------------------------------------------------
    const localRows = await db
      .select({
        id: products.id,
        name: products.name,
        brand: products.brand,
        price: products.price,
        mrp: products.mrp,
        currency: products.currency,
        quantity: products.quantity,
        unit: products.unit,
        stockInHand: products.stockInHand,
        isPromotionApplied: products.isPromotionApplied,
        sku: products.sku,
        eanBarcode: products.eanBarcode,
        url: products.url,
        categoryPath: products.categoryPath,
        lastFetched: products.lastFetched,
        sourceName: priceSources.name,
      })
      .from(products)
      .leftJoin(priceSources, eq(products.sourceId, priceSources.id))
      .where(inArray(products.eanBarcode, norm.candidates))
      .orderBy(asc(products.price));

    if (localRows.length > 0) {
      const primary = localRows[0];
      const matchedProductIds = localRows.map((r) => r.id);

      // Resolve canonical ingredient link via mappings
      const mapRows = await db
        .select({
          matchedIngredients: mappings.matchedIngredients,
        })
        .from(mappings)
        .where(inArray(mappings.productId, matchedProductIds))
        .limit(5);

      const primaryIngredientId =
        mapRows.find(
          (m) => Array.isArray(m.matchedIngredients) && m.matchedIngredients.length > 0,
        )?.matchedIngredients?.[0] ?? null;

      let ingredientInfo: BarcodeLookupResponse["ingredient"] = null;
      let nutritionPer100g: BarcodeLookupResponse["nutritionPer100g"] = null;
      let ingredientClassificationInput: Parameters<
        typeof classifyIngredientDietAndAllergens
      >[0] = {
        name: primary.name,
        aliases: primary.categoryPath ?? [],
      };
      const siblingOffers: BarcodeLookupResponse["offers"] = [];

      if (primaryIngredientId) {
        const [ingRow] = await db
          .select({
            id: ingredients.id,
            name: ingredients.name,
            aliases: ingredients.aliases,
            cuisine: ingredients.cuisine,
            dietaryFlags: ingredients.dietaryFlags,
            partOf: ingredients.partOf,
            fdcId: ingredients.fdcId,
          })
          .from(ingredients)
          .where(eq(ingredients.id, primaryIngredientId))
          .limit(1);

        if (ingRow) {
          ingredientInfo = {
            id: ingRow.id,
            name: ingRow.name,
            aliases: ingRow.aliases,
            cuisine: ingRow.cuisine,
          };

          let usdaCategory: string | null = null;
          if (ingRow.fdcId) {
            const [usdaRow] = await db
              .select()
              .from(usdaFoods)
              .where(eq(usdaFoods.fdcId, ingRow.fdcId))
              .limit(1);
            if (usdaRow) {
              usdaCategory = usdaRow.foodCategory;
              nutritionPer100g = {
                source: "usda_fdc",
                caloriesKcal: usdaRow.caloriesKcal,
                proteinG: usdaRow.proteinG,
                fatG: usdaRow.fatG,
                carbsG: usdaRow.carbsG,
                fiberG: usdaRow.fiberG,
                sugarG: usdaRow.sugarG,
                sodiumMg: usdaRow.sodiumMg,
              };
            }
          }

          ingredientClassificationInput = {
            name: ingRow.name,
            aliases: [
              ...(ingRow.aliases ?? []),
              primary.name,
              ...(primary.categoryPath ?? []),
            ],
            dietaryFlags: ingRow.dietaryFlags,
            partOf: ingRow.partOf,
            usdaFoodCategory: usdaCategory,
          };

          // Fan out to comparable sibling products across other Sri Lankan chains
          const exactStores = new Set(
            localRows.map((r) => (r.sourceName || "").toLowerCase()),
          );
          const brandLower = (primary.brand || "").trim().toLowerCase();

          const siblings = await db
            .select({
              id: products.id,
              name: products.name,
              brand: products.brand,
              price: products.price,
              mrp: products.mrp,
              currency: products.currency,
              quantity: products.quantity,
              unit: products.unit,
              stockInHand: products.stockInHand,
              isPromotionApplied: products.isPromotionApplied,
              lastFetched: products.lastFetched,
              sourceName: priceSources.name,
            })
            .from(mappings)
            .innerJoin(products, eq(mappings.productId, products.id))
            .leftJoin(priceSources, eq(products.sourceId, priceSources.id))
            .where(
              sql`${mappings.matchedIngredients} @> ARRAY[${primaryIngredientId}]::uuid[]`,
            )
            .orderBy(asc(products.price))
            .limit(40);

          const seenSiblingStores = new Set<string>(exactStores);
          for (const s of siblings) {
            const st = (s.sourceName || "").toLowerCase();
            if (!st || seenSiblingStores.has(st)) continue;
            if (typeof s.price !== "number" || s.price < 1) continue;
            // Prefer same-brand siblings when primary has a brand
            const sameBrand =
              !brandLower ||
              (s.brand || "").toLowerCase().includes(brandLower) ||
              s.name.toLowerCase().includes(brandLower);
            if (!sameBrand) continue;

            seenSiblingStores.add(st);
            siblingOffers.push({
              productId: s.id,
              store: s.sourceName || "Supermarket",
              productName: s.name,
              brand: s.brand,
              price: s.price,
              mrp: s.mrp,
              currency: s.currency || "LKR",
              quantity: s.quantity,
              unit: s.unit,
              inStock: (s.stockInHand ?? 1) > 0,
              isPromotion: Boolean(s.isPromotionApplied),
              matchType: "same_ingredient_sibling",
              lastFetched: s.lastFetched,
            });
          }
        }
      }

      const exactOffers: BarcodeLookupResponse["offers"] = localRows
        .filter((r) => typeof r.price === "number" && r.price >= 1)
        .map((r) => ({
          productId: r.id,
          store: r.sourceName || "Supermarket",
          productName: r.name,
          brand: r.brand,
          price: r.price,
          mrp: r.mrp,
          currency: r.currency || "LKR",
          quantity: r.quantity,
          unit: r.unit,
          inStock: (r.stockInHand ?? 1) > 0,
          isPromotion: Boolean(r.isPromotionApplied),
          matchType: "exact_ean",
          lastFetched: r.lastFetched,
        }));

      const validImage =
        primary.url && /^https?:\/\/.+/i.test(primary.url) ? primary.url : null;

      return {
        found: true,
        tier: "local_retail",
        source: "foodrepo",
        license: "FoodRepo API Terms (caching allowed)",
        attribution: "FoodRepo (https://food.seyone.dev)",
        barcode: {
          raw: norm.raw,
          canonical: norm.canonical,
          format: norm.format,
          checkDigitValid: norm.checkDigitValid,
          gs1Region: norm.gs1Region,
        },
        product: {
          id: primary.id,
          name: primary.name,
          brand: primary.brand || null,
          quantity: primary.quantity,
          unit: primary.unit,
          imageUrl: validImage,
          sku: primary.sku,
          eanBarcode: primary.eanBarcode || norm.canonical,
          categories: primary.categoryPath,
          countries: ["Sri Lanka"],
        },
        offers: [...exactOffers, ...siblingOffers].sort(
          (a, b) => a.price - b.price,
        ),
        ingredient: ingredientInfo,
        nutritionPer100g,
        dietAndAllergens: classifyIngredientDietAndAllergens(
          ingredientClassificationInput,
        ),
      };
    }

    // ------------------------------------------------------------------
    // TIER 3: Isolated Open Food Facts Cache & Live Fallback (ODbL-1.0)
    // ------------------------------------------------------------------
    const offRecord = await this.lookupOpenFoodFacts(norm);
    if (offRecord) {
      return offRecord;
    }

    throw new NotFoundException({
      statusCode: 404,
      error: "Not Found",
      message: `No product found for barcode '${norm.raw}'`,
      barcode: {
        raw: norm.raw,
        canonical: norm.canonical,
        format: norm.format,
        checkDigitValid: norm.checkDigitValid,
        gs1Region: norm.gs1Region,
      },
    });
  }

  private async lookupOpenFoodFacts(
    norm: NormalizedBarcode,
  ): Promise<BarcodeLookupResponse | null> {
    const cutoff = new Date(Date.now() - OFF_CACHE_TTL_MS);

    // 3a. Check isolated off_barcode_cache table first
    try {
      const cachedRows = await db
        .select()
        .from(offBarcodeCache)
        .where(
          and(
            inArray(offBarcodeCache.ean, norm.candidates),
            gt(offBarcodeCache.fetchedAt, cutoff),
          ),
        )
        .limit(1);

      if (cachedRows.length > 0) {
        const c = cachedRows[0];
        if (!c.found || !c.productName) return null;
        return this.formatOffResponse(norm, c);
      }
    } catch {
      // Gracefully continue to live OFF fetch if table isn't migrated yet
    }

    // 3b. Live fetch from Open Food Facts API v2
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OFF_FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(
        `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(norm.canonical)}.json?fields=code,product_name,brands,quantity,countries_tags,categories_tags,ingredients_text,image_front_url,nutriments`,
        {
          signal: controller.signal,
          headers: {
            "User-Agent": "FoodRepo/1.0 (https://food.seyone.dev; hi@seyone.dev)",
            Accept: "application/json",
          },
        },
      );

      if (!res.ok) return null;
      const json = (await res.json()) as {
        status?: number;
        product?: Record<string, any>;
      };

      if (json.status !== 1 || !json.product || !json.product.product_name) {
        // Cache negative hit briefly to avoid hammering OFF on junk barcodes
        await this.saveOffCache({
          ean: norm.canonical,
          found: false,
          productName: null,
          brands: null,
          quantity: null,
          countriesTags: null,
          categoriesTags: null,
          ingredientsText: null,
          imageUrl: null,
          nutriments: null,
        });
        return null;
      }

      const p = json.product;
      const n = p.nutriments || {};
      const sodiumG = toNum(n.sodium_100g);
      const record = {
        ean: norm.canonical,
        found: true,
        productName: String(p.product_name).trim(),
        brands: p.brands ? String(p.brands).trim() : null,
        quantity: p.quantity ? String(p.quantity).trim() : null,
        countriesTags: Array.isArray(p.countries_tags)
          ? p.countries_tags.map(String)
          : null,
        categoriesTags: Array.isArray(p.categories_tags)
          ? p.categories_tags.map(String)
          : null,
        ingredientsText: p.ingredients_text
          ? String(p.ingredients_text).trim()
          : null,
        imageUrl:
          typeof p.image_front_url === "string" &&
          /^https?:\/\/.+/i.test(p.image_front_url)
            ? p.image_front_url
            : null,
        nutriments: {
          caloriesKcal: toNum(n["energy-kcal_100g"]),
          proteinG: toNum(n.proteins_100g),
          fatG: toNum(n.fat_100g),
          carbsG: toNum(n.carbohydrates_100g),
          fiberG: toNum(n.fiber_100g),
          sugarG: toNum(n.sugars_100g),
          sodiumMg: sodiumG !== null ? Math.round(sodiumG * 1000) : null,
        },
      };

      await this.saveOffCache(record);
      return this.formatOffResponse(norm, record);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async saveOffCache(
    record: Omit<typeof offBarcodeCache.$inferInsert, "fetchedAt">,
  ) {
    try {
      await db
        .insert(offBarcodeCache)
        .values({ ...record, fetchedAt: new Date() })
        .onConflictDoUpdate({
          target: offBarcodeCache.ean,
          set: { ...record, fetchedAt: new Date() },
        });
    } catch {
      // Ignore cache write errors so lookup still succeeds
    }
  }

  private formatOffResponse(
    norm: NormalizedBarcode,
    c: {
      ean: string;
      productName: string | null;
      brands: string | null;
      quantity: string | null;
      countriesTags: string[] | null;
      categoriesTags: string[] | null;
      ingredientsText: string | null;
      imageUrl: string | null;
      nutriments: {
        caloriesKcal?: number | null;
        proteinG?: number | null;
        fatG?: number | null;
        carbsG?: number | null;
        fiberG?: number | null;
        sugarG?: number | null;
        sodiumMg?: number | null;
      } | null;
    },
  ): BarcodeLookupResponse {
    const cleanTags = (tags: string[] | null) =>
      tags ? tags.map((t) => t.replace(/^[a-z]{2}:/i, "").replace(/-/g, " ")) : null;

    const classificationAliases = [
      ...(cleanTags(c.categoriesTags) ?? []),
      ...(c.ingredientsText ? [c.ingredientsText] : []),
    ];

    const hasNutriments =
      c.nutriments &&
      Object.values(c.nutriments).some((v) => typeof v === "number");

    return {
      found: true,
      tier: "openfoodfacts",
      source: "openfoodfacts",
      license: "ODbL-1.0",
      attribution: "Open Food Facts contributors (https://world.openfoodfacts.org)",
      barcode: {
        raw: norm.raw,
        canonical: norm.canonical,
        format: norm.format,
        checkDigitValid: norm.checkDigitValid,
        gs1Region: norm.gs1Region,
      },
      product: {
        name: c.productName || "Unknown Product",
        brand: c.brands,
        quantity: c.quantity,
        unit: null,
        imageUrl: c.imageUrl,
        eanBarcode: c.ean,
        ingredientsText: c.ingredientsText,
        categories: cleanTags(c.categoriesTags),
        countries: cleanTags(c.countriesTags),
      },
      offers: [],
      ingredient: null,
      nutritionPer100g: hasNutriments
        ? {
            source: "openfoodfacts",
            caloriesKcal: c.nutriments?.caloriesKcal ?? null,
            proteinG: c.nutriments?.proteinG ?? null,
            fatG: c.nutriments?.fatG ?? null,
            carbsG: c.nutriments?.carbsG ?? null,
            fiberG: c.nutriments?.fiberG ?? null,
            sugarG: c.nutriments?.sugarG ?? null,
            sodiumMg: c.nutriments?.sodiumMg ?? null,
          }
        : null,
      dietAndAllergens: classifyIngredientDietAndAllergens({
        name: c.productName || "",
        aliases: classificationAliases,
      }),
    };
  }
}
