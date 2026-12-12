const NOISE_MODIFIERS = [
  'room temperature',
  'heavy duty',
  'food grade',
  'all purpose',
  'full synthetic',
  'synthetic',
  'extra virgin',
  'extra coarse',
  'ultra soft',
  'tear free',
  'unscented',
  'washable',
  'dustless',
  'refillable',
  'unsweetened',
  'concentrated',
  'unrefined',
  'seedless',
  'boneless',
  'skinless',
  'uncooked',
  'artificial',
  'imported',
  'industrial',
  'refined',
  'fermented',
  'marinated',
  'pickled',
  'powdered',
  'granulated',
  'shredded',
  'coarsely',
  'sweetened',
  'unsalted',
  'unbleached',
  'freshly',
  'diluted',
  'filtered',
  'purified',
  'lukewarm',
  'chilled',
  'frozen',
  'canned',
  'tinned',
  'jarred',
  'bottled',
  'natural',
  'organic',
  'cooked',
  'boiled',
  'steamed',
  'fried',
  'baked',
  'roasted',
  'toasted',
  'grilled',
  'smoked',
  'cured',
  'peeled',
  'pitted',
  'seeded',
  'flaked',
  'chopped',
  'finely',
  'minced',
  'grated',
  'sliced',
  'diced',
  'cubed',
  'crushed',
  'ground',
  'dried',
  'fresh',
  'whole',
  'raw',
  'dry',
  'pure',
  'local',
  'ripe',
  'virgin',
  'extra',
  'instant',
  'quick',
  'clean',
  'drinking',
  'warm',
  'hot',
  'cold',
  'tap',
  'boiling',
  'chilli',
  'salted',
  'sae',
  'automotive',
  'engine',
];

const CONTAINER_AND_UNIT_WORDS = [
  'blocks',
  'block',
  'bars',
  'bar',
  'packs',
  'pack',
  'packets',
  'packet',
  'bottles',
  'bottle',
  'jars',
  'jar',
  'tins',
  'tin',
  'cans',
  'can',
  'boxes',
  'box',
  'bags',
  'bag',
  'pouches',
  'pouch',
  'rolls',
  'roll',
  'sheets',
  'sheet',
  'tubes',
  'tube',
  'tubs',
  'tub',
  'cups',
  'cup',
  'pieces',
  'piece',
  'slices',
  'slice',
  'cloves',
  'clove',
  'sprigs',
  'sprig',
  'bunches',
  'bunch',
  'heads',
  'head',
  'units',
  'unit',
  'dashes',
  'dash',
  'pinches',
  'pinch',
  'drops',
  'drop',
];

const PANTRY_PREPARATION_WORDS = [
  'room temperature',
  'lukewarm',
  'filtered',
  'purified',
  'drinking',
  'boiling',
  'boiled',
  'chilled',
  'crushed',
  'shaved',
  'cubed',
  'tap',
  'warm',
  'clean',
  'cold',
  'hot',
  'block',
  'cube',
  'cubes',
];

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'for',
  'from',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
]);

const INVARIANT_NOUNS = new Set([
  'asparagus',
  'beans',
  'couscous',
  'fish',
  'grits',
  'hummus',
  'lentils',
  'molasses',
  'oats',
  'peas',
  'rice',
  'series',
  'sheep',
  'species',
  'news',
]);

const IRREGULAR_PLURALS: Record<string, string> = {
  brownies: 'brownie',
  cookies: 'cookie',
  olives: 'olive',
  shoes: 'shoe',
  smoothies: 'smoothie',
};
const F_VES_PLURALS = new Set([
  'calves',
  'halves',
  'leaves',
  'loaves',
  'scarves',
  'selves',
  'shelves',
  'thieves',
  'wolves',
  'wharves',
]);
const FE_PLURAL_FORMS = new Set(['knives', 'lives', 'wives']);

const HEAD_NOUN_SYNONYMS: Record<string, string[]> = {
  allspice: ['pimento'],
  chili: ['chilli'],
  coriander: ['cilantro'],
  leaf: ['leaves'],
  pimento: ['allspice'],
};

const SNACK_CONFECTIONERY_TOKENS = [
  'biscuit',
  'biscuits',
  'wafer',
  'wafers',
  'cookie',
  'cookies',
  'cracker',
  'crackers',
  'chocolate',
  'choco',
  'toffee',
  'candy',
  'candies',
  'lollipop',
  'pudding',
  'dessert',
  'ice cream',
  'rusk',
  'cake',
  'cupcake',
  'brownie',
  'murukku',
  'mixture',
  'savoury',
  'savouries',
  'bite',
  'bites',
  'chip',
  'chips',
  'crisp',
  'crisps',
  'popcorn',
  'marshmallow',
];

const SNACK_BRAND_TOKENS = [
  'munchee',
  'maliban',
  'ritzbury',
  'kandos',
  'daintee',
  'tetos',
  'tiara',
  'revello',
  'edna',
  'freelan',
  'luckyland',
];

