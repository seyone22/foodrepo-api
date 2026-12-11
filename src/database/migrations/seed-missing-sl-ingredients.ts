import * as dotenv from "dotenv";
import * as path from "path";
const postgres = require("postgres");

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set in environment.");
  process.exit(1);
}

const NEW_INGREDIENTS = [
  {
    name: "goraka",
    aliases: [
      "gorakka",
      "garcinia quaesita",
      "garcinia gummi-gutta",
      "malabar tamarind",
      "brindleberry",
      "kudampuli",
      "gambooge",
      "gamboge",
      "kodampuli",
      "කොරක",
      "ගොරකා",
      "கொடுக்காப்புளி",
    ],
    country: ["Sri Lanka", "India", "Indonesia", "Malaysia"],
    cuisine: [
      "Sri Lankan",
      "Kerala",
      "South Indian",
      "South Asian",
      "Coastal Asian",
    ],
    region: ["South Asia", "Sri Lanka", "Kerala", "South India"],
    flavorProfile: [
      "intensely sour",
      "smoky",
      "tangy",
      "earthy",
      "mildly astringent",
      "umami-enhancing",
    ],
    dietaryFlags: [
      "vegan",
      "vegetarian",
      "pescatarian",
      "gluten_free",
      "dairy_free",
      "egg_free",
      "nut_free",
      "halal",
      "kosher",
    ],
    provenance: "CURATED_SRI_LANKAN_MARKET_TAXONOMY",
    comment:
      "Goraka (Garcinia quaesita, closely related to Garcinia gummi-gutta / Malabar tamarind) is a signature Sri Lankan souring agent made from the sun-dried, smoked, and salted rind segments of a small pumpkin-shaped tropical fruit. Essential to iconic dishes like Fish Ambul Thiyal (sour fish curry) and Sri Lankan black pork curry, goraka imparts a deep, smoky acidity without adding sweetness or cloudiness. Dried segments are typically soaked in warm water and ground into a smooth paste (goraka paste) or simmered whole in curries. Stored in an airtight jar in a cool, dry place, dried goraka keeps for over a year.",
    pronunciation: "/ɡɒˈrɑː.kə/",
    fdcId: null as number | null,
    image: {
      url: "https://upload.wikimedia.org/wikipedia/commons/3/3c/Garcinia_gummi-gutta_-_%E0%B4%95%E0%B5%81%E0%B4%9F%E0%B4%82%E0%B4%AA%E0%B5%81%E0%B4%B3%E0%B4%BF_01.jpg",
      license: "CC BY-SA 4.0",
      author: "Shijan Kaakkara",
      source: "wikimedia_commons",
      missing: false,
    },
    partOf: [
      { id: "15dc3cda-2a07-9e5f-4afa-a535a7273545", name: "dried fruit" },
      { id: "9ffe2170-ea22-7988-d67b-26bee3c939d9", name: "spice" },
    ],
    derivatives: [
      {
        name: "goraka paste",
        targetId: null,
        process:
          "rehydrated in warm water or steamed and ground into a thick, dark, intensely sour culinary paste",
        yieldRatio: 1.8,
        lossRatio: 0.05,
      },
      {
        name: "goraka cream",
        targetId: null,
        process:
          "boiled with water and salt, pureed, and strained into a shelf-stable bottled souring condiment",
        yieldRatio: 2.2,
        lossRatio: 0.1,
      },
    ],
    varieties: [],
    usedIn: [
      "Fish Ambul Thiyal",
      "Sri Lankan Black Pork Curry",
      "Miris Malu (Spicy Red Fish Curry)",
      "Polos Ambula (Young Jackfruit Curry)",
      "Katta Karawala Curry",
    ],
    substitutes: [
      { id: "abe0bf64-5fd3-e72a-ad04-01db20b1b45a", name: "kokum" },
      { id: "cf93cf49-c557-47ed-3e0f-31daadf121ed", name: "tamarind" },
      { id: "7502a323-7520-89e1-d8d2-0d1b4a079da1", name: "lime" },
    ],
    pairsWith: [
      { id: "035ecaf2-f45d-a87b-7854-8515ad927f0b", name: "black pepper" },
      { id: "532f6ff7-956f-0242-c0c5-89e4fb914f03", name: "curry leaf" },
      { id: "aa1a0244-1fbe-c180-c490-820f66b9ed93", name: "pandan leaf" },
      { id: "24773b20-d727-93c4-6ec2-1dace30dd939", name: "cinnamon" },
      { id: "c3d668cc-f732-5417-0aae-2e329dda2e50", name: "garlic" },
      { id: "9b24782f-cba8-5e3a-f60c-e7138b765b86", name: "tuna" },
    ],
    density: null as number | null,
    reviewStatus: "verified",
  },
  {
    name: "giant trevally",
    aliases: [
      "paraw",
      "parati",
      "caranx ignobilis",
      "giant kingfish",
      "lowly trevally",
      "ulua",
      "paraw fish",
      "පරා",
      "පරව්",
      "பாறை மீன்",
    ],
    country: ["Sri Lanka", "India", "Maldives", "Australia", "Philippines", "Indonesia"],
    cuisine: ["Sri Lankan", "South Indian", "Maldivian", "Southeast Asian", "Pacific"],
    region: ["South Asia", "Sri Lanka", "Indian Ocean", "Indo-Pacific"],
    flavorProfile: ["mild", "clean", "meaty", "sweet", "firm", "savory"],
    dietaryFlags: [
      "pescatarian",
      "gluten_free",
      "dairy_free",
      "egg_free",
      "nut_free",
      "halal",
    ],
    provenance: "CURATED_SRI_LANKAN_MARKET_TAXONOMY",
    comment:
      "Giant trevally (Caranx ignobilis), widely known across Sri Lanka as Paraw (and smaller juveniles as Parati), is a prized, firm-fleshed reef and pelagic saltwater fish of the jack family (Carangidae). Its thick, meaty white steaks hold their shape remarkably well in slow-simmered curries, pan-searing, and grilling without flaking apart. In Sri Lankan kitchens, Paraw is a staple for Miris Malu (spicy red fish curry), Kiri Malu (coconut milk white fish curry), fish stews, and pan-fried steaks marinated in turmeric, lime, and chili. Best cooked fresh within 1–2 days of catch or kept frozen at -18°C.",
    pronunciation: "/ˈdʒaɪ.ənt trəˈvæl.i/",
    fdcId: 173672, // USDA: Fish, mackerel, Pacific and jack, mixed species, raw
    image: {
      url: "https://upload.wikimedia.org/wikipedia/commons/e/ed/Caranx_ignobilis.jpg",
      license: "Public domain",
      author: "Dr. Dwayne Meadows, NOAA/NMFS/OPR",
      source: "wikimedia_commons",
      missing: false,
    },
    partOf: [
      { id: "3a5dfb5a-2f48-f09c-3234-792dfd61d936", name: "saltwater fish" },
      { id: "dcaf469a-7e75-8db3-c017-017e39c592fc", name: "fish" },
      { id: "b2b98c2b-0096-de53-ceab-30c539974178", name: "seafood" },
    ],
    derivatives: [
      {
        name: "paraw fish steak",
        targetId: null,
        process: "scaled, gutted, and cross-cut bone-in into thick steaks for curries and grilling",
        yieldRatio: 0.72,
        lossRatio: 0.28,
      },
      {
        name: "paraw fillet",
        targetId: null,
        process: "filleted skin-on or skinless with central bone removed",
        yieldRatio: 0.55,
        lossRatio: 0.45,
      },
    ],
    varieties: [],
    usedIn: [
      "Paraw Kiri Malu (White Fish Curry)",
      "Paraw Miris Malu (Red Fish Curry)",
      "Sri Lankan Pan-Fried Fish",
      "Fish Cutlets",
      "Grilled Reef Fish with Lime & Pepper",
    ],
    substitutes: [
      { id: "22978cc8-d11f-3dd7-6ed7-5d5933ae68e7", name: "kingfish" },
      { id: "b21bdc68-5019-dcde-a5f1-af08ca82cf8b", name: "yellowfin tuna" },
    ],
    pairsWith: [
      { id: "0cf5cd39-690b-3468-c67e-24f7a640bcce", name: "coconut milk" },
      { id: "532f6ff7-956f-0242-c0c5-89e4fb914f03", name: "curry leaf" },
      { id: "f9756377-810b-fecb-3789-d983286ca9fd", name: "turmeric" },
      { id: "7502a323-7520-89e1-d8d2-0d1b4a079da1", name: "lime" },
      { id: "5d3c2c31-71e3-7580-a6e0-d4245c646e28", name: "fenugreek" },
      { id: "c3d668cc-f732-5417-0aae-2e329dda2e50", name: "garlic" },
    ],
    density: null as number | null,
    reviewStatus: "verified",
  },
  {
    name: "queenfish",
    aliases: [
      "katta",
      "katta karawala",
      "dried katta",
      "talang queenfish",
      "doublespotted queenfish",
      "scomberoides commersonnianus",
      "scomberoides lysan",
      "කට්ටා",
      "කට්ටා කරවල",
      "கட்டா கருவாடு",
    ],
    country: ["Sri Lanka", "India", "Maldives", "Pakistan", "Oman", "Indonesia"],
    cuisine: ["Sri Lankan", "South Indian", "Maldivian", "Coastal Asian"],
    region: ["South Asia", "Sri Lanka", "Indian Ocean"],
    flavorProfile: ["savory", "umami", "salty", "rich", "firm", "oceanic"],
    dietaryFlags: [
      "pescatarian",
      "gluten_free",
      "dairy_free",
      "egg_free",
      "nut_free",
      "halal",
    ],
    provenance: "CURATED_SRI_LANKAN_MARKET_TAXONOMY",
    comment:
      "Queenfish (Scomberoides commersonnianus / S. lysan), known throughout Sri Lanka as Katta, is a coastal pelagic fish of the jack family (Carangidae). While occasionally cooked fresh, it is most famous across Sri Lankan markets in its salted, sun-dried form (Katta Karawala) — a staple pantry protein prized for its dense, meaty texture and deep umami flavor. Dried Katta is soaked to temper excess salt and used in iconic dishes such as Katta Karawala Thel Dala (tempered dried fish with onions and chili flakes), Katta Hodda (dried fish curry with brinjal or mango), and Katta Sambol.",
    pronunciation: "/ˈkwiːn.fɪʃ/",
    fdcId: 173672, // USDA: Fish, mackerel, Pacific and jack, mixed species, raw
    image: {
      url: "https://upload.wikimedia.org/wikipedia/commons/8/85/Sauteur_%28Scomberoides_lysan%29_%28Ifremer_00764-87607%29.jpg",
      license: "CC BY 4.0",
      author: "Hugues Evano (IFREMER)",
      source: "wikimedia_commons",
      missing: false,
    },
    partOf: [
      { id: "3a5dfb5a-2f48-f09c-3234-792dfd61d936", name: "saltwater fish" },
      { id: "dcaf469a-7e75-8db3-c017-017e39c592fc", name: "fish" },
      { id: "b2b98c2b-0096-de53-ceab-30c539974178", name: "seafood" },
    ],
    derivatives: [
      {
        name: "katta karawala (dried salted queenfish)",
        targetId: null,
        process:
          "split, heavily salted, and sun-dried into firm, shelf-stable cured fish slabs",
        yieldRatio: 0.4,
        lossRatio: 0.6,
      },
    ],
    varieties: [],
    usedIn: [
      "Katta Karawala Thel Dala (Tempered Dried Fish)",
      "Katta Karawala Curry with Brinjal",
      "Katta & Ambul Mango Curry",
      "Sri Lankan Dried Fish Baduma",
    ],
    substitutes: [
      { id: "3407bf6b-7768-b93f-237a-d05953aff20a", name: "maldive fish" },
      { id: "22978cc8-d11f-3dd7-6ed7-5d5933ae68e7", name: "kingfish" },
    ],
    pairsWith: [
      { id: "1cb8b82f-0236-164a-9308-f939f3d4c67f", name: "onion" },
      { id: "fbb8a889-2712-647e-8147-060f0f32988e", name: "shallot" },
      { id: "ec59b0c5-c2e9-e9db-dbed-e736493e5ac8", name: "red chili" },
      { id: "532f6ff7-956f-0242-c0c5-89e4fb914f03", name: "curry leaf" },
      { id: "cf93cf49-c557-47ed-3e0f-31daadf121ed", name: "tamarind" },
      { id: "bfc6fd2c-a612-e4fd-31a6-8199de648dde", name: "coconut oil" },
    ],
    density: null as number | null,
    reviewStatus: "verified",
  },
  {
    name: "canned fish",
    aliases: [
      "tin fish",
      "tinned fish",
      "canned mackerel",
      "canned jack mackerel",
      "canned saba",
      "salmon tin",
      "ටින් මාළු",
      "டின் மீன்",
    ],
    country: ["Sri Lanka", "Japan", "Chile", "Thailand", "Global"],
    cuisine: ["Sri Lankan", "South Asian", "Southeast Asian", "Global"],
    region: ["South Asia", "Sri Lanka", "Global"],
    flavorProfile: ["savory", "umami", "rich", "oily", "salty", "briny"],
    dietaryFlags: [
      "pescatarian",
      "gluten_free",
      "dairy_free",
      "egg_free",
      "nut_free",
      "halal",
    ],
    provenance: "CURATED_SRI_LANKAN_MARKET_TAXONOMY",
    comment:
      "Canned fish — colloquially called 'Tin Fish' or 'Salmon' across Sri Lanka — refers primarily to shelf-stable 425g cans of jack mackerel, chub mackerel, or tuna packed in brine, oil, or tomato sauce. It is one of Sri Lanka's most widely consumed household pantry proteins (regulated under CAA Maximum Retail Prices) and the backbone of fast everyday dishes such as Tin Fish Curry (Salmon Hodda), Tempered Tin Fish (Thel Dala), Fish Cutlets, and Fish Buns (Malu Paan). Unopened cans store for 2–3 years at room temperature; transfer leftovers to a sealed container and refrigerate for up to 2 days.",
    pronunciation: "/kænd fɪʃ/",
    fdcId: 175121, // USDA: Fish, mackerel, jack, canned, drained solids
    image: {
      url: "https://upload.wikimedia.org/wikipedia/commons/3/31/20250817_can_mackerel_fillets.jpg",
      license: "CC0",
      author: "Abraham",
      source: "wikimedia_commons",
      missing: false,
    },
    partOf: [
      { id: "44703e08-1bdc-1520-5b25-5e7dafff0c78", name: "mackerel" },
      { id: "dcaf469a-7e75-8db3-c017-017e39c592fc", name: "fish" },
      { id: "b2b98c2b-0096-de53-ceab-30c539974178", name: "seafood" },
    ],
    derivatives: [
      {
        name: "drained canned mackerel",
        targetId: null,
        process: "liquid brine or sauce drained prior to flaking for cutlets, buns, or tempering",
        yieldRatio: 0.7,
        lossRatio: 0.3,
      },
    ],
    varieties: [],
    usedIn: [
      "Sri Lankan Tin Fish Curry (Salmon Hodda)",
      "Tempered Tin Fish (Tin Malu Thel Dala)",
      "Sri Lankan Fish Cutlets",
      "Malu Paan (Spicy Fish Buns)",
      "Tin Fish Sambol with Lime & Onion",
    ],
    substitutes: [
      { id: "d7d3cf6f-491b-4aec-d53d-2ce9791220ec", name: "mackerel fillet" },
      { id: "94fa64b4-9fb3-5628-cec9-dafc439ae990", name: "sardine" },
      { id: "9b24782f-cba8-5e3a-f60c-e7138b765b86", name: "tuna" },
    ],
    pairsWith: [
      { id: "1cb8b82f-0236-164a-9308-f939f3d4c67f", name: "onion" },
      { id: "7502a323-7520-89e1-d8d2-0d1b4a079da1", name: "lime" },
      { id: "532f6ff7-956f-0242-c0c5-89e4fb914f03", name: "curry leaf" },
      { id: "0cf5cd39-690b-3468-c67e-24f7a640bcce", name: "coconut milk" },
      { id: "ec59b0c5-c2e9-e9db-dbed-e736493e5ac8", name: "red chili" },
      { id: "a3e9da15-8fde-ad53-6c4f-405c640c404e", name: "rice" },
    ],
    density: null as number | null,
    reviewStatus: "verified",
  },
];

