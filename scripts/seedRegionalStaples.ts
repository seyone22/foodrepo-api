import "dotenv/config";
import * as fs from "fs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../src/database/database.module";
import {
  ingredientNutritionLinks,
  ingredients,
  regionalNutritionFoods,
  type IngredientLink,
} from "../src/database/schema";
import type { RegionalNutritionSource } from "../src/common/utils/nutrition-resolver.util";

// Verified canonical UUIDs from foodrepo.ingredients
const REF = {
  milk: { id: "662c6f78-aad1-25eb-885e-39613397df96", name: "milk" },
  coconut: { id: "42579baa-454a-5c5a-50bb-76216ddda034", name: "coconut" },
  coconutMeat: { id: "f2a967ad-e1c3-4dd8-8ffc-d5ca4903c797", name: "coconut meat" },
  sambaRice: { id: "aee3c163-8f2a-4c14-8463-ac85b655a521", name: "samba rice" },
  rice: { id: "a3e9da15-8fde-ad53-6c4f-405c640c404e", name: "rice" },
  leafyVeg: { id: "aa48d589-4da5-414d-9380-89d0bb444fa2", name: "leafy vegetable" },
  vegetable: { id: "0c55f520-eaea-d8ec-2c16-33c46bc30f4e", name: "vegetable" },
  fruit: { id: "58ee7a46-1c4c-7e23-1caf-41d104dc2ad2", name: "fruit" },
  millet: { id: "3da815b5-75f3-2df0-4514-0fbd2358cc0f", name: "millet" },
  seed: { id: "ea0f370b-d950-4283-bc4d-aac6025dc199", name: "seed" },
  oilseed: { id: "509e4a02-c750-44a9-90a3-99d66ead3d42", name: "oilseed" },
  rhizome: { id: "88def671-be52-426d-86b0-717e2caf139c", name: "rhizome" },
  ginger: { id: "9ec1a550-5b7b-69ca-72c4-fc12ef12c987", name: "ginger" },
  fish: { id: "dcaf469a-7e75-8db3-c017-017e39c592fc", name: "fish" },
  saltwaterFish: { id: "3a5dfb5a-2f48-f09c-3234-792dfd61d936", name: "saltwater fish" },
  prawn: { id: "602e5aba-f811-c857-e8e1-bb975bcc6f54", name: "prawn" },
  driedFish: { id: "89440447-cdc4-4bd4-bda9-b961b1d2d400", name: "dried fish" },
  fermentedBev: { id: "c0717142-d725-4080-96e5-24bd4aff7294", name: "fermented beverage" },
  garlic: { id: "c3d668cc-f732-5417-0aae-2e329dda2e50", name: "garlic" },
  redOnion: { id: "a3c4e567-538f-a0b5-d940-58808220a205", name: "red onion" },
  shallot: { id: "fbb8a889-2712-647e-8147-060f0f32988e", name: "shallot" },
  curryLeaf: { id: "532f6ff7-956f-0242-c0c5-89e4fb914f03", name: "curry leaf" },
  coconutMilk: { id: "0cf5cd39-690b-3468-c67e-24f7a640bcce", name: "coconut milk" },
  gratedCoconut: { id: "52209b39-b3cb-cf67-f1c2-e64a282e35db", name: "grated coconut" },
  lime: { id: "7502a323-7520-89e1-d8d2-0d1b4a079da1", name: "lime" },
  greenChili: { id: "b282d5e7-2077-237a-0cbd-b2784c395a25", name: "green chili" },
  turmeric: { id: "f9756377-810b-fecb-3789-d983286ca9fd", name: "turmeric" },
  mustardSeed: { id: "f63e6e7c-713d-5218-2eb2-680cb66c9457", name: "mustard seed" },
  fenugreek: { id: "5d3c2c31-71e3-7580-a6e0-d4245c646e28", name: "fenugreek" },
  tamarind: { id: "cf93cf49-c557-47ed-3e0f-31daadf121ed", name: "tamarind" },
  jaggery: { id: "aee17f59-b20d-0738-5111-e7495df9430e", name: "jaggery" },
  riceFlour: { id: "74e9f25b-aca4-fcbf-7313-96adeaf1eabb", name: "rice flour" },
  blackPepper: { id: "035ecaf2-f45d-a87b-7854-8515ad927f0b", name: "black pepper" },
  maldiveFish: { id: "3407bf6b-7768-b93f-237a-d05953aff20a", name: "maldive fish" },
  goraka: { id: "7de30f99-9061-4b9d-9a1f-2188afd1f59b", name: "goraka" },
  cinnamon: { id: "24773b20-d727-93c4-6ec2-1dace30dd939", name: "cinnamon" },
  cardamom: { id: "2ed65bb7-e8c6-ccbf-10c3-eef0a973e18e", name: "cardamom" },
  cumin: { id: "03beb60f-ffe7-3334-970e-db84c6aa4605", name: "cumin" },
  coriander: { id: "93601602-8030-509f-bc95-4c1e5a2cbc57", name: "coriander" },
  ghee: { id: "274166f5-5b7d-86ad-626e-f45139317611", name: "ghee" },
  yogurt: { id: "0db3a5fc-b6bf-164c-5d59-92b36a4b54da", name: "yogurt" },
  buffaloCurd: { id: "e8928d59-c865-419f-a372-6e23928b0ace", name: "buffalo curd" },
  spinach: { id: "13c1669c-0eae-986e-6004-c72acd2db42b", name: "spinach" },
  sorrel: { id: "00002c27-c623-aed0-6a45-5ec358b6c358", name: "sorrel" },
  swordfish: { id: "8ad55cb4-0057-d3fd-99cd-9f677b13e7a9", name: "swordfish" },
  yellowfinTuna: { id: "b21bdc68-5019-dcde-a5f1-af08ca82cf8b", name: "yellowfin tuna" },
  tilapia: { id: "99bda2e2-182e-a431-9a04-41749f0cee04", name: "tilapia" },
  carp: { id: "21cf1938-7926-a00c-835a-171015990274", name: "carp" },
  tigerPrawn: { id: "4618c33a-a5e7-f1fb-48ad-12ca801b958b", name: "tiger prawn" },
  pomfret: { id: "070e470b-c295-055c-88d0-3b67b9660e21", name: "pomfret" },
};

