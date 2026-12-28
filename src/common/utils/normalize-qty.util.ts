// utils/normalizeQuantityUnit.ts

export interface NormalizedQtyUnit {
  quantity: number;
  unit: string;
}

/**
 * Decodes single- or double-URL-encoded sequences (e.g. %2528250g%2529 -> (250g))
 * and collapses excessive whitespace so quantity regexes never glue encoded digits onto weights.
 */
export function sanitizeProductName(rawName: string): string {
  let cleaned = String(rawName || "");
  for (let i = 0; i < 3; i++) {
    if (!/%[0-9a-fA-F]{2}/.test(cleaned)) break;
    try {
      const decoded = decodeURIComponent(cleaned);
      if (decoded === cleaned) break;
      cleaned = decoded;
    } catch {
      // Handle partial/malformed percent-encoding by decoding common sequences safely
      const partial = cleaned
        .replace(/%25/g, "%")
        .replace(/%28/gi, "(")
        .replace(/%29/gi, ")")
        .replace(/%20/gi, " ");
      if (partial === cleaned) break;
      cleaned = partial;
    }
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

/**
 * Extracts meaningful quantity and unit from raw supermarket product data.
 * Handles broken feeds like Keells: "NO" units, missing units, 0.4 KG, quantities in name, and multi-packs.
 * Supports store-specific structured metadata such as Cargills UnitSize and UOM.
 * Normalizes all weights to grams, volumes to milliliters, and units to "unit" for pieces.
 */
export function normalizeQuantityUnit(raw: any): NormalizedQtyUnit {
  let quantity = 1;
  let unit = typeof raw === "object" && raw?.unit ? raw.unit.toLowerCase() : "";

  const nameStr =
    typeof raw === "string"
      ? raw
      : raw?.name || raw?.title || raw?.ItemName;

  if (!nameStr) {
    throw new Error(
      `Missing name or title in raw object! Received:\n${JSON.stringify(raw, null, 2)}`,
    );
  }

  const name = sanitizeProductName(nameStr)
    .toLowerCase()
    // Normalize European decimal commas before weight/volume units (e.g. "1,7kg" -> "1.7kg", "1,5l" -> "1.5l")
    .replace(/(\d),(\d+)\s*(g|kg|ml|l|ltrs?)\b/gi, "$1.$2$3");

  // Dedicated normalization for whole poultry eggs (loose & multi-packs)
  const isNonWholeEggProduct =
    /\b(noodles?|pasta|spaghetti|powder|seasoning|crisps?|chips?|shampoo|biscuit|cookie|cracker|mayo|mayonnaise|sauce|colour|coloring)\b/i.test(
      name,
    );
  const isEggProduct = /\beggs?\b/i.test(name) && !isNonWholeEggProduct;
  if (isEggProduct) {
    const eggCountMatch =
      name.match(/\b(30|15|12|10|6)\s*(?:'s|s|pack|pkt|pcs)\b/i) ||
      name.match(/\b(?:pack|pkt)\s*of\s*(30|15|12|10|6)\b/i) ||
      name.match(/\b(30|15|12|10|6)\b/);

    if (eggCountMatch) {
      return { quantity: parseInt(eggCountMatch[1], 10), unit: "unit" };
    }

    if (/\bbulk\b/i.test(name) || raw?.uom === "NO" || raw?.uom === "EA") {
      return { quantity: 1, unit: "unit" };
    }

    const rawUnitSize = raw?.UnitSize ? parseInt(raw.UnitSize, 10) : null;
    if (rawUnitSize && rawUnitSize > 1) {
      return { quantity: rawUnitSize, unit: "unit" };
    }

    return { quantity: 10, unit: "unit" };
  }

  // Dedicated normalization for whole coconuts (pol, thambili)
  const isNonWholeCoconutProduct =
    /\b(oil|milk|powder|cream|flour|sugar|treacle|vinegar|water|nectar|aminos|honey|syrup|butter|spread|jaggery|paste|scraped|grated|shredded|desiccated|sambol|chutney|chips?|biscuit|cookie|chocolate|toffee|soap|shampoo|lotion|scrub|conditioner|scraper|shell|charcoal|mango|amba|roti|kiri|pani|cake|mellun|mallung)\b/i.test(
      name,
    );
  const isWholeCoconut =
    /\b(coconuts?|pol|thambili)\b/i.test(name) && !isNonWholeCoconutProduct;
  if (isWholeCoconut) {
    const packMatch =
      name.match(/\b(?:pack|pkt)\s*of\s*(\d+)\b/i) ||
      name.match(/\b(\d+)\s*(?:'s|s|pack|pkt|pcs)\b/i);
    if (packMatch) {
      return { quantity: parseInt(packMatch[1], 10), unit: "unit" };
    }

    const rawUnitSize = raw?.UnitSize ? parseInt(raw.UnitSize, 10) : null;
    if (rawUnitSize && rawUnitSize > 1) {
      return { quantity: rawUnitSize, unit: "unit" };
    }

    return { quantity: 1, unit: "unit" };
  }

  // Handle multi-packs in title, e.g., "2x400g", "6 pack of 330ml"
  const multiPackMatch = name.match(
    /(?<![\d.])(\d+)\s*[xX*]\s*(\d+(?:\.\d+)?)\s*(g|kg|ml|l)\b/i,
  );
  if (multiPackMatch) {
    const packCount = parseFloat(multiPackMatch[1]);
    const packQty = parseFloat(multiPackMatch[2]);
    const packUnit = multiPackMatch[3].toLowerCase();

    switch (packUnit) {
      case "g":
        quantity = packCount * packQty;
        unit = "g";
        break;
      case "kg":
        quantity = packCount * packQty * 1000;
        unit = "g";
        break;
      case "ml":
        quantity = packCount * packQty;
        unit = "ml";
        break;
      case "l":
        quantity = packCount * packQty * 1000;
        unit = "ml";
        break;
      default:
        quantity = packCount * packQty;
        unit = packUnit;
    }
    return { quantity, unit };
  }

  // Handle reverse multi-packs in title, e.g., "6G*25S", "2g*20 tea bags", "100g x 4", "2gx25"
  const reverseMultiPackMatch = name.match(
    /(?<![\d.])(\d+(?:\.\d+)?)\s*(g|kg|ml|l)\s*[xX*]\s*(\d+)(?:\s*(?:'s|s|pcs?|pkts?|bags?|sachets?))?\b/i,
  );
  if (reverseMultiPackMatch) {
    const packQty = parseFloat(reverseMultiPackMatch[1]);
    const packUnit = reverseMultiPackMatch[2].toLowerCase();
    const packCount = parseFloat(reverseMultiPackMatch[3]);

    switch (packUnit) {
      case "g":
        quantity = packCount * packQty;
        unit = "g";
        break;
      case "kg":
        quantity = packCount * packQty * 1000;
        unit = "g";
        break;
      case "ml":
        quantity = packCount * packQty;
        unit = "ml";
        break;
      case "l":
        quantity = packCount * packQty * 1000;
        unit = "ml";
        break;
      default:
        quantity = packCount * packQty;
        unit = packUnit;
    }
    return { quantity, unit };
  }

  // Handle simple explicit quantity in name, e.g., "400g", "1kg", "500ml"
  // Iterate all matches so nutritional claims like "0g Cholesterol 1Kg" or "0g Sugar 500ml"
  // are skipped in favor of the actual package weight/volume.
  const qtyMatches = name.matchAll(
    /(?<![\d.])(\d+(?:\.\d+)?)\s*(g|kg|ml|l|ltrs?|pack|pcs|piece|bottle|bag)\b/gi,
  );
  for (const qtyMatch of qtyMatches) {
    const parsedQty = parseFloat(qtyMatch[1]);
    const parsedUnit = qtyMatch[2].toLowerCase();

    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      continue;
    }

    // Guard against truncated multi-bag/sachet titles (e.g. Keells "Bag Box 1.5G*" or "Tea Bags 2g")
    // where only a single-sachet weight (< 5g) survived truncation and the bag count was cut off.
    const isTruncatedSachetBox =
      parsedUnit === "g" &&
      parsedQty < 5 &&
      (/\b(?:bags?|sachets?|box|pkts?)\b/i.test(name) ||
        /\d+(?:\.\d+)?\s*g\s*[*xX]\s*$/i.test(name));

    if (!isTruncatedSachetBox) {
      switch (parsedUnit) {
        case "g":
          quantity = parsedQty;
          unit = "g";
          break;
        case "kg":
          quantity = parsedQty * 1000;
          unit = "g";
          break;
        case "ml":
          quantity = parsedQty;
          unit = "ml";
          break;
        case "l":
        case "ltr":
        case "ltrs":
          quantity = parsedQty * 1000;
          unit = "ml";
          break;
        case "pack":
        case "pcs":
        case "piece":
        case "bottle":
        case "bag":
          quantity = parsedQty;
          unit = "unit";
          break;
        default:
          quantity = parsedQty;
          unit = parsedUnit;
      }
      return { quantity, unit };
    }
  }

  // General count-only packs like "2's", "6's", "25's" (only after weight/volume checks)
  const countPackMatch = name.match(/(?<![\d.])(\d+)\s*'s\b/i);
  if (countPackMatch) {
    return { quantity: parseInt(countPackMatch[1], 10), unit: "unit" };
  }

  // Structured store metadata check (e.g. Cargills UnitSize and UOM)
  // When the item name has no weight substring, use explicit backend attributes.
  if (typeof raw === "object" && raw !== null) {
    const rawUnitSize = raw.UnitSize !== undefined && raw.UnitSize !== null ? parseFloat(raw.UnitSize) : null;
    const rawUom = raw.UOM ? String(raw.UOM).toLowerCase().trim() : "";

    if (rawUnitSize && !isNaN(rawUnitSize) && rawUnitSize > 0 && rawUom) {
      switch (rawUom) {
        case "g":
        case "gr":
          return { quantity: rawUnitSize, unit: "g" };
        case "kg":
          return { quantity: rawUnitSize * 1000, unit: "g" };
        case "ml":
          return { quantity: rawUnitSize, unit: "ml" };
        case "l":
        case "lt":
          return { quantity: rawUnitSize * 1000, unit: "ml" };
        case "pcs":
        case "pc":
        case "each":
        case "s":
        case "pkt":
          return { quantity: rawUnitSize, unit: "unit" };
        default:
          return { quantity: rawUnitSize, unit: rawUom };
      }
    }

    // Structured Keells UOM check (e.g. raw.uom = "KG" for loose-weight produce, meat, fish, and bulk staples)
    // Keells' item.amount is always quoted per 1 KG when uom === "KG" (minQty is only the cart step size).
    const rawLowerUom =
      typeof raw.uom === "string" ? raw.uom.toLowerCase().trim() : "";
    if (rawLowerUom === "kg") {
      return { quantity: 1000, unit: "g" };
    }
    if (rawLowerUom === "l" || rawLowerUom === "lt") {
      return { quantity: 1000, unit: "ml" };
    }

    // Structured SPAR Shopify weighted variant check (e.g. variant.title = "WT / 1000", "GP / 1000", "KY / 500", "UP / 250")
    // SPAR prefixes weighted variants with a 2-3 letter store branch code (WT, GP, KY, KB, MB, NG, SD, TG, UP, GL, PY, KD, KU).
    if (Array.isArray(raw.variants) && raw.variants.length > 0) {
      const activeVariant =
        raw.variants.find((v: any) => v?.available) || raw.variants[0];
      const variantTitle =
        typeof activeVariant?.title === "string"
          ? activeVariant.title.trim()
          : "";
      const wtMatch = variantTitle.match(/^[A-Z]{2,3}\s*\/\s*(\d+(?:\.\d+)?)$/);
      if (wtMatch) {
        const wtGrams = parseFloat(wtMatch[1]);
        if (!isNaN(wtGrams) && wtGrams > 0) {
          return { quantity: wtGrams, unit: "g" };
        }
      }
    }

    // Fallback: Check raw.SearchTerm for embedded package size patterns (e.g. ",250g,", "- 500g")
    const searchTerm = raw.SearchTerm || raw.search_terms;
    if (typeof searchTerm === "string" && searchTerm.trim()) {
      const termMatch = searchTerm.match(
        /(?:^|[,\s\-_])(\d+(?:\.\d+)?)\s*(g|kg|ml|l|ltrs?|pcs?|each)(?:$|[,\s\-_])/i,
      );
      if (termMatch) {
        const parsedTermQty = parseFloat(termMatch[1]);
        const parsedTermUnit = termMatch[2].toLowerCase();

        switch (parsedTermUnit) {
          case "g":
            return { quantity: parsedTermQty, unit: "g" };
          case "kg":
            return { quantity: parsedTermQty * 1000, unit: "g" };
          case "ml":
            return { quantity: parsedTermQty, unit: "ml" };
          case "l":
          case "ltr":
          case "ltrs":
            return { quantity: parsedTermQty * 1000, unit: "ml" };
          case "pc":
          case "pcs":
          case "each":
            return { quantity: parsedTermQty, unit: "unit" };
        }
      }
    }
  }

  // Heuristics for broken or structured fields
  if (raw?.quantity && typeof raw.quantity === "number" && raw.quantity > 0) {
    if (unit === "kg") {
      quantity = raw.quantity * 1000;
      unit = "g";
    } else if (unit === "l" || unit === "lt") {
      quantity = raw.quantity * 1000;
      unit = "ml";
    } else if (unit === "g" || unit === "ml") {
      quantity = raw.quantity;
    } else if (unit === "no" || unit === "ea" || unit === "unit" || unit === "pcs") {
      quantity = raw.quantity;
      unit = "unit";
    } else if (!unit || unit === "") {
      quantity = raw.quantity * 1000;
      unit = "g";
    }
  } else if (unit === "no" || unit === "ea") {
    quantity = 1;
    unit = "unit";
  }

  // Fallback for completely missing or empty unit: treat as 1 unit rather than fabricating 1 kg
  if (!unit || unit === "") {
    unit = "unit";
    quantity = quantity || 1;
  }

  return { quantity, unit };
}

/**
 * Normalizes various price formats to a clean number (double).
 */
export function normalizePrice(raw: any): number {
  if (raw == null) return 0;

  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.round(raw * 100) / 100;
  }

  // Extract only the first numeric price token so multi-price strings
  // (e.g. OpenCart "₨ 250.20 ₨ 278.00") never concatenate into "250.20278.00".
  const match = String(raw).match(/\d[\d,]*(?:\.\d+)?/);
  if (!match) {
    console.warn(`normalizePrice: failed to parse price from "${raw}"`);
    return 0;
  }

  const parsed = parseFloat(match[0].replace(/,/g, ""));

  if (!Number.isFinite(parsed)) {
    console.warn(`normalizePrice: failed to parse price from "${raw}"`);
    return 0;
  }

  return Math.round(parsed * 100) / 100;
}
