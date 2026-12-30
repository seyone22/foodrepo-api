// ---------------------------------------------------------------------------
// Shared Culinary Unit Conversion Utility
// Single source of truth for Recipe Pricing, GET /api/v1/ingredients/convert,
// and Recipe Nutrition Analysis (POST /api/v1/recipes/analyze).
// ---------------------------------------------------------------------------

export interface StandardizedQty {
  qty: number;
  unit: "g" | "ml" | "unit";
}

export function toBaseUnit(
  qty: number,
  rawUnit?: string,
  ingredientName?: string,
): StandardizedQty {
  const u = (rawUnit || "").toLowerCase().trim();
  const ingName = (ingredientName || "").toLowerCase().trim();

  // Mass -> grams
  if (["g", "gram", "grams", "gm", "gms"].includes(u)) {
    return { qty, unit: "g" };
  }
  if (["kg", "kilogram", "kilograms", "kilo", "kilos"].includes(u)) {
    return { qty: qty * 1000, unit: "g" };
  }
  if (["mg", "milligram", "milligrams"].includes(u)) {
    return { qty: qty / 1000, unit: "g" };
  }
  if (["lb", "lbs", "pound", "pounds"].includes(u)) {
    return { qty: qty * 453.59237, unit: "g" };
  }
  if (["oz", "ounce", "ounces"].includes(u)) {
    return { qty: qty * 28.34952, unit: "g" };
  }

  // Volume -> ml
  if (["ml", "milliliter", "milliliters", "millilitre", "millilitres"].includes(u)) {
    return { qty, unit: "ml" };
  }
  if (["l", "liter", "liters", "litre", "litres", "ltr", "ltrs"].includes(u)) {
    return { qty: qty * 1000, unit: "ml" };
  }
  if (["tbsp", "tbs", "tablespoon", "tablespoons", "tbsp."].includes(u)) {
    return { qty: qty * 15, unit: "ml" };
  }
  if (["tsp", "teaspoon", "teaspoons", "tsp."].includes(u)) {
    return { qty: qty * 5, unit: "ml" };
  }
  if (["cup", "cups", "c"].includes(u)) {
    return { qty: qty * 240, unit: "ml" };
  }
  if (["fl oz", "fl. oz", "floz", "fluid ounce", "fluid ounces"].includes(u)) {
    return { qty: qty * 29.5735, unit: "ml" };
  }
  if (["pint", "pints", "pt"].includes(u)) {
    return { qty: qty * 473.176, unit: "ml" };
  }
  if (["quart", "quarts", "qt"].includes(u)) {
    return { qty: qty * 946.353, unit: "ml" };
  }
  if (["gallon", "gallons", "gal"].includes(u)) {
    return { qty: qty * 3785.41, unit: "ml" };
  }

  // Culinary packaging containers -> grams or ml
  if (["can", "cans", "tin", "tins"].includes(u)) {
    if (ingName.includes("condensed milk")) {
      return { qty: qty * 390, unit: "g" };
    }
    if (ingName.includes("coconut milk")) {
      return { qty: qty * 400, unit: "ml" };
    }
    return { qty: qty * 425, unit: "g" };
  }
  if (["bunch", "bunches"].includes(u)) {
    return { qty: qty * 150, unit: "g" };
  }
  if (["pinch", "pinches", "dash", "dashes"].includes(u)) {
    return { qty: qty * 1, unit: "g" };
  }
  if (["packet", "packets", "pack", "packs", "pkg"].includes(u)) {
    return { qty: qty * 250, unit: "g" };
  }

  // Count / discrete units
  return { qty, unit: "unit" };
}

