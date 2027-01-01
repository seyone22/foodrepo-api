import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { GoogleGenAI } from "@google/genai";
import { db } from "@/database/database.module";
import {
  DerivativeItem,
  IngredientLink,
  ingredientNutritionLinks,
  ingredientRedirects,
  ingredients,
  mappings,
  priceHistories,
  priceSources,
  products,
  regionalNutritionFoods,
  usdaFoods,
  auditLogs,
} from "@/database/schema";
import {
  buildNutritionBundle,
  isValidRegionalNutritionSource,
  type RegionalNutritionRow,
} from "@/common/utils/nutrition-resolver.util";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  sql,
  type SQL,
} from "drizzle-orm";
import { toPgId } from "@/common/utils/uuid.util";
import { ImageWaterfallService } from "./image-waterfall.service";
import { classifyIngredientDietAndAllergens } from "../../common/utils/diet-allergen.util";
import { GraphTraversalService } from "../graph/graph-traversal.service";

type IngredientRow = typeof ingredients.$inferSelect;
type ProductRow = typeof products.$inferSelect;

export interface IIngredientData extends Omit<IngredientRow, "embedding"> {
  products?: ProductRow[];
  nutrition?: typeof usdaFoods.$inferSelect;
}

export interface IngredientSearchResponse {
  results: IIngredientData[];
  page: number;
  totalPages: number;
  total: number;
}

export interface SearchOptions {
  page?: number;
  limit?: number;
  country?: string | null;
  autosuggest?: boolean;
  cuisine?: string | null;
  region?: string | null;
  flavor?: string | null;
  includeProducts?: boolean;
}

const ingredientColumns = {
  id: ingredients.id,
  name: ingredients.name,
  aliases: ingredients.aliases,
  country: ingredients.country,
  cuisine: ingredients.cuisine,
  region: ingredients.region,
  flavorProfile: ingredients.flavorProfile,
  dietaryFlags: ingredients.dietaryFlags,
  provenance: ingredients.provenance,
  comment: ingredients.comment,
  pronunciation: ingredients.pronunciation,
  image: ingredients.image,
  partOf: ingredients.partOf,
  derivatives: ingredients.derivatives,
  varieties: ingredients.varieties,
  defaultVarietyId: ingredients.defaultVarietyId,
  usedIn: ingredients.usedIn,
  substitutes: ingredients.substitutes,
  pairsWith: ingredients.pairsWith,
  density: ingredients.density,
  averageUnitWeightG: ingredients.averageUnitWeightG,
  fdcId: ingredients.fdcId,
  reviewStatus: ingredients.reviewStatus,
  reviewReason: ingredients.reviewReason,
  claimedUntil: ingredients.claimedUntil,
  lastModified: ingredients.lastModified,
  createdAt: ingredients.createdAt,
  updatedAt: ingredients.updatedAt,
};

@Injectable()
export class IngredientsService {
  constructor(
    private readonly imageWaterfallService: ImageWaterfallService,
    private readonly graphTraversalService: GraphTraversalService,
  ) {}

  async getDescendantIngredientIds(rootId: string): Promise<string[]> {
    const root = await db.query.ingredients.findFirst({
      where: eq(ingredients.id, toPgId(rootId)),
      columns: { id: true, name: true, varieties: true },
    });
    if (!root) return [rootId];

    const visited = new Set<string>([root.id]);
    const rootNameLower = root.name.trim().toLowerCase();

    const partOfChildren = await db
      .select({ id: ingredients.id })
      .from(ingredients)
      .where(
        sql`${ingredients.partOf} @> ${JSON.stringify([{ id: root.id }])}::jsonb OR EXISTS (SELECT 1 FROM jsonb_array_elements(${ingredients.partOf}) elem WHERE lower(elem->>'name') = ${rootNameLower})`,
      );

    for (const c of partOfChildren) {
      visited.add(c.id);
    }

    if (root.varieties && root.varieties.length > 0) {
      const varietyIds = root.varieties
        .filter((v) => v?.id)
        .map((v) => v.id as string);
      const varietyNames = root.varieties
        .filter((v) => !v?.id && v?.name?.trim())
        .map((v) => v.name.trim().toLowerCase());

      if (varietyIds.length > 0) {
        for (const id of varietyIds) visited.add(id);
      }
      if (varietyNames.length > 0) {
        const varietyChildren = await db
          .select({ id: ingredients.id })
          .from(ingredients)
          .where(inArray(sql`lower(${ingredients.name})`, varietyNames));

        for (const c of varietyChildren) {
          visited.add(c.id);
        }
      }
    }

    return Array.from(visited);
  }

  async attachProducts<T extends { id: string }>(
    rows: T[],
  ): Promise<(T & { products: ProductRow[] })[]> {
    if (rows.length === 0) return [];

    const descendantsMap = new Map<string, string[]>();
    const allNeededIngredientIds = new Set<string>();

    for (const r of rows) {
      const descIds = await this.getDescendantIngredientIds(r.id);
      descendantsMap.set(r.id, descIds);
      descIds.forEach((id) => allNeededIngredientIds.add(id));
    }

    const queryIds = Array.from(allNeededIngredientIds);
    if (queryIds.length === 0) {
      return rows.map((r) => ({ ...r, products: [] }));
    }

    const rels = await db
      .select({
        matchedIngredients: mappings.matchedIngredients,
        product: products,
      })
      .from(mappings)
      .innerJoin(products, eq(products.id, mappings.productId))
      .where(
        sql`${mappings.matchedIngredients} && ARRAY[${sql.join(
          queryIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}]`,
      );

    const directMap = new Map<string, ProductRow[]>();
    for (const rel of rels) {
      for (const ingId of rel.matchedIngredients ?? []) {
        if (!allNeededIngredientIds.has(ingId)) continue;
        const list = directMap.get(ingId) ?? [];
        list.push(rel.product);
        directMap.set(ingId, list);
      }
    }

    return rows.map((r) => {
      const descIds = descendantsMap.get(r.id) ?? [r.id];
      const seenProductIds = new Set<string>();
      const rowProducts: ProductRow[] = [];

      for (const dId of descIds) {
        const prodList = directMap.get(dId) ?? [];
        for (const p of prodList) {
          if (!seenProductIds.has(p.id)) {
            seenProductIds.add(p.id);
            rowProducts.push(p);
          }
        }
      }

      return {
        ...r,
        products: rowProducts,
      };
    });
  }

  async searchIngredientsVector(
    query: string,
    options: SearchOptions = {},
  ): Promise<IngredientSearchResponse> {
    return this.searchIngredients(query, options);
  }

  async searchIngredients(
    query: string,
    options: SearchOptions = {},
  ): Promise<IngredientSearchResponse> {
    const {
      page = 1,
      limit = 20,
      country,
      cuisine,
      region,
      flavor,
      includeProducts = false,
      autosuggest = false,
    } = options;

    const cleanQuery = query.trim();
    const offset = (page - 1) * limit;

    const filters: SQL[] = [];
    if (cleanQuery && cleanQuery !== "%") {
      const pattern = `%${cleanQuery}%`;
      filters.push(
        sql`(${ingredients.name} ILIKE ${pattern} OR EXISTS (SELECT 1 FROM unnest(${ingredients.aliases}) a WHERE a ILIKE ${pattern}))`,
      );
    }
    if (country) filters.push(sql`${ingredients.country} @> ARRAY[${country}]::text[]`);
    if (cuisine) filters.push(sql`${ingredients.cuisine} @> ARRAY[${cuisine}]::text[]`);
    if (region) filters.push(sql`${ingredients.region} @> ARRAY[${region}]::text[]`);
    if (flavor) filters.push(sql`${ingredients.flavorProfile} @> ARRAY[${flavor}]::text[]`);

    const whereClause = filters.length > 0 ? and(...filters) : undefined;

    const isExactMatch = sql<number>`CASE WHEN LOWER(${ingredients.name}) = LOWER(${cleanQuery}) THEN 1 ELSE 0 END`;
    const isStartsWith = sql<number>`CASE WHEN ${ingredients.name} ILIKE ${cleanQuery + "%"} THEN 1 ELSE 0 END`;

    const [results, totalResult] = await Promise.all([
      db
        .select(ingredientColumns)
        .from(ingredients)
        .where(whereClause)
        .orderBy(desc(isExactMatch), desc(isStartsWith), asc(ingredients.name))
        .limit(limit)
        .offset(offset),
      db
        .select({ value: sql<number>`count(*)` })
        .from(ingredients)
        .where(whereClause),
    ]);

    const total = Number(totalResult[0]?.value ?? 0);

    // Fallback to tokenized/singularized text search (no embeddings)
    if (total === 0 && cleanQuery && cleanQuery !== "%") {
      return this.searchIngredientsTokenFallback(cleanQuery, options);
    }

    const finalResults =
      includeProducts && results.length > 0
        ? await this.attachProducts(results)
        : results;

    return {
      results: finalResults,
      page,
      totalPages: Math.ceil(total / limit) || 0,
      total,
    };
  }

  /**
   * Tokenized/singularized text fallback used when vector search fails
   * (e.g. missing/invalid Gemini API key or upstream timeout).
   */
  private async searchIngredientsTokenFallback(
    cleanQuery: string,
    options: SearchOptions = {},
  ): Promise<IngredientSearchResponse> {
    const {
      page = 1,
      limit = 20,
      country,
      cuisine,
      region,
      flavor,
      includeProducts = false,
    } = options;

    const tokens = cleanQuery
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);

    if (tokens.length === 0) {
      return { results: [], page, totalPages: 0, total: 0 };
    }

    const offset = (page - 1) * limit;
    const filters: SQL[] = [];

    for (const token of tokens) {
      const variants = [token];
      const lower = token.toLowerCase();
      if (lower.endsWith("ies") && token.length > 4) {
        variants.push(token.slice(0, -3) + "y");
      }
      if (lower.endsWith("es") && token.length > 4) {
        variants.push(token.slice(0, -2));
      }
      if (lower.endsWith("s") && token.length > 3) {
        variants.push(token.slice(0, -1));
      }

      const tokenClauses = variants.map((v) => {
        const pattern = `%${v}%`;
        return sql`(${ingredients.name} ILIKE ${pattern} OR EXISTS (SELECT 1 FROM unnest(${ingredients.aliases}) a WHERE a ILIKE ${pattern}))`;
      });

      filters.push(
        tokenClauses.length === 1 ? tokenClauses[0] : sql`(${sql.join(tokenClauses, sql` OR `)})`,
      );
    }

    if (country) filters.push(sql`${ingredients.country} @> ARRAY[${country}]::text[]`);
    if (cuisine) filters.push(sql`${ingredients.cuisine} @> ARRAY[${cuisine}]::text[]`);
    if (region) filters.push(sql`${ingredients.region} @> ARRAY[${region}]::text[]`);
    if (flavor) filters.push(sql`${ingredients.flavorProfile} @> ARRAY[${flavor}]::text[]`);

    const whereClause = and(...filters);

    const [results, totalResult] = await Promise.all([
      db
        .select(ingredientColumns)
        .from(ingredients)
        .where(whereClause)
        .orderBy(asc(ingredients.name))
        .limit(limit)
        .offset(offset),
      db
        .select({ value: sql<number>`count(*)` })
        .from(ingredients)
        .where(whereClause),
    ]);

    const total = Number(totalResult[0]?.value ?? 0);
    const finalResults =
      includeProducts && results.length > 0
        ? await this.attachProducts(results)
        : results;

