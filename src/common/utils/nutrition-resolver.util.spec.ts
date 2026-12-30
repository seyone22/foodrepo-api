import {
  buildNutritionBundle,
  NUTRITION_PRECEDENCE,
  type RegionalNutritionRow,
  type UsdaFoodRow,
} from "./nutrition-resolver.util";

const SAMPLE_USDA: UsdaFoodRow = {
  fdcId: 169761,
  description: "Wheat flour, white, all-purpose",
  foodCategory: "Cereal Grains and Pasta",
  caloriesKcal: 364,
  proteinG: 10.3,
  fatG: 1.0,
  carbsG: 76.3,
  fiberG: 2.7,
  sodiumMg: 2,
  sugarG: 0.3,
};

const SAMPLE_ASEAN: RegionalNutritionRow = {
  id: "00000000-0000-0000-0000-000000000001",
  source: "aseanfoods",
  sourceCode: "ASE-010",
  description: "Wheat flour, refined (ASEAN)",
  region: "SEA",
  caloriesKcal: 358,
  proteinG: 10.8,
  fatG: 1.1,
  carbsG: 74.9,
  fiberG: 2.5,
  ediblePortionPct: 100,
};

const SAMPLE_MRI: RegionalNutritionRow = {
  id: "00000000-0000-0000-0000-000000000002",
  source: "mri_sl",
  sourceCode: "LK-005",
  description: "Wheat flour (Sri Lanka MRI)",
  region: "LK",
  caloriesKcal: 352,
  proteinG: 11.0,
  fatG: 0.9,
  carbsG: 73.5,
  fiberG: 2.4,
  ediblePortionPct: 100,
};

const SAMPLE_IFCT: RegionalNutritionRow = {
  id: "00000000-0000-0000-0000-000000000003",
  source: "ifct_2017",
  sourceCode: "A020",
  description: "Wheat flour, refined (IFCT)",
  region: "IN",
  caloriesKcal: 351,
  proteinG: 10.4,
  fatG: 0.8,
  carbsG: 74.2,
  fiberG: 2.8,
};

describe("nutrition-resolver.util", () => {
  it("enforces exact analytics precedence: usda -> aseanfoods -> mri_sl -> ifct_2017", () => {
    expect(NUTRITION_PRECEDENCE).toEqual([
      "usda",
      "aseanfoods",
      "mri_sl",
      "ifct_2017",
    ]);

    const allFour = buildNutritionBundle({
      usda: SAMPLE_USDA,
      regional: [SAMPLE_IFCT, SAMPLE_MRI, SAMPLE_ASEAN],
    });
    expect(allFour.nutrition?.source).toBe("usda");
    expect(allFour.availableNutritionSources).toEqual([
      "usda",
      "aseanfoods",
      "mri_sl",
      "ifct_2017",
    ]);
    expect(Object.keys(allFour.nutritionProfiles)).toHaveLength(4);
    expect(allFour.nutritionProfiles.mri_sl?.caloriesKcal).toBe(352);
  });

  it("falls back to aseanfoods -> mri_sl -> ifct_2017 when higher sources are missing", () => {
    const noUsda = buildNutritionBundle({
      usda: null,
      regional: [SAMPLE_IFCT, SAMPLE_MRI, SAMPLE_ASEAN],
    });
    expect(noUsda.nutrition?.source).toBe("aseanfoods");

    const mriAndIfct = buildNutritionBundle({
      usda: null,
      regional: [SAMPLE_IFCT, SAMPLE_MRI],
    });
    expect(mriAndIfct.nutrition?.source).toBe("mri_sl");

    const ifctOnly = buildNutritionBundle({
      usda: null,
      regional: [SAMPLE_IFCT],
    });
    expect(ifctOnly.nutrition?.source).toBe("ifct_2017");
  });

  it("honors explicit preferredSource when present", () => {
    const bundle = buildNutritionBundle({
      usda: SAMPLE_USDA,
      regional: [SAMPLE_MRI, SAMPLE_IFCT],
      preferredSource: "mri_sl",
    });
    expect(bundle.nutrition?.source).toBe("mri_sl");
    expect(bundle.nutritionProfiles.usda?.fdcId).toBe(169761);
  });

  it("returns null nutrition and empty collections when nothing is mapped", () => {
    const empty = buildNutritionBundle({ usda: null, regional: [] });
    expect(empty.nutrition).toBeNull();
    expect(empty.availableNutritionSources).toEqual([]);
    expect(empty.nutritionProfiles).toEqual({});
  });
});
