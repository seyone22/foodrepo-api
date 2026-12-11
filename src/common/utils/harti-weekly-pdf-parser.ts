const pdfParse = require("pdf-parse");

export interface HartiBulletinMeta {
  startDate: string;
  endDate: string;
  pdfUrl: string;
  weekLabel: string;
}

export interface HartiWeeklyRow {
  priceDate: string;
  locationRaw: string;
  district: string;
  province: string;
  marketSlug: string;
  marketName: string;
  tableCode: string;
  commodityRaw: string;
  canonicalIngredient: string;
  variety: string | null;
  unit: string;
  priceMin: number;
  priceMax: number;
  priceAvg: number;
}

interface TextItem {
  str: string;
  x: number;
  y: number;
}

interface TextRow {
  y: number;
  items: TextItem[];
}

interface ColumnDef {
  x: number;
  commodityRaw: string;
  canonicalIngredient: string;
  variety: string | null;
  unit: string;
  minPlausible: number;
  maxPlausible: number;
}

const LOCATION_TO_DISTRICT: Record<
  string,
  { district: string; province: string; name: string; slug: string }
> = {
  colombo: { district: "Colombo", province: "Western", name: "Colombo Regional Market (HARTI)", slug: "harti-colombo" },
  meegoda: { district: "Colombo", province: "Western", name: "Meegoda Economic Centre", slug: "meegoda-dec" },
  "meegoda (dec)": { district: "Colombo", province: "Western", name: "Meegoda Economic Centre", slug: "meegoda-dec" },
  gampaha: { district: "Gampaha", province: "Western", name: "Gampaha Regional Market (HARTI)", slug: "harti-gampaha" },
  veyangoda: { district: "Gampaha", province: "Western", name: "Veyangoda Economic Centre", slug: "veyangoda-dec" },
  kaluthara: { district: "Kalutara", province: "Western", name: "Kalutara Regional Market (HARTI)", slug: "harti-kalutara" },
  kalutara: { district: "Kalutara", province: "Western", name: "Kalutara Regional Market (HARTI)", slug: "harti-kalutara" },
  kandy: { district: "Kandy", province: "Central", name: "Kandy Central Market", slug: "kandy-market" },
  matale: { district: "Matale", province: "Central", name: "Matale Regional Market (HARTI)", slug: "harti-matale" },
  dambulla: { district: "Matale", province: "Central", name: "Dambulla Dedicated Economic Centre", slug: "dambulla-dec" },
  "dambulla (dec)": { district: "Matale", province: "Central", name: "Dambulla Dedicated Economic Centre", slug: "dambulla-dec" },
  nuwaraeliya: { district: "Nuwara Eliya", province: "Central", name: "Nuwara Eliya Economic Centre", slug: "nuwara-eliya-dec" },
  "nuwara eliya": { district: "Nuwara Eliya", province: "Central", name: "Nuwara Eliya Economic Centre", slug: "nuwara-eliya-dec" },
  hanguranketha: { district: "Nuwara Eliya", province: "Central", name: "Hanguranketha Regional Market (HARTI)", slug: "harti-hanguranketha" },
  galle: { district: "Galle", province: "Southern", name: "Galle Regional Market (HARTI)", slug: "harti-galle" },
  matara: { district: "Matara", province: "Southern", name: "Matara Regional Market (HARTI)", slug: "harti-matara" },
  hambantota: { district: "Hambantota", province: "Southern", name: "Hambantota Regional Market (HARTI)", slug: "harti-hambantota" },
  hambanthota: { district: "Hambantota", province: "Southern", name: "Hambantota Regional Market (HARTI)", slug: "harti-hambantota" },
  tissamaharama: { district: "Hambantota", province: "Southern", name: "Tissamaharama Regional Market (HARTI)", slug: "harti-tissamaharama" },
  jaffna: { district: "Jaffna", province: "Northern", name: "Jaffna Regional Market (HARTI)", slug: "harti-jaffna" },
  killinochchi: { district: "Kilinochchi", province: "Northern", name: "Kilinochchi Regional Market (HARTI)", slug: "harti-kilinochchi" },
  kilinochchi: { district: "Kilinochchi", province: "Northern", name: "Kilinochchi Regional Market (HARTI)", slug: "harti-kilinochchi" },
  mannar: { district: "Mannar", province: "Northern", name: "Mannar Regional Market (HARTI)", slug: "harti-mannar" },
  vavuniya: { district: "Vavuniya", province: "Northern", name: "Vavuniya Regional Market (HARTI)", slug: "harti-vavuniya" },
  mullaittivu: { district: "Mullaitivu", province: "Northern", name: "Mullaitivu Regional Market (HARTI)", slug: "harti-mullaitivu" },
  mullaitivu: { district: "Mullaitivu", province: "Northern", name: "Mullaitivu Regional Market (HARTI)", slug: "harti-mullaitivu" },
  batticaloa: { district: "Batticaloa", province: "Eastern", name: "Batticaloa Regional Market (HARTI)", slug: "harti-batticaloa" },
  ampara: { district: "Ampara", province: "Eastern", name: "Ampara Regional Market (HARTI)", slug: "harti-ampara" },
  dehiattakandiya: { district: "Ampara", province: "Eastern", name: "Dehiattakandiya Regional Market (HARTI)", slug: "harti-dehiattakandiya" },
  trincomalee: { district: "Trincomalee", province: "Eastern", name: "Trincomalee Regional Market (HARTI)", slug: "harti-trincomalee" },
  kurunegala: { district: "Kurunegala", province: "North Western", name: "Kurunegala Regional Market (HARTI)", slug: "harti-kurunegala" },
  nikaweratiya: { district: "Kurunegala", province: "North Western", name: "Nikaweratiya Regional Market (HARTI)", slug: "harti-nikaweratiya" },
  puttalam: { district: "Puttalam", province: "North Western", name: "Puttalam Regional Market (HARTI)", slug: "harti-puttalam" },
  anuradhapura: { district: "Anuradhapura", province: "North Central", name: "Anuradhapura Regional Market (HARTI)", slug: "harti-anuradhapura" },
  thambuththegama: { district: "Anuradhapura", province: "North Central", name: "Thambuththegama Economic Centre", slug: "thambuththegama-dec" },
  galenbindunuwewa: { district: "Anuradhapura", province: "North Central", name: "Galenbindunuwewa Regional Market (HARTI)", slug: "harti-galenbindunuwewa" },
  polonnaruwa: { district: "Polonnaruwa", province: "North Central", name: "Polonnaruwa Regional Market (HARTI)", slug: "harti-polonnaruwa" },
  badulla: { district: "Badulla", province: "Uva", name: "Badulla Regional Market (HARTI)", slug: "harti-badulla" },
  bandarawela: { district: "Badulla", province: "Uva", name: "Bandarawela Wholesale Market", slug: "bandarawela-market" },
  keppetipola: { district: "Badulla", province: "Uva", name: "Keppetipola Economic Centre", slug: "keppetipola-dec" },
  moneragala: { district: "Monaragala", province: "Uva", name: "Monaragala Regional Market (HARTI)", slug: "harti-monaragala" },
  monaragala: { district: "Monaragala", province: "Uva", name: "Monaragala Regional Market (HARTI)", slug: "harti-monaragala" },
  rathnapura: { district: "Ratnapura", province: "Sabaragamuwa", name: "Ratnapura Regional Market (HARTI)", slug: "harti-ratnapura" },
  ratnapura: { district: "Ratnapura", province: "Sabaragamuwa", name: "Ratnapura Regional Market (HARTI)", slug: "harti-ratnapura" },
  embilipitiya: { district: "Ratnapura", province: "Sabaragamuwa", name: "Embilipitiya Regional Market (HARTI)", slug: "harti-embilipitiya" },
  kegalle: { district: "Kegalle", province: "Sabaragamuwa", name: "Kegalle Regional Market (HARTI)", slug: "harti-kegalle" },
};

