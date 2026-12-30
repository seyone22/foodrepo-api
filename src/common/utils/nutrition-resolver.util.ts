export const NUTRITION_PRECEDENCE = [
  "usda",
  "aseanfoods",
  "mri_sl",
  "ifct_2017",
] as const;

export type NutritionSource = (typeof NUTRITION_PRECEDENCE)[number];
export type RegionalNutritionSource = Exclude<NutritionSource, "usda">;

export const NUTRITION_SOURCE_LABELS: Record<NutritionSource, string> = {
  usda: "USDA FoodData Central",
  aseanfoods: "ASEANFOODS (SEA)",
  mri_sl: "MRI Sri Lanka FCT 2021",
  ifct_2017: "IFCT 2017 (India NIN)",
};

export const NUTRITION_SOURCE_SHORT_LABELS: Record<NutritionSource, string> = {
  usda: "USDA",
  aseanfoods: "ASEANFOODS",
  mri_sl: "MRI Sri Lanka",
  ifct_2017: "IFCT 2017",
};

export interface UsdaFoodRow {
  fdcId: number;
  description: string;
  foodCategory?: string | null;
  caloriesKcal?: number | null;
  proteinG?: number | null;
  fatG?: number | null;
  carbsG?: number | null;
  fiberG?: number | null;
  sodiumMg?: number | null;
  sugarG?: number | null;
}

export interface RegionalNutritionRow {
  id: string;
  source: string;
  sourceCode: string;
  description: string;
  localNames?: string[] | null;
  scientificName?: string | null;
  foodCategory?: string | null;
  region: string;
  caloriesKcal?: number | null;
  proteinG?: number | null;
  fatG?: number | null;
  carbsG?: number | null;
  fiberG?: number | null;
  sodiumMg?: number | null;
  sugarG?: number | null;
  ediblePortionPct?: number | null;
  moistureG?: number | null;
  calciumMg?: number | null;
  ironMg?: number | null;
  vitaminCMg?: number | null;
  citation?: string | null;
}

export interface ResolvedNutrition {
  source: NutritionSource;
  sourceLabel: string;
  shortLabel: string;
  sourceCode: string;
  fdcId: number | null;
  regionalNutritionId: string | null;
  description: string;
  foodCategory: string | null;
  region: string;
  caloriesKcal: number | null;
  proteinG: number | null;
  fatG: number | null;
  carbsG: number | null;
  fiberG: number | null;
  sodiumMg: number | null;
  sugarG: number | null;
  ediblePortionPct?: number | null;
  moistureG?: number | null;
  calciumMg?: number | null;
  ironMg?: number | null;
  vitaminCMg?: number | null;
  localNames?: string[] | null;
  scientificName?: string | null;
  citation?: string | null;
}

export interface NutritionBundle {
  nutrition: ResolvedNutrition | null;
  nutritionProfiles: Partial<Record<NutritionSource, ResolvedNutrition>>;
  availableNutritionSources: NutritionSource[];
}

export function isValidNutritionSource(s: string): s is NutritionSource {
  return (NUTRITION_PRECEDENCE as readonly string[]).includes(s);
}

export function isValidRegionalNutritionSource(
  s: string,
): s is RegionalNutritionSource {
  return s === "aseanfoods" || s === "mri_sl" || s === "ifct_2017";
}

export function normalizeUsdaRow(row: UsdaFoodRow): ResolvedNutrition {
  return {
    source: "usda",
    sourceLabel: NUTRITION_SOURCE_LABELS.usda,
    shortLabel: NUTRITION_SOURCE_SHORT_LABELS.usda,
    sourceCode: String(row.fdcId),
    fdcId: row.fdcId,
    regionalNutritionId: null,
    description: row.description,
    foodCategory: row.foodCategory ?? null,
    region: "US",
    caloriesKcal: row.caloriesKcal ?? null,
    proteinG: row.proteinG ?? null,
    fatG: row.fatG ?? null,
    carbsG: row.carbsG ?? null,
    fiberG: row.fiberG ?? null,
    sodiumMg: row.sodiumMg ?? null,
    sugarG: row.sugarG ?? null,
  };
}

export function normalizeRegionalRow(
  row: RegionalNutritionRow,
): ResolvedNutrition | null {
  if (!isValidRegionalNutritionSource(row.source)) return null;
  return {
    source: row.source,
    sourceLabel: NUTRITION_SOURCE_LABELS[row.source],
    shortLabel: NUTRITION_SOURCE_SHORT_LABELS[row.source],
    sourceCode: row.sourceCode,
    fdcId: null,
    regionalNutritionId: row.id,
    description: row.description,
    foodCategory: row.foodCategory ?? null,
    region: row.region,
    caloriesKcal: row.caloriesKcal ?? null,
    proteinG: row.proteinG ?? null,
    fatG: row.fatG ?? null,
    carbsG: row.carbsG ?? null,
    fiberG: row.fiberG ?? null,
    sodiumMg: row.sodiumMg ?? null,
    sugarG: row.sugarG ?? null,
    ediblePortionPct: row.ediblePortionPct ?? null,
    moistureG: row.moistureG ?? null,
    calciumMg: row.calciumMg ?? null,
    ironMg: row.ironMg ?? null,
    vitaminCMg: row.vitaminCMg ?? null,
    localNames: row.localNames ?? null,
    scientificName: row.scientificName ?? null,
    citation: row.citation ?? null,
  };
}

/**
 * Builds the multi-source nutrition bundle for an ingredient.
 * Analytics precedence order: usda -> aseanfoods -> mri_sl -> ifct_2017
 * (optionally overridden when a caller explicitly specifies preferredSource).
 */
export function buildNutritionBundle(input: {
  usda?: UsdaFoodRow | null;
  regional?: RegionalNutritionRow[] | null;
  preferredSource?: NutritionSource | null;
}): NutritionBundle {
  const nutritionProfiles: Partial<Record<NutritionSource, ResolvedNutrition>> =
    {};

  if (input.usda) {
    nutritionProfiles.usda = normalizeUsdaRow(input.usda);
  }

  if (Array.isArray(input.regional)) {
    for (const row of input.regional) {
      const normalized = normalizeRegionalRow(row);
      if (normalized && !nutritionProfiles[normalized.source]) {
        nutritionProfiles[normalized.source] = normalized;
      }
    }
  }

  const availableNutritionSources: NutritionSource[] =
    NUTRITION_PRECEDENCE.filter((src) => Boolean(nutritionProfiles[src]));

  let primary: ResolvedNutrition | null = null;
  if (input.preferredSource && nutritionProfiles[input.preferredSource]) {
    primary = nutritionProfiles[input.preferredSource] ?? null;
  } else if (availableNutritionSources.length > 0) {
    primary = nutritionProfiles[availableNutritionSources[0]] ?? null;
  }

  return {
    nutrition: primary,
    nutritionProfiles,
    availableNutritionSources,
  };
}
