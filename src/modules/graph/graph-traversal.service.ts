import { Injectable, Logger } from "@nestjs/common";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/database/database.module";
import {
  IngredientLink,
  ingredients,
  mappings,
  priceHistories,
  priceSources,
  products,
} from "@/database/schema";
import { toPgId } from "@/common/utils/uuid.util";

export type ProductRow = typeof products.$inferSelect;
export type PriceSourceRow = typeof priceSources.$inferSelect;

export type TraversalProduct = ProductRow & {
  source: PriceSourceRow | null;
  lastPriceUpdate?: Date | null;
  matchedIngredients?: string[] | null;
  childIngredient?: {
    id: string;
    name: string;
  };
};

export interface DerivativeMatchMetadata {
  name: string;
  process?: string | null;
  yieldRatio?: number | null;
  lossRatio?: number | null;
  targetId?: string | null;
  notes?: string | null;
}

export interface TraversalResolution {
  ingredientId: string;
  ingredientName: string;
  ingredientImage?: string | null;
  relation: "direct" | "child" | "parent" | "ancestor" | "derivative" | "substitute";
  level?: number;
  sourceIngredient?: {
    id: string;
    name: string;
    image?: string | null;
  };
  derivative?: DerivativeMatchMetadata;
  density?: number;
  products: TraversalProduct[];
  categories?: Array<{ id: string; name: string; count: number }>;
}

export interface TraversalOptions {
  allowedSources?: string[];
  maxAncestorLevel?: number;
  includeDerivatives?: boolean;
  includeSubstitutes?: boolean;
  disableChildAggregation?: boolean;
}

const PREPARATION_MODIFIERS = new Set([
  "ground",
  "powdered",
  "powder",
  "crushed",
  "grated",
  "whole",
  "fresh",
  "pure",
  "light",
  "dark",
  "raw",
  "fine",
  "dry",
  "dried",
  "unbleached",
  "unsalted",
  "salted",
  "toasted",
  "granulated",
]);

const GENERIC_PARENT_NOUNS = new Set([
  "puree",
  "juice",
  "oil",
  "flour",
  "sauce",
  "powder",
  "extract",
  "essence",
  "paste",
  "syrup",
  "water",
  "drink",
  "leaves",
  "pieces",
  "slices",
  "crush",
  "curry",
  "snack",
  "mix",
  "cream",
  "bean",
  "seed",
  "legume",
  "fruit",
  "vegetable",
  "below",
]);

export const ABSTRACT_TAXONOMY_BLACKLIST = new Set([
  // Physical states & non-ingredient abstractions
  "liquid",
  "solid",
  "gas",
  "fluid",
  "water",
  "below",
  // Broad food groups & kingdoms (never fulfill retail products)
  "spice",
  "spices",
  "herb",
  "herbs",
  "seasoning",
  "seasonings",
  "condiment",
  "condiments",
  "vegetable",
  "vegetables",
  "fruit",
  "fruits",
  "produce",
  "meat",
  "meats",
  "poultry",
  "seafood",
  "fish",
  "dairy",
  "cheese",
  "milk",
  "grain",
  "grains",
  "cereal",
  "cereals",
  "flour",
  "oil",
  "oils",
  "fat",
  "fats",
  "beverage",
  "beverages",
  "drink",
  "drinks",
  "alcohol",
  "liquor",
  "food",
  "ingredient",
  "ingredients",
  "plant",
  "crop",
  "bean",
  "beans",
  "seed",
  "seeds",
  "filling",
  "sauce",
  "mixture",
  "mixtures",
  "mix",
  "mixes",
  "baking",
  "soda",
]);

@Injectable()
export class GraphTraversalService {
  private readonly logger = new Logger(GraphTraversalService.name);
  private readonly resolutionCache = new Map<string, Promise<TraversalResolution | null>>();

  /**
   * Fetch products with latest prices for a list of ingredient UUIDs.
   */
  async fetchProductsForIngredients(
    ingredientIds: string[],
    allowedSources?: string[],
  ): Promise<TraversalProduct[]> {
    if (!ingredientIds.length) return [];

    const validIds = ingredientIds
      .map((id) => {
        try {
          return toPgId(id);
        } catch {
          return null;
        }
      })
      .filter((id): id is string => Boolean(id));

    if (!validIds.length) return [];

    const mappedRows = await db
      .select({
        product: products,
        source: priceSources,
        matchedIngredients: mappings.matchedIngredients,
      })
      .from(mappings)
      .innerJoin(products, eq(products.id, mappings.productId))
      .leftJoin(priceSources, eq(priceSources.id, products.sourceId))
      .where(
        sql`${mappings.matchedIngredients} && ARRAY[${sql.join(
          validIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}]`,
      );

    const seenProductIds = new Set<string>();
    const uniqueMapped: typeof mappedRows = [];

    for (const row of mappedRows) {
      if (!seenProductIds.has(row.product.id)) {
        seenProductIds.add(row.product.id);
        if (allowedSources && allowedSources.length > 0) {
          const sName = row.source?.name?.toLowerCase();
          if (!sName || !allowedSources.includes(sName)) {
            continue;
          }
        }
        uniqueMapped.push(row);
      }
    }

    if (uniqueMapped.length === 0) return [];

    const pIds = uniqueMapped.map((m) => m.product.id);
    let latestPrices: Array<{
      productId: string;
      latestPrice: number;
      currency: string | null;
      lastUpdated: Date;
    }> = [];

    try {
      latestPrices = await db
        .selectDistinctOn([priceHistories.productId], {
          productId: priceHistories.productId,
          latestPrice: priceHistories.price,
          currency: priceHistories.currency,
          lastUpdated: priceHistories.timestamp,
        })
        .from(priceHistories)
        .where(inArray(priceHistories.productId, pIds))
        .orderBy(priceHistories.productId, desc(priceHistories.timestamp));
    } catch {
      // Fallback to static product price
    }

    const priceMap = new Map(latestPrices.map((p) => [p.productId, p]));

    return uniqueMapped.map(({ product, source, matchedIngredients }) => {
      const latestData = priceMap.get(product.id);
      return {
        ...product,
        price: latestData ? latestData.latestPrice : product.price,
        currency: latestData ? latestData.currency : product.currency || "LKR",
        source: source || null,
        lastPriceUpdate: latestData ? latestData.lastUpdated : null,
        matchedIngredients: matchedIngredients || [],
      };
    });
  }

