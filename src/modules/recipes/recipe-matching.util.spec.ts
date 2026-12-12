import {
  isNonFoodIngredientQuery,
  isPantryStaple,
  isRelevantProduct,
  normalizeIngredientQueries,
  scoreProductRelevance,
} from './recipe-matching.util';

describe('recipe ingredient matching normalization', () => {
  it('strips modifiers at word boundaries without corrupting ingredient words', () => {
    expect(normalizeIngredientQueries('canola oil')).toEqual(['canola oil']);
    expect(normalizeIngredientQueries('pearl barley')).toEqual([
      'pearl barley',
    ]);
    expect(
      normalizeIngredientQueries('frozen diced boneless chicken breast'),
    ).toEqual(['chicken breast']);
    expect(normalizeIngredientQueries('freshly grated potatoes')).toEqual([
      'potato',
    ]);
    expect(normalizeIngredientQueries('sliced ripe tomatoes')).toEqual([
      'tomato',
    ]);
    expect(normalizeIngredientQueries('crushed berries')).toEqual(['berry']);
    expect(normalizeIngredientQueries('block')).toEqual(['block']);
    expect(scoreProductRelevance('block', 'Magic Choko Block Choco')).toBe(0);
  });

  it('splits alternatives and applies morphology and culinary synonyms', () => {
    expect(normalizeIngredientQueries('lemons or limes (2.5 unit)')).toEqual([
      'lemon',
      'lime',
    ]);
    expect(normalizeIngredientQueries('cilantro')).toEqual(['coriander leaf']);
    expect(
      normalizeIngredientQueries('serrano or jalapeño chili peppers'),
    ).toEqual(['serrano', 'chili']);
    expect(normalizeIngredientQueries('jalapeno pepper')).toEqual(['chili']);
    expect(normalizeIngredientQueries('bird eye chili')).toEqual(['chili']);
    expect(normalizeIngredientQueries('whole allspice')).toEqual([
      'allspice',
      'pimento',
    ]);
    expect(normalizeIngredientQueries('hummus couscous asparagus')).toEqual([
      'hummus couscous asparagus',
    ]);
  });

  it('treats only plain water and ice variants as pantry staples', () => {
    for (const query of [
      'water',
      'tap water',
      'filtered water',
      'cold water',
      'room temperature drinking water',
      'crushed ice',
      'shaved ice',
      'cubed ice',
      'ice cubes',
    ]) {
      expect(isPantryStaple(query)).toBe(true);
    }

    for (const query of [
      'coconut water',
      'rose water',
      'tonic water',
      'soda water',
      'sparkling water',
      'mineral water',
      'spring water',
      'distilled water',
      'ice cream',
      'ice cube tray',
      'iceberg',
      'whale skin with attached blubber',
    ]) {
      expect(isPantryStaple(query)).toBe(false);
    }
  });

  it('splits long alternatives before matching rather than diluting the query', () => {
    expect(
      normalizeIngredientQueries('finely ground cornmeal or all-purpose flour'),
    ).toEqual(['cornmeal', 'flour']);
    expect(
      normalizeIngredientQueries(
        'full synthetic SAE 5W-30 automotive engine motor oil',
      ),
    ).toEqual(['motor oil']);
  });

  it('requires a head-noun match and scores it above modifiers', () => {
    expect(
      scoreProductRelevance(
        'spiced coconut palm vinegar',
        'Coconut Palm Vinegar',
      ),
    ).toBeGreaterThanOrEqual(3.5);
    expect(
      scoreProductRelevance('spiced coconut palm vinegar', 'Coconut'),
    ).toBe(0);
    expect(scoreProductRelevance('motor oil', 'Turkey Vegetable Oil')).toBe(0);
    expect(
      scoreProductRelevance('scotch whisky', 'Munchee Bourbon, 100g'),
    ).toBe(0);
    expect(
      scoreProductRelevance('beaver tail', 'Mccurrie Party Cock Tail'),
    ).toBe(0);
    expect(
      scoreProductRelevance('fugu sashimi block', 'Magic Choko Block Choco'),
    ).toBe(0);
    expect(
      scoreProductRelevance(
        'aquarium gravel pebbles',
        'Ritzbury Pebbles Party Pack',
      ),
    ).toBe(0);
  });

  it('applies snack intent gates without blocking explicit confectionery queries', () => {
    const malibanWafer = 'Maliban Chocolate Wafer';
    expect(scoreProductRelevance('whisky', malibanWafer)).toBe(0);
    expect(scoreProductRelevance('flour', malibanWafer)).toBe(0);
    expect(
      scoreProductRelevance('chocolate wafer', malibanWafer),
    ).toBeGreaterThan(0);
    expect(
      scoreProductRelevance('curry powder', 'Wijaya Curry Powder'),
    ).toBeGreaterThan(0);
    expect(
      scoreProductRelevance('chocolate wafer', 'Wijaya Chocolate Wafer'),
    ).toBeGreaterThan(0);
    expect(scoreProductRelevance('salsa', 'Tetos Savoury Salsa')).toBe(0);
  });

  it('keeps allspice tied to its lexical synonyms, not broad berry or spice matches', () => {
    expect(scoreProductRelevance('allspice', 'Sunquick Berry Mix')).toBe(0);
    expect(scoreProductRelevance('allspice', 'Cinnamon Spice Mix')).toBe(0);
    expect(scoreProductRelevance('allspice', 'Pimento Powder')).toBeGreaterThan(
      0,
    );
  });

  it('surfaces non-food intent for category-aware filtering', () => {
    expect(isNonFoodIngredientQuery('dishwashing liquid lemon')).toBe(true);
    expect(isNonFoodIngredientQuery('Portland cement powder')).toBe(true);
    expect(isNonFoodIngredientQuery('cat food')).toBe(true);
    expect(isNonFoodIngredientQuery('lemons or limes')).toBe(false);
    expect(
      isRelevantProduct(['toothpaste'], 'Toothpaste', ['Personal Care']),
    ).toBe(true);
    expect(isRelevantProduct(['flour'], 'Flour', ['Household Cleaning'])).toBe(
      false,
    );
    expect(
      isRelevantProduct(['cement'], 'Portland Cement Powder', ['Hardware']),
    ).toBe(true);
  });
});
