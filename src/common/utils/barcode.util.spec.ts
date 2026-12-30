import {
  extractValidBarcode,
  getGs1CountryHint,
  isValidGs1CheckDigit,
  normalizeBarcode,
} from "./barcode.util";

describe("barcode.util", () => {
  it("validates GS1 Mod-10 check digits across EAN-13, UPC-A, EAN-8, GTIN-14", () => {
    expect(isValidGs1CheckDigit("3017620422003")).toBe(true); // Nutella EAN-13
    expect(isValidGs1CheckDigit("3017620422004")).toBe(false);
    expect(isValidGs1CheckDigit("036000291452")).toBe(true); // UPC-A
    expect(isValidGs1CheckDigit("96385074")).toBe(true); // EAN-8
    expect(isValidGs1CheckDigit("03017620422003")).toBe(true); // GTIN-14
  });

  it("normalizes UPC-A 12-digit to 0-padded EAN-13 and generates lookup candidates", () => {
    const res = normalizeBarcode("036000-291452");
    expect(res).not.toBeNull();
    expect(res?.format).toBe("UPC-A");
    expect(res?.canonical).toBe("0036000291452");
    expect(res?.checkDigitValid).toBe(true);
    expect(res?.candidates).toEqual(
      expect.arrayContaining(["036000291452", "0036000291452"]),
    );
    expect(res?.gs1Region).toBe("United States & Canada");
  });

  it("detects Sri Lanka (479), India (890), Singapore (888), Malaysia (955) GS1 prefixes", () => {
    expect(getGs1CountryHint("4791000000006")).toBe("Sri Lanka");
    expect(getGs1CountryHint("8901058851434")).toBe("India");
    expect(getGs1CountryHint("8888002000018")).toBe("Singapore");
    expect(getGs1CountryHint("9556001000010")).toBe("Malaysia");
  });

  it("rejects non-barcode inputs and repeated dummy digits", () => {
    expect(normalizeBarcode("abc123")).toBeNull();
    expect(normalizeBarcode("12345")).toBeNull();
    expect(extractValidBarcode("0000000000000")).toBeNull();
    expect(extractValidBarcode("4792024001234")).toBe("4792024001234");
    expect(extractValidBarcode("96385074")).toBe("96385074");
  });
});
