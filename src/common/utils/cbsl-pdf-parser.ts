const pdfParse = require("pdf-parse");

export type CbslCategory = "Vegetables" | "Other" | "Fruits" | "Rice" | "Fish";

export interface ParsedCbslObservation {
  item: string;
  category: CbslCategory;
  unit: string;
  marketSlug: string;
  tradeType: "wholesale" | "retail";
  priceToday: number;
  priceYesterday: number | null;
  change1dPct: number | null;
}

export interface ParsedCbslReport {
  reportDate: string | null;
  observations: ParsedCbslObservation[];
}

export interface CbslReportCandidate {
  isoDate: string;
  yyyymmdd: string;
  url: string;
}

type ColumnSpec = [marketSlug: string, tradeType: "wholesale" | "retail"];

const FIVE_MARKET_COLS: ColumnSpec[] = [
  ["pettah", "wholesale"],
  ["dambulla-dec", "wholesale"],
  ["pettah", "retail"],
  ["dambulla-dec", "retail"],
  ["narahenpita-dec", "retail"],
];

const THREE_MARKET_OTHER_COLS: ColumnSpec[] = [
  ["pettah", "wholesale"],
  ["pettah", "retail"],
  ["narahenpita-dec", "retail"],
];

const TWO_MARKET_IMP_FRUIT_COLS: ColumnSpec[] = [
  ["pettah", "retail"],
  ["narahenpita-dec", "retail"],
];

const LOCAL_RICE_COLS: ColumnSpec[] = [
  ["pettah", "wholesale"],
  ["marandagahamula", "wholesale"],
  ["pettah", "retail"],
  ["dambulla-dec", "retail"],
  ["narahenpita-dec", "retail"],
];

const IMP_RICE_COLS: ColumnSpec[] = [
  ["pettah", "wholesale"],
  ["marandagahamula", "wholesale"],
  ["pettah", "retail"],
  ["narahenpita-dec", "retail"],
];

const FISH_COLS: ColumnSpec[] = [
  ["peliyagoda-fish", "wholesale"],
  ["negombo-fish", "wholesale"],
  ["negombo-fish", "retail"],
  ["narahenpita-dec", "retail"],
];

const VEGETABLES_SET = new Set([
  "beans",
  "carrot",
  "cabbage",
  "tomato",
  "brinjal",
  "pumpkin",
  "snake gourd",
  "green chilli",
  "lime",
]);

const FRUITS_SET = new Set([
  "banana (sour)",
  "papaw",
  "pineapple",
  "apple (imp)",
  "orange (imp)",
]);

const RICE_SET = new Set([
  "samba rice",
  "nadu rice",
  "kekulu (white)",
  "kekulu (red)",
  "ponni samba (imp)",
  "nadu (imp)",
  "kekulu (white) (imp)",
]);

const FISH_SET = new Set([
  "kelawalla",
  "thalapath",
  "balaya",
  "paraw",
  "salaya",
  "hurulla",
  "linna",
]);

const MONTHS: Record<string, string> = {
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12",
};