  /**
   * Resolves culinary density (g/ml) for an ingredient, traversing up
   * the 'partOf' hierarchy if not set directly, with fallback to 1.0.
   */
  async resolveIngredientDensity(
    ingredientId: string,
    initialPartOf?: IngredientLink[] | null,
    initialDensity?: number | null,
  ): Promise<number> {
    if (initialDensity != null && initialDensity > 0) {
      return initialDensity;
    }

    let queue: IngredientLink[] = [];
    if (initialPartOf && Array.isArray(initialPartOf)) {
      queue = initialPartOf.filter((p) => p && (p.id || p.name?.trim()));
    } else {
      const ing = await db.query.ingredients.findFirst({
        where: eq(ingredients.id, ingredientId),
        columns: { partOf: true, density: true },
      });
      if (ing?.density != null && ing.density > 0) {
        return ing.density;
      }
      if (ing?.partOf && Array.isArray(ing.partOf)) {
        queue = ing.partOf.filter((p) => p && (p.id || p.name?.trim()));
      }
    }

    const visited = new Set<string>();
    while (queue.length > 0) {
      const nextQueue: IngredientLink[] = [];
      for (const link of queue) {
        const visitKey = link.id || link.name.trim().toLowerCase();
        if (!visitKey || visited.has(visitKey)) continue;
        visited.add(visitKey);

        const parent = await db.query.ingredients.findFirst({
          where: link.id
            ? eq(ingredients.id, link.id)
            : sql`LOWER(${ingredients.name}) = ${link.name.trim().toLowerCase()}`,
          columns: { density: true, partOf: true },
        });

        if (parent) {
          if (parent.density != null && parent.density > 0) {
            return parent.density;
          }
          if (parent.partOf && Array.isArray(parent.partOf)) {
            for (const p of parent.partOf) {
              const pKey = p?.id || p?.name?.trim().toLowerCase();
              if (pKey && !visited.has(pKey)) {
                nextQueue.push(p);
              }
            }
          }
        }
      }
      queue = nextQueue;
    }

    return 1.0;
  }