export function fromBaseUnit(
  baseQty: number,
  baseUnit: "g" | "ml" | "unit",
  targetUnit: string,
): { amount: number; canonicalTargetUnit: string } | null {
  const u = (targetUnit || "").toLowerCase().trim();

  if (baseUnit === "g") {
    if (["g", "gram", "grams", "gm", "gms"].includes(u)) return { amount: baseQty, canonicalTargetUnit: "g" };
    if (["kg", "kilogram", "kilograms", "kilo", "kilos"].includes(u)) return { amount: baseQty / 1000, canonicalTargetUnit: "kg" };
    if (["mg", "milligram", "milligrams"].includes(u)) return { amount: baseQty * 1000, canonicalTargetUnit: "mg" };
    if (["lb", "lbs", "pound", "pounds"].includes(u)) return { amount: baseQty / 453.59237, canonicalTargetUnit: "lb" };
    if (["oz", "ounce", "ounces"].includes(u)) return { amount: baseQty / 28.34952, canonicalTargetUnit: "oz" };
    return null;
  }

  if (baseUnit === "ml") {
    if (["ml", "milliliter", "milliliters", "millilitre", "millilitres"].includes(u)) return { amount: baseQty, canonicalTargetUnit: "ml" };
    if (["l", "liter", "liters", "litre", "litres", "ltr", "ltrs"].includes(u)) return { amount: baseQty / 1000, canonicalTargetUnit: "l" };
    if (["tbsp", "tbs", "tablespoon", "tablespoons", "tbsp."].includes(u)) return { amount: baseQty / 15, canonicalTargetUnit: "tbsp" };
    if (["tsp", "teaspoon", "teaspoons", "tsp."].includes(u)) return { amount: baseQty / 5, canonicalTargetUnit: "tsp" };
    if (["cup", "cups", "c"].includes(u)) return { amount: baseQty / 240, canonicalTargetUnit: "cup" };
    if (["fl oz", "fl. oz", "floz", "fluid ounce", "fluid ounces"].includes(u)) return { amount: baseQty / 29.5735, canonicalTargetUnit: "fl oz" };
    if (["pint", "pints", "pt"].includes(u)) return { amount: baseQty / 473.176, canonicalTargetUnit: "pint" };
    if (["quart", "quarts", "qt"].includes(u)) return { amount: baseQty / 946.353, canonicalTargetUnit: "quart" };
    if (["gallon", "gallons", "gal"].includes(u)) return { amount: baseQty / 3785.41, canonicalTargetUnit: "gallon" };
    return null;
  }

  // baseUnit === "unit"
  if (["unit", "units", "piece", "pieces", "pc", "pcs", "whole", "count", "item", "items", "egg", "eggs", "clove", "cloves"].includes(u)) {
    return { amount: baseQty, canonicalTargetUnit: u || "unit" };
  }
  return null;
}

export function getUnitDimension(rawUnit?: string, ingredientName?: string): "g" | "ml" | "unit" {
  return toBaseUnit(1, rawUnit, ingredientName).unit;
}

// ---------------------------------------------------------------------------
// Average Piece Weights (Grams) for Discrete Produce Items
// ---------------------------------------------------------------------------
export const AVERAGE_PIECE_WEIGHT_GRAMS: Record<string, number> = {
  apple: 180,
  apples: 180,
  lemon: 60,
  lemons: 60,
  lime: 45,
  limes: 45,
  orange: 150,
  oranges: 150,
  banana: 120,
  bananas: 120,
  egg: 50,
  eggs: 50,
  onion: 150,
  onions: 150,
  "red onion": 100,
  "big onion": 150,
  "green onion": 15,
  "green onions": 15,
  scallion: 15,
  scallions: 15,
  "spring onion": 15,
  "spring onions": 15,
  "onion leaf": 15,
  "onion leaves": 15,
  "shredded cheese": 113,
  "grated cheese": 100,
  potato: 170,
  potatoes: 170,
  tomato: 120,
  tomatoes: 120,
  garlic: 50,
  "garlic cloves": 5,
  "garlic clove": 5,
  "cloves of garlic": 5,
  "clove of garlic": 5,
  "clove garlic": 5,
  clove: 5,
  cloves: 5,
  carrot: 100,
  carrots: 100,
  cucumber: 200,
  cucumbers: 200,
  avocado: 200,
  avocados: 200,
  coconut: 600,
  coconuts: 600,
  bellpepper: 160,
  "bell pepper": 160,
  capsicum: 160,
  tortilla: 50,
  tortillas: 50,
  "tortilla wrap": 50,
  "tortilla wraps": 50,
  "flour tortilla": 50,
  "corn tortilla": 40,
  "tortilla chip": 50,
  "tortilla chips": 50,
  "nacho chip": 50,
  "nacho chips": 50,
  "corn chip": 50,
  "corn chips": 50,
};

const NON_WHOLE_DERIVATIVE_RE =
  /\b(milk|oil|cream|butter|flour|powder|sauce|paste|juice|syrup|vinegar|water|extract|essence|sugar|flakes|shredded|desiccated|dried|ground|canned)\b/i;