function parseNum(token: string): number | null {
  if (!token || /^n\.a\.?$/i.test(token)) return null;
  const n = Number(token.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function normalizeUnit(rawUnit: string): string {
  const u = rawUnit.toLowerCase();
  if (u === "nut") return "nut";
  if (u === "ltr") return "L";
  if (u === "each") return "each";
  return "kg";
}

function normalizeItemName(raw: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (/^samba$/i.test(cleaned)) return "Samba Rice";
  if (/^nadu$/i.test(cleaned)) return "Nadu Rice";
  return cleaned;
}

function classifyItem(item: string): CbslCategory {
  const key = item.toLowerCase();
  if (VEGETABLES_SET.has(key)) return "Vegetables";
  if (FRUITS_SET.has(key)) return "Fruits";
  if (RICE_SET.has(key)) return "Rice";
  if (FISH_SET.has(key)) return "Fish";
  return "Other";
}

function resolveColumns(
  category: CbslCategory,
  pairCount: number,
): ColumnSpec[] | null {
  if (category === "Fish" && pairCount === 4) return FISH_COLS;
  if (category === "Rice") {
    if (pairCount === 5) return LOCAL_RICE_COLS;
    if (pairCount === 4) return IMP_RICE_COLS;
  }
  if (category === "Fruits" && pairCount === 2) return TWO_MARKET_IMP_FRUIT_COLS;
  if (pairCount === 5) return FIVE_MARKET_COLS;
  if (pairCount === 3) return THREE_MARKET_OTHER_COLS;
  return null;
}

function extractReportDate(text: string): string | null {
  const m = text.match(
    /(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})/i,
  );
  if (!m) return null;
  const day = m[1].padStart(2, "0");
  const month = MONTHS[m[2].toLowerCase()];
  if (!month) return null;
  return `${m[3]}-${month}-${day}`;
}

/**
 * Generates candidate CBSL Daily Price Report PDF URLs for the last `daysBack`
 * calendar days in Sri Lanka time (UTC+5:30), newest first.
 */
export function getRecentCbslReportCandidates(
  daysBack = 7,
): CbslReportCandidate[] {
  const out: CbslReportCandidate[] = [];
  const nowSl = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  for (let i = 0; i < daysBack; i++) {
    const d = new Date(nowSl.getTime() - i * 86_400_000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const isoDate = `${yyyy}-${mm}-${dd}`;
    const yyyymmdd = `${yyyy}${mm}${dd}`;
    out.push({
      isoDate,
      yyyymmdd,
      url: `https://www.cbsl.gov.lk/sites/default/files/cbslweb_documents/statistics/pricerpt/price_report_${yyyymmdd}_e.pdf`,
    });
  }
  return out;
}

/**
 * Deterministically parses a Central Bank of Sri Lanka (CBSL) Daily Price Report
 * PDF (price_report_YYYYMMDD_e.pdf) into market-level wholesale & retail observations.
 */
export async function parseCbslDailyPdf(
  pdfBuffer: Buffer,
): Promise<ParsedCbslReport> {
  const parsed = await pdfParse(pdfBuffer);
  const fullText = String(parsed.text || "");
  const reportDate = extractReportDate(fullText);

  const tableStartIdx = fullText.indexOf("Wholesale and Retail Prices");
  const tableText = tableStartIdx >= 0 ? fullText.slice(tableStartIdx) : fullText;

  const lines = tableText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const ROW_RE = /^(.+?)\s*Rs\.\/(kg|Nut|Ltr|Each)\s*(.+)$/i;
  const TOKEN_RE = /(\d{1,3}(?:,\d{3})*(?:\.\d+)?|n\.a\.)/gi;

  const observations: ParsedCbslObservation[] = [];

  for (const line of lines) {
    const match = line.match(ROW_RE);
    if (!match) continue;

    const item = normalizeItemName(match[1]);
    const unit = normalizeUnit(match[2]);
    const valuesPart = match[3];
    const tokens = valuesPart.match(TOKEN_RE) || [];

    if (tokens.length < 4 || tokens.length % 2 !== 0) continue;

    const pairCount = tokens.length / 2;
    const category = classifyItem(item);
    const cols = resolveColumns(category, pairCount);
    if (!cols) continue;

    for (let i = 0; i < cols.length; i++) {
      const [marketSlug, tradeType] = cols[i];
      const yest = parseNum(tokens[i * 2]);
      const today = parseNum(tokens[i * 2 + 1]);
      if (today === null) continue;

      const change1dPct =
        yest !== null && yest > 0
          ? +(((today - yest) / yest) * 100).toFixed(2)
          : null;

      observations.push({
        item,
        category,
        unit,
        marketSlug,
        tradeType,
        priceToday: today,
        priceYesterday: yest,
        change1dPct,
      });
    }
  }

  return { reportDate, observations };
}