  /**
   * Resolve products and graph relationship starting from a known ingredient UUID.
   */
  async resolveByIngredientId(
    ingredientId: string,
    options: TraversalOptions = {},
  ): Promise<TraversalResolution | null> {
    let pgId: string;
    try {
      pgId = toPgId(ingredientId);
    } catch {
      return null;
    }

    const ing = await db.query.ingredients.findFirst({
      where: eq(ingredients.id, pgId),
      columns: { id: true, name: true, image: true, partOf: true, varieties: true, derivatives: true, substitutes: true, density: true },
    });

    if (!ing) return null;

    const ingImage = ing.image?.url && !ing.image.missing ? ing.image.url : null;

    const resolvedDensity = await this.resolveIngredientDensity(
      ing.id,
      ing.partOf,
      ing.density,
    );

    const nameLower = ing.name.trim().toLowerCase();

    // 1. Direct products
    const directProducts = await this.fetchProductsForIngredients(
      [pgId],
      options.allowedSources,
    );

    // 2. Child ingredients (downward aggregation via declared varieties)
    if (!options.disableChildAggregation || directProducts.length === 0) {
      let childIngredients: { id: string; name: string }[] = [];
      if (ing.varieties && Array.isArray(ing.varieties) && ing.varieties.length > 0) {
        const varIds = ing.varieties
          .filter((v) => v?.id)
          .map((v) => v.id as string);
        const varNames = ing.varieties
          .filter((v) => !v?.id && v?.name?.trim())
          .map((v) => v.name.trim().toLowerCase());

        if (varIds.length > 0) {
          const byIdRows = await db
            .select({ id: ingredients.id, name: ingredients.name })
            .from(ingredients)
            .where(inArray(ingredients.id, varIds));
          childIngredients.push(...byIdRows);
        }
        if (varNames.length > 0) {
          const byNameRows = await db
            .select({ id: ingredients.id, name: ingredients.name })
            .from(ingredients)
            .where(inArray(sql`lower(${ingredients.name})`, varNames));
          const seen = new Set(childIngredients.map((c) => c.id));
          for (const row of byNameRows) {
            if (!seen.has(row.id)) childIngredients.push(row);
          }
        }
      }

    if (childIngredients.length > 0) {
      const childIds = childIngredients.map((c) => c.id);
      const childMap = new Map(childIngredients.map((c) => [c.id, c.name]));
      const allIds = [pgId, ...childIds];
      const allProducts = await this.fetchProductsForIngredients(
        allIds,
        options.allowedSources,
      );

      if (allProducts.length > 0) {
        const categoryCounts = new Map<string, number>();
        const directName = `${ing.name} (Direct / Generic)`;

        const categorizedProducts = allProducts.map((p) => {
          const matchedChildId = p.matchedIngredients?.find((id) =>
            childMap.has(id),
          );
          let categoryName = directName;
          let categoryId = pgId;

          if (matchedChildId) {
            categoryName = childMap.get(matchedChildId)!;
            categoryId = matchedChildId;
          }

          categoryCounts.set(
            categoryName,
            (categoryCounts.get(categoryName) || 0) + 1,
          );

          return {
            ...p,
            childIngredient: {
              id: categoryId,
              name: categoryName,
            },
          };
        });

        const hasChildProducts = Array.from(categoryCounts.keys()).some(
          (k) => k !== directName,
        );

        if (hasChildProducts) {
          const categories = [
            { id: "all", name: "All", count: categorizedProducts.length },
            ...Array.from(categoryCounts.entries())
              .map(([name, count]) => ({
                id: name,
                name,
                count,
              }))
              .sort((a, b) => b.count - a.count),
          ];

          return {
            ingredientId: ing.id,
            ingredientName: ing.name,
            ingredientImage: ingImage,
            relation: "child",
            density: resolvedDensity,
            products: categorizedProducts,
            categories,
          };
        }
      }
    }
  }

    if (directProducts.length > 0) {
      return {
        ingredientId: ing.id,
        ingredientName: ing.name,
        ingredientImage: ingImage,
        relation: "direct",
        density: resolvedDensity,
        products: directProducts,
      };
    }

    // 3. Derivative check FIRST: Is this ingredient a known derivative of another ingredient?
    if (options.includeDerivatives !== false) {
      const derivativeParent = await this.findParentByDerivativeName(
        ing.name,
        options.allowedSources,
        ing.id,
      );
      if (derivativeParent && derivativeParent.products.length > 0) {
        return derivativeParent;
      }
    }

    // 3.5. Substitutes traversal: If direct products, children, and derivatives have no products, check explicit substitutes
    if (
      options.includeSubstitutes !== false &&
      ing.substitutes &&
      Array.isArray(ing.substitutes)
    ) {
      for (const sub of ing.substitutes) {
        if (!sub) continue;
        const subClean = (sub.name || "").trim().toLowerCase();
        if (subClean && ABSTRACT_TAXONOMY_BLACKLIST.has(subClean)) continue;
        if (!sub.id && !subClean) continue;

        const subIng = await db.query.ingredients.findFirst({
          where: sub.id
            ? eq(ingredients.id, sub.id)
            : sql`LOWER(${ingredients.name}) = ${subClean}`,
          columns: { id: true, name: true, image: true, density: true },
        });

        if (subIng) {
          const subResolution = await this.resolveByIngredientId(subIng.id, {
            ...options,
            includeSubstitutes: false,
          });

          if (
            subResolution &&
            subResolution.products.length > 0 &&
            (subResolution.relation === "direct" ||
              subResolution.relation === "child")
          ) {
            const subImage =
              subIng.image?.url && !subIng.image.missing
                ? subIng.image.url
                : null;
            return {
              ingredientId: ing.id,
              ingredientName: ing.name,
              ingredientImage: ingImage || subImage,
              relation: "substitute",
              sourceIngredient: {
                id: subIng.id,
                name: subIng.name,
                image: subImage,
              },
              density: resolvedDensity ?? subResolution.density,
              products: subResolution.products,
              categories: subResolution.categories,
            };
          }
        }
      }
    }

    // 4. Upward ancestor traversal (partOf) with prioritization of specific food nouns
    const maxLevel = options.maxAncestorLevel ?? 4;
    let currentParents: IngredientLink[] = (ing.partOf || []).filter((p) => {
      if (!p) return false;
      const pName = (p.name || "").trim().toLowerCase();
      return Boolean(p.id || pName) && !ABSTRACT_TAXONOMY_BLACKLIST.has(pName);
    });

    currentParents.sort((a, b) => {
      const aGen = GENERIC_PARENT_NOUNS.has((a.name || "").trim().toLowerCase()) ? 1 : 0;
      const bGen = GENERIC_PARENT_NOUNS.has((b.name || "").trim().toLowerCase()) ? 1 : 0;
      return aGen - bGen;
    });

    let level = 1;
    const visitedParents = new Set<string>([ing.id, nameLower]);

    while (currentParents.length > 0 && level <= maxLevel) {
      const nextParents: IngredientLink[] = [];

      for (const parentLink of currentParents) {
        const parentNameLower = (parentLink.name || "").trim().toLowerCase();
        const visitKey = parentLink.id || parentNameLower;
        if (!visitKey || visitedParents.has(visitKey)) continue;
        visitedParents.add(visitKey);
        if (parentNameLower) visitedParents.add(parentNameLower);

        // Never resolve into abstract taxonomy blacklisted categories
        if (ABSTRACT_TAXONOMY_BLACKLIST.has(parentNameLower)) continue;

        const parentIng = await db.query.ingredients.findFirst({
          where: parentLink.id
            ? eq(ingredients.id, parentLink.id)
            : sql`LOWER(${ingredients.name}) = ${parentNameLower}`,
          columns: { id: true, name: true, image: true, partOf: true },
        });

        if (parentIng) {
          const parentProducts = await this.fetchProductsForIngredients(
            [parentIng.id],
            options.allowedSources,
          );
          if (parentProducts.length > 0) {
            const parentImage =
              parentIng.image?.url && !parentIng.image.missing
                ? parentIng.image.url
                : null;
            return {
              ingredientId: ing.id,
              ingredientName: ing.name,
              ingredientImage: ingImage || parentImage,
              relation: level === 1 ? "parent" : "ancestor",
              level,
              sourceIngredient: {
                id: parentIng.id,
                name: parentIng.name,
                image: parentImage,
              },
              density: resolvedDensity,
              products: parentProducts,
            };
          }

          if (parentIng.partOf && Array.isArray(parentIng.partOf)) {
            for (const p of parentIng.partOf) {
              if (!p) continue;
              const pClean = (p.name || "").trim().toLowerCase();
              const pKey = p.id || pClean;
              if (
                pKey &&
                !visitedParents.has(pKey) &&
                !ABSTRACT_TAXONOMY_BLACKLIST.has(pClean)
              ) {
                nextParents.push(p);
              }
            }
          }
        }
      }

      nextParents.sort((a, b) => {
        const aGen = GENERIC_PARENT_NOUNS.has((a.name || "").trim().toLowerCase()) ? 1 : 0;
        const bGen = GENERIC_PARENT_NOUNS.has((b.name || "").trim().toLowerCase()) ? 1 : 0;
        return aGen - bGen;
      });

      currentParents = nextParents;
      level += 1;
    }

    return null;
  }

