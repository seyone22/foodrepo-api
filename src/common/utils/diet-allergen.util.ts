// ---------------------------------------------------------------------------
// Deterministic Diet & Allergen Classifier (25+ Core Tags)
// Zero-LLM, taxonomy + name/alias + USDA foodCategory + macro-threshold engine
// ---------------------------------------------------------------------------

export type AllergenFlag =
  | "dairy"
  | "egg"
  | "fish"
  | "shellfish"
  | "tree-nut"
  | "peanut"
  | "wheat"
  | "gluten"
  | "soy"
  | "sesame";

export type AllergenFreeTag =
  | "dairy-free"
  | "egg-free"
  | "fish-free"
  | "shellfish-free"
  | "tree-nut-free"
  | "peanut-free"
  | "wheat-free"
  | "gluten-free"
  | "soy-free"
  | "sesame-free";

export type DietLabel =
  | "vegan"
  | "vegetarian"
  | "pescatarian"
  | "pork-free"
  | "alcohol-free"
  | "halal-friendly"
  | "high-protein"
  | "low-carb"
  | "keto-friendly"
  | "low-sodium"
  | "low-sugar"
  | "high-fiber";

export interface IngredientClassificationInput {
  name: string;
  aliases?: string[] | null;
  dietaryFlags?: string[] | null;
  partOf?: Array<{ id?: string | null; name: string }> | null;
  usdaFoodCategory?: string | null;
}

export interface IngredientDietAllergenResult {
  containsAllergens: AllergenFlag[];
  allergenFree: AllergenFreeTag[];
  dietLabels: DietLabel[];
  nonCompliantReasons: Record<string, string>;
}

export interface RecipeMacroPerServing {
  caloriesKcal: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  fiberG: number;
  sugarG: number;
  sodiumMg: number;
}

export interface RecipeDietAllergenResult {
  containsAllergens: AllergenFlag[];
  allergenFree: AllergenFreeTag[];
  dietLabels: DietLabel[];
  triggers: Record<string, string[]>;
}

const ALL_ALLERGENS: AllergenFlag[] = [
  "dairy",
  "egg",
  "fish",
  "shellfish",
  "tree-nut",
  "peanut",
  "wheat",
  "gluten",
  "soy",
  "sesame",
];

function buildSearchCorpus(input: IngredientClassificationInput): string {
  const parts: string[] = [input.name || ""];
  if (Array.isArray(input.aliases)) parts.push(...input.aliases);
  if (Array.isArray(input.partOf)) {
    for (const p of input.partOf) {
      if (p?.name) parts.push(p.name);
    }
  }
  if (input.usdaFoodCategory) parts.push(input.usdaFoodCategory);
  return parts.join(" | ").toLowerCase();
}

function hasAny(text: string, re: RegExp, excludeRe?: RegExp): boolean {
  if (excludeRe && excludeRe.test(text)) return false;
  return re.test(text);
}

// Careful culinary regexes with false-positive exclusions
const DAIRY_RE =
  /\b(milk|cream|butter|cheese|yogurt|yoghurt|curd|ghee|paneer|whey|casein|lactose|kefir|ricotta|mozzarella|cheddar|parmesan|mascarpone|brie|gouda|feta|gruyere|buttermilk|ice cream|milk powder|condensed milk|evaporated milk|heavy cream|double cream|cooking cream|whipping cream|sour cream|cream cheese|kiri)\b/i;
const DAIRY_EXCLUDE_RE =
  /\b(coconut milk|coconut cream|coconut butter|almond milk|oat milk|soy milk|soya milk|rice milk|cashew milk|hemp milk|plant milk|peanut butter|almond butter|cashew butter|cocoa butter|shea butter|nut butter|apple butter|butternut|vegan butter|vegan cheese|dairy[- ]?free|non[- ]?dairy|cream of tartar)\b/i;

const EGG_RE =
  /\b(eggs?|biththara|mayonnaise|mayo|meringue|albumin|egg yolk|egg white|quail egg|duck egg)\b/i;
const EGG_EXCLUDE_RE = /\b(eggplant|eggfruit|nutmeg|vegan mayo|egg[- ]?free)\b/i;

const FISH_RE =
  /\b(fish|tuna|salmon|sprats?|halmasso|maldive fish|umbalakada|mackerel|sardines?|anchov(?:y|ies)|tilapia|cod|herring|trout|seer fish|thalapath|kelawalla|balaya|salaya|linna|paraw|barramundi|mullet|catfish|snapper|grouper|fish sauce|worcestershire|dashi|bonito|katsuobushi|karawala|jaadi|dried fish|dry fish|canned fish)\b/i;

