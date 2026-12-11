const postgres = require("postgres");
import * as dotenv from "dotenv";
import * as fs from "fs";
import * as path from "path";
import * as vm from "vm";

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const SCRAPED_DIR =
  "C:\\Users\\SGSey\\.gemini\\antigravity\\brain\\c0e0195e-e8c8-43af-86ef-3493dd89fcb6\\scratch\\scraped";

const sql = postgres(connectionString, { ssl: "require", max: 3 });

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else {
      if (ch === '"') inQ = true;
      else if (ch === ",") { out.push(cur); cur = ""; }
      else cur += ch;
    }
  }
  out.push(cur);
  return out;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, apri: 4, pri: 4, may: 5,
  jun: 6, june: 6, une: 6,
  jul: 7, july: 7, uly: 7,
  aug: 8, august: 8, auge: 8, uge: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

function parseDcsWeekToIso(label: string): string | null {
  const m = String(label || "").trim().match(/^W([1-5])\.([A-Za-z]+)\.(\d{4})$/i);
  if (!m) return null;
  const wk = Number(m[1]);
  const mon = MONTH_MAP[m[2].toLowerCase()];
  const yr = Number(m[3]);
  if (!mon || yr < 2000 || yr > 2030) return null;
  const day = Math.min((wk - 1) * 7 + 1, 28);
  return `${yr}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function detectOrigin(raw: string): "local" | "imported" | "unknown" {
  if (/\b(imp|imported|import)\b/i.test(raw)) return "imported";
  if (/\b(local|lanka|nuwara\s*eliya|nuwaraeliya|welimada|jaffna|kandy|malsiripura|puththalama|dambulla)\b/i.test(raw)) {
    return "local";
  }
  return "unknown";
}

function detectUnit(rawName: string, explicitUnit?: string): { rawUnit: string; canonicalUnit: string; multiplier: number } {
  const src = `${explicitUnit || ""} ${rawName}`.toLowerCase();
  if (/750\s*ml/.test(src)) return { rawUnit: "750 ml", canonicalUnit: "L", multiplier: 1000 / 750 };
  if (/500\s*g/.test(src)) return { rawUnit: "500 g", canonicalUnit: "kg", multiplier: 2 };
  if (/450\s*g/.test(src)) return { rawUnit: "450 g", canonicalUnit: "kg", multiplier: 1000 / 450 };
  if (/425\s*g/.test(src)) return { rawUnit: "425 g", canonicalUnit: "kg", multiplier: 1000 / 425 };
  if (/400\s*g/.test(src)) return { rawUnit: "400 g", canonicalUnit: "kg", multiplier: 1000 / 400 };
  if (/300\s*g/.test(src)) return { rawUnit: "300 g", canonicalUnit: "kg", multiplier: 1000 / 300 };
  if (/100\s*leaves/.test(src)) return { rawUnit: "100 leaves", canonicalUnit: "100_leaves", multiplier: 1 };
  if (/100\s*nuts/.test(src)) return { rawUnit: "100 nuts", canonicalUnit: "100_nuts", multiplier: 1 };
  if (/bunch/.test(src)) return { rawUnit: "bunch", canonicalUnit: "bunch", multiplier: 1 };
  if (/\b(each|nut|unit|egg|fruit)\b/.test(src)) return { rawUnit: explicitUnit || "each", canonicalUnit: "each", multiplier: 1 };
  if (/\b(l|ltr|litre|liter)\b/.test(src)) return { rawUnit: explicitUnit || "L", canonicalUnit: "L", multiplier: 1 };
  return { rawUnit: explicitUnit || "kg", canonicalUnit: "kg", multiplier: 1 };
}

function normKey(s: string): string {
  return String(s || "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(1\s*kg|500\s*g|750\s*ml|400\s*g|425\s*g|450\s*g|300\s*g|100\s*leaves|100\s*nuts|bunch|each|local|imported|imp|average|avg|no\.?\s*[123]|large|medium|small|fresh|powder|whole|seed|cut|nuwara\s*eliya|nuwaraeliya|welimada|jaffna|kandy|malsiripura|puththalama|dambulla)\b/gi, " ")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SL_RULES: Array<[RegExp, string[]]> = [
  [/gorak+a/i, ["goraka"]],
  [/\b(paraw|parati)\b/i, ["giant trevally"]],
  [/\bkatta\b/i, ["queenfish"]],
  [/\b(tin\s*fish|tinned\s*fish|canned\s*fish)\b/i, ["canned fish"]],
  [/drumstick/i, ["vegetable drumstick"]],
  [/plantain\s*flower/i, ["banana blossom"]],
  [/thithbatu/i, ["pea eggplant"]],
  [/indian\s*bael|\bbeli\b/i, ["beli"]],
  [/dec_n:spinach|\bspinach\b/i, ["spinach leaf", "water spinach"]],
  [/avacado|avocado/i, ["avocado"]],
  [/bitter\s*guard|bitter\s*gourd|karawila/i, ["bitter melon", "bitter gourd"]],
  [/cabbagge|cabbage/i, ["cabbage", "red cabbage"]],
  [/cap\s*chillies|capsicum|malu\s*miris/i, ["bell pepper", "capsicum", "green bell pepper"]],
  [/beet\s*root|beetroot/i, ["beetroot", "beet"]],
  [/big\s*onion|b\.?\s*onion|loku\s*lunu/i, ["onion", "yellow onion"]],
  [/red\s*onion|rathu\s*lunu|shallot/i, ["shallot", "red onion"]],
  [/ash\s*plantain|alu\s*kesel/i, ["plantain", "green plantain"]],
  [/ash\s*pumpkin|alu\s*puhul/i, ["wax gourd", "winter melon"]],
  [/red\s*pumpkin|wattakka|pumpkin/i, ["pumpkin"]],
  [/snake\s*gourd|pathola/i, ["snake gourd"]],
  [/ridge\s*gourd|vetakolu|luffa/i, ["luffa", "ridge gourd"]],
  [/bandakka|ladies\s*finger|okra/i, ["okra"]],
  [/brinjal|wambatu|eggplant|elabatu/i, ["eggplant", "thai eggplant"]],
  [/beans?\s*[-]?\s*(butter|green)|green\s*bean|bonchi/i, ["green bean", "wax bean"]],
  [/long\s*bean|mae\s*karal/i, ["yardlong bean", "long bean"]],
  [/nnolkhol|knol\s*khol|knolkhol/i, ["kohlrabi"]],
  [/raddish|radish|rabu/i, ["daikon", "radish"]],
  [/tomatoe|tomato/i, ["tomato"]],
  [/green\s*chilli|amu\s*miris/i, ["green chili", "green chili pepper"]],
  [/dry\s*chilli|dried\s*chilli|chili\s*\(red,\s*dry/i, ["dried red chili", "red chili"]],
  [/gotukola/i, ["gotu kola", "gotukola"]],
  [/kankun|kangkung/i, ["water spinach", "kangkung"]],
  [/mukunuwenna/i, ["mukunuwenna"]],
  [/kathurumurunga/i, ["kathurumurunga", "agati"]],
  [/kohila/i, ["kohila"]],
  [/nivithi/i, ["malabar spinach"]],
  [/sarana/i, ["sarana"]],
  [/thampala/i, ["amaranth leaves", "amaranth"]],
  [/banana|anamalu|kolikuttu|sour\s*plantain|seeni|ambul|ambun|cavendish/i, ["banana", "plantain"]],
  [/papaw|papaya/i, ["papaya"]],
  [/pineapple/i, ["pineapple"]],
  [/woodapple|wood\s*apple/i, ["wood apple"]],
  [/passion/i, ["passion fruit"]],
  [/mango/i, ["mango"]],
  [/coconut\s*oil/i, ["coconut oil"]],
  [/king\s*coconut|thambili/i, ["king coconut", "coconut"]],
  [/coconut/i, ["coconut"]],
  [/sweet\s*potato|batala/i, ["sweet potato"]],
  [/potato/i, ["potato"]],
  [/manioc|cassava/i, ["cassava"]],
  [/chaw\s*-?\s*chaw|chow\s*chow/i, ["chayote"]],
  [/cooking\s*melon|kekiri/i, ["melon", "cucumber"]],
  [/athugowa|cauliflower/i, ["cauliflower"]],
  [/lime/i, ["lime"]],
  [/corriander|coriander/i, ["coriander", "coriander seed"]],
  [/cummin|cumin/i, ["cumin", "cumin seed"]],
  [/mathe\s*seed|fenugreek/i, ["fenugreek", "fenugreek seed"]],
  [/maldive\s*fish|umbalakada/i, ["maldive fish"]],
  [/pepper/i, ["black pepper"]],
  [/turmeric/i, ["turmeric"]],
  [/cinnamon/i, ["cinnamon"]],
  [/clove/i, ["clove"]],
  [/cardamom/i, ["cardamom"]],
  [/nutmeg/i, ["nutmeg"]],
  [/mace/i, ["mace"]],
  [/tamarind/i, ["tamarind"]],
  [/fennel/i, ["fennel seed", "fennel"]],
  [/mustard/i, ["mustard seed", "mustard"]],
  [/garlic/i, ["garlic"]],
  [/ginger/i, ["ginger"]],
  [/coffee/i, ["coffee"]],
  [/cocoa/i, ["cocoa"]],
  [/\bsalt\b/i, ["salt"]],
  [/sugar/i, ["white sugar", "sugar"]],
  [/wheat\s*flour/i, ["wheat flour", "all-purpose flour"]],
  [/bread/i, ["white bread", "bread"]],
  [/mysore\s*dhall?|red\s*dhal|lentil/i, ["red lentil", "lentil"]],
  [/cowpea/i, ["cowpea", "black-eyed pea"]],
  [/green\s*gram|mung/i, ["mung bean"]],
  [/kadalai|chickpea|\bgram\b/i, ["chickpea"]],
  [/samba|nadu|kekulu|raw\s*red|raw\s*white|rice/i, ["rice", "white rice"]],
  [/chicken|broiler/i, ["chicken"]],
  [/beef/i, ["beef"]],
  [/mutton/i, ["mutton", "lamb"]],
  [/pork/i, ["pork"]],
  [/egg/i, ["egg"]],
  [/kel[ae]w[ae]lla|yellowfin|tuna/i, ["yellowfin tuna", "tuna"]],
  [/thalapath|sailfish/i, ["sailfish", "swordfish"]],
  [/balaya|skipjack/i, ["skipjack tuna", "tuna"]],
  [/salaya|sardinella/i, ["sardine", "sardinella"]],
  [/hurulla|herring/i, ["herring", "sardine"]],
  [/linna|scad|mackerel/i, ["mackerel", "mackerel fillet"]],
  [/mullet/i, ["mullet"]],
  [/mora|shark/i, ["shark"]],
  [/prawn|shrimp/i, ["prawn", "shrimp"]],
  [/sprat/i, ["sprat", "anchovy"]],
  [/lakspray|anchor|maliban|pelwatta|highland|milk\s*powder|lactogen/i, ["milk powder", "powdered milk"]],
  [/betel/i, ["betel leaf"]],
];

interface PriceObs {
  ingredient_id: string | null;
  mapping_id: string | null;
  market_id: string;
  source_id: string;
  trade_type: "wholesale" | "retail" | "farm_gate";
  period_type: "daily" | "weekly" | "monthly" | "spot";
  price_date: string;
  period_label: string | null;
  raw_item_name: string;
  variety: string | null;
  grade: string | null;
  origin_type: "local" | "imported" | "unknown";
  unit: string;
  price_min: number | null;
  price_max: number | null;
  price_avg: number | null;
  price_median: number | null;
  normalized_price: number | null;
  currency: string;
  change_1d_pct: number | null;
  change_wow_pct: number | null;
  change_yoy_pct: number | null;
  sample_count: number;
  confidence_score: number;
}

async function run() {
  const startedAt = new Date();
  console.log("Loading reference tables (price_sources, markets, ingredients)...");

  const sourcesRows = await sql`SELECT id, name FROM foodrepo.price_sources`;
  const sourceByName = new Map<string, string>(sourcesRows.map((r: any) => [r.name, r.id]));

  const marketsRows = await sql`SELECT id, slug, name FROM foodrepo.markets`;
  const marketBySlug = new Map<string, string>(marketsRows.map((r: any) => [r.slug, r.id]));

  const ingsRows = await sql`SELECT id, name, aliases FROM foodrepo.ingredients`;
  const ingIndex = new Map<string, { id: string; name: string }>();
  for (const ing of ingsRows) {
    const ln = ing.name.toLowerCase().trim();
    ingIndex.set(ln, { id: ing.id, name: ing.name });
    if (ln.endsWith("s")) ingIndex.set(ln.slice(0, -1), { id: ing.id, name: ing.name });
    if (Array.isArray(ing.aliases)) {
      for (const a of ing.aliases) {
        const la = String(a || "").toLowerCase().trim();
        if (la && !ingIndex.has(la)) ingIndex.set(la, { id: ing.id, name: ing.name });
      }
    }
  }

  function resolveIngredient(rawName: string): { id: string; name: string; method: string } | null {
    const exact = rawName.toLowerCase().trim();
    if (ingIndex.has(exact)) return { ...ingIndex.get(exact)!, method: "exact" };
    const cleaned = normKey(rawName);
    if (cleaned && ingIndex.has(cleaned)) return { ...ingIndex.get(cleaned)!, method: "normalized" };
    if (cleaned.endsWith("s") && ingIndex.has(cleaned.slice(0, -1))) {
      return { ...ingIndex.get(cleaned.slice(0, -1))!, method: "singular" };
    }
    for (const [re, cands] of SL_RULES) {
      if (re.test(rawName)) {
        for (const c of cands) {
          if (ingIndex.has(c)) return { ...ingIndex.get(c)!, method: "sl_alias_rule" };
        }
      }
    }
    return null;
  }

  // Upsert mappings cache: key = `${sourceId}|${rawName}` -> mappingId & metadata
  const mappingCache = new Map<string, { mappingId: string; ingredientId: string | null; canonicalUnit: string; multiplier: number; originType: "local" | "imported" | "unknown" }>();
  const pendingMappings = new Map<string, { sourceId: string; rawName: string; rawCategory: string | null; ingredientId: string | null; originType: "local" | "imported" | "unknown"; rawUnit: string; canonicalUnit: string; multiplier: number; method: string }>();

  function registerMapping(sourceId: string, rawName: string, rawCategory: string | null, explicitUnit?: string) {
    const k = `${sourceId}|${rawName}`;
    if (pendingMappings.has(k)) return pendingMappings.get(k)!;
    const hit = resolveIngredient(rawName);
    const u = detectUnit(rawName, explicitUnit);
    const originType = detectOrigin(rawName);
    const rec = {
      sourceId,
      rawName,
      rawCategory,
      ingredientId: hit?.id ?? null,
      originType,
      rawUnit: u.rawUnit,
      canonicalUnit: u.canonicalUnit,
      multiplier: u.multiplier,
      method: hit?.method ?? "unmapped",
    };
    pendingMappings.set(k, rec);
    return rec;
  }

  const allObs: PriceObs[] = [];
  const seenKeys = new Set<string>();

  function pushObs(obs: PriceObs) {
    const k = `${obs.source_id}|${obs.market_id}|${obs.raw_item_name}|${obs.trade_type}|${obs.period_type}|${obs.price_date}`;
    if (seenKeys.has(k)) return;
    seenKeys.add(k);
    allObs.push(obs);
  }

  // ------------------------------------------------------------------
  // 1. DCS Weekly Dashboard (2017 - 2026-09)
  // ------------------------------------------------------------------
  const dcsSourceId = sourceByName.get("DCS Colombo Weekly Retail")!;
  const dcsMarketId = marketBySlug.get("colombo-district-dcs")!;
  {
    const jsCode = fs.readFileSync(path.join(SCRAPED_DIR, "dcs_prices_data.js"), "utf8");
    const ctx: any = {};
    vm.runInNewContext(jsCode, ctx);
    const pip: any[] = ctx.pip || [];
    const prices: any[] = ctx.prices || [];
    const prodByKey = Object.fromEntries(pip.map((p) => [p.product, p]));

    for (const row of prices) {
      const iso = parseDcsWeekToIso(row.Date);
      if (!iso) continue;
      for (const [k, v] of Object.entries(row)) {
        if (k === "Date") continue;
        const num = Number(v);
        if (v === null || v === "" || v === undefined || !Number.isFinite(num) || num <= 0) continue;
        const pMeta = prodByKey[k];
        const rawName = (pMeta?.name || k).replace(/\s+/g, " ").trim();
        const m = registerMapping(dcsSourceId, rawName, pMeta?.category || null);
        pushObs({
          ingredient_id: m.ingredientId,
          mapping_id: null,
          market_id: dcsMarketId,
          source_id: dcsSourceId,
          trade_type: "retail",
          period_type: "weekly",
          price_date: iso,
          period_label: row.Date,
          raw_item_name: rawName,
          variety: null,
          grade: null,
          origin_type: m.originType,
          unit: m.canonicalUnit,
          price_min: null,
          price_max: null,
          price_avg: num,
          price_median: null,
          normalized_price: +(num * m.multiplier).toFixed(2),
          currency: "LKR",
          change_1d_pct: null,
          change_wow_pct: null,
          change_yoy_pct: null,
          sample_count: 10,
          confidence_score: 1.0,
        });
      }
    }
    console.log(`Staged DCS Dashboard rows -> running total: ${allObs.length}`);
  }

  // ------------------------------------------------------------------
  // 2. Dambulla DEC Daily (2025-05-05 - 2026-12-08)
  // ------------------------------------------------------------------
  const decSourceId = sourceByName.get("Dambulla DEC")!;
  const decMarketId = marketBySlug.get("dambulla-dec")!;
  {
    const d = JSON.parse(fs.readFileSync(path.join(SCRAPED_DIR, "dambulla_dec.json"), "utf8"));
    // Detect duplicate names (e.g. Passion IDs 43 & 76)
    const nameCounts: Record<string, number> = {};
    for (const p of Object.values(d.products || {}) as any[]) {
      nameCounts[p.name] = (nameCounts[p.name] || 0) + 1;
    }
    for (const [dt, dayObj] of Object.entries(d.days || {}) as any[]) {
      for (const [pid, range] of Object.entries(dayObj || {}) as any[]) {
        const pMeta = d.products?.[pid];
        let rawName = pMeta?.name || `DEC_${pid}`;
        if (nameCounts[rawName] > 1) rawName = `${rawName} (#${pid})`;
        let lo = Array.isArray(range) ? Number(range[0]) : Number(range);
        let hi = Array.isArray(range) ? Number(range[1] ?? range[0]) : Number(range);
        if (!Number.isFinite(lo) || lo <= 0) continue;
        if (lo > hi) [lo, hi] = [hi, lo];
        const avg = +((lo + hi) / 2).toFixed(2);
        const m = registerMapping(decSourceId, rawName, pMeta?.type || null, "kg");
        pushObs({
          ingredient_id: m.ingredientId,
          mapping_id: null,
          market_id: decMarketId,
          source_id: decSourceId,
          trade_type: "wholesale",
          period_type: "daily",
          price_date: dt,
          period_label: null,
          raw_item_name: rawName,
          variety: null,
          grade: null,
          origin_type: m.originType,
          unit: m.canonicalUnit,
          price_min: lo,
          price_max: hi,
          price_avg: avg,
          price_median: avg,
          normalized_price: +(avg * m.multiplier).toFixed(2),
          currency: "LKR",
          change_1d_pct: null,
          change_wow_pct: null,
          change_yoy_pct: null,
          sample_count: 1,
          confidence_score: 1.0,
        });
      }
    }
    console.log(`Staged Dambulla DEC rows -> running total: ${allObs.length}`);
  }

  // ------------------------------------------------------------------
  // 3. WFP / HDX Sri Lanka Historical (2004-01-15 - 2025-09-15)
  // ------------------------------------------------------------------
  const wfpSourceId = sourceByName.get("WFP HDX Sri Lanka")!;
  {
    const lines = fs.readFileSync(path.join(SCRAPED_DIR, "wfp_food_prices_lka.csv"), "utf8").trim().split(/\r?\n/);
    const hdr = parseCsvLine(lines[0]);
    const iDate = hdr.indexOf("date");
    const iMkt = hdr.indexOf("market");
    const iComm = hdr.indexOf("commodity");
    const iUnit = hdr.indexOf("unit");
    const iPType = hdr.indexOf("pricetype");
    const iPrice = hdr.indexOf("price");
    const iCat = hdr.indexOf("category");

    for (let i = 1; i < lines.length; i++) {
      if (lines[i].startsWith("#")) continue;
      const cols = parseCsvLine(lines[i]);
      if ((cols[iCat] || "").toLowerCase().includes("non-food")) continue;
      const dt = cols[iDate];
      const mktName = (cols[iMkt] || "").trim();
      const rawName = (cols[iComm] || "").trim();
      const unitStr = (cols[iUnit] || "kg").trim();
      const pt = (cols[iPType] || "retail").toLowerCase() === "wholesale" ? "wholesale" : "retail";
      const pr = Number(cols[iPrice]);
      if (!dt || !mktName || !rawName || !Number.isFinite(pr) || pr <= 0) continue;

      const mktId = marketBySlug.get(`wfp-${slugify(mktName)}`);
      if (!mktId) continue;

      const m = registerMapping(wfpSourceId, rawName, cols[iCat] || null, unitStr);
      pushObs({
        ingredient_id: m.ingredientId,
        mapping_id: null,
        market_id: mktId,
        source_id: wfpSourceId,
        trade_type: pt,
        period_type: "monthly",
        price_date: dt,
        period_label: dt.slice(0, 7),
        raw_item_name: rawName,
        variety: null,
        grade: null,
        origin_type: m.originType,
        unit: m.canonicalUnit,
        price_min: null,
        price_max: null,
        price_avg: pr,
        price_median: null,
        normalized_price: +(pr * m.multiplier).toFixed(2),
        currency: "LKR",
        change_1d_pct: null,
        change_wow_pct: null,
        change_yoy_pct: null,
        sample_count: 1,
        confidence_score: 0.95,
      });
    }
    console.log(`Staged WFP HDX rows -> running total: ${allObs.length}`);
  }

  // ------------------------------------------------------------------
  // 4. Live Current Snapshots (CBSL 2026-12-09, DCS W1 Dec 2026, DEA 2026-11-25)
  // ------------------------------------------------------------------
  const cbslSourceId = sourceByName.get("CBSL Daily Price Report")!;
  const deaSourceId = sourceByName.get("DEA Export Spices")!;
  const today = JSON.parse(fs.readFileSync(path.join(SCRAPED_DIR, "today_market_dataset_2026-12-10.json"), "utf8"));

  for (const r of today.cbsl20261209) {
    const m = registerMapping(cbslSourceId, r.item, r.cat, r.unit);
    const pairs: Array<[string, "wholesale" | "retail", number | null | undefined]> = [
      ["pettah", "wholesale", r.w_pettah],
      ["dambulla-dec", "wholesale", r.w_dambulla],
      ["marandagahamula", "wholesale", r.w_marandagahamula],
      ["peliyagoda-fish", "wholesale", r.w_peliyagoda],
      ["negombo-fish", "wholesale", r.w_negombo],
      ["pettah", "retail", r.r_pettah],
      ["dambulla-dec", "retail", r.r_dambulla],
      ["narahenpita-dec", "retail", r.r_narahenpita],
      ["negombo-fish", "retail", r.r_negombo],
    ];
    for (const [slug, trade, pr] of pairs) {
      if (pr == null || !Number.isFinite(pr) || pr <= 0) continue;
      const mktId = marketBySlug.get(slug);
      if (!mktId) continue;
      pushObs({
        ingredient_id: m.ingredientId,
        mapping_id: null,
        market_id: mktId,
        source_id: cbslSourceId,
        trade_type: trade,
        period_type: "daily",
        price_date: "2026-12-09",
        period_label: null,
        raw_item_name: r.item,
        variety: null,
        grade: null,
        origin_type: m.originType,
        unit: m.canonicalUnit,
        price_min: null,
        price_max: null,
        price_avg: pr,
        price_median: null,
        normalized_price: +(pr * m.multiplier).toFixed(2),
        currency: "LKR",
        change_1d_pct: null,
        change_wow_pct: null,
        change_yoy_pct: null,
        sample_count: 1,
        confidence_score: 1.0,
      });
    }
  }

  for (const r of today.dcsW1Dec2026) {
    const m = registerMapping(dcsSourceId, r.item, "DCS_W1_Dec2026", r.unit);
    pushObs({
      ingredient_id: m.ingredientId,
      mapping_id: null,
      market_id: dcsMarketId,
      source_id: dcsSourceId,
      trade_type: "retail",
      period_type: "weekly",
      price_date: "2026-12-01",
      period_label: "W1.Dec.2026",
      raw_item_name: r.item,
      variety: null,
      grade: null,
      origin_type: m.originType,
      unit: m.canonicalUnit,
      price_min: r.min,
      price_max: r.max,
      price_avg: r.avg,
      price_median: null,
      normalized_price: +(r.avg * m.multiplier).toFixed(2),
      currency: "LKR",
      change_1d_pct: null,
      change_wow_pct: r.wow ?? null,
      change_yoy_pct: r.yoy ?? null,
      sample_count: 10,
      confidence_score: 1.0,
    });
  }

  const deaMarketId = marketBySlug.get("sri-lanka-farm-gate")!;
  for (const r of today.deaSpices) {
    const rawName = `${r.id} (${r.grade})`;
    const m = registerMapping(deaSourceId, rawName, "Export Spices", r.unit);
    const wow = r.prev ? +(((r.price - r.prev) / r.prev) * 100).toFixed(2) : null;
    pushObs({
      ingredient_id: m.ingredientId,
      mapping_id: null,
      market_id: deaMarketId,
      source_id: deaSourceId,
      trade_type: "farm_gate",
      period_type: "weekly",
      price_date: "2026-11-25",
      period_label: null,
      raw_item_name: rawName,
      variety: null,
      grade: r.grade,
      origin_type: "local",
      unit: m.canonicalUnit,
      price_min: null,
      price_max: null,
      price_avg: r.price,
      price_median: null,
      normalized_price: +(r.price * m.multiplier).toFixed(2),
      currency: "LKR",
      change_1d_pct: null,
      change_wow_pct: wow,
      change_yoy_pct: null,
      sample_count: 1,
      confidence_score: 1.0,
    });
  }

  console.log(`Total unique observations staged: ${allObs.length}, distinct mappings: ${pendingMappings.size}`);

  // ------------------------------------------------------------------
  // 5. Upsert market_commodity_mappings & attach mapping_id
  // ------------------------------------------------------------------
  for (const [k, m] of pendingMappings.entries()) {
    const [row] = await sql`
      INSERT INTO foodrepo.market_commodity_mappings (
        source_id, raw_name, raw_category, ingredient_id, origin_type,
        raw_unit, canonical_unit, unit_multiplier, confidence, method, updated_at
      ) VALUES (
        ${m.sourceId}, ${m.rawName}, ${m.rawCategory}, ${m.ingredientId},
        ${m.originType}::foodrepo.origin_type, ${m.rawUnit}, ${m.canonicalUnit},
        ${m.multiplier}, ${m.ingredientId ? 0.95 : null}, ${m.method}, NOW()
      )
      ON CONFLICT (source_id, raw_name) DO UPDATE SET
        ingredient_id = COALESCE(EXCLUDED.ingredient_id, foodrepo.market_commodity_mappings.ingredient_id),
        raw_unit = EXCLUDED.raw_unit,
        canonical_unit = EXCLUDED.canonical_unit,
        unit_multiplier = EXCLUDED.unit_multiplier,
        method = EXCLUDED.method,
        updated_at = NOW()
      RETURNING id
    `;
    mappingCache.set(k, {
      mappingId: row.id,
      ingredientId: m.ingredientId,
      canonicalUnit: m.canonicalUnit,
      multiplier: m.multiplier,
      originType: m.originType,
    });
  }

  for (const obs of allObs) {
    const cached = mappingCache.get(`${obs.source_id}|${obs.raw_item_name}`);
    if (cached) obs.mapping_id = cached.mappingId;
  }

  // ------------------------------------------------------------------
  // 6. Batched Upsert into foodrepo.market_prices (500 rows/batch)
  // ------------------------------------------------------------------
  const BATCH = 500;
  let processed = 0;
  for (let i = 0; i < allObs.length; i += BATCH) {
    const slice = allObs.slice(i, i + BATCH);
    await sql`
      INSERT INTO foodrepo.market_prices ${sql(slice)}
      ON CONFLICT (source_id, market_id, raw_item_name, trade_type, period_type, price_date)
      DO UPDATE SET
        ingredient_id = COALESCE(EXCLUDED.ingredient_id, foodrepo.market_prices.ingredient_id),
        mapping_id = COALESCE(EXCLUDED.mapping_id, foodrepo.market_prices.mapping_id),
        price_min = EXCLUDED.price_min,
        price_max = EXCLUDED.price_max,
        price_avg = EXCLUDED.price_avg,
        price_median = EXCLUDED.price_median,
        normalized_price = EXCLUDED.normalized_price,
        change_wow_pct = COALESCE(EXCLUDED.change_wow_pct, foodrepo.market_prices.change_wow_pct),
        change_yoy_pct = COALESCE(EXCLUDED.change_yoy_pct, foodrepo.market_prices.change_yoy_pct),
        updated_at = NOW()
    `;
    processed += slice.length;
    if (processed % 15000 === 0 || processed === allObs.length) {
      console.log(`Upserted ${processed} / ${allObs.length} market_prices rows...`);
    }
  }

  // 7. Update last_fetch & log audit entry
  const touchedSources = [dcsSourceId, decSourceId, wfpSourceId, cbslSourceId, deaSourceId];
  await sql`
    UPDATE foodrepo.price_sources SET last_fetch = NOW(), updated_at = NOW()
    WHERE id = ANY(${touchedSources}::uuid[])
  `;

  await sql`
    INSERT INTO foodrepo.audit_logs (type, tag, status, initiated_by, start_time, end_time, message, metadata)
    VALUES (
      'market_backfill',
      'market_prices_initial_backfill',
      'completed'::foodrepo.audit_status,
      'antigravity',
      ${startedAt},
      NOW(),
      ${`Backfilled ${allObs.length} historical & live Sri Lankan market price observations across 5 sources.`},
      ${sql.json({ totalRows: allObs.length, distinctMappings: pendingMappings.size })}
    )
  `;

  console.log("Backfill complete!");
  await sql.end();
}

run().catch((err) => {
  console.error("Backfill failed:", err);
  process.exit(1);
});
