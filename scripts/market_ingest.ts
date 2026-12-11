const postgres = require("postgres");
import * as dotenv from "dotenv";
import * as path from "path";
import * as vm from "vm";
import {
  getRecentDcsWeekCodes,
  parseDcsWeeklyPdf,
} from "../src/common/utils/dcs-pdf-parser";
import {
  getRecentCbslReportCandidates,
  parseCbslDailyPdf,
} from "../src/common/utils/cbsl-pdf-parser";
import {
  fetchLatestHartiWeeklyBulletins,
  parseHartiWeeklyPdf,
} from "../src/common/utils/harti-weekly-pdf-parser";

dotenv.config({ path: path.resolve(__dirname, "../.env") });

// Some Sri Lankan gov portals (DCS) occasionally serve incomplete TLS chains
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set in environment.");
  process.exit(1);
}

const IS_DRY_RUN = process.argv.includes("--dry-run");
const UA = "Mozilla/5.0 (compatible; FoodRepoMarketIngest/1.0; +https://food.seyone.dev)";
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const sql = postgres(connectionString, { ssl: "require", max: 3 });

const HARTI_MARKET_SLUGS: Record<string, string> = {
  Peliyagoda: "peliyagoda-manning",
  Kandy: "kandy-market",
  Dambulla: "dambulla-dec",
  Meegoda: "meegoda-dec",
  Norochchole: "norochchole-market",
  Thambuththegama: "thambuththegama-dec",
  Keppetipola: "keppetipola-dec",
  Nuwaraeliya: "nuwara-eliya-dec",
  Bandarawela: "bandarawela-market",
  Veyangoda: "veyangoda-dec",
};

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
  if (/\b(each|nut|unit|egg|fruit|fruits)\b/.test(src)) return { rawUnit: explicitUnit || "each", canonicalUnit: "each", multiplier: 1 };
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
  [/orange/i, ["orange"]],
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

async function fetchWithTimeout(
  url: string,
  timeoutMs = 25_000,
  userAgent = UA,
): Promise<Response> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: c.signal,
      headers: { "User-Agent": userAgent },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res;
  } finally {
    clearTimeout(t);
  }
}