const SHELLFISH_RE =
  /\b(shrimp|prawns?|isso|crabs?|kakuluwo|lobster|squid|cuttlefish|dallo|octopus|clams?|mussels?|oysters?|scallops?|crayfish|crawfish|krill|oyster sauce|shrimp paste|belacan|shellfish)\b/i;

const TREE_NUT_RE =
  /\b(almonds?|cashews?|kaju|walnuts?|pecans?|pistachios?|hazelnuts?|macadamia|brazil nuts?|pine nuts?|chestnuts?|marzipan|praline|tree nuts?)\b/i;
const TREE_NUT_EXCLUDE_RE =
  /\b(rata kaju|water chestnuts?|nutmeg|butternut|coconut)\b/i;

const PEANUT_RE = /\b(peanuts?|groundnuts?|rata kaju|peanut butter|peanut oil)\b/i;

const WHEAT_RE =
  /\b(wheat|all[- ]?purpose flour|plain flour|bread flour|cake flour|self[- ]?raising flour|atta|maida|semolina|rava|couscous|bulgur|farro|spelt|seitan|pasta|spaghetti|macaroni|noodles?|bread|breadcrumbs|panko|croutons?|tortillas?|roti|naan|chapati|paratha|soy sauce|shoyu|teriyaki|crackers?|biscuits?|wafers?)\b/i;
const WHEAT_EXCLUDE_RE =
  /\b(rice flour|corn ?flour|chickpea flour|gram flour|besan|kurakkan|millet flour|almond flour|coconut flour|tapioca|cassava|manioc|rice noodles?|glass noodles?|buckwheat|gluten[- ]?free|wheat[- ]?free|tamari|corn tortillas?)\b/i;

const GLUTEN_EXTRA_RE = /\b(barley|rye|malt|triticale|gluten)\b/i;

const SOY_RE =
  /\b(soy|soya|tofu|tempeh|edamame|miso|tamari|soy sauce|shoyu|tvp|soya meat|textured vegetable protein)\b/i;

const SESAME_RE = /\b(sesame|thala|tahini|halva|gomashio)\b/i;

const PORK_RE =
  /\b(pork|bacon|ham|prosciutto|pancetta|pepperoni|salami|chorizo|lard|swine|pig|boar)\b/i;
const PORK_EXCLUDE_RE =
  /\b(chicken bacon|beef bacon|turkey bacon|vegan bacon|pork[- ]?free|halal)\b/i;

const MEAT_RE =
  /\b(chicken|beef|mutton|lamb|goat|turkey|duck|venison|veal|liver|kidney|sausage|meatball|minced meat|steak|brisket|ribs?|bone broth|beef stock|chicken stock|tallow|suet|gelatin|poultry|meat|pate|pâté)\b/i;
const MEAT_EXCLUDE_RE =
  /\b(soya meat|soy meat|mock duck|vegan chicken|meatless|plant[- ]?based|nutmeg|coconut meat|sweetmeat)\b/i;

const HONEY_RE = /\b(honey|beeswax)\b/i;
const HONEY_EXCLUDE_RE = /\b(honeydew)\b/i;

const ALCOHOL_RE =
  /\b(wine|beer|rum|whisk(?:e)?y|vodka|gin|brandy|arrack|toddy|sake|mirin|bourbon|tequila|liqueur|cider|champagne|sherry|marsala|alcohol)\b/i;
const ALCOHOL_EXCLUDE_RE =
  /\b(wine vinegar|rice vinegar|cider vinegar|apple cider vinegar|non[- ]?alcoholic|alcohol[- ]?free|ginger beer|root beer)\b/i;

