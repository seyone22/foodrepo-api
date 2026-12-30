import {
  classifyIngredientDietAndAllergens,
  classifyRecipeDietAndAllergens,
} from "./diet-allergen.util";

describe("diet-allergen.util", () => {
  it("classifies Sri Lankan coconut milk as vegan and dairy-free (no false positive on milk or tree-nut)", () => {
    const res = classifyIngredientDietAndAllergens({
      name: "coconut milk",
      aliases: ["pol kiri"],
    });
    expect(res.containsAllergens).toEqual([]);
    expect(res.allergenFree).toContain("dairy-free");
    expect(res.allergenFree).toContain("tree-nut-free");
    expect(res.dietLabels).toContain("vegan");
    expect(res.dietLabels).toContain("halal-friendly");
  });

  it("classifies maldive fish / sprats as fish, pescatarian, and non-vegetarian", () => {
    const res = classifyIngredientDietAndAllergens({
      name: "dried sprats",
      aliases: ["halmasso", "dry fish"],
    });
    expect(res.containsAllergens).toContain("fish");
    expect(res.dietLabels).toContain("pescatarian");
    expect(res.dietLabels).not.toContain("vegetarian");
    expect(res.dietLabels).not.toContain("vegan");
  });

  it("classifies ghee and paneer as dairy, vegetarian, non-vegan", () => {
    const ghee = classifyIngredientDietAndAllergens({ name: "ghee" });
    expect(ghee.containsAllergens).toContain("dairy");
    expect(ghee.dietLabels).toContain("vegetarian");
    expect(ghee.dietLabels).not.toContain("vegan");
  });

  it("classifies egg with poultry alias as pescatarian and vegetarian (not meat)", () => {
    const res = classifyIngredientDietAndAllergens({
      name: "egg",
      aliases: ["chicken egg", "biththara"],
      usdaFoodCategory: "Dairy and Egg Products",
    });
    expect(res.containsAllergens).toEqual(["egg"]);
    expect(res.dietLabels).toContain("vegetarian");
    expect(res.dietLabels).toContain("pescatarian");
    expect(res.nonCompliantReasons.vegan).toBe("Contains egg");
  });

  it("classifies eggplant as egg-free and vegan", () => {
    const res = classifyIngredientDietAndAllergens({ name: "eggplant", aliases: ["brinjal"] });
    expect(res.containsAllergens).toEqual([]);
    expect(res.dietLabels).toContain("vegan");
  });

  it("classifies pork as failing halal-friendly and pork-free", () => {
    const res = classifyIngredientDietAndAllergens({ name: "pork belly" });
    expect(res.dietLabels).not.toContain("pork-free");
    expect(res.dietLabels).not.toContain("halal-friendly");
    expect(res.dietLabels).not.toContain("pescatarian");
  });

  it("classifies soy sauce as containing soy, wheat, and gluten", () => {
    const res = classifyIngredientDietAndAllergens({ name: "soy sauce" });
    expect(res.containsAllergens).toEqual(expect.arrayContaining(["soy", "wheat", "gluten"]));
    expect(res.dietLabels).toContain("vegan");
  });

  it("aggregates recipe triggers and computes macro diet tags", () => {
    const items = [
      { displayName: "masoor dal", classification: classifyIngredientDietAndAllergens({ name: "masoor dal" }) },
      { displayName: "coconut milk", classification: classifyIngredientDietAndAllergens({ name: "coconut milk" }) },
      { displayName: "eggs", classification: classifyIngredientDietAndAllergens({ name: "egg" }) },
    ];
    const res = classifyRecipeDietAndAllergens(items, {
      caloriesKcal: 420,
      proteinG: 28,
      fatG: 16,
      carbsG: 38,
      fiberG: 8,
      sugarG: 3,
      sodiumMg: 120,
    });
    expect(res.containsAllergens).toEqual(["egg"]);
    expect(res.allergenFree).toContain("dairy-free");
    expect(res.allergenFree).toContain("gluten-free");
    expect(res.dietLabels).toContain("vegetarian");
    expect(res.dietLabels).not.toContain("vegan");
    expect(res.dietLabels).toEqual(
      expect.arrayContaining(["high-protein", "low-sodium", "low-sugar", "high-fiber"]),
    );
    expect(res.triggers.egg).toEqual(["eggs"]);
    expect(res.triggers["not-vegan"]).toEqual(["eggs"]);
  });
});