async function run() {
  const startedAt = new Date();
  console.log(`[MarketIngest] Starting live Sri Lankan market ingest (dryRun=${IS_DRY_RUN})...`);

  const sourcesRows = await sql`SELECT id, name FROM foodrepo.price_sources`;
  const sourceByName = new Map<string, string>(sourcesRows.map((r: any) => [r.name, r.id]));

  const marketsRows = await sql`SELECT id, slug FROM foodrepo.markets`;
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

  function resolveIngredient(rawName: string): { id: string; method: string } | null {
    const exact = rawName.toLowerCase().trim();
    if (ingIndex.has(exact)) return { id: ingIndex.get(exact)!.id, method: "exact" };
    const cleaned = normKey(rawName);
    if (cleaned && ingIndex.has(cleaned)) return { id: ingIndex.get(cleaned)!.id, method: "normalized" };
    if (cleaned.endsWith("s") && ingIndex.has(cleaned.slice(0, -1))) {
      return { id: ingIndex.get(cleaned.slice(0, -1))!.id, method: "singular" };
    }
    for (const [re, cands] of SL_RULES) {
      if (re.test(rawName)) {
        for (const c of cands) {
          if (ingIndex.has(c)) return { id: ingIndex.get(c)!.id, method: "sl_alias_rule" };
        }
      }
    }
    return null;
  }

  const existingMappingsRows = await sql`
    SELECT source_id, raw_name, ingredient_id, method
    FROM foodrepo.market_commodity_mappings
    WHERE ingredient_id IS NOT NULL
  `;
  const existingMappings = new Map<string, { ingredientId: string; method: string }>(
    existingMappingsRows.map((r: any) => [
      `${r.source_id}|${r.raw_name}`,
      { ingredientId: r.ingredient_id, method: r.method || "curated" },
    ]),
  );

  const pendingMappings = new Map<string, any>();
  const allObs: any[] = [];
  const seenKeys = new Set<string>();
  const sourceStats: Record<string, { rows: number; latestDate?: string; error?: string }> = {};
  const touchedSources: string[] = [];

  function registerMapping(sourceId: string, rawName: string, rawCategory: string | null, explicitUnit?: string) {
    const k = `${sourceId}|${rawName}`;
    if (pendingMappings.has(k)) return pendingMappings.get(k);
    const existing = existingMappings.get(k);
    const hit = existing
      ? { id: existing.ingredientId, method: existing.method }
      : resolveIngredient(rawName);
    const u = detectUnit(rawName, explicitUnit);
    const rec = {
      sourceId,
      rawName,
      rawCategory,
      ingredientId: hit?.id ?? null,
      originType: detectOrigin(rawName),
      rawUnit: u.rawUnit,
      canonicalUnit: u.canonicalUnit,
      multiplier: u.multiplier,
      method: hit?.method ?? "unmapped",
    };
    pendingMappings.set(k, rec);
    return rec;
  }

  function pushObs(obs: any) {
    const k = `${obs.source_id}|${obs.market_id}|${obs.raw_item_name}|${obs.trade_type}|${obs.period_type}|${obs.price_date}`;
    if (seenKeys.has(k)) return;
    seenKeys.add(k);
    allObs.push(obs);
  }

  // ------------------------------------------------------------------
  // 1. HARTI Daily Wholesale (10 DECs × 44 commodities)
  // ------------------------------------------------------------------
  try {
    const srcId = sourceByName.get("HARTI Daily Wholesale")!;
    const res = await fetchWithTimeout(
      "https://raw.githubusercontent.com/wmrkumara/lanka-price-monitor/main/harti_data.json",
    );
    const data: any = await res.json();
    const defaultDate = data.dates?.[data.dates.length - 1];
    const marketDates: Record<string, string> = data.marketDates || {};
    let count = 0;

    for (const comm of data.commodities || []) {
      const m = registerMapping(srcId, comm.name, comm.category || null, comm.unit);
      for (const [mName, val] of Object.entries(comm.markets || {}) as any[]) {
        if (!val || typeof val !== "object") continue;
        const slug = HARTI_MARKET_SLUGS[mName];
        const mktId = slug ? marketBySlug.get(slug) : undefined;
        if (!mktId) continue;
        let lo = Number(val.min);
        let hi = Number(val.max ?? val.min);
        if (!Number.isFinite(lo) || lo <= 0) continue;
        if (lo > hi) [lo, hi] = [hi, lo];
        const mid = Number.isFinite(Number(val.mid)) ? Number(val.mid) : +((lo + hi) / 2).toFixed(2);
        const dt = marketDates[mName] || defaultDate;
        if (!dt) continue;

        pushObs({
          ingredient_id: m.ingredientId,
          mapping_id: null,
          market_id: mktId,
          source_id: srcId,
          trade_type: "wholesale",
          period_type: "daily",
          price_date: dt,
          period_label: null,
          raw_item_name: comm.name,
          variety: null,
          grade: null,
          origin_type: m.originType,
          unit: m.canonicalUnit,
          price_min: lo,
          price_max: hi,
          price_avg: mid,
          price_median: mid,
          normalized_price: +(mid * m.multiplier).toFixed(2),
          currency: "LKR",
          change_1d_pct: null,
          change_wow_pct: null,
          change_yoy_pct: null,
          sample_count: 1,
          confidence_score: 1.0,
        });
        count++;
      }
    }
    sourceStats.harti = { rows: count, latestDate: defaultDate };
    touchedSources.push(srcId);
    console.log(`[HARTI] Staged ${count} daily wholesale rows (latest: ${defaultDate})`);
  } catch (err: any) {
    sourceStats.harti = { rows: 0, error: err.message };
    console.error("[HARTI] Failed:", err.message);
  }

  // ------------------------------------------------------------------
  // 2. Dambulla DEC Daily (latest 7 days × 96 items)
  // ------------------------------------------------------------------
  try {
    const srcId = sourceByName.get("Dambulla DEC")!;
    const mktId = marketBySlug.get("dambulla-dec")!;
    const res = await fetchWithTimeout(
      "https://raw.githubusercontent.com/wmrkumara/lanka-price-monitor/main/dambulla_dec.json",
    );
    const d: any = await res.json();
    const nameCounts: Record<string, number> = {};
    for (const p of Object.values(d.products || {}) as any[]) {
      nameCounts[p.name] = (nameCounts[p.name] || 0) + 1;
    }
    const recentDays = Object.keys(d.days || {}).sort().slice(-7);
    let count = 0;

    for (const dt of recentDays) {
      for (const [pid, range] of Object.entries(d.days[dt] || {}) as any[]) {
        const pMeta = d.products?.[pid];
        let rawName = pMeta?.name || `DEC_${pid}`;
        if (nameCounts[rawName] > 1) rawName = `${rawName} (#${pid})`;
        let lo = Array.isArray(range) ? Number(range[0]) : Number(range);
        let hi = Array.isArray(range) ? Number(range[1] ?? range[0]) : Number(range);
        if (!Number.isFinite(lo) || lo <= 0) continue;
        if (lo > hi) [lo, hi] = [hi, lo];
        const avg = +((lo + hi) / 2).toFixed(2);
        const m = registerMapping(srcId, rawName, pMeta?.type || null, "kg");

        pushObs({
          ingredient_id: m.ingredientId,
          mapping_id: null,
          market_id: mktId,
          source_id: srcId,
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
        count++;
      }
    }
    sourceStats.dambulla_dec = { rows: count, latestDate: d.latest_date };
    touchedSources.push(srcId);
    console.log(`[Dambulla DEC] Staged ${count} rows across last 7 days (latest: ${d.latest_date})`);
  } catch (err: any) {
    sourceStats.dambulla_dec = { rows: 0, error: err.message };
    console.error("[Dambulla DEC] Failed:", err.message);
  }

  // ------------------------------------------------------------------
  // 3. DCS Colombo Weekly Retail (latest 6 weeks from Prices_Data.php)
  // ------------------------------------------------------------------
  try {
    const srcId = sourceByName.get("DCS Colombo Weekly Retail")!;
    const mktId = marketBySlug.get("colombo-district-dcs")!;
    const res = await fetchWithTimeout(
      "https://www.statistics.gov.lk/DashBoard/Prices/Prices_Data.php",
      30_000,
    );
    const jsCode = await res.text();
    const ctx: any = {};
    vm.runInNewContext(jsCode, ctx);
    const pip: any[] = ctx.pip || [];
    const prices: any[] = (ctx.prices || []).slice(-6);
    const prodByKey = Object.fromEntries(pip.map((p) => [p.product, p]));
    let count = 0;
    let latestDate = "";

    for (const row of prices) {
      const iso = parseDcsWeekToIso(row.Date);
      if (!iso) continue;
      if (iso > latestDate) latestDate = iso;
      for (const [k, v] of Object.entries(row)) {
        if (k === "Date") continue;
        const num = Number(v);
        if (v === null || v === "" || v === undefined || !Number.isFinite(num) || num <= 0) continue;
        const pMeta = prodByKey[k];
        const rawName = (pMeta?.name || k).replace(/\s+/g, " ").trim();
        const m = registerMapping(srcId, rawName, pMeta?.category || null);

        pushObs({
          ingredient_id: m.ingredientId,
          mapping_id: null,
          market_id: mktId,
          source_id: srcId,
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
        count++;
      }
    }
    sourceStats.dcs = { rows: count, latestDate };
    touchedSources.push(srcId);
    console.log(`[DCS] Staged ${count} weekly rows (latest: ${latestDate})`);
  } catch (err: any) {
    sourceStats.dcs = { rows: 0, error: err.message };
    console.error("[DCS] Failed:", err.message);
  }

  // ------------------------------------------------------------------
  // 3b. DCS Weekly Retail PDFs (Rolling last 3 months — bridges Prices_Data.php lag!)
  // ------------------------------------------------------------------
  try {
    const srcId = sourceByName.get("DCS Colombo Weekly Retail")!;
    const mktId = marketBySlug.get("colombo-district-dcs")!;
    const weekCodes = getRecentDcsWeekCodes(3);
    let pdfWeeksFound = 0;
    let count = 0;
    let latestDate = "";

    for (const wk of weekCodes) {
      try {
        const res = await fetchWithTimeout(wk.url, 20_000);
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (!ct.includes("application/pdf")) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 10_000) continue;

        const parsedRows = await parseDcsWeeklyPdf(buf);
        if (parsedRows.length === 0) continue;
        pdfWeeksFound++;
        if (wk.isoDate > latestDate) latestDate = wk.isoDate;

        for (const r of parsedRows) {
          const m = registerMapping(srcId, r.rawName, "DCS_Weekly_PDF", r.unit);
          pushObs({
            ingredient_id: m.ingredientId,
            mapping_id: null,
            market_id: mktId,
            source_id: srcId,
            trade_type: "retail",
            period_type: "weekly",
            price_date: wk.isoDate,
            period_label: wk.periodLabel,
            raw_item_name: r.rawName,
            variety: null,
            grade: null,
            origin_type: m.originType,
            unit: m.canonicalUnit,
            price_min: +(r.priceMin * m.multiplier).toFixed(2),
            price_max: +(r.priceMax * m.multiplier).toFixed(2),
            price_avg: r.priceAvg,
            price_median: null,
            normalized_price: +(r.priceAvg * m.multiplier).toFixed(2),
            currency: "LKR",
            change_1d_pct: null,
            change_wow_pct: r.changeWowPct,
            change_yoy_pct: r.changeYoyPct,
            sample_count: 10,
            confidence_score: 1.0,
          });
          count++;
        }
      } catch {
        // Individual future/missing week PDF not published yet — skip cleanly
      }
    }
    sourceStats.dcs_weekly_pdfs = { rows: count, latestDate: latestDate || undefined };
    if (count > 0 && !touchedSources.includes(srcId)) touchedSources.push(srcId);
    console.log(`[DCS Weekly PDFs] Parsed ${pdfWeeksFound} weekly PDFs -> staged ${count} rows (latest: ${latestDate})`);
  } catch (err: any) {
    sourceStats.dcs_weekly_pdfs = { rows: 0, error: err.message };
    console.error("[DCS Weekly PDFs] Failed:", err.message);
  }

  // ------------------------------------------------------------------
  // 4. DEA Export Spices (National Farm-Gate)
  // ------------------------------------------------------------------
  try {
    const srcId = sourceByName.get("DEA Export Spices")!;
    const mktId = marketBySlug.get("sri-lanka-farm-gate")!;
    const res = await fetchWithTimeout("https://topgoviya.lk/dea_ticker_data.json");
    const dea: any = await res.json();
    let count = 0;

    for (const r of dea.items || []) {
      const rawName = `${r.id} (${r.grade})`;
      const m = registerMapping(srcId, rawName, "Export Spices", r.unit);
      const wow = r.prev ? +(((r.price - r.prev) / r.prev) * 100).toFixed(2) : null;
      pushObs({
        ingredient_id: m.ingredientId,
        mapping_id: null,
        market_id: mktId,
        source_id: srcId,
        trade_type: "farm_gate",
        period_type: "weekly",
        price_date: dea.date,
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
      count++;
    }
    sourceStats.dea = { rows: count, latestDate: dea.date };
    touchedSources.push(srcId);
    console.log(`[DEA] Staged ${count} spice rows (date: ${dea.date})`);
  } catch (err: any) {
    sourceStats.dea = { rows: 0, error: err.message };
    console.error("[DEA] Failed:", err.message);
  }

  // ------------------------------------------------------------------
  // 5. CBSL Daily Price Report PDF (Pettah, Dambulla, Narahenpita,
  //    Marandagahamula, Peliyagoda Fish, Negombo Fish)
  // ------------------------------------------------------------------
  try {
    const srcId = sourceByName.get("CBSL Daily Price Report")!;
    const candidates = getRecentCbslReportCandidates(7);
    let pdfsParsed = 0;
    let count = 0;
    let latestDate = "";

    for (const cand of candidates) {
      if (pdfsParsed >= 3) break;
      try {
        const res = await fetchWithTimeout(cand.url, 25_000, BROWSER_UA);
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (!ct.includes("application/pdf")) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 10_000) continue;

        const parsed = await parseCbslDailyPdf(buf);
        if (parsed.observations.length === 0) continue;

        const priceDate = parsed.reportDate || cand.isoDate;
        pdfsParsed++;
        if (priceDate > latestDate) latestDate = priceDate;

        for (const obs of parsed.observations) {
          const mktId = marketBySlug.get(obs.marketSlug);
          if (!mktId) continue;
          const m = registerMapping(srcId, obs.item, obs.category, obs.unit);
          pushObs({
            ingredient_id: m.ingredientId,
            mapping_id: null,
            market_id: mktId,
            source_id: srcId,
            trade_type: obs.tradeType,
            period_type: "daily",
            price_date: priceDate,
            period_label: null,
            raw_item_name: obs.item,
            variety: null,
            grade: null,
            origin_type: m.originType,
            unit: m.canonicalUnit,
            price_min: null,
            price_max: null,
            price_avg: obs.priceToday,
            price_median: null,
            normalized_price: +(obs.priceToday * m.multiplier).toFixed(2),
            currency: "LKR",
            change_1d_pct: obs.change1dPct,
            change_wow_pct: null,
            change_yoy_pct: null,
            sample_count: 1,
            confidence_score: 1.0,
          });
          count++;
        }
      } catch {
        // Weekend / holiday / not yet published today — skip cleanly
      }
    }

    if (count === 0) {
      throw new Error("No CBSL Daily Price Report PDFs found in the last 7 days");
    }
    sourceStats.cbsl_daily = { rows: count, latestDate };
    touchedSources.push(srcId);
    console.log(
      `[CBSL Daily] Parsed ${pdfsParsed} PDFs -> staged ${count} rows (latest: ${latestDate})`,
    );
  } catch (err: any) {
    sourceStats.cbsl_daily = { rows: 0, error: err.message };
    console.error("[CBSL Daily] Failed:", err.message);
  }

  // -------------------------------------------------------------------------
  // 6. HARTI Weekly Food Commodities Bulletin (25-District Regional Retail)
  // -------------------------------------------------------------------------
  sourceStats["HARTI Weekly Bulletin"] = { rows: 0 };
  try {
    let hartiWeeklySourceId = sourceByName.get("HARTI Weekly Bulletin");
    if (!hartiWeeklySourceId && !IS_DRY_RUN) {
      const [created] = await sql`
        INSERT INTO foodrepo.price_sources (name, country, base_url, type, channel, notes)
        VALUES (
          'HARTI Weekly Bulletin',
          'LK',
          'https://www.harti.gov.lk/weekly-price.php',
          'pdf_report'::foodrepo.source_type,
          'official_market'::foodrepo.price_channel,
          'HARTI Weekly Food Commodities Bulletin covering regional retail prices across Sri Lanka districts.'
        )
        ON CONFLICT (name) DO UPDATE SET updated_at = NOW()
        RETURNING id
      `;
      hartiWeeklySourceId = created.id;
      if (hartiWeeklySourceId) {
        sourceByName.set("HARTI Weekly Bulletin", hartiWeeklySourceId);
      }
    }

    if (hartiWeeklySourceId) {
      const bulletins = await fetchLatestHartiWeeklyBulletins(1);
      if (bulletins.length > 0) {
        const latest = bulletins[0];
        const pdfRes = await fetch(latest.pdfUrl, {
          headers: { "User-Agent": BROWSER_UA },
        });
        if (!pdfRes.ok) {
          throw new Error(`HTTP ${pdfRes.status} fetching ${latest.pdfUrl}`);
        }
        const buf = Buffer.from(await pdfRes.arrayBuffer());
        const parsed = await parseHartiWeeklyPdf(buf, latest.endDate);
        const priceDate = parsed.priceDate || latest.endDate;

        // Ensure all regional markets exist in foodrepo.markets
        const uniqueMarkets = new Map<
          string,
          { slug: string; name: string; district: string; province: string }
        >();
        for (const r of parsed.rows) {
          if (!uniqueMarkets.has(r.marketSlug)) {
            uniqueMarkets.set(r.marketSlug, {
              slug: r.marketSlug,
              name: r.marketName,
              district: r.district,
              province: r.province,
            });
          }
        }

        for (const m of uniqueMarkets.values()) {
          if (!marketBySlug.has(m.slug) && !IS_DRY_RUN) {
            const [inserted] = await sql`
              INSERT INTO foodrepo.markets (slug, name, market_type, district, province, is_active)
              VALUES (${m.slug}, ${m.name}, 'municipal_market'::foodrepo.market_type, ${m.district}, ${m.province}, true)
              ON CONFLICT (slug) DO UPDATE SET
                district = COALESCE(foodrepo.markets.district, EXCLUDED.district),
                province = COALESCE(foodrepo.markets.province, EXCLUDED.province),
                updated_at = NOW()
              RETURNING id
            `;
            marketBySlug.set(m.slug, inserted.id);
          }
        }

        let count = 0;
        for (const r of parsed.rows) {
          const marketId = marketBySlug.get(r.marketSlug);
          if (!marketId) continue;

          const ingHit =
            ingIndex.get(r.canonicalIngredient.toLowerCase()) ||
            resolveIngredient(r.canonicalIngredient) ||
            resolveIngredient(r.commodityRaw);
          const mRec = registerMapping(
            hartiWeeklySourceId,
            r.commodityRaw,
            r.tableCode,
            r.unit,
          );
          if (!mRec.ingredientId && ingHit?.id) {
            mRec.ingredientId = ingHit.id;
            mRec.method = "harti_weekly_exact";
          }

          pushObs({
            ingredient_id: mRec.ingredientId,
            mapping_id: null,
            market_id: marketId,
            source_id: hartiWeeklySourceId,
            trade_type: "retail",
            period_type: "weekly",
            price_date: priceDate,
            period_label: latest.weekLabel,
            raw_item_name: r.commodityRaw,
            variety: r.variety,
            grade: null,
            origin_type: detectOrigin(r.commodityRaw),
            unit: r.unit,
            price_min: r.priceMin,
            price_max: r.priceMax,
            price_avg: r.priceAvg,
            price_median: r.priceAvg,
            normalized_price: r.priceAvg,
            currency: "LKR",
            change_1d_pct: null,
            change_wow_pct: null,
            change_yoy_pct: null,
            sample_count: 1,
            confidence_score: 1.0,
          });
          count++;
        }

        sourceStats["HARTI Weekly Bulletin"] = {
          rows: count,
          latestDate: priceDate,
        };
        touchedSources.push(hartiWeeklySourceId);
        console.log(
          `[HARTI Weekly] Parsed ${count} retail observations for ${latest.weekLabel} (${priceDate}).`,
        );
      }
    }
  } catch (err: any) {
    sourceStats["HARTI Weekly Bulletin"].error = err.message;
    console.error("[HARTI Weekly] Failed:", err.message);
  }

  const failedCount = Object.values(sourceStats).filter((s) => s.error).length;
  const totalSources = Object.keys(sourceStats).length;
  const auditStatus =
    failedCount === 0
      ? "completed"
      : failedCount < totalSources
        ? "partial_success"
        : "failed";

  if (IS_DRY_RUN) {
    console.log("[MarketIngest] DRY RUN summary:", JSON.stringify({ auditStatus, totalRows: allObs.length, sourceStats }, null, 2));
    await sql.end();
    return;
  }

  // Upsert mappings
  const mappingIds = new Map<string, string>();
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
    mappingIds.set(k, row.id);
  }

  for (const obs of allObs) {
    obs.mapping_id = mappingIds.get(`${obs.source_id}|${obs.raw_item_name}`) ?? null;
  }

  // Batched upsert into market_prices
  const BATCH = 500;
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
        change_1d_pct = COALESCE(EXCLUDED.change_1d_pct, foodrepo.market_prices.change_1d_pct),
        change_wow_pct = COALESCE(EXCLUDED.change_wow_pct, foodrepo.market_prices.change_wow_pct),
        updated_at = NOW()
    `;
  }

  if (touchedSources.length > 0) {
    await sql`
      UPDATE foodrepo.price_sources SET last_fetch = NOW(), updated_at = NOW()
      WHERE id = ANY(${touchedSources}::uuid[])
    `;
  }

  await sql`
    INSERT INTO foodrepo.audit_logs (type, tag, status, initiated_by, start_time, end_time, message, metadata)
    VALUES (
      'market_ingest',
      'daily_market_ingest',
      ${auditStatus}::foodrepo.audit_status,
      ${process.env.GITHUB_ACTIONS ? "github_actions" : "manual"},
      ${startedAt},
      NOW(),
      ${`Ingested ${allObs.length} live Sri Lankan market observations (${totalSources - failedCount}/${totalSources} sources succeeded).`},
      ${sql.json({ totalRows: allObs.length, sourceStats })}
    )
  `;

  console.log(`[MarketIngest] Done! Status=${auditStatus}, upserted=${allObs.length} rows.`);
  await sql.end();

  if (auditStatus === "failed") {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error("[MarketIngest] Fatal error:", err);
  process.exit(1);
});