interface StapleSpec {
  name: string;
  aliases: string[];
  country: string[];
  cuisine: string[];
  region: string[];
  flavorProfile: string[];
  dietaryFlags: string[];
  pronunciation: string;
  comment: string;
  density: number | null;
  averageUnitWeightG: number | null;
  partOf: IngredientLink[];
  usedIn: string[];
  substitutes: IngredientLink[];
  pairsWith: IngredientLink[];
  regionalLinks: Array<{ source: RegionalNutritionSource; sourceCode: string }>;
}

const VEGAN_FLAGS = [
  "vegan", "vegetarian", "pescatarian", "gluten_free", "dairy_free", "egg_free", "nut_free", "halal", "kosher",
];
const FISH_FLAGS = [
  "pescatarian", "gluten_free", "dairy_free", "egg_free", "nut_free", "halal",
];

const STAPLES: StapleSpec[] = [
  {
    name: "buffalo milk",
    aliases: ["water buffalo milk", "meeharak kiri", "bhains ka doodh", "erumai paal", "bubalus bubalis milk"],
    country: ["Sri Lanka", "India", "Pakistan", "Nepal", "Italy", "Thailand", "Philippines"],
    cuisine: ["Sri Lankan", "Indian", "South Asian", "Southeast Asian", "Italian"],
    region: ["South Asia", "Southeast Asia"],
    flavorProfile: ["rich", "creamy", "mildly sweet", "buttery"],
    dietaryFlags: ["vegetarian", "pescatarian", "gluten_free", "egg_free", "nut_free", "halal", "kosher"],
    pronunciation: "BUF-uh-loh milk",
    comment: "<p>Rich, high-fat milk from domesticated water buffalo (<em>Bubalus bubalis</em>), containing roughly twice the butterfat (6–8%) and higher protein and calcium than cow's milk. In Sri Lanka and India it is prized for setting thick clay-pot buffalo curd (<em>meekiri</em>), <em>paneer</em>, <em>khoya</em>, <em>kulfi</em>, and clarified <em>ghee</em>.</p>",
    density: 1.032,
    averageUnitWeightG: null,
    partOf: [REF.milk],
    usedIn: ["meekiri (buffalo curd)", "paneer", "khoya", "kulfi", "ghee", "kheer"],
    substitutes: [REF.milk],
    pairsWith: [REF.jaggery, REF.cardamom, REF.rice],
    regionalLinks: [
      { source: "aseanfoods", sourceCode: "AAJ11" },
      { source: "ifct_2017", sourceCode: "L001" },
    ],
  },
  {
    name: "copra",
    aliases: ["dried coconut kernel", "dry coconut", "koppara", "khopra", "kobbari", "cocos nucifera dry"],
    country: ["Sri Lanka", "India", "Philippines", "Indonesia", "Malaysia"],
    cuisine: ["Sri Lankan", "South Indian", "Maharashtrian", "Southeast Asian"],
    region: ["South Asia", "Southeast Asia", "Sri Lanka"],
    flavorProfile: ["nutty", "rich", "oily", "sweet", "toasted"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "KOH-pruh",
    comment: "<p>Sun-dried or kiln-dried mature coconut kernel (<em>Cocos nucifera</em>) with moisture reduced below 8%, concentrating its natural oil to over 60%. Distinct from fresh coconut meat, copra is pressed for coconut oil and grated into dry spice masalas, South Indian podis, and festive sweets.</p>",
    density: 0.52,
    averageUnitWeightG: 180,
    partOf: [REF.coconut],
    usedIn: ["coconut oil pressing", "dry coconut chutney powder", "goda masala", "laddu"],
    substitutes: [REF.coconutMeat, REF.gratedCoconut],
    pairsWith: [REF.jaggery, REF.garlic, REF.greenChili, REF.cumin],
    regionalLinks: [
      { source: "mri_sl", sourceCode: "SLI005" },
      { source: "ifct_2017", sourceCode: "H006" },
    ],
  },
  {
    name: "samba kekulu rice",
    aliases: ["samba kekulu", "kekulu samba", "raw samba rice", "oryza sativa samba kekulu"],
    country: ["Sri Lanka"],
    cuisine: ["Sri Lankan", "South Asian"],
    region: ["South Asia", "Sri Lanka"],
    flavorProfile: ["starchy", "mildly sweet", "clean", "earthy"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "SAHM-bah KEH-koo-loo rys",
    comment: "<p>A traditional Sri Lankan unparboiled (<em>kekulu</em>) short-grain samba rice cultivar. Because it is milled raw without parboiling, it cooks up slightly softer and more cohesive than parboiled samba while retaining a pleasant short-grain bite for daily rice and curry and milk rice (<em>kiribath</em>).</p>",
    density: 0.84,
    averageUnitWeightG: null,
    partOf: [REF.sambaRice, REF.rice],
    usedIn: ["Sri Lankan rice and curry", "kiribath", "rice porridge (kola kanda)"],
    substitutes: [REF.sambaRice, REF.rice],
    pairsWith: [REF.coconutMilk, REF.curryLeaf, REF.garlic],
    regionalLinks: [{ source: "mri_sl", sourceCode: "SLA013" }],
  },
  {
    name: "thebu leaves",
    aliases: ["thebu kola", "canereed leaves", "crepe ginger leaves", "costus speciosus", "hellenia speciosa", "cheilocostus speciosus"],
    country: ["Sri Lanka", "India", "Malaysia", "Indonesia"],
    cuisine: ["Sri Lankan", "South Asian"],
    region: ["South Asia", "Southeast Asia", "Sri Lanka"],
    flavorProfile: ["mildly bitter", "herbaceous", "fresh", "earthy", "slightly sour"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "THEH-boo leevz",
    comment: "<p>The tender edible leaves of crepe ginger (<em>Costus speciosus</em> / <em>Hellenia speciosa</em>), a widely loved Sri Lankan medicinal leafy green. Traditionally finely shredded and tossed raw or lightly wilted with grated coconut, shallots, green chili, Maldive fish, and lime into <em>thebu kola sambol</em>.</p>",
    density: 0.25,
    averageUnitWeightG: 4,
    partOf: [REF.leafyVeg],
    usedIn: ["thebu kola sambol", "Sri Lankan mallung", "kola kanda"],
    substitutes: [REF.spinach],
    pairsWith: [REF.gratedCoconut, REF.shallot, REF.lime, REF.greenChili, REF.maldiveFish],
    regionalLinks: [{ source: "mri_sl", sourceCode: "SLD025" }],
  },
  {
    name: "olu seed",
    aliases: ["olu hal", "water lily seed", "water lily rice", "nymphaea pubescens", "nymphaea seed"],
    country: ["Sri Lanka", "India", "Bangladesh"],
    cuisine: ["Sri Lankan", "South Asian"],
    region: ["South Asia", "Sri Lanka"],
    flavorProfile: ["nutty", "earthy", "mildly sweet", "starchy"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "OH-loo seed",
    comment: "<p>Tiny, nutrient-dense seeds harvested from native Sri Lankan water lilies (<em>Nymphaea pubescens</em>). Cleaned and dried into <em>olu hal</em> (water lily rice), they are traditionally steamed with coconut milk into <em>olu bath</em>, simmered into porridge, or ground into traditional sweetmeats.</p>",
    density: 0.72,
    averageUnitWeightG: null,
    partOf: [REF.seed],
    usedIn: ["olu bath", "olu kanda (porridge)", "Sri Lankan sweetmeats"],
    substitutes: [REF.rice, REF.millet],
    pairsWith: [REF.coconutMilk, REF.jaggery, REF.cardamom],
    regionalLinks: [{ source: "mri_sl", sourceCode: "SLA016" }],
  },
  {
    name: "mango ginger",
    aliases: ["amba kaha", "aam haldi", "manga inji", "mamidi allam", "curcuma amada"],
    country: ["Sri Lanka", "India", "Bangladesh", "Thailand"],
    cuisine: ["Sri Lankan", "South Indian", "North Indian", "Bengali", "South Asian"],
    region: ["South Asia", "Southeast Asia"],
    flavorProfile: ["aromatic", "tangy", "green mango", "mildly peppery", "earthy"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "MANG-goh JIN-jer",
    comment: "<p>A pale-yellow aromatic rhizome (<em>Curcuma amada</em>) closely related to turmeric that looks like ginger but tastes distinctly of crisp raw green mango. Popular across South India, Bengal, and Sri Lanka for instant pickles, chutneys, salads, and cooling curries.</p>",
    density: 0.68,
    averageUnitWeightG: 35,
    partOf: [REF.rhizome],
    usedIn: ["mango ginger pickle (inji pachadi)", "chutneys", "sambols", "stir-fries"],
    substitutes: [REF.ginger],
    pairsWith: [REF.greenChili, REF.lime, REF.mustardSeed, REF.curryLeaf, REF.turmeric],
    regionalLinks: [
      { source: "mri_sl", sourceCode: "SLK013" },
      { source: "ifct_2017", sourceCode: "G015" },
    ],
  },
  {
    name: "cassava leaves",
    aliases: ["manyokka kola", "manioc leaves", "daun singkong", "pucuk ubi", "manihot esculenta leaf"],
    country: ["Sri Lanka", "Indonesia", "Malaysia", "Philippines", "Thailand"],
    cuisine: ["Sri Lankan", "Indonesian", "Malaysian", "Filipino", "Southeast Asian"],
    region: ["South Asia", "Southeast Asia", "Sri Lanka"],
    flavorProfile: ["earthy", "herbaceous", "savory", "mildly nutty"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "kuh-SAH-vuh leevz",
    comment: "<p>Protein-rich tender young leaves of the cassava plant (<em>Manihot esculenta</em>). Must always be thoroughly pounded and boiled or stewed to neutralize natural cyanogenic glycosides; widely cooked into Sri Lankan <em>manyokka kola mallung</em>, Indonesian <em>gulai daun singkong</em>, and Malay <em>masak lemak pucuk ubi</em>.</p>",
    density: 0.28,
    averageUnitWeightG: 5,
    partOf: [REF.leafyVeg],
    usedIn: ["manyokka kola mallung", "gulai daun singkong", "masak lemak pucuk ubi", "laing-style stews"],
    substitutes: [REF.spinach],
    pairsWith: [REF.coconutMilk, REF.gratedCoconut, REF.shallot, REF.garlic, REF.greenChili],
    regionalLinks: [
      { source: "aseanfoods", sourceCode: "AAD30" },
      { source: "mri_sl", sourceCode: "SLD030" },
    ],
  },
  {
    name: "taro stem",
    aliases: ["colocasia stem", "habarala dandu", "kochu loti", "bac ha", "colocasia esculenta stem", "colocasia antiquorum stem"],
    country: ["Sri Lanka", "India", "Bangladesh", "Vietnam", "Thailand", "Indonesia"],
    cuisine: ["Sri Lankan", "Bengali", "South Indian", "Vietnamese", "Southeast Asian"],
    region: ["South Asia", "Southeast Asia"],
    flavorProfile: ["mild", "earthy", "spongy", "juicy"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "TAH-roh stem",
    comment: "<p>The fibrous, spongy petioles (leaf stalks) of taro (<em>Colocasia esculenta</em> / <em>C. antiquorum</em>). Peeled and cooked thoroughly with acidulants like tamarind or goraka to neutralize calcium oxalate crystals, taro stems soak up rich broths in Vietnamese <em>canh chua</em>, Bengali <em>kochu loti</em>, and Sri Lankan coconut curries.</p>",
    density: 0.45,
    averageUnitWeightG: 65,
    partOf: [REF.vegetable],
    usedIn: ["canh chua", "kochu loti chingri", "Sri Lankan coconut milk curry", "tamarind stews"],
    substitutes: [REF.vegetable],
    pairsWith: [REF.tamarind, REF.goraka, REF.coconutMilk, REF.garlic, REF.prawn],
    regionalLinks: [
      { source: "mri_sl", sourceCode: "SLD036" },
      { source: "ifct_2017", sourceCode: "D041" },
    ],
  },
  {
    name: "anguna kola",
    aliases: ["green milkweed climber", "wattakaka volubilis", "dregea volubilis", "kiri anguna", "kurincha keerai"],
    country: ["Sri Lanka", "India"],
    cuisine: ["Sri Lankan", "South Indian"],
    region: ["South Asia", "Sri Lanka"],
    flavorProfile: ["bitter", "herbaceous", "earthy", "vegetal"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "AHNG-goo-nuh KOH-luh",
    comment: "<p>The tender leaves of the green milkweed climber (<em>Dregea volubilis</em> / <em>Wattakaka volubilis</em>), a prized traditional Sri Lankan leafy green celebrated in Ayurvedic home cooking. Finely shredded and lightly sautéed with scraped coconut, red onions, and Maldive fish into <em>anguna kola mallung</em>.</p>",
    density: 0.24,
    averageUnitWeightG: 3,
    partOf: [REF.leafyVeg],
    usedIn: ["anguna kola mallung", "Sri Lankan rice and curry", "herbal porridge"],
    substitutes: [REF.spinach],
    pairsWith: [REF.gratedCoconut, REF.redOnion, REF.greenChili, REF.lime, REF.maldiveFish],
    regionalLinks: [{ source: "mri_sl", sourceCode: "SLD045" }],
  },
  {
    name: "manila tamarind",
    aliases: ["madras thorn", "kodukkapuli", "jungle jalebi", "camachile", "makham thet", "pithecellobium dulce"],
    country: ["Sri Lanka", "India", "Philippines", "Thailand", "Mexico"],
    cuisine: ["Sri Lankan", "South Indian", "Filipino", "Thai", "Southeast Asian"],
    region: ["South Asia", "Southeast Asia"],
    flavorProfile: ["sweet", "tart", "astringent", "fruity"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "muh-NIL-uh TAM-uh-rind",
    comment: "<p>Spiraled pink-and-green pods of <em>Pithecellobium dulce</em> containing plump, spongy white-to-pink edible arils around glossy black seeds. Eaten fresh out of hand across South India, Sri Lanka, Thailand, and the Philippines for its sweet-tart, slightly astringent flavor, or blended into refreshing drinks and chutneys.</p>",
    density: 0.58,
    averageUnitWeightG: 14,
    partOf: [REF.fruit],
    usedIn: ["fresh snacking", "chutneys", "cooling beverages", "tangy curries"],
    substitutes: [REF.tamarind],
    pairsWith: [REF.greenChili, REF.lime, REF.jaggery],
    regionalLinks: [
      { source: "aseanfoods", sourceCode: "AAE58" },
      { source: "mri_sl", sourceCode: "SLE035" },
      { source: "ifct_2017", sourceCode: "E044" },
    ],
  },
  {
    name: "bathua leaves",
    aliases: ["bathua", "chenopodium album", "lamb's quarters", "white goosefoot", "paruppu keerai", "chakravarti keerai"],
    country: ["India", "Pakistan", "Nepal", "Bangladesh"],
    cuisine: ["North Indian", "Punjabi", "Rajasthani", "South Asian"],
    region: ["South Asia"],
    flavorProfile: ["earthy", "mildly grassy", "mineral", "slightly salty"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "BAH-thoo-ah leevz",
    comment: "<p>Tender winter leaves of white goosefoot (<em>Chenopodium album</em>), a classic North Indian seasonal green rich in iron, calcium, and folate. Commonly blanched and blended into <em>bathua raita</em>, kneaded into spiced whole-wheat <em>parathas</em>, or slow-cooked alongside mustard greens in <em>sarson ka saag</em>.</p>",
    density: 0.26,
    averageUnitWeightG: 2,
    partOf: [REF.leafyVeg],
    usedIn: ["bathua raita", "bathua paratha", "sarson ka saag", "dal bathua"],
    substitutes: [REF.spinach],
    pairsWith: [REF.yogurt, REF.garlic, REF.cumin, REF.greenChili, REF.ghee],
    regionalLinks: [{ source: "ifct_2017", sourceCode: "C008" }],
  },
  {
    name: "gongura leaves",
    aliases: ["gogu leaves", "kenaf leaves", "roselle leaves", "pulicha keerai", "ambadi", "pitwaa", "hibiscus cannabinus", "hibiscus sabdariffa leaf"],
    country: ["India", "Thailand", "Myanmar", "Indonesia", "Sri Lanka"],
    cuisine: ["Andhra", "Telangana", "South Indian", "Maharashtrian", "Burmese", "Southeast Asian"],
    region: ["South Asia", "Southeast Asia"],
    flavorProfile: ["sour", "tangy", "citrusy", "herbaceous", "astringent"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "GOHNG-goo-rah leevz",
    comment: "<p>Intensely tangy, sour edible leaves of kenaf (<em>Hibiscus cannabinus</em>) and roselle (<em>Hibiscus sabdariffa</em>). A signature ingredient of Andhra and Telangana cooking—where it defines <em>gongura pachadi</em>, <em>gongura pappu</em>, and <em>gongura mutton</em>—as well as Burmese <em>chin baung kyaw</em> stir-fries.</p>",
    density: 0.25,
    averageUnitWeightG: 3,
    partOf: [REF.leafyVeg],
    usedIn: ["gongura pachadi", "gongura pappu", "gongura mutton", "chin baung kyaw"],
    substitutes: [REF.sorrel, REF.tamarind],
    pairsWith: [REF.garlic, REF.greenChili, REF.mustardSeed, REF.fenugreek, REF.shallot],
    regionalLinks: [
      { source: "aseanfoods", sourceCode: "AAD111" },
      { source: "ifct_2017", sourceCode: "C022" },
    ],
  },
  {
    name: "tamarind leaves",
    aliases: ["tender tamarind leaves", "chinta chiguru", "siyambala kola", "puli ilai", "tamarindus indica leaf"],
    country: ["India", "Sri Lanka", "Thailand", "Myanmar", "Philippines"],
    cuisine: ["Andhra", "South Indian", "Sri Lankan", "Thai", "Filipino"],
    region: ["South Asia", "Southeast Asia"],
    flavorProfile: ["tart", "bright", "lemony", "herbaceous"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "TAM-uh-rind leevz",
    comment: "<p>Delicate, feathery young shoots and leaflets of the tamarind tree (<em>Tamarindus indica</em>), prized for their bright, natural tartaric-acid tang. Simmered with lentils into Andhra <em>chinta chiguru pappu</em>, tossed into fish and prawn curries, or used to sour traditional Thai soups.</p>",
    density: 0.22,
    averageUnitWeightG: 2,
    partOf: [REF.leafyVeg],
    usedIn: ["chinta chiguru pappu", "sour prawn curry", "Thai sour soups", "chutneys"],
    substitutes: [REF.tamarind, REF.sorrel],
    pairsWith: [REF.garlic, REF.greenChili, REF.turmeric, REF.prawn, REF.mustardSeed],
    regionalLinks: [
      { source: "aseanfoods", sourceCode: "AAD127" },
      { source: "ifct_2017", sourceCode: "C034" },
    ],
  },
  {
    name: "little millet",
    aliases: ["samai", "kutki", "heena meneri", "saame", "shavan", "panicum sumatrense"],
    country: ["India", "Sri Lanka", "Nepal", "Myanmar"],
    cuisine: ["South Indian", "Sri Lankan", "Indian", "South Asian"],
    region: ["South Asia"],
    flavorProfile: ["mild", "nutty", "earthy", "slightly sweet"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "LIT-ul MIL-it",
    comment: "<p>A tiny, fast-cooking ancient South Asian grain (<em>Panicum sumatrense</em>) rich in dietary fiber, iron, and slow-release complex carbohydrates. Used as a low-glycemic substitute for white rice in South Indian <em>pongal</em>, <em>upma</em>, <em>khichdi</em>, and traditional Sri Lankan millet porridges.</p>",
    density: 0.78,
    averageUnitWeightG: null,
    partOf: [REF.millet],
    usedIn: ["samai pongal", "millet upma", "khichdi", "millet rice", "porridge"],
    substitutes: [REF.millet, REF.rice],
    pairsWith: [REF.ghee, REF.cumin, REF.blackPepper, REF.curryLeaf, REF.ginger],
    regionalLinks: [{ source: "ifct_2017", sourceCode: "A016" }],
  },
  {
    name: "kodo millet",
    aliases: ["varagu", "kodon", "amu", "arikelu", "harka", "paspalum scrobiculatum"],
    country: ["India", "Sri Lanka", "Nepal", "Philippines"],
    cuisine: ["South Indian", "Sri Lankan", "Indian", "South Asian"],
    region: ["South Asia"],
    flavorProfile: ["nutty", "earthy", "mild", "wholesome"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "KOH-doh MIL-it",
    comment: "<p>A drought-resilient heritage millet (<em>Paspalum scrobiculatum</em>) cultivated across India and Sri Lanka for millennia. Its small, reddish-brown husked grains cook fluffy like rice and are valued for high fiber and antioxidant content in <em>varagu pongal</em>, pulao, dosas, and idlis.</p>",
    density: 0.76,
    averageUnitWeightG: null,
    partOf: [REF.millet],
    usedIn: ["varagu pongal", "millet pulao", "fermented dosa batter", "khichdi"],
    substitutes: [REF.millet, REF.rice],
    pairsWith: [REF.mustardSeed, REF.curryLeaf, REF.greenChili, REF.ghee, REF.turmeric],
    regionalLinks: [{ source: "ifct_2017", sourceCode: "A017" }],
  },
  {
    name: "garden cress seeds",
    aliases: ["halim seeds", "aliv seeds", "asario", "chandrashoor", "lepidium sativum seed"],
    country: ["India", "Pakistan", "Iran", "Ethiopia"],
    cuisine: ["Indian", "Maharashtrian", "Gujarati", "South Asian"],
    region: ["South Asia"],
    flavorProfile: ["peppery", "pungent", "nutty", "earthy"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "GAHR-den kres seedz",
    comment: "<p>Tiny, reddish-brown mucilaginous seeds of <em>Lepidium sativum</em> that swell into a gel when soaked in water or milk. Exceptionally rich in plant iron and protein, they are traditionally made into Maharashtrian <em>aliv ladoo</em> with coconut and jaggery, or simmered into warming <em>halim kheer</em>.</p>",
    density: 0.74,
    averageUnitWeightG: null,
    partOf: [REF.seed],
    usedIn: ["aliv ladoo", "halim kheer", "postpartum tonics", "spiced milk drinks"],
    substitutes: [REF.seed],
    pairsWith: [REF.jaggery, REF.gratedCoconut, REF.milk, REF.ghee, REF.cardamom],
    regionalLinks: [{ source: "ifct_2017", sourceCode: "H008" }],
  },
  {
    name: "niger seed",
    aliases: ["ramtil", "karale", "uchellu", "gurellu", "valisalu", "guizotia abyssinica"],
    country: ["India", "Ethiopia", "Nepal"],
    cuisine: ["Maharashtrian", "Karnataka", "South Indian", "Ethiopian"],
    region: ["South Asia", "East Africa"],
    flavorProfile: ["nutty", "toasty", "earthy", "rich"],
    dietaryFlags: VEGAN_FLAGS,
    pronunciation: "NY-jer seed",
    comment: "<p>Slender, glossy black oilseeds of <em>Guizotia abyssinica</em>, widely grown in the Deccan plateau of India and Ethiopia. Dry-roasted and pounded with garlic, red chili, and salt into iconic Maharashtrian <em>karale chutney</em> and North Karnataka <em>uchellu pudi</em>, or pressed for cooking oil.</p>",
    density: 0.62,
    averageUnitWeightG: null,
    partOf: [REF.oilseed, REF.seed],
    usedIn: ["karale chutney", "uchellu pudi", "dry spice chutneys", "oil pressing"],
    substitutes: [REF.oilseed],
    pairsWith: [REF.garlic, REF.greenChili, REF.cumin, REF.tamarind, REF.jaggery],
    regionalLinks: [{ source: "ifct_2017", sourceCode: "H015" }],
  },
  {
    name: "palm toddy",
    aliases: ["toddy", "palm wine", "raa", "kallu", "tuak", "borassus flabellifer sap"],
    country: ["Sri Lanka", "India", "Malaysia", "Indonesia", "Philippines", "Thailand"],
    cuisine: ["Sri Lankan", "Kerala", "South Indian", "Goan", "Southeast Asian"],
    region: ["South Asia", "Southeast Asia", "Sri Lanka"],
    flavorProfile: ["sweet", "yeasty", "tangy", "effervescent", "mildly alcoholic"],
    dietaryFlags: ["vegan", "vegetarian", "pescatarian", "gluten_free", "dairy_free", "egg_free", "nut_free"],
    pronunciation: "pahm TOD-ee",
    comment: "<p>Naturally fermented sap tapped from the unopened flower spathes of palmyra (<em>Borassus flabellifer</em>), coconut, or kithul palms. Beyond being consumed fresh as a mildly alcoholic country beverage, active palm toddy is the traditional wild-yeast leavening agent for lacy Sri Lankan hoppers (<em>appa</em>), Kerala <em>vellayappam</em>, and Goan <em>sannas</em>.</p>",
    density: 1.01,
    averageUnitWeightG: null,
    partOf: [REF.fermentedBev],
    usedIn: ["Sri Lankan hoppers (appa)", "Kerala appam", "Goan sannas", "traditional beverage"],
    substitutes: [REF.fermentedBev],
    pairsWith: [REF.riceFlour, REF.coconutMilk, REF.jaggery],
    regionalLinks: [{ source: "ifct_2017", sourceCode: "K001" }],
  },
  {
    name: "rohu",
    aliases: ["rui", "rohu carp", "rava fish", "labeo rohita"],
    country: ["India", "Bangladesh", "Pakistan", "Nepal", "Myanmar", "Sri Lanka"],
    cuisine: ["Bengali", "Odia", "North Indian", "Bangladeshi", "South Asian"],
    region: ["South Asia"],
    flavorProfile: ["mild", "sweet", "clean", "delicate"],
    dietaryFlags: FISH_FLAGS,
    pronunciation: "ROH-hoo",
    comment: "<p>South Asia's most celebrated freshwater carp (<em>Labeo rohita</em>), prized across Bengal, Odisha, Bihar, and Bangladesh for its firm, sweet, lean white flesh. Cut into steaks (<em>peti</em> and <em>gada</em>) for mustard-infused <em>rui posto</em>, <em>macher jhol</em>, <em>doi maach</em>, and turmeric-rubbed pan fries.</p>",
    density: 1.05,
    averageUnitWeightG: 1200,
    partOf: [REF.fish],
    usedIn: ["macher jhol", "doi maach", "rui posto", "pan-fried fish steaks"],
    substitutes: [REF.carp, REF.tilapia],
    pairsWith: [REF.turmeric, REF.mustardSeed, REF.greenChili, REF.yogurt, REF.garlic],
    regionalLinks: [{ source: "ifct_2017", sourceCode: "S006" }],
  },
  {
    name: "catla",
    aliases: ["katla", "indian major carp", "bhakur", "labeo catla", "gibelion catla"],
    country: ["India", "Bangladesh", "Nepal", "Pakistan", "Myanmar", "Sri Lanka"],
    cuisine: ["Bengali", "Odia", "Bangladeshi", "South Asian"],
    region: ["South Asia"],
    flavorProfile: ["mild", "sweet", "rich", "flaky"],
    dietaryFlags: FISH_FLAGS,
    pronunciation: "KAHT-lah",
    comment: "<p>A large, broad-headed South Asian freshwater carp (<em>Labeo catla</em> / <em>Gibelion catla</em>), prized alongside rohu in Bengali and Odia kitchens. Its thick, tender steaks are a centerpiece of festive <em>katla kalia</em>, yogurt-braised <em>doi katla</em>, and spiced fish-head lentil curries.</p>",
    density: 1.05,
    averageUnitWeightG: 1800,
    partOf: [REF.fish],
    usedIn: ["katla kalia", "doi katla", "macher jhol", "muri ghonto"],
    substitutes: [REF.carp, REF.tilapia],
    pairsWith: [REF.turmeric, REF.yogurt, REF.ginger, REF.garlic, REF.cumin],
    regionalLinks: [{ source: "ifct_2017", sourceCode: "S002" }],
  },
  {
    name: "black pomfret",
    aliases: ["kalu vaval", "halwa fish", "karuppu vaval", "bawal hitam", "parastromateus niger"],
    country: ["Sri Lanka", "India", "Malaysia", "Indonesia", "Thailand", "Singapore"],
    cuisine: ["Sri Lankan", "South Indian", "Goan", "Malaysian", "Southeast Asian"],
    region: ["South Asia", "Southeast Asia"],
    flavorProfile: ["rich", "savory", "meaty", "clean", "mildly sweet"],
    dietaryFlags: FISH_FLAGS,
    pronunciation: "blak POM-fret",
    comment: "<p>A deep-bodied, dark-skinned Indo-Pacific marine fish (<em>Parastromateus niger</em>) with a single central bone and firm, flavorful flesh. Slightly richer than silver pomfret, it is beloved across coastal India, Sri Lanka, and Malaysia for whole tawa fries, spicy masala grills, and tangy coconut curries.</p>",
    density: 1.06,
    averageUnitWeightG: 650,
    partOf: [REF.saltwaterFish, REF.fish],
    usedIn: ["tawa fish fry", "Malabar fish curry", "steamed Teochew pomfret", "grilled masala fish"],
    substitutes: [REF.pomfret],
    pairsWith: [REF.tamarind, REF.turmeric, REF.garlic, REF.curryLeaf, REF.blackPepper],
    regionalLinks: [
      { source: "aseanfoods", sourceCode: "AAG102" },
      { source: "ifct_2017", sourceCode: "P055" },
    ],
  },
  {
    name: "spangled emperor fish",
    aliases: ["meevetiya", "atissa", "velameen", "lethrinus nebulosus", "spangled emperor"],
    country: ["Sri Lanka", "India", "Maldives", "Australia", "Malaysia"],
    cuisine: ["Sri Lankan", "South Indian", "Maldivian"],
    region: ["South Asia", "Indian Ocean", "Sri Lanka"],
    flavorProfile: ["sweet", "clean", "firm", "delicate"],
    dietaryFlags: FISH_FLAGS,
    pronunciation: "SPANG-guld EM-per-er fish",
    comment: "<p>A prized coral-reef snapper-like fish (<em>Lethrinus nebulosus</em>) known locally in Sri Lanka as <em>meevetiya</em>. Valued for its firm, moist, mild white fillets that hold their shape in coconut milk fish curries (<em>kiri malu</em>), grilled whole fish, and pan-fried steaks.</p>",
    density: 1.06,
    averageUnitWeightG: 900,
    partOf: [REF.saltwaterFish, REF.fish],
    usedIn: ["Sri Lankan kiri malu", "whole grilled fish", "ambul thiyal", "pan-fried fillets"],
    substitutes: [REF.saltwaterFish],
    pairsWith: [REF.coconutMilk, REF.turmeric, REF.curryLeaf, REF.lime, REF.garlic],
    regionalLinks: [{ source: "mri_sl", sourceCode: "SLF006" }],
  },
  {
    name: "green chromide",
    aliases: ["korali", "karimeen", "pearlspot", "etroplus suratensis"],
    country: ["Sri Lanka", "India"],
    cuisine: ["Sri Lankan", "Kerala", "South Indian"],
    region: ["South Asia", "Sri Lanka"],
    flavorProfile: ["sweet", "delicate", "clean", "mildly earthy"],
    dietaryFlags: FISH_FLAGS,
    pronunciation: "green KROH-myd",
    comment: "<p>An iconic brackish-water cichlid (<em>Etroplus suratensis</em>) native to the lagoons of Sri Lanka (<em>korali</em>) and the backwaters of Kerala (<em>karimeen</em>). Celebrated for its sweet, flaky flesh, most famously marinated in shallots, curry leaves, and tamarind and roasted inside banana leaves as <em>karimeen pollichathu</em>.</p>",
    density: 1.05,
    averageUnitWeightG: 280,
    partOf: [REF.fish],
    usedIn: ["karimeen pollichathu", "Sri Lankan lagoon fish curry", "crispy pan-fried whole fish"],
    substitutes: [REF.tilapia],
    pairsWith: [REF.shallot, REF.curryLeaf, REF.tamarind, REF.blackPepper, REF.coconutMilk],
    regionalLinks: [{ source: "mri_sl", sourceCode: "SLF007" }],
  },
  {
    name: "hairtail fish",
    aliases: ["savalaya", "ribbonfish", "vaala meen", "bombil ribbonfish", "lepturacanthus savala", "trichiurus"],
    country: ["Sri Lanka", "India", "China", "Korea", "Japan", "Thailand"],
    cuisine: ["Sri Lankan", "South Indian", "Goan", "Chinese", "Korean"],
    region: ["South Asia", "East Asia", "Southeast Asia"],
    flavorProfile: ["savory", "mildly oily", "delicate", "clean"],
    dietaryFlags: FISH_FLAGS,
    pronunciation: "HAIR-tayl fish",
    comment: "<p>A long, silvery, scaleless ribbon-shaped marine fish (<em>Lepturacanthus savala</em>) widely sold across Sri Lankan fish markets as <em>savalaya</em> and along the Indian coast as ribbonfish. Easy to fillet along its flat spine, it is popular pan-fried crisp with turmeric and chili, simmered in sour curries, or sun-dried.</p>",
    density: 1.06,
    averageUnitWeightG: 350,
    partOf: [REF.saltwaterFish, REF.fish],
    usedIn: ["crispy pan-fried savalaya", "Sri Lankan miris malu", "spicy braised hairtail"],
    substitutes: [REF.saltwaterFish],
    pairsWith: [REF.turmeric, REF.garlic, REF.greenChili, REF.lime, REF.goraka],
    regionalLinks: [{ source: "mri_sl", sourceCode: "SLF009" }],
  },
  {
    name: "indo-pacific sailfish",
    aliases: ["thalapath", "sailfish", "mayil meen", "istiophorus platypterus"],
    country: ["Sri Lanka", "India", "Maldives", "Thailand", "Indonesia"],
    cuisine: ["Sri Lankan", "South Indian", "Maldivian"],
    region: ["South Asia", "Indian Ocean", "Sri Lanka"],
    flavorProfile: ["meaty", "firm", "clean", "mildly sweet"],
    dietaryFlags: FISH_FLAGS,
    pronunciation: "IN-doh puh-SIF-ik SAYL-fish",
    comment: "<p>A large pelagic billfish (<em>Istiophorus platypterus</em>) known across Sri Lanka as <em>thalapath</em>—one of the island's most popular everyday commercial fish steaks. Its dense, boneless, steak-like white flesh holds up beautifully in spicy red curries (<em>miris malu</em>), pepper-crusted fries, and devilled fish.</p>",
    density: 1.07,
    averageUnitWeightG: 200,
    partOf: [REF.saltwaterFish, REF.fish],
    usedIn: ["thalapath miris malu", "Sri Lankan devilled fish", "pan-seared fish steaks", "fish cutlets"],
    substitutes: [REF.swordfish, REF.yellowfinTuna],
    pairsWith: [REF.goraka, REF.blackPepper, REF.curryLeaf, REF.garlic, REF.coconutMilk],
    regionalLinks: [{ source: "mri_sl", sourceCode: "SLF019" }],
  },
  {
    name: "giant freshwater prawn",
    aliases: ["giant river prawn", "kalu isso", "galda chingri", "udang galah", "scampi", "macrobrachium rosenbergii"],
    country: ["Sri Lanka", "India", "Bangladesh", "Thailand", "Malaysia", "Indonesia", "Vietnam"],
    cuisine: ["Sri Lankan", "Bengali", "Thai", "Malaysian", "Southeast Asian"],
    region: ["South Asia", "Southeast Asia"],
    flavorProfile: ["sweet", "rich", "buttery", "briny"],
    dietaryFlags: ["pescatarian", "gluten_free", "dairy_free", "egg_free", "nut_free"],
    pronunciation: "JY-unt FRESH-wah-ter prawn",
    comment: "<p>A large, prized freshwater crustacean (<em>Macrobrachium rosenbergii</em>) famous for its long blue claws and rich, sweet, lobster-like tail meat and flavorful head roe. The signature prawn of Bengali <em>chingri malai curry</em>, Thai charcoal-grilled river prawns (<em>goong pao</em>), and Sri Lankan lagoon prawn curries.</p>",
    density: 1.05,
    averageUnitWeightG: 85,
    partOf: [REF.prawn],
    usedIn: ["chingri malai curry", "Thai grilled river prawn (goong pao)", "Sri Lankan prawn curry"],
    substitutes: [REF.tigerPrawn, REF.prawn],
    pairsWith: [REF.coconutMilk, REF.garlic, REF.lime, REF.turmeric, REF.greenChili],
    regionalLinks: [
      { source: "aseanfoods", sourceCode: "AAG283" },
      { source: "mri_sl", sourceCode: "SLF051" },
    ],
  },
  {
    name: "dried skipjack tuna",
    aliases: ["balaya karawala", "dried balaya", "salted dried skipjack", "katsuwonus pelamis dry"],
    country: ["Sri Lanka", "Maldives", "India"],
    cuisine: ["Sri Lankan", "South Indian"],
    region: ["South Asia", "Sri Lanka"],
    flavorProfile: ["salty", "umami", "intense", "savory", "chewy"],
    dietaryFlags: FISH_FLAGS,
    pronunciation: "dryd SKIP-jak TOO-nuh",
    comment: "<p>Salt-cured and sun-dried skipjack tuna (<em>Katsuwonus pelamis</em>), known in Sri Lanka as <em>balaya karawala</em>. Distinct from smoked, rock-hard Maldive fish (<em>umbalakada</em>), dried skipjack is soaked briefly to temper its salinity and cooked into fiery <em>karawala thel dala</em> (tempered dried fish) or coconut-milk <em>baduma</em>.</p>",
    density: 0.72,
    averageUnitWeightG: 150,
    partOf: [REF.driedFish, REF.fish],
    usedIn: ["karawala thel dala", "karawala baduma", "Sri Lankan rice and curry"],
    substitutes: [REF.driedFish, REF.maldiveFish],
    pairsWith: [REF.redOnion, REF.garlic, REF.curryLeaf, REF.lime, REF.greenChili],
    regionalLinks: [{ source: "mri_sl", sourceCode: "SLF058" }],
  },
];

async function main() {
  const imgFile = "C:/Users/SGSey/.gemini/antigravity/brain/9fff2d8e-d8ba-4205-bece-1b994cae7e30/scratch/wikimedia_staples_images.json";
  const imgMap = JSON.parse(fs.readFileSync(imgFile, "utf8")) as Record<
    string,
    { url: string; author: string; license: string } | null
  >;

  // Preload all regional_nutrition_foods by (source:sourceCode)
  const regRows = await db
    .select({
      id: regionalNutritionFoods.id,
      source: regionalNutritionFoods.source,
      sourceCode: regionalNutritionFoods.sourceCode,
    })
    .from(regionalNutritionFoods);
  const regLookup = new Map(regRows.map((r) => [`${r.source}:${r.sourceCode}`, r.id]));

  const now = new Date();
  let createdCount = 0;
  let linksCreated = 0;

  for (const s of STAPLES) {
    const img = imgMap[s.name];
    const imageObj = img
      ? {
          url: img.url,
          author: img.author,
          license: img.license,
          source: "Wikimedia Commons",
          missing: false,
        }
      : { missing: true };

    // Upsert/insert ingredient
    const [existing] = await db
      .select({ id: ingredients.id })
      .from(ingredients)
      .where(sql`lower(${ingredients.name}) = ${s.name.toLowerCase()}`)
      .limit(1);

    let ingId: string;
    if (existing) {
      ingId = existing.id;
      console.log(`[EXISTS] ${s.name} (${ingId})`);
    } else {
      const [inserted] = await db
        .insert(ingredients)
        .values({
          name: s.name,
          aliases: s.aliases,
          country: s.country,
          cuisine: s.cuisine,
          region: s.region,
          flavorProfile: s.flavorProfile,
          dietaryFlags: s.dietaryFlags,
          provenance: "CURATED_REGIONAL_STAPLE_2026",
          comment: s.comment,
          pronunciation: s.pronunciation,
          image: imageObj,
          partOf: s.partOf,
          usedIn: s.usedIn,
          substitutes: s.substitutes,
          pairsWith: s.pairsWith,
          density: s.density,
          averageUnitWeightG: s.averageUnitWeightG,
          reviewStatus: "verified",
          lastModified: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: ingredients.id });
      ingId = inserted.id;
      createdCount++;
      console.log(`[CREATED] ${s.name} (${ingId}) | img=${img ? "YES" : "NO"} | links=${s.regionalLinks.length}`);
    }

    // Link all regional nutrition profiles
    for (const rl of s.regionalLinks) {
      const regId = regLookup.get(`${rl.source}:${rl.sourceCode}`);
      if (!regId) {
        console.error(`  ! Missing regional row ${rl.source}:${rl.sourceCode} for ${s.name}`);
        continue;
      }
      await db
        .insert(ingredientNutritionLinks)
        .values({
          ingredientId: ingId,
          regionalNutritionId: regId,
          source: rl.source,
          confidence: 1.0,
          method: "manual",
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [ingredientNutritionLinks.ingredientId, ingredientNutritionLinks.source],
          set: {
            regionalNutritionId: regId,
            confidence: 1.0,
            method: "manual",
            updatedAt: now,
          },
        });
      linksCreated++;
    }
  }

  // Bonus: Link 2 existing ingredients discovered during deduplication
  // 1. carissa -> mri_sl:SLE026 + ifct_2017:E032 + add "karonda", "maha karamba" aliases
  const [carissa] = await db
    .select({ id: ingredients.id, aliases: ingredients.aliases })
    .from(ingredients)
    .where(sql`lower(${ingredients.name}) = 'carissa'`)
    .limit(1);
  if (carissa) {
    const newAliases = Array.from(new Set([...(carissa.aliases ?? []), "karonda", "maha karamba", "bengal currant", "carissa carandas"]));
    await db.update(ingredients).set({ aliases: newAliases, updatedAt: now }).where(eq(ingredients.id, carissa.id));
    for (const [src, code] of [["mri_sl", "SLE026"], ["ifct_2017", "E032"]] as const) {
      const regId = regLookup.get(`${src}:${code}`);
      if (regId) {
        await db
          .insert(ingredientNutritionLinks)
          .values({ ingredientId: carissa.id, regionalNutritionId: regId, source: src, confidence: 1.0, method: "manual", createdAt: now, updatedAt: now })
          .onConflictDoUpdate({
            target: [ingredientNutritionLinks.ingredientId, ingredientNutritionLinks.source],
            set: { regionalNutritionId: regId, confidence: 1.0, method: "manual", updatedAt: now },
          });
        linksCreated++;
      }
    }
    console.log(`[BONUS] carissa (${carissa.id}) linked to mri_sl:SLE026 + ifct_2017:E032`);
  }

  // 2. sorghum -> ifct_2017:A005 + add "jowar" alias
  const [sorghum] = await db
    .select({ id: ingredients.id, aliases: ingredients.aliases })
    .from(ingredients)
    .where(sql`lower(${ingredients.name}) = 'sorghum'`)
    .limit(1);
  if (sorghum) {
    const newAliases = Array.from(new Set([...(sorghum.aliases ?? []), "jowar", "cholam", "jonna", "idala"]));
    await db.update(ingredients).set({ aliases: newAliases, updatedAt: now }).where(eq(ingredients.id, sorghum.id));
    const regId = regLookup.get("ifct_2017:A005");
    if (regId) {
      await db
        .insert(ingredientNutritionLinks)
        .values({ ingredientId: sorghum.id, regionalNutritionId: regId, source: "ifct_2017", confidence: 1.0, method: "manual", createdAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: [ingredientNutritionLinks.ingredientId, ingredientNutritionLinks.source],
          set: { regionalNutritionId: regId, confidence: 1.0, method: "manual", updatedAt: now },
        });
      linksCreated++;
    }
    console.log(`[BONUS] sorghum (${sorghum.id}) linked to ifct_2017:A005`);
  }

  console.log(`\n[DONE] Created ${createdCount} new canonical ingredients; upserted ${linksCreated} curated regional links.`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
