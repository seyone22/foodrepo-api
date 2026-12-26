import { desc, eq, inArray, sql } from "drizzle-orm";
import type {
  AggregateOffer,
  HowToSupply,
  Offer,
  PricingStrategy,
  RecipePricingOptions,
  SchemaOrgRecipe,
  StoreBreakdown,
} from "./dto/recipePricing.dto";
import { db } from "@/database/database.module";
import { normalizeQuantityUnit } from "@/common/utils/normalize-qty.util";
import {
  ingredients,
  mappings,
  priceHistories,
  priceSources,
  products,
} from "@/database/schema";
import { toPgId } from "@/common/utils/uuid.util";
import {
  GraphTraversalService,
  type TraversalResolution,
} from "../graph/graph-traversal.service";
import {
  isNonFoodIngredientQuery,
  isPantryStaple,
  normalizeIngredientQueries,
  scoreProductRelevance,
} from "./recipe-matching.util";
import { aggregateSkuQuantities } from "./recipe-cart.util";
import { getExpensiveStrategyScore } from "./recipe-pricing.util";

// ---------------------------------------------------------------------------
// Unit Conversion Helpers
// ---------------------------------------------------------------------------

interface StandardizedQty {
  qty: number;
  unit: "g" | "ml" | "unit";
}

function toBaseUnit(
  qty: number,
  rawUnit?: string,
  ingredientName?: string,
): StandardizedQty {
  const u = (rawUnit || "").toLowerCase().trim();
  const ingName = (ingredientName || "").toLowerCase().trim();

  // Mass -> grams
  if (["g", "gram", "grams"].includes(u)) {
    return { qty, unit: "g" };
  }
  if (["kg", "kilogram", "kilograms"].includes(u)) {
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
  if (["ml", "milliliter", "milliliters"].includes(u)) {
    return { qty, unit: "ml" };
  }
  if (["l", "liter", "liters", "litre", "litres"].includes(u)) {
    return { qty: qty * 1000, unit: "ml" };
  }
  if (["tbsp", "tablespoon", "tablespoons"].includes(u)) {
    return { qty: qty * 15, unit: "ml" };
  }
  if (["tsp", "teaspoon", "teaspoons"].includes(u)) {
    return { qty: qty * 5, unit: "ml" };
  }
  if (["cup", "cups"].includes(u)) {
    return { qty: qty * 240, unit: "ml" };
  }
  if (["fl oz", "fluid ounce", "fluid ounces"].includes(u)) {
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

// ---------------------------------------------------------------------------
// Average Piece Weights (Grams) for Discrete Produce Items
// Bridges recipes asking for pieces/counts with products sold by weight (kg/g)
// and vice-versa (e.g. recipe wants 1kg apples, product sold in 3-packs).
// ---------------------------------------------------------------------------
const AVERAGE_PIECE_WEIGHT_GRAMS: Record<string, number> = {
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
  garlic: 50, // 1 whole head of garlic ~ 50g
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

function getProducePieceWeightGrams(ingredientName: string): number | null {
  const clean = (ingredientName || "").toLowerCase().trim();
  if (AVERAGE_PIECE_WEIGHT_GRAMS[clean]) {
    return AVERAGE_PIECE_WEIGHT_GRAMS[clean];
  }
  // Sort keys descending by length so multi-word keys ("garlic cloves") match before single words ("garlic")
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
// Bridges volume measurements (tsp, tbsp, cup, ml) with packaged mass (g, kg)
// ---------------------------------------------------------------------------
const CULINARY_DENSITY_G_PER_ML: Record<string, number> = {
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
  "plain flour": 0.55,
  "wheat flour": 0.55,
  cinnamon: 0.55,
  "ground cinnamon": 0.55,
  nutmeg: 0.50,
  "ground nutmeg": 0.50,
  ginger: 0.55,
  "ground ginger": 0.55,
  cloves: 0.50,
  "olive oil": 0.92,
  oil: 0.92,
  "vegetable oil": 0.92,
  honey: 1.42,
  milk: 1.03,
  "evaporated milk": 1.07,
  water: 1.0,
  butter: 0.96,
  "shredded cheese": 0.47,
  "grated cheese": 0.45,
  "dried oregano": 0.30,
  "fresh oregano": 0.20,
  oregano: 0.30,
  "dried thyme": 0.28,
  "fresh thyme": 0.25,
  "dried rosemary": 0.32,
  "fresh rosemary": 0.30,
  "dried basil": 0.28,
  "fresh basil": 0.20,
  "dried parsley": 0.16,
  "fresh parsley": 0.20,
  "tortilla chips": 0.20,
  "tortilla chip": 0.20,
  "nacho chips": 0.20,
  "corn chips": 0.25,
  tortilla: 0.50,
  "baking powder": 0.90,
  "double acting baking powder": 0.90,
  "baking soda": 1.0,
  "bicarbonate of soda": 1.0,
  "sodium bicarbonate": 1.0,
  "bicarbonate soda": 1.0,
  "corn syrup": 1.40,
  "light corn syrup": 1.40,
  "glucose syrup": 1.40,
  "gruyere cheese": 0.50,
  gruyere: 0.50,
  "swiss cheese": 0.50,
  "oyster sauce": 1.25,
  "soy sauce": 1.15,
  "fish sauce": 1.20,
  "worcestershire sauce": 1.15,
};

function getCulinaryDensity(ingredientName: string): number {
  const clean = (ingredientName || "").toLowerCase().trim();
  if (CULINARY_DENSITY_G_PER_ML[clean]) {
    return CULINARY_DENSITY_G_PER_ML[clean];
  }
  for (const [key, density] of Object.entries(CULINARY_DENSITY_G_PER_ML)) {
    if (clean.includes(key)) {
      return density;
    }
  }
  return 1.0; // Default: 1 ml ≈ 1 g
}

const PRODUCE_NAMES = new Set([
  "apple", "apples", "orange", "oranges", "banana", "bananas", "grape", "grapes",
  "mango", "mangoes", "papaya", "watermelon", "pineapple", "guava", "avocado", "avocados",
  "lime", "limes", "lemon", "lemons", "pear", "pears", "strawberry", "strawberries",
  "potato", "potatoes", "onion", "onions", "red onion", "big onion", "spring onion",
  "tomato", "tomatoes", "carrot", "carrots", "cabbage", "cabbages", "beetroot",
  "pumpkin", "cucumber", "cucumbers", "capsicum", "bell pepper", "leeks", "radish",
  "beans", "green beans", "chilli", "green chilli", "ginger", "garlic", "spinach",
  "mukunuwenna", "gotukola", "kankun", "dhal", "rice"
]);

function isLooseProduce(
  productName: string,
  unit?: string | null,
  categoryPath?: string[] | null,
): boolean {
  const pName = productName.toLowerCase().trim();

  // If explicitly bulk in supermarket naming (e.g., "White Sugar Bulk kg", "Apple Bulk")
  if (pName.includes("bulk")) return true;

  // Packaging keywords that signify sealed retail packaging
  const packagedKeywords = [
    "packet", "pkt", "pack", "3's", "4's", "5's", "6's", "10's", "12's",
    "bottle", "bott", "can", "tin", "jar", "box", "net", "tray", "sachet",
    "tetra", "pouch", "bag", "display", "sheet", "tub", "container", "portion",
    "block", "bar", "slab", "roll", "piece", "pcs"
  ];
  if (packagedKeywords.some((kw) => pName.includes(kw))) {
    return false;
  }

  // Must not be dairy, spices, confectionery, oils, extracts
  const nonProduceKeywords = [
    "butter", "cheese", "milk", "curd", "yogurt", "cream", "ghee", "oil",
    "extract", "essence", "powder", "sauce", "paste", "jam", "jelly", "chutney",
    "syrup", "juice", "drink", "biscuit", "cookie", "cake", "bun", "flour"
  ];
  if (nonProduceKeywords.some((kw) => pName.includes(kw))) {
    return false;
  }

  // Check produce category
  const isProduceCategory =
    Array.isArray(categoryPath) &&
    categoryPath.some((c) => {
      const cLow = c.toLowerCase();
      return (
        cLow.includes("vegetable") ||
        cLow.includes("fruit") ||
        cLow.includes("fresh produce") ||
        cLow.includes("fresh fruits") ||
        cLow.includes("fresh vegetables")
      );
    });

  // Check if product name matches known fresh produce items
  const matchesProduceName = Array.from(PRODUCE_NAMES).some((p) => {
    const regex = new RegExp(`\\b${p}\\b`, "i");
    return regex.test(pName);
  });

  return isProduceCategory || matchesProduceName;
}

function extractProductImage(product: {
  raw?: string | null;
  url?: string | null;
}): string | null {
  if (product.raw) {
    try {
      const raw = JSON.parse(product.raw);
      if (typeof raw.image === "string" && raw.image.startsWith("http")) return raw.image;
      if (typeof raw.imageUrl === "string" && raw.imageUrl.startsWith("http")) return raw.imageUrl;
      if (Array.isArray(raw.images) && raw.images.length > 0) {
        const first = raw.images[0];
        if (typeof first === "string" && first.startsWith("http")) return first;
        if (first?.src && typeof first.src === "string" && first.src.startsWith("http")) return first.src;
      }
    } catch {}
  }
  if (product.url && /\.(jpg|jpeg|png|webp)(\?|$)/i.test(product.url)) {
    return product.url;
  }
  return null;
}

function parseServingCount(raw?: number | string): number {
  if (typeof raw === "number" && !Number.isNaN(raw) && raw > 0) return raw;
  if (typeof raw === "string") {
    const match = raw.match(/\d+(\.\d+)?/);
    if (match) {
      const parsed = parseFloat(match[0]);
      if (!Number.isNaN(parsed) && parsed > 0) return parsed;
    }
  }
  return 1;
}

function quantityForSku(
  supply: HowToSupply,
  offer: Offer,
): StandardizedQty {
  const required = toBaseUnit(
    supply.requiredQuantity?.value ?? 1,
    supply.requiredQuantity?.unitText,
    supply.name,
  );
  const reference = offer.priceSpecification?.referenceQuantity;
  const productName = offer.itemOffered?.name || "";
  if (!reference) return required;

  const packageQty = toBaseUnit(
    reference.value,
    reference.unitText,
    productName,
  );
  if (required.unit === packageQty.unit) return required;

  if (
    (required.unit === "g" || required.unit === "ml") &&
    (packageQty.unit === "g" || packageQty.unit === "ml")
  ) {
    const density = getCulinaryDensity(supply.name);
    return {
      qty:
        packageQty.unit === "g"
          ? required.unit === "ml"
            ? required.qty * density
            : required.qty
          : required.unit === "g"
            ? required.qty / density
            : required.qty,
      unit: packageQty.unit,
    };
  }

  const pieceWeight = getProducePieceWeightGrams(supply.name);
  if (pieceWeight && required.unit === "unit" && packageQty.unit === "g") {
    return { qty: required.qty * pieceWeight, unit: "g" };
  }
  if (pieceWeight && required.unit === "g" && packageQty.unit === "unit") {
    return { qty: required.qty / pieceWeight, unit: "unit" };
  }

  return required;
}

function priceAggregatedOffer(
  offer: Offer,
  quantity: StandardizedQty,
): Offer {
  const reference = offer.priceSpecification?.referenceQuantity;
  if (!reference) return offer;
  const productName = offer.itemOffered?.name || "";
  const packageQty = toBaseUnit(
    reference.value,
    reference.unitText,
    productName,
  );
  if (packageQty.qty <= 0) {
    throw new Error(
      `Cannot reprice aggregated SKU ${offer.productId || productName} with an invalid package quantity`,
    );
  }

  if (packageQty.unit !== quantity.unit) {
    if (quantity.unit === "unit") {
      const packsNeeded = Math.max(1, Math.ceil(quantity.qty));
      return {
        ...offer,
        packsNeeded,
        recipeCost: Math.round(quantity.qty * offer.price * 100) / 100,
        basketCost: Math.round(packsNeeded * offer.price * 100) / 100,
      };
    }
    throw new Error(
      `Cannot reprice aggregated SKU ${offer.productId || productName} across incompatible units`,
    );
  }

  const recipeCost = (quantity.qty / packageQty.qty) * offer.price;
  const packsNeeded = offer.isLooseWeight
    ? 1
    : Math.max(1, Math.ceil(quantity.qty / packageQty.qty));
  const basketQuantity = offer.isLooseWeight
    ? Math.max(quantity.qty, Math.min(100, packageQty.qty))
    : packsNeeded * packageQty.qty;
  const basketCost = (basketQuantity / packageQty.qty) * offer.price;

  return {
    ...offer,
    packsNeeded,
    recipeCost: Math.round(recipeCost * 100) / 100,
    basketCost: Math.round(basketCost * 100) / 100,
  };
}

// ---------------------------------------------------------------------------
// Main Recipe Pricing Engine Service
// ---------------------------------------------------------------------------

export async function evaluateRecipePricing(
  recipe: SchemaOrgRecipe,
  options: RecipePricingOptions = {},
): Promise<SchemaOrgRecipe> {
  const originalServings = parseServingCount(recipe.recipeYield);
  const targetServings = options.servings
    ? parseServingCount(options.servings)
    : originalServings;
  const scaleFactor = targetServings / originalServings;

  const strategy: PricingStrategy = options.strategy || "cheapest";
  const excludeList = new Set(
    (options.exclude || []).map((e) => e.toLowerCase().trim()),
  );
  const allowedSources = options.sources?.length
    ? options.sources.map((s) => s.toLowerCase().trim())
    : null;

  // Track store subtotals for storeBreakdown
  const storeStats: Record<
    string,
    {
      storeName: string;
      itemCount: number;
      recipeSubtotal: number;
      basketSubtotal: number;
      missingItems: string[];
    }
  > = {};

  const enrichedIngredients: HowToSupply[] = [];

  // Temporary list to support "cheapest_single_store" analysis
  interface IngredientEvaluation {
    supply: HowToSupply;
    offers: Offer[];
    requiredQty: number;
    requiredUnit: string;
    isExcluded: boolean;
  }

  const graphTraversal = new GraphTraversalService();

  // 1️⃣ First pass: Resolve canonical ingredients & fetch all candidate store offers in parallel
  const evaluations: IngredientEvaluation[] = await Promise.all(
    recipe.recipeIngredient.map(async (rawSupply): Promise<IngredientEvaluation> => {
      const supplyName = rawSupply.name?.trim() || "";
      const userExcluded =
        Boolean(supplyName) && excludeList.has(supplyName.toLowerCase());
      const isExcluded =
        !supplyName ||
        userExcluded ||
        (rawSupply.identifier &&
          excludeList.has(rawSupply.identifier.toLowerCase()));

      // Scale ingredient quantity
      const originalQty = rawSupply.requiredQuantity?.value ?? 1;
      const scaledQty = Math.round(originalQty * scaleFactor * 100) / 100;
      const unitText = rawSupply.requiredQuantity?.unitText || "unit";

      const baseSupply: HowToSupply = {
        "@type": "HowToSupply",
        name: supplyName,
        identifier: rawSupply.identifier || null,
        image: rawSupply.image || null,
        requiredQuantity: {
          "@type": "QuantitativeValue",
          value: scaledQty,
          unitText,
        },
        offers: [],
        status: userExcluded ? "pantry" : isExcluded ? "excluded" : "unpriced",
      };

      if (isExcluded) {
        baseSupply.note = userExcluded
          ? "User marked this ingredient as a pantry staple"
          : "Excluded by user options";
        return {
          supply: baseSupply,
          offers: [],
          requiredQty: scaledQty,
          requiredUnit: unitText,
          isExcluded: true,
        };
      }

      if (isPantryStaple(supplyName)) {
        baseSupply.status = "pantry";
        baseSupply.note = "Assumed at home (Rs. 0.00)";
        return {
          supply: baseSupply,
          offers: [],
          requiredQty: scaledQty,
          requiredUnit: unitText,
          isExcluded: true,
        };
      }

      const searchQueries = normalizeIngredientQueries(supplyName);
      if (searchQueries.length === 0) {
        baseSupply.status = "unavailable";
        baseSupply.note = "Unavailable / Not Found";
        return {
          supply: baseSupply,
          offers: [],
          requiredQty: scaledQty,
          requiredUnit: unitText,
          isExcluded: false,
        };
      }

    // -----------------------------------------------------------------------
    // Multi-Stage Ingredient & Supermarket Product Resolver
    // -----------------------------------------------------------------------
    let resolvedId: string | null = null;
    let mappedData: Array<{
      product: typeof products.$inferSelect;
      source: typeof priceSources.$inferSelect | null;
    }> = [];
    let clean = searchQueries[0];

    // Helper: Context-aware food & culinary product filter
    const isFoodProduct = (prodName: string, catPath?: string[] | null) => {
      const lower = prodName.toLowerCase();
      const nonFoodKeywords = [
        "face cream",
        "lip care",
        "air freshener",
        "body lotion",
        "hand wash",
        "body wash",
        "shampoo",
        "conditioner",
        "soap",
        "detergent",
        "dishwash",
        "cleanser",
        "mosquito",
        "coloring",
        "colouring",
        "after shave",
        "aftershave",
        "shaving",
        "shave",
        "cologne",
        "perfume",
        "deodorant",
        "toothpaste",
        "pet food",
        "dog food",
        "cat food",
        "pedigree",
        "whiskas",
        "dettol",
        "harpic",
        "domex",
        "vim",
        "lysol",
        "savlon",
        "antiseptic",
        "disinfectant",
        "sanitizer",
        "floor cleaner",
        "toilet cleaner",
        "bleach",
        "repellent",
        "liquid detergent",
        "detergent liquid",
        "liquid soap",
        "body butter",
        "body milk",
        "lip therapy",
        "lip balm",
        "butter knife",
        "cutlery",
        "utensil",
        "incense",
        "incense sticks",
        "joss stick",
        "candle",
        "homeware",
        "lighting",
        "illumination",
        "air freshner",
        "cough syrup",
        "blood glucose",
        "herbal cough",
        "balm",
        "ointment",
        "inhaler",
        "decor",
        "decoration",
        "ornament",
        "hanging deco",
        "toy",
        "figurine",
        "wick",
        "wicks",
        "lamp wick",
        "oil lamp",
        "camphor",
        "agarbatti",
      ];
      for (const bad of nonFoodKeywords) {
        if (lower.includes(bad) && !clean.includes(bad)) return false;
      }
      if (
        catPath?.some((c) =>
          /household|beauty|personal|cleaning|laundry|cosmetic|toiletries|pet|health|pharmacy|homeware|lighting|illumination|hardware|stationery|decor|gift|toy|festive/i.test(
            c,
          ),
        ) &&
        !isNonFoodIngredientQuery(clean)
      ) {
        return false;
      }

      // Ingredient-specific context filtering:
      const isBrothOrStock =
        clean.includes("broth") ||
        clean.includes("stock") ||
        clean.includes("bouillon") ||
        clean.includes("consomme") ||
        clean.includes("chicken base") ||
        clean.includes("beef base");

      // 1. Egg / Egg yolks (exclude prepared meals/bakery snacks/mayo)
      if (clean.includes("egg")) {
        const nonRawEggWords = [
          "bun",
          "paan",
          "bread",
          "roti",
          "noodle",
          "roll",
          "pastry",
          "sandwich",
          "kottu",
          "curry",
          "jam",
          "biscuit",
          "savoury",
          "bakery",
          "short eat",
          "mayonnaise",
          "sauce",
          "dip",
        ];
        if (nonRawEggWords.some((w) => lower.includes(w))) return false;
        if (catPath?.some((c) => /bakery|savoury|restaurant|meals/i.test(c))) {
          return false;
        }
      }

      // 2. Heavy Cream / Whipping Cream (exclude biscuits/crackers/sodas)
      if (clean.includes("cream")) {
        const nonDairyCreamWords = [
          "soda",
          "drink",
          "beverage",
          "cracker",
          "biscuit",
          "sandwich",
          "wafer",
          "ice cream",
          "i/c",
          "shaving",
          "custard",
          "tart",
          "cake",
          "puff",
          "bun",
          "dessert",
        ];
        if (nonDairyCreamWords.some((w) => lower.includes(w))) return false;
      }

      // 2b. Cookies / Biscuits / Oreos (exclude ice creams, dessert bars, cones, cakes)
      if (clean.includes("cookie") || clean.includes("biscuit") || clean.includes("oreo")) {
        const nonCookieWords = [
          "ice cream",
          "i/c",
          "cone",
          "sundae",
          "shake",
          "beverage",
          "drink",
          "chilled",
          "soap",
          "bag",
          "cake",
        ];
        if (nonCookieWords.some((w) => lower.includes(w) && !clean.includes(w))) return false;
        if (catPath?.some((c) => /ice cream|dairy|frozen dessert/i.test(c))) {
          // If explicitly marked as ice cream category, reject for cookie
          if (!lower.includes("biscuit") && !lower.includes("cookie")) return false;
        }
      }

      // 3. Vanilla Extract / Essence (exclude vanilla ice creams/milks/wafers)
      if (clean.includes("vanilla")) {
        const nonExtractWords = [
          "ice cream",
          "i/c",
          "bar",
          "cone",
          "milk",
          "supplement",
          "biscuit",
          "wafer",
          "yoghurt",
          "cake",
          "tea",
          "drink",
        ];
        if (nonExtractWords.some((w) => lower.includes(w))) return false;
      }

      // 4. Lime / Lemon / Juices (exclude iced teas like Twistee, sodas, crushes, energy drinks)
      if (
        clean.includes("lime") ||
        clean.includes("lemon") ||
        clean.includes("juice")
      ) {
        const nonCulinaryJuiceWords = [
          "tea",
          "iced tea",
          "twistee",
          "pickle",
          "chutney",
          "drink",
          "soda",
          "energy",
          "cordial",
          "crush",
          "squash",
          "powder",
          "oil",
          "dish wash",
          "soap",
          "puff",
          "biscuit",
          "wafer",
          "cookie",
          "cake",
          "confectionery",
          "chocolate",
          "dessert",
          "shampoo",
          "sunquick",
          "sauce",
          "mustard",
          "mayo",
          "dressing",
          "dip",
          "marinade",
          "grass",
          "lemongrass",
        ];
        if (nonCulinaryJuiceWords.some((w) => lower.includes(w))) return false;

        // Fruit fidelity check: if recipe specifies apple juice, product must contain apple
        if (clean.includes("apple") && !lower.includes("apple")) return false;
        if (clean.includes("lemon") && !lower.includes("lemon")) return false;
        if (clean.includes("lime") && !lower.includes("lime")) return false;
        if (clean.includes("orange") && !lower.includes("orange")) return false;
        if (clean.includes("pineapple") && !lower.includes("pineapple"))
          return false;
        if (clean.includes("grape") && !lower.includes("grape")) return false;
      }

      // 5. Milk (exclude chocolate, biscuits, confectionery)
      if (
        clean === "milk" ||
        (clean.includes("milk") &&
          !clean.includes("chocolate") &&
          !clean.includes("condensed"))
      ) {
        const nonFreshMilkWords = [
          "chocolate",
          "choco",
          "biscuit",
          "cookie",
          "candy",
          "toffee",
          "ice cream",
          "bar",
          "soap",
          "wash",
          "shampoo",
          "wafer",
          "malt",
          "ritzbury",
          "kandos",
          "revello",
        ];
        if (nonFreshMilkWords.some((w) => lower.includes(w))) return false;
        if (
          catPath?.some((c) => /confectionery|chocolate|biscuit|sweet/i.test(c))
        ) {
          return false;
        }

        // Whole milk fidelity: if recipe requests whole milk or full cream milk, reject skim/non-fat/low-fat
        if (clean.includes("whole milk") || clean.includes("full cream")) {
          const nonWholeMilkWords = [
            "non fat",
            "non-fat",
            "skim",
            "skimmed",
            "low fat",
            "low-fat",
            "fat free",
            "fat-free",
          ];
          if (nonWholeMilkWords.some((w) => lower.includes(w))) return false;
        }
      }

      // 6. Garlic (exclude sauces, snacks, cashew, popcorn, mixture)
      if (clean.includes("garlic")) {
        const nonFreshGarlicWords = [
          "sauce",
          "paste",
          "pickle",
          "cashew",
          "nut",
          "popcorn",
          "snack",
          "bites",
          "mixture",
          "cracker",
          "bread",
          "butter",
          "mayo",
          "dip",
          "chips",
        ];
        if (nonFreshGarlicWords.some((w) => lower.includes(w))) return false;
      }

      // 7. Pepper / Black Pepper (exclude flavored snacks, nuts, and bell pepper vegetables)
      if (clean.includes("pepper")) {
        const nonSpicePepperWords = [
          "almond",
          "cashew",
          "nut",
          "snack",
          "chips",
          "cracker",
          "biscuit",
          "sauce",
          "chicken",
          "sausage",
          "devilled",
          "bites",
        ];
        if (nonSpicePepperWords.some((w) => lower.includes(w))) return false;
        // If asking for black pepper or spice pepper, reject fresh bell peppers / capsicums
        if (clean.includes("black pepper") || !clean.includes("bell")) {
          if (
            lower.includes("bell pepper") ||
            lower.includes("capsicum") ||
            catPath?.some((c) => /vegetable|fruit/i.test(c))
          ) {
            return false;
          }
        }
      }

      // 8. Chicken Meat (exclude eggs, hatchery, sausages, nuggets)
      if (clean.includes("chicken") && !isBrothOrStock) {
        if (!clean.includes("egg")) {
          if (lower.includes("egg") || catPath?.some((c) => /egg/i.test(c))) {
            return false;
          }
        }
        // Specific cut check: if chicken breast requested, require breast
        if (clean.includes("breast") && !lower.includes("breast")) {
          return false;
        }

        // If recipe requests a unit of chicken or whole chicken, exclude cut pieces
        const isWholeChickenReq =
          clean === "chicken" ||
          clean === "whole chicken" ||
          clean.includes("whole chicken") ||
          (clean.includes("chicken") &&
            unitText === "unit" &&
            !clean.includes("wing") &&
            !clean.includes("drumstick") &&
            !clean.includes("thigh") &&
            !clean.includes("breast"));

        if (isWholeChickenReq) {
          const cutPartWords = [
            "wing",
            "wings",
            "drumstick",
            "drumsticks",
            "thigh",
            "thighs",
            "breast",
            "breasts",
            "gizzard",
            "liver",
            "neck",
            "curry cut",
            "fillet",
            "fillets",
            "tenderloin",
            "tenderloins",
            "cube",
            "cubes",
            "smoke",
            "smoked",
          ];
          if (
            cutPartWords.some(
              (w) => lower.includes(w) && !lower.includes("whole chicken"),
            )
          ) {
            return false;
          }
        }
        const nonFreshChickenWords = [
          "sausage",
          "nugget",
          "curry",
          "cube",
          "seasoning",
          "flavour",
          "flavor",
          "noodle",
          "chips",
          "biscuit",
          "bun",
          "patty",
          "roll",
          "mix",
          "coating",
          "crispy fried",
          "powder",
          "flour",
          "paste",
          "batter",
          "marinade",
          "soup cube",
          "crumb",
          "crumbs",
          "popcorn",
          "slice",
          "slices",
          "strips",
          "deli",
          "smoke",
          "smoked",
        ];
        if (nonFreshChickenWords.some((w) => lower.includes(w))) return false;
      }

      // 9. Flour / All-purpose flour (exclude whole wheat atta or cleaning bleach)
      if (
        clean.includes("all purpose flour") ||
        clean.includes("plain flour")
      ) {
        const nonAllPurposeFlourWords = [
          "atta",
          "bleach",
          "kurakkan",
          "corn",
          "rice",
        ];
        if (nonAllPurposeFlourWords.some((w) => lower.includes(w)))
          return false;
      }

      // 10. Onion (exclude rings, sambol, snacks)
      if (clean.includes("onion")) {
        const nonFreshOnionWords = [
          "ring",
          "chips",
          "cracker",
          "sambol",
          "sauce",
          "paste",
          "bites",
        ];
        if (nonFreshOnionWords.some((w) => lower.includes(w))) return false;
      }

      // 11. Tomatoes (exclude puree, paste, ketchup, sauces, snacks unless requested)
      if (clean.includes("tomato")) {
        const nonFreshTomatoWords = [
          "puree",
          "paste",
          "ketchup",
          "sauce",
          "chips",
          "snack",
          "soap",
          "tetos",
          "ramba",
          "bites",
          "cracker",
          "biscuit",
          "cbl",
          "extruded",
        ];
        if (
          nonFreshTomatoWords.some(
            (w) => lower.includes(w) && !clean.includes(w),
          )
        ) {
          return false;
        }
      }

      // 12. Pie Crust / Pie Dough / Pastry (exclude bread, buns, toast, rusks, cakes, confectionery)
      if (
        clean.includes("crust") ||
        clean.includes("dough") ||
        clean.includes("pastry")
      ) {
        const nonPastryWords = [
          "bread",
          "paan",
          "loaf",
          "sliced",
          "sandwich",
          "bun",
          "rusk",
          "toast",
          "choco pie",
          "pie cake",
          "biscuit",
          "wafer",
          "confectionery",
        ];
        if (nonPastryWords.some((w) => lower.includes(w))) return false;
      }

      // 13. Salt / Table Salt (exclude flavored snacks, soy meat, chips)
      if (
        clean === "salt" ||
        clean.includes("table salt") ||
        clean.includes("fine salt")
      ) {
        const nonSaltWords = [
          "soya",
          "meat",
          "curry",
          "chip",
          "cracker",
          "biscuit",
          "snack",
          "butter",
          "cashew",
          "peanut",
          "dhal",
          "fruit salt",
          "eno",
          "toothpaste",
        ];
        if (nonSaltWords.some((w) => lower.includes(w))) return false;
      }

      // 14. Spices (cinnamon, nutmeg, cloves, ginger)
      if (
        clean.includes("cinnamon") ||
        clean.includes("nutmeg") ||
        clean.includes("clove")
      ) {
        const nonSpiceWords = [
          "shave",
          "perfume",
          "fragrance",
          "soap",
          "tea",
          "shampoo",
          "lotion",
          "cream",
          "toothpaste",
          "candle",
          "incense",
          "oil 10ml",
          "essential oil",
        ];
        if (nonSpiceWords.some((w) => lower.includes(w))) return false;
      }

      // 15. Garlic: If recipe specifies garlic (e.g. garlic cloves), product must actually be garlic, not spice cloves
      if (clean.includes("garlic") && !lower.includes("garlic")) {
        return false;
      }

      // 16. Beans / Legumes (exclude tofu, curd, soy meat TVP, bean bags unless requested)
      if (clean.includes("bean")) {
        const nonBeanWords = [
          "curd",
          "tofu",
          "soya meat",
          "soy meat",
          "tvp",
          "chunks",
          "bean bag",
          "jelly bean",
        ];
        if (
          nonBeanWords.some(
            (w) => lower.includes(w) && !clean.includes(w),
          )
        ) {
          return false;
        }
      }

      // 17. Broth / Stock / Bouillon / Base Fidelity
      if (
        clean.includes("broth") ||
        clean.includes("stock") ||
        clean.includes("bouillon") ||
        clean.includes("consomme") ||
        clean.includes("chicken base") ||
        clean.includes("beef base")
      ) {
        const nonBrothWords = [
          "sausage",
          "sausages",
          "patty",
          "patties",
          "meatball",
          "meatballs",
          "steak",
          "steaks",
          "roast",
          "bacon",
          "ham",
          "mince",
          "ground",
          "smoke",
          "smoked",
          "nugget",
          "nuggets",
          "curry",
          "roll",
          "bun",
          "dettol",
          "soap",
          "cleaner",
          "shampoo",
          "bites",
          "cracker",
          "wing",
          "wings",
          "drumstick",
          "drumsticks",
          "thigh",
          "thighs",
          "breast",
          "breasts",
          "curry cut",
          "whole chicken",
          "gizzard",
          "liver",
          "neck",
          "spicy wings",
          "hot drumlets",
          "crispy fried",
          "fryer",
        ];
        if (
          nonBrothWords.some(
            (w) => lower.includes(w) && !clean.includes(w),
          )
        ) {
          return false;
        }

        // Raw bones are not broth or stock
        if (
          (lower.includes("bone") || lower.includes("bones")) &&
          !clean.includes("bone")
        ) {
          return false;
        }

        // Any matched product MUST contain a genuine broth/stock indicator
        const brothIndicators = [
          "stock",
          "broth",
          "bouillon",
          "cube",
          "cubes",
          "powder",
          "seasoning",
          "extract",
          "essence",
          "soup",
        ];
        if (!brothIndicators.some((w) => lower.includes(w))) {
          return false;
        }
      }

      // 18. Red Meat (beef, pork, mutton, lamb) & Ground/Minced Meat Fidelity
      if (
        !isBrothOrStock &&
        (clean.includes("beef") ||
          clean.includes("pork") ||
          clean.includes("mutton") ||
          clean.includes("lamb") ||
          clean.includes("ground meat") ||
          clean.includes("mince"))
      ) {
        // If specifically asking for ground / minced meat, product MUST be minced/ground meat
        if (clean.includes("ground") || clean.includes("mince")) {
          if (
            !lower.includes("mince") &&
            !lower.includes("ground") &&
            !lower.includes("keema")
          ) {
            return false;
          }
        }

        // If recipe specifies meat, exclude processed sausages, burger patties, meatballs, curries
        const nonFreshMeatWords = [
          "sausage",
          "sausages",
          "patty",
          "patties",
          "burger",
          "meatball",
          "meatballs",
          "nugget",
          "nuggets",
          "heat & eat",
          "ready to eat",
          "rte",
          "curry paste",
          "curry mix",
          "roll",
          "ham",
          "bacon",
          "pet food",
          "cube",
          "soup cube",
          "seasoning",
        ];
        if (
          nonFreshMeatWords.some(
            (w) => lower.includes(w) && !clean.includes(w),
          )
        ) {
          return false;
        }
      }

      // 19. Chilli Powder vs Chilli Pieces / Flakes Granularity & Culinary Product Fidelity
      if (
        clean.includes("chili") ||
        clean.includes("chilli") ||
        clean.includes("cayenne")
      ) {
        const nonCulinaryChilliWords = [
          "bite",
          "bites",
          "snack",
          "snacks",
          "chip",
          "chips",
          "cracker",
          "crackers",
          "biscuit",
          "biscuits",
          "peanut",
          "peanuts",
          "cashew",
          "cashews",
          "noodle",
          "noodles",
          "mayonnaise",
          "mayo",
          "cheese",
          "spread",
          "wedges",
          "tuna",
          "vodka",
          "manioc",
          "pakada",
        ];
        if (
          nonCulinaryChilliWords.some(
            (w) => lower.includes(w) && !clean.includes(w),
          )
        ) {
          return false;
        }

        const isChilliPowderReq =
          clean.includes("cayenne") ||
          clean.includes("chilli powder") ||
          clean.includes("chili powder") ||
          clean.includes("paprika") ||
          (clean.includes("powder") &&
            (clean.includes("chilli") || clean.includes("chili")));
        const isChilliPiecesReq =
          clean.includes("piece") ||
          clean.includes("flake") ||
          clean.includes("crushed");

        if (isChilliPowderReq && !isChilliPiecesReq) {
          // Exclude pieces, flakes, crushed
          const nonPowderChilliWords = [
            "piece",
            "pieces",
            "flake",
            "flakes",
            "crushed",
          ];
          if (nonPowderChilliWords.some((w) => lower.includes(w))) return false;
        } else if (isChilliPiecesReq && !isChilliPowderReq) {
          // Exclude fine powders
          if (lower.includes("powder")) return false;
        }
      }

      // 20. Green Onions / Scallions / Spring Onions Fidelity
      const isGreenOnionReq =
        clean.includes("green onion") ||
        clean.includes("scallion") ||
        clean.includes("spring onion") ||
        clean.includes("onion leaf") ||
        clean.includes("onion leaves");

      if (isGreenOnionReq) {
        // Exclude bulb onions: big onion, red onion, bombay onion, shallots, or plain bulb onions
        const bulbOnionWords = [
          "big onion",
          "bombay onion",
          "red onion",
          "b/onion",
          "r/onion",
          "shallot",
          "pink onion",
          "white onion",
          "yellow onion",
          "brown onion",
        ];
        if (bulbOnionWords.some((w) => lower.includes(w))) return false;

        // Must have green/spring/scallion/leaf/leek identifier if it mentions onion
        const hasGreenIdentifier =
          lower.includes("green") ||
          lower.includes("spring") ||
          lower.includes("leaf") ||
          lower.includes("leaves") ||
          lower.includes("scallion") ||
          lower.includes("leek");
        if (!hasGreenIdentifier) {
          return false;
        }

        // Exclude snacks/processed/bakery
        const nonProduceWords = [
          "tipi tip",
          "chips",
          "cracker",
          "bites",
          "murukku",
          "popcorn",
          "shampoo",
          "paratha",
          "pastry",
          "sauce",
          "paste",
          "biscuit",
          "snack",
        ];
        if (nonProduceWords.some((w) => lower.includes(w))) return false;
      }

      // 21. Shredded / Grated Cheese Fidelity
      if (
        clean.includes("shredded cheese") ||
        clean.includes("grated cheese") ||
        clean.includes("shredded cheddar") ||
        clean.includes("shredded mozzarella") ||
        (clean.includes("shredded") && clean.includes("cheese")) ||
        (clean.includes("grated") && clean.includes("cheese"))
      ) {
        // Exclude smoked cheese
        if (lower.includes("smoke") || lower.includes("smoked")) {
          return false;
        }

        // Exclude processed wedges, triangles, spreads, sauces, cream cheese, dips
        const nonShreddedCheeseWords = [
          "wedge",
          "wedges",
          "triangle",
          "triangles",
          "portion",
          "portions",
          "spread",
          "sauce",
          "cream cheese",
          "dip",
          "biscuit",
          "cracker",
          "snack",
          "chips",
          "popcorn",
          "noodle",
          "pasta",
          "bites",
          "murukku",
          "tacos",
          "burger",
          "roll",
          "bun",
          "rotti",
          "paratha",
        ];
        if (nonShreddedCheeseWords.some((w) => lower.includes(w))) {
          return false;
        }
      }

      // 22. Fresh Herbs vs Dried Herbs Fidelity
      const herbNames = [
        "oregano",
        "thyme",
        "rosemary",
        "basil",
        "parsley",
        "dill",
        "mint",
        "sage",
        "coriander",
        "cilantro",
        "tarragon",
        "marjoram",
      ];
      const matchedHerb = herbNames.find((h) => clean.includes(h));
      if (matchedHerb) {
        const isDriedRequest =
          clean.includes("dried") ||
          clean.includes("dry") ||
          clean.includes("flake") ||
          clean.includes("powder");
        const isFreshRequest =
          clean.includes("fresh") ||
          clean.includes("sprig") ||
          clean.includes("bunch");

        if (isDriedRequest) {
          // If recipe explicitly asks for dried herb, reject fresh produce / chilled fresh leafy herbs
          if (
            lower.includes("fresh") ||
            lower.includes("jagro") ||
            lower.includes("lassana") ||
            lower.includes("hydroponic") ||
            catPath?.some((c) => /fruit|vegetable|produce/i.test(c))
          ) {
            return false;
          }
        }

        if (isFreshRequest) {
          // If recipe explicitly asks for fresh herb, reject dried spices / jars / flakes
          if (
            lower.includes("dried") ||
            lower.includes("dry") ||
            lower.includes("flake") ||
            lower.includes("flakes") ||
            lower.includes("powder") ||
            lower.includes("bayara") ||
            lower.includes("finch") ||
            lower.includes("orient") ||
            lower.includes("navin") ||
            lower.includes("mccormick") ||
            lower.includes("masterfoods") ||
            catPath?.some((c) =>
              /grocery|groceries|spice|cooking essentials/i.test(c),
            )
          ) {
            return false;
          }
        }
      }

      // 23. Tortilla Chips / Nacho Chips / Corn Chips Fidelity
      const isTortillaChipReq =
        clean.includes("tortilla chip") ||
        clean.includes("tortilla chips") ||
        clean.includes("nacho") ||
        clean.includes("nachos") ||
        clean.includes("corn chip") ||
        clean.includes("corn chips") ||
        clean.includes("dorito") ||
        clean.includes("tostito");

      if (isTortillaChipReq) {
        const hasTortillaChipIndicator =
          lower.includes("tortilla") ||
          lower.includes("nacho") ||
          lower.includes("dorito") ||
          lower.includes("tostito") ||
          lower.includes("corn chip") ||
          lower.includes("corn chips") ||
          lower.includes("taco") ||
          lower.includes("maxicorn");

        if (!hasTortillaChipIndicator) {
          return false;
        }

        const nonTortillaChipWords = [
          "potato",
          "cassava",
          "manioc",
          "tapioca",
          "banana",
          "plantain",
          "chocolate",
          "choco",
          "ice cream",
          "chirpy",
          "tipi",
          "bites",
          "murukku",
          "biscuit",
          "cracker",
          "popcorn",
          "soup",
          "dip",
          "mix",
        ];
        if (
          nonTortillaChipWords.some(
            (w) => lower.includes(w) && !clean.includes(w),
          )
        ) {
          return false;
        }
      }

      // 24. Tortilla Flatbread / Wrap Fidelity
      const isTortillaReq =
        (clean.includes("tortilla") && !clean.includes("chip")) ||
        clean.includes("tortillas") ||
        clean.includes("wrap") ||
        clean.includes("wraps");

      if (isTortillaReq) {
        // Exclude non-food packaging and wrapping materials
        const nonFoodWrapWords = [
          "cling wrap",
          "cling",
          "wrapping paper",
          "wrapping sheet",
          "wrapping",
          "paper",
          "sheet",
          "sheets",
          "foil",
          "aluminium",
          "plastic",
          "laser",
          "assorted 2",
        ];
        if (nonFoodWrapWords.some((w) => lower.includes(w))) {
          return false;
        }
      }

      // 25. Chemical Leaveners Fidelity (Baking Powder / Baking Soda / Bicarbonate)
      const isBakingPowderReq =
        clean.includes("baking powder") ||
        clean.includes("baking powders") ||
        clean.includes("double acting baking powder");
      const isBakingSodaReq =
        clean.includes("baking soda") ||
        clean.includes("bicarbonate") ||
        clean.includes("bicarb");

      if (isBakingPowderReq || isBakingSodaReq) {
        // Exclude flour mixtures, snack mixtures, gripe water, paper/cups, fats, detergents
        const nonLeavenerWords = [
          "pittu",
          "thosai",
          "dosa",
          "hopper",
          "cake mix",
          "snack",
          "cocktail",
          "devilled",
          "indian mixture",
          "gripe",
          "paper",
          "cup",
          "cups",
          "foil",
          "margarine",
          "fat",
          "flour",
          "batter",
          "seasoning",
          "detergent",
          "wash",
          "washing",
          "curry",
          "drink",
        ];
        if (
          nonLeavenerWords.some(
            (w) => lower.includes(w) && !clean.includes(w),
          )
        ) {
          return false;
        }

        if (isBakingPowderReq) {
          const hasBakingPowder =
            lower.includes("baking powder") ||
            lower.includes("baking-powder");
          if (!hasBakingPowder) {
            return false;
          }
        } else if (isBakingSodaReq) {
          const hasBakingSoda =
            lower.includes("baking soda") ||
            lower.includes("bicarbonate") ||
            lower.includes("bicarb");
          if (!hasBakingSoda) {
            return false;
          }
        }
      }

      // 26. Butter / Dairy Fat Fidelity
      const isButterReq =
        clean === "butter" ||
        clean.includes("salted butter") ||
        clean.includes("unsalted butter") ||
        clean.includes("table butter") ||
        clean.includes("cooking butter") ||
        clean.includes("dairy butter") ||
        clean.includes("sweet cream butter");

      if (isButterReq) {
        const nonButterKeywords = [
          "biscuit",
          "biscuits",
          "cookie",
          "cookies",
          "cake",
          "cakes",
          "sponge cake",
          "layer cake",
          "bun",
          "buns",
          "croissant",
          "pastry",
          "cracker",
          "crackers",
          "rusk",
          "rusks",
          "popcorn",
          "pudding",
          "puddings",
          "toffee",
          "toffees",
          "candy",
          "candies",
          "choxy",
          "snack",
          "snacks",
          "murukku",
          "curry",
          "masala",
          "butter chicken",
          "paneer butter",
          "butter beans",
          "butterhead",
          "butter head",
          "lettuce",
          "bread",
          "naan",
          "roti",
          "ice cream",
          "milkshake",
          "essence",
          "sprinkles",
          "peanut",
          "almond",
          "cashew",
          "soynut",
          "sunflower",
          "coconut butter",
          "body butter",
          "body lotion",
          "body wash",
          "body milk",
          "lip care",
          "lip balm",
          "lip therapy",
          "knife",
          "shortbread",
          "b/butter",
          "garlic butter",
          "garlic",
          "herb butter",
          "chilli butter",
          "chili butter",
        ];
        if (
          nonButterKeywords.some(
            (w) => lower.includes(w) && !clean.includes(w),
          )
        ) {
          return false;
        }

        const butterIndicators = [
          "butter",
          "salted butter",
          "unsalted butter",
          "table butter",
          "cooking butter",
          "portion butter",
          "ghee",
        ];
        if (!butterIndicators.some((w) => lower.includes(w))) {
          return false;
        }
      }

      // 27. Culinary Syrups / Corn Syrup / Glucose Syrup (exclude cough syrup, pharma, machine)
      const isSyrupReq =
        clean.includes("syrup") ||
        clean.includes("treacle") ||
        clean.includes("glucose");
      if (isSyrupReq) {
        const nonCulinarySyrupWords = [
          "cough",
          "herbal",
          "pharma",
          "machine",
          "monitor",
          "active blood",
          "blood glucose",
          "test strip",
          "strip",
          "balm",
          "ointment",
          "pain",
          "cold",
          "flu",
          "fever",
          "panadol",
          "paracetamol",
          "thulasi",
          "pawatta",
          "siddhalepa",
          "nivaran",
          "valmelix",
          "morisons",
          "zincovit",
          "immuno",
        ];
        if (nonCulinarySyrupWords.some((w) => lower.includes(w))) return false;
        if (
          catPath?.some((c) => /pharmacy|health|medicine|medical|equipment/i.test(c))
        ) {
          return false;
        }
      }

      // 28. Gruyere / Swiss Cheese Fidelity (exclude feta, cream cheese, swiss roll cakes, processed spreads)
      const isGruyereReq =
        clean.includes("gruyere") ||
        clean.includes("swiss cheese");
      if (isGruyereReq) {
        const nonGruyereWords = [
          "feta",
          "cream cheese",
          "paneer",
          "swiss roll",
          "roll",
          "cake",
          "curd",
          "cheese cutz",
          "cutz",
          "triangle",
          "spread",
          "wedges",
          "macaroni",
          "mac cheese",
        ];
        if (nonGruyereWords.some((w) => lower.includes(w))) return false;
      }

      // 29. Corn Syrup / Glucose Syrup Fidelity (exclude treacle / kithul / molasses)
      const isCornSyrupReq =
        clean.includes("corn syrup") ||
        clean.includes("glucose syrup") ||
        clean.includes("liquid glucose");
      if (isCornSyrupReq) {
        if (
          lower.includes("treacle") ||
          lower.includes("kithul") ||
          lower.includes("molasses")
        ) {
          return false;
        }
      }

      // 30. Fresh Berries / Blueberries Fidelity (exclude biscuits, snack bites, jellies, sodas, yoghurt drinks)
      const isBerryReq =
        clean.includes("blueberry") ||
        clean.includes("blueberries") ||
        clean.includes("strawberry") ||
        clean.includes("strawberries") ||
        clean.includes("raspberry") ||
        clean.includes("raspberries") ||
        clean.includes("blackberry") ||
        clean.includes("blackberries");
      if (isBerryReq) {
        const nonFreshBerryWords = [
          "bites",
          "filla bites",
          "biscuit",
          "biscuits",
          "cookie",
          "cookies",
          "cracker",
          "crackers",
          "cake",
          "muffin",
          "cone",
          "lollipop",
          "candy",
          "chocolate",
          "jelly",
          "cola",
          "soda",
          "drink",
          "yoghurt",
          "yogurt",
          "cereal bar",
          "bars",
          "cheese block",
        ];
        if (
          nonFreshBerryWords.some(
            (w) => lower.includes(w) && !clean.includes(w),
          )
        ) {
          return false;
        }
      }

      // 31. Oyster Sauce vs Oyster Mushroom vs Shellfish Oyster Fidelity
      if (clean.includes("oyster sauce") || clean.includes("oyster-sauce")) {
        if (
          lower.includes("mushroom") ||
          lower.includes("mushrooms") ||
          lower.includes("fresh") ||
          lower.includes("bulk") ||
          lower.includes("raw") ||
          (catPath && catPath.some((c) => c.toLowerCase().includes("vegetable") || c.toLowerCase().includes("fruit")))
        ) {
          return false;
        }
      } else if (clean.includes("mushroom")) {
        if (lower.includes("sauce") && !clean.includes("sauce")) {
          return false;
        }
      }

      // 32. Cooking Wine / Wine Fidelity (Shaoxing wine, Chinese rose wine, Mirin, Sake, Cooking wine)
      const isWineReq =
        clean.includes("wine") ||
        clean.includes("shaoxing") ||
        clean.includes("mirin") ||
        clean.includes("sake");
      if (isWineReq) {
        const nonWineWords = [
          "cabbage",
          "produce",
          "vegetable",
          "veg",
          "leek",
          "leeks",
          "biscuit",
          "biscuits",
          "cookie",
          "cookies",
          "cracker",
          "crackers",
          "cake",
          "cakes",
          "bag",
          "printed",
          "tea",
          "cup",
          "glass",
          "dispenser",
          "vinegar",
          "twine",
          "thread",
          "face wash",
          "facewash",
        ];
        if (nonWineWords.some((w) => lower.includes(w) && !clean.includes(w))) {
          return false;
        }

        if (
          catPath?.some((c) =>
            /vegetable|fruit|produce|bakery|snack|biscuit|personal|beauty|household/i.test(c),
          )
        ) {
          return false;
        }

        if (
          !lower.includes("wine") &&
          !lower.includes("mirin") &&
          !lower.includes("sake")
        ) {
          return false;
        }

        const isChineseOrCookingWine =
          clean.includes("shaoxing") ||
          clean.includes("chinese") ||
          clean.includes("rose wine") ||
          clean.includes("cooking wine") ||
          clean.includes("rice wine");

        if (isChineseOrCookingWine) {
          const cookingWineIndicators = [
            "cooking wine",
            "rice wine",
            "shaoxing",
            "mirin",
            "sake",
            "chinese wine",
            "rose wine",
          ];
          if (!cookingWineIndicators.some((w) => lower.includes(w))) {
            return false;
          }
        }
      }

      // 33. Cooking Oil Fidelity (Neutral oil, vegetable oil, sunflower oil, canola oil, cooking oil)
      if (
        clean.includes("oil") &&
        !clean.includes("boil") &&
        !clean.includes("foil")
      ) {
        const nonCookingOilWords = [
          "wick",
          "wicks",
          "lamp",
          "hair",
          "massage",
          "engine",
          "motor",
          "baby oil",
          "essential oil",
          "citronella",
          "diffuser",
          "burner",
          "pooja",
          "puja",
          "castor",
          "siddhalepa",
          "ayurvedic",
          "medicated",
          "medicinal",
          "herbal oil",
          "mackerel",
          "tuna",
          "sardine",
          "sardines",
          "fish",
          "salmon",
          "jack mackerel",
        ];
        if (nonCookingOilWords.some((w) => lower.includes(w))) {
          return false;
        }

        // If neutral oil requested, reject non-neutral flavored oils and require neutral oil indicators
        if (clean.includes("neutral")) {
          const nonNeutralOilWords = [
            "olive",
            "coconut",
            "cocnut",
            "sesame",
            "mustard",
            "gingelly",
            "tillie",
            "n-joy",
          ];
          if (nonNeutralOilWords.some((w) => lower.includes(w))) {
            return false;
          }

          const neutralOilIndicators = [
            "vegetable oil",
            "sunflower",
            "canola",
            "corn oil",
            "soya",
            "soybean",
            "palm olein",
            "cooking oil",
          ];
          if (!neutralOilIndicators.some((w) => lower.includes(w))) {
            return false;
          }
        }
      }

      // 34. Water (exclude ice cream, frozen ice confections, dispensers, mattresses)
      if (clean === "water" || clean.includes("water")) {
        const nonWaterWords = [
          "ice corn",
          "ice cream",
          "i/c",
          "confection",
          "lollipop",
          "mattress",
          "heater",
          "lily",
          "bottle",
          "dispenser",
          "filter",
        ];
        if (nonWaterWords.some((w) => lower.includes(w))) {
          return false;
        }
      }

      return true;
    };

    const relevanceScoreForProduct = (
      productName: string,
      categoryPath?: string[] | null,
    ): number => {
      let highestScore = 0;
      const originalQuery = clean;
      for (const query of searchQueries) {
        clean = query;
        if (isFoodProduct(productName, categoryPath)) {
          highestScore = Math.max(
            highestScore,
            scoreProductRelevance(query, productName, categoryPath),
          );
        }
      }
      clean = originalQuery;
      return highestScore;
    };
    const isRelevantFoodProduct = (
      productName: string,
      categoryPath?: string[] | null,
    ) => relevanceScoreForProduct(productName, categoryPath) > 0;

    let traversal: TraversalResolution | null = null;
    let effectiveQty = scaledQty;
    let effectiveUnit = unitText;

    // Stage 1: Explicit identifier provided
    if (rawSupply.identifier) {
      try {
        traversal = await graphTraversal.resolveByIngredientId(rawSupply.identifier, {
          allowedSources: allowedSources || undefined,
        });
        if (
          traversal &&
          traversal.products.length > 0 &&
          traversal.relation !== "ancestor"
        ) {
          const validFoodProducts = traversal.products.filter((p) =>
            isFoodProduct(p.name, p.categoryPath),
          );
          if (validFoodProducts.length > 0) {
            resolvedId = traversal.ingredientId;
            baseSupply.identifier = resolvedId;
            mappedData = validFoodProducts.map((p) => ({
              product: p,
              source: p.source as typeof priceSources.$inferSelect | null,
            }));

            if (traversal.relation === "derivative") {
              const yieldRatio = traversal.derivative?.yieldRatio;
              const reqBase = toBaseUnit(scaledQty, unitText);
              const scaleRes = graphTraversal.scaleDerivativeQuantity(
                reqBase.qty,
                reqBase.unit,
                yieldRatio,
              );
              effectiveQty = scaleRes.scaledQuantity;
              effectiveUnit = reqBase.unit;

              baseSupply.fulfillment = {
                strategy: "derivative",
                sourceIngredient:
                  traversal.sourceIngredient?.name || traversal.ingredientName,
                sourceIngredientId:
                  traversal.sourceIngredient?.id || traversal.ingredientId,
                process: traversal.derivative?.process,
                yieldRatio: traversal.derivative?.yieldRatio,
                lossRatio: traversal.derivative?.lossRatio,
                adjustedQuantity: {
                  value: scaleRes.scaledQuantity,
                  unitText: reqBase.unit,
                },
                note: scaleRes.note,
              };
              baseSupply.note = scaleRes.note;
            } else if (
              traversal.relation === "parent" ||
              traversal.relation === "substitute"
            ) {
              const fulfillmentNote = `Fulfilled via ${traversal.relation} ingredient ${
                traversal.sourceIngredient?.name || traversal.ingredientName
              }`;
              baseSupply.fulfillment = {
                strategy: traversal.relation,
                sourceIngredient:
                  traversal.sourceIngredient?.name || traversal.ingredientName,
                sourceIngredientId:
                  traversal.sourceIngredient?.id || traversal.ingredientId,
                note: fulfillmentNote,
              };
              baseSupply.note = fulfillmentNote;
            }
          }
        }
      } catch {
        // Fallback to name resolution
      }
    }

    // Stage 2: Centralized Graph Traversal (Direct -> Aliases -> Derivatives -> Ancestor)
    if (mappedData.length === 0 && supplyName) {
      const SYNONYMS: Record<string, string[]> = {
        "graham cracker crumbs": [
          "cream cracker",
          "marie biscuit",
          "biscuit",
          "cracker",
        ],
        "graham cracker": [
          "cream cracker",
          "marie biscuit",
          "biscuit",
          "cracker",
        ],
        "powdered sugar": ["icing sugar", "icing", "sugar"],
        "granulated sugar": ["white sugar", "sugar"],
        "sweetened condensed milk": ["condensed milk", "milkmaid"],
        "key lime juice": ["lime juice", "lime"],
        "lime or key lime zest": ["lime"],
        "lime zest and thinly sliced key limes": ["lime"],
        "heavy cream": ["whipping cream", "heavy cream", "cooking cream"],
        "egg yolks": ["eggs", "egg"],
        eggs: ["eggs", "egg"],
        "vanilla extract": [
          "vanilla essence",
          "vanilla extract",
          "vanilla flavour",
        ],
        "all purpose flour": [
          "plain flour",
          "all purpose flour",
          "wheat flour",
        ],
        "plain flour": ["plain flour", "all purpose flour", "wheat flour"],
        apples: ["apple", "fresh apple", "apples"],
        apple: ["apple", "fresh apple", "apples"],
        "apple juice": ["apple juice", "apple nectar"],
        "lemon juice": ["lemon juice", "lemon", "fresh lemon"],
        "fresh lemon juice": ["lemon juice", "lemon", "fresh lemon"],
        "black pepper": ["black pepper", "pepper powder", "peppercorns"],
        milk: ["fresh milk", "uht milk", "full cream milk", "milk"],
        garlic: ["garlic 1kg", "garlic", "fresh garlic"],
        onion: ["big onion", "red onion", "onion"],
        "green onion": [
          "spring onion",
          "onion leaves",
          "scallion",
          "green onion",
          "leeks",
        ],
        "green onions": [
          "spring onion",
          "onion leaves",
          "scallion",
          "green onion",
          "leeks",
        ],
        scallion: [
          "spring onion",
          "onion leaves",
          "scallion",
          "green onion",
          "leeks",
        ],
        scallions: [
          "spring onion",
          "onion leaves",
          "scallion",
          "green onion",
          "leeks",
        ],
        "spring onion": [
          "spring onion",
          "onion leaves",
          "scallion",
          "green onion",
          "leeks",
        ],
        "spring onions": [
          "spring onion",
          "onion leaves",
          "scallion",
          "green onion",
          "leeks",
        ],
        "onion leaves": [
          "onion leaves",
          "spring onion",
          "green onion",
          "scallion",
        ],
        "shredded cheese": [
          "shredded mozzarella",
          "shredded cheese",
          "pizza cheese",
          "grated cheese",
          "mozzarella cheese",
          "cheddar cheese",
        ],
        "grated cheese": [
          "grated cheese",
          "shredded cheese",
          "parmesan cheese",
          "mozzarella cheese",
          "cheddar cheese",
        ],
        "shredded cheddar": [
          "cheddar cheese",
          "shredded cheese",
          "shredded mozzarella",
        ],
        "shredded mozzarella": [
          "shredded mozzarella",
          "mozzarella cheese",
          "pizza cheese",
          "shredded cheese",
        ],
        "dried oregano": [
          "dried oregano",
          "oregano flakes",
          "oregano leaves",
        ],
        "fresh oregano": [
          "fresh oregano",
          "oregano sprigs",
          "fresh oregano leaves",
        ],
        "beef broth": [
          "beef broth",
          "beef stock",
          "beef bouillon",
          "beef consomme",
        ],
        "beef stock": [
          "beef stock",
          "beef broth",
          "beef bouillon",
          "beef consomme",
        ],
        "chicken broth": [
          "chicken stock",
          "chicken broth",
          "stock cube",
          "seasoning cube",
          "chicken cubes",
          "chicken stock powder",
          "stock powder",
        ],
        "chicken stock": [
          "chicken stock",
          "chicken broth",
          "stock cube",
          "seasoning cube",
          "chicken cubes",
          "chicken stock powder",
          "stock powder",
        ],
        broth: [
          "stock cube",
          "seasoning cube",
          "stock powder",
          "chicken cubes",
          "broth",
          "stock",
        ],
        stock: [
          "stock cube",
          "seasoning cube",
          "stock powder",
          "chicken cubes",
          "stock",
          "broth",
        ],
        tomatoes: ["tomatoes", "tomato", "tomato (kg)"],
        "chicken breast": [
          "chicken breast",
          "chicken breast bone-in",
          "chicken breast skinless",
        ],
        "olive oil": ["olive oil", "extra virgin olive oil"],
        "double-crust pie dough": [
          "pie dough",
          "puff pastry dough",
          "puff pastry sheet",
          "pastry dough",
          "pie crust",
        ],
        "double crust pie dough": [
          "pie dough",
          "puff pastry dough",
          "puff pastry sheet",
          "pastry dough",
          "pie crust",
        ],
        "pie dough": [
          "pie dough",
          "puff pastry sheet",
          "puff pastry dough",
          "pastry dough",
        ],
        "pie crust": [
          "pie crust",
          "pie dough",
          "puff pastry sheet",
          "puff pastry dough",
        ],
        "pastry dough": [
          "pie dough",
          "puff pastry sheet",
          "puff pastry dough",
          "pastry dough",
        ],
        "red kidney beans": [
          "red kidney beans",
          "kidney beans",
          "peacock red kidney beans",
        ],
        "kidney beans": [
          "kidney beans",
          "red kidney beans",
        ],
        "pinto beans": [
          "pinto beans",
          "red kidney beans",
          "kidney beans",
        ],
        "black beans": [
          "black beans",
          "red kidney beans",
        ],
        "baked beans": [
          "baked beans",
          "heinz baked beans",
        ],
        "tomato sauce": [
          "tomato sauce",
          "tomato puree",
          "tomato paste",
          "canned tomatoes",
        ],
        "cayenne pepper": [
          "cayenne pepper",
          "chilli powder",
          "chili powder",
          "red chili powder",
          "red chilli powder",
        ],
        "chilli powder": [
          "chilli powder",
          "chili powder",
          "cayenne pepper",
          "red chilli powder",
          "red chili powder",
        ],
        "chili powder": [
          "chilli powder",
          "chili powder",
          "cayenne pepper",
          "red chilli powder",
          "red chili powder",
        ],
        "chilli pieces": [
          "chili flake",
          "chili flakes",
          "chilli pieces",
          "chili pieces",
          "chilli flakes",
          "crushed chilli",
          "crushed red pepper",
        ],
        "chili pieces": [
          "chili flake",
          "chili flakes",
          "chilli pieces",
          "chili pieces",
          "chilli flakes",
          "crushed chilli",
          "crushed red pepper",
        ],
        "chili flakes": [
          "chili flake",
          "chili flakes",
          "chilli flakes",
          "chilli pieces",
          "chili pieces",
          "crushed red pepper",
          "crushed chilli",
        ],
        "chilli flakes": [
          "chili flake",
          "chili flakes",
          "chilli flakes",
          "chilli pieces",
          "chili pieces",
          "crushed red pepper",
          "crushed chilli",
        ],
        "garlic cloves": [
          "garlic",
          "garlic clove",
        ],
        "cloves of garlic": [
          "garlic",
          "garlic clove",
        ],
        "ground beef": [
          "beef mince",
          "minced beef",
          "ground beef",
          "beef minced",
        ],
        "minced beef": [
          "ground beef",
          "beef mince",
          "minced beef",
          "beef minced",
        ],
        "beef mince": [
          "ground beef",
          "minced beef",
          "beef mince",
          "beef minced",
        ],
        "ground pork": [
          "pork mince",
          "minced pork",
          "ground pork",
        ],
        "pork mince": [
          "ground pork",
          "minced pork",
          "pork mince",
        ],
        "ground chicken": [
          "chicken mince",
          "minced chicken",
          "ground chicken",
        ],
        "chicken mince": [
          "ground chicken",
          "minced chicken",
          "chicken mince",
        ],
        "tortilla chips": [
          "nacho chips",
          "corn chips",
          "doritos",
          "tortilla",
        ],
        "tortilla chip": [
          "nacho chips",
          "corn chips",
          "doritos",
          "tortilla",
        ],
        tortilla: [
          "tortilla wrap",
          "flour tortilla",
          "corn tortilla",
          "wraps",
        ],
        tortillas: [
          "tortilla wrap",
          "flour tortilla",
          "corn tortilla",
          "wraps",
        ],
        "nacho chips": [
          "tortilla chips",
          "corn chips",
          "doritos",
        ],
        "nacho chip": [
          "tortilla chips",
          "corn chips",
          "doritos",
        ],
        "corn chips": [
          "tortilla chips",
          "nacho chips",
        ],
        "corn chip": [
          "tortilla chips",
          "nacho chips",
        ],
        "baking powder": [
          "double acting baking powder",
          "baking powders",
        ],
        "baking soda": [
          "bicarbonate of soda",
          "sodium bicarbonate",
          "bicarb soda",
        ],
        "bicarbonate of soda": [
          "baking soda",
          "sodium bicarbonate",
          "bicarb soda",
        ],
        butter: [
          "salted butter",
          "unsalted butter",
          "table butter",
        ],
        "salted butter": [
          "butter",
          "table butter",
        ],
        "unsalted butter": [
          "butter",
        ],
        "oreo cookies": [
          "oreo",
          "oreo biscuit",
          "oreo cookie",
        ],
        "oreo cookie": [
          "oreo",
          "oreo biscuit",
        ],
        "oreo": [
          "oreo biscuit",
          "oreo cookie",
        ],
        "light corn syrup": [
          "glucose syrup",
          "liquid glucose",
          "corn syrup",
          "golden syrup",
        ],
        "corn syrup": [
          "glucose syrup",
          "liquid glucose",
          "golden syrup",
        ],
        "gruyere cheese": [
          "gruyere",
          "gruye",
          "swiss cheese",
          "emmental",
          "cheese block swiss",
        ],
        gruyere: [
          "gruyere cheese",
          "gruye",
          "swiss cheese",
          "emmental",
          "cheese block swiss",
        ],
        "whole milk": [
          "fresh milk",
          "pasteurized fresh milk",
          "full cream fresh milk",
          "uht milk",
          "milk",
        ],
        "neutral oil": [
          "vegetable oil",
          "sunflower oil",
          "canola oil",
          "corn oil",
          "cooking oil",
        ],
        "neutral vegetable oil": [
          "vegetable oil",
          "sunflower oil",
          "canola oil",
          "corn oil",
          "cooking oil",
        ],
        "cooking oil": [
          "vegetable oil",
          "sunflower oil",
          "canola oil",
          "corn oil",
        ],
        "chicken base": [
          "chicken stock",
          "chicken broth",
          "chicken cubes",
          "chicken stock powder",
          "stock cube",
          "seasoning cube",
        ],
        "chicken base or bouillon": [
          "chicken stock",
          "chicken broth",
          "chicken cubes",
          "chicken stock powder",
          "stock cube",
          "seasoning cube",
        ],
        "chicken bouillon": [
          "chicken stock",
          "chicken broth",
          "chicken cubes",
          "chicken stock powder",
          "stock cube",
          "seasoning cube",
        ],
        chicken: [
          "whole chicken",
          "broiler chicken",
          "curry chicken",
          "skinless chicken",
          "pre cut chicken",
        ],
        "whole chicken": [
          "whole chicken",
          "broiler chicken",
          "curry chicken",
          "skinless chicken",
          "pre cut chicken",
        ],
        "chinese rose wine": [
          "cooking wine",
          "rice wine",
          "shaoxing wine",
        ],
        "shaoxing wine": [
          "shaoxing rice wine",
          "cooking wine",
          "chinese cooking wine",
          "rice wine",
        ],
      };

      const GENERIC_FOOD_NOUNS = new Set([
        "juice",
        "oil",
        "flour",
        "sauce",
        "powder",
        "extract",
        "essence",
        "seeds",
        "paste",
        "syrup",
        "water",
        "drink",
        "leaves",
        "pieces",
        "slices",
        "crush",
        "curry",
        "snack",
        "mix",
        "puree",
        "cream",
        "yolks",
        "bar",
        "breast",
        "cut",
      ]);

      const words = clean
        .split(/\s+/)
        .filter(
          (w) =>
            ![
              "or",
              "and",
              "thinly",
              "sliced",
              "crumbs",
              "taste",
              "optional",
            ].includes(w),
        );
      const isWineOrAlcohol =
        clean.includes("wine") ||
        clean.includes("shaoxing") ||
        clean.includes("mirin") ||
        clean.includes("sake");
      const candidates = [
        clean,
        ...searchQueries,
        ...(SYNONYMS[clean] || []),
        ...(clean.endsWith("s") && !clean.endsWith("ss") && clean.length > 3
          ? [clean.slice(0, -1)]
          : []),
        ...(clean.endsWith("es") && clean.length > 4
          ? [clean.slice(0, -2)]
          : []),
        ...(!isWineOrAlcohol && words.length > 1
          ? [words.slice(1).join(" "), words.join(" ")].filter(
              (w) => !GENERIC_FOOD_NOUNS.has(w),
            )
          : []),
        ...(!isWineOrAlcohol && !GENERIC_FOOD_NOUNS.has(words[words.length - 1])
          ? [words[words.length - 1]]
          : []),
      ];
      const uniqueCandidates = [
        ...new Set(
          candidates.filter(
            (c) => c && c.length >= 3 && !GENERIC_FOOD_NOUNS.has(c),
          ),
        ),
      ];

      // 1. Primary traversal on clean supply name
      let rawTraversalScore = 0;
      for (const query of searchQueries) {
        const rawTraversal = await graphTraversal.resolveByNameOrQuery(query, {
          allowedSources: allowedSources || undefined,
        });
        const score = Math.max(
          0,
          ...(rawTraversal?.products.map((p) =>
            relevanceScoreForProduct(p.name, p.categoryPath),
          ) || []),
        );
        if (score > rawTraversalScore && rawTraversal) {
          traversal = rawTraversal;
          rawTraversalScore = score;
        }
      }

      // 2. Synonyms traversal: if primary traversal found no products or only resolved to a generic parent/ancestor or non-food items
      if (
        (!traversal ||
          traversal.products.length === 0 ||
          traversal.relation === "parent" ||
          traversal.relation === "ancestor") &&
        SYNONYMS[clean]
      ) {
        for (const syn of SYNONYMS[clean]) {
          const synTraversal = await graphTraversal.resolveByNameOrQuery(syn, {
            allowedSources: allowedSources || undefined,
          });
          if (
            synTraversal &&
            synTraversal.products.some((p) =>
              isRelevantFoodProduct(p.name, p.categoryPath),
            ) &&
            (synTraversal.relation === "direct" ||
              synTraversal.relation === "derivative" ||
              !traversal ||
              traversal.products.length === 0)
          ) {
            traversal = synTraversal;
            break;
          }
        }
      }

      // 3. Fallback candidate phrases traversal
      if (!traversal || traversal.products.length === 0) {
        let bestCandidateScore = 0;
        for (const cand of uniqueCandidates) {
          if (cand === clean) continue;
          const candTraversal = await graphTraversal.resolveByNameOrQuery(cand, {
            allowedSources: allowedSources || undefined,
          });
          const score = Math.max(
            0,
            ...(candTraversal?.products.map((p) =>
              relevanceScoreForProduct(p.name, p.categoryPath),
            ) || []),
          );
          if (candTraversal && score > bestCandidateScore) {
            traversal = candTraversal;
            bestCandidateScore = score;
          }
        }
      }

      if (
        traversal &&
        traversal.products.length > 0 &&
        traversal.relation !== "ancestor"
      ) {
        const validFoodProducts = traversal.products.filter((p) =>
          isRelevantFoodProduct(p.name, p.categoryPath),
        );

        if (validFoodProducts.length > 0) {
          resolvedId = traversal.ingredientId;
          baseSupply.identifier = resolvedId;

          mappedData = validFoodProducts.map((p) => ({
            product: p,
            source: p.source as typeof priceSources.$inferSelect | null,
          }));

          if (traversal.relation === "derivative") {
            const yieldRatio = traversal.derivative?.yieldRatio;
            const reqBase = toBaseUnit(scaledQty, unitText);
            const scaleRes = graphTraversal.scaleDerivativeQuantity(
              reqBase.qty,
              reqBase.unit,
              yieldRatio,
            );
            effectiveQty = scaleRes.scaledQuantity;
            effectiveUnit = reqBase.unit;

            baseSupply.fulfillment = {
              strategy: "derivative",
              sourceIngredient:
                traversal.sourceIngredient?.name || traversal.ingredientName,
              sourceIngredientId:
                traversal.sourceIngredient?.id || traversal.ingredientId,
              process: traversal.derivative?.process,
              yieldRatio: traversal.derivative?.yieldRatio,
              lossRatio: traversal.derivative?.lossRatio,
              adjustedQuantity: {
                value: scaleRes.scaledQuantity,
                unitText: reqBase.unit,
              },
              note: scaleRes.note,
            };
            baseSupply.note = scaleRes.note;
          } else if (
            traversal.relation === "parent" ||
            traversal.relation === "substitute"
          ) {
            const fulfillmentNote = `Fulfilled via ${traversal.relation} ingredient ${
              traversal.sourceIngredient?.name || traversal.ingredientName
            }`;
            baseSupply.fulfillment = {
              strategy: traversal.relation,
              sourceIngredient:
                traversal.sourceIngredient?.name || traversal.ingredientName,
              sourceIngredientId:
                traversal.sourceIngredient?.id || traversal.ingredientId,
              note: fulfillmentNote,
            };
            baseSupply.note = fulfillmentNote;
          }
        }
      }

      // Stage 3: Direct food product search fallback
      if (mappedData.length === 0) {
        let bestDirectScore = 0;
        for (const cand of uniqueCandidates) {
          const directRows = await db
            .select({
              product: products,
              source: priceSources,
              ingredientId: sql<string>`${mappings.matchedIngredients}[1]::text`,
            })
            .from(products)
            .leftJoin(priceSources, eq(priceSources.id, products.sourceId))
            .leftJoin(mappings, eq(mappings.productId, products.id))
            .where(sql`lower(${products.name}) ~* ${`\\y${cand}\\y`}`)
            .limit(20);

          const validDirectRows = directRows.filter((r) =>
            isRelevantFoodProduct(r.product.name, r.product.categoryPath),
          );
          const score = Math.max(
            0,
            ...validDirectRows.map((r) =>
              relevanceScoreForProduct(r.product.name, r.product.categoryPath),
            ),
          );
          if (validDirectRows.length > 0 && score > bestDirectScore) {
            mappedData = validDirectRows.map((r) => ({
              product: r.product,
              source: r.source,
            }));
            bestDirectScore = score;
            if (validDirectRows[0].ingredientId) {
              resolvedId = validDirectRows[0].ingredientId;
              baseSupply.identifier = resolvedId;
            }
          }
        }
      }
    }

    // Resolve canonical ingredient image if not already provided
    let ingredientImageUrl: string | null = baseSupply.image || null;
    if (!ingredientImageUrl && traversal?.ingredientImage) {
      ingredientImageUrl = traversal.ingredientImage;
    }
    if (!ingredientImageUrl && traversal?.sourceIngredient?.image) {
      ingredientImageUrl = traversal.sourceIngredient.image;
    }
    if (!ingredientImageUrl && (resolvedId || baseSupply.identifier)) {
      try {
        const pgId = toPgId(resolvedId || baseSupply.identifier!);
        const ingRow = await db.query.ingredients.findFirst({
          where: eq(ingredients.id, pgId),
          columns: { image: true },
        });
        if (ingRow?.image?.url && !ingRow.image.missing) {
          ingredientImageUrl = ingRow.image.url;
        }
      } catch {}
    }
    if (!ingredientImageUrl && clean) {
      try {
        const ingRow = await db.query.ingredients.findFirst({
          where: sql`lower(${ingredients.name}) = ${clean}`,
          columns: { image: true },
        });
        if (ingRow?.image?.url && !ingRow.image.missing) {
          ingredientImageUrl = ingRow.image.url;
        }
      } catch {}
    }
    baseSupply.image = ingredientImageUrl || null;

    // Filter by allowed sources
    const filteredMapped = allowedSources
      ? mappedData.filter((m) => {
          const sName = m.source?.name?.toLowerCase();
          return sName && allowedSources.includes(sName);
        })
      : mappedData;

    if (filteredMapped.length === 0) {
      baseSupply.status = "unavailable";
      baseSupply.note = "Unavailable / Not Found";
      return {
        supply: baseSupply,
        offers: [],
        requiredQty: scaledQty,
        requiredUnit: unitText,
        isExcluded: false,
      };
    }

    const productIds = filteredMapped.map((m) => m.product.id);

    // Fetch latest price history for each product (with fallback to product.price on transient error)
    let latestPrices: Array<{
      productId: string;
      latestPrice: number;
      currency: string | null;
      lastUpdated: Date;
    }> = [];
    try {
      latestPrices = await db
        .selectDistinctOn([priceHistories.productId], {
          productId: priceHistories.productId,
          latestPrice: priceHistories.price,
          currency: priceHistories.currency,
          lastUpdated: priceHistories.timestamp,
        })
        .from(priceHistories)
        .where(inArray(priceHistories.productId, productIds))
        .orderBy(priceHistories.productId, desc(priceHistories.timestamp));
    } catch {
      // Fallback to product.price directly
    }

    const priceMap = new Map(latestPrices.map((p) => [p.productId, p]));

    // Compute costs for each product offer
    const ingredientReqBase = toBaseUnit(effectiveQty, effectiveUnit, supplyName);
    const candidateOffers: Offer[] = [];

    for (const { product, source } of filteredMapped) {
      const priceRecord = priceMap.get(product.id);
      const unitPrice = priceRecord ? priceRecord.latestPrice : product.price;
      const currency = priceRecord?.currency || product.currency || "LKR";

      // Ignore zero-priced or unpriced mock/error items
      if (!unitPrice || unitPrice <= 0) continue;

      // Normalize package size
      let normalizedPkg = { quantity: 1, unit: "unit" };
      try {
        normalizedPkg = normalizeQuantityUnit({
          name: product.name,
          unit: product.unit,
          quantity: product.quantity,
        });
      } catch {
        normalizedPkg = {
          quantity: product.quantity || 1,
          unit: product.unit || "unit",
        };
      }

      const productPkgBase = toBaseUnit(
        normalizedPkg.quantity,
        normalizedPkg.unit,
        product.name,
      );

      // Cost calculation
      let packsNeeded = 1;
      let recipeCost = unitPrice;
      let basketCost = unitPrice;

      if (
        ingredientReqBase.unit === productPkgBase.unit &&
        productPkgBase.qty > 0
      ) {
        packsNeeded = Math.max(
          1,
          Math.ceil((ingredientReqBase.qty - 0.02 * productPkgBase.qty) / productPkgBase.qty),
        );
        recipeCost = (ingredientReqBase.qty / productPkgBase.qty) * unitPrice;
        basketCost = packsNeeded * unitPrice;
      } else if (
        (ingredientReqBase.unit === "ml" && productPkgBase.unit === "g") ||
        (ingredientReqBase.unit === "g" && productPkgBase.unit === "ml")
      ) {
        // Continuous volume <-> mass conversion via culinary density
        const density = traversal?.density ?? getCulinaryDensity(supplyName);
        let reqGrams =
          ingredientReqBase.unit === "ml"
            ? ingredientReqBase.qty * density
            : ingredientReqBase.qty;
        const pkgGrams =
          productPkgBase.unit === "ml"
            ? productPkgBase.qty * density
            : productPkgBase.qty;

        // Reconstitution for concentrated stock cubes and powders:
        // 1 cup (240ml) liquid broth = ~1 stock cube (10g) or ~5g powder
        const isBrothReq =
          supplyName.toLowerCase().includes("broth") ||
          supplyName.toLowerCase().includes("stock") ||
          supplyName.toLowerCase().includes("bouillon");
        const isDryConcentrate =
          product.name.toLowerCase().includes("cube") ||
          product.name.toLowerCase().includes("powder") ||
          product.name.toLowerCase().includes("seasoning");

        if (isBrothReq && isDryConcentrate && ingredientReqBase.unit === "ml") {
          reqGrams = (ingredientReqBase.qty / 240) * 10;
        }

        if (pkgGrams > 0) {
          packsNeeded = Math.max(1, Math.ceil(reqGrams / pkgGrams));
          recipeCost = (reqGrams / pkgGrams) * unitPrice;
          basketCost = packsNeeded * unitPrice;
        }
      } else {
        // Unit mismatch: check if one side is discrete pieces ("unit") and the other is mass ("g") or volume ("ml")
        const pieceWeight =
          getProducePieceWeightGrams(supplyName) ||
          (rawSupply.identifier
            ? getProducePieceWeightGrams(rawSupply.identifier)
            : null);

        if (pieceWeight && pieceWeight > 0) {
          let reqGrams = ingredientReqBase.qty;
          let pkgGrams = productPkgBase.qty;

          // Case A: Recipe wants discrete pieces ("unit"), product is sold by mass/volume ("g" / "ml")
          if (
            ingredientReqBase.unit === "unit" &&
            (productPkgBase.unit === "g" || productPkgBase.unit === "ml")
          ) {
            reqGrams = ingredientReqBase.qty * pieceWeight;
          }
          // Case B: Recipe wants mass/volume ("g" / "ml"), product is sold by discrete pieces ("unit")
          else if (
            (ingredientReqBase.unit === "g" || ingredientReqBase.unit === "ml") &&
            productPkgBase.unit === "unit"
          ) {
            pkgGrams = productPkgBase.qty * pieceWeight;
          }

          if (pkgGrams > 0) {
            packsNeeded = Math.max(1, Math.ceil(reqGrams / pkgGrams));
            recipeCost = (reqGrams / pkgGrams) * unitPrice;
            basketCost = packsNeeded * unitPrice;
          }
        } else {
          // Fallback when no conversion is known
          packsNeeded = 1;
          recipeCost = unitPrice;
          basketCost = unitPrice;
        }
      }

      // Loose produce scale billing:
      // If the product is loose produce sold continuously by weight at the supermarket scale,
      // basketCost is exactly proportional to required amount (recipeCost) rather than forced to discrete pack ceilings.
      const isLoose = isLooseProduce(product.name, product.unit, product.categoryPath);
      let isLooseWeight = false;

      if (
        isLoose &&
        (ingredientReqBase.unit === "g" || ingredientReqBase.unit === "ml") &&
        (productPkgBase.unit === "g" || productPkgBase.unit === "ml")
      ) {
        isLooseWeight = true;
        packsNeeded = 1;
        // Enforce a realistic minimum loose-produce checkout weight (100g/ml, or listed pack size if smaller)
        // so tiny spice/aromatic quantities (e.g. 5g-15g) don't claim a Rs. 2 cashier checkout total.
        const minCheckoutQty = Math.min(100, productPkgBase.qty);
        const checkoutQty = Math.max(ingredientReqBase.qty, minCheckoutQty);
        basketCost =
          productPkgBase.qty > 0
            ? (checkoutQty / productPkgBase.qty) * unitPrice
            : recipeCost;
      }

      const storeIdentifier =
        source?.name?.toLowerCase().replace(/\s+/g, "-") || "unknown";

      const offer: Offer = {
        "@type": "Offer",
        productId: product.id,
        seller: {
          "@type": "Organization",
          name: source?.name || "Unknown Supermarket",
          identifier: storeIdentifier,
        },
        itemOffered: {
          "@type": "Product",
          name: product.name,
          sku: product.sku || product.externalId || null,
          url: product.url || null,
          brand: product.brand || null,
          image: extractProductImage(product) || ingredientImageUrl || null,
        },
        price: unitPrice,
        priceCurrency: currency,
        availability:
          product.stockInHand !== null &&
          product.stockInHand !== undefined &&
          product.stockInHand <= 0
            ? "https://schema.org/OutOfStock"
            : "https://schema.org/InStock",
        priceSpecification: {
          "@type": "UnitPriceSpecification",
          price: unitPrice,
          priceCurrency: currency,
          referenceQuantity: {
            "@type": "QuantitativeValue",
            value: normalizedPkg.quantity,
            unitText: normalizedPkg.unit,
          },
        },
        packsNeeded,
        recipeCost: Math.round(recipeCost * 100) / 100,
        basketCost: Math.round(basketCost * 100) / 100,
        isLooseWeight,
      };

      candidateOffers.push(offer);
    }

      return {
        supply: baseSupply,
        offers: candidateOffers,
        requiredQty: scaledQty,
        requiredUnit: unitText,
        isExcluded: false,
      };
    }),
  );

  // 2️⃣ Single Store Evaluation (if "cheapest_single_store")
  let winningSingleStore: string | null = null;
  if (strategy === "cheapest_single_store") {
    const storeCoverage: Record<
      string,
      { count: number; basketTotal: number; storeName: string }
    > = {};
    const storeCartLines: Record<
      string,
      Array<{
        offer: Offer;
        supply: HowToSupply;
        quantity: StandardizedQty;
      }>
    > = {};

    for (const item of evaluations) {
      if (item.isExcluded || item.offers.length === 0) continue;

      // Group offers by store for this item, and pick ONLY the cheapest basket offer for each store
      const storeBestForIngredient: Record<
        string,
        {
          basketCost: number;
          recipeCost: number;
          storeName: string;
          offer: Offer;
        }
      > = {};

      for (const offer of item.offers) {
        const storeId = offer.seller?.identifier || "unknown";
        const storeName = offer.seller?.name || "Unknown Supermarket";
        const bCost = offer.basketCost ?? offer.price;
        const rCost = offer.recipeCost ?? offer.price;

        const currentBest = storeBestForIngredient[storeId];
        if (
          !currentBest ||
          bCost < currentBest.basketCost ||
          (Math.abs(bCost - currentBest.basketCost) <= 0.01 && rCost < currentBest.recipeCost)
        ) {
          storeBestForIngredient[storeId] = {
            basketCost: bCost,
            recipeCost: rCost,
            storeName,
            offer,
          };
        }
      }

      for (const [storeId, info] of Object.entries(storeBestForIngredient)) {
        if (!storeCoverage[storeId]) {
          storeCoverage[storeId] = { count: 0, basketTotal: 0, storeName: info.storeName };
        }
        storeCoverage[storeId].count += 1;
        storeCartLines[storeId] ??= [];
        storeCartLines[storeId].push({
          offer: info.offer,
          supply: item.supply,
          quantity: quantityForSku(item.supply, info.offer),
        });
      }
    }

    for (const [storeId, lines] of Object.entries(storeCartLines)) {
      const groups = aggregateSkuQuantities(
        lines.map((line) => ({
          storeId,
          productId:
            line.offer.productId ||
            line.offer.itemOffered?.sku ||
            line.offer.itemOffered?.name ||
            "unknown",
          quantity: line.quantity.qty,
          unit: line.quantity.unit,
          item: line,
        })),
      );
      storeCoverage[storeId].basketTotal = groups.reduce((total, group) => {
        const firstLine = group.items[0];
        const offer =
          group.items.length > 1
            ? priceAggregatedOffer(firstLine.offer, {
                qty: group.quantity,
                unit: group.unit,
              })
            : firstLine.offer;
        return total + (offer.basketCost ?? offer.price);
      }, 0);
    }

    const rankedStores = Object.entries(storeCoverage).sort(([, a], [, b]) => {
      // Highest ingredient coverage first
      if (b.count !== a.count) return b.count - a.count;
      // Lowest total basket price second
      return a.basketTotal - b.basketTotal;
    });

    if (rankedStores.length > 0) {
      winningSingleStore = rankedStores[0][0];
    }
  }

  // 3️⃣ Final selection based on strategy
  let totalRecipeCost = 0;
  let totalBasketCost = 0;
  let totalPricedItems = 0;
  let defaultCurrency = "LKR";
  const selectedCartItems: Array<{
    index: number;
    supply: HowToSupply;
    offer: Offer;
    quantity: StandardizedQty;
  }> = [];
  const finalSupplyRows: Array<{ index: number; supply: HowToSupply }> = [];

  for (const [index, item] of evaluations.entries()) {
    if (item.isExcluded) {
      finalSupplyRows.push({ index, supply: item.supply });
      continue;
    }

    if (item.offers.length === 0) {
      item.supply.status = "unavailable";
      item.supply.note = "Unavailable / Not Found";
      finalSupplyRows.push({ index, supply: item.supply });
      continue;
    }

    // Sort candidate offers based on strategy
    if (strategy === "expensive") {
      item.offers.sort(
        (a, b) => getExpensiveStrategyScore(b) - getExpensiveStrategyScore(a),
      );
    } else if (
      strategy === "cheapest_per_unit" ||
      strategy === "cheapest_pro_rata"
    ) {
      // Unit Value: Lowest pro-rata unit cost, tiebreak by lowest basket cost
      item.offers.sort((a, b) => {
        const costDiff = (a.recipeCost ?? a.price) - (b.recipeCost ?? b.price);
        if (Math.abs(costDiff) > 0.01) return costDiff;
        return (a.basketCost ?? a.price) - (b.basketCost ?? b.price);
      });
    } else if (strategy === "cheapest_single_store" && winningSingleStore) {
      // Prioritize offers from the winning single store (sorted by lowest basket cost, tiebreak pro-rata)
      item.offers.sort((a, b) => {
        const aIsWinning = a.seller?.identifier === winningSingleStore;
        const bIsWinning = b.seller?.identifier === winningSingleStore;
        if (aIsWinning && !bIsWinning) return -1;
        if (!aIsWinning && bIsWinning) return 1;
        const basketDiff =
          (a.basketCost ?? a.price) - (b.basketCost ?? b.price);
        if (Math.abs(basketDiff) > 0.01) return basketDiff;
        return (a.recipeCost ?? a.price) - (b.recipeCost ?? b.price);
      });
    } else {
      // Default (cheapest / cheapest_basket): Minimum Basket Outlay (packPrice * packsNeeded)
      // If two options have the same basket cost, tiebreak by lowest pro-rata cost
      item.offers.sort((a, b) => {
        const basketDiff =
          (a.basketCost ?? a.price) - (b.basketCost ?? b.price);
        if (Math.abs(basketDiff) > 0.01) return basketDiff;
        return (a.recipeCost ?? a.price) - (b.recipeCost ?? b.price);
      });
    }

    const primaryOffer = item.offers[0];
    item.supply.status = "priced";
    item.supply.offers = item.offers;
    selectedCartItems.push({
      index,
      supply: item.supply,
      offer: primaryOffer,
      quantity: quantityForSku(item.supply, primaryOffer),
    });
  }

  const aggregatedCart = aggregateSkuQuantities(
    selectedCartItems.map((selected) => ({
      storeId: selected.offer.seller?.identifier || "unknown",
      productId:
        selected.offer.productId ||
        selected.offer.itemOffered?.sku ||
        selected.offer.itemOffered?.name ||
        "unknown",
      quantity: selected.quantity.qty,
      unit: selected.quantity.unit,
      item: selected,
    })),
  );

  for (const group of aggregatedCart) {
    const firstItem = group.items[0];
    let primaryOffer = firstItem.offer;
    let supply = firstItem.supply;

    if (group.items.length > 1) {
      primaryOffer = priceAggregatedOffer(primaryOffer, {
        qty: group.quantity,
        unit: group.unit,
      });
      const mergedNames = Array.from(
        new Set(group.items.map((item) => item.supply.name)),
      );
      supply = {
        ...firstItem.supply,
        name: mergedNames.join(" + "),
        requiredQuantity: {
          "@type": "QuantitativeValue",
          value: Math.round(group.quantity * 100) / 100,
          unitText: group.unit,
        },
        offers: [primaryOffer],
        note: `Combined quantities for ${mergedNames.join(", ")}`,
      };
    }

    defaultCurrency = primaryOffer.priceCurrency;
    totalRecipeCost += primaryOffer.recipeCost ?? primaryOffer.price;
    totalBasketCost += primaryOffer.basketCost ?? primaryOffer.price;
    totalPricedItems += 1;

    // Track in store breakdown
    const storeKey = primaryOffer.seller?.identifier || "unknown";
    const storeName = primaryOffer.seller?.name || "Unknown Supermarket";

    if (!storeStats[storeKey]) {
      storeStats[storeKey] = {
        storeName,
        itemCount: 0,
        recipeSubtotal: 0,
        basketSubtotal: 0,
        missingItems: [],
      };
    }
    storeStats[storeKey].itemCount += 1;
    storeStats[storeKey].recipeSubtotal +=
      primaryOffer.recipeCost ?? primaryOffer.price;
    storeStats[storeKey].basketSubtotal +=
      primaryOffer.basketCost ?? primaryOffer.price;

    finalSupplyRows.push({
      index: Math.min(...group.items.map((item) => item.index)),
      supply,
    });
  }

  enrichedIngredients.push(
    ...finalSupplyRows.sort((a, b) => a.index - b.index).map((row) => row.supply),
  );

  // Round breakdown totals
  const storeBreakdown: Record<string, StoreBreakdown> = {};
  for (const [k, v] of Object.entries(storeStats)) {
    storeBreakdown[k] = {
      ...v,
      recipeSubtotal: Math.round(v.recipeSubtotal * 100) / 100,
      basketSubtotal: Math.round(v.basketSubtotal * 100) / 100,
    };
  }

  // Assemble Top-Level AggregateOffer
  const aggregateOffer: AggregateOffer = {
    "@type": "AggregateOffer",
    priceCurrency: defaultCurrency,
    lowPrice: Math.round(totalRecipeCost * 100) / 100,
    highPrice: Math.round(totalBasketCost * 100) / 100,
    offerCount: totalPricedItems,
    priceSpecification: [
      {
        "@type": "UnitPriceSpecification",
        name: "Total Recipe Cost (Pro-rata)",
        price: Math.round(totalRecipeCost * 100) / 100,
        priceCurrency: defaultCurrency,
      },
      {
        "@type": "UnitPriceSpecification",
        name: "Total Basket Cost (Cashier Checkout)",
        price: Math.round(totalBasketCost * 100) / 100,
        priceCurrency: defaultCurrency,
      },
      {
        "@type": "UnitPriceSpecification",
        name: "Cost Per Serving",
        price: Math.round((totalRecipeCost / targetServings) * 100) / 100,
        priceCurrency: defaultCurrency,
      },
    ],
  };

  return {
    "@context": "https://schema.org",
    "@type": "Recipe",
    name: recipe.name,
    recipeYield: targetServings,
    offers: aggregateOffer,
    recipeIngredient: enrichedIngredients,
    storeBreakdown,
  };
}