const MONTHS: Record<string, string> = {
  jan: "01", january: "01",
  feb: "02", february: "02",
  mar: "03", march: "03",
  apr: "04", april: "04",
  may: "05",
  jun: "06", june: "06",
  jul: "07", july: "07",
  aug: "08", august: "08",
  sep: "09", sept: "09", september: "09",
  oct: "10", october: "10",
  nov: "11", november: "11",
  dec: "12", december: "12",
};

export async function fetchLatestHartiWeeklyBulletins(
  limit = 1,
): Promise<HartiBulletinMeta[]> {
  const res = await fetch("https://www.harti.gov.lk/weekly-price.php", {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (compatible; FoodRepoMarketIngest/1.0; +https://food.seyone.dev)",
    },
  });
  if (!res.ok) {
    throw new Error(`HARTI weekly-price.php returned HTTP ${res.status}`);
  }
  const html = await res.text();
  const results: HartiBulletinMeta[] = [];

  // Match each table row containing start date, end date, and English PDF link
  const rowRegex =
    /<tr[^>]*>[\s\S]*?(\d{4}-\d{2}-\d{2})[\s\S]*?(\d{4}-\d{2}-\d{2})[\s\S]*?href=["']([^"']*\/eng\/[^"']*\.pdf)["'][\s\S]*?<\/tr>/gi;

  let m: RegExpExecArray | null;
  while ((m = rowRegex.exec(html)) !== null) {
    const startDate = m[1];
    const endDate = m[2];
    const relPath = m[3].replace(/^\/+/, "");
    const encodedPath = relPath
      .split("/")
      .map((seg) => encodeURIComponent(decodeURIComponent(seg)))
      .join("/");
    const weekMatch = relPath.match(/week\s*[-]?\s*(\d+)/i);
    results.push({
      startDate,
      endDate,
      pdfUrl: `https://www.harti.gov.lk/${encodedPath}`,
      weekLabel: weekMatch ? `Week ${weekMatch[1]}` : endDate,
    });
    if (results.length >= limit) break;
  }

  return results;
}