    return {
      results: finalResults,
      page,
      totalPages: Math.ceil(total / limit) || 0,
      total,
    };
  }

  async getIngredientById(id: string, includeProducts: boolean = false) {
    const pgId = toPgId(id);

    const rows = await db
      .select(ingredientColumns)
      .from(ingredients)
      .where(eq(ingredients.id, pgId))
      .limit(1);

    if (rows.length === 0) return null;

    let ingredientData = rows[0] as any;

    if (includeProducts) {
      const withProducts = await this.attachProducts([ingredientData]);
      ingredientData = withProducts[0];
    }

    let usdaRow: any = null;
    if (ingredientData.fdcId) {
      const nutRow = await db
        .select()
        .from(usdaFoods)
        .where(eq(usdaFoods.fdcId, ingredientData.fdcId))
        .limit(1);
      if (nutRow.length > 0) {
        usdaRow = nutRow[0];
      }
    }

    let regionalRows: RegionalNutritionRow[] = [];
    try {
      const links = await db
        .select({ regional: regionalNutritionFoods })
        .from(ingredientNutritionLinks)
        .innerJoin(
          regionalNutritionFoods,
          eq(
            ingredientNutritionLinks.regionalNutritionId,
            regionalNutritionFoods.id,
          ),
        )
        .where(eq(ingredientNutritionLinks.ingredientId, ingredientData.id));
      regionalRows = links.map((l) => l.regional);
    } catch {
      // Regional tables may not exist prior to migration
    }

    const nutritionBundle = buildNutritionBundle({
      usda: usdaRow,
      regional: regionalRows,
    });
    if (nutritionBundle.nutrition) {
      ingredientData.nutrition = nutritionBundle.nutrition;
    }
    ingredientData.nutritionProfiles = nutritionBundle.nutritionProfiles;
    ingredientData.availableNutritionSources =
      nutritionBundle.availableNutritionSources;

    ingredientData.dietAndAllergens = classifyIngredientDietAndAllergens({
      name: ingredientData.name,
      aliases: ingredientData.aliases,
      dietaryFlags: ingredientData.dietaryFlags,
      partOf: ingredientData.partOf,
      usdaFoodCategory: ingredientData.nutrition?.foodCategory ?? null,
    });

    return ingredientData;
  }

  async setRegionalNutritionLink(
    ingredientId: string,
    source: string,
    regionalNutritionId: string | null,
  ) {
    if (!isValidRegionalNutritionSource(source)) {
      throw new BadRequestException(
        `Invalid regional nutrition source '${source}'. Expected aseanfoods | mri_sl | ifct_2017.`,
      );
    }
    const pgId = toPgId(ingredientId);

    if (!regionalNutritionId) {
      await db
        .delete(ingredientNutritionLinks)
        .where(
          and(
            eq(ingredientNutritionLinks.ingredientId, pgId),
            eq(ingredientNutritionLinks.source, source),
          ),
        );
    } else {
      const target = await db
        .select({ id: regionalNutritionFoods.id, source: regionalNutritionFoods.source })
        .from(regionalNutritionFoods)
        .where(eq(regionalNutritionFoods.id, regionalNutritionId))
        .limit(1);
      if (target.length === 0 || target[0].source !== source) {
        throw new NotFoundException(
          `Regional nutrition profile not found for source '${source}'`,
        );
      }

      await db
        .insert(ingredientNutritionLinks)
        .values({
          ingredientId: pgId,
          regionalNutritionId,
          source,
          confidence: 1.0,
          method: "manual",
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [
            ingredientNutritionLinks.ingredientId,
            ingredientNutritionLinks.source,
          ],
          set: {
            regionalNutritionId,
            confidence: 1.0,
            method: "manual",
            updatedAt: new Date(),
          },
        });
    }

    return this.getIngredientById(pgId, false);
  }

  async getIngredientPrices(ingredientId: string) {
    let pgId: string;
    try {
      pgId = toPgId(ingredientId);
    } catch {
      return null;
    }

    const ing = await db.query.ingredients.findFirst({
      where: eq(ingredients.id, pgId),
      columns: { id: true, name: true, averageUnitWeightG: true },
    });

    if (!ing) return null;

    const resolution = await this.graphTraversalService.resolveByIngredientId(pgId);
    if (!resolution) {
      return {
        ingredient: ing.name,
        ingredientId: ing.id,
        averageUnitWeightG: ing.averageUnitWeightG ?? null,
        products: [],
        prices: [],
      };
    }

    return {
      ingredient: ing.name,
      ingredientId: ing.id,
      density: resolution.density ?? 1.0,
      averageUnitWeightG: ing.averageUnitWeightG ?? null,
      products: resolution.products,
      prices: resolution.products,
      categories: resolution.categories,
      resolvedFrom: resolution.sourceIngredient
        ? {
            id: resolution.sourceIngredient.id,
            ingredient: resolution.sourceIngredient.name,
            relation: resolution.relation,
            level: resolution.level,
            derivative: resolution.derivative,
          }
        : resolution.relation === "child"
          ? {
              relation: "child",
              ingredient: ing.name,
            }
          : undefined,
    };
  }

  async fetchIngredientsByIds(ids: string[]) {
    if (ids.length === 0) return { ingredients: [], total: 0 };
    const pgIds = ids.map((id) => toPgId(id));
    const rows = await db
      .select(ingredientColumns)
      .from(ingredients)
      .where(inArray(ingredients.id, pgIds));
    return { ingredients: rows, total: rows.length };
  }

  async addIngredient(data: any) {
    const name = data.name?.trim();
    if (!name) throw new Error("Ingredient name is required");

    const photoUrl = data.photo?.trim();

    const [created] = await db
      .insert(ingredients)
      .values({
        name,
        aliases: Array.isArray(data.aliases) ? data.aliases : [],
        country: Array.isArray(data.country) ? data.country : [],
        cuisine: Array.isArray(data.cuisine) ? data.cuisine : [],
        region: Array.isArray(data.region) ? data.region : [],
        flavorProfile: Array.isArray(data.flavor_profile)
          ? data.flavor_profile
          : [],
        dietaryFlags: Array.isArray(data.dietary_flags)
          ? data.dietary_flags
          : [],
        provenance: data.provenance?.trim() || "MISSING",
        comment: data.comment?.trim() || null,
        pronunciation: data.pronunciation?.trim() || null,
        image: photoUrl ? { url: photoUrl, missing: false } : { missing: true },
        derivatives: Array.isArray(data.derivatives) ? data.derivatives : [],
      })
      .returning();

    if (created?.id) {
      this.enhanceIngredients([created.id]).catch((err) =>
        console.warn(`Background AI culinary enrichment failed for "${name}":`, err?.message || err)
      );
      if (!photoUrl) {
        this.enhanceIngredientImage(created.id).catch((err) =>
          console.warn(`Background image waterfall failed for "${name}":`, err?.message || err)
        );
      }
    }

    return created;
  }

  private mergeStringArrays(
    targetArr?: string[] | null,
    sourceArr?: string[] | null,
    extraItems: string[] = [],
    excludeLower?: string,
  ): string[] {
    const seen = new Set<string>();
    const merged: string[] = [];

    for (const item of [
      ...(targetArr || []),
      ...(sourceArr || []),
      ...extraItems,
    ]) {
      const trimmed = item?.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (excludeLower && lower === excludeLower) continue;
      if (!seen.has(lower)) {
        seen.add(lower);
        merged.push(trimmed);
      }
    }

    return merged;
  }

  private mergeLinkArrays(
    targetArr: IngredientLink[] | null | undefined,
    sourceArr: IngredientLink[] | null | undefined,
    excludeIds: Set<string> = new Set(),
    excludeNameLower?: string,
  ): IngredientLink[] {
    const seen = new Set<string>();
    const merged: IngredientLink[] = [];

    for (const item of [...(targetArr || []), ...(sourceArr || [])]) {
      if (!item) continue;
      const trimmedName = item.name?.trim();
      const id = item.id ?? null;
      if (!trimmedName && !id) continue;
      if (id && excludeIds.has(id)) continue;
      const lower = (trimmedName || "").toLowerCase();
      if (excludeNameLower && lower === excludeNameLower) continue;
      const key = id ? `id:${id}` : `name:${lower}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push({ id, name: trimmedName || id! });
      }
    }

    return merged;
  }

  private getSingularCandidates(low: string): string[] {
    const candidates: string[] = [];
    if (low.endsWith("ies") && low.length > 4) {
      candidates.push(low.slice(0, -3) + "y");
    }
    if (low.endsWith("es") && low.length > 3) {
      candidates.push(low.slice(0, -2));
    }
    if (low.endsWith("s") && low.length > 2) {
      candidates.push(low.slice(0, -1));
    }
    return candidates;
  }

  private async lookupIngredientsByNamesOrAliases(
    rawNames: string[],
  ): Promise<Map<string, { id: string; name: string }>> {
    const result = new Map<string, { id: string; name: string }>();
    const uniqueInputs = Array.from(
      new Set(rawNames.map((n) => n.trim().toLowerCase()).filter(Boolean)),
    );
    if (uniqueInputs.length === 0) return result;

    const allNameCandidates = new Set<string>(uniqueInputs);
    for (const low of uniqueInputs) {
      for (const c of this.getSingularCandidates(low)) {
        allNameCandidates.add(c);
      }
    }

    const byNameRows = await db
      .select({ id: ingredients.id, name: ingredients.name })
      .from(ingredients)
      .where(
        inArray(sql`lower(${ingredients.name})`, Array.from(allNameCandidates)),
      );

    const exactNameMap = new Map<string, { id: string; name: string }>();
    for (const r of byNameRows) {
      exactNameMap.set(r.name.trim().toLowerCase(), { id: r.id, name: r.name });
    }

    const remainingForAlias: string[] = [];
    for (const low of uniqueInputs) {
      if (exactNameMap.has(low)) {
        result.set(low, exactNameMap.get(low)!);
      } else {
        const singularMatch = this.getSingularCandidates(low).find((c) =>
          exactNameMap.has(c),
        );
        if (singularMatch) {
          result.set(low, exactNameMap.get(singularMatch)!);
        } else {
          remainingForAlias.push(low);
        }
      }
    }

    if (remainingForAlias.length > 0) {
      const aliasListSql = sql.join(
        remainingForAlias.map((a) => sql`${a}`),
        sql`, `,
      );
      const aliasRows = await db
        .select({
          id: ingredients.id,
          name: ingredients.name,
          aliases: ingredients.aliases,
        })
        .from(ingredients)
        .where(
          sql`EXISTS (SELECT 1 FROM unnest(${ingredients.aliases}) a WHERE lower(trim(a)) IN (${aliasListSql}))`,
        );

      const aliasMap = new Map<string, { id: string; name: string }>();
      for (const r of aliasRows) {
        for (const a of r.aliases || []) {
          const aLow = String(a || "").trim().toLowerCase();
          if (aLow && !aliasMap.has(aLow)) {
            aliasMap.set(aLow, { id: r.id, name: r.name });
          }
        }
      }

      for (const low of remainingForAlias) {
        if (aliasMap.has(low)) {
          result.set(low, aliasMap.get(low)!);
        }
      }
    }

    return result;
  }

  private async resolveIngredientLinks(
    links: IngredientLink[],
  ): Promise<IngredientLink[]> {
    if (!links || links.length === 0) return [];

    const idsToLookup = links
      .filter((l) => l.id && (!l.name || l.name === l.id))
      .map((l) => toPgId(l.id!));
    const namesToLookup = links
      .filter((l) => !l.id && l.name?.trim())
      .map((l) => l.name.trim().toLowerCase());

    const idToName = new Map<string, string>();
    if (idsToLookup.length > 0) {
      const rows = await db
        .select({ id: ingredients.id, name: ingredients.name })
        .from(ingredients)
        .where(inArray(ingredients.id, idsToLookup));
      for (const r of rows) {
        idToName.set(r.id, r.name);
      }
    }

    const nameToId = await this.lookupIngredientsByNamesOrAliases(namesToLookup);

    const seen = new Set<string>();
    const resolved: IngredientLink[] = [];
    for (const link of links) {
      const trimmed = (link.name || "").trim();
      let id = link.id ? toPgId(link.id) : null;
      let name = trimmed;

      if (id && idToName.has(id)) {
        name = idToName.get(id)!;
      } else if (!id && trimmed) {
        const found = nameToId.get(trimmed.toLowerCase());
        if (found) {
          id = found.id;
          name = found.name;
        }
      }

      if (!name && !id) continue;
      const key = id ? `id:${id}` : `name:${name.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        resolved.push({ id, name: name || id! });
      }
    }

    return resolved;
  }

  private async resolveDerivativeTargetIds(
    derivs: DerivativeItem[],
  ): Promise<DerivativeItem[]> {
    if (!derivs || derivs.length === 0) return [];
    const namesToLookup = derivs
      .filter((d) => !d.targetId && d.name?.trim())
      .map((d) => d.name.trim().toLowerCase());

    const nameToId = await this.lookupIngredientsByNamesOrAliases(namesToLookup);

    return derivs.map((d) => {
      if (!d.targetId && d.name?.trim()) {
        const found = nameToId.get(d.name.trim().toLowerCase());
        if (found) {
          return { ...d, targetId: found.id };
        }
      }
      return d;
    });
  }

  private async resolveIngredientRedirect(
    txOrDb: typeof db | any,
    id: string,
  ): Promise<{ targetId: string; wasMerged: boolean }> {
    let currentId = toPgId(id);
    const visited = new Set<string>([currentId]);
    let wasMerged = false;

    for (let hop = 0; hop < 5; hop++) {
      const [redirect] = await txOrDb
        .select({ targetId: ingredientRedirects.targetId })
        .from(ingredientRedirects)
        .where(eq(ingredientRedirects.sourceId, currentId))
        .limit(1);

      if (!redirect) {
        break;
      }

      wasMerged = true;
      if (visited.has(redirect.targetId)) {
        break;
      }
      visited.add(redirect.targetId);
      currentId = redirect.targetId;
    }

    return { targetId: currentId, wasMerged };
  }

  private parseExpectedVersion(raw: string | number): Date | "*" {
    if (typeof raw === "number") {
      const parsed = new Date(raw);
      if (Number.isNaN(parsed.getTime())) {
        throw new BadRequestException("Invalid expectedUpdatedAt timestamp");
      }
      return parsed;
    }

    let cleaned = raw.trim();
    if (cleaned === "*") {
      return "*";
    }
    if (cleaned.startsWith("W/")) {
      cleaned = cleaned.slice(2).trim();
    }
    if (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2) {
      cleaned = cleaned.slice(1, -1).trim();
    }

    const asNum = Number(cleaned);
    const parsed =
      !Number.isNaN(asNum) && /^\d+$/.test(cleaned)
        ? new Date(asNum)
        : new Date(cleaned);

    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(
        "Invalid If-Match or expectedUpdatedAt timestamp",
      );
    }
    return parsed;
  }

  async updateIngredient(id: string, data: any, ifMatch?: string) {
    const pgId = toPgId(id);
    const { expectedUpdatedAt, ...rest } = data;
    const rawVersion = ifMatch ?? expectedUpdatedAt;

    if (rawVersion === undefined || rawVersion === null || rawVersion === "") {
      throw new HttpException(
        "If-Match header or expectedUpdatedAt field is required",
        HttpStatus.PRECONDITION_REQUIRED,
      );
    }

    const expectedDate = this.parseExpectedVersion(rawVersion);

    const payload: Record<string, any> = { ...rest };
    if (Array.isArray(payload.partOf)) {
      payload.partOf = await this.resolveIngredientLinks(payload.partOf);
    }
    if (Array.isArray(payload.varieties)) {
      payload.varieties = await this.resolveIngredientLinks(payload.varieties);
    }
    if (Array.isArray(payload.substitutes)) {
      payload.substitutes = await this.resolveIngredientLinks(
        payload.substitutes,
      );
    }
    if (Array.isArray(payload.pairsWith)) {
      payload.pairsWith = await this.resolveIngredientLinks(payload.pairsWith);
    }
    if (Array.isArray(payload.derivatives)) {
      payload.derivatives = await this.resolveDerivativeTargetIds(
        payload.derivatives,
      );
    }

    const now = new Date();
    const whereCondition =
      expectedDate === "*"
        ? eq(ingredients.id, pgId)
        : and(
            eq(ingredients.id, pgId),
            sql`date_trunc('milliseconds', ${ingredients.updatedAt}) = date_trunc('milliseconds', ${expectedDate.toISOString()}::timestamptz)`,
          );

    try {
      const [updated] = await db
        .update(ingredients)
        .set({
          ...payload,
          lastModified: now,
          updatedAt: now,
        })
        .where(whereCondition)
        .returning();

      if (updated) {
        return updated;
      }

      const [existing] = await db
        .select({ id: ingredients.id, updatedAt: ingredients.updatedAt })
        .from(ingredients)
        .where(eq(ingredients.id, pgId))
        .limit(1);

      if (existing) {
        throw new ConflictException({
          message: "Ingredient was modified concurrently; re-fetch and retry",
          currentUpdatedAt: existing.updatedAt,
        });
      }

      const redirect = await this.resolveIngredientRedirect(db, pgId);
      if (redirect.wasMerged) {
        throw new ConflictException({
          message: `Ingredient ${pgId} was merged into ${redirect.targetId}`,
          mergedInto: redirect.targetId,
        });
      }

      return null;
    } catch (err: any) {
      if (err?.code === "23503") {
        throw new BadRequestException(
          "Referenced fdcId does not exist in usda_foods",
        );
      }
      if (err?.code === "23505") {
        throw new BadRequestException(
          "An ingredient with that name already exists",
        );
      }
      throw err;
    }
  }

  private async atomicLinkRelation(
    id: string,
    field: "varieties" | "partOf",
    input: { targetId?: string; name?: string },
  ) {
    const pgId = toPgId(id);

    return db.transaction(async (tx) => {
      const [parent] = await tx
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, pgId))
        .for("update")
        .limit(1);

      if (!parent) {
        const redirect = await this.resolveIngredientRedirect(tx, pgId);
        if (redirect.wasMerged) {
          throw new ConflictException({
            message: `Ingredient ${pgId} was merged into ${redirect.targetId}`,
            mergedInto: redirect.targetId,
          });
        }
        throw new NotFoundException(`Ingredient ${id} not found`);
      }

      let linkToAdd: IngredientLink;
      if (input.targetId) {
        const resolved = await this.resolveIngredientRedirect(tx, input.targetId);
        const [target] = await tx
          .select({ id: ingredients.id, name: ingredients.name })
          .from(ingredients)
          .where(eq(ingredients.id, resolved.targetId))
          .limit(1);

        if (!target) {
          throw new NotFoundException(
            `Target ingredient ${input.targetId} not found`,
          );
        }
        linkToAdd = { id: target.id, name: target.name };
      } else if (input.name) {
        const [resolvedLink] = await this.resolveIngredientLinks([
          { id: null, name: input.name.trim() },
        ]);
        linkToAdd = resolvedLink;
      } else {
        throw new BadRequestException("Target ID or name is required");
      }

      const currentLinks = ((parent[field] as IngredientLink[] | null) || []).slice();
      const targetNameLower = linkToAdd.name.trim().toLowerCase();
      const alreadyExists = currentLinks.some(
        (item) =>
          (linkToAdd.id && item.id === linkToAdd.id) ||
          item.name.trim().toLowerCase() === targetNameLower,
      );

      if (alreadyExists) {
        return { added: false, ingredient: parent };
      }

      const nextLinks = [...currentLinks, linkToAdd];
      const now = new Date();
      const [updated] = await tx
        .update(ingredients)
        .set({
          [field]: nextLinks,
          lastModified: now,
          updatedAt: now,
        })
        .where(eq(ingredients.id, pgId))
        .returning();

      return { added: true, ingredient: updated };
    });
  }

  private async atomicUnlinkRelation(
    id: string,
    field: "varieties" | "partOf",
    targetId: string,
  ) {
    const pgId = toPgId(id);
    const targetPgId = toPgId(targetId);

    return db.transaction(async (tx) => {
      const [parent] = await tx
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, pgId))
        .for("update")
        .limit(1);

      if (!parent) {
        const redirect = await this.resolveIngredientRedirect(tx, pgId);
        if (redirect.wasMerged) {
          throw new ConflictException({
            message: `Ingredient ${pgId} was merged into ${redirect.targetId}`,
            mergedInto: redirect.targetId,
          });
        }
        throw new NotFoundException(`Ingredient ${id} not found`);
      }

      const resolvedTarget = await this.resolveIngredientRedirect(tx, targetPgId);
      const idsToRemove = new Set([targetPgId, resolvedTarget.targetId]);

      const currentLinks = (parent[field] as IngredientLink[] | null) || [];
      const nextLinks = currentLinks.filter(
        (item) => !item.id || !idsToRemove.has(item.id),
      );

      if (nextLinks.length === currentLinks.length) {
        return { removed: false, ingredient: parent };
      }

      const now = new Date();
      const [updated] = await tx
        .update(ingredients)
        .set({
          [field]: nextLinks,
          lastModified: now,
          updatedAt: now,
        })
        .where(eq(ingredients.id, pgId))
        .returning();

      return { removed: true, ingredient: updated };
    });
  }

  async linkVariety(
    id: string,
    input: { varietyId?: string; id?: string; name?: string },
  ) {
    return this.atomicLinkRelation(id, "varieties", {
      targetId: input.varietyId ?? input.id,
      name: input.name,
    });
  }

  async unlinkVariety(id: string, varietyId: string) {
    return this.atomicUnlinkRelation(id, "varieties", varietyId);
  }

  async linkPartOf(
    id: string,
    input: { parentId?: string; id?: string; name?: string },
  ) {
    return this.atomicLinkRelation(id, "partOf", {
      targetId: input.parentId ?? input.id,
      name: input.name,
    });
  }

  async unlinkPartOf(id: string, parentId: string) {
    return this.atomicUnlinkRelation(id, "partOf", parentId);
  }

  async claimIngredients(options: {
    limit?: number;
    claimMinutes?: number;
    reviewStatus?: string;
    provenance?: string;
  }) {
    const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
    const claimMinutes = Math.min(Math.max(options.claimMinutes ?? 10, 1), 120);

    const filterConditions: SQL[] = [
      sql`(${ingredients.claimedUntil} IS NULL OR ${ingredients.claimedUntil} < NOW())`,
    ];

    if (options.reviewStatus === "unreviewed") {
      filterConditions.push(isNull(ingredients.reviewStatus));
    } else if (options.reviewStatus) {
      filterConditions.push(eq(ingredients.reviewStatus, options.reviewStatus));
    }
    if (options.provenance) {
      filterConditions.push(eq(ingredients.provenance, options.provenance));
    }

    const whereClause = and(...filterConditions);

    const rows = await db.transaction(async (tx) => {
      const candidates = await tx
        .select({ id: ingredients.id })
        .from(ingredients)
        .where(whereClause)
        .orderBy(asc(ingredients.updatedAt))
        .for("update", { skipLocked: true })
        .limit(limit);

      if (candidates.length === 0) {
        return [];
      }

      const ids = candidates.map((c) => c.id);
      const claimExpiry = new Date(Date.now() + claimMinutes * 60 * 1000);

      return tx
        .update(ingredients)
        .set({ claimedUntil: claimExpiry })
        .where(inArray(ingredients.id, ids))
        .returning(ingredientColumns);
    });

    return {
      ingredients: rows,
      count: rows.length,
      claimMinutes,
    };
  }

  async mergeIngredients(
    sourceId: string,
    targetId: string,
    addSourceNameAsAlias = true,
  ) {
    const sourcePgId = toPgId(sourceId);
    const targetPgId = toPgId(targetId);

    if (sourcePgId === targetPgId) {
      throw new BadRequestException("sourceId and targetId must be different");
    }

    return db.transaction(async (tx) => {
      // Lock both rows in deterministic UUID order to prevent deadlocks
      const lockedRows = await tx
        .select()
        .from(ingredients)
        .where(inArray(ingredients.id, [sourcePgId, targetPgId]))
        .orderBy(asc(ingredients.id))
        .for("update");

      const source = lockedRows.find((r) => r.id === sourcePgId);
      const target = lockedRows.find((r) => r.id === targetPgId);

      if (!source) {
        const redirect = await this.resolveIngredientRedirect(tx, sourcePgId);
        if (redirect.wasMerged) {
          throw new ConflictException({
            message: `Source ingredient ${sourceId} was already merged into ${redirect.targetId}`,
            mergedInto: redirect.targetId,
          });
        }
        throw new NotFoundException(`Source ingredient ${sourceId} not found`);
      }

      if (!target) {
        const redirect = await this.resolveIngredientRedirect(tx, targetPgId);
        if (redirect.wasMerged) {
          throw new ConflictException({
            message: `Target ingredient ${targetId} was merged into ${redirect.targetId}`,
            mergedInto: redirect.targetId,
          });
        }
        throw new NotFoundException(`Target ingredient ${targetId} not found`);
      }

      const targetNameLower = target.name.trim().toLowerCase();
      const extraAliases = addSourceNameAsAlias ? [source.name] : [];

      const mergedAliases = this.mergeStringArrays(
        target.aliases,
        source.aliases,
        extraAliases,
        targetNameLower,
      );
      const excludeIds = new Set<string>([sourcePgId, targetPgId]);
      const mergedPartOf = this.mergeLinkArrays(
        target.partOf,
        source.partOf,
        excludeIds,
        targetNameLower,
      );
      const mergedVarieties = this.mergeLinkArrays(
        target.varieties,
        source.varieties,
        excludeIds,
        targetNameLower,
      );
      const mergedUsedIn = this.mergeStringArrays(target.usedIn, source.usedIn);
      const mergedSubstitutes = this.mergeLinkArrays(
        target.substitutes,
        source.substitutes,
        excludeIds,
        targetNameLower,
      );
      const mergedPairsWith = this.mergeLinkArrays(
        target.pairsWith,
        source.pairsWith,
        excludeIds,
        targetNameLower,
      );
      const mergedFlavorProfile = this.mergeStringArrays(
        target.flavorProfile,
        source.flavorProfile,
      );
      const mergedDietaryFlags = this.mergeStringArrays(
        target.dietaryFlags,
        source.dietaryFlags,
      );
      const mergedCountry = this.mergeStringArrays(
        target.country,
        source.country,
      );
      const mergedCuisine = this.mergeStringArrays(
        target.cuisine,
        source.cuisine,
      );
      const mergedRegion = this.mergeStringArrays(target.region, source.region);

      // Merge derivatives by lowercase name
      const derivSeen = new Set<string>();
      const mergedDerivatives = [
        ...(target.derivatives || []),
        ...(source.derivatives || []),
      ].filter((d) => {
        const key = d?.name?.trim().toLowerCase();
        if (!key || derivSeen.has(key)) return false;
        derivSeen.add(key);
        return true;
      });

      const mergedImage =
        target.image && target.image.missing === false
          ? target.image
          : source.image && source.image.missing === false
            ? source.image
            : target.image || source.image;

      const [updatedTarget] = await tx
        .update(ingredients)
        .set({
          aliases: mergedAliases,
          partOf: mergedPartOf,
          varieties: mergedVarieties,
          usedIn: mergedUsedIn,
          substitutes: mergedSubstitutes,
          pairsWith: mergedPairsWith,
          flavorProfile: mergedFlavorProfile,
          dietaryFlags: mergedDietaryFlags,
          country: mergedCountry,
          cuisine: mergedCuisine,
          region: mergedRegion,
          derivatives: mergedDerivatives,
          comment: target.comment || source.comment,
          pronunciation: target.pronunciation || source.pronunciation,
          density: target.density ?? source.density,
          fdcId: target.fdcId ?? source.fdcId,
          image: mergedImage,
          updatedAt: new Date(),
        })
        .where(eq(ingredients.id, targetPgId))
        .returning();

      // Reassign any product mappings referencing sourcePgId -> targetPgId
      const affectedMappings = await tx
        .select({
          id: mappings.id,
          matchedIngredients: mappings.matchedIngredients,
        })
        .from(mappings)
        .where(sql`${sourcePgId} = ANY(${mappings.matchedIngredients})`);

      let mappingsUpdated = 0;
      for (const m of affectedMappings) {
        const nextIds = Array.from(
          new Set(
            (m.matchedIngredients || []).map((uid) =>
              uid === sourcePgId ? targetPgId : uid,
            ),
          ),
        );
        await tx
          .update(mappings)
          .set({
            matchedIngredients: nextIds,
            updatedAt: new Date(),
          })
          .where(eq(mappings.id, m.id));
        mappingsUpdated++;
      }

      // Reassign any existing redirects that pointed to sourcePgId -> targetPgId
      await tx
        .update(ingredientRedirects)
        .set({ targetId: targetPgId, mergedAt: new Date() })
        .where(eq(ingredientRedirects.targetId, sourcePgId));

      // Record redirect for sourcePgId -> targetPgId before deleting source
      await tx
        .insert(ingredientRedirects)
        .values({
          sourceId: sourcePgId,
          targetId: targetPgId,
          sourceName: source.name,
        })
        .onConflictDoUpdate({
          target: ingredientRedirects.sourceId,
          set: {
            targetId: targetPgId,
            sourceName: source.name,
            mergedAt: new Date(),
          },
        });

      await tx.delete(ingredients).where(eq(ingredients.id, sourcePgId));

      await tx.insert(auditLogs).values({
        type: "INGREDIENT_MERGE",
        tag: "gap_filler",
        status: "completed",
        initiatedBy: "admin_api",
        message: `Merged "${source.name}" (${sourcePgId}) into "${target.name}" (${targetPgId})`,
        metadata: {
          sourceId: sourcePgId,
          sourceName: source.name,
          targetId: targetPgId,
          targetName: target.name,
          mappingsUpdated,
        },
        endTime: new Date(),
      });

      return {
        mergedInto: updatedTarget,
        deletedSourceId: sourcePgId,
        deletedSourceName: source.name,
        mappingsUpdated,
      };
    });
  }

  async deleteIngredient(id: string) {
    const pgId = toPgId(id);
    const [deleted] = await db
      .delete(ingredients)
      .where(eq(ingredients.id, pgId))
      .returning();

    return deleted || null;
  }

  async getBestIngredientMatch(query: string) {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      return { match: null, confidence: 0 };
    }

    const exact = await db
      .select({ name: ingredients.name })
      .from(ingredients)
      .where(sql`LOWER(${ingredients.name}) = LOWER(${cleanQuery})`)
      .limit(1);

    if (exact.length > 0) {
      return { match: exact[0].name, confidence: 1 };
    }

    const aliasExact = await db
      .select({ name: ingredients.name })
      .from(ingredients)
      .where(
        sql`EXISTS (SELECT 1 FROM unnest(${ingredients.aliases}) a WHERE LOWER(split_part(a, ':', 1)) = LOWER(${cleanQuery}))`,
      )
      .limit(1);

    if (aliasExact.length > 0) {
      return { match: aliasExact[0].name, confidence: 0.95 };
    }

    const fallback = await this.searchIngredients(cleanQuery, { limit: 1 });
    if (fallback.results.length > 0) {
      return { match: fallback.results[0].name, confidence: 0.8 };
    }

    return { match: null, confidence: 0 };
  }

  async enhanceIngredients(ids: string[]): Promise<Record<string, any>> {
    if (!ids.length) return {};

    const pgIds = ids.map((id) => toPgId(id));
    const fetched = await db
      .select()
      .from(ingredients)
      .where(inArray(ingredients.id, pgIds));

    if (!fetched.length) return {};

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.warn("GEMINI_API_KEY not configured for enhancement");
      return {};
    }

    const ai = new GoogleGenAI({ apiKey });
    const enrichedMap: Record<string, any> = {};

    let logId: string | null = null;
    try {
      const [log] = await db
        .insert(auditLogs)
        .values({
          type: "AI_ENRICHMENT",
          tag: "GEMINI_FLASH",
          initiatedBy: "user",
          status: "pending",
          metadata: { ingredientIds: ids, count: ids.length, step: "starting" },
        })
        .returning({ id: auditLogs.id });
      logId = log?.id ?? null;
    } catch {
      // Audit log non-critical
    }

    try {
      for (const ing of fetched) {
        const prompt = `Provide detailed enrichment for the ingredient: "${ing.name}".
Return JSON with:
- id: "${ing.id}"
- name: "${ing.name}"
- aliases: array of alternative names
- country, cuisine, region, flavorProfile, dietaryFlags as arrays of strings
- comment: a string description of what the ingredient is, how it's used in cooking, where it's from, how it can be stored
- pronunciation: standard format for pronunciation
- derivatives: array of derivative items produced from this ingredient, where each object has:
  * name: name of derivative (e.g. "pumpkin puree")
  * process: culinary transformation method (e.g. "steamed, peeled, and pureed")
  * yieldRatio: numeric ratio (0 to 1) of derivative mass to raw base mass (e.g. 0.70)
  * lossRatio: numeric ratio (0 to 1) of waste/moisture lost (e.g. 0.30)
Use valid JSON only.`;

        const response = await ai.models.generateContent({
          model: process.env.GEMINI_MODEL || "gemini-flash-latest",
          contents: prompt,
          config: {
            responseMimeType: "application/json",
          },
        });

        if (response.text) {
          const enriched = JSON.parse(response.text);
          enrichedMap[ing.id] = enriched;

          let updatedDerivatives = Array.isArray(ing.derivatives)
            ? [...(ing.derivatives as any[])]
            : [];
          if (
            Array.isArray(enriched.derivatives) &&
            enriched.derivatives.length > 0
          ) {
            const mapByName = new Map<string, any>();
            for (const d of updatedDerivatives) {
              const dName = (
                typeof d === "string" ? d : d?.name || ""
              )
                .toLowerCase()
                .trim();
              if (dName)
                mapByName.set(dName, typeof d === "string" ? { name: d } : d);
            }
            for (const d of enriched.derivatives) {
              const rawName = (
                typeof d === "string" ? d : d?.name || ""
              ).trim();
              if (!rawName) continue;
              const key = rawName.toLowerCase();
              const existing = mapByName.get(key);
              const structured = typeof d === "string" ? { name: rawName } : d;
              mapByName.set(key, {
                name: rawName,
                targetId: structured.targetId ?? existing?.targetId ?? null,
                process: structured.process ?? existing?.process ?? null,
                yieldRatio:
                  typeof structured.yieldRatio === "number"
                    ? structured.yieldRatio
                    : existing?.yieldRatio ?? null,
                lossRatio:
                  typeof structured.lossRatio === "number"
                    ? structured.lossRatio
                    : existing?.lossRatio ?? null,
              });
            }
            updatedDerivatives = Array.from(mapByName.values());
          }

          const enrichedSubs = (enriched.substitutes || []).map((s: any) =>
            typeof s === "string"
              ? { id: null, name: s.trim() }
              : { id: s?.id ?? null, name: String(s?.name || "").trim() },
          );
          const mergedSubs = await this.resolveIngredientLinks(
            this.mergeLinkArrays(ing.substitutes || [], enrichedSubs),
          );

          const updateData: any = {
            aliases: mergeArrays(ing.aliases || [], enriched.aliases || []),
            country: mergeArrays(ing.country || [], enriched.country || []),
            cuisine: mergeArrays(ing.cuisine || [], enriched.cuisine || []),
            region: mergeArrays(ing.region || [], enriched.region || []),
            flavorProfile: mergeArrays(
              ing.flavorProfile || [],
              enriched.flavorProfile || [],
            ),
            dietaryFlags: mergeArrays(
              ing.dietaryFlags || [],
              enriched.dietaryFlags || [],
            ),
            substitutes: mergedSubs,
            derivatives: updatedDerivatives,
            comment: enriched.comment || ing.comment || null,
            pronunciation: enriched.pronunciation || ing.pronunciation || null,
            lastModified: new Date(),
            updatedAt: new Date(),
          };

          if (enriched.photo) {
            updateData.image = {
              url: enriched.photo,
              source: "Gemini",
              missing: false,
            };
          }

          await db
            .update(ingredients)
            .set(updateData)
            .where(eq(ingredients.id, ing.id));
        }
      }

      if (logId) {
        await db
          .update(auditLogs)
          .set({
            status: "completed",
            message: `Successfully enriched ${ids.length} ingredient(s).`,
            metadata: {
              ingredientIds: ids,
              count: ids.length,
              step: "completed",
            },
            endTime: new Date(),
          })
          .where(eq(auditLogs.id, logId));
      }

      return enrichedMap;
    } catch (err: any) {
      if (logId) {
        await db
          .update(auditLogs)
          .set({
            status: "failed",
            error: err.message || String(err),
            metadata: { ingredientIds: ids, count: ids.length, step: "failed" },
            endTime: new Date(),
          })
          .where(eq(auditLogs.id, logId));
      }
      throw err;
    }
  }

  async enhanceIngredientImage(id: string): Promise<any | null> {
    const pgId = toPgId(id);
    const [ingredient] = await db
      .select({ id: ingredients.id, name: ingredients.name })
      .from(ingredients)
      .where(eq(ingredients.id, pgId))
      .limit(1);

    if (!ingredient) {
      throw new NotFoundException(`Ingredient with ID ${id} not found`);
    }

    let logId: string | null = null;
    try {
      const [log] = await db
        .insert(auditLogs)
        .values({
          type: "SYSTEM_FETCH",
          tag: "IMAGE_WATERFALL_CULINARY_SCORED",
          initiatedBy: "admin",
          status: "pending",
          metadata: { ingredientId: pgId, ingredientName: ingredient.name },
        })
        .returning({ id: auditLogs.id });
      logId = log?.id ?? null;
    } catch {
      // Audit log non-critical
    }

    try {
      const imageResult =
        await this.imageWaterfallService.fetchBestCulinaryImage(
          ingredient.name,
        );

      if (!imageResult) {
        if (logId) {
          await db
            .update(auditLogs)
            .set({
              status: "completed",
              message: `Culinary scoring waterfall exhausted. No photo found for "${ingredient.name}".`,
              metadata: {
                ingredientId: pgId,
                ingredientName: ingredient.name,
                status: "no_results",
              },
              endTime: new Date(),
            })
            .where(eq(auditLogs.id, logId));
        }
        return null;
      }

      const [updated] = await db
        .update(ingredients)
        .set({
          image: {
            url: imageResult.url,
            author: imageResult.author,
            source: imageResult.source,
            missing: false,
          },
          updatedAt: new Date(),
        })
        .where(eq(ingredients.id, pgId))
        .returning();

      if (logId) {
        await db
          .update(auditLogs)
          .set({
            status: "completed",
            message: `Mapped high-score culinary image via ${imageResult.source}`,
            metadata: {
              ingredientId: pgId,
              ingredientName: ingredient.name,
              sourceUsed: imageResult.source,
              imageUrl: imageResult.url,
            },
            endTime: new Date(),
          })
          .where(eq(auditLogs.id, logId));
      }

      return updated;
    } catch (err: any) {
      if (logId) {
        await db
          .update(auditLogs)
          .set({
            status: "failed",
            error: err.message || String(err),
            endTime: new Date(),
          })
          .where(eq(auditLogs.id, logId));
      }
      throw err;
    }
  }

  /**
   * Lightweight list of ingredients for SEO sitemap generation and featured staples.
   * Ordered by mapped Sri Lankan retail product count descending.
   */
  async getSitemapEntries(options: {
    pricedOnly?: boolean;
    limit?: number;
  } = {}): Promise<
    Array<{
      id: string;
      name: string;
      updatedAt: string;
      productCount: number;
      imageUrl: string | null;
    }>
  > {
    const pricedOnly = options.pricedOnly !== false;
    const limit =
      typeof options.limit === "number" && Number.isFinite(options.limit)
        ? Math.min(Math.max(Math.floor(options.limit), 1), 25000)
        : 25000;

    const result = await db.execute(sql`
      WITH counts AS (
        SELECT
          unnest(m.matched_ingredients) AS ingredient_id,
          COUNT(DISTINCT m.product_id)::int AS product_count
        FROM foodrepo.mappings m
        WHERE m.matched_ingredients IS NOT NULL
        GROUP BY 1
      )
      SELECT
        i.id::text AS id,
        i.name AS name,
        COALESCE(i.updated_at, i.last_modified, i.created_at) AS updated_at,
        COALESCE(c.product_count, 0)::int AS product_count,
        i.image->>'url' AS image_url
      FROM foodrepo.ingredients i
      LEFT JOIN counts c ON c.ingredient_id = i.id
      WHERE (${pricedOnly ? sql`COALESCE(c.product_count, 0) > 0` : sql`TRUE`})
      ORDER BY COALESCE(c.product_count, 0) DESC, i.updated_at DESC
      LIMIT ${limit}
    `);

    const rows = Array.isArray(result)
      ? result
      : ((result as { rows?: unknown[] }).rows ?? []);

    return (rows as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      updatedAt:
        row.updated_at instanceof Date
          ? row.updated_at.toISOString()
          : new Date(String(row.updated_at || Date.now())).toISOString(),
      productCount: Number(row.product_count || 0),
      imageUrl: row.image_url ? String(row.image_url) : null,
    }));
  }

  /**
   * Resolves either a UUID or a URL slug (e.g. "green-chili") to a canonical ingredient UUID.
   */
  async resolveIngredientIdentifier(idOrSlug: string): Promise<string | null> {
    const trimmed = (idOrSlug || "").trim();
    if (!trimmed) return null;

    if (
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        trimmed,
      )
    ) {
      return trimmed;
    }

    const normalizedSlug = trimmed
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

    if (!normalizedSlug) return null;

    const result = await db.execute(sql`
      SELECT id::text AS id
      FROM foodrepo.ingredients
      WHERE trim(both '-' from regexp_replace(lower(trim(name)), '[^a-z0-9]+', '-', 'g')) = ${normalizedSlug}
      LIMIT 1
    `);

    const rows = Array.isArray(result)
      ? result
      : ((result as { rows?: unknown[] }).rows ?? []);

    if (rows.length > 0) {
      return String((rows[0] as Record<string, unknown>).id);
    }

    return null;
  }

  /**
   * Live Sri Lankan household staples price table ("Sri Lanka Grocery Prices Today").
   * Restricts strictly to homogeneous, comparable produce & pantry staples and normalizes
   * weight/volume SKUs to Rs./kg or Rs./L so pack sizes are compared apples-to-apples.
   */
  async getPricesToday(limit = 30): Promise<{
    updatedAt: string;
    items: Array<{
      id: string;
      name: string;
      slug: string;
      imageUrl: string | null;
      productCount: number;
      storeCount: number;
      priceUnit: string;
      cheapestPrice: number;
      cheapestStore: string;
      cheapestProduct: string;
      cheapestUnit: string | null;
      cheapestQuantity: number | null;
      highestPrice: number;
      highestStore: string;
      spreadPct: number;
      change7dPct: number | null;
      change30dPct: number | null;
      stores: Array<{
        store: string;
        minPrice: number;
        productName: string;
        unit: string | null;
        quantity: number | null;
      }>;
    }>;
  }> {
    const safeLimit = Math.min(Math.max(Math.floor(limit), 5), 40);
    // Homogeneous staples only (excludes broad umbrella categories like "tea", "fish", "chicken", "bread", "rice")
    const stapleNames = [
      "lime",
      "green chili",
      "coconut",
      "onion",
      "red onion",
      "garlic",
      "ginger",
      "potato",
      "tomato",
      "carrot",
      "cabbage",
      "beans",
      "green bean",
      "pumpkin",
      "eggplant",
      "brinjal",
      "beetroot",
      "cucumber",
      "bitter gourd",
      "red lentil",
      "lentil",
      "egg",
      "milk powder",
      "butter",
      "sugar",
      "salt",
      "wheat flour",
      "coconut oil",
      "chili powder",
      "turmeric",
      "banana",
      "papaya",
    ];

    const result = await db.execute(sql`
      WITH staple_ingredients AS MATERIALIZED (
        SELECT
          i.id,
          i.name,
          trim(both '-' from regexp_replace(lower(trim(i.name)), '[^a-z0-9]+', '-', 'g')) AS slug,
          i.image->>'url' AS image_url,
          COALESCE(
            CASE
              WHEN EXISTS (SELECT 1 FROM foodrepo.mappings md WHERE md.matched_ingredients @> ARRAY[i.id])
                THEN i.id
              ELSE NULL
            END,
            i.default_variety_id,
            i.id
          ) AS effective_ingredient_id
        FROM foodrepo.ingredients i
        WHERE lower(trim(i.name)) = ANY(ARRAY[${sql.join(
          stapleNames.map((n) => sql`${n}`),
          sql`, `,
        )}])
      ),
      mapped_products AS (
        SELECT
          si.id AS ingredient_id,
          si.name AS ingredient_name,
          si.slug,
          si.image_url,
          p.id AS product_id,
          p.name AS product_name,
          p.price AS raw_price,
          p.unit,
          p.quantity,
          ps.name AS store_name,
          CASE
            WHEN lower(coalesce(p.unit, '')) IN ('kg', 'kilogram', 'kgs') AND coalesce(p.quantity, 0) >= 0.2
              THEN p.price / p.quantity
            WHEN lower(coalesce(p.unit, '')) IN ('g', 'gm', 'gms', 'gram', 'grams') AND coalesce(p.quantity, 0) >= 100
              THEN (p.price / p.quantity) * 1000.0
            WHEN lower(coalesce(p.unit, '')) IN ('l', 'ltr', 'liter', 'litre', 'litres') AND coalesce(p.quantity, 0) >= 0.2
              THEN p.price / p.quantity
            WHEN lower(coalesce(p.unit, '')) IN ('ml', 'milliliter', 'millilitre') AND coalesce(p.quantity, 0) >= 100
              THEN (p.price / p.quantity) * 1000.0
            WHEN lower(coalesce(p.unit, '')) IN ('unit', 'each', 'pcs', 'pc', 'pack', 'ea') AND coalesce(p.quantity, 1) >= 1
              THEN p.price / greatest(coalesce(p.quantity, 1), 1)
            ELSE NULL
          END AS norm_price,
          CASE
            WHEN lower(coalesce(p.unit, '')) IN ('kg', 'kilogram', 'kgs', 'g', 'gm', 'gms', 'gram', 'grams') THEN 'kg'
            WHEN lower(coalesce(p.unit, '')) IN ('l', 'ltr', 'liter', 'litre', 'litres', 'ml', 'milliliter', 'millilitre') THEN 'L'
            WHEN lower(coalesce(p.unit, '')) IN ('unit', 'each', 'pcs', 'pc', 'pack', 'ea') THEN 'unit'
            ELSE NULL
          END AS norm_unit
        FROM staple_ingredients si
        JOIN foodrepo.mappings m ON m.matched_ingredients @> ARRAY[si.effective_ingredient_id]
        JOIN foodrepo.products p ON p.id = m.product_id
        JOIN foodrepo.price_sources ps ON ps.id = p.source_id
        WHERE p.price IS NOT NULL AND p.price > 0
      ),
      valid_products AS (
        SELECT * FROM mapped_products
        WHERE norm_price IS NOT NULL AND norm_price > 20 AND norm_unit IS NOT NULL
      ),
      dominant_unit AS (
        SELECT DISTINCT ON (ingredient_id)
          ingredient_id,
          norm_unit
        FROM (
          SELECT ingredient_id, norm_unit, COUNT(*)::int AS cnt
          FROM valid_products
          GROUP BY ingredient_id, norm_unit
        ) u
        ORDER BY ingredient_id, cnt DESC
      ),
      aligned_products AS MATERIALIZED (
        SELECT vp.*
        FROM valid_products vp
        JOIN dominant_unit du ON du.ingredient_id = vp.ingredient_id AND du.norm_unit = vp.norm_unit
      ),
      hist_7d AS (
        SELECT DISTINCT ON (ph.product_id)
          ph.product_id,
          ph.price AS raw_price_7d
        FROM foodrepo.price_histories ph
        WHERE ph.product_id IN (SELECT product_id FROM aligned_products)
          AND ph.timestamp <= NOW() - INTERVAL '7 days'
          AND ph.timestamp >= NOW() - INTERVAL '21 days'
          AND ph.price > 0
        ORDER BY ph.product_id, ph.timestamp DESC
      ),
      hist_30d AS (
        SELECT DISTINCT ON (ph.product_id)
          ph.product_id,
          ph.price AS raw_price_30d
        FROM foodrepo.price_histories ph
        WHERE ph.product_id IN (SELECT product_id FROM aligned_products)
          AND ph.timestamp <= NOW() - INTERVAL '30 days'
          AND ph.timestamp >= NOW() - INTERVAL '60 days'
          AND ph.price > 0
        ORDER BY ph.product_id, ph.timestamp DESC
      ),
      store_best AS (
        SELECT DISTINCT ON (ap.ingredient_id, ap.store_name)
          ap.ingredient_id,
          ap.ingredient_name,
          ap.slug,
          ap.image_url,
          ap.norm_unit,
          ap.store_name,
          ap.product_id,
          ap.product_name,
          ap.norm_price,
          ap.raw_price,
          ap.unit,
          ap.quantity,
          h7.raw_price_7d,
          h30.raw_price_30d
        FROM aligned_products ap
        LEFT JOIN hist_7d h7 ON h7.product_id = ap.product_id
        LEFT JOIN hist_30d h30 ON h30.product_id = ap.product_id
        ORDER BY ap.ingredient_id, ap.store_name, ap.norm_price ASC
      ),
      ingredient_totals AS (
        SELECT
          ingredient_id,
          COUNT(DISTINCT product_id)::int AS product_count,
          COUNT(DISTINCT store_name)::int AS store_count
        FROM aligned_products
        GROUP BY ingredient_id
      )
      SELECT
        sb.ingredient_id::text AS id,
        sb.ingredient_name AS name,
        sb.slug,
        sb.image_url,
        sb.norm_unit AS price_unit,
        it.product_count,
        it.store_count,
        sb.store_name,
        sb.product_name,
        sb.norm_price AS price,
        sb.raw_price,
        sb.unit,
        sb.quantity,
        sb.raw_price_7d,
        sb.raw_price_30d
      FROM store_best sb
      JOIN ingredient_totals it ON it.ingredient_id = sb.ingredient_id
      WHERE it.store_count >= 2
      ORDER BY it.store_count DESC, it.product_count DESC, sb.norm_price ASC
    `);

    const rows = (
      Array.isArray(result)
        ? result
        : ((result as { rows?: unknown[] }).rows ?? [])
    ) as Array<Record<string, unknown>>;

    const grouped = new Map<
      string,
      {
        id: string;
        name: string;
        slug: string;
        imageUrl: string | null;
        priceUnit: string;
        productCount: number;
        storeCount: number;
        stores: Array<{
          store: string;
          minPrice: number;
          rawPrice: number;
          productName: string;
          unit: string | null;
          quantity: number | null;
          rawPrice7d: number | null;
          rawPrice30d: number | null;
        }>;
      }
    >();

    for (const row of rows) {
      const id = String(row.id);
      if (!grouped.has(id)) {
        grouped.set(id, {
          id,
          name: String(row.name),
          slug: String(row.slug),
          imageUrl: row.image_url ? String(row.image_url) : null,
          priceUnit: String(row.price_unit || "kg"),
          productCount: Number(row.product_count || 0),
          storeCount: Number(row.store_count || 0),
          stores: [],
        });
      }
      grouped.get(id)!.stores.push({
        store: String(row.store_name),
        minPrice: Math.round(Number(row.price)),
        rawPrice: Number(row.raw_price),
        productName: String(row.product_name),
        unit: row.unit ? String(row.unit) : null,
        quantity: row.quantity != null ? Number(row.quantity) : null,
        rawPrice7d: row.raw_price_7d != null ? Number(row.raw_price_7d) : null,
        rawPrice30d:
          row.raw_price_30d != null ? Number(row.raw_price_30d) : null,
      });
    }

    const items = Array.from(grouped.values())
      .sort(
        (a, b) =>
          b.storeCount - a.storeCount || b.productCount - a.productCount,
      )
      .slice(0, safeLimit)
      .map((entry) => {
        const sortedStores = [...entry.stores].sort(
          (a, b) => a.minPrice - b.minPrice,
        );
        const cheapest = sortedStores[0];
        const highest = sortedStores[sortedStores.length - 1];
        const spreadPct =
          cheapest.minPrice > 0
            ? Math.round(
                ((highest.minPrice - cheapest.minPrice) / cheapest.minPrice) *
                  1000,
              ) / 10
            : 0;

        const change7dPct =
          cheapest.rawPrice7d && cheapest.rawPrice7d > 0
            ? Math.round(
                ((cheapest.rawPrice - cheapest.rawPrice7d) /
                  cheapest.rawPrice7d) *
                  1000,
              ) / 10
            : null;

        const change30dPct =
          cheapest.rawPrice30d && cheapest.rawPrice30d > 0
            ? Math.round(
                ((cheapest.rawPrice - cheapest.rawPrice30d) /
                  cheapest.rawPrice30d) *
                  1000,
              ) / 10
            : null;

        return {
          id: entry.id,
          name: entry.name,
          slug: entry.slug,
          imageUrl: entry.imageUrl,
          priceUnit: entry.priceUnit,
          productCount: entry.productCount,
          storeCount: entry.storeCount,
          cheapestPrice: cheapest.minPrice,
          cheapestStore: cheapest.store,
          cheapestProduct: cheapest.productName,
          cheapestUnit: cheapest.unit,
          cheapestQuantity: cheapest.quantity,
          highestPrice: highest.minPrice,
          highestStore: highest.store,
          spreadPct,
          change7dPct,
          change30dPct,
          stores: sortedStores.map((s) => ({
            store: s.store,
            minPrice: s.minPrice,
            productName: s.productName,
            unit: s.unit,
            quantity: s.quantity,
          })),
        };
      });

    return {
      updatedAt: new Date().toISOString(),
      items,
    };
  }

  /**
   * Biggest weekly price drops, price spikes, and cross-supermarket price spreads.
   */
  async getPriceMovers(limit = 15): Promise<{
    updatedAt: string;
    drops: Array<{
      productId: string;
      productName: string;
      store: string;
      imageUrl: string | null;
      ingredientImageUrl: string | null;
      ingredientId: string | null;
      ingredientName: string | null;
      ingredientSlug: string | null;
      currentPrice: number;
      previousPrice: number;
      pctChange: number;
      unit: string | null;
      quantity: number | null;
    }>;
    spikes: Array<{
      productId: string;
      productName: string;
      store: string;
      imageUrl: string | null;
      ingredientImageUrl: string | null;
      ingredientId: string | null;
      ingredientName: string | null;
      ingredientSlug: string | null;
      currentPrice: number;
      previousPrice: number;
      pctChange: number;
      unit: string | null;
      quantity: number | null;
    }>;
    spreads: Array<{
      ingredientId: string;
      ingredientName: string;
      ingredientSlug: string;
      imageUrl: string | null;
      storeCount: number;
      cheapestStore: string;
      cheapestPrice: number;
      cheapestProduct: string;
      highestStore: string;
      highestPrice: number;
      highestProduct: string;
      spreadPct: number;
    }>;
  }> {
    const safeLimit = Math.min(Math.max(Math.floor(limit), 5), 30);

    // Defensive non-food product guard (in addition to requiring an active ingredient mapping)
    const nonFoodPattern =
      "(shampoo|conditioner|face\\s*pack|foot\\s*soak|body\\s*wash|hand\\s*wash|face\\s*wash|lotion|moisturiz|sunscreen|deodorant|perfume|cologne|toothpaste|toothbrush|mouthwash|incense|garbage\\s*bag|trash\\s*bag|pencil|marker|drawing\\s*book|exercise\\s*book|notebook|stationery|detergent|bleach|dishwash|fabric\\s*softener|laundry|soap\\b|diaper|pampers|sanitary|sanitizer|cat\\s*food|dog\\s*food|pet\\s*food|meow|kitbiz|whiskas|pedigree|toilet\\s*paper|facial\\s*tissue|mosquito|repellent|air\\s*freshener|scourer|broom|battery|batteries)";

    const moversResult = await db.execute(sql`
      WITH prev_prices AS (
        SELECT DISTINCT ON (ph.product_id)
          ph.product_id,
          ph.price AS prev_price,
          ph.quantity AS prev_qty,
          ph.unit AS prev_unit
        FROM foodrepo.price_histories ph
        WHERE ph.timestamp <= NOW() - INTERVAL '6 days'
          AND ph.timestamp >= NOW() - INTERVAL '30 days'
          AND ph.price > 0
        ORDER BY ph.product_id, ph.timestamp DESC
      ),
      product_ing AS (
        SELECT DISTINCT ON (m.product_id)
          m.product_id,
          i.id AS ingredient_id,
          i.name AS ingredient_name,
          trim(both '-' from regexp_replace(lower(trim(i.name)), '[^a-z0-9]+', '-', 'g')) AS ingredient_slug,
          i.image->>'url' AS ingredient_image_url
        FROM foodrepo.mappings m
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE m.matched_ingredients IS NOT NULL AND array_length(m.matched_ingredients, 1) > 0
      ),
      compared AS (
        SELECT
          p.id::text AS product_id,
          p.name AS product_name,
          p.url AS product_image_url,
          ps.name AS store,
          pi.ingredient_id::text AS ingredient_id,
          pi.ingredient_name,
          pi.ingredient_slug,
          pi.ingredient_image_url,
          p.price AS current_price,
          CASE
            WHEN pp.prev_qty IS NOT NULL AND pp.prev_qty > 0
              AND p.quantity IS NOT NULL AND p.quantity > 0
              AND pp.prev_unit IS NOT NULL AND p.unit IS NOT NULL
              AND lower(trim(pp.prev_unit)) = lower(trim(p.unit))
              AND pp.prev_qty <> p.quantity
            THEN ROUND(((pp.prev_price / pp.prev_qty) * p.quantity)::numeric, 2)::double precision
            ELSE pp.prev_price
          END AS previous_price,
          p.unit,
          p.quantity
        FROM foodrepo.products p
        JOIN prev_prices pp ON pp.product_id = p.id
        JOIN foodrepo.price_sources ps ON ps.id = p.source_id
        INNER JOIN product_ing pi ON pi.product_id = p.id
        WHERE p.price > 20
          AND pp.prev_price > 20
          AND p.name !~* ${nonFoodPattern}
      )
      SELECT
        c.product_id,
        c.product_name,
        c.product_image_url,
        c.store,
        c.ingredient_id,
        c.ingredient_name,
        c.ingredient_slug,
        c.ingredient_image_url,
        c.current_price,
        c.previous_price,
        ROUND((((c.current_price - c.previous_price) / NULLIF(c.previous_price, 0)) * 100)::numeric, 1) AS pct_change,
        c.unit,
        c.quantity
      FROM compared c
      WHERE c.current_price <> c.previous_price
        AND ABS((c.current_price - c.previous_price) / NULLIF(c.previous_price, 0)) BETWEEN 0.05 AND 3.0
    `);

    const moverRows = (
      Array.isArray(moversResult)
        ? moversResult
        : ((moversResult as { rows?: unknown[] }).rows ?? [])
    ) as Array<Record<string, unknown>>;

    const formatProductImage = (rawUrl: unknown): string | null => {
      if (!rawUrl || typeof rawUrl !== "string") return null;
      const trimmed = rawUrl.trim();
      if (!trimmed) return null;
      if (trimmed.startsWith("/")) return `https://cargillsonline.com${trimmed}`;
      if (/^https?:\/\//i.test(trimmed)) return trimmed;
      return null;
    };

    const mapMover = (r: Record<string, unknown>) => {
      const productImg = formatProductImage(r.product_image_url);
      const ingImg = r.ingredient_image_url ? String(r.ingredient_image_url) : null;
      return {
        productId: String(r.product_id),
        productName: String(r.product_name),
        store: String(r.store),
        imageUrl: productImg ?? ingImg,
        ingredientImageUrl: ingImg,
        ingredientId: r.ingredient_id ? String(r.ingredient_id) : null,
        ingredientName: r.ingredient_name ? String(r.ingredient_name) : null,
        ingredientSlug: r.ingredient_slug ? String(r.ingredient_slug) : null,
        currentPrice: Number(r.current_price),
        previousPrice: Number(r.previous_price),
        pctChange: Number(r.pct_change),
        unit: r.unit ? String(r.unit) : null,
        quantity: r.quantity != null ? Number(r.quantity) : null,
      };
    };

    // Cap at max 2 SKUs per canonical ingredient so a single chain promo (e.g. 12 water bottles) doesn't crowd the list
    const diversifyByIngredient = <T extends { ingredientId: string | null }>(
      list: T[],
      maxTotal: number,
      maxPerIngredient = 2,
    ): T[] => {
      const counts = new Map<string, number>();
      const out: T[] = [];
      for (const item of list) {
        const key = item.ingredientId ?? `unmapped-${out.length}`;
        const seen = counts.get(key) ?? 0;
        if (seen >= maxPerIngredient) continue;
        counts.set(key, seen + 1);
        out.push(item);
        if (out.length >= maxTotal) break;
      }
      return out;
    };

    const mappedMovers = moverRows.map(mapMover);
    const drops = diversifyByIngredient(
      mappedMovers
        .filter((m) => m.pctChange <= -5)
        .sort((a, b) => a.pctChange - b.pctChange),
      safeLimit,
    );

    const spikes = diversifyByIngredient(
      mappedMovers
        .filter((m) => m.pctChange >= 5)
        .sort((a, b) => b.pctChange - a.pctChange),
      safeLimit,
    );

    // Biggest same-ingredient price spreads across supermarkets
    const todayData = await this.getPricesToday(40);
    const spreads = todayData.items
      .filter((item) => item.storeCount >= 2 && item.spreadPct >= 10)
      .sort((a, b) => b.spreadPct - a.spreadPct)
      .slice(0, safeLimit)
      .map((item) => ({
        ingredientId: item.id,
        ingredientName: item.name,
        ingredientSlug: item.slug,
        imageUrl: item.imageUrl,
        storeCount: item.storeCount,
        cheapestStore: item.cheapestStore,
        cheapestPrice: item.cheapestPrice,
        cheapestProduct: item.cheapestProduct,
        highestStore: item.highestStore,
        highestPrice: item.highestPrice,
        highestProduct:
          item.stores[item.stores.length - 1]?.productName ??
          item.cheapestProduct,
        spreadPct: item.spreadPct,
      }));

    return {
      updatedAt: new Date().toISOString(),
      drops,
      spikes,
      spreads,
    };
  }

  /**
   * "Rupees per 100g of Protein" League Table.
   * Joins foodrepo.usda_foods with live DCS Colombo Weekly Retail & 5-chain Supermarket medians.
   */
  async getProteinIndex(): Promise<{
    updatedAt: string;
    items: Array<{
      id: string;
      name: string;
      slug: string;
      imageUrl: string | null;
      category: "Plant" | "Animal" | "Dairy";
      proteinPer100g: number;
      caloriesPer100g: number | null;
      openMarketPricePerKg: number | null;
      supermarketPricePerKg: number | null;
      supermarketSkuCount: number;
      bestPricePerKg: number;
      bestChannel: "Open Market (DCS)" | "Supermarket";
      lkrPer100gProtein: number;
      lkrPer1000Kcal: number | null;
      note: string | null;
    }>;
  }> {
    // Exclude spices/seasonings that happen to have >10g protein per 100g dry weight
    const excludedSpices = [
      "chili powder",
      "chilli powder",
      "black pepper",
      "pepper",
      "mustard",
      "mustard seed",
      "cumin",
      "cumin seed",
      "coriander",
      "coriander seed",
      "fenugreek",
      "fenugreek seed",
      "fennel",
      "fennel seed",
      "garlic",
      "ginger",
      "turmeric",
      "cinnamon",
      "cardamom",
      "clove",
      "nutmeg",
      "curry powder",
      "curry leaves",
      "tea",
      "coffee",
      "cocoa powder",
      "wheat flour",
      "flour",
      "all-purpose flour",
      "bread",
      "noodle",
      "pasta",
      "oats",
      "oat",
      "biscuit",
      "cracker",
    ];

    const result = await db.execute(sql`
      WITH latest_dcs AS (
        SELECT
          mp.ingredient_id,
          CASE
            WHEN lower(trim(max(mp.unit))) IN ('each', 'unit', 'egg', 'pcs') AND lower(trim(i.name)) = 'egg'
              THEN avg(mp.normalized_price) * (1000.0 / 55.0)
            WHEN lower(trim(max(mp.unit))) LIKE '%kg%'
              THEN avg(mp.normalized_price)
            ELSE NULL
          END AS dcs_price_kg
        FROM foodrepo.market_prices mp
        JOIN foodrepo.price_sources ps ON ps.id = mp.source_id
        JOIN foodrepo.ingredients i ON i.id = mp.ingredient_id
        WHERE ps.name = 'DCS Colombo Weekly Retail'
          AND mp.price_date >= NOW() - INTERVAL '45 days'
          AND mp.normalized_price > 0
        GROUP BY mp.ingredient_id, i.name
      ),
      sm_norm AS (
        SELECT
          m.matched_ingredients[1] AS ingredient_id,
          CASE
            WHEN lower(trim(p.unit)) IN ('kg', 'kgs', 'kilogram') AND p.quantity >= 0.2 THEN p.price / p.quantity
            WHEN lower(trim(p.unit)) IN ('g', 'gm', 'gms', 'gram', 'grams') AND p.quantity >= 50 THEN (p.price / p.quantity) * 1000.0
            WHEN lower(trim(p.unit)) IN ('l', 'lt', 'ltr', 'liter', 'litre', 'liters', 'litres') AND p.quantity >= 0.2 THEN p.price / p.quantity
            WHEN lower(trim(p.unit)) IN ('ml', 'mls') AND p.quantity >= 100 THEN (p.price / p.quantity) * 1000.0
            WHEN lower(trim(p.unit)) IN ('each', 'unit', 'pcs', 'pc', 'pack') AND lower(trim(i.name)) = 'egg' AND p.quantity >= 1
              THEN (p.price / p.quantity) * (1000.0 / 55.0)
            ELSE NULL
          END AS price_per_kg
        FROM foodrepo.products p
        JOIN foodrepo.mappings m ON m.product_id = p.id
        JOIN foodrepo.price_sources ps ON ps.id = p.source_id
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE ps.channel = 'supermarket'
          AND array_length(m.matched_ingredients, 1) = 1
          AND p.price > 0
          AND p.unit IS NOT NULL
      ),
      latest_sm AS (
        SELECT
          ingredient_id,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY price_per_kg) AS sm_median_kg,
          COUNT(*)::int AS sm_count
        FROM sm_norm
        WHERE price_per_kg IS NOT NULL AND price_per_kg > 50 AND price_per_kg < 25000
        GROUP BY ingredient_id
      )
      SELECT
        i.id::text AS id,
        i.name AS name,
        trim(both '-' from regexp_replace(lower(trim(i.name)), '[^a-z0-9]+', '-', 'g')) AS slug,
        i.image->>'url' AS image_url,
        i.dietary_flags,
        round(coalesce(u.protein_g, rn_asean.protein_g, rn_mri.protein_g, rn_ifct.protein_g)::numeric, 1) AS protein_g,
        round(coalesce(u.calories_kcal, rn_asean.calories_kcal, rn_mri.calories_kcal, rn_ifct.calories_kcal)::numeric, 0) AS calories_kcal,
        round(d.dcs_price_kg::numeric, 0) AS dcs_price_kg,
        round(coalesce(s.sm_median_kg, sv.sm_median_kg)::numeric, 0) AS sm_median_kg,
        coalesce(s.sm_count, sv.sm_count, 0)::int AS sm_count
      FROM foodrepo.ingredients i
      LEFT JOIN foodrepo.usda_foods u ON u.fdc_id = i.fdc_id
      LEFT JOIN foodrepo.ingredient_nutrition_links l_asean ON l_asean.ingredient_id = i.id AND l_asean.source = 'aseanfoods'
      LEFT JOIN foodrepo.regional_nutrition_foods rn_asean ON rn_asean.id = l_asean.regional_nutrition_id
      LEFT JOIN foodrepo.ingredient_nutrition_links l_mri ON l_mri.ingredient_id = i.id AND l_mri.source = 'mri_sl'
      LEFT JOIN foodrepo.regional_nutrition_foods rn_mri ON rn_mri.id = l_mri.regional_nutrition_id
      LEFT JOIN foodrepo.ingredient_nutrition_links l_ifct ON l_ifct.ingredient_id = i.id AND l_ifct.source = 'ifct_2017'
      LEFT JOIN foodrepo.regional_nutrition_foods rn_ifct ON rn_ifct.id = l_ifct.regional_nutrition_id
      LEFT JOIN latest_dcs d ON d.ingredient_id = i.id
      LEFT JOIN latest_sm s ON s.ingredient_id = i.id
      LEFT JOIN latest_sm sv ON sv.ingredient_id = i.default_variety_id
      WHERE coalesce(u.protein_g, rn_asean.protein_g, rn_mri.protein_g, rn_ifct.protein_g) IS NOT NULL
        AND (coalesce(u.protein_g, rn_asean.protein_g, rn_mri.protein_g, rn_ifct.protein_g) >= 10 OR lower(trim(i.name)) IN ('milk', 'curd', 'tofu', 'yogurt'))
        AND lower(trim(i.name)) <> ALL(ARRAY[${sql.join(
          excludedSpices.map((s) => sql`${s}`),
          sql`, `,
        )}])
        AND (
          d.dcs_price_kg IS NOT NULL
          OR (coalesce(s.sm_median_kg, sv.sm_median_kg) IS NOT NULL AND coalesce(s.sm_count, sv.sm_count, 0) >= 5 AND lower(trim(i.name)) IN (
            'soy chunk', 'peanut', 'egg', 'chicken', 'red lentil', 'lentil',
            'chickpea', 'mung bean', 'milk powder', 'milk', 'curd', 'tofu', 'canned fish', 'mackerel', 'beef', 'mutton', 'pork', 'prawn', 'shrimp', 'cashew', 'almond', 'paneer', 'mozzarella cheese', 'cheddar', 'parmesan', 'yogurt'
          ))
        )
    `);

    const rows = (
      Array.isArray(result)
        ? result
        : ((result as { rows?: unknown[] }).rows ?? [])
    ) as Array<Record<string, unknown>>;

    const classifyCategory = (
      name: string,
      dietaryFlags: unknown,
    ): "Plant" | "Animal" | "Dairy" => {
      const lower = name.toLowerCase();
      if (
        lower.includes("milk") ||
        lower.includes("cheese") ||
        lower.includes("paneer") ||
        lower.includes("cheddar") ||
        lower.includes("mozzarella") ||
        lower.includes("parmesan") ||
        lower.includes("yogurt") ||
        lower.includes("curd")
      ) {
        return "Dairy";
      }
      if (
        lower.includes("chicken") ||
        lower.includes("fish") ||
        lower.includes("tuna") ||
        lower.includes("mackerel") ||
        lower.includes("beef") ||
        lower.includes("mutton") ||
        lower.includes("pork") ||
        lower.includes("egg") ||
        lower.includes("prawn") ||
        lower.includes("shrimp") ||
        lower.includes("sprat") ||
        lower.includes("anchovy") ||
        lower.includes("sardine") ||
        lower.includes("mullet") ||
        lower.includes("shark") ||
        lower.includes("trevally") ||
        lower.includes("herring") ||
        lower.includes("salmon") ||
        lower.includes("crab") ||
        lower.includes("squid") ||
        lower.includes("cuttlefish") ||
        lower.includes("meat")
      ) {
        return "Animal";
      }
      const flags = Array.isArray(dietaryFlags)
        ? dietaryFlags.map((f) => String(f).toLowerCase())
        : [];
      if (flags.includes("vegan")) return "Plant";
      return "Animal";
    };

    const getNote = (name: string): string | null => {
      const lower = name.toLowerCase();
      if (lower.includes("maldive fish")) {
        return "Dehydrated fish (high sodium) — typically eaten in small condiment portions rather than as a primary serving.";
      }
      if (lower === "sprat") {
        return "Dried sprats (haalmassa) — high protein density per 100g dry weight.";
      }
      if (lower === "egg") {
        return "Normalized using a standard ~55g Sri Lankan egg (~6.1g protein per egg).";
      }
      if (lower === "milk") {
        return "Fresh/UHT liquid milk normalized per litre (~32g protein per 1L).";
      }
      if (lower === "curd") {
        return "Traditional Sri Lankan curd normalized per kg (~35g protein per 1kg).";
      }
      if (lower.includes("soy chunk") || lower.includes("soya")) {
        return "Dry weight (TVP / Soya Meat) — expands ~3x when rehydrated; complete plant protein.";
      }
      if (
        lower.includes("lentil") ||
        lower.includes("dal") ||
        lower.includes("dhal") ||
        lower.includes("chickpea") ||
        lower.includes("mung")
      ) {
        return "Dry weight; pair with rice for a complete amino acid profile.";
      }
      return null;
    };

    const items = rows
      .map((row) => {
        const name = String(row.name);
        const proteinPer100g = Number(row.protein_g);
        const caloriesPer100g =
          row.calories_kcal != null && Number(row.calories_kcal) > 0
            ? Number(row.calories_kcal)
            : null;
        const openMarketPricePerKg =
          row.dcs_price_kg != null && Number(row.dcs_price_kg) > 0
            ? Number(row.dcs_price_kg)
            : null;
        const supermarketPricePerKg =
          row.sm_median_kg != null && Number(row.sm_median_kg) > 0
            ? Number(row.sm_median_kg)
            : null;
        const supermarketSkuCount = Number(row.sm_count || 0);

        let bestPricePerKg: number;
        let bestChannel: "Open Market (DCS)" | "Supermarket";

        if (openMarketPricePerKg && supermarketPricePerKg) {
          if (openMarketPricePerKg <= supermarketPricePerKg) {
            bestPricePerKg = openMarketPricePerKg;
            bestChannel = "Open Market (DCS)";
          } else {
            bestPricePerKg = supermarketPricePerKg;
            bestChannel = "Supermarket";
          }
        } else if (openMarketPricePerKg) {
          bestPricePerKg = openMarketPricePerKg;
          bestChannel = "Open Market (DCS)";
        } else {
          bestPricePerKg = supermarketPricePerKg!;
          bestChannel = "Supermarket";
        }

        const lkrPer100gProtein = Math.round(
          (bestPricePerKg / (10.0 * proteinPer100g)) * 100,
        );
        const lkrPer1000Kcal =
          caloriesPer100g && caloriesPer100g > 0
            ? Math.round((bestPricePerKg / (10.0 * caloriesPer100g)) * 1000)
            : null;

        return {
          id: String(row.id),
          name,
          slug: String(row.slug),
          imageUrl: row.image_url ? String(row.image_url) : null,
          category: classifyCategory(name, row.dietary_flags),
          proteinPer100g,
          caloriesPer100g,
          openMarketPricePerKg,
          supermarketPricePerKg,
          supermarketSkuCount,
          bestPricePerKg,
          bestChannel,
          lkrPer100gProtein,
          lkrPer1000Kcal,
          note: getNote(name),
        };
      })
      .filter((i) => i.lkrPer100gProtein > 0 && i.lkrPer100gProtein < 5000)
      .sort((a, b) => a.lkrPer100gProtein - b.lkrPer100gProtein);

    return {
      updatedAt: new Date().toISOString(),
      items,
    };
  }

  /**
   * Live Sri Lanka ingredient prices grouped by culinary category hub
   * (joins 5-chain supermarket medians/mins + 45-day DCS Colombo Open-Market Retail).
   */
  async getIngredientsByCategory(categorySlug: string) {
    const slug = categorySlug.trim().toLowerCase();

    const CATEGORY_CONFIG: Record<
      string,
      {
        title: string;
        partOfRegex: string;
        includeNames: string[];
      }
    > = {
      vegetables: {
        title: "Vegetables",
        partOfRegex: "vegetable|gourd|root|tuber|leafy|allium|brassica|nightshade",
        includeNames: [
          "tomato", "carrot", "cabbage", "eggplant", "green bean", "potato",
          "onion", "shallot", "red onion", "green chili", "pumpkin", "beet",
          "beetroot", "radish", "okra", "cucumber", "bitter gourd", "snake gourd",
          "ridge gourd", "ash plantain", "leek", "capsicum", "bell pepper",
          "sweet potato", "manioc", "cassava", "drumstick", "kohila", "spinach",
          "gotu kola", "kankun", "garlic", "ginger", "lime", "cauliflower", "broccoli",
        ],
      },
      fruits: {
        title: "Fruits",
        partOfRegex: "fruit|citrus|berry|melon|tropical",
        includeNames: [
          "banana", "plantain", "papaya", "pineapple", "mango", "avocado",
          "watermelon", "orange", "apple", "grape", "lime", "lemon", "passion fruit",
          "guava", "wood apple", "king coconut", "coconut", "pomegranate", "woodapple",
          "soursop", "jackfruit", "rambutan", "mangosteen", "amberella",
        ],
      },
      "fish-seafood": {
        title: "Fish & Seafood",
        partOfRegex: "fish|seafood|shellfish|crustacean|mollusk",
        includeNames: [
          "yellowfin tuna", "bonito tuna", "tuna", "mackerel", "canned fish",
          "maldive fish", "sprat", "prawn", "shrimp", "shark", "swordfish",
          "mullet", "giant trevally", "queenfish", "sardine", "salmon", "crab",
          "squid", "cuttlefish", "anchovy", "herring", "kingfish",
        ],
      },
      "meat-poultry": {
        title: "Meat, Poultry & Eggs",
        partOfRegex: "meat|poultry|egg|livestock|game",
        includeNames: [
          "chicken", "egg", "beef", "pork", "mutton", "lamb", "goat", "duck", "turkey",
        ],
      },
      "rice-grains": {
        title: "Rice, Flour & Grains",
        partOfRegex: "rice|grain|cereal|flour|millet|oat|wheat",
        includeNames: [
          "rice", "samba rice", "red rice", "white rice", "basmati rice",
          "wheat flour", "rice flour", "kurakkan", "finger millet", "oats",
          "corn", "maize", "semolina", "barley", "quinoa", "bread", "pasta", "noodle",
        ],
      },
      "pulses-lentils": {
        title: "Dhal, Pulses & Legumes",
        partOfRegex: "legume|pulse|lentil|bean|pea|soy",
        includeNames: [
          "masoor dal", "red lentil", "lentil", "chickpea", "mung bean",
          "soy chunk", "tofu", "cowpea", "black gram", "urad dal", "toor dal",
          "peanut", "kidney bean", "black bean", "soybean",
        ],
      },
      spices: {
        title: "Spices, Herbs & Condiments",
        partOfRegex: "spice|herb|seasoning|condiment|pepper|chili|curry",
        includeNames: [
          "turmeric", "cinnamon", "black pepper", "pepper", "cardamom", "clove",
          "nutmeg", "cumin", "cumin seed", "coriander", "coriander seed",
          "fenugreek", "fennel", "fennel seed", "mustard", "mustard seed",
          "goraka", "tamarind", "curry leaves", "pandan", "lemongrass",
          "chili powder", "curry powder", "dried chili", "salt", "vinegar",
        ],
      },
      dairy: {
        title: "Dairy & Milk",
        partOfRegex: "dairy|milk|cheese|yogurt|butter|cream",
        includeNames: [
          "milk", "milk powder", "curd", "yogurt", "paneer", "mozzarella cheese",
          "cheddar", "parmesan", "cheese", "butter", "ghee", "condensed milk",
          "heavy cream", "cream cheese", "cottage cheese",
        ],
      },
    };

    const cfg = CATEGORY_CONFIG[slug];
    if (!cfg) {
      throw new NotFoundException(`Unknown price category: ${categorySlug}`);
    }

    const result = await db.execute(sql`
      WITH latest_dcs AS (
        SELECT
          mp.ingredient_id,
          round(avg(mp.normalized_price)::numeric, 0) AS dcs_price,
          max(mp.unit) AS dcs_unit
        FROM foodrepo.market_prices mp
        JOIN foodrepo.price_sources ps ON ps.id = mp.source_id
        WHERE ps.name = 'DCS Colombo Weekly Retail'
          AND mp.price_date >= NOW() - INTERVAL '45 days'
          AND mp.normalized_price > 0
        GROUP BY mp.ingredient_id
      ),
      sm_norm AS (
        SELECT
          m.matched_ingredients[1] AS ingredient_id,
          ps.name AS store_name,
          CASE
            WHEN lower(trim(p.unit)) IN ('kg', 'kgs', 'kilogram') AND p.quantity >= 0.1 THEN p.price / p.quantity
            WHEN lower(trim(p.unit)) IN ('g', 'gm', 'gms', 'gram', 'grams') AND p.quantity >= 25 THEN (p.price / p.quantity) * 1000.0
            WHEN lower(trim(p.unit)) IN ('l', 'lt', 'ltr', 'liter', 'litre', 'liters', 'litres') AND p.quantity >= 0.1 THEN p.price / p.quantity
            WHEN lower(trim(p.unit)) IN ('ml', 'mls') AND p.quantity >= 100 THEN (p.price / p.quantity) * 1000.0
            WHEN lower(trim(p.unit)) IN ('each', 'unit', 'pcs', 'pc') AND lower(trim(i.name)) IN ('egg', 'coconut') AND p.quantity >= 1 THEN p.price / p.quantity
            ELSE NULL
          END AS norm_price,
          CASE
            WHEN lower(trim(p.unit)) IN ('l', 'lt', 'ltr', 'liter', 'litre', 'liters', 'litres', 'ml', 'mls') THEN 'L'
            WHEN lower(trim(p.unit)) IN ('each', 'unit', 'pcs', 'pc') AND lower(trim(i.name)) IN ('egg', 'coconut') THEN 'each'
            ELSE 'kg'
          END AS norm_unit
        FROM foodrepo.products p
        JOIN foodrepo.mappings m ON m.product_id = p.id
        JOIN foodrepo.price_sources ps ON ps.id = p.source_id
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE ps.channel = 'supermarket'
          AND ps.name IN ('Keells', 'Cargills', 'Arpico', 'SPAR', 'Glomark', 'Lassana', 'OnlineKade', 'Luxe Colombo', 'Fresh Harvest')
          AND array_length(m.matched_ingredients, 1) = 1
          AND p.price > 0
          AND p.unit IS NOT NULL
      ),
      sm_valid AS (
        SELECT * FROM sm_norm
        WHERE norm_price IS NOT NULL AND norm_price > 20 AND norm_price < 30000
      ),
      sm_dominant_unit AS (
        SELECT DISTINCT ON (ingredient_id)
          ingredient_id,
          norm_unit
        FROM (
          SELECT ingredient_id, norm_unit, count(*)::int AS cnt
          FROM sm_valid
          GROUP BY ingredient_id, norm_unit
        ) u
        ORDER BY ingredient_id, cnt DESC, norm_unit ASC
      ),
      sm_agg AS (
        SELECT
          sv.ingredient_id,
          round(percentile_cont(0.5) WITHIN GROUP (ORDER BY sv.norm_price)::numeric, 0) AS sm_median,
          round(min(sv.norm_price)::numeric, 0) AS sm_min,
          (array_agg(sv.store_name ORDER BY sv.norm_price ASC))[1] AS cheapest_store,
          count(DISTINCT sv.store_name)::int AS store_count,
          count(*)::int AS product_count,
          du.norm_unit AS sm_unit
        FROM sm_valid sv
        JOIN sm_dominant_unit du ON du.ingredient_id = sv.ingredient_id AND du.norm_unit = sv.norm_unit
        GROUP BY sv.ingredient_id, du.norm_unit
      )
      SELECT
        i.id::text AS id,
        i.name,
        trim(both '-' from regexp_replace(lower(trim(i.name)), '[^a-z0-9]+', '-', 'g')) AS slug,
        i.image->>'url' AS image_url,
        d.dcs_price,
        d.dcs_unit,
        coalesce(s.sm_median, sv.sm_median) AS sm_median,
        coalesce(s.sm_min, sv.sm_min) AS sm_min,
        coalesce(s.cheapest_store, sv.cheapest_store) AS cheapest_store,
        coalesce(s.store_count, sv.store_count, 0)::int AS store_count,
        coalesce(s.product_count, sv.product_count, 0)::int AS product_count,
        coalesce(s.sm_unit, sv.sm_unit, d.dcs_unit, 'kg') AS unit
      FROM foodrepo.ingredients i
      LEFT JOIN latest_dcs d ON d.ingredient_id = i.id
      LEFT JOIN sm_agg s ON s.ingredient_id = i.id
      LEFT JOIN sm_agg sv ON sv.ingredient_id = i.default_variety_id
      WHERE (d.dcs_price IS NOT NULL OR coalesce(s.sm_min, sv.sm_min) IS NOT NULL)
        AND (
          lower(trim(i.name)) = ANY(ARRAY[${sql.join(
            cfg.includeNames.map((n) => sql`${n}`),
            sql`, `,
          )}])
          OR coalesce(i.part_of::text, '') ~* ${cfg.partOfRegex}
        )
      ORDER BY (CASE WHEN d.dcs_price IS NOT NULL THEN 1 ELSE 0 END) DESC,
               coalesce(s.store_count, sv.store_count, 0) DESC,
               coalesce(s.product_count, sv.product_count, 0) DESC,
               i.name ASC
      LIMIT 80
    `);

    const rows = (
      Array.isArray(result)
        ? result
        : ((result as { rows?: unknown[] }).rows ?? [])
    ) as Array<Record<string, unknown>>;

    return {
      category: slug,
      title: cfg.title,
      updatedAt: new Date().toISOString(),
      items: rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        slug: String(r.slug),
        imageUrl: r.image_url ? String(r.image_url) : null,
        unit: String(r.unit || "kg"),
        openMarketPrice: r.dcs_price != null ? Number(r.dcs_price) : null,
        supermarketMedian: r.sm_median != null ? Number(r.sm_median) : null,
        cheapestSupermarketPrice: r.sm_min != null ? Number(r.sm_min) : null,
        cheapestStore: r.cheapest_store ? String(r.cheapest_store) : null,
        storeCount: Number(r.store_count || 0),
        productCount: Number(r.product_count || 0),
      })),
    };
  }

  /**
   * Live ingredient prices at a specific Sri Lankan retail store / supermarket chain
   * compared across all tracked chains.
   */
  async getIngredientsByStore(storeSlug: string) {
    const STORE_MAP: Record<string, string> = {
      keells: "Keells",
      cargills: "Cargills",
      arpico: "Arpico",
      spar: "SPAR",
      glomark: "Glomark",
      lassana: "Lassana",
      onlinekade: "OnlineKade",
      "luxe-colombo": "Luxe Colombo",
      "fresh-harvest": "Fresh Harvest",
    };

    const storeName = STORE_MAP[storeSlug.trim().toLowerCase()];
    if (!storeName) {
      throw new NotFoundException(`Unknown supermarket chain: ${storeSlug}`);
    }

    const result = await db.execute(sql`
      WITH sm_norm AS (
        SELECT
          m.matched_ingredients[1] AS ingredient_id,
          i.name AS ingredient_name,
          trim(both '-' from regexp_replace(lower(trim(i.name)), '[^a-z0-9]+', '-', 'g')) AS slug,
          i.image->>'url' AS image_url,
          ps.name AS store_name,
          p.name AS product_name,
          CASE
            WHEN lower(trim(p.unit)) IN ('kg', 'kgs', 'kilogram') AND p.quantity >= 0.1 THEN p.price / p.quantity
            WHEN lower(trim(p.unit)) IN ('g', 'gm', 'gms', 'gram', 'grams') AND p.quantity >= 25 THEN (p.price / p.quantity) * 1000.0
            WHEN lower(trim(p.unit)) IN ('l', 'lt', 'ltr', 'liter', 'litre', 'liters', 'litres') AND p.quantity >= 0.1 THEN p.price / p.quantity
            WHEN lower(trim(p.unit)) IN ('ml', 'mls') AND p.quantity >= 100 THEN (p.price / p.quantity) * 1000.0
            WHEN lower(trim(p.unit)) IN ('each', 'unit', 'pcs', 'pc') AND lower(trim(i.name)) IN ('egg', 'coconut') AND p.quantity >= 1 THEN p.price / p.quantity
            ELSE NULL
          END AS norm_price,
          CASE
            WHEN lower(trim(p.unit)) IN ('l', 'lt', 'ltr', 'liter', 'litre', 'liters', 'litres', 'ml', 'mls') THEN 'L'
            WHEN lower(trim(p.unit)) IN ('each', 'unit', 'pcs', 'pc') AND lower(trim(i.name)) IN ('egg', 'coconut') THEN 'each'
            ELSE 'kg'
          END AS norm_unit
        FROM foodrepo.products p
        JOIN foodrepo.mappings m ON m.product_id = p.id
        JOIN foodrepo.price_sources ps ON ps.id = p.source_id
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE ps.channel = 'supermarket'
          AND ps.name IN ('Keells', 'Cargills', 'Arpico', 'SPAR', 'Glomark', 'Lassana', 'OnlineKade', 'Luxe Colombo', 'Fresh Harvest')
          AND array_length(m.matched_ingredients, 1) = 1
          AND p.price > 0
          AND p.unit IS NOT NULL
      ),
      sm_valid AS (
        SELECT * FROM sm_norm
        WHERE norm_price IS NOT NULL AND norm_price > 20 AND norm_price < 30000
      ),
      sm_dominant_unit AS (
        SELECT DISTINCT ON (ingredient_id)
          ingredient_id,
          norm_unit
        FROM (
          SELECT ingredient_id, norm_unit, count(*)::int AS cnt
          FROM sm_valid
          GROUP BY ingredient_id, norm_unit
        ) u
        ORDER BY ingredient_id, cnt DESC, norm_unit ASC
      ),
      per_store AS (
        SELECT
          sv.ingredient_id,
          sv.ingredient_name,
          sv.slug,
          max(sv.image_url) AS image_url,
          sv.store_name,
          round(min(sv.norm_price)::numeric, 0) AS store_min,
          (array_agg(sv.product_name ORDER BY sv.norm_price ASC))[1] AS best_product,
          du.norm_unit AS unit,
          count(*)::int AS sku_count
        FROM sm_valid sv
        JOIN sm_dominant_unit du ON du.ingredient_id = sv.ingredient_id AND du.norm_unit = sv.norm_unit
        GROUP BY sv.ingredient_id, sv.ingredient_name, sv.slug, sv.store_name, du.norm_unit
      ),
      market_bench AS (
        SELECT
          ingredient_id,
          min(store_min) AS market_min,
          round(percentile_cont(0.5) WITHIN GROUP (ORDER BY store_min)::numeric, 0) AS market_median,
          (array_agg(store_name ORDER BY store_min ASC))[1] AS cheapest_store,
          count(DISTINCT store_name)::int AS store_count
        FROM per_store
        GROUP BY ingredient_id
      )
      SELECT
        ps.ingredient_id::text AS id,
        ps.ingredient_name AS name,
        ps.slug,
        ps.image_url,
        ps.store_min AS store_price,
        ps.best_product AS store_product_name,
        ps.unit,
        ps.sku_count,
        mb.market_min,
        mb.market_median,
        mb.cheapest_store,
        mb.store_count,
        (ps.store_min <= mb.market_min) AS is_cheapest,
        round(((ps.store_min - mb.market_median) / NULLIF(mb.market_median, 0) * 100)::numeric, 1) AS diff_vs_median_pct
      FROM per_store ps
      JOIN market_bench mb ON mb.ingredient_id = ps.ingredient_id
      WHERE ps.store_name = ${storeName}
        AND mb.store_count >= 2
      ORDER BY mb.store_count DESC,
               ps.sku_count DESC,
               ps.ingredient_name ASC
    `);

    const rows = (
      Array.isArray(result)
        ? result
        : ((result as { rows?: unknown[] }).rows ?? [])
    ) as Array<Record<string, unknown>>;

    const allItems = rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      slug: String(r.slug),
      imageUrl: r.image_url ? String(r.image_url) : null,
      unit: String(r.unit || "kg"),
      storePrice: Number(r.store_price),
      storeProductName: String(r.store_product_name || ""),
      skuCount: Number(r.sku_count || 0),
      marketMinPrice: Number(r.market_min),
      marketMedianPrice: Number(r.market_median),
      cheapestStore: String(r.cheapest_store),
      storeCount: Number(r.store_count || 0),
      isCheapest: Boolean(r.is_cheapest),
      diffVsMedianPct:
        r.diff_vs_median_pct != null ? Number(r.diff_vs_median_pct) : 0,
    }));

    // Compute true unbiased store summary across ALL multi-store ingredients (not a LIMIT 120 slice)
    const cheapestWinsCount = allItems.filter((i) => i.isCheapest).length;
    const avgDiffVsMarketPct =
      allItems.length > 0
        ? +(
            allItems.reduce((acc, i) => acc + i.diffVsMedianPct, 0) /
            allItems.length
          ).toFixed(1)
        : 0;

    return {
      store: storeName,
      slug: storeSlug.trim().toLowerCase(),
      updatedAt: new Date().toISOString(),
      summary: {
        ingredientCount: allItems.length,
        cheapestWinsCount,
        avgDiffVsMarketPct,
      },
      items: allItems.slice(0, 120),
    };
  }
}

function mergeArrays(existing: any[] = [], incoming: any[] = []): string[] {
  const set = new Set<string>();
  const result: string[] = [];
  for (const item of [...(existing || []), ...(incoming || [])]) {
    if (!item) continue;
    let str = "";
    if (typeof item === "string") {
      str = item.trim();
    } else if (typeof item === "object") {
      const extracted =
        (item as any).alias ||
        (item as any).name ||
        (item as any).value ||
        (item as any).text;
      if (typeof extracted === "string") str = extracted.trim();
    }
    if (
      str &&
      str !== "[object Object]" &&
      !str.includes("[object Object]") &&
      !set.has(str.toLowerCase())
    ) {
      set.add(str.toLowerCase());
      result.push(str);
    }
  }
  return result;
}