export function classifyIngredientDietAndAllergens(
  input: IngredientClassificationInput,
): IngredientDietAllergenResult {
  const nameLower = (input.name || "").toLowerCase().trim();
  const corpus = buildSearchCorpus(input);
  const explicitFlags = new Set(
    (input.dietaryFlags || []).map((f) => f.toLowerCase().trim()),
  );

  // Check primary name first for exclusions (so e.g. "coconut milk" isn't poisoned by "milk" in aliases/partOf)
  const isDairy =
    !DAIRY_EXCLUDE_RE.test(nameLower) &&
    (hasAny(nameLower, DAIRY_RE, DAIRY_EXCLUDE_RE) ||
      hasAny(corpus, DAIRY_RE, DAIRY_EXCLUDE_RE));

  const isEgg =
    !EGG_EXCLUDE_RE.test(nameLower) &&
    (hasAny(nameLower, EGG_RE, EGG_EXCLUDE_RE) ||
      hasAny(corpus, EGG_RE, EGG_EXCLUDE_RE));

  const isFish = FISH_RE.test(nameLower) || FISH_RE.test(corpus);
  const isShellfish = SHELLFISH_RE.test(nameLower) || SHELLFISH_RE.test(corpus);

  const isTreeNut =
    !TREE_NUT_EXCLUDE_RE.test(nameLower) &&
    (hasAny(nameLower, TREE_NUT_RE, TREE_NUT_EXCLUDE_RE) ||
      hasAny(corpus, TREE_NUT_RE, TREE_NUT_EXCLUDE_RE));

  const isPeanut = PEANUT_RE.test(nameLower) || PEANUT_RE.test(corpus);

  const isWheat =
    !WHEAT_EXCLUDE_RE.test(nameLower) &&
    (hasAny(nameLower, WHEAT_RE, WHEAT_EXCLUDE_RE) ||
      hasAny(corpus, WHEAT_RE, WHEAT_EXCLUDE_RE));

  const isGluten =
    isWheat ||
    (!/\bgluten[- ]?free\b/i.test(corpus) && GLUTEN_EXTRA_RE.test(corpus));

  const isSoy = SOY_RE.test(nameLower) || SOY_RE.test(corpus);
  const isSesame = SESAME_RE.test(nameLower) || SESAME_RE.test(corpus);

  const isPureEggName =
    /\b(eggs?|biththara)\b/i.test(nameLower) &&
    !/\b(bacon|ham|pork|beef|sausage|meat)\b/i.test(nameLower);

  const isPork =
    !PORK_EXCLUDE_RE.test(nameLower) &&
    (hasAny(nameLower, PORK_RE, PORK_EXCLUDE_RE) ||
      hasAny(corpus, PORK_RE, PORK_EXCLUDE_RE));

  const isMeat =
    isPork ||
    (!isPureEggName &&
      !MEAT_EXCLUDE_RE.test(nameLower) &&
      (hasAny(nameLower, MEAT_RE, MEAT_EXCLUDE_RE) ||
        hasAny(corpus, MEAT_RE, MEAT_EXCLUDE_RE)));

  const isHoney =
    !HONEY_EXCLUDE_RE.test(nameLower) &&
    (hasAny(nameLower, HONEY_RE, HONEY_EXCLUDE_RE) ||
      hasAny(corpus, HONEY_RE, HONEY_EXCLUDE_RE));

  const isAlcohol =
    !ALCOHOL_EXCLUDE_RE.test(nameLower) &&
    (hasAny(nameLower, ALCOHOL_RE, ALCOHOL_EXCLUDE_RE) ||
      hasAny(corpus, ALCOHOL_RE, ALCOHOL_EXCLUDE_RE));

  const containsAllergens: AllergenFlag[] = [];
  if (isDairy) containsAllergens.push("dairy");
  if (isEgg) containsAllergens.push("egg");
  if (isFish) containsAllergens.push("fish");
  if (isShellfish) containsAllergens.push("shellfish");
  if (isTreeNut) containsAllergens.push("tree-nut");
  if (isPeanut) containsAllergens.push("peanut");
  if (isWheat) containsAllergens.push("wheat");
  if (isGluten) containsAllergens.push("gluten");
  if (isSoy) containsAllergens.push("soy");
  if (isSesame) containsAllergens.push("sesame");

  const containsSet = new Set(containsAllergens);
  const allergenFree: AllergenFreeTag[] = ALL_ALLERGENS.filter(
    (a) => !containsSet.has(a),
  ).map((a) => `${a}-free` as AllergenFreeTag);

  const dietLabels: DietLabel[] = [];
  const nonCompliantReasons: Record<string, string> = {};

  const isVegan =
    !isMeat && !isFish && !isShellfish && !isDairy && !isEgg && !isHoney;
  const isVegetarian = !isMeat && !isFish && !isShellfish;
  const isPescatarian = !isMeat;
  const isPorkFree = !isPork;
  const isAlcoholFree = !isAlcohol;
  const isHalalFriendly = !isPork && !isAlcohol;

  if (isVegan || explicitFlags.has("vegan")) {
    dietLabels.push("vegan");
  } else {
    const reasons = [
      isMeat && "meat",
      isFish && "fish",
      isShellfish && "shellfish",
      isDairy && "dairy",
      isEgg && "egg",
      isHoney && "honey",
    ].filter(Boolean);
    nonCompliantReasons.vegan = `Contains ${reasons.join(", ")}`;
  }

  if (isVegetarian || explicitFlags.has("vegetarian")) {
    dietLabels.push("vegetarian");
  } else {
    const reasons = [isMeat && "meat", isFish && "fish", isShellfish && "shellfish"].filter(Boolean);
    nonCompliantReasons.vegetarian = `Contains ${reasons.join(", ")}`;
  }

  if (isPescatarian) {
    dietLabels.push("pescatarian");
  } else {
    nonCompliantReasons.pescatarian = "Contains meat/poultry";
  }

  if (isPorkFree) {
    dietLabels.push("pork-free");
  } else {
    nonCompliantReasons["pork-free"] = "Contains pork";
  }

  if (isAlcoholFree) {
    dietLabels.push("alcohol-free");
  } else {
    nonCompliantReasons["alcohol-free"] = "Contains alcohol";
  }

  if (isHalalFriendly || explicitFlags.has("halal")) {
    dietLabels.push("halal-friendly");
  } else {
    const reasons = [isPork && "pork", isAlcohol && "alcohol"].filter(Boolean);
    nonCompliantReasons["halal-friendly"] = `Contains ${reasons.join(", ")}`;
  }

  return {
    containsAllergens,
    allergenFree,
    dietLabels,
    nonCompliantReasons,
  };
}