const NON_FOOD_TOKENS = [
  'soap',
  'shampoo',
  'conditioner',
  'toothpaste',
  'toothbrush',
  'mouthwash',
  'detergent',
  'dishwash',
  'dishwashing',
  'dishwashing liquid',
  'bleach',
  'cleaner',
  'disinfectant',
  'sanitizer',
  'glue',
  'adhesive',
  'tape',
  'battery',
  'batteries',
  'wire',
  'cable',
  'plug',
  'cement',
  'plaster',
  'paint',
  'varnish',
  'incense',
  'coil',
  'repellent',
  'trap',
  'poison',
  'rat',
  'mosquito',
  'wiper',
  'earrings',
  'jewelry',
  'pen',
  'pencil',
  'chalk',
  'foil',
  'tissue',
  'serviette',
  'cotton buds',
  'swab',
  'balm',
  'vaseline',
  'polish',
  'coolant',
  'antifreeze',
  'kerosene',
  'match',
  'matches',
  'matchbox',
  'razor',
  'deodorant',
  'chlorine',
  'gravel',
  'aquarium',
  'cat food',
  'dog food',
  'pet food',
  'kibble',
  'kibbles',
  'fertilizer',
  'coco peat',
  'rat poison',
];

const COMMERCIAL_WATER_MODIFIERS = [
  'rose',
  'coconut',
  'tonic',
  'soda',
  'sparkling',
  'mineral',
  'spring',
  'distilled',
];

const COMMERCIAL_ICE_PHRASES = ['ice cream', 'ice cube tray', 'iceberg'];
const CONTAINER_ONLY_QUERY_WORDS = new Set(
  normalizedTerms(CONTAINER_AND_UNIT_WORDS),
);

function singularizeToken(token: string): string {
  if (INVARIANT_NOUNS.has(token)) return token;
  if (IRREGULAR_PLURALS[token]) return IRREGULAR_PLURALS[token];
  if (token.endsWith('ves') && token.length > 4) {
    const stem = token.slice(0, -3);
    if (FE_PLURAL_FORMS.has(token)) return `${stem}fe`;
    if (F_VES_PLURALS.has(token)) return `${stem}f`;
    return token.slice(0, -1);
  }
  if (token.length > 4 && token.endsWith('ies')) {
    return `${token.slice(0, -3)}y`;
  }
  if (
    token.length > 4 &&
    (token.endsWith('oes') ||
      token.endsWith('ches') ||
      token.endsWith('shes') ||
      token.endsWith('xes') ||
      token.endsWith('sses'))
  ) {
    return token.slice(0, -2);
  }
  if (
    token.length > 3 &&
    token.endsWith('s') &&
    !token.endsWith('ss') &&
    !token.endsWith('us')
  ) {
    return token.slice(0, -1);
  }
  return token;
}