  /**
   * Search for parent ingredient whose JSONB derivatives array contains the target name.
   */
  async findParentByDerivativeName(
    derivativeName: string,
    allowedSources?: string[],
    targetId?: string,
  ): Promise<TraversalResolution | null> {
    const clean = derivativeName.trim().toLowerCase();
    if (!targetId && (!clean || clean.length < 3)) return null;

    const matchCondition = targetId
      ? sql`(elem->>'targetId' = ${targetId} OR lower(elem->>'name') = ${clean} OR lower(elem->>'name') = ${clean + 's'} OR lower(elem->>'name') || 's' = ${clean})`
      : sql`(lower(elem->>'name') = ${clean} OR lower(elem->>'name') = ${clean + 's'} OR lower(elem->>'name') || 's' = ${clean})`;

    const query = sql`
      SELECT id, name, derivatives, density, image
      FROM foodrepo.ingredients
      WHERE derivatives IS NOT NULL
        AND jsonb_typeof(derivatives) = 'array'
        AND EXISTS (
          SELECT 1
          FROM jsonb_array_elements(derivatives) elem
          WHERE ${matchCondition}
          AND elem->>'yieldRatio' IS NOT NULL
        )
      ORDER BY
        CASE WHEN lower(name) IN ('puree', 'juice', 'oil', 'powder', 'sauce', 'paste', 'syrup', 'flour', 'mix', 'water', 'below') THEN 1 ELSE 0 END ASC
      LIMIT 5
    `;

    const res = await db.execute(query);
    const rows = (res as any)?.rows || (Array.isArray(res) ? res : []);

    for (const row of rows) {
      const parentProducts = await this.fetchProductsForIngredients(
        [row.id],
        allowedSources,
      );

      if (parentProducts.length > 0) {
        let matchedDerivative: DerivativeMatchMetadata | undefined;
        if (Array.isArray(row.derivatives)) {
          matchedDerivative = row.derivatives.find((d: any) => {
            const dName = String(d?.name || "").toLowerCase().trim();
            return (
              (dName === clean ||
                dName === clean + "s" ||
                dName + "s" === clean) &&
              d.yieldRatio != null
            );
          });
        }

        const rowImage =
          row.image?.url && !row.image.missing ? row.image.url : null;

        return {
          ingredientId: row.id,
          ingredientName: row.name,
          ingredientImage: rowImage,
          relation: "derivative",
          sourceIngredient: {
            id: row.id,
            name: row.name,
            image: rowImage,
          },
          derivative: matchedDerivative,
          density: row.density != null ? Number(row.density) : 1.0,
          products: parentProducts,
        };
      }
    }

    return null;
  }

  /**
   * Resolve an arbitrary text query through multi-tier resolution:
   * Direct -> Aliases -> Derivatives -> Word Substrings.
   */
  async resolveByNameOrQuery(
    queryText: string,
    options: TraversalOptions = {},
  ): Promise<TraversalResolution | null> {
    const clean = queryText.trim().toLowerCase();
    if (!clean) return null;

    const sourcesKey = options.allowedSources ? [...options.allowedSources].sort().join(",") : "";
    const cacheKey = `${clean}::child=${options.disableChildAggregation ? 1 : 0}::deriv=${options.includeDerivatives === false ? 0 : 1}::sub=${options.includeSubstitutes === false ? 0 : 1}::src=${sourcesKey}::max=${options.maxAncestorLevel ?? 4}`;

    if (this.resolutionCache.has(cacheKey)) {
      return this.resolutionCache.get(cacheKey)!;
    }

    const promise = this.executeResolveByNameOrQuery(clean, options);
    this.resolutionCache.set(cacheKey, promise);
    return promise;
  }

  private async resolveFirstWithProducts(
    candidates: Array<{ id: string }>,
    options: TraversalOptions,
  ): Promise<TraversalResolution | null> {
    for (const cand of candidates) {
      const resolved = await this.resolveByIngredientId(cand.id, options);
      if (resolved && resolved.products.length > 0) {
        return resolved;
      }
    }
    return null;
  }