export function classifyRecipeDietAndAllergens(
  items: Array<{ displayName: string; classification: IngredientDietAllergenResult }>,
  perServingMacros?: RecipeMacroPerServing | null,
): RecipeDietAllergenResult {
  const allergenTriggers: Record<string, Set<string>> = {};
  const dietTriggers: Record<string, Set<string>> = {};

  const recipeAllergens = new Set<AllergenFlag>();
  const coreDiets: DietLabel[] = [
    "vegan",
    "vegetarian",
    "pescatarian",
    "pork-free",
    "alcohol-free",
    "halal-friendly",
  ];
  const brokenDiets = new Set<DietLabel>();

  for (const item of items) {
    for (const allergen of item.classification.containsAllergens) {
      recipeAllergens.add(allergen);
      if (!allergenTriggers[allergen]) allergenTriggers[allergen] = new Set();
      allergenTriggers[allergen].add(item.displayName);
    }

    const itemDietSet = new Set(item.classification.dietLabels);
    for (const diet of coreDiets) {
      if (!itemDietSet.has(diet)) {
        brokenDiets.add(diet);
        if (!dietTriggers[diet]) dietTriggers[diet] = new Set();
        dietTriggers[diet].add(item.displayName);
      }
    }
  }

  const containsAllergens = ALL_ALLERGENS.filter((a) => recipeAllergens.has(a));
  const allergenFree: AllergenFreeTag[] = ALL_ALLERGENS.filter(
    (a) => !recipeAllergens.has(a),
  ).map((a) => `${a}-free` as AllergenFreeTag);

  const dietLabels: DietLabel[] = coreDiets.filter((d) => !brokenDiets.has(d));

  // Macro-derived diet tags (FDA / standard nutrition definitions)
  if (perServingMacros && perServingMacros.caloriesKcal > 0) {
    const netCarbs = Math.max(0, perServingMacros.carbsG - perServingMacros.fiberG);
    const proteinPctKcal =
      ((perServingMacros.proteinG * 4) / perServingMacros.caloriesKcal) * 100;
    const fatPctKcal =
      ((perServingMacros.fatG * 9) / perServingMacros.caloriesKcal) * 100;

    if (perServingMacros.proteinG >= 20 || proteinPctKcal >= 25) {
      dietLabels.push("high-protein");
    }
    if (netCarbs <= 20) {
      dietLabels.push("low-carb");
    }
    if (netCarbs <= 10 && fatPctKcal >= 60) {
      dietLabels.push("keto-friendly");
    }
    if (perServingMacros.sodiumMg <= 140) {
      dietLabels.push("low-sodium");
    }
    if (perServingMacros.sugarG <= 5) {
      dietLabels.push("low-sugar");
    }
    if (perServingMacros.fiberG >= 5) {
      dietLabels.push("high-fiber");
    }
  }

  const triggers: Record<string, string[]> = {};
  for (const [k, set] of Object.entries(allergenTriggers)) {
    triggers[k] = Array.from(set);
  }
  for (const [k, set] of Object.entries(dietTriggers)) {
    triggers[`not-${k}`] = Array.from(set);
  }

  return {
    containsAllergens,
    allergenFree,
    dietLabels,
    triggers,
  };
}