async function extractPagesWithCoords(buf: Buffer): Promise<TextItem[][]> {
  const pages: TextItem[][] = [];
  await pdfParse(buf, {
    pagerender: async (pageData: any) => {
      const tc = await pageData.getTextContent({ normalizeWhitespace: true });
      const items: TextItem[] = (tc.items || [])
        .filter((it: any) => it.str && String(it.str).trim())
        .map((it: any) => ({
          str: String(it.str).trim(),
          x: Math.round(it.transform[4]),
          y: Math.round(it.transform[5]),
        }));
      pages.push(items);
      return "";
    },
  });
  return pages;
}

function groupRows(items: TextItem[], yTol = 4): TextRow[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: TextRow[] = [];
  for (const it of sorted) {
    let row = rows.find((r) => Math.abs(r.y - it.y) <= yTol);
    if (!row) {
      row = { y: it.y, items: [] };
      rows.push(row);
    }
    row.items.push(it);
  }
  for (const r of rows) {
    r.items.sort((a, b) => a.x - b.x);
  }
  return rows;
}

function extractWeekEndDate(rows: TextRow[]): string | null {
  for (const r of rows.slice(0, 4)) {
    const txt = r.items.map((i) => i.str).join(" ");
    // e.g. "Week 45:  06 - 12 Nov  2026" or "Week 44: 30 Oct - 05 Nov 2026"
    const m = txt.match(
      /-\s*(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/i,
    );
    if (m) {
      const day = String(Number(m[1])).padStart(2, "0");
      const mon = MONTHS[m[2].toLowerCase()];
      const year = m[3];
      if (mon) return `${year}-${mon}-${day}`;
    }
  }
  return null;
}

function buildColumnsForPage(
  tableCode: string,
  headerRows: TextRow[],
): ColumnDef[] {
  const headerItems = headerRows.flatMap((r) => r.items);
  const findX = (pattern: RegExp, minX = 120, maxX = 800): number | null => {
    const hit = headerItems.find(
      (i) => i.x >= minX && i.x <= maxX && pattern.test(i.str),
    );
    return hit ? hit.x : null;
  };

  const cols: ColumnDef[] = [];
  const pushIfFound = (
    x: number | null,
    commodityRaw: string,
    canonicalIngredient: string,
    variety: string | null,
    unit: string,
    minPlausible: number,
    maxPlausible: number,
  ) => {
    if (x == null) return;
    cols.push({
      x,
      commodityRaw,
      canonicalIngredient,
      variety,
      unit,
      minPlausible,
      maxPlausible,
    });
  };

  if (tableCode === "T02") {
    pushIfFound(findX(/^Samba\s*1$/i), "Rice (Samba 1)", "rice", "Samba 1", "kg", 100, 600);
    pushIfFound(findX(/^Samba\s*2$/i), "Rice (Samba 2)", "rice", "Samba 2", "kg", 100, 600);
    pushIfFound(findX(/^Keeri\s*Samba$/i), "Rice (Keeri Samba)", "rice", "Keeri Samba", "kg", 120, 700);
    pushIfFound(findX(/^Nadu\s*1$/i), "Rice (Nadu 1)", "rice", "Nadu 1", "kg", 100, 500);
    pushIfFound(findX(/^Nadu\s*2$/i), "Rice (Nadu 2)", "rice", "Nadu 2", "kg", 100, 500);
    pushIfFound(findX(/^Raw\s*Red$/i), "Rice (Raw Red)", "rice", "Raw Red", "kg", 100, 500);
    pushIfFound(findX(/^Raw\s*White$/i), "Rice (Raw White)", "rice", "Raw White", "kg", 100, 500);
  } else if (tableCode === "T05") {
    // Subsidiary food crops: Dried Chillies Imp, Red Onion Imp/Local, Big Onion, Potato Imp/Welimada/Nuwara Eliya, Green Gram, Cowpea, Red Dhal
    const chilliesX = findX(/^Dried\s*Chillies$/i, 120, 210);
    const redOnionImpX = findX(/^Imported$/i, 200, 270);
    const redOnionLocX = findX(/^Local$/i, 270, 335);
    const bigOnionX = findX(/^Big\s*Onion$/i, 325, 395);
    const potatoImpX = findX(/^Imported$/i, 395, 460);
    const potatoWelX = findX(/^Welimada$/i, 460, 525);
    const potatoNeX = findX(/^Nuwara\s*Eliya$/i, 525, 595);
    const greenGramX = findX(/^Green\s*Gram$/i, 585, 665);
    const cowpeaX = findX(/^Cowpea$/i, 660, 725);
    const redDhalX = findX(/^Red\s*Dhal$/i, 720, 800);

    pushIfFound(chilliesX, "Dried Chillies (Imported)", "chili", "Dried Imported", "kg", 400, 4000);
    pushIfFound(redOnionImpX, "Red Onion (Imported)", "red onion", "Imported", "kg", 150, 2000);
    pushIfFound(redOnionLocX, "Red Onion (Local)", "red onion", "Local", "kg", 150, 2000);
    pushIfFound(bigOnionX, "Big Onion", "big onion", null, "kg", 80, 1200);
    pushIfFound(potatoImpX, "Potato (Imported)", "potato", "Imported", "kg", 100, 1000);
    pushIfFound(potatoWelX, "Potato (Welimada)", "potato", "Welimada", "kg", 120, 1200);
    pushIfFound(potatoNeX, "Potato (Nuwara Eliya)", "potato", "Nuwara Eliya", "kg", 120, 1200);
    pushIfFound(greenGramX, "Green Gram", "mung bean", null, "kg", 300, 2500);
    pushIfFound(cowpeaX, "Cowpea", "cowpea", null, "kg", 300, 2500);
    pushIfFound(redDhalX, "Red Dhal", "masoor dal", null, "kg", 150, 1000);
  } else if (tableCode === "T07_UP") {
    pushIfFound(findX(/^Green\s*Beans$/i), "Green Beans", "green bean", null, "kg", 100, 2500);
    pushIfFound(findX(/^Carrot$/i), "Carrot", "carrot", null, "kg", 80, 2500);
    pushIfFound(findX(/^Leeks$/i), "Leeks", "leek", null, "kg", 80, 2000);
    pushIfFound(findX(/^Beetroot$/i), "Beetroot", "beetroot", null, "kg", 80, 2000);
    pushIfFound(findX(/^Radd?ish$/i), "Radish", "radish", null, "kg", 60, 1500);
    pushIfFound(findX(/^Cabbage$/i), "Cabbage", "cabbage", null, "kg", 60, 2000);
    pushIfFound(findX(/^Tomato$/i), "Tomato", "tomato", null, "kg", 60, 2500);
  } else if (tableCode === "T07_LOW1") {
    pushIfFound(findX(/^Ladies\s*Fingers$/i), "Ladies Fingers", "okra", null, "kg", 80, 1500);
    pushIfFound(findX(/^Brinjal$/i), "Brinjal", "eggplant", null, "kg", 80, 1800);
    pushIfFound(findX(/^Capsicum$/i), "Capsicum", "bell pepper", null, "kg", 150, 2500);
    pushIfFound(findX(/^Pumpkin$/i), "Pumpkin", "pumpkin", null, "kg", 50, 1000);
    pushIfFound(findX(/^Cucumber$/i), "Cucumber", "cucumber", null, "kg", 60, 1000);
    pushIfFound(findX(/^Bitter\s*Gourd$/i), "Bitter Gourd", "bitter melon", null, "kg", 100, 2000);
    pushIfFound(findX(/^Snake\s*Gourd$/i), "Snake Gourd", "snake gourd", null, "kg", 80, 1500);
    pushIfFound(findX(/^Long\s*Beans$/i), "Long Beans", "yardlong bean", null, "kg", 80, 1800);
  } else if (tableCode === "T07_LOW2") {
    pushIfFound(findX(/^Green\s*Chillies$/i), "Green Chillies", "green chili", null, "kg", 100, 3500);
    pushIfFound(findX(/^Lime$/i), "Lime", "lime", null, "kg", 100, 3500);
    pushIfFound(findX(/^Sweet\s*Potato$/i), "Sweet Potato", "sweet potato", null, "kg", 80, 1200);
    pushIfFound(findX(/^Manioc$/i), "Manioc", "cassava", null, "kg", 60, 1000);
    pushIfFound(findX(/^Large$/i, 640, 730), "Coconut (Large)", "coconut", "Large", "each", 50, 400);
    pushIfFound(findX(/^Small$/i, 720, 800), "Coconut (Small)", "coconut", "Small", "each", 40, 350);
  } else if (tableCode === "T08_1") {
    pushIfFound(findX(/^Ambul/i), "Banana (Ambul)", "banana", "Ambul", "kg", 60, 800);
    pushIfFound(findX(/^Kolikuttu/i), "Banana (Kolikuttu)", "banana", "Kolikuttu", "kg", 120, 1200);
    pushIfFound(findX(/^Seeni/i), "Banana (Seeni)", "banana", "Seeni", "kg", 60, 800);
  } else if (tableCode === "T08_2") {
    pushIfFound(findX(/^Papaw$/i), "Papaw", "papaya", null, "kg", 60, 1000);
    pushIfFound(findX(/^Avocado$/i), "Avocado", "avocado", null, "kg", 100, 2000);
  } else if (tableCode === "T11") {
    pushIfFound(findX(/^Salaya$/i), "Salaya", "sardine", "Salaya", "kg", 200, 2500);
    pushIfFound(findX(/^Hurulla$/i), "Hurulla", "herring", "Hurulla", "kg", 300, 3500);
    pushIfFound(findX(/^Balaya$/i), "Balaya", "bonito tuna", "Balaya", "kg", 500, 4500);
    pushIfFound(findX(/^Kelawalla$/i), "Kelawalla", "yellowfin tuna", "Kelawalla", "kg", 800, 6000);
    pushIfFound(findX(/^Thora$/i), "Thora", "mackerel", "Thora", "kg", 1200, 8000);
    pushIfFound(findX(/^Paraw$/i), "Paraw", "giant trevally", "Paraw", "kg", 800, 6000);
    pushIfFound(findX(/^Mora$/i), "Mora", "shark", "Mora", "kg", 800, 5000);
    pushIfFound(findX(/^Thalapath$/i), "Thalapath", "swordfish", "Thalapath", "kg", 1200, 7000);
    pushIfFound(findX(/^Brown$/i, 640, 715), "Egg (Brown)", "egg", "Brown", "each", 15, 100);
    pushIfFound(findX(/^White$/i, 715, 790), "Egg (White)", "egg", "White", "each", 15, 100);
  } else if (tableCode === "T13") {
    pushIfFound(findX(/^Beef$/i), "Beef", "beef", null, "kg", 1200, 6000);
    pushIfFound(findX(/^Broiler$/i), "Chicken (Broiler)", "chicken", "Broiler", "kg", 600, 3000);
    pushIfFound(findX(/^Curry$/i), "Chicken (Curry)", "chicken", "Curry", "kg", 600, 3000);
    pushIfFound(findX(/^Mutton$/i), "Mutton", "mutton", null, "kg", 2000, 8000);
    pushIfFound(findX(/^Pork$/i), "Pork", "pork", null, "kg", 1000, 5000);
  }

  return cols.sort((a, b) => a.x - b.x);
}

function classifyPage(rows: TextRow[]): string | null {
  const topText = rows
    .slice(0, 5)
    .map((r) => r.items.map((i) => i.str).join(" "))
    .join(" ");

  if (/Table\s*02\b.*Retail Price of Rice/i.test(topText)) return "T02";
  if (/Table\s*05\b.*Retail Price of Subsidiary/i.test(topText)) return "T05";
  if (/Table\s*07\b/i.test(topText)) {
    if (/Up Country Varieties/i.test(topText) || /Carrot/i.test(topText)) {
      return "T07_UP";
    }
    if (/Coconut\s*\(Rs\/nut\)/i.test(topText) || /Ash Plantain/i.test(topText)) {
      return "T07_LOW2";
    }
    if (/Ladies Fingers/i.test(topText) || /Brinjal/i.test(topText)) {
      return "T07_LOW1";
    }
  }
  if (/Table\s*08\b/i.test(topText)) {
    if (/Ambul/i.test(topText) || /Banana/i.test(topText)) return "T08_1";
    if (/Papaw/i.test(topText) || /Vilad/i.test(topText)) return "T08_2";
  }
  if (/Table\s*11\b.*Retail Price of Fresh Fish/i.test(topText)) return "T11";
  if (/Table\s*13\b.*Retail Price of Meat/i.test(topText)) return "T13";
  return null;
}

/**
 * Extracts all numeric price ranges (e.g. [x1]240.00 [x2]− [x3]260.00) from a row
 * and returns each range with its horizontal midpoint x.
 */
function extractRowRanges(
  items: TextItem[],
): Array<{ midX: number; min: number; max: number }> {
  const ranges: Array<{ midX: number; min: number; max: number }> = [];
  const dataItems = items.filter((i) => i.x >= 125);

  for (let idx = 0; idx < dataItems.length; idx++) {
    const cur = dataItems[idx];

    // Case 1: combined token "240.00−260.00" or "240.00-260.00"
    const combined = cur.str.match(
      /^(\d+(?:\.\d+)?)\s*[−–-]\s*(\d+(?:\.\d+)?)$/,
    );
    if (combined) {
      const a = parseFloat(combined[1]);
      const b = parseFloat(combined[2]);
      if (a > 0 && b >= a) {
        ranges.push({ midX: cur.x + 20, min: a, max: b });
      }
      continue;
    }

    // Case 2: three adjacent tokens: "240.00", "−", "260.00"
    if (
      /^\d+(?:\.\d+)?$/.test(cur.str) &&
      idx + 2 < dataItems.length &&
      /^[−–-]$/.test(dataItems[idx + 1].str) &&
      /^\d+(?:\.\d+)?$/.test(dataItems[idx + 2].str) &&
      dataItems[idx + 2].x - cur.x <= 75
    ) {
      const a = parseFloat(cur.str);
      const b = parseFloat(dataItems[idx + 2].str);
      if (a > 0 && b >= a) {
        ranges.push({
          midX: (cur.x + dataItems[idx + 2].x) / 2,
          min: a,
          max: b,
        });
      }
      idx += 2;
    }
  }
  return ranges;
}

export async function parseHartiWeeklyPdf(
  pdfBuffer: Buffer,
  fallbackPriceDate?: string,
): Promise<{ priceDate: string | null; rows: HartiWeeklyRow[] }> {
  const pages = await extractPagesWithCoords(pdfBuffer);
  let detectedDate: string | null = fallbackPriceDate ?? null;
  const output: HartiWeeklyRow[] = [];

  for (const pageItems of pages) {
    const rows = groupRows(pageItems);
    const tableCode = classifyPage(rows);
    if (!tableCode) continue;

    const pageDate = extractWeekEndDate(rows);
    if (pageDate && !detectedDate) detectedDate = pageDate;
    const priceDate = pageDate || detectedDate;
    if (!priceDate) continue;

    const headerRows = rows.slice(0, 6);
    const cols = buildColumnsForPage(tableCode, headerRows);
    if (cols.length === 0) continue;

    for (const r of rows.slice(3)) {
      const rawLoc = r.items
        .filter((i) => i.x < 130)
        .map((i) => i.str)
        .join(" ")
        .replace(/^\d+\s+/, "")
        .trim();

      if (!rawLoc) continue;
      const locInfo = LOCATION_TO_DISTRICT[rawLoc.toLowerCase()];
      if (!locInfo) continue;

      const ranges = extractRowRanges(r.items);
      for (const rng of ranges) {
        // Assign to nearest column center within 42px
        let bestCol: ColumnDef | null = null;
        let bestDist = Infinity;
        for (const col of cols) {
          // Account for column header x vs range midpoint x offset (~15px)
          const dist = Math.abs(rng.midX - (col.x + 12));
          if (dist < bestDist) {
            bestDist = dist;
            bestCol = col;
          }
        }
        if (!bestCol || bestDist > 42) continue;

        const avg = Number(((rng.min + rng.max) / 2).toFixed(2));
        if (avg < bestCol.minPlausible || avg > bestCol.maxPlausible) continue;

        output.push({
          priceDate,
          locationRaw: rawLoc,
          district: locInfo.district,
          province: locInfo.province,
          marketSlug: locInfo.slug,
          marketName: locInfo.name,
          tableCode,
          commodityRaw: bestCol.commodityRaw,
          canonicalIngredient: bestCol.canonicalIngredient,
          variety: bestCol.variety,
          unit: bestCol.unit,
          priceMin: rng.min,
          priceMax: rng.max,
          priceAvg: avg,
        });
      }
    }
  }

  return { priceDate: detectedDate, rows: output };
}