  private async executeResolveByNameOrQuery(
    clean: string,
    options: TraversalOptions,
  ): Promise<TraversalResolution | null> {
    // Stage 1: Exact match on canonical ingredient name
    const exactIng = await db.query.ingredients.findFirst({
      where: sql`LOWER(${ingredients.name}) = ${clean}`,
      columns: { id: true, name: true },
    });

    if (exactIng) {
      const resolved = await this.resolveByIngredientId(exactIng.id, options);
      if (resolved && resolved.products.length > 0) {
        return resolved;
      }
    }

    // Stage 2: Match against aliases (iterate all matches in case duplicate nodes share an alias)
    const aliasIngs = await db.query.ingredients.findMany({
      where: sql`${clean} = ANY(SELECT lower(unnest(${ingredients.aliases})))`,
      columns: { id: true, name: true },
      limit: 10,
    });

    const aliasResolved = await this.resolveFirstWithProducts(aliasIngs, options);
    if (aliasResolved) {
      return aliasResolved;
    }

    // Stage 2.1: Singular / Plural inflection normalization (e.g. "apples" <-> "apple", "tomatoes" <-> "tomato")
    const inflectionCandidates: string[] = [];
    if (clean.endsWith("ies") && clean.length > 4) {
      inflectionCandidates.push(clean.slice(0, -3) + "y");
    }
    if (clean.endsWith("es") && clean.length > 3) {
      inflectionCandidates.push(clean.slice(0, -2));
    }
    if (clean.endsWith("s") && !clean.endsWith("ss") && clean.length > 2) {
      inflectionCandidates.push(clean.slice(0, -1));
    }
    inflectionCandidates.push(clean + "s", clean + "es");

    for (const inf of inflectionCandidates) {
      if (inf === clean) continue;
      const infExact = await db.query.ingredients.findFirst({
        where: sql`LOWER(${ingredients.name}) = ${inf}`,
        columns: { id: true, name: true },
      });
      if (infExact) {
        const resolved = await this.resolveByIngredientId(infExact.id, options);
        if (resolved && resolved.products.length > 0) {
          return resolved;
        }
      }

      const infAliases = await db.query.ingredients.findMany({
        where: sql`${inf} = ANY(SELECT lower(unnest(${ingredients.aliases})))`,
        columns: { id: true, name: true },
        limit: 10,
      });
      const infAliasResolved = await this.resolveFirstWithProducts(infAliases, options);
      if (infAliasResolved) {
        return infAliasResolved;
      }
    }

    // Stage 2.5: Preparation modifier stripping (e.g. "ground cinnamon" -> "cinnamon", "light brown sugar" -> "brown sugar")
    const wordsList = clean.split(/\s+/);
    const strippedWords = wordsList.filter((w) => !PREPARATION_MODIFIERS.has(w));
    if (strippedWords.length > 0 && strippedWords.length < wordsList.length) {
      const strippedClean = strippedWords.join(" ");
      const strippedDirect = await db.query.ingredients.findFirst({
        where: sql`LOWER(${ingredients.name}) = ${strippedClean}`,
        columns: { id: true, name: true },
      });
      if (strippedDirect) {
        const resolved = await this.resolveByIngredientId(strippedDirect.id, options);
        if (resolved && resolved.products.length > 0) {
          return {
            ...resolved,
            relation: resolved.relation === "direct" ? "direct" : resolved.relation,
          };
        }
      }

      const strippedAliases = await db.query.ingredients.findMany({
        where: sql`${strippedClean} = ANY(SELECT lower(unnest(${ingredients.aliases})))`,
        columns: { id: true, name: true },
        limit: 10,
      });
      const strippedAliasResolved = await this.resolveFirstWithProducts(strippedAliases, options);
      if (strippedAliasResolved) {
        return strippedAliasResolved;
      }
    }

    // Stage 3: Structured Derivative Inversion Search
    if (options.includeDerivatives !== false) {
      const derivativeResolved = await this.findParentByDerivativeName(
        clean,
        options.allowedSources,
      );
      if (derivativeResolved && derivativeResolved.products.length > 0) {
        return derivativeResolved;
      }
    }

    // Stage 4: Substring word extraction
    const words = clean
      .split(/\s+/)
      .filter((w) => w.length > 2 && !["and", "the", "with", "fresh", "raw"].includes(w));

    if (words.length > 1) {
      const candidateSubstrings = [words[0], words.slice(1).join(" ")];

      for (const sub of candidateSubstrings) {
        if (sub.length < 3) continue;

        const baseIng = await db.query.ingredients.findFirst({
          where: sql`LOWER(${ingredients.name}) = ${sub}`,
          columns: { id: true, name: true },
        });

        if (baseIng) {
          const resolved = await this.resolveByIngredientId(baseIng.id, options);
          if (resolved && resolved.products.length > 0) {
            return {
              ...resolved,
              relation: resolved.relation === "direct" ? "parent" : resolved.relation,
              sourceIngredient: {
                id: baseIng.id,
                name: baseIng.name,
              },
            };
          }
        }
      }
    }

    return null;
  }

  /**
   * Scale derivative portion requirements back to base raw ingredient requirements.
   */
  scaleDerivativeQuantity(
    recipeQuantity: number,
    recipeUnit: string,
    yieldRatio?: number | null,
  ): {
    scaledQuantity: number;
    scaledUnit: string;
    conversionFactor: number;
    note: string;
  } {
    const ratio = yieldRatio && yieldRatio > 0 && yieldRatio <= 1 ? yieldRatio : 1.0;
    const factor = 1.0 / ratio;
    const scaledQuantity = Math.round(recipeQuantity * factor * 100) / 100;

    let note = "";
    if (ratio < 1.0) {
      const yieldPct = Math.round(ratio * 100);
      note = `Derived preparation (${yieldPct}% yield: ${recipeQuantity} ${recipeUnit} requires ~${scaledQuantity} ${recipeUnit} raw base ingredient)`;
    }

    return {
      scaledQuantity,
      scaledUnit: recipeUnit,
      conversionFactor: factor,
      note,
    };
  }