export function getProducePieceWeightGrams(ingredientName: string): number | null {
  const clean = (ingredientName || "").toLowerCase().trim();
  if (!clean) return null;
  if (AVERAGE_PIECE_WEIGHT_GRAMS[clean]) {
    return AVERAGE_PIECE_WEIGHT_GRAMS[clean];
  }
  // Never match whole-fruit/produce piece weights (e.g. coconut=600g) on liquid/processed derivatives (e.g. coconut milk/oil)
  if (NON_WHOLE_DERIVATIVE_RE.test(clean)) {
    return null;
  }
  const sortedEntries = Object.entries(AVERAGE_PIECE_WEIGHT_GRAMS).sort(
    (a, b) => b[0].length - a[0].length,
  );
  for (const [key, weight] of sortedEntries) {
    if (clean.includes(key)) {
      return weight;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Culinary Densities (Grams per Milliliter)
// ---------------------------------------------------------------------------
export const CULINARY_DENSITY_G_PER_ML: Record<string, number> = {
  salt: 1.2,
  "table salt": 1.2,
  "fine salt": 1.2,
  "cooking salt": 1.2,
  sugar: 0.85,
  "white sugar": 0.85,
  "brown sugar": 0.85,
  "light brown sugar": 0.85,
  "dark brown sugar": 0.85,
  "granulated sugar": 0.85,
  "powdered sugar": 0.56,
  "icing sugar": 0.56,
  flour: 0.55,
  "all purpose flour": 0.55,
  "all-purpose flour": 0.55,
  "plain flour": 0.55,
  "wheat flour": 0.55,
  cinnamon: 0.55,
  "ground cinnamon": 0.55,
  nutmeg: 0.5,
  "ground nutmeg": 0.5,
  ginger: 0.55,
  "ground ginger": 0.55,
  cloves: 0.5,
  "olive oil": 0.92,
  "coconut oil": 0.92,
  oil: 0.92,
  "vegetable oil": 0.92,
  honey: 1.42,
  milk: 1.03,
  "coconut milk": 0.98,
  "evaporated milk": 1.07,
  water: 1.0,
  butter: 0.96,
  rice: 0.85,
  "masoor dal": 0.82,
  "red lentil": 0.82,
  dhal: 0.82,
  "shredded cheese": 0.47,
  "grated cheese": 0.45,
  "dried oregano": 0.3,
  "fresh oregano": 0.2,
  oregano: 0.3,
  "dried thyme": 0.28,
  "fresh thyme": 0.25,
  "dried rosemary": 0.32,
  "fresh rosemary": 0.3,
  "dried basil": 0.28,
  "fresh basil": 0.2,
  "dried parsley": 0.16,
  "fresh parsley": 0.2,
  "tortilla chips": 0.2,
  "tortilla chip": 0.2,
  "nacho chips": 0.2,
  "corn chips": 0.25,
  tortilla: 0.5,
  "baking powder": 0.9,
  "double acting baking powder": 0.9,
  "baking soda": 1.0,
  "bicarbonate of soda": 1.0,
  "sodium bicarbonate": 1.0,
  "bicarbonate soda": 1.0,
  "corn syrup": 1.4,
  "light corn syrup": 1.4,
  "glucose syrup": 1.4,
  "gruyere cheese": 0.5,
  gruyere: 0.5,
  "swiss cheese": 0.5,
  "oyster sauce": 1.25,
  "soy sauce": 1.15,
  "fish sauce": 1.2,
  "worcestershire sauce": 1.15,
};

export function lookupFallbackDensity(ingredientName: string): number | null {
  const clean = (ingredientName || "").toLowerCase().trim();
  if (!clean) return null;
  if (CULINARY_DENSITY_G_PER_ML[clean]) {
    return CULINARY_DENSITY_G_PER_ML[clean];
  }
  const sortedEntries = Object.entries(CULINARY_DENSITY_G_PER_ML).sort(
    (a, b) => b[0].length - a[0].length,
  );
  for (const [key, density] of sortedEntries) {
    if (clean.includes(key)) {
      return density;
    }
  }
  return null;
}

export function getCulinaryDensity(ingredientName: string): number {
  return lookupFallbackDensity(ingredientName) ?? 1.0;
}

export interface ConvertQuantityInput {
  amount: number;
  fromUnit: string;
  toUnit: string;
  ingredientName?: string;
  densityGPerMl?: number | null;
  averageUnitWeightG?: number | null;
}

export type ConversionPath =
  | "direct"
  | "density_db"
  | "density_fallback"
  | "density_water_default"
  | "piece_weight_db"
  | "piece_weight_fallback"
  | "piece_weight_and_density";

export interface ConvertQuantityResult {
  sourceAmount: number;
  sourceUnit: string;
  targetAmount: number;
  targetUnit: string;
  gramsEquivalent: number | null;
  conversionPath: ConversionPath;
  densityUsedGPerMl: number | null;
  pieceWeightUsedG: number | null;
  answer: string;
}

function roundClean(n: number): number {
  return Math.round(n * 100) / 100;
}

function resolveDensity(
  ingredientName?: string,
  dbDensity?: number | null,
): { value: number; source: "density_db" | "density_fallback" | "density_water_default" } {
  if (typeof dbDensity === "number" && Number.isFinite(dbDensity) && dbDensity > 0) {
    return { value: dbDensity, source: "density_db" };
  }
  const fallback = ingredientName ? lookupFallbackDensity(ingredientName) : null;
  if (fallback !== null) {
    return { value: fallback, source: "density_fallback" };
  }
  return { value: 1.0, source: "density_water_default" };
}

function resolvePieceWeight(
  ingredientName?: string,
  dbWeightG?: number | null,
): { value: number; source: "piece_weight_db" | "piece_weight_fallback" } | null {
  if (typeof dbWeightG === "number" && Number.isFinite(dbWeightG) && dbWeightG > 0) {
    return { value: dbWeightG, source: "piece_weight_db" };
  }
  const fallback = ingredientName ? getProducePieceWeightGrams(ingredientName) : null;
  if (fallback !== null) {
    return { value: fallback, source: "piece_weight_fallback" };
  }
  return null;
}

/**
 * Converts a recipe quantity into grams (for USDA nutrition & cost normalization).
 */
export function convertToGrams(input: {
  amount: number;
  unit?: string;
  ingredientName?: string;
  densityGPerMl?: number | null;
  averageUnitWeightG?: number | null;
}): {
  grams: number | null;
  conversionPath: ConversionPath | "unconverted";
  densityUsedGPerMl: number | null;
  pieceWeightUsedG: number | null;
} {
  const base = toBaseUnit(input.amount, input.unit, input.ingredientName);
  if (base.unit === "g") {
    return {
      grams: base.qty,
      conversionPath: "direct",
      densityUsedGPerMl: null,
      pieceWeightUsedG: null,
    };
  }
  if (base.unit === "ml") {
    const density = resolveDensity(input.ingredientName, input.densityGPerMl);
    return {
      grams: base.qty * density.value,
      conversionPath: density.source,
      densityUsedGPerMl: density.value,
      pieceWeightUsedG: null,
    };
  }
  // Discrete count -> grams via piece weight
  const piece = resolvePieceWeight(input.ingredientName, input.averageUnitWeightG);
  if (!piece) {
    return {
      grams: null,
      conversionPath: "unconverted",
      densityUsedGPerMl: null,
      pieceWeightUsedG: null,
    };
  }
  return {
    grams: base.qty * piece.value,
    conversionPath: piece.source,
    densityUsedGPerMl: null,
    pieceWeightUsedG: piece.value,
  };
}

/**
 * General-purpose density- and piece-weight-aware kitchen unit converter.
 */
export function convertQuantity(input: ConvertQuantityInput): ConvertQuantityResult | null {
  const { amount, fromUnit, toUnit, ingredientName, densityGPerMl, averageUnitWeightG } = input;
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const srcBase = toBaseUnit(amount, fromUnit, ingredientName);
  const targetDim = getUnitDimension(toUnit, ingredientName);

  const label = ingredientName ? ` of ${ingredientName}` : "";

  // Case 1: Same dimension (mass->mass, vol->vol, unit->unit)
  if (srcBase.unit === targetDim) {
    const converted = fromBaseUnit(srcBase.qty, srcBase.unit, toUnit);
    if (!converted) return null;
    const rounded = roundClean(converted.amount);
    const gramsInfo = convertToGrams({
      amount,
      unit: fromUnit,
      ingredientName,
      densityGPerMl,
      averageUnitWeightG,
    });
    return {
      sourceAmount: amount,
      sourceUnit: fromUnit,
      targetAmount: rounded,
      targetUnit: converted.canonicalTargetUnit,
      gramsEquivalent: gramsInfo.grams !== null ? roundClean(gramsInfo.grams) : null,
      conversionPath: "direct",
      densityUsedGPerMl: gramsInfo.densityUsedGPerMl,
      pieceWeightUsedG: gramsInfo.pieceWeightUsedG,
      answer: `${amount} ${fromUnit}${label} translates to ${rounded} ${converted.canonicalTargetUnit}.`,
    };
  }

  // Case 2: Volume <-> Mass via density
  if (
    (srcBase.unit === "ml" && targetDim === "g") ||
    (srcBase.unit === "g" && targetDim === "ml")
  ) {
    const density = resolveDensity(ingredientName, densityGPerMl);
    const targetBaseQty =
      srcBase.unit === "ml" ? srcBase.qty * density.value : srcBase.qty / density.value;
    const converted = fromBaseUnit(targetBaseQty, targetDim, toUnit);
    if (!converted) return null;
    const rounded = roundClean(converted.amount);
    const gramsEq = srcBase.unit === "ml" ? targetBaseQty : srcBase.qty;
    return {
      sourceAmount: amount,
      sourceUnit: fromUnit,
      targetAmount: rounded,
      targetUnit: converted.canonicalTargetUnit,
      gramsEquivalent: roundClean(gramsEq),
      conversionPath: density.source,
      densityUsedGPerMl: density.value,
      pieceWeightUsedG: null,
      answer: `${amount} ${fromUnit}${label} translates to ${rounded} ${converted.canonicalTargetUnit} (using density ${density.value} g/ml).`,
    };
  }

  // Case 3: Discrete count <-> Mass via piece weight
  if (
    (srcBase.unit === "unit" && targetDim === "g") ||
    (srcBase.unit === "g" && targetDim === "unit")
  ) {
    const piece = resolvePieceWeight(ingredientName, averageUnitWeightG);
    if (!piece) return null;
    const targetBaseQty =
      srcBase.unit === "unit" ? srcBase.qty * piece.value : srcBase.qty / piece.value;
    const converted = fromBaseUnit(targetBaseQty, targetDim, toUnit);
    if (!converted) return null;
    const rounded = roundClean(converted.amount);
    const gramsEq = srcBase.unit === "unit" ? targetBaseQty : srcBase.qty;
    return {
      sourceAmount: amount,
      sourceUnit: fromUnit,
      targetAmount: rounded,
      targetUnit: converted.canonicalTargetUnit,
      gramsEquivalent: roundClean(gramsEq),
      conversionPath: piece.source,
      densityUsedGPerMl: null,
      pieceWeightUsedG: piece.value,
      answer: `${amount} ${fromUnit}${label} translates to ${rounded} ${converted.canonicalTargetUnit} (at ~${piece.value}g per unit).`,
    };
  }

  // Case 4: Discrete count <-> Volume via piece weight + density
  if (
    (srcBase.unit === "unit" && targetDim === "ml") ||
    (srcBase.unit === "ml" && targetDim === "unit")
  ) {
    const piece = resolvePieceWeight(ingredientName, averageUnitWeightG);
    if (!piece) return null;
    const density = resolveDensity(ingredientName, densityGPerMl);
    const grams =
      srcBase.unit === "unit" ? srcBase.qty * piece.value : srcBase.qty * density.value;
    const targetBaseQty =
      targetDim === "ml" ? grams / density.value : grams / piece.value;
    const converted = fromBaseUnit(targetBaseQty, targetDim, toUnit);
    if (!converted) return null;
    const rounded = roundClean(converted.amount);
    return {
      sourceAmount: amount,
      sourceUnit: fromUnit,
      targetAmount: rounded,
      targetUnit: converted.canonicalTargetUnit,
      gramsEquivalent: roundClean(grams),
      conversionPath: "piece_weight_and_density",
      densityUsedGPerMl: density.value,
      pieceWeightUsedG: piece.value,
      answer: `${amount} ${fromUnit}${label} translates to ${rounded} ${converted.canonicalTargetUnit} (at ~${piece.value}g/unit and ${density.value} g/ml).`,
    };
  }

  return null;
}
