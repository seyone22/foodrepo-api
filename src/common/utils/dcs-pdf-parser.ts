const pdfParse = require("pdf-parse");

export interface ParsedDcsPdfRow {
  rawName: string;
  unit: string;
  priceAvg: number;
  priceMin: number;
  priceMax: number;
  changeYoyPct: number | null;
  changeWowPct: number | null;
}

const UNIT_PATTERN =
  "(1\\s*[Kk]g\\.?(?:Pkt\\.?)?|750\\s*ml|500\\s*g|450\\s*g\\.?|425\\s*g\\.?|400\\s*g\\.?|300\\s*g\\.?|100\\s*[Ll]eaves|100\\s*[Nn]uts|Bunch|Each)";

// Matches full row with prevYear, prevWeek, thisWeek, yoy%, wow%, min, max
const FULL_ROW_RE = new RegExp(
  `^(.+?)${UNIT_PATTERN}\\s*(\\d+\\.\\d{2})\\s*(\\d+\\.\\d{2})\\s*(\\d+\\.\\d{2})\\s*(-?\\d+\\.\\d)%\\s*(-?\\d+\\.\\d)%\\s*(\\d+\\.\\d{2})\\s*(\\d+\\.\\d{2})$`,
);

// Fallback when prevYear or prevWeek is blank (e.g., seasonal item with only thisWeek + min/max)
const PARTIAL_ROW_RE = new RegExp(
  `^(.+?)${UNIT_PATTERN}\\s*(?:\\d+\\.\\d{2}\\s*){0,2}(\\d+\\.\\d{2})\\s*(?:-?\\d+\\.\\d%\\s*){0,2}(\\d+\\.\\d{2})\\s*(\\d+\\.\\d{2})$`,
);

/**
 * Deterministically parses a Department of Census & Statistics (DCS) Weekly Retail
 * Price PDF (DCSB-WRP-YYYY-MM-W#.pdf) into structured rows.
 */