  private async resolveIngredientNode(
    idOrQuery: string,
    rows: Array<{ id: string; name: string; aliases: string[] | null }>,
  ): Promise<{ id: string; name: string } | null> {
    const clean = idOrQuery.trim();
    if (!clean) return null;
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean);
    if (isUuid) {
      const pgId = toPgId(clean);
      const hit = rows.find((r) => r.id === clean || (pgId && r.id === pgId));
      return hit ? { id: hit.id, name: hit.name } : null;
    }
    const lower = clean.toLowerCase();
    const exact = rows.find((r) => r.name.toLowerCase() === lower);
    if (exact) return { id: exact.id, name: exact.name };
    const byAlias = rows.find((r) =>
      (r.aliases || []).some((a) => a.split(":")[0].trim().toLowerCase() === lower),
    );
    if (byAlias) return { id: byAlias.id, name: byAlias.name };
    const partial = rows.find((r) => r.name.toLowerCase().includes(lower));
    return partial ? { id: partial.id, name: partial.name } : null;
  }

  private extractIds(list: unknown): string[] {
    if (!Array.isArray(list)) return [];
    const out: string[] = [];
    for (const item of list) {
      if (item && typeof item === "object") {
        const obj = item as { id?: unknown; targetId?: unknown };
        const id = typeof obj.id === "string" ? obj.id : typeof obj.targetId === "string" ? obj.targetId : null;
        if (id) out.push(id);
      }
    }
    return out;
  }

  async getIngredientLineage(idOrQuery: string) {
    const rows = await db
      .select({
        id: ingredients.id,
        name: ingredients.name,
        aliases: ingredients.aliases,
        partOf: ingredients.partOf,
      })
      .from(ingredients);

    const start = await this.resolveIngredientNode(idOrQuery, rows);
    if (!start) return null;

    const byId = new Map(rows.map((r) => [r.id, r]));
    const lineage: Array<{
      id: string;
      name: string;
      depth: number;
      parents: Array<{ id: string; name: string }>;
    }> = [];

    const visited = new Set<string>([start.id]);
    const queue: Array<{ id: string; depth: number }> = [{ id: start.id, depth: 0 }];
    let reachesFood = false;

    while (queue.length > 0 && lineage.length < 64) {
      const { id, depth } = queue.shift()!;
      const node = byId.get(id);
      if (!node) continue;
      if (node.name.toLowerCase() === "food") reachesFood = true;

      const parentIds = this.extractIds(node.partOf);
      const parents = parentIds
        .map((pid) => byId.get(pid))
        .filter((p): p is NonNullable<typeof p> => Boolean(p))
        .map((p) => ({ id: p.id, name: p.name }));

      lineage.push({ id: node.id, name: node.name, depth, parents });

      if (depth < 15) {
        for (const p of parents) {
          if (!visited.has(p.id)) {
            visited.add(p.id);
            queue.push({ id: p.id, depth: depth + 1 });
          }
        }
      }
    }

    return {
      ingredient: start,
      reachesFood,
      maxDepth: lineage.reduce((m, n) => Math.max(m, n.depth), 0),
      lineage,
    };
  }

  async findIngredientPath(
    fromQuery: string,
    toQuery: string,
    axesParam?: string,
    maxDepth = 10,
  ) {
    const rows = await db
      .select({
        id: ingredients.id,
        name: ingredients.name,
        aliases: ingredients.aliases,
        partOf: ingredients.partOf,
        pairsWith: ingredients.pairsWith,
        derivatives: ingredients.derivatives,
        substitutes: ingredients.substitutes,
        varieties: ingredients.varieties,
        usedIn: ingredients.usedIn,
      })
      .from(ingredients);

    const fromNode = await this.resolveIngredientNode(fromQuery, rows);
    const toNode = await this.resolveIngredientNode(toQuery, rows);
    if (!fromNode || !toNode) {
      return {
        found: false,
        error: !fromNode
          ? `Source ingredient '${fromQuery}' not found`
          : `Target ingredient '${toQuery}' not found`,
        from: fromNode,
        to: toNode,
        hops: 0,
        path: [],
      };
    }

    if (fromNode.id === toNode.id) {
      return {
        found: true,
        from: fromNode,
        to: toNode,
        hops: 0,
        axes: [axesParam || "partOf"],
        path: [{ id: fromNode.id, name: fromNode.name, kind: "ingredient" as const, edgeType: null, direction: null }],
      };
    }

    const rawAxes = (axesParam || "partOf")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const useAll = rawAxes.includes("all");
    const activeAxes = useAll
      ? ["partOf", "usedIn", "pairsWith", "derivatives", "substitutes", "varieties"]
      : rawAxes;

    const byId = new Map(rows.map((r) => [r.id, r]));
    const virtualNodes = new Map<string, { id: string; name: string; kind: "usedIn" | "culinaryCategory" }>();
    const adj = new Map<
      string,
      Array<{ toId: string; edgeType: string; direction: "up" | "down" | "lateral" }>
    >();

    const hasNode = (id: string) => byId.has(id) || virtualNodes.has(id);
    const addEdge = (
      a: string,
      b: string,
      edgeType: string,
      direction: "up" | "down" | "lateral",
    ) => {
      if (!hasNode(a) || !hasNode(b) || a === b) return;
      if (!adj.has(a)) adj.set(a, []);
      adj.get(a)!.push({ toId: b, edgeType, direction });
    };

    if (activeAxes.includes("usedIn")) {
      const catMap = new Map<string, string>();
      try {
        const res = await db.execute(sql`SELECT term, category FROM foodrepo.culinary_uses`);
        const catRows = (res as unknown as { rows?: Array<{ term: string; category: string }> }).rows || (Array.isArray(res) ? res : []);
        for (const cr of catRows as Array<{ term: string; category: string }>) {
          if (cr.term && cr.category) catMap.set(cr.term, cr.category);
        }
      } catch {
        // Fallback: direct shared usedIn terms without category rollup
      }

      const inferCulinaryCategory = (t: string): string | null => {
        if (/(cocktail|smoothie|juice|milkshake|tea|coffee|latte|espresso|mocha|liqueur|wine|beer|cider|punch|lemonade|drink|beverage|infusion|soda|mocktail|sangria|spritz)/.test(t)) return "beverage";
        if (/(bread|cake|cookie|pastry|pastries|tart|muffin|cupcake|brownie|pie|biscuit|scone|croissant|brioche|waffle|pancake|crepe|baking|donut|doughnut|bagel|focaccia|pizza|flatbread)/.test(t)) return "bakery & pastry";
        if (/(dessert|ice cream|sorbet|gelato|pudding|mousse|frosting|icing|truffle|fudge|candy|confection|tiramisu|trifle|custard|cheesecake|parfait|compote|caramel|ganache|jam|jelly|marmalade|preserve|syrup|tapioca pearl)/.test(t)) return "confectionery & dessert";
        if (/(sauce|marinade|dressing|vinaigrette|gravy|dip|salsa|chutney|relish|condiment|pesto|aioli|mayo|spread|paste|brine|glaze|roux)/.test(t)) return "sauce, condiment & marinade";
        if (/(cheese board|charcuterie|nachos|appetizer|snack|chip|fries|bruschetta|crostini|canape|tapas|mezze|popcorn|pretzel|cracker)/.test(t)) return "snack & appetizer";
        if (/(seasoning|spice|rub|garnish|topping|stock|broth)/.test(t)) return "seasoning & garnish";
        if (/(curry|stew|soup|salad|stir-fry|pasta|risotto|taco|sandwich|burger|casserole|roast|braise|paella|lasagna|gumbo|mallung|manioc)/.test(t)) return "savory dish";
        return null;
      };

      const rootId = "culinaryCategory:culinary use";
      virtualNodes.set(rootId, { id: rootId, name: "culinary use", kind: "culinaryCategory" });

      for (const r of rows) {
        if (!Array.isArray(r.usedIn)) continue;
        for (const rawTerm of r.usedIn) {
          const term = (rawTerm || "").trim().toLowerCase();
          if (!term) continue;
          const termId = `usedIn:${term}`;
          if (!virtualNodes.has(termId)) {
            virtualNodes.set(termId, { id: termId, name: term, kind: "usedIn" });
            const cat = catMap.get(term) || inferCulinaryCategory(term);
            if (cat) {
              const catId = `culinaryCategory:${cat}`;
              if (!virtualNodes.has(catId)) {
                virtualNodes.set(catId, { id: catId, name: cat, kind: "culinaryCategory" });
                addEdge(catId, rootId, "usedIn", "up");
                addEdge(rootId, catId, "usedIn", "down");
              }
              addEdge(termId, catId, "usedIn", "up");
              addEdge(catId, termId, "usedIn", "down");
            }
          }
          addEdge(r.id, termId, "usedIn", "up");
          addEdge(termId, r.id, "usedIn", "down");
        }
      }
    }

    for (const r of rows) {
      if (activeAxes.includes("partOf")) {
        for (const pid of this.extractIds(r.partOf)) {
          addEdge(r.id, pid, "partOf", "up");
          addEdge(pid, r.id, "partOf", "down");
        }
      }
      if (activeAxes.includes("pairsWith")) {
        for (const pid of this.extractIds(r.pairsWith)) {
          addEdge(r.id, pid, "pairsWith", "lateral");
          addEdge(pid, r.id, "pairsWith", "lateral");
        }
      }
      if (activeAxes.includes("derivatives")) {
        for (const did of this.extractIds(r.derivatives)) {
          addEdge(r.id, did, "derivatives", "down");
          addEdge(did, r.id, "derivatives", "up");
        }
      }
      if (activeAxes.includes("substitutes")) {
        for (const sid of this.extractIds(r.substitutes)) {
          addEdge(r.id, sid, "substitutes", "lateral");
          addEdge(sid, r.id, "substitutes", "lateral");
        }
      }
      if (activeAxes.includes("varieties")) {
        for (const vid of this.extractIds(r.varieties)) {
          addEdge(r.id, vid, "varieties", "down");
          addEdge(vid, r.id, "varieties", "up");
        }
      }
    }

    const cappedDepth = Math.min(15, Math.max(1, maxDepth));
    const visited = new Set<string>([fromNode.id]);
    const prev = new Map<
      string,
      { fromId: string; edgeType: string; direction: "up" | "down" | "lateral" }
    >();
    const queue: Array<{ id: string; depth: number }> = [{ id: fromNode.id, depth: 0 }];

    let found = false;
    while (queue.length > 0) {
      const { id, depth } = queue.shift()!;
      if (id === toNode.id) {
        found = true;
        break;
      }
      if (depth >= cappedDepth) continue;
      for (const edge of adj.get(id) || []) {
        if (!visited.has(edge.toId)) {
          visited.add(edge.toId);
          prev.set(edge.toId, {
            fromId: id,
            edgeType: edge.edgeType,
            direction: edge.direction,
          });
          queue.push({ id: edge.toId, depth: depth + 1 });
        }
      }
    }

    if (!found) {
      return {
        found: false,
        from: fromNode,
        to: toNode,
        axes: activeAxes,
        hops: 0,
        path: [],
      };
    }

    const path: Array<{
      id: string;
      name: string;
      kind: "ingredient" | "usedIn" | "culinaryCategory";
      edgeType: string | null;
      direction: "up" | "down" | "lateral" | null;
    }> = [];
    let curId: string | undefined = toNode.id;
    while (curId) {
      const ingNode = byId.get(curId);
      const virtNode = virtualNodes.get(curId);
      const step = prev.get(curId);
      path.unshift({
        id: curId,
        name: ingNode ? ingNode.name : virtNode!.name,
        kind: ingNode ? "ingredient" : virtNode!.kind,
        edgeType: step ? step.edgeType : null,
        direction: step ? step.direction : null,
      });
      curId = step?.fromId;
    }

    return {
      found: true,
      from: fromNode,
      to: toNode,
      axes: activeAxes,
      hops: Math.max(0, path.length - 1),
      path,
    };
  }

  async discoverIngredientUses(idOrQuery: string, homeCuisine?: string) {
    const rows = await db
      .select({
        id: ingredients.id,
        name: ingredients.name,
        aliases: ingredients.aliases,
        country: ingredients.country,
        cuisine: ingredients.cuisine,
        partOf: ingredients.partOf,
        usedIn: ingredients.usedIn,
        derivatives: ingredients.derivatives,
        varieties: ingredients.varieties,
        substitutes: ingredients.substitutes,
        pairsWith: ingredients.pairsWith,
      })
      .from(ingredients);

    const resolved = await this.resolveIngredientNode(idOrQuery, rows);
    if (!resolved) return null;

    const byId = new Map(rows.map((r) => [r.id, r]));
    const target = byId.get(resolved.id)!;

    const catMap = new Map<string, string>();
    try {
      const res = await db.execute(sql`SELECT term, category FROM foodrepo.culinary_uses`);
      const catRows =
        (res as unknown as { rows?: Array<{ term: string; category: string }> }).rows ||
        (Array.isArray(res) ? res : []);
      for (const cr of catRows as Array<{ term: string; category: string }>) {
        if (cr.term && cr.category) catMap.set(cr.term, cr.category);
      }
    } catch {}

    const inferCat = (t: string): string | null => {
      const low = t.toLowerCase();
      if (catMap.has(low)) return catMap.get(low)!;
      if (/(cocktail|smoothie|juice|milkshake|tea|coffee|latte|espresso|mocha|liqueur|wine|beer|cider|punch|lemonade|drink|beverage|infusion|soda|mocktail|sangria|spritz)/.test(low)) return "beverage";
      if (/(bread|cake|cookie|pastry|pastries|tart|muffin|cupcake|brownie|pie|biscuit|scone|croissant|brioche|waffle|pancake|crepe|baking|donut|doughnut|bagel|focaccia|pizza|flatbread|filling)/.test(low)) return "bakery & pastry";
      if (/(dessert|ice cream|sorbet|gelato|pudding|mousse|frosting|icing|truffle|fudge|candy|confection|tiramisu|trifle|custard|cheesecake|parfait|compote|caramel|ganache|jam|jelly|marmalade|preserve|syrup|tapioca pearl)/.test(low)) return "confectionery & dessert";
      if (/(sauce|marinade|dressing|vinaigrette|gravy|dip|salsa|chutney|relish|condiment|pesto|aioli|mayo|spread|paste|brine|glaze|roux|seasoning)/.test(low)) return "sauce, condiment & marinade";
      if (/(cheese board|charcuterie|nachos|appetizer|snack|chip|fries|bruschetta|crostini|canape|tapas|mezze|popcorn|pretzel|cracker)/.test(low)) return "snack & appetizer";
      if (/(spice|rub|garnish|topping|stock|broth)/.test(low)) return "seasoning & garnish";
      if (/(curry|stew|soup|salad|stir-fry|pasta|risotto|taco|sandwich|burger|casserole|roast|braise|paella|lasagna|gumbo|pepperpot|mallung|manioc)/.test(low)) return "savory dish";
      return null;
    };

    const derivativeIds = new Set(this.extractIds(target.derivatives));
    const varietyIds = new Set(this.extractIds(target.varieties));

    // Only traverse forms OF this ingredient (children in partOf, derivatives, and varieties) — NOT unrelated siblings!
    const relatedNodes: Array<{
      id: string;
      name: string;
      relation: "child" | "derivative" | "variety";
      cuisines: string[];
      usedIn: string[];
    }> = [];

    const seenRel = new Set<string>([target.id]);
    for (const r of rows) {
      if (seenRel.has(r.id)) continue;
      const rParents = this.extractIds(r.partOf);
      let relation: "child" | "derivative" | "variety" | null = null;
      if (rParents.includes(target.id)) relation = "child";
      else if (derivativeIds.has(r.id)) relation = "derivative";
      else if (varietyIds.has(r.id)) relation = "variety";

      if (relation && (r.usedIn?.length || 0) > 0) {
        seenRel.add(r.id);
        relatedNodes.push({
          id: r.id,
          name: r.name,
          relation,
          cuisines: r.cuisine || [],
          usedIn: r.usedIn || [],
        });
      }
    }

    const directUses = (target.usedIn || []).map((term) => ({
      term,
      category: inferCat(term),
    }));

    const directSet = new Set((target.usedIn || []).map((u) => u.toLowerCase()));
    const homeLower = homeCuisine?.trim().toLowerCase();

    const newIdeas: Array<{
      term: string;
      category: string | null;
      viaIngredient: { id: string; name: string; relation: string };
      cuisines: string[];
    }> = [];
    const seenIdea = new Set<string>(directSet);

    for (const rel of relatedNodes.slice(0, 40)) {
      const relNameLow = rel.name.toLowerCase();
      for (const u of rel.usedIn) {
        const key = u.toLowerCase().trim();
        if (!key || seenIdea.has(key)) continue;
        // Skip self-referential labels (e.g. "tapioca" on "cooking tapioca")
        if (key === relNameLow || relNameLow.endsWith(` ${key}`)) continue;
        const hasOtherCuisine =
          !homeLower ||
          rel.cuisines.some((c) => c.toLowerCase() !== homeLower);
        if (!hasOtherCuisine) continue;
        seenIdea.add(key);
        newIdeas.push({
          term: u,
          category: inferCat(key),
          viaIngredient: { id: rel.id, name: rel.name, relation: rel.relation },
          cuisines: rel.cuisines.filter((c) => c.toLowerCase() !== "global").slice(0, 3),
        });
      }
    }

    return {
      query: idOrQuery,
      ingredient: {
        id: target.id,
        name: target.name,
        aliases: target.aliases || [],
        countries: target.country || [],
        cuisines: target.cuisine || [],
        pairsWith: (target.pairsWith || [])
          .map((p: IngredientLink | string) =>
            typeof p === "string" ? p : p.name,
          )
          .filter(Boolean),
      },
      directUses,
      newIdeasFromRelatives: newIdeas.slice(0, 30),
    };
  }
}