import {
  normalizeQuantityUnit,
  sanitizeProductName,
} from "./normalize-qty.util";

describe("sanitizeProductName", () => {
  it("decodes double-URL-encoded parentheses from Glomark slugs", () => {
    expect(
      sanitizeProductName("Stassen Organic Green Tea Bop1 %2528250g%2529"),
    ).toBe("Stassen Organic Green Tea Bop1 (250g)");
    expect(
      sanitizeProductName("Stassen Organic Black Tea Bopf Bags%25282gx25%2529"),
    ).toBe("Stassen Organic Black Tea Bopf Bags(2gx25)");
  });

  it("collapses excessive trailing whitespace from Keells feeds", () => {
    expect(
      sanitizeProductName(
        "Bogawantalawa Tea Unwinding Vanilla Bag 2G*20S       ",
      ),
    ).toBe("Bogawantalawa Tea Unwinding Vanilla Bag 2G*20S");
  });
});

describe("normalizeQuantityUnit", () => {
  it("parses double-URL-encoded Glomark weights accurately", () => {
    expect(
      normalizeQuantityUnit("Stassen Organic Green Tea Bop1 %2528250g%2529"),
    ).toEqual({ quantity: 250, unit: "g" });

    expect(
      normalizeQuantityUnit(
        "Stassen Organic Black Tea Bopf Bags%25282gx25%2529",
      ),
    ).toEqual({ quantity: 50, unit: "g" });
  });

  it("parses reverse multi-packs like 2G*20S and 6G*25S", () => {
    expect(
      normalizeQuantityUnit(
        "Bogawantalawa Tea Unwinding Vanilla Bag 2G*20S        ",
      ),
    ).toEqual({ quantity: 40, unit: "g" });

    expect(
      normalizeQuantityUnit(
        "Tealia Tea Flavoured Organic Chamomile Bag Box 2G*20S",
      ),
    ).toEqual({ quantity: 40, unit: "g" });
  });

  it("guards against truncated single-sachet weights in tea bag boxes", () => {
    expect(
      normalizeQuantityUnit("Dilmah Tea Flavoured Peach Bag Box 1.5G*"),
    ).toEqual({ quantity: 1, unit: "unit" });

    expect(
      normalizeQuantityUnit("Tealia Tea Flav Mango Island Tea Bags 2g"),
    ).toEqual({ quantity: 1, unit: "unit" });
  });

  it("prefers explicit total weight over count when both are present", () => {
    expect(
      normalizeQuantityUnit("Dilmah Green Tea+Moroccan Mint 20'S, 40G"),
    ).toEqual({ quantity: 40, unit: "g" });
  });

  it("parses count-only 's packs as unit instead of defaulting to 1 kg", () => {
    expect(normalizeQuantityUnit("TEA Bun, 2's")).toEqual({
      quantity: 2,
      unit: "unit",
    });
  });

  it("falls back to 1 unit (not 1 kg) when no unit is present", () => {
    expect(normalizeQuantityUnit("Assorted Gift Box")).toEqual({
      quantity: 1,
      unit: "unit",
    });
  });

  it("preserves existing egg, coconut, and Cargills UnitSize/UOM behavior", () => {
    expect(normalizeQuantityUnit("Farm Fresh Brown Eggs 10's")).toEqual({
      quantity: 10,
      unit: "unit",
    });

    expect(normalizeQuantityUnit("Fresh Coconut")).toEqual({
      quantity: 1,
      unit: "unit",
    });

    expect(
      normalizeQuantityUnit({
        name: "Zesta Tea Bags",
        UnitSize: "100",
        UOM: "PCS",
      }),
    ).toEqual({ quantity: 100, unit: "unit" });
  });

  it("extracts 1000g for Keells loose-weight items with raw.uom = KG", () => {
    expect(
      normalizeQuantityUnit({
        name: "Papaya",
        uom: "KG",
        minQty: 1.5,
        amount: 210,
      }),
    ).toEqual({ quantity: 1000, unit: "g" });

    expect(
      normalizeQuantityUnit({
        name: "Shark",
        uom: "KG",
        minQty: 0.5,
        amount: 2850,
      }),
    ).toEqual({ quantity: 1000, unit: "g" });
  });

  it("extracts exact gram weight for SPAR weighted variants (WT / <grams>)", () => {
    expect(
      normalizeQuantityUnit({
        title: "LADIES Fingers",
        variants: [{ title: "WT / 250", available: true, price: "40.00" }],
      }),
    ).toEqual({ quantity: 250, unit: "g" });

    expect(
      normalizeQuantityUnit({
        title: "CHICKEN Breast Boneless",
        variants: [{ title: "WT / 1000", available: true, price: "2450.00" }],
      }),
    ).toEqual({ quantity: 1000, unit: "g" });

    // Plain "WT" without gram divisor (e.g. gift hampers) must stay 1 unit
    expect(
      normalizeQuantityUnit({
        title: "Golden Glow, Hamper No 11",
        variants: [{ title: "WT", available: true, price: "15000.00" }],
      }),
    ).toEqual({ quantity: 1, unit: "unit" });

    // Non-WT SPAR branch codes (e.g. KY / 1000, GP / 1000, UP / 250)
    expect(
      normalizeQuantityUnit({
        title: "Mango Vilad",
        variants: [
          { title: "WT / 1000", available: false, price: "500.00" },
          { title: "KY / 1000", available: true, price: "500.00" },
        ],
      }),
    ).toEqual({ quantity: 1000, unit: "g" });
  });

  it("does not misclassify Pol Mango as a whole coconut", () => {
    expect(
      normalizeQuantityUnit({
        name: "Pol Mango",
        UnitSize: "1",
        UOM: "Kg",
      }),
    ).toEqual({ quantity: 1000, unit: "g" });
  });
});