export async function parseDcsWeeklyPdf(
  pdfBuffer: Buffer,
): Promise<ParsedDcsPdfRow[]> {
  const parsed = await pdfParse(pdfBuffer);
  const lines = String(parsed.text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const results: ParsedDcsPdfRow[] = [];
  let contextPrefix = "";

  for (const line of lines) {
    // Track group context even if the header row itself has blank prices (e.g. "B.Onions - Local1kg.")
    if (/^Potatoes\s*-/i.test(line)) contextPrefix = "Potatoes";
    else if (/^B\.?\s*Onions\s*-/i.test(line)) contextPrefix = "Big Onions";
    else if (/^Raw Red\s*-/i.test(line)) contextPrefix = "Raw Red Rice";
    else if (/^Samba\s*-/i.test(line)) contextPrefix = "Samba Rice";
    else if (/^Mysore Dhall?\s*-/i.test(line)) contextPrefix = "Mysore Dhal";
    else if (/^Fresh Fish\s*-/i.test(line)) contextPrefix = "Fresh Fish";
    else if (/^Dried Fish\s*-/i.test(line)) contextPrefix = "Dried Fish";
    else if (/^Chicken\s*-/i.test(line)) contextPrefix = "Chicken";
    else if (/^Egg\s*-/i.test(line)) contextPrefix = "Egg";
    else if (
      /^(Beef|Mutton|Pork|Tin Fish|Maliban|Anchor|Pelwatta|Lactogen|Sour Plantain|Bread|Wheat Flour|Sugar|Coconut Oil|Ash Plantain|Dried Chillies)/i.test(
        line,
      )
    ) {
      contextPrefix = "";
    }

    let rawLabel = "";
    let unit = "";
    let priceAvg = 0;
    let priceMin = 0;
    let priceMax = 0;
    let changeYoyPct: number | null = null;
    let changeWowPct: number | null = null;

    const full = line.match(FULL_ROW_RE);
    if (full) {
      rawLabel = full[1].trim();
      unit = full[2].trim();
      priceAvg = Number(full[5]);
      changeYoyPct = Number(full[6]);
      changeWowPct = Number(full[7]);
      priceMin = Number(full[8]);
      priceMax = Number(full[9]);
    } else {
      const partial = line.match(PARTIAL_ROW_RE);
      if (!partial) continue;
      rawLabel = partial[1].trim();
      unit = partial[2].trim();
      priceAvg = Number(partial[3]);
      priceMin = Number(partial[4]);
      priceMax = Number(partial[5]);
    }

    if (!rawLabel || !Number.isFinite(priceAvg) || priceAvg <= 0) continue;

    // Disambiguate sub-rows using group context
    let finalName = rawLabel;
    if (/^Imported$/i.test(rawLabel) && contextPrefix) {
      finalName = `${contextPrefix} - Imported`;
    } else if (/^No\s*[23]\./i.test(rawLabel) && contextPrefix) {
      finalName = `${contextPrefix} - ${rawLabel}`;
    } else if (/^White$/i.test(rawLabel) && contextPrefix === "Egg") {
      finalName = "Egg - White";
    } else if (/^Broiler$/i.test(rawLabel) && contextPrefix === "Chicken") {
      finalName = "Chicken - Broiler";
    } else if (
      contextPrefix === "Fresh Fish" &&
      !/^Fresh Fish/i.test(rawLabel) &&
      /^(Mullet|Thalapath|Balaya|Kelewella|Kelawalla|Mora|Salaya|Parati|Small Mullet|Hurulla|Linna|Prawns)$/i.test(
        rawLabel,
      )
    ) {
      finalName = `Fresh Fish - ${rawLabel}`;
    } else if (
      contextPrefix === "Dried Fish" &&
      !/^Dried Fish/i.test(rawLabel) &&
      /^(Spratts|Sprats|Salaya\s*-\s*Average)$/i.test(rawLabel)
    ) {
      finalName = `Dried Fish - ${rawLabel}`;
    }

    const lo = Math.min(priceMin, priceMax);
    const hi = Math.max(priceMin, priceMax);

    results.push({
      rawName: finalName.replace(/\s+/g, " ").trim(),
      unit,
      priceAvg,
      priceMin: Number.isFinite(lo) && lo > 0 ? lo : priceAvg,
      priceMax: Number.isFinite(hi) && hi > 0 ? hi : priceAvg,
      changeYoyPct: Number.isFinite(changeYoyPct) ? changeYoyPct : null,
      changeWowPct: Number.isFinite(changeWowPct) ? changeWowPct : null,
    });
  }

  return results;
}

/**
 * Generates the rolling list of DCS weekly PDF codes (YYYY-MM-W1..W4) for the
 * past N months up to and including the current month.
 */
export function getRecentDcsWeekCodes(monthsBack = 3, now = new Date()): Array<{
  code: string;
  isoDate: string;
  periodLabel: string;
  url: string;
}> {
  const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const out: Array<{ code: string; isoDate: string; periodLabel: string; url: string }> = [];

  for (let offset = monthsBack; offset >= 0; offset--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
    const yr = d.getUTCFullYear();
    const mo = d.getUTCMonth() + 1;
    const moStr = String(mo).padStart(2, "0");
    const moAbbr = MONTH_ABBR[mo - 1];

    for (let wk = 1; wk <= 4; wk++) {
      const day = Math.min((wk - 1) * 7 + 1, 28);
      const isoDate = `${yr}-${moStr}-${String(day).padStart(2, "0")}`;
      if (isoDate > now.toISOString().slice(0, 10)) continue;
      const code = `${yr}-${moStr}-W${wk}`;
      out.push({
        code,
        isoDate,
        periodLabel: `W${wk}.${moAbbr}.${yr}`,
        url: `https://www.statistics.gov.lk/Resource/en/InflationAndPrices/retail/DCSB-WRP-${code}.pdf`,
      });
    }
  }
  return out;
}