function lexicalText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\bbaking\s+blocks?\b/g, ' ')
    .replace(/\bcilantro\b/g, 'coriander leaf')
    .replace(
      /\b(?:jalapeno|serrano|habanero|cayenne|bird eye|green|red)\s+(?:chili(?:es)?|chilli(?:es)?|pepper)s?\b/g,
      ' chili ',
    )
    .replace(/\bchil(?:i|li)\s+peppers?\b/g, ' chili ')
    .replace(/\bchilli\b/g, 'chili')
    .replace(/\bchoco\b/g, 'chocolate')
    .replace(/\b\d+\s*[a-z]?\s*-\s*\d+\b/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*[a-z]+\b/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function removeWholeWords(value: string, words: string[]): string {
  return [...words]
    .sort((a, b) => b.length - a.length)
    .reduce(
      (current, word) =>
        current.replace(new RegExp(`\\b${escapeRegExp(word)}\\b`, 'g'), ' '),
      value,
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function singularizedTokens(value: string): string[] {
  return lexicalText(value).split(' ').filter(Boolean).map(singularizeToken);
}

function containsPhrase(text: string, phrase: string): boolean {
  const haystack = singularizedTokens(text);
  const needle = singularizedTokens(phrase);
  if (needle.length === 0 || needle.length > haystack.length) return false;
  return haystack.some((_, start) =>
    needle.every((token, offset) => haystack[start + offset] === token),
  );
}

function normalizedTerms(terms: string[]): string[] {
  return Array.from(
    new Set(terms.map((term) => singularizedTokens(term).join(' '))),
  );
}

function cleanPhrase(value: string): string {
  const lexical = lexicalText(value);
  const originalWords = lexical
    .split(' ')
    .filter(Boolean)
    .map(singularizeToken)
    .filter((word) => !STOP_WORDS.has(word));
  const stripped = removeWholeWords(lexical, [
    ...NOISE_MODIFIERS,
    ...CONTAINER_AND_UNIT_WORDS,
  ]);
  const normalizedWords = stripped
    .split(' ')
    .filter(Boolean)
    .map(singularizeToken)
    .filter((word) => !STOP_WORDS.has(word));

  return (normalizedWords.length > 0 ? normalizedWords : originalWords).join(
    ' ',
  );
}

export function normalizeIngredientQueries(input: string): string[] {
  const alternatives = input
    .split(/\s+\bor\b\s+/i)
    .map(cleanPhrase)
    .filter(Boolean);
  const normalized: string[] = [];

  for (const alternative of alternatives) {
    const aliasCandidates =
      alternative === 'allspice' ? [alternative, 'pimento'] : [alternative];
    for (const candidate of aliasCandidates) {
      if (!normalized.includes(candidate)) normalized.push(candidate);
    }
  }

  return normalized;
}

export function isNonFoodIngredientQuery(input: string): boolean {
  return normalizedTerms(NON_FOOD_TOKENS).some((term) =>
    containsPhrase(input, term),
  );
}

export function isPantryStaple(rawQuery: string): boolean {
  const raw = lexicalText(rawQuery);
  const hasWater = containsPhrase(raw, 'water');
  const hasIce = containsPhrase(raw, 'ice');

  if (
    COMMERCIAL_ICE_PHRASES.some((phrase) => containsPhrase(raw, phrase)) ||
    (hasWater &&
      COMMERCIAL_WATER_MODIFIERS.some((modifier) =>
        containsPhrase(raw, modifier),
      ))
  ) {
    return false;
  }

  const remainder = removeWholeWords(raw, PANTRY_PREPARATION_WORDS);
  const core = (remainder || raw)
    .split(' ')
    .filter(Boolean)
    .map(singularizeToken)
    .filter((word) => !STOP_WORDS.has(word))
    .join(' ');
  return core === 'water' || core === 'ice';
}

function categoryIntentAllows(
  query: string,
  productName: string,
  categoryPath?: string[] | null,
): boolean {
  const normalizedSnackTerms = normalizedTerms(SNACK_CONFECTIONERY_TOKENS);
  const normalizedBrandTerms = normalizedTerms(SNACK_BRAND_TOKENS);
  const productSnackTerms = normalizedSnackTerms.filter((term) =>
    containsPhrase(productName, term),
  );
  const querySnackTerms = normalizedSnackTerms.filter((term) =>
    containsPhrase(query, term),
  );
  const isSnackDepartment = categoryPath?.some((category) =>
    /snack|confectionery|bakery treats?/i.test(category),
  );
  if (isSnackDepartment && querySnackTerms.length === 0) return false;

  if (productSnackTerms.some((term) => !querySnackTerms.includes(term))) {
    return false;
  }

  const productBrands = normalizedBrandTerms.filter((term) =>
    containsPhrase(productName, term),
  );
  const queryNamesBrand = productBrands.some((brand) =>
    containsPhrase(query, brand),
  );
  if (
    productBrands.length > 0 &&
    !queryNamesBrand &&
    productSnackTerms.length === 0
  ) {
    return false;
  }

  return normalizedTerms(NON_FOOD_TOKENS)
    .filter((term) => containsPhrase(productName, term))
    .every((term) => containsPhrase(query, term));
}

export function scoreProductRelevance(
  query: string,
  productName: string,
  categoryPath?: string[] | null,
): number {
  const queryTokens = cleanPhrase(query)
    .split(' ')
    .filter((token) => token && !STOP_WORDS.has(token));
  const productTokens = new Set(
    cleanPhrase(productName).split(' ').filter(Boolean),
  );
  if (queryTokens.length === 0 || productTokens.size === 0) return 0;
  if (!categoryIntentAllows(query, productName, categoryPath)) return 0;

  const headNoun = queryTokens[queryTokens.length - 1];
  if (queryTokens.length === 1 && CONTAINER_ONLY_QUERY_WORDS.has(headNoun)) {
    return 0;
  }
  const headSynonyms = HEAD_NOUN_SYNONYMS[headNoun] ?? [];
  if (![headNoun, ...headSynonyms].some((token) => productTokens.has(token))) {
    return 0;
  }

  const queryHasAllspice = queryTokens.includes('allspice');
  if (
    queryHasAllspice &&
    !['allspice', 'pimento'].some((token) => productTokens.has(token))
  ) {
    return 0;
  }

  const matchedModifiers = queryTokens
    .slice(0, -1)
    .filter((token) => productTokens.has(token)).length;
  const score = 2.5 + matchedModifiers;
  const minimumScore = queryTokens.length > 1 ? 3.5 : 2.5;

  if (
    categoryPath?.some((category) =>
      /household|hardware|personal care|stationery|cleaning|pet|pharmacy|homeware/i.test(
        category,
      ),
    ) &&
    !isNonFoodIngredientQuery(query)
  ) {
    return 0;
  }

  return score >= minimumScore ? score : 0;
}

export function isRelevantProduct(
  queries: string[],
  productName: string,
  categoryPath?: string[] | null,
): boolean {
  return queries.some(
    (query) => scoreProductRelevance(query, productName, categoryPath) > 0,
  );
}