async function run() {
  const sql = postgres(connectionString, { ssl: "require", max: 1 });
  const insertedIds: Record<string, string> = {};

  try {
    // 1. Verify image URLs return HTTP 200 before writing
    for (const item of NEW_INGREDIENTS) {
      const res = await fetch(item.image.url, {
        method: "HEAD",
        headers: { "User-Agent": "FoodRepoBot/1.0 (https://food.seyone.dev)" },
      });
      if (!res.ok) {
        throw new Error(`Image HEAD check failed for ${item.name}: ${res.status} ${item.image.url}`);
      }
      console.log(`Image verified (${res.status}): ${item.name}`);
    }

    // 2. Upsert each ingredient (no pregen embeddings)
    for (const item of NEW_INGREDIENTS) {
      const [row] = await sql`
        INSERT INTO foodrepo.ingredients (
          name, aliases, country, cuisine, region, flavor_profile, dietary_flags,
          provenance, comment, pronunciation, fdc_id, image,
          part_of, derivatives, varieties, used_in, substitutes, pairs_with,
          density, review_status, last_modified, updated_at
        ) VALUES (
          ${item.name},
          ${item.aliases},
          ${item.country},
          ${item.cuisine},
          ${item.region},
          ${item.flavorProfile},
          ${item.dietaryFlags},
          ${item.provenance},
          ${item.comment},
          ${item.pronunciation},
          ${item.fdcId},
          ${sql.json(item.image)},
          ${sql.json(item.partOf)},
          ${sql.json(item.derivatives)},
          ${sql.json(item.varieties)},
          ${item.usedIn},
          ${sql.json(item.substitutes)},
          ${sql.json(item.pairsWith)},
          ${item.density},
          ${item.reviewStatus},
          NOW(),
          NOW()
        )
        ON CONFLICT (name) DO UPDATE SET
          aliases = EXCLUDED.aliases,
          country = EXCLUDED.country,
          cuisine = EXCLUDED.cuisine,
          region = EXCLUDED.region,
          flavor_profile = EXCLUDED.flavor_profile,
          dietary_flags = EXCLUDED.dietary_flags,
          provenance = EXCLUDED.provenance,
          comment = EXCLUDED.comment,
          pronunciation = EXCLUDED.pronunciation,
          fdc_id = EXCLUDED.fdc_id,
          image = EXCLUDED.image,
          part_of = EXCLUDED.part_of,
          derivatives = EXCLUDED.derivatives,
          varieties = EXCLUDED.varieties,
          used_in = EXCLUDED.used_in,
          substitutes = EXCLUDED.substitutes,
          pairs_with = EXCLUDED.pairs_with,
          review_status = EXCLUDED.review_status,
          last_modified = NOW(),
          updated_at = NOW()
        RETURNING id, name
      `;
      insertedIds[row.name] = row.id;
      console.log(`Upserted: ${row.name} -> ${row.id}`);
    }

    // 3. Cross-link goraka <-> giant trevally & queenfish in pairs_with now that UUIDs exist
    const gorakaLink = { id: insertedIds["goraka"], name: "goraka" };
    const parawLink = { id: insertedIds["giant trevally"], name: "giant trevally" };
    const kattaLink = { id: insertedIds["queenfish"], name: "queenfish" };

    await sql`
      UPDATE foodrepo.ingredients
      SET pairs_with = pairs_with || ${sql.json([parawLink, kattaLink])}::jsonb,
          updated_at = NOW()
      WHERE id = ${insertedIds["goraka"]}
        AND NOT (pairs_with @> ${sql.json([parawLink])}::jsonb)
    `;
    await sql`
      UPDATE foodrepo.ingredients
      SET pairs_with = pairs_with || ${sql.json([gorakaLink])}::jsonb,
          updated_at = NOW()
      WHERE id IN (${insertedIds["giant trevally"]}, ${insertedIds["queenfish"]})
        AND NOT (pairs_with @> ${sql.json([gorakaLink])}::jsonb)
    `;

    console.log("Cross-linked goraka <-> giant trevally & queenfish.");
  } finally {
    await sql.end();
  }
}

run().catch((err) => {
  console.error("Failed:", err);
  process.exit(1);
});
