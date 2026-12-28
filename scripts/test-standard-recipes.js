// Standardized regression test suite for the 3 Preppy Kitchen recipes:
// 1. Chili (https://preppykitchen.com/chili-recipe/)
// 2. Apple Pie (https://preppykitchen.com/apple-pie/)
// 3. Mud Pie (https://preppykitchen.com/mud-pie/)
require('dotenv').config();
const postgres = require('postgres');

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('Error: DATABASE_URL environment variable is required.');
  process.exit(1);
}
const sql = postgres(databaseUrl);

async function runStandardTests() {
  console.log('Running Standardized Recipe Regression Test Suite...\n');

  let failureCount = 0;

  function assert(condition, message) {
    if (!condition) {
      console.error(`FAIL: ${message}`);
      failureCount++;
    } else {
      console.log(`PASS: ${message}`);
    }
  }

  try {
    // 1. Database Check: Multi-mapping constraint exists
    const constraintRes = await sql`
      SELECT conname FROM pg_constraint 
      WHERE conrelid = 'foodrepo.mappings'::regclass 
        AND conname = 'mappings_single_matched_ingredient_check';
    `;
    assert(constraintRes.length === 1, 'Database constraint mappings_single_matched_ingredient_check is active');

    // 2. Check that no records violate single ingredient mapping
    const multiMapRes = await sql`
      SELECT count(*) as count FROM foodrepo.mappings WHERE cardinality(matched_ingredients) > 1;
    `;
    assert(parseInt(multiMapRes[0].count, 10) === 0, 'Zero multi-mapped product records in foodrepo.mappings');

    // 3. Recipe 1: Apple Pie Checks
    console.log('\n--- Checking Recipe: Apple Pie (https://preppykitchen.com/apple-pie/) ---');
    
    // Check apple varieties
    const appleIngRes = await sql`
      SELECT varieties FROM foodrepo.ingredients WHERE name = 'apple';
    `;
    const extractNames = (arr) => (arr || []).map((item) => (typeof item === 'string' ? item : item?.name)).filter(Boolean);
    const appleVarieties = extractNames(appleIngRes[0]?.varieties);
    assert(!appleVarieties.includes('wood apple'), 'Apple varieties does not include wood apple');
    assert(!appleVarieties.includes('custard apple'), 'Apple varieties does not include custard apple');
    assert(!appleVarieties.includes('rose apple'), 'Apple varieties does not include rose apple');
    assert(!appleVarieties.includes('lemonade'), 'Apple varieties does not include lemonade');
    assert(appleVarieties.includes('green apple') || appleVarieties.includes('granny smith apple'), 'Apple varieties includes green apple or granny smith apple');

    // Check sugar decoupling from tea
    const teaRes = await sql`
      SELECT part_of FROM foodrepo.ingredients WHERE name = 'tea';
    `;
    const teaParts = extractNames(teaRes[0]?.part_of);
    assert(!teaParts.includes('sugar'), 'Tea does not contain sugar in part_of');

    // Check granulated sugar mapping
    const granSugarRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%granulated sugar%' OR i.name ILIKE '%white sugar%' OR i.name = 'sugar';
    `;
    const granSugarProducts = granSugarRes.map(r => r.name.toLowerCase());
    const hasTeaBun = granSugarProducts.some(name => name.includes('tea bun'));
    assert(!hasTeaBun, 'Granulated/white sugar does NOT map to Keells Tea Bun');
    assert(granSugarProducts.length > 0, `Sugar maps to authentic sugar products (${granSugarProducts.length} mapped)`);

    // Check butter 1:1 mapping
    const butterRes = await sql`
      SELECT m.product_id, p.name, m.matched_ingredients, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%butter%';
    `;
    assert(butterRes.length > 0, `Butter has mapped products (${butterRes.length} mapped)`);
    const multiMappedButter = butterRes.filter(r => r.matched_ingredients.length > 1);
    assert(multiMappedButter.length === 0, 'No butter product is multi-mapped');

    // 4. Recipe 2: Chili Checks
    console.log('\n--- Checking Recipe: Chili (https://preppykitchen.com/chili-recipe/) ---');
    // Ground beef
    const beefRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%beef%';
    `;
    assert(beefRes.length > 0, `Beef/ground beef has mapped supermarket products (${beefRes.length} mapped)`);

    // Red kidney beans
    const beanRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%kidney bean%';
    `;
    assert(beanRes.length > 0, `Kidney beans have mapped products (${beanRes.length} mapped)`);

    // Chili powder
    const chiliPowderRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'chili powder';
    `;
    assert(chiliPowderRes.length > 0, `Chili powder has mapped products (${chiliPowderRes.length} mapped)`);
    const noSauceInPowder = chiliPowderRes.every(r => !r.name.toLowerCase().includes('chilli sauce'));
    assert(noSauceInPowder, 'Chili powder products do not match chilli sauce');

    // 5. Recipe 3: Mud Pie Checks
    console.log('\n--- Checking Recipe: Mud Pie (https://preppykitchen.com/mud-pie/) ---');
    // Oreo cookies
    const oreoRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%oreo%' OR i.name ILIKE '%cookie%';
    `;
    assert(oreoRes.length > 0, `Oreo/Chocolate sandwich cookies have mapped products (${oreoRes.length} mapped)`);

    // Vanilla extract
    const vanillaRes = await sql`
      SELECT m.product_id, p.name, p.price, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%vanilla%';
    `;
    assert(vanillaRes.length > 0, `Vanilla extract has mapped products (${vanillaRes.length} mapped)`);

    // Heavy cream
    const creamRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%cream%';
    `;
    assert(creamRes.length > 0, `Heavy/whipping cream has mapped products (${creamRes.length} mapped)`);

    // 6. Recipe 4: Brownie Recipe Checks
    console.log('\n--- Checking Recipe: Brownies (https://preppykitchen.com/brownie-recipe/) ---');
    // Cocoa powder
    const cocoaRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%cocoa powder%' OR i.name ILIKE '%cacao%';
    `;
    assert(cocoaRes.length > 0, `Cocoa powder has mapped products (${cocoaRes.length} mapped)`);

    // Chocolate chips
    const chocoChipsRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%chocolate chip%' OR i.name ILIKE '%chocolate button%';
    `;
    assert(chocoChipsRes.length > 0, `Chocolate chips/buttons have mapped products (${chocoChipsRes.length} mapped)`);

    // 7. Recipe 5: Millionaires Shortbread Checks
    console.log('\n--- Checking Recipe: Millionaires Shortbread (https://preppykitchen.com/millionaires-shortbread/) ---');
    // Condensed milk
    const condMilkRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%condensed milk%';
    `;
    assert(condMilkRes.length > 0, `Condensed milk has mapped products (${condMilkRes.length} mapped)`);

    // Corn syrup / Glucose syrup / Baking syrup (exclude cough syrups)
    const syrupRes = await sql`
      SELECT p.id, p.name
      FROM foodrepo.products p
      WHERE p.name ILIKE '%glucose syrup%' OR p.name ILIKE '%liquid glucose%' OR p.name ILIKE '%treacle%';
    `;
    assert(syrupRes.length > 0, `Baking syrups / treacle are present in supermarket catalogs (${syrupRes.length} items)`);
    const noCoughSyrupInFood = syrupRes.every(p => !p.name.toLowerCase().includes('cough'));
    assert(noCoughSyrupInFood, 'Syrup food candidates exclude cough syrup');

    // 8. Recipe 6: Apple Cobbler Checks
    console.log('\n--- Checking Recipe: Apple Cobbler (https://preppykitchen.com/apple-cobbler/) ---');
    // Cornstarch / corn flour
    const cornstarchRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%cornstarch%' OR i.name ILIKE '%corn flour%';
    `;
    assert(cornstarchRes.length > 0, `Cornstarch / corn flour has mapped products (${cornstarchRes.length} mapped)`);

    // Fresh milk / whole milk
    const milkRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'milk' OR i.name ILIKE '%fresh milk%';
    `;
    assert(milkRes.length > 0, `Fresh milk / whole milk has mapped products (${milkRes.length} mapped)`);

    // 9. Recipe 7: Quiche Recipe Checks
    console.log('\n--- Checking Recipe: Quiche (https://preppykitchen.com/quiche-recipe/) ---');
    // Ham / cooked ham
    const hamRes = await sql`
      SELECT m.product_id, p.name, i.name as ing_name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name ILIKE '%ham%';
    `;
    assert(hamRes.length > 0, `Ham has mapped products (${hamRes.length} mapped)`);

    // Cheese / Swiss cheese
    const cheeseRes = await sql`
      SELECT p.id, p.name, p.price
      FROM foodrepo.products p
      WHERE (p.name ILIKE '%cheese block%' OR p.name ILIKE '%swiss%' OR p.name ILIKE '%cheddar%')
        AND p.price > 0;
    `;
    assert(cheeseRes.length > 0, `Authentic cheese blocks with price > 0 exist (${cheeseRes.length} items)`);

    // 10. Recipe 8: Pasta Carbonara Checks
    console.log('\n--- Checking Recipe: Pasta Carbonara (https://preppykitchen.com/pasta-carbonara/) ---');
    const spaghettiRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      WHERE p.name ILIKE '%spaghetti%';
    `;
    assert(spaghettiRes.length > 0, `Spaghetti has mapped products (${spaghettiRes.length} mapped)`);

    const baconRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      WHERE p.name ILIKE '%bacon%';
    `;
    assert(baconRes.length > 0, `Bacon has mapped products (${baconRes.length} mapped)`);

    const parmRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      WHERE p.name ILIKE '%parmesan%';
    `;
    assert(parmRes.length > 0, `Parmesan cheese has mapped products (${parmRes.length} mapped)`);

    // 11. Recipe 9: Apple Strudel Checks
    console.log('\n--- Checking Recipe: Apple Strudel (https://preppykitchen.com/apple-strudel/) ---');
    const puffRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      WHERE p.name ILIKE '%puff pastry%';
    `;
    assert(puffRes.length > 0, `Puff pastry has mapped products (${puffRes.length} mapped)`);

    const raisinRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      WHERE p.name ILIKE '%raisin%';
    `;
    assert(raisinRes.length > 0, `Raisins have mapped products (${raisinRes.length} mapped)`);

    // 12. Recipe 10: Hash Browns Checks
    console.log('\n--- Checking Recipe: Hash Browns (https://preppykitchen.com/hash-browns/) ---');
    const potatoRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      WHERE p.name ILIKE '%potato%' AND p.name NOT ILIKE '%sweet potato%';
    `;
    assert(potatoRes.length > 0, `Table potatoes have mapped products (${potatoRes.length} mapped)`);

    const onionPowderRes = await sql`
      SELECT p.id, p.name
      FROM foodrepo.products p
      WHERE p.name ILIKE '%onion powder%';
    `;
    assert(onionPowderRes.length > 0, `Onion powder exists in catalog (${onionPowderRes.length} items)`);

    // 13. Recipe 11: English Tea Sandwiches Checks
    console.log('\n--- Checking Recipe: English Tea Sandwiches (https://preppykitchen.com/english-tea-sandwiches/) ---');
    const teaBreadRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'bread' AND (p.name ILIKE '%sandwich bread%' OR p.name ILIKE '%white bread%');
    `;
    assert(teaBreadRes.length > 0, `Bread maps to authentic sandwich/white bread (${teaBreadRes.length} mapped)`);

    const dijonRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'dijon mustard';
    `;
    assert(dijonRes.length > 0, `Dijon mustard maps to authentic dijon products (${dijonRes.length} mapped)`);

    const noToothpaste = await sql`
      SELECT count(*) as count
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      WHERE p.name ILIKE '%tooth paste%' OR p.name ILIKE '%toothpaste%';
    `;
    assert(parseInt(noToothpaste[0].count, 10) === 0, 'Zero toothpaste products mapped in database');

    // 14. Recipe 12: Baked Sole Checks
    console.log('\n--- Checking Recipe: Baked Sole (https://preppykitchen.com/baked-sole/) ---');
    const soleRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'sole';
    `;
    assert(soleRes.length > 0, `Sole has mapped white fish fillet products (${soleRes.length} mapped)`);

    const worcRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'worcestershire sauce';
    `;
    assert(worcRes.length > 0, `Worcestershire sauce has mapped products (${worcRes.length} mapped)`);

    // 15. Recipe 13: Brown Sugar Salmon Checks
    console.log('\n--- Checking Recipe: Brown Sugar Salmon (https://preppykitchen.com/brown-sugar-salmon/) ---');
    const radishRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'radish';
    `;
    assert(radishRes.length > 0, `Radish maps to authentic supermarket raddish products (${radishRes.length} mapped)`);

    const arugulaRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'arugula';
    `;
    assert(arugulaRes.length > 0, `Arugula maps to rocket lettuce (${arugulaRes.length} mapped)`);

    const soySauceRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'soy sauce';
    `;
    assert(soySauceRes.length > 0, `Soy sauce has mapped products (${soySauceRes.length} mapped)`);

    const sesameOilRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'sesame oil';
    `;
    assert(sesameOilRes.length > 0, `Sesame oil has mapped products (${sesameOilRes.length} mapped)`);

    const noPetSalmon = await sql`
      SELECT count(*) as count
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      WHERE p.name ILIKE '%drools%' OR p.name ILIKE '%cat salmon%' OR p.name ILIKE '%whiskas%';
    `;
    assert(parseInt(noPetSalmon[0].count, 10) === 0, 'Zero pet food products mapped in database');

    // 17. Recipe 14: Beef & Broccoli / Asian Stir-Fry Checks (Oyster Sauce vs Oyster Mushroom)
    console.log('\n--- Checking Recipe: Stir Fry / Oyster Sauce Fidelity ---');
    const oysterSauceRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'oyster sauce';
    `;
    assert(oysterSauceRes.length > 0, `Oyster sauce has mapped products (${oysterSauceRes.length} mapped)`);

    const noMushroomInSauce = oysterSauceRes.filter(r => r.name.toLowerCase().includes('mushroom'));
    assert(noMushroomInSauce.length === 0, 'Zero mushroom products mapped to oyster sauce');

    const oysterMushroomRes = await sql`
      SELECT m.product_id, p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'oyster mushroom';
    `;
    assert(oysterMushroomRes.length > 0, `Oyster mushroom has mapped products (${oysterMushroomRes.length} mapped)`);

    const noSauceInMushroom = oysterMushroomRes.filter(r => r.name.toLowerCase().includes('sauce'));
    assert(noSauceInMushroom.length === 0, 'Zero sauce products mapped to oyster mushroom');

    const noMushroomInOyster = await sql`
      SELECT p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'oyster' AND (p.name ILIKE '%mushroom%' OR p.name ILIKE '%sauce%');
    `;
    assert(noMushroomInOyster.length === 0, 'Zero mushroom or sauce products mapped to shellfish oyster');

    // 18. Recipe 15: Chinese Soy Sauce Chicken Checks
    console.log('\n--- Checking Recipe: Chinese Soy Sauce Chicken ---');

    // 18.1 Neutral cooking oil fidelity (zero lamp wicks, zero castor oil)
    const badOilMappings = await sql`
      SELECT p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name IN ('neutral oil', 'vegetable oil', 'sunflower oil', 'cooking oil')
        AND (p.name ILIKE '%wick%' OR p.name ILIKE '%castor%' OR p.name ILIKE '%lamp%');
    `;
    assert(badOilMappings.length === 0, 'Zero lamp wicks or castor oil mapped to cooking oils');

    // 18.2 Chicken bouillon/stock fidelity (zero spicy wings or raw chicken cuts)
    const badBouillonMappings = await sql`
      SELECT p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name IN ('chicken base', 'chicken bouillon', 'bouillon', 'stock cube')
        AND (p.name ILIKE '%spicy wings%' OR p.name ILIKE '%drumstick%' OR p.name ILIKE '%curry cut%');
    `;
    assert(badBouillonMappings.length === 0, 'Zero chicken meat cuts mapped to chicken bouillon/stock cubes');

    // 18.3 Whole chicken fidelity (zero coating mixes or flour mixes)
    const badChickenMappings = await sql`
      SELECT p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'chicken'
        AND (p.name ILIKE '%crispy fried chicken mix%' OR p.name ILIKE '%coating mix%');
    `;
    assert(badChickenMappings.length === 0, 'Zero coating or flour mixes mapped to raw whole chicken');

    // 18.4 Chinese cooking wine fidelity (zero cabbage, zero biscuits, zero vinegar)
    const badWineMappings = await sql`
      SELECT p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name IN ('shaoxing wine', 'chinese rose wine', 'cooking wine')
        AND (p.name ILIKE '%cabbage%' OR p.name ILIKE '%biscuit%' OR p.name ILIKE '%vinegar%');
    `;
    assert(badWineMappings.length === 0, 'Zero vegetables, biscuits, or vinegar mapped to cooking wine');

    // 18.5 Water fidelity (zero ice corn confections or mattresses)
    const badWaterMappings = await sql`
      SELECT p.name
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'water'
        AND (p.name ILIKE '%ice corn%' OR p.name ILIKE '%mattress%' OR p.name ILIKE '%heater%');
    `;
    assert(badWaterMappings.length === 0, 'Zero ice confections, mattresses, or heaters mapped to water');

    // 19. Referential & Structural Integrity
    console.log('\n--- Checking Data Quality: Referential & Structural Integrity ---');

    const orphanMappingsRes = await sql`
      SELECT count(DISTINCT m.id)::int AS count
      FROM foodrepo.mappings m
      CROSS JOIN LATERAL unnest(m.matched_ingredients) AS ing_id
      LEFT JOIN foodrepo.ingredients i ON i.id = ing_id
      WHERE i.id IS NULL;
    `;
    assert(
      orphanMappingsRes[0].count === 0,
      `Zero orphaned ingredient UUIDs in foodrepo.mappings (found ${orphanMappingsRes[0].count})`,
    );

    const deadRedirectsRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.ingredient_redirects r
      LEFT JOIN foodrepo.ingredients i ON i.id = r.target_id
      WHERE i.id IS NULL;
    `;
    assert(
      deadRedirectsRes[0].count === 0,
      `Zero dead target_ids in foodrepo.ingredient_redirects (found ${deadRedirectsRes[0].count})`,
    );

    const dupProductMappingsRes = await sql`
      SELECT count(*)::int AS count
      FROM (
        SELECT product_id FROM foodrepo.mappings GROUP BY product_id HAVING count(*) > 1
      ) t;
    `;
    assert(
      dupProductMappingsRes[0].count === 0,
      `Zero duplicate mapping rows per product_id (found ${dupProductMappingsRes[0].count})`,
    );

    const dupIngredientNamesRes = await sql`
      SELECT count(*)::int AS count
      FROM (
        SELECT lower(trim(name)) FROM foodrepo.ingredients GROUP BY 1 HAVING count(*) > 1
      ) t;
    `;
    assert(
      dupIngredientNamesRes[0].count === 0,
      `Zero case-insensitive duplicate ingredient names (found ${dupIngredientNamesRes[0].count})`,
    );

    // 20. Pricing, Currency & Multi-Store Integrity
    console.log('\n--- Checking Data Quality: Pricing, Currency & Store Integrity ---');

    const zeroPriceRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.products
      WHERE price IS NULL OR price <= 0;
    `;
    assert(
      zeroPriceRes[0].count === 0,
      `Zero products with null or <= 0 price (found ${zeroPriceRes[0].count})`,
    );

    const noisyPriceRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.products
      WHERE price IS NOT NULL
        AND abs(price - round(price::numeric, 2)::double precision) > 0.0001;
    `;
    assert(
      noisyPriceRes[0].count === 0,
      `Zero products with noisy/concatenated >2-decimal prices (found ${noisyPriceRes[0].count})`,
    );

    const lassanaCurrencyRes = await sql`
      SELECT
        count(*)::int AS total,
        coalesce(round(avg(p.price)::numeric, 2), 0) AS avg_price,
        count(*) FILTER (WHERE p.raw::jsonb->>'isLk' = 'false' AND p.price < 50)::int AS usd_leaked
      FROM foodrepo.products p
      JOIN foodrepo.price_sources ps ON ps.id = p.source_id
      WHERE ps.name = 'Lassana';
    `;
    const lassanaAvg = Number(lassanaCurrencyRes[0].avg_price);
    assert(
      lassanaCurrencyRes[0].total > 0 && lassanaAvg >= 200,
      `Lassana average price is in LKR (>= 200 LKR; actual avg LKR ${lassanaAvg})`,
    );
    assert(
      lassanaCurrencyRes[0].usd_leaked === 0,
      `Zero Lassana products with unconverted USD prices (isLk=false & price < 50; found ${lassanaCurrencyRes[0].usd_leaked})`,
    );

    const lassanaLatestHistRes = await sql`
      SELECT round(avg(ph.price)::numeric, 2) AS avg_price
      FROM foodrepo.price_histories ph
      JOIN foodrepo.products p ON p.id = ph.product_id
      JOIN foodrepo.price_sources ps ON ps.id = p.source_id
      WHERE ps.name = 'Lassana'
        AND ph.timestamp >= now() - interval '7 days';
    `;
    const lassanaHistAvg = Number(lassanaLatestHistRes[0]?.avg_price || 0);
    assert(
      lassanaHistAvg >= 200,
      `Lassana 7-day price_histories avg is in LKR (>= 200 LKR; actual avg LKR ${lassanaHistAvg})`,
    );

    const storeCountsRes = await sql`
      SELECT ps.name AS store, count(m.id)::int AS mapped_count
      FROM foodrepo.price_sources ps
      JOIN foodrepo.products p ON p.source_id = ps.id
      JOIN foodrepo.mappings m ON m.product_id = p.id
      WHERE coalesce(cardinality(m.matched_ingredients), 0) > 0
        AND ps.name IN ('Fresh Harvest', 'Lassana', 'OnlineKade', 'Luxe Colombo')
      GROUP BY ps.name;
    `;
    const storeMap = new Map(storeCountsRes.map((r) => [r.store, r.mapped_count]));
    for (const store of ['Fresh Harvest', 'Lassana', 'OnlineKade', 'Luxe Colombo']) {
      const cnt = storeMap.get(store) || 0;
      assert(cnt > 0, `Store "${store}" has active mapped food products (${cnt} mapped)`);
    }

    // 21. Unit & Quantity Normalization Integrity
    console.log('\n--- Checking Data Quality: Unit & Quantity Normalization ---');

    const badUnitQtyRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.products
      WHERE unit IS NULL OR trim(unit) = '' OR quantity IS NULL OR quantity <= 0;
    `;
    assert(
      badUnitQtyRes[0].count === 0,
      `Zero products with missing/empty unit or <= 0 quantity (found ${badUnitQtyRes[0].count})`,
    );

    const unnormalizedKgRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.products p
      JOIN foodrepo.mappings m ON m.product_id = p.id
      WHERE coalesce(cardinality(m.matched_ingredients), 0) > 0
        AND lower(trim(p.unit)) = 'kg';
    `;
    assert(
      unnormalizedKgRes[0].count === 0,
      `Zero mapped food products with unnormalized 'kg' unit (found ${unnormalizedKgRes[0].count})`,
    );

    const lassana1gRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.products p
      JOIN foodrepo.price_sources ps ON ps.id = p.source_id
      WHERE ps.name = 'Lassana'
        AND lower(trim(p.unit)) = 'g'
        AND p.quantity < 10;
    `;
    assert(
      lassana1gRes[0].count === 0,
      `Zero Lassana products with bogus <10g sentinel weight (found ${lassana1gRes[0].count})`,
    );

    const tinyMlRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.products p
      JOIN foodrepo.mappings m ON m.product_id = p.id
      WHERE coalesce(cardinality(m.matched_ingredients), 0) > 0
        AND lower(trim(p.unit)) = 'ml'
        AND p.quantity < 10
        AND p.price > 500;
    `;
    assert(
      tinyMlRes[0].count === 0,
      `Zero high-priced mapped liquids with typo <10ml volume (found ${tinyMlRes[0].count})`,
    );

    // 22. Semantic Mapping Fidelity & Non-Food Guards
    console.log('\n--- Checking Data Quality: Semantic Fidelity & Non-Food Guards ---');

    const nonFoodMappedRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      WHERE coalesce(cardinality(m.matched_ingredients), 0) > 0
        AND lower(p.name) ~ '\\y(detergent|shampoo|conditioner|toothpaste|toothbrush|soap|diaper|sanitary|bleach|disinfectant|mosquito|insecticide|dog food|cat food|cat litter|aluminium foil|aluminum foil|cling wrap|dishwash|laundry|fabric softener|deodorant|perfume|body wash|face wash|body mist|lamp oil|castor oil)\\y';
    `;
    assert(
      nonFoodMappedRes[0].count === 0,
      `Zero household/personal-care/pet products mapped to food ingredients (found ${nonFoodMappedRes[0].count})`,
    );

    const bitterGourdStoresRes = await sql`
      SELECT count(DISTINCT ps.name)::int AS stores
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.price_sources ps ON ps.id = p.source_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'bitter gourd';
    `;
    assert(
      bitterGourdStoresRes[0].stores >= 3,
      `Bitter gourd is mapped across >= 3 stores (actual: ${bitterGourdStoresRes[0].stores} stores)`,
    );

    const badGoatRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'goat' AND p.name ILIKE '%milk%';
    `;
    assert(badGoatRes[0].count === 0, 'Zero goat milk products mapped to goat meat');

    const badSaffronRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'saffron' AND (p.name ILIKE '%pasta%' OR p.name ILIKE '%oats%' OR p.name ILIKE '%noodle%');
    `;
    assert(badSaffronRes[0].count === 0, 'Zero pasta/oats/noodle products mapped to saffron');

    const badWoodAppleRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'wood apple'
        AND (p.name ILIKE '%jam%' OR p.name ILIKE '%nectar%' OR p.name ILIKE '%jelly%' OR p.name ILIKE '%yoghurt%' OR p.name ILIKE '%drink%');
    `;
    assert(badWoodAppleRes[0].count === 0, 'Zero jam/nectar/jelly/yoghurt/drink products mapped to raw wood apple');

    const badRoseRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'rose'
        AND (p.name ILIKE '%rice%' OR p.name ILIKE '%noodle%' OR p.name ILIKE '%mist%' OR p.name ILIKE '%rin%');
    `;
    assert(badRoseRes[0].count === 0, 'Zero rice/noodle/body-mist/detergent products mapped to rose');

    const badChocCakeRes = await sql`
      SELECT count(*)::int AS count
      FROM foodrepo.mappings m
      JOIN foodrepo.products p ON p.id = m.product_id
      JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
      WHERE i.name = 'chocolate cake' AND p.name ILIKE '%biscuit%';
    `;
    assert(badChocCakeRes[0].count === 0, 'Zero biscuits mapped to chocolate cake');

    // 23. Cross-Store Currency, History & Freshness Guards
    console.log('\n--- Checking Data Quality: Cross-Store Currency, History & Freshness ---');

    const allStoreSanityRes = await sql`
      SELECT
        ps.name AS store,
        count(p.id)::int AS total,
        round(avg(p.price)::numeric, 2) AS avg_lkr,
        max(p.updated_at) AS last_updated
      FROM foodrepo.products p
      JOIN foodrepo.price_sources ps ON ps.id = p.source_id
      GROUP BY ps.name;
    `;
    const allStoreMap = new Map(allStoreSanityRes.map((r) => [r.store, r]));
    for (const r of allStoreSanityRes) {
      assert(
        Number(r.avg_lkr) >= 150,
        `Store "${r.store}" avg price is in LKR (>= 150 LKR; actual avg LKR ${r.avg_lkr} across ${r.total} SKUs)`,
      );
    }

    const fiveDaysAgo = Date.now() - 5 * 24 * 60 * 60 * 1000;
    for (const freshStore of ['Keells', 'Arpico', 'SPAR', 'Glomark', 'Luxe Colombo', 'Lassana', 'Fresh Harvest']) {
      const row = allStoreMap.get(freshStore);
      const lastMs = row?.last_updated ? new Date(row.last_updated).getTime() : 0;
      const daysOld = lastMs ? ((Date.now() - lastMs) / (24 * 60 * 60 * 1000)).toFixed(1) : 'never';
      assert(
        lastMs >= fiveDaysAgo,
        `Store "${freshStore}" updated within last 5 days (${daysOld}d ago)`,
      );
    }

    const [badHist7dRes, noisyMrpRes] = await Promise.all([
      sql`
        SELECT
          count(*) FILTER (WHERE price IS NULL OR price <= 0)::int AS zero_rows,
          count(*) FILTER (WHERE price IS NOT NULL AND abs(price - round(price::numeric, 2)::double precision) > 0.0001)::int AS noisy_rows
        FROM foodrepo.price_histories
        WHERE timestamp >= now() - interval '7 days';
      `,
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.products
        WHERE mrp IS NOT NULL
          AND abs(mrp - round(mrp::numeric, 2)::double precision) > 0.0001;
      `,
    ]);
    assert(
      badHist7dRes[0].zero_rows === 0,
      `Zero <= 0 price_histories rows in last 7 days (found ${badHist7dRes[0].zero_rows})`,
    );
    assert(
      badHist7dRes[0].noisy_rows === 0,
      `Zero noisy >2-decimal price_histories rows in last 7 days (found ${badHist7dRes[0].noisy_rows})`,
    );
    assert(
      noisyMrpRes[0].count === 0,
      `Zero products with noisy >2-decimal mrp (found ${noisyMrpRes[0].count})`,
    );

    // 24. Strict Canonical Unit Enum, Quantity Bounds & Taxonomy Hygiene
    console.log('\n--- Checking Data Quality: Canonical Units, Quantity Bounds & Taxonomy ---');

    const [nonCanonicalUnitsRes, hugeQtyRes, badIngNameRes, selfRedirRes] = await Promise.all([
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.products p
        JOIN foodrepo.mappings m ON m.product_id = p.id
        WHERE coalesce(cardinality(m.matched_ingredients), 0) > 0
          AND lower(trim(coalesce(p.unit, ''))) NOT IN ('g', 'ml', 'unit');
      `,
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.products p
        JOIN foodrepo.mappings m ON m.product_id = p.id
        WHERE coalesce(cardinality(m.matched_ingredients), 0) > 0
          AND p.quantity > 50000;
      `,
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.ingredients
        WHERE trim(coalesce(name, '')) = '' OR name ~ '%[0-9a-fA-F]{2}';
      `,
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.ingredient_redirects
        WHERE source_id = target_id;
      `,
    ]);
    assert(
      nonCanonicalUnitsRes[0].count === 0,
      `Zero mapped food products with non-canonical unit outside ('g','ml','unit') (found ${nonCanonicalUnitsRes[0].count})`,
    );
    assert(
      hugeQtyRes[0].count === 0,
      `Zero mapped food products with absurd quantity > 50,000 g/ml (found ${hugeQtyRes[0].count})`,
    );
    assert(
      badIngNameRes[0].count === 0,
      `Zero ingredients with blank or URL-encoded names (found ${badIngNameRes[0].count})`,
    );
    assert(
      selfRedirRes[0].count === 0,
      `Zero self-referencing ingredient_redirects (found ${selfRedirRes[0].count})`,
    );

    // 25. Sri Lankan Core Staple Floor-Price Sanity (Catches USD/100x Bugs Across All Stores)
    console.log('\n--- Checking Data Quality: Sri Lankan Core Staple Price Floors ---');

    const stapleFloors = [
      { name: 'egg', minLkr: 20, label: 'LKR/egg' },
      { name: 'chicken', minLkr: 50, label: 'LKR/100g' },
      { name: 'butter', minLkr: 80, label: 'LKR/100g' },
      { name: 'milk', minLkr: 15, label: 'LKR/100ml' },
      { name: 'coconut milk', minLkr: 20, label: 'LKR/100ml' },
      { name: 'coconut oil', minLkr: 30, label: 'LKR/100ml' },
      { name: 'masoor dal', minLkr: 12, label: 'LKR/100g' },
      { name: 'garlic', minLkr: 25, label: 'LKR/100g' },
      { name: 'ginger', minLkr: 15, label: 'LKR/100g' },
      { name: 'milk powder', minLkr: 40, label: 'LKR/100g' },
      { name: 'bombay onion', minLkr: 10, label: 'LKR/100g' },
      { name: 'salt', minLkr: 5, label: 'LKR/100g' },
    ];
    const stapleNames = stapleFloors.map((s) => s.name);
    const stapleMinRes = await sql`
      WITH per_unit AS (
        SELECT
          i.name AS ing,
          CASE
            WHEN lower(trim(p.unit)) IN ('g', 'ml') THEN (p.price / p.quantity) * 100
            WHEN lower(trim(p.unit)) = 'unit' THEN p.price / p.quantity
            ELSE NULL
          END AS unit_cost
        FROM foodrepo.mappings m
        JOIN foodrepo.products p ON p.id = m.product_id
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE i.name = ANY(${stapleNames})
          AND p.price > 0 AND p.quantity > 0
      )
      SELECT ing, count(*)::int AS skus, round(min(unit_cost)::numeric, 2) AS min_cost
      FROM per_unit
      WHERE unit_cost IS NOT NULL
      GROUP BY ing;
    `;
    const stapleMinMap = new Map(stapleMinRes.map((r) => [r.ing, r]));
    for (const s of stapleFloors) {
      const row = stapleMinMap.get(s.name);
      const minCost = row ? Number(row.min_cost) : 0;
      const skus = row ? row.skus : 0;
      assert(
        skus > 0 && minCost >= s.minLkr,
        `Staple "${s.name}" floor >= ${s.minLkr} ${s.label} (actual min: ${minCost} across ${skus} SKUs)`,
      );
    }

    // 26. Expanded Semantic Cross-Pollution & Open Market Integrity
    console.log('\n--- Checking Data Quality: Expanded Semantic & Open Market Integrity ---');

    const [
      badEggRes,
      badBerryRes,
      badPineappleRes,
      badHazelnutRes,
      badOilRes,
      badSpinachRes,
      badCardamomRes,
      marketSanityRes,
    ] = await Promise.all([
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.mappings m
        JOIN foodrepo.products p ON p.id = m.product_id
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE i.name = 'egg'
          AND lower(p.name) ~ '\\y(noodle|noodles|pasta|mayo|mayonnaise|biscuit|shampoo|cake|bun|kottu|custard|chocolate|kinder|cadbury)\\y';
      `,
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.mappings m
        JOIN foodrepo.products p ON p.id = m.product_id
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE i.name = 'berry'
          AND lower(p.name) ~ '\\y(ice cream|jelly|yoghurt|yogurt|energy drink|soda|chocolate)\\y';
      `,
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.mappings m
        JOIN foodrepo.products p ON p.id = m.product_id
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE i.name = 'pineapple'
          AND lower(p.name) ~ '\\y(ice cream|popsicle|hot sauce|energy drink|beer|essence|candy|tisane)\\y';
      `,
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.mappings m
        JOIN foodrepo.products p ON p.id = m.product_id
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE i.name = 'hazelnut'
          AND lower(p.name) ~ '\\y(chocolate|spread|syrup|gelato|biscuit|wafer|pastry)\\y';
      `,
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.mappings m
        JOIN foodrepo.products p ON p.id = m.product_id
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE i.name = 'oil'
          AND lower(p.name) ~ '\\y(mackerel|hair|cleanser|citronella|castor|lamp|vaporizer)\\y';
      `,
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.mappings m
        JOIN foodrepo.products p ON p.id = m.product_id
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE i.name = 'spinach'
          AND lower(p.name) ~ '\\y(pasta|ravioli|tagliatelle|noodle)\\y';
      `,
      sql`
        SELECT count(*)::int AS count
        FROM foodrepo.mappings m
        JOIN foodrepo.products p ON p.id = m.product_id
        JOIN foodrepo.ingredients i ON i.id = m.matched_ingredients[1]
        WHERE i.name = 'cardamom'
          AND lower(p.name) ~ '\\y(tea|chai|soanpapadi|candy|biscuit)\\y';
      `,
      sql`
        SELECT
          (SELECT count(*)::int FROM foodrepo.market_prices WHERE price_min <= 0 OR price_max <= 0) AS bad_market_prices,
          (SELECT count(*)::int FROM foodrepo.market_commodity_mappings mcm LEFT JOIN foodrepo.ingredients i ON i.id = mcm.ingredient_id WHERE mcm.ingredient_id IS NOT NULL AND i.id IS NULL) AS orphan_market_mappings,
          (SELECT count(*)::int FROM foodrepo.market_commodity_mappings) AS total_mcm,
          (SELECT count(*)::int FROM foodrepo.market_commodity_mappings WHERE ingredient_id IS NOT NULL) AS mapped_mcm;
      `,
    ]);

    assert(badEggRes[0].count === 0, 'Zero noodles/pasta/mayo/cake/chocolate mapped to raw egg');
    assert(badBerryRes[0].count === 0, 'Zero ice cream/jelly/yoghurt/energy drink/soda mapped to raw berry');
    assert(badPineappleRes[0].count === 0, 'Zero ice cream/popsicle/hot sauce/energy drink/beer mapped to raw pineapple');
    assert(badHazelnutRes[0].count === 0, 'Zero chocolate/spread/syrup/gelato/biscuit mapped to raw hazelnut');
    assert(badOilRes[0].count === 0, 'Zero mackerel/hair/cleanser/lamp/castor items mapped to oil');
    assert(badSpinachRes[0].count === 0, 'Zero pasta/ravioli/tagliatelle mapped to raw spinach');
    assert(badCardamomRes[0].count === 0, 'Zero tea/chai/candy/biscuit mapped to raw cardamom');
    assert(
      marketSanityRes[0].bad_market_prices === 0,
      `Zero <= 0 prices in foodrepo.market_prices (found ${marketSanityRes[0].bad_market_prices})`,
    );
    assert(
      marketSanityRes[0].orphan_market_mappings === 0,
      `Zero orphaned ingredient_ids in market_commodity_mappings (found ${marketSanityRes[0].orphan_market_mappings})`,
    );
    const mcmPct = marketSanityRes[0].total_mcm > 0
      ? Math.round((marketSanityRes[0].mapped_mcm / marketSanityRes[0].total_mcm) * 100)
      : 0;
    assert(
      mcmPct >= 95,
      `Open market commodity mapping coverage >= 95% (actual: ${mcmPct}%, ${marketSanityRes[0].mapped_mcm}/${marketSanityRes[0].total_mcm})`,
    );

    console.log(`\n========================================`);
    if (failureCount === 0) {
      console.log(`ALL STANDARDIZED RECIPE & DATA QUALITY TESTS PASSED (0 failures)`);
    } else {
      console.error(`STANDARDIZED RECIPE & DATA QUALITY TESTS FAILED with ${failureCount} failure(s)! STOPPING.`);
    }
    console.log(`========================================\n`);

  } catch (err) {
    console.error('Error running test suite:', err);
    failureCount++;
  } finally {
    await sql.end();
    if (failureCount > 0) {
      process.exit(1);
    }
  }
}

runStandardTests();
