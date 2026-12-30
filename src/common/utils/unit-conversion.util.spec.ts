import {
  convertQuantity,
  convertToGrams,
  toBaseUnit,
} from "./unit-conversion.util";

describe("unit-conversion.util", () => {
  it("converts mass to mass directly", () => {
    const res = convertQuantity({ amount: 2, fromUnit: "lb", toUnit: "g" });
    expect(res).not.toBeNull();
    expect(res!.targetAmount).toBeCloseTo(907.18, 1);
    expect(res!.targetUnit).toBe("g");
    expect(res!.conversionPath).toBe("direct");
  });

  it("converts volume to volume directly", () => {
    const res = convertQuantity({ amount: 2, fromUnit: "cup", toUnit: "ml" });
    expect(res).not.toBeNull();
    expect(res!.targetAmount).toBe(480);
    expect(res!.targetUnit).toBe("ml");
    expect(res!.conversionPath).toBe("direct");
  });

  it("converts volume to grams using DB density when provided", () => {
    const res = convertQuantity({
      amount: 2,
      fromUnit: "cup",
      toUnit: "g",
      ingredientName: "all-purpose flour",
      densityGPerMl: 0.5,
    });
    expect(res).not.toBeNull();
    expect(res!.targetAmount).toBe(240);
    expect(res!.conversionPath).toBe("density_db");
    expect(res!.densityUsedGPerMl).toBe(0.5);
  });

  it("falls back to culinary density table when DB density is null", () => {
    const res = convertQuantity({
      amount: 1,
      fromUnit: "cup",
      toUnit: "g",
      ingredientName: "white sugar",
      densityGPerMl: null,
    });
    expect(res).not.toBeNull();
    expect(res!.targetAmount).toBe(204);
    expect(res!.conversionPath).toBe("density_fallback");
  });

  it("converts discrete units to grams using DB averageUnitWeightG", () => {
    const res = convertQuantity({
      amount: 3,
      fromUnit: "unit",
      toUnit: "g",
      ingredientName: "egg",
      averageUnitWeightG: 55,
    });
    expect(res).not.toBeNull();
    expect(res!.targetAmount).toBe(165);
    expect(res!.conversionPath).toBe("piece_weight_db");
  });

  it("returns null when converting discrete count without piece weight", () => {
    const res = convertQuantity({
      amount: 2,
      fromUnit: "unit",
      toUnit: "g",
      ingredientName: "mystery exotic pod",
    });
    expect(res).toBeNull();
  });

  it("handles Sri Lankan coconut milk cans cleanly in toBaseUnit", () => {
    expect(toBaseUnit(1, "can", "coconut milk")).toEqual({ qty: 400, unit: "ml" });
    const g = convertToGrams({ amount: 1, unit: "can", ingredientName: "coconut milk" });
    expect(g.grams).toBeCloseTo(392, 1);
  });
});
