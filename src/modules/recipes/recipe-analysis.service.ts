import { BadRequestException, Injectable } from "@nestjs/common";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/database/database.module";
import {
  ingredientNutritionLinks,
  ingredients,
  regionalNutritionFoods,
  usdaFoods,
} from "@/database/schema";
import {
  buildNutritionBundle,
  type RegionalNutritionRow,
} from "@/common/utils/nutrition-resolver.util";
import { fetchRecipeHtml } from "@/common/utils/recipe-fetcher.util";
import { convertToGrams } from "@/common/utils/unit-conversion.util";
import {
  classifyIngredientDietAndAllergens,
  classifyRecipeDietAndAllergens,
} from "@/common/utils/diet-allergen.util";
import type { RecipeAnalyzeRequest } from "./dto/recipe-analyze.dto";
import type { SchemaOrgRecipe } from "./dto/recipePricing.dto";
import { RecipeAiService } from "./recipe-ai.service";
import { evaluateRecipePricing } from "./recipe-pricing.service";

// FDA 2,000 kcal Daily Reference Values
const DAILY_VALUES = {
  caloriesKcal: 2000,
  proteinG: 50,
  fatG: 78,
  carbsG: 275,
  fiberG: 28,
  sugarG: 50,
  sodiumMg: 2300,
};

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function parseServingsNumber(raw: number | string | undefined, fallback = 4): number {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === "string") {
    const m = raw.match(/\d+(?:\.\d+)?/);
    if (m) {
      const n = Number(m[0]);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return fallback;
}

function extractRecipeJsonLd(html: string): Record<string, unknown> | null {
  const scriptMatches = html.match(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  if (!scriptMatches) return null;

  for (const tag of scriptMatches) {
    const jsonStr = tag
      .replace(/<script[^>]*>/i, "")
      .replace(/<\/script>/i, "")
      .trim();
    try {
      const parsed = JSON.parse(jsonStr);
      const items: Array<Record<string, unknown>> = Array.isArray(parsed)
        ? parsed
        : parsed["@graph"] || [parsed];
      for (const item of items) {
        if (
          item["@type"] === "Recipe" ||
          (Array.isArray(item["@type"]) && item["@type"].includes("Recipe"))
        ) {
          return item;
        }
      }
    } catch {
      // ignore invalid JSON-LD
    }
  }
  return null;
}

function parseIngredientLineFallback(line: string): {
  name: string;
  quantity: { value: number; unit: string };
} {
  const cleaned = line.trim();
  const m = cleaned.match(
    /^(\d+(?:\.\d+)?|\d+\/\d+)\s*(kg|g|gm|gms|grams?|mg|lb|lbs|oz|ml|l|liters?|litres?|tbsp|tablespoons?|tsp|teaspoons?|cups?|cans?|tins?|bunches?|pinch(?:es)?|packs?|packets?|cloves?|pieces?|pcs|units?|medium|large|small)?\s+(?:of\s+)?(.+)$/i,
  );
  if (!m) {
    return { name: cleaned, quantity: { value: 1, unit: "unit" } };
  }
  let val = 1;
  if (m[1].includes("/")) {
    const [num, den] = m[1].split("/").map(Number);
    if (den) val = num / den;
  } else {
    val = Number(m[1]) || 1;
  }
  const rawUnit = (m[2] || "unit").toLowerCase();
  const unit = ["medium", "large", "small"].includes(rawUnit) ? "unit" : rawUnit;
  const name = m[3].replace(/,.*$/, "").trim() || cleaned;
  return { name, quantity: { value: val, unit } };
}

@Injectable()
export class RecipeAnalysisService {
  constructor(private readonly aiService: RecipeAiService) {}

  async analyzeRecipe(body: RecipeAnalyzeRequest) {
    const {
      url,
      rawText,
      ingredients: inputIngredients,
      servings: explicitServings,
      includePricing = true,
      preferredNutritionSource,
      options = {},
    } = body;

    let recipeName = "Analyzed Recipe";
    let servings = explicitServings ?? 4;
    let imageUrl: string | undefined;
    let rawLines: string[] = [];

    if (Array.isArray(inputIngredients) && inputIngredients.length > 0) {
      rawLines = inputIngredients.map((s) => s.trim()).filter(Boolean);
    } else if (url) {
      const html = await fetchRecipeHtml(url);
      const jsonLd = extractRecipeJsonLd(html);
      if (jsonLd) {
        if (typeof jsonLd.name === "string" && jsonLd.name.trim()) {
          recipeName = jsonLd.name.trim();
        }
        if (!explicitServings && (typeof jsonLd.recipeYield === "number" || typeof jsonLd.recipeYield === "string")) {
          servings = parseServingsNumber(jsonLd.recipeYield, 4);
        }
        if (typeof jsonLd.image === "string") imageUrl = jsonLd.image;
        else if (Array.isArray(jsonLd.image) && typeof jsonLd.image[0] === "string") {
          imageUrl = jsonLd.image[0];
        }
        if (Array.isArray(jsonLd.recipeIngredient)) {
          rawLines = jsonLd.recipeIngredient.map((i: unknown) =>
            typeof i === "string" ? i : (i as { name?: string })?.name || String(i),
          );
        }
      } else {
        const parsed = await this.aiService.parseCameraRecipe(html.slice(0, 15000));
        if (parsed) {
          try {
            const obj = JSON.parse(parsed);
            recipeName = (obj.name as string) || recipeName;
            if (!explicitServings) servings = parseServingsNumber(obj.recipeYield, 4);
            if (Array.isArray(obj.recipeIngredient)) rawLines = obj.recipeIngredient;
          } catch {}
        }
      }
    } else if (rawText) {
      const parsed = await this.aiService.parseCameraRecipe(rawText);
      if (parsed) {
        try {
          const obj = JSON.parse(parsed);
          recipeName = (obj.name as string) || "Pasted Recipe";
          if (!explicitServings) servings = parseServingsNumber(obj.recipeYield, 4);
          if (Array.isArray(obj.recipeIngredient)) rawLines = obj.recipeIngredient;
        } catch {
          rawLines = rawText.split("\n").map((l) => l.trim()).filter((l) => l.length > 1);
        }
      } else {
        rawLines = rawText.split("\n").map((l) => l.trim()).filter((l) => l.length > 1);
      }
    }

    if (rawLines.length === 0) {
      throw new BadRequestException("No ingredients could be detected in the provided input.");
    }

    let parsedItems: Array<{
      name: string;
      quantity?: { value?: number; unitText?: string; unit?: string };
    }> = [];
    try {
      parsedItems = await this.aiService.parseIngredientsToSchemaOrg(rawLines);
    } catch {
      parsedItems = [];
    }
    if (!parsedItems || parsedItems.length === 0) {
      parsedItems = rawLines.map(parseIngredientLineFallback);
    }

    const standardRecipe: SchemaOrgRecipe = {
      "@context": "https://schema.org",
      "@type": "Recipe",
      name: recipeName,
      recipeYield: servings,
      image: imageUrl,
      recipeIngredient: parsedItems.map((item) => ({
        "@type": "HowToSupply",
        name: item.name,
        requiredQuantity: {
          "@type": "QuantitativeValue",
          value: item.quantity?.value ?? 1,
          unitText: item.quantity?.unitText || item.quantity?.unit || "unit",
        },
      })),
    };

    // Run live pricing engine if requested (also gives us canonical ingredient UUIDs!)
    const pricedRecipe = includePricing
      ? await evaluateRecipePricing(standardRecipe, { ...options, servings })
      : standardRecipe;

    // Resolve canonical ingredient rows + USDA nutrition in batch
    const resolvedIds = new Set<string>();
    const unresolvedNames = new Set<string>();
    for (const supply of pricedRecipe.recipeIngredient) {
      if (supply.identifier) resolvedIds.add(supply.identifier);
      else unresolvedNames.add(supply.name.toLowerCase().trim());
    }

    const ingById = new Map<string, any>();
    const ingByLowerName = new Map<string, any>();

    if (resolvedIds.size > 0) {
      const rows = await db
        .select({
          ingredient: ingredients,
          usda: usdaFoods,
        })
        .from(ingredients)
        .leftJoin(usdaFoods, eq(ingredients.fdcId, usdaFoods.fdcId))
        .where(inArray(ingredients.id, Array.from(resolvedIds)));

      for (const r of rows) {
        const merged = { ...r.ingredient, usda: r.usda ?? null };
        ingById.set(r.ingredient.id, merged);
        ingByLowerName.set(r.ingredient.name.toLowerCase(), merged);
      }
    }

    // Resolve any remaining ingredients prioritizing exact name match before substring match
    for (const nameLower of unresolvedNames) {
      if (ingByLowerName.has(nameLower)) continue;
      const singular = nameLower.endsWith("s") ? nameLower.slice(0, -1) : nameLower;
      const rows = await db
        .select({
          ingredient: ingredients,
          usda: usdaFoods,
        })
        .from(ingredients)
        .leftJoin(usdaFoods, eq(ingredients.fdcId, usdaFoods.fdcId))
        .where(
          sql`lower(${ingredients.name}) = ${nameLower} OR lower(${ingredients.name}) = ${singular} OR lower(${ingredients.name}) LIKE ${`%${nameLower}%`}`,
        )
        .orderBy(
          sql`CASE WHEN lower(${ingredients.name}) = ${nameLower} THEN 0 WHEN lower(${ingredients.name}) = ${singular} THEN 1 ELSE 2 END`,
          sql`length(${ingredients.name}) ASC`,
        )
        .limit(1);
      if (rows.length > 0) {
        const merged = { ...rows[0].ingredient, usda: rows[0].usda ?? null };
        ingById.set(rows[0].ingredient.id, merged);
        ingByLowerName.set(nameLower, merged);
      }
    }

    // Batch-load all regional nutrition links (ASEANFOODS, MRI Sri Lanka, IFCT 2017)
    const allMatchedIds = Array.from(ingById.keys());
    const regionalByIngId = new Map<string, RegionalNutritionRow[]>();
    if (allMatchedIds.length > 0) {
      try {
        const regRows = await db
          .select({
            ingredientId: ingredientNutritionLinks.ingredientId,
            regional: regionalNutritionFoods,
          })
          .from(ingredientNutritionLinks)
          .innerJoin(
            regionalNutritionFoods,
            eq(
              ingredientNutritionLinks.regionalNutritionId,
              regionalNutritionFoods.id,
            ),
          )
          .where(inArray(ingredientNutritionLinks.ingredientId, allMatchedIds));

        for (const r of regRows) {
          const list = regionalByIngId.get(r.ingredientId) ?? [];
          list.push(r.regional);
          regionalByIngId.set(r.ingredientId, list);
        }
      } catch {
        // Regional tables may not exist prior to migration
      }
    }

    const totals = {
      caloriesKcal: 0,
      proteinG: 0,
      fatG: 0,
      carbsG: 0,
      fiberG: 0,
      sugarG: 0,
      sodiumMg: 0,
    };

    let computedNutritionCount = 0;
    const nutritionSourcesUsed = new Set<string>();
    const classifiedForRecipe: Array<{
      displayName: string;
      classification: ReturnType<typeof classifyIngredientDietAndAllergens>;
    }> = [];

    const analyzedIngredients = pricedRecipe.recipeIngredient.map((supply) => {
      const qtyVal = supply.requiredQuantity?.value ?? 1;
      const qtyUnit = supply.requiredQuantity?.unitText || "unit";
      const dbIng =
        (supply.identifier ? ingById.get(supply.identifier) : null) ||
        ingByLowerName.get(supply.name.toLowerCase().trim()) ||
        null;

      const gramsConv = convertToGrams({
        amount: qtyVal,
        unit: qtyUnit,
        ingredientName: dbIng?.name || supply.name,
        densityGPerMl: dbIng?.density ?? null,
        averageUnitWeightG: dbIng?.averageUnitWeightG ?? null,
      });

      const nutritionBundle = buildNutritionBundle({
        usda: dbIng?.usda ?? null,
        regional: dbIng ? (regionalByIngId.get(dbIng.id) ?? []) : [],
        preferredSource: preferredNutritionSource ?? null,
      });
      const activeNut = nutritionBundle.nutrition;
      let nutritionStatus: "computed" | "missing_usda" | "unconverted_unit" =
        "missing_usda";
      let lineNutrition: typeof totals | null = null;

      if (!activeNut) {
        nutritionStatus = "missing_usda";
      } else if (gramsConv.grams === null) {
        nutritionStatus = "unconverted_unit";
      } else {
        const factor = gramsConv.grams / 100;
        lineNutrition = {
          caloriesKcal: round1((activeNut.caloriesKcal ?? 0) * factor),
          proteinG: round1((activeNut.proteinG ?? 0) * factor),
          fatG: round1((activeNut.fatG ?? 0) * factor),
          carbsG: round1((activeNut.carbsG ?? 0) * factor),
          fiberG: round1((activeNut.fiberG ?? 0) * factor),
          sugarG: round1((activeNut.sugarG ?? 0) * factor),
          sodiumMg: round1((activeNut.sodiumMg ?? 0) * factor),
        };
        totals.caloriesKcal += lineNutrition.caloriesKcal;
        totals.proteinG += lineNutrition.proteinG;
        totals.fatG += lineNutrition.fatG;
        totals.carbsG += lineNutrition.carbsG;
        totals.fiberG += lineNutrition.fiberG;
        totals.sugarG += lineNutrition.sugarG;
        totals.sodiumMg += lineNutrition.sodiumMg;
        nutritionStatus = "computed";
        computedNutritionCount += 1;
        nutritionSourcesUsed.add(activeNut.sourceLabel);
      }

      const classification = classifyIngredientDietAndAllergens({
        name: dbIng?.name || supply.name,
        aliases: dbIng?.aliases ?? null,
        dietaryFlags: dbIng?.dietaryFlags ?? null,
        partOf: dbIng?.partOf ?? null,
        usdaFoodCategory: activeNut?.foodCategory ?? null,
      });
      classifiedForRecipe.push({
        displayName: supply.name,
        classification,
      });

      const bestOffer = supply.offers?.[0];

      return {
        inputName: supply.name,
        canonicalId: dbIng?.id ?? supply.identifier ?? null,
        canonicalName: dbIng?.name ?? null,
        quantity: { value: qtyVal, unit: qtyUnit },
        gramsEquivalent: gramsConv.grams !== null ? round1(gramsConv.grams) : null,
        conversionPath: gramsConv.conversionPath,
        nutritionStatus,
        nutritionSource: activeNut?.source ?? null,
        nutritionSourceLabel: activeNut?.sourceLabel ?? null,
        availableNutritionSources: nutritionBundle.availableNutritionSources,
        nutrition: lineNutrition,
        containsAllergens: classification.containsAllergens,
        ...(includePricing
          ? {
              pricing: bestOffer
                ? {
                    status: supply.status || "priced",
                    store: bestOffer.seller?.name ?? null,
                    productName: bestOffer.itemOffered?.name ?? null,
                    recipeCostLkr: bestOffer.recipeCost ?? null,
                    basketCostLkr: bestOffer.basketCost ?? bestOffer.price ?? null,
                  }
                : { status: supply.status || "unpriced" },
            }
          : {}),
      };
    });

    const totalRounded = {
      caloriesKcal: round1(totals.caloriesKcal),
      proteinG: round1(totals.proteinG),
      fatG: round1(totals.fatG),
      carbsG: round1(totals.carbsG),
      fiberG: round1(totals.fiberG),
      sugarG: round1(totals.sugarG),
      sodiumMg: round1(totals.sodiumMg),
    };

    const perServing = {
      caloriesKcal: round1(totals.caloriesKcal / servings),
      proteinG: round1(totals.proteinG / servings),
      fatG: round1(totals.fatG / servings),
      carbsG: round1(totals.carbsG / servings),
      fiberG: round1(totals.fiberG / servings),
      sugarG: round1(totals.sugarG / servings),
      sodiumMg: round1(totals.sodiumMg / servings),
    };

    const dailyValuesPct = {
      calories: Math.round((perServing.caloriesKcal / DAILY_VALUES.caloriesKcal) * 100),
      protein: Math.round((perServing.proteinG / DAILY_VALUES.proteinG) * 100),
      fat: Math.round((perServing.fatG / DAILY_VALUES.fatG) * 100),
      carbs: Math.round((perServing.carbsG / DAILY_VALUES.carbsG) * 100),
      fiber: Math.round((perServing.fiberG / DAILY_VALUES.fiberG) * 100),
      sugar: Math.round((perServing.sugarG / DAILY_VALUES.sugarG) * 100),
      sodium: Math.round((perServing.sodiumMg / DAILY_VALUES.sodiumMg) * 100),
    };

    const dietAndAllergens = classifyRecipeDietAndAllergens(
      classifiedForRecipe,
      perServing,
    );

    const nutritionCoveragePct = Math.round(
      (computedNutritionCount / analyzedIngredients.length) * 100,
    );

    const pricingSummary = includePricing
      ? {
          currency: pricedRecipe.offers?.priceCurrency || "LKR",
          totalRecipeCost: pricedRecipe.offers?.lowPrice ?? null,
          costPerServing:
            typeof pricedRecipe.offers?.lowPrice === "number"
              ? round1(pricedRecipe.offers.lowPrice / servings)
              : null,
          totalBasketCost: pricedRecipe.offers?.highPrice ?? null,
          storeBreakdown: pricedRecipe.storeBreakdown ?? {},
        }
      : null;

    return {
      name: recipeName,
      servings,
      image: imageUrl ?? null,
      nutrition: {
        coveragePct: nutritionCoveragePct,
        computedIngredients: computedNutritionCount,
        totalIngredients: analyzedIngredients.length,
        sourcesUsed: Array.from(nutritionSourcesUsed),
        total: totalRounded,
        perServing,
        dailyValuesPct,
      },
      dietAndAllergens,
      ...(includePricing ? { pricing: pricingSummary } : {}),
      ingredients: analyzedIngredients,
    };
  }
}
